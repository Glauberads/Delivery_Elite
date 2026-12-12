import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { createPinoLogger, createStore, WaClient } from "zapo-js";
import { createSqliteStore } from "@zapo-js/store-sqlite";

const PORT = Number(process.env.PORT ?? 3005);
const SUPABASE_URL = process.env.SUPABASE_URL ?? "";
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const DATA_DIR = process.env.DATA_DIR ?? "/app/data";

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
}

fs.mkdirSync(DATA_DIR, { recursive: true });

const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

type TenantSessionEntry = {
  client: WaClient;
  status: "connecting" | "qr_ready" | "connected" | "disconnected";
  qrCode: string | null;
  phoneNumber: string | null;
  updatedAt: number;
};

const activeClients = new Map<string, TenantSessionEntry>();
const logger = await createPinoLogger({ level: (process.env.LOG_LEVEL ?? "info") as "info" });

function normalizeDigits(phone: string): string {
  return phone.replace(/\D/g, "");
}

function toBrazilJid(phone: string): string {
  let digits = normalizeDigits(phone);
  if ((digits.length === 10 || digits.length === 11) && !digits.startsWith("55")) {
    digits = `55${digits}`;
  }
  return `${digits}@s.whatsapp.net`;
}

function extractPhoneFromJid(jid?: string | null): string {
  if (!jid) return "";
  return normalizeDigits(jid.split("@")[0].split(":")[0]);
}

function extractMessageText(messageCtx: any): string {
  const msg = messageCtx?.message;
  if (!msg) return "";
  return (
    msg.conversation ||
    msg.extendedTextMessage?.text ||
    msg.imageMessage?.caption ||
    msg.videoMessage?.caption ||
    msg.documentMessage?.caption ||
    ""
  ).trim();
}

async function upsertSessionRow(
  tenantId: string,
  patch: {
    status?: string;
    qr_code?: string | null;
    phone_number?: string | null;
    last_error?: string | null;
    connected_at?: string | null;
  }
) {
  await supabaseAdmin.from("tenant_whatsapp_sessions").upsert(
    {
      tenant_id: tenantId,
      ...patch,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "tenant_id" }
  );
}

async function findLatestOrderForPhone(tenantId: string, phoneDigits: string): Promise<string | null> {
  if (!phoneDigits) return null;
  const tail = phoneDigits.slice(-8);
  const { data } = await supabaseAdmin
    .from("orders")
    .select("id")
    .eq("tenant_id", tenantId)
    .ilike("customer_phone", `%${tail}%`)
    .not("number", "like", "DELETED_%")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data?.id ?? null;
}

function removeSessionSqlite(tenantId: string) {
  const dbPath = path.join(DATA_DIR, `wa-${tenantId}.sqlite`);
  for (const suffix of ["", "-wal", "-shm"]) {
    const file = `${dbPath}${suffix}`;
    if (fs.existsSync(file)) {
      fs.rmSync(file, { force: true });
    }
  }
  return dbPath;
}

