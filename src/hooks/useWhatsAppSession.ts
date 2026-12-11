import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

export interface WhatsAppSessionState {
  tenant_id: string;
  status: "disconnected" | "connecting" | "qr_ready" | "connected";
  qr_code: string | null;
  phone_number: string | null;
  last_error: string | null;
  connected_at: string | null;
  updated_at: string;
}

const WA_GATEWAY_URL = (
  import.meta.env.VITE_WA_GATEWAY_URL || "https://wa.vipdelivery.com.br"
).replace(/\/+$/, "");

async function callGateway<T = unknown>(
  path: string,
  accessToken: string,
  options: RequestInit = {}
): Promise<T> {
  const response = await fetch(`${WA_GATEWAY_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
      ...(options.headers || {}),
    },
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || `Erro ${response.status} no gateway WhatsApp`);
  }
  return payload as T;
}

export function useWhatsAppSession() {
  const { user, session } = useAuth();
  const queryClient = useQueryClient();
  const tenantId = user?.tenantId;

  const query = useQuery<WhatsAppSessionState | null>({
    queryKey: ["whatsapp-session", tenantId],
    enabled: !!tenantId,
    refetchInterval: (q) => {
      const st = q.state.data?.status;
      return st === "connecting" || st === "qr_ready" ? 3000 : false;
    },
    queryFn: async () => {
      const { data, error } = await (supabase.from("tenant_whatsapp_sessions" as never) as unknown as {
        select: (cols: string) => {
          eq: (col: string, val: string) => {
            maybeSingle: () => Promise<{ data: WhatsAppSessionState | null; error: unknown }>;
          };
        };
      })
        .select("*")
        .eq("tenant_id", tenantId!)
        .maybeSingle();

      if (error) {
        return null;
      }
      return data;
    },
  });

  useEffect(() => {
    if (!tenantId) return;

    const channel = supabase
      .channel(`wa-session-${tenantId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "tenant_whatsapp_sessions",
          filter: `tenant_id=eq.${tenantId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ["whatsapp-session", tenantId] });
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [tenantId, queryClient]);

  const connect = async (force = false) => {
    if (!session?.access_token) throw new Error("Sessão inválida");
    const res = await callGateway("/sessions/connect", session.access_token, {
      method: "POST",
      body: JSON.stringify({ force }),
    });
    await queryClient.invalidateQueries({ queryKey: ["whatsapp-session", tenantId] });
    return res;
  };

  const disconnect = async () => {
    if (!session?.access_token) throw new Error("Sessão inválida");
    const res = await callGateway("/sessions/disconnect", session.access_token, {
      method: "POST",
    });
    await queryClient.invalidateQueries({ queryKey: ["whatsapp-session", tenantId] });
    return res;
  };

  const sendMessage = async (params: {
    orderId: string | null;
    customerPhone: string;
    text: string;
  }) => {
    if (!session?.access_token) throw new Error("Sessão inválida");
    return callGateway("/messages/send", session.access_token, {
      method: "POST",
      body: JSON.stringify(params),
    });
  };

  const notifyOrderStatus = async (orderId: string, status: string) => {
    if (!session?.access_token) return { sent: false };
    try {
      return await callGateway<{ sent: boolean }>("/orders/notify", session.access_token, {
        method: "POST",
        body: JSON.stringify({ orderId, status }),
      });
    } catch {
      return { sent: false };
    }
  };

  return {
    sessionState: query.data,
    isConnected: query.data?.status === "connected",
    isLoading: query.isLoading,
    connect,
    disconnect,
    sendMessage,
    notifyOrderStatus,
  };
}
