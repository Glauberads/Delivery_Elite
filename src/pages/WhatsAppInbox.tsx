import React, { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useWhatsAppSession } from "@/hooks/useWhatsAppSession";
import { Header } from "@/components/layout/Header";
import { WhatsAppConnectDialog } from "@/components/orders/WhatsAppConnectDialog";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  MessageCircle,
  Search,
  Send,
  Loader2,
  Eye,
  EyeOff,
  Phone,
  ShoppingBag,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

interface ChatMessageRow {
  id: string;
  tenant_id: string;
  order_id: string | null;
  customer_phone: string;
  direction: "inbound" | "outbound";
  body: string;
  read_at: string | null;
  created_at: string;
}

interface OrderLookupRow {
  id: string;
  number: string | null;
  customer_name: string;
  customer_phone: string;
  created_at: string;
}

interface ConversationThread {
  key: string;
  phone: string;
  customerName: string;
  latestOrderId: string | null;
  latestOrderNumber: string | null;
  lastMessage: ChatMessageRow;
  unreadCount: number;
  messages: ChatMessageRow[];
}

function getPhoneTail(phone: string) {
  const digits = String(phone || "").replace(/\D/g, "");
  return digits.slice(-8) || digits;
}

export default function WhatsAppInbox() {
  const { user } = useAuth();
  const tenantId = user?.tenantId;
  const queryClient = useQueryClient();
  const { isConnected, sendMessage } = useWhatsAppSession();

  const [search, setSearch] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [privacyMode, setPrivacyMode] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const { data: messages = [], isLoading: isLoadingMessages } = useQuery<ChatMessageRow[]>({
    queryKey: ["wa-inbox-messages", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      const { data, error } = await (supabase.from("order_chat_messages" as never) as unknown as {
        select: (cols: string) => {
          eq: (col: string, val: string) => {
            order: (col: string, opts: { ascending: boolean }) => {
              limit: (n: number) => Promise<{ data: ChatMessageRow[] | null; error: unknown }>;
            };
          };
        };
      })
        .select("*")
        .eq("tenant_id", tenantId!)
        .order("created_at", { ascending: false })
        .limit(500);

      if (error) throw error;
      return (data ?? []).slice().reverse();
    },
  });

  const { data: recentOrders = [] } = useQuery<OrderLookupRow[]>({
    queryKey: ["wa-inbox-orders", tenantId],
    enabled: !!tenantId,
    staleTime: 1000 * 60 * 2,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("orders")
        .select("id, number, customer_name, customer_phone, created_at")
        .eq("tenant_id", tenantId!)
        .not("number", "like", "DELETED_%")
        .order("created_at", { ascending: false })
        .limit(300);

      if (error) return [];
      return (data ?? []) as OrderLookupRow[];
    },
  });

  // Realtime subscription for incoming/outgoing messages
  useEffect(() => {
    if (!tenantId) return;
    const channel = supabase
      .channel(`wa-inbox-live-${tenantId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "order_chat_messages",
          filter: `tenant_id=eq.${tenantId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ["wa-inbox-messages", tenantId] });
          void queryClient.invalidateQueries({ queryKey: ["kanban-unread-chat", tenantId] });
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [tenantId, queryClient]);

  const threads = useMemo<ConversationThread[]>(() => {
    const orderByTail = new Map<string, OrderLookupRow>();
    const orderById = new Map<string, OrderLookupRow>();
    for (const o of recentOrders) {
      orderById.set(o.id, o);
      const tail = getPhoneTail(o.customer_phone);
      if (tail && !orderByTail.has(tail)) {
        orderByTail.set(tail, o);
      }
    }

    const grouped = new Map<string, ChatMessageRow[]>();
    for (const msg of messages) {
      const key = getPhoneTail(msg.customer_phone) || msg.order_id || msg.id;
      const arr = grouped.get(key) || [];
      arr.push(msg);
      grouped.set(key, arr);
    }

    const list: ConversationThread[] = [];
    grouped.forEach((msgs, key) => {
      const last = msgs[msgs.length - 1];
      const latestOrderMsg = [...msgs].reverse().find((m) => m.order_id);
      const matchedOrder =
        (latestOrderMsg?.order_id ? orderById.get(latestOrderMsg.order_id) : undefined) ||
        orderByTail.get(key);

      const unreadCount = msgs.filter((m) => m.direction === "inbound" && !m.read_at).length;

      list.push({
        key,
        phone: last.customer_phone || matchedOrder?.customer_phone || "",
        customerName: matchedOrder?.customer_name || last.customer_phone || "Cliente",
        latestOrderId: matchedOrder?.id || latestOrderMsg?.order_id || null,
        latestOrderNumber: matchedOrder?.number || null,
        lastMessage: last,
        unreadCount,
        messages: msgs,
      });
    });

    list.sort(
      (a, b) =>
        new Date(b.lastMessage.created_at).getTime() -
        new Date(a.lastMessage.created_at).getTime()
    );

    const term = search.trim().toLowerCase();
    if (!term) return list;
    return list.filter(
      (t) =>
        t.customerName.toLowerCase().includes(term) ||
        t.phone.toLowerCase().includes(term) ||
        (t.latestOrderNumber || "").toLowerCase().includes(term) ||
        t.lastMessage.body.toLowerCase().includes(term)
    );
  }, [messages, recentOrders, search]);

  const selectedThread = useMemo(
    () => threads.find((t) => t.key === selectedKey) || null,
    [threads, selectedKey]
  );

  // Mark unread messages as read when thread is opened
  useEffect(() => {
    if (!tenantId || !selectedThread) return;
    const unreadIds = selectedThread.messages
      .filter((m) => m.direction === "inbound" && !m.read_at)
      .map((m) => m.id);

    if (unreadIds.length === 0) return;

    void (supabase.from("order_chat_messages" as never) as unknown as {
      update: (vals: Record<string, unknown>) => {
        in: (col: string, ids: string[]) => Promise<unknown>;
      };
    })
      .update({ read_at: new Date().toISOString() })
      .in("id", unreadIds)
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: ["wa-inbox-messages", tenantId] });
        void queryClient.invalidateQueries({ queryKey: ["kanban-unread-chat", tenantId] });
      });
  }, [tenantId, selectedThread, queryClient]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [selectedThread?.messages.length, selectedKey]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedThread || !draft.trim() || sending) return;
    if (!isConnected) {
      toast.error("Conecte o WhatsApp da loja primeiro para enviar mensagens.");
      return;
    }

    try {
      setSending(true);
      await sendMessage({
        orderId: selectedThread.latestOrderId,
        customerPhone: selectedThread.phone,
        text: draft.trim(),
      });
      setDraft("");
      await queryClient.invalidateQueries({ queryKey: ["wa-inbox-messages", tenantId] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao enviar mensagem");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col h-full">
      <Header title="Atendimento WhatsApp" />

      <div className="flex-1 p-4 md:p-6 flex flex-col gap-4 min-h-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Badge
              variant="outline"
              className={
                isConnected
                  ? "bg-emerald-500/15 text-emerald-500 border-emerald-500/30"
                  : "bg-red-500/15 text-red-400 border-red-500/30"
              }
            >
              {isConnected ? "WhatsApp Conectado" : "WhatsApp Desconectado"}
            </Badge>
            <span className="text-xs text-muted-foreground">
              {threads.length} {threads.length === 1 ? "conversa" : "conversas"}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPrivacyMode((v) => !v)}
              className="gap-1.5"
            >
              {privacyMode ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
              {privacyMode ? "Mostrar dados" : "Modo Privacidade"}
            </Button>
            <WhatsAppConnectDialog />
          </div>
        </div>

        <Card className="flex-1 grid grid-cols-1 md:grid-cols-12 overflow-hidden min-h-[540px]">
          {/* Lista de conversas */}
          <div className="md:col-span-4 border-r flex flex-col min-h-0">
            <div className="p-3 border-b">
              <div className="relative">
                <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Buscar cliente, telefone ou #pedido..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-9"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y">
              {isLoadingMessages ? (
                <div className="p-8 flex justify-center">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              ) : threads.length === 0 ? (
                <div className="p-8 text-center text-sm text-muted-foreground space-y-2">
                  <MessageCircle className="h-8 w-8 mx-auto opacity-50" />
                  <p>Nenhuma conversa registrada ainda.</p>
                </div>
              ) : (
                threads.map((thread) => {
                  const isActive = thread.key === selectedKey;
                  return (
                    <button
                      key={thread.key}
                      type="button"
                      onClick={() => setSelectedKey(thread.key)}
                      className={cn(
                        "w-full text-left p-3 hover:bg-muted/60 transition flex items-start justify-between gap-2",
                        isActive && "bg-muted"
                      )}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-1.5">
                          <span className={cn("font-medium text-sm truncate", privacyMode && "blur-sm")}>
                            {thread.customerName}
                          </span>
                          {thread.latestOrderNumber && (
                            <Badge variant="secondary" className="text-[10px] px-1.5 py-0 shrink-0">
                              #{thread.latestOrderNumber}
                            </Badge>
                          )}
                        </div>
                        <p className={cn("text-xs text-muted-foreground truncate", privacyMode && "blur-sm")}>
                          {thread.lastMessage.direction === "outbound" ? "Você: " : ""}
                          {thread.lastMessage.body}
                        </p>
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span className="text-[10px] text-muted-foreground">
                          {new Date(thread.lastMessage.created_at).toLocaleTimeString("pt-BR", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                        {thread.unreadCount > 0 && (
                          <Badge className="bg-emerald-600 text-white text-[10px] px-1.5 py-0">
                            {thread.unreadCount}
                          </Badge>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Área de chat */}
          <div className="md:col-span-8 flex flex-col min-h-0 bg-muted/10">
            {!selectedThread ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-muted-foreground space-y-2">
                <MessageCircle className="h-10 w-10 text-emerald-500/70" />
                <p className="font-medium text-foreground">Atendimento WhatsApp em Tempo Real</p>
                <p className="text-sm max-w-sm">
                  Selecione uma conversa à esquerda para visualizar o histórico e responder seus clientes direto pelo painel.
                </p>
              </div>
            ) : (
              <>
                <div className="p-3.5 border-b bg-card flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className={cn("font-semibold text-sm truncate", privacyMode && "blur-sm")}>
                      {selectedThread.customerName}
                    </div>
                    <div className={cn("flex items-center gap-3 text-xs text-muted-foreground", privacyMode && "blur-sm")}>
                      <span className="flex items-center gap-1">
                        <Phone className="h-3 w-3" />
                        {selectedThread.phone}
                      </span>
                      {selectedThread.latestOrderNumber && (
                        <span className="flex items-center gap-1">
                          <ShoppingBag className="h-3 w-3" />
                          Último pedido #{selectedThread.latestOrderNumber}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
                  {selectedThread.messages.map((msg) => {
                    const isOutbound = msg.direction === "outbound";
                    return (
                      <div
                        key={msg.id}
                        className={cn(
                          "max-w-[78%] rounded-xl px-3.5 py-2 text-sm shadow-sm",
                          isOutbound
                            ? "ml-auto bg-emerald-600 text-white"
                            : "mr-auto bg-card border"
                        )}
                      >
                        <p className={cn("whitespace-pre-wrap break-words", privacyMode && "blur-sm")}>
                          {msg.body}
                        </p>
                        <div
                          className={cn(
                            "text-[10px] mt-1 text-right",
                            isOutbound ? "text-emerald-100" : "text-muted-foreground"
                          )}
                        >
                          {new Date(msg.created_at).toLocaleTimeString("pt-BR", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </div>
                      </div>
                    );
                  })}
                  <div ref={bottomRef} />
                </div>

                <form onSubmit={handleSend} className="p-3 border-t bg-card flex gap-2">
                  <Input
                    placeholder={
                      isConnected
                        ? "Digite sua mensagem para o cliente..."
                        : "Conecte o WhatsApp acima para responder..."
                    }
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    disabled={sending || !isConnected}
                  />
                  <Button type="submit" disabled={sending || !draft.trim() || !isConnected}>
                    {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  </Button>
                </form>
              </>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