async function startTenantSession(tenantId: string, force = false): Promise<TenantSessionEntry> {
  const existing = activeClients.get(tenantId);
  if (existing) {
    if (existing.status === "connected" && !force) {
      return existing;
    }
    const ageMs = Date.now() - existing.updatedAt;
    if (!force && (existing.status === "qr_ready" || existing.status === "connecting") && ageMs < 45_000) {
      return existing;
    }
    try {
      await (existing.client as any).disconnect?.();
    } catch {
      // ignore stale client cleanup error
    }
    activeClients.delete(tenantId);
  }

  if (force) {
    removeSessionSqlite(tenantId);
  } else {
    const { data: dbRow } = await supabaseAdmin
      .from("tenant_whatsapp_sessions")
      .select("status")
      .eq("tenant_id", tenantId)
      .maybeSingle();
    if (dbRow?.status !== "connected") {
      removeSessionSqlite(tenantId);
    }
  }

  const dbPath = path.join(DATA_DIR, `wa-${tenantId}.sqlite`);
  const store = createStore({
    backends: {
      sqlite: createSqliteStore({ path: dbPath, driver: "auto" }),
    },
    providers: {
      auth: "sqlite",
      signal: "sqlite",
      preKey: "sqlite",
      session: "sqlite",
      identity: "sqlite",
      senderKey: "sqlite",
      appState: "sqlite",
      privacyToken: "sqlite",
      messages: "sqlite",
      threads: "sqlite",
      contacts: "sqlite",
    } as const,
  } as any);

  const client = new WaClient(
    {
      store,
      sessionId: tenantId,
      connectTimeoutMs: 20_000,
      nodeQueryTimeoutMs: 30_000,
    },
    logger
  );

  const entry: TenantSessionEntry = {
    client,
    status: "connecting",
    qrCode: null,
    phoneNumber: null,
    updatedAt: Date.now(),
  };
  activeClients.set(tenantId, entry);

  await upsertSessionRow(tenantId, {
    status: "connecting",
    qr_code: null,
    last_error: null,
  });

  client.on("auth_qr", async ({ qr }) => {
    entry.status = "qr_ready";
    entry.qrCode = qr;
    entry.updatedAt = Date.now();
    await upsertSessionRow(tenantId, {
      status: "qr_ready",
      qr_code: qr,
      last_error: null,
    });
  });

  client.on("auth_paired", async ({ credentials }) => {
    const phone = extractPhoneFromJid(credentials?.meJid);
    entry.status = "connected";
    entry.qrCode = null;
    entry.phoneNumber = phone || null;
    entry.updatedAt = Date.now();
    await upsertSessionRow(tenantId, {
      status: "connected",
      qr_code: null,
      phone_number: entry.phoneNumber,
      last_error: null,
      connected_at: new Date().toISOString(),
    });
  });

  client.on("connected" as any, async () => {
    // Only promote to connected if credentials are already registered on disk
    const creds = (client as any)?.auth?.credentials;
    if (creds?.registered || creds?.meJid) {
      const phone = extractPhoneFromJid(creds?.meJid);
      entry.status = "connected";
      entry.qrCode = null;
      entry.phoneNumber = phone || entry.phoneNumber;
      entry.updatedAt = Date.now();
      await upsertSessionRow(tenantId, {
        status: "connected",
        qr_code: null,
        phone_number: entry.phoneNumber,
        last_error: null,
        connected_at: new Date().toISOString(),
      });
    }
  });

  const handleClose = async () => {
    entry.status = "disconnected";
    entry.qrCode = null;
    entry.updatedAt = Date.now();
    activeClients.delete(tenantId);
    await upsertSessionRow(tenantId, { status: "disconnected", qr_code: null });
  };
  client.on("close" as any, handleClose);
  client.on("disconnected" as any, handleClose);

  client.on("message", async (messageCtx: any) => {
    try {
      const remoteJid: string = messageCtx?.key?.remoteJid ?? "";
      if (!remoteJid || remoteJid.endsWith("@g.us") || remoteJid === "status@broadcast") return;
      if (messageCtx?.key?.fromMe) return;

      const text = extractMessageText(messageCtx);
      if (!text) return;

      const phoneDigits = extractPhoneFromJid(remoteJid);
      if (!phoneDigits) return;

      const orderId = await findLatestOrderForPhone(tenantId, phoneDigits);

      await supabaseAdmin.from("order_chat_messages").insert({
        tenant_id: tenantId,
        order_id: orderId,
        customer_phone: phoneDigits,
        direction: "inbound",
        body: text,
        wa_message_id: messageCtx?.key?.id ?? null,
      });
    } catch (err) {
      logger.error("Failed to persist inbound message", { err, tenantId });
    }
  });

  client.connect().catch(async (err) => {
    logger.error("WaClient connect error", { err, tenantId });
    entry.status = "disconnected";
    await upsertSessionRow(tenantId, {
      status: "disconnected",
      qr_code: null,
      last_error: err instanceof Error ? err.message : "Erro ao conectar WhatsApp",
    });
  });

  return entry;
}

async function disconnectTenantSession(tenantId: string) {
  const existing = activeClients.get(tenantId);
  if (existing) {
    try {
      await (existing.client as any).logout?.();
    } catch {
      try {
        await (existing.client as any).disconnect?.();
      } catch {
        // ignore
      }
    }
    activeClients.delete(tenantId);
  }

  removeSessionSqlite(tenantId);

  await upsertSessionRow(tenantId, {
    status: "disconnected",
    qr_code: null,
    phone_number: null,
    last_error: null,
  });
}

async function resolveTenantFromAuthHeader(authHeader?: string): Promise<string> {
  const token = authHeader?.replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    throw new Error("UNAUTHORIZED");
  }

  const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(token);
  if (userError || !userData?.user) {
    throw new Error("UNAUTHORIZED");
  }

  const { data: tenantUser } = await supabaseAdmin
    .from("tenant_users")
    .select("tenant_id")
    .eq("id", userData.user.id)
    .eq("active", true)
    .limit(1)
    .maybeSingle();

  if (!tenantUser?.tenant_id) {
    throw new Error("FORBIDDEN");
  }

  return tenantUser.tenant_id;
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: http.IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  return raw ? JSON.parse(raw) : {};
}

