import React, { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useWhatsAppSession } from "@/hooks/useWhatsAppSession";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Send, Loader2, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export interface OrderChatTarget {
  orderId: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
}

interface ChatMessage {
  id: string;
  tenant_id: string;
  order_id: string | null;
  customer_phone: string;
  direction: "inbound" | "outbound";
  body: string;
  read_at: string | null;
  created_at: string;
}

interface OrderChatDrawerProps {
  target: OrderChatTarget | null;
  open: boolean;
  onClose: () => void;
}

export function OrderChatDrawer({ target, open, onClose }: OrderChatDrawerProps) {
  const { user } = useAuth();
  const tenantId = user?.tenantId;
  const queryClient = useQueryClient();
  const { isConnected, sendMessage } = useWhatsAppSession();
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const phoneTail = (target?.customerPhone ?? "").replace(/\D/g, "").slice(-8);

  const { data: messages = [], isLoading } = useQuery<ChatMessage[]>({
    queryKey: ["order-chat", tenantId, target?.orderId, phoneTail],
    enabled: open && !!tenantId && !!target,
    queryFn: async () => {
      let query = (supabase.from("order_chat_messages" as never) as unknown as {
        select: (cols: string) => {
          eq: (col: string, val: string) => {
            or: (expr: string) => {
              order: (col: string, opts: { ascending: boolean }) => Promise<{ data: ChatMessage[] | null; error: unknown }>;
            };
          };
        };
      })
        .select("*")
        .eq("tenant_id", tenantId!);

      const filterExpr = phoneTail
        ? `order_id.eq.${target!.orderId},customer_phone.ilike.%${phoneTail}%`
        : `order_id.eq.${target!.orderId}`;

      const { data, error } = await query.or(filterExpr).order("created_at", { ascending: true });
      if (error) throw error;
      return data ?? [];
    },
  });

  // Mark inbound messages as read when drawer is open
  useEffect(() => {
    if (!open || !tenantId || messages.length === 0) return;
    const unreadIds = messages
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
        void queryClient.invalidateQueries({ queryKey: ["kanban-unread-chat", tenantId] });
      });
  }, [open, tenantId, messages, queryClient]);

  useEffect(() => {
    if (!open || !tenantId) return;
    const channel = supabase
      .channel(`order-chat-drawer-${tenantId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "order_chat_messages",
          filter: `tenant_id=eq.${tenantId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ["order-chat", tenantId] });
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [open, tenantId, queryClient]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, open]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target || !draft.trim() || sending) return;
    if (!isConnected) {
      toast.error("Conecte o WhatsApp da loja primeiro para enviar mensagens.");
      return;
    }

    try {
      setSending(true);
      await sendMessage({
        orderId: target.orderId,
        customerPhone: target.customerPhone,
        text: draft.trim(),
      });
      setDraft("");
      await queryClient.invalidateQueries({ queryKey: ["order-chat", tenantId] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao enviar mensagem");
    } finally {
      setSending(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <SheetContent className="flex flex-col w-full sm:max-w-md p-0">
        <SheetHeader className="p-4 border-b">
          <SheetTitle className="flex items-center gap-2 text-base">
            <MessageCircle className="h-5 w-5 text-emerald-500" />
            {target?.customerName} (#{target?.orderNumber})
          </SheetTitle>
          <SheetDescription className="text-xs">
            WhatsApp: {target?.customerPhone}
            {!isConnected && " • Loja desconectada"}
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-muted/20">
          {isLoading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : messages.length === 0 ? (
            <p className="text-center text-xs text-muted-foreground py-8">
              Nenhuma mensagem trocada ainda neste pedido.
            </p>
          ) : (
            messages.map((msg) => {
              const isOutbound = msg.direction === "outbound";
              return (
                <div
                  key={msg.id}
                  className={cn(
                    "max-w-[82%] rounded-xl px-3 py-2 text-sm shadow-sm",
                    isOutbound
                      ? "ml-auto bg-emerald-600 text-white"
                      : "mr-auto bg-card border text-foreground"
                  )}
                >
                  <p className="whitespace-pre-wrap break-words">{msg.body}</p>
                  <span
                    className={cn(
                      "block text-[10px] mt-1 text-right",
                      isOutbound ? "text-emerald-100" : "text-muted-foreground"
                    )}
                  >
                    {new Date(msg.created_at).toLocaleTimeString("pt-BR", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        <form onSubmit={handleSend} className="p-3 border-t bg-card flex gap-2">
          <Input
            placeholder={
              isConnected ? "Digite uma mensagem..." : "Conecte o WhatsApp da loja para responder"
            }
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            disabled={!isConnected || sending}
          />
          <Button type="submit" size="icon" disabled={!isConnected || sending || !draft.trim()}>
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  );
}