function buildStatusMessage(status: string, orderNumber: string, customerName: string): string | null {
  const firstName = (customerName || "cliente").trim().split(/\s+/)[0];
  switch (status) {
    case "preparing":
      return `Olá ${firstName}! Seu pedido #${orderNumber} foi aceito e já está em preparo.`;
    case "ready":
      return `Olá ${firstName}! Seu pedido #${orderNumber} está pronto!`;
    case "out_for_delivery":
      return `Olá ${firstName}! Seu pedido #${orderNumber} saiu para entrega!`;
    case "canceled":
      return `Olá ${firstName}, infelizmente seu pedido #${orderNumber} foi cancelado. Qualquer dúvida, responda por aqui.`;
    default:
      return null;
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    return sendJson(res, 200, { ok: true });
  }

  const urlPath = (req.url || "/").split("?")[0];

  if (req.method === "GET" && urlPath === "/health") {
    return sendJson(res, 200, { ok: true, activeSessions: activeClients.size });
  }

  try {
    const tenantId = await resolveTenantFromAuthHeader(req.headers.authorization);

    if (req.method === "GET" && urlPath === "/sessions/status") {
      const { data } = await supabaseAdmin
        .from("tenant_whatsapp_sessions")
        .select("*")
        .eq("tenant_id", tenantId)
        .maybeSingle();
      return sendJson(res, 200, data ?? { tenant_id: tenantId, status: "disconnected", qr_code: null });
    }

    if (req.method === "POST" && urlPath === "/sessions/connect") {
      const body = await readJsonBody(req).catch(() => ({}));
      const force = Boolean(body?.force);
      const entry = await startTenantSession(tenantId, force);
      return sendJson(res, 200, {
        status: entry.status,
        qr_code: entry.qrCode,
        phone_number: entry.phoneNumber,
      });
    }

    if (req.method === "POST" && urlPath === "/sessions/disconnect") {
      await disconnectTenantSession(tenantId);
      return sendJson(res, 200, { status: "disconnected" });
    }

    if (req.method === "POST" && urlPath === "/messages/send") {
      const body = await readJsonBody(req);
      const orderId: string | null = body?.orderId ?? null;
      const customerPhone: string = String(body?.customerPhone ?? "");
      const text: string = String(body?.text ?? "").trim();

      if (!customerPhone || !text) {
        return sendJson(res, 400, { error: "customerPhone e text são obrigatórios." });
      }

      const entry = activeClients.get(tenantId);
      if (!entry || entry.status !== "connected") {
        return sendJson(res, 409, { error: "WhatsApp da loja não está conectado." });
      }

      const jid = toBrazilJid(customerPhone);
      const sent = await entry.client.message.send(jid, { type: "text", text });

      const { data: saved } = await supabaseAdmin
        .from("order_chat_messages")
        .insert({
          tenant_id: tenantId,
          order_id: orderId,
          customer_phone: normalizeDigits(customerPhone),
          direction: "outbound",
          body: text,
          wa_message_id: (sent as any)?.key?.id ?? null,
          read_at: new Date().toISOString(),
        })
        .select("*")
        .single();

      return sendJson(res, 200, { ok: true, message: saved });
    }

    if (req.method === "POST" && urlPath === "/orders/notify") {
      const body = await readJsonBody(req);
      const orderId: string = String(body?.orderId ?? "");
      const status: string = String(body?.status ?? "");

      if (!orderId || !status) {
        return sendJson(res, 400, { error: "orderId e status são obrigatórios." });
      }

      const entry = activeClients.get(tenantId);
      if (!entry || entry.status !== "connected") {
        return sendJson(res, 200, { sent: false, reason: "not_connected" });
      }

      const { data: order } = await supabaseAdmin
        .from("orders")
        .select("id, number, customer_name, customer_phone")
        .eq("id", orderId)
        .eq("tenant_id", tenantId)
        .maybeSingle();

      if (!order || !order.customer_phone) {
        return sendJson(res, 200, { sent: false, reason: "order_or_phone_missing" });
      }

      const msg = buildStatusMessage(status, order.number || order.id.slice(0, 6), order.customer_name);
      if (!msg) {
        return sendJson(res, 200, { sent: false, reason: "no_template_for_status" });
      }

      const jid = toBrazilJid(order.customer_phone);
      const sent = await entry.client.message.send(jid, { type: "text", text: msg });

      await supabaseAdmin.from("order_chat_messages").insert({
        tenant_id: tenantId,
        order_id: order.id,
        customer_phone: normalizeDigits(order.customer_phone),
        direction: "outbound",
        body: msg,
        wa_message_id: (sent as any)?.key?.id ?? null,
        read_at: new Date().toISOString(),
      });

      return sendJson(res, 200, { sent: true });
    }

    return sendJson(res, 404, { error: "Not found" });
  } catch (err: any) {
    if (err?.message === "UNAUTHORIZED") {
      return sendJson(res, 401, { error: "Sessão inválida" });
    }
    if (err?.message === "FORBIDDEN") {
      return sendJson(res, 403, { error: "Tenant não encontrado para o usuário" });
    }
    logger.error("Request error", { err });
    return sendJson(res, 500, { error: err?.message ?? "Internal error" });
  }
});

// Auto-reconnect previously connected tenants on boot
async function restoreConnectedSessions() {
  const { data } = await supabaseAdmin
    .from("tenant_whatsapp_sessions")
    .select("tenant_id")
    .eq("status", "connected");

  for (const row of data ?? []) {
    void startTenantSession(row.tenant_id);
  }
}

server.listen(PORT, () => {
  logger.info(`zapo-gateway listening on :${PORT}`);
  void restoreConnectedSessions();
});
