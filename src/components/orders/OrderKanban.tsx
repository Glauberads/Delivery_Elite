import React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
  Clock,
  Check,
  Package,
  Ban,
  Truck,
  MoreHorizontal,
  GripVertical,
  Printer,
  Eye,
  Phone,
  DollarSign,
  Store,
  Users,
  MapPin,
  Package2,
  MoveVertical,
  CheckCircle,
  XCircle,
  MessageCircle,
} from "lucide-react";
import {
  DragDropContext,
  Droppable,
  Draggable,
  DropResult,
} from "@hello-pangea/dnd";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { PrintReceiptDialog } from "./PrintReceiptDialog";
import { OrderDetailsDialog } from "./OrderDetailsDialog";
import { OrderStatus } from "@/types";
import { usePaymentMethods } from "@/hooks/useOrders";
import { useWhatsAppSession } from "@/hooks/useWhatsAppSession";
import { OrderChatDrawer, type OrderChatTarget } from "./OrderChatDrawer";

type KanbanOrder = {
  id: string;
  number: string;
  customer_name: string;
  customer_phone: string;
  total: number;
  discount?: number;
  status: string;
  payment_status: string;
  payment_method: string;
  delivery_address?: string;
  table_number?: string;
  order_type?: string;
  notes?: string;
  created_at?: string;
};

const formatCurrencyBRL = (value: number) =>
  new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(value || 0);

const formatElapsedTime = (createdAt: string | undefined, nowMs: number) => {
  if (!createdAt) return null;
  const mins = Math.max(0, Math.floor((nowMs - new Date(createdAt).getTime()) / 60000));
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h${m}m` : `${h}h`;
};

const extractTrocoLabel = (notes?: string): string | null => {
  if (!notes) return null;
  const m = notes.match(/troco\s*(?:para|p\/?|:)?\s*(r\$\s*[\d.,]+|[\d.,]+)/i);
  if (!m) return null;
  const rawVal = m[1].trim();
  return rawVal.toLowerCase().startsWith("r$") ? `Troco p/ ${rawVal}` : `Troco p/ R$ ${rawVal}`;
};

const extractCouponLabel = (order: KanbanOrder): string | null => {
  const codeMatch = order.notes?.match(/cupom\s*[:\-]?\s*([a-zA-Z0-9_-]+)/i);
  if (codeMatch && codeMatch[1]) {
    const disc = Number(order.discount) > 0 ? ` (-${formatCurrencyBRL(Number(order.discount))})` : "";
    return `${codeMatch[1].toUpperCase()}${disc}`;
  }
  if (Number(order.discount) > 0) {
    return `Desconto -${formatCurrencyBRL(Number(order.discount))}`;
  }
  return null;
};

type KanbanColumn = {
  title: string;
  status: string;
  icon: React.ReactNode;
  orders: KanbanOrder[];
};

interface OrderKanbanProps {
  onUpdateOrderStatus?: (orderId: string, status: OrderStatus) => Promise<void>;
}

const getOrderTypeInfo = (order: KanbanOrder) => {
  if (order.order_type === "delivery" || order.delivery_address) {
    return {
      label: "Entrega",
      bgColor: "bg-green-100 text-green-700",
    };
  } else if (order.order_type === "dine_in" || order.table_number) {
    return {
      label: `Mesa ${order.table_number || ""}`,
      bgColor: "bg-purple-100 text-purple-700",
    };
  } else {
    return {
      label: "Retirada",
      bgColor: "bg-yellow-100 text-yellow-700",
    };
  }
};

export function OrderKanban({ onUpdateOrderStatus }: OrderKanbanProps) {
  const queryClient = useQueryClient();
  const [printOrderId, setPrintOrderId] = React.useState<string | null>(null);
  const [viewOrderId, setViewOrderId] = React.useState<string | null>(null);
  const [chatTarget, setChatTarget] = React.useState<OrderChatTarget | null>(null);
  const { data: paymentMethods = [] } = usePaymentMethods();
  const { user } = useAuth();
  const { notifyOrderStatus } = useWhatsAppSession();
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  React.useEffect(() => { const id = window.setInterval(() => setNowMs(Date.now()), 30000); return () => window.clearInterval(id); }, []);

  const { data: orders = [], isLoading } = useQuery({
    queryKey: ["kanban-orders", user?.tenantId],
    enabled: !!user?.tenantId,
    queryFn: async () => {
      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);
      const todayIso = startOfToday.toISOString();

      const { data, error } = await supabase
        .from("orders")
        .select("*")
        .eq("tenant_id", user?.tenantId)
        .or(`status.in.(pending,preparing,ready,out_for_delivery),and(status.eq.delivered,created_at.gte.${todayIso})`)
        .not("number", "like", "DELETED_%")
        .order("created_at", { ascending: true });

      if (error) throw error;

      return data;
    },
  });

  const { data: orderCountByPhone = {} } = useQuery<Record<string, number>>({
    queryKey: ["kanban-repeat-phones", user?.tenantId],
    enabled: !!user?.tenantId,
    staleTime: 1000 * 60 * 2,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("orders")
        .select("customer_phone")
        .eq("tenant_id", user!.tenantId!)
        .not("number", "like", "DELETED_%")
        .order("created_at", { ascending: false })
        .limit(500);
      if (error || !data) return {};
      const map: Record<string, number> = {};
      for (const row of data) {
        const tail = String(row.customer_phone || "").replace(/\D/g, "").slice(-8);
        if (tail) map[tail] = (map[tail] || 0) + 1;
      }
      return map;
    },
  });

  const { data: unreadByOrder = {} } = useQuery<Record<string, number>>({
    queryKey: ["kanban-unread-chat", user?.tenantId],
    enabled: !!user?.tenantId,
    queryFn: async () => {
      const { data, error } = await (supabase.from("order_chat_messages" as never) as unknown as {
        select: (cols: string) => {
          eq: (c1: string, v1: string) => {
            eq: (c2: string, v2: string) => {
              is: (c3: string, v3: null) => Promise<{ data: Array<{ order_id: string | null }> | null; error: unknown }>;
            };
          };
        };
      })
        .select("order_id")
        .eq("tenant_id", user!.tenantId!)
        .eq("direction", "inbound")
        .is("read_at", null);

      if (error || !data) return {};
      const counts: Record<string, number> = {};
      for (const row of data) {
        if (!row.order_id) continue;
        counts[row.order_id] = (counts[row.order_id] || 0) + 1;
      }
      return counts;
    },
  });

  React.useEffect(() => {
    if (!user?.tenantId) return;
    const channel = supabase
      .channel(`kanban-live-${user.tenantId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "orders",
          filter: `tenant_id=eq.${user.tenantId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ["kanban-orders", user.tenantId] });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "order_chat_messages",
          filter: `tenant_id=eq.${user.tenantId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ["kanban-unread-chat", user.tenantId] });
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user?.tenantId, queryClient]);

  const handlePrint = (orderId: string) => {
    setPrintOrderId(orderId);
  };

  const handleViewDetails = (orderId: string) => {
    setViewOrderId(orderId);
  };

  const updateOrderStatus = async (orderId: string, newStatus: string) => {
    try {
      console.log('Updating order status:', { orderId, newStatus });
      
      // Otimista: Modificar o cache antes da solicitação para atualização imediata na UI
      queryClient.setQueryData(
        ["kanban-orders", user?.tenantId],
        (oldData: KanbanOrder[] | undefined) => {
          if (!oldData) return [];
          return oldData.map((order: KanbanOrder) => {
            if (order.id === orderId) {
              return { ...order, status: newStatus };
            }
            return order;
          });
        }
      );

      // Usar a função fornecida via props se existir
      if (onUpdateOrderStatus) {
        await onUpdateOrderStatus(orderId, newStatus as OrderStatus);
        await queryClient.invalidateQueries({ queryKey: ["kanban-orders", user?.tenantId] });
      } else {
        // Usar a implementação padrão como fallback
        const { error, data } = await supabase
          .from("orders")
          .update({ status: newStatus })
          .eq("id", orderId)
          .select();

        if (error) throw error;
        
        console.log('Order updated successfully:', data);
        toast.success(`Pedido atualizado para ${newStatus}`);
        await queryClient.invalidateQueries({ queryKey: ["kanban-orders", user?.tenantId] });
      }
      void notifyOrderStatus(orderId, newStatus).then((res) => {
        if (res?.sent) {
          toast.success("Cliente notificado no WhatsApp!");
        }
      });
    } catch (error: unknown) {
      console.error("Error updating order status:", error);
      toast.error("Erro ao atualizar status do pedido");

      // Reverter o cache em caso de erro
      await queryClient.invalidateQueries({ queryKey: ["kanban-orders"] });
    }
  };

  const handleConfirmOrder = async (orderId: string, currentStatus: string) => {
    const nextStatus = getNextStatus(currentStatus);
    await updateOrderStatus(orderId, nextStatus);
  };

  const handleCancelOrder = async (orderId: string) => {
    await updateOrderStatus(orderId, "canceled");
  };

  const getNextStatus = (currentStatus: string) => {
    switch (currentStatus) {
      case "pending":
        return "preparing";
      case "preparing":
        return "ready";
      case "ready":
        return "out_for_delivery";
      case "out_for_delivery":
        return "delivered";
      default:
        return currentStatus;
    }
  };

  const getPaymentMethodLabel = (methodId: string) => {
    const method = paymentMethods.find((m) => m.id === methodId);
    return method ? method.name : methodId;
  };

  const columns: KanbanColumn[] = [
    {
      title: "Pendentes",
      status: "pending",
      icon: <Clock className="h-5 w-5 text-yellow-500" />,
      orders: orders.filter(
        (order) =>
          order.status === "pending" && !order.number.startsWith("DELETED_")
      ),
    },
    {
      title: "Em Preparo",
      status: "preparing",
      icon: <Package className="h-5 w-5 text-blue-500" />,
      orders: orders.filter(
        (order) =>
          order.status === "preparing" && !order.number.startsWith("DELETED_")
      ),
    },
    {
      title: "Prontos",
      status: "ready",
      icon: <Check className="h-5 w-5 text-green-500" />,
      orders: orders.filter(
        (order) =>
          order.status === "ready" && !order.number.startsWith("DELETED_")
      ),
    },
    {
      title: "Em Entrega",
      status: "out_for_delivery",
      icon: <Truck className="h-5 w-5 text-indigo-500" />,
      orders: orders.filter(
        (order) =>
          order.status === "out_for_delivery" && !order.number.startsWith("DELETED_")
      ),
    },
    {
      title: "Finalizados",
      status: "delivered",
      icon: <CheckCircle className="h-5 w-5 text-emerald-500" />,
      orders: orders
        .filter(
          (order) =>
            order.status === "delivered" && !order.number.startsWith("DELETED_")
        )
        .slice()
        .reverse(),
    },
  ];

  const getNextActionLabel = (status: string) => {
    switch (status) {
      case "pending":
        return "Aceitar";
      case "preparing":
        return "Pronto";
      case "ready":
        return "Despachar";
      case "out_for_delivery":
        return "Finalizar";
      default:
        return "Avançar";
    }
  };

  const handleDragEnd = async (result: DropResult) => {
    if (!result.destination) return;

    const { draggableId, source, destination } = result;
    const sourceColumn = columns.find(
      (col) => col.status === source.droppableId
    );
    const destColumn = columns.find(
      (col) => col.status === destination.droppableId
    );

    if (
      !sourceColumn ||
      !destColumn ||
      source.droppableId === destination.droppableId
    )
      return;

    const order = sourceColumn.orders.find((o) => o.id === draggableId);
    if (!order) return;

    await updateOrderStatus(draggableId, destination.droppableId);
  };

  if (isLoading) {
    return (
      <div className="w-full p-8 flex justify-center items-center">
        <div className="flex flex-col items-center gap-2">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
          <p className="text-sm text-muted-foreground">Carregando pedidos...</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <DragDropContext onDragEnd={handleDragEnd}>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
          {columns.map((column) => {
            const columnTotal = column.orders.reduce(
              (acc, o) => acc + (Number(o.total) || 0),
              0
            );
            return (
            <Card key={column.status} className="bg-muted/50">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  {column.icon}
                  <span className="truncate">{column.title}</span>
                  <Badge variant="secondary" className="ml-auto shrink-0">
                    {column.orders.length}
                  </Badge>
                </CardTitle>
                <div className="text-xs font-semibold text-emerald-600">
                  {formatCurrencyBRL(columnTotal)}
                </div>
              </CardHeader>
              <Droppable droppableId={column.status}>
                {(provided) => (
                  <CardContent
                    className="space-y-3 max-h-[calc(100vh-300px)] overflow-y-auto overflow-x-hidden p-2.5"
                    ref={provided.innerRef}
                    {...provided.droppableProps}
                  >
                    {column.orders.length === 0 ? (
                      <div className="text-center py-6 text-sm text-muted-foreground">
                        Nenhum pedido nesta coluna
                      </div>
                    ) : (
                      column.orders.map((order, index) => (
                        <Draggable
                          key={order.id}
                          draggableId={order.id}
                          index={index}
                        >
                          {(provided) => (
                            <Card
                              ref={provided.innerRef}
                              {...provided.draggableProps}
                              {...provided.dragHandleProps}
                              className={cn(
                                "bg-card shadow-sm hover:shadow-md transition-all",
                                (order.status === "pending" || (unreadByOrder[order.id] ?? 0) > 0) &&
                                  "animate-kanban-vibrate ring-2 ring-amber-500/70 shadow-amber-500/20"
                              )}
                            >
                              <CardContent className="p-3">
                                <div className="flex justify-between items-start mb-2">
                                  <div className="flex items-center gap-2">
                                    <MoveVertical className="h-4 w-4 text-muted-foreground cursor-grab" />
                                    <span className="font-medium">
                                      #{order.number}
                                    </span>
                                    {order.status === "pending" && (
                                      <Badge className="bg-amber-500 text-white text-[10px] px-1.5 py-0">
                                        Novo
                                      </Badge>
                                    )}
                                    {(unreadByOrder[order.id] ?? 0) > 0 && (
                                      <Badge className="bg-emerald-500 text-white text-[10px] px-1.5 py-0">
                                        {unreadByOrder[order.id]} msg
                                      </Badge>
                                    )}
                                  </div>
                                  <div className="flex flex-col items-end">
                                    <span className="font-medium">
                                      {new Intl.NumberFormat("pt-BR", {
                                        style: "currency",
                                        currency: "BRL",
                                      }).format(order.total)}
                                    </span>
                                    <span className="text-xs text-muted-foreground">
                                      {getPaymentMethodLabel(
                                        order.payment_method
                                      )}
                                    </span>
                                  </div>
                                </div>

                                <div className="mb-2 flex flex-wrap items-center gap-1.5">
                                  <Badge
                                    variant="outline"
                                    className={cn(
                                      "px-2 py-0.5 text-xs font-medium",
                                      getOrderTypeInfo(order).bgColor
                                    )}
                                  >
                                    {getOrderTypeInfo(order).label}
                                  </Badge>
                                  {order.payment_status === "paid" ? (
                                    <Badge variant="outline" className="px-1.5 py-0.5 text-[10px] bg-emerald-100 text-emerald-800 border-emerald-200">
                                      Pago
                                    </Badge>
                                  ) : (
                                    <Badge variant="outline" className="px-1.5 py-0.5 text-[10px] bg-orange-100 text-orange-800 border-orange-200">
                                      A Cobrar
                                    </Badge>
                                  )}
                                  {(() => {
                                    const troco = extractTrocoLabel(order.notes);
                                    return troco ? (
                                      <Badge variant="outline" className="px-1.5 py-0.5 text-[10px] bg-amber-100 text-amber-900 border-amber-300 font-semibold">
                                        {troco}
                                      </Badge>
                                    ) : null;
                                  })()}
                                  {(() => {
                                    const cupom = extractCouponLabel(order);
                                    return cupom ? (
                                      <Badge variant="outline" className="px-1.5 py-0.5 text-[10px] bg-emerald-500/15 text-emerald-600 border-emerald-500/30 font-semibold">
                                        🎟️ {cupom}
                                      </Badge>
                                    ) : null;
                                  })()}
                                  {(() => {
                                    const tail = String(order.customer_phone || "").replace(/\D/g, "").slice(-8);
                                    return tail && (orderCountByPhone[tail] || 0) >= 2 ? (
                                      <Badge variant="outline" className="px-1.5 py-0.5 text-[10px] bg-blue-100 text-blue-800 border-blue-200">
                                        Cliente fiel
                                      </Badge>
                                    ) : null;
                                  })()}
                                  {order.status !== "delivered" && (() => {
                                    const elapsed = formatElapsedTime(order.created_at, nowMs);
                                    return elapsed ? (
                                      <span className="text-[10px] text-muted-foreground ml-auto">
                                        ⏱ {elapsed}
                                      </span>
                                    ) : null;
                                  })()}
                                </div>

                                <div>
                                  <p className="font-medium">
                                    {order.customer_name}
                                  </p>
                                  <div className="flex items-center text-sm text-muted-foreground mt-0.5">
                                    <Phone className="h-3 w-3 mr-1" />
                                    {order.customer_phone}
                                  </div>
                                </div>

                                {order.notes && order.notes.trim() !== "" && (
                                  <div className="mt-2 text-xs text-muted-foreground bg-muted/50 p-2 rounded-md">
                                    <p className="line-clamp-2">
                                      {order.notes}
                                    </p>
                                  </div>
                                )}

                                <div className="mt-3 pt-2 border-t border-border/50 space-y-2">
                                  <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-1">
                                      <Button
                                        size="icon"
                                        variant="ghost"
                                        title="Imprimir"
                                        className="h-7 w-7"
                                        onClick={() => handlePrint(order.id)}
                                      >
                                        <Printer className="h-4 w-4" />
                                      </Button>
                                      <Button
                                        size="icon"
                                        variant="ghost"
                                        title="Ver detalhes"
                                        className="h-7 w-7"
                                        onClick={() =>
                                          handleViewDetails(order.id)
                                        }
                                      >
                                        <Eye className="h-4 w-4" />
                                      </Button>
                                      <Button
                                        size="icon"
                                        variant="ghost"
                                        title="Conversar no WhatsApp"
                                        className={cn(
                                          "h-7 w-7 relative",
                                          (unreadByOrder[order.id] ?? 0) > 0
                                            ? "text-emerald-500 bg-emerald-500/10"
                                            : "text-emerald-600 hover:text-emerald-500"
                                        )}
                                        onClick={() =>
                                          setChatTarget({
                                            orderId: order.id,
                                            orderNumber: order.number,
                                            customerName: order.customer_name,
                                            customerPhone: order.customer_phone,
                                          })
                                        }
                                      >
                                        <MessageCircle className="h-4 w-4" />
                                      </Button>
                                    </div>
                                    {order.status !== "delivered" && (
                                      <Button
                                        size="icon"
                                        variant="ghost"
                                        title="Cancelar pedido"
                                        className="h-7 w-7 text-red-500 hover:text-red-400 hover:bg-red-500/10"
                                        onClick={() =>
                                          handleCancelOrder(order.id)
                                        }
                                      >
                                        <XCircle className="h-4 w-4" />
                                      </Button>
                                    )}
                                  </div>
                                  {order.status !== "delivered" && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="w-full h-8 text-xs font-semibold text-emerald-500 border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 hover:text-emerald-400"
                                      onClick={() =>
                                        handleConfirmOrder(
                                          order.id,
                                          order.status
                                        )
                                      }
                                    >
                                      <CheckCircle className="h-3.5 w-3.5 mr-1.5" />
                                      {getNextActionLabel(order.status)}
                                    </Button>
                                  )}
                                </div>
                              </CardContent>
                            </Card>
                          )}
                        </Draggable>
                      ))
                    )}
                    {provided.placeholder}
                  </CardContent>
                )}
              </Droppable>
            </Card>
            );
          })}
        </div>
      </DragDropContext>

      <PrintReceiptDialog
        orderId={printOrderId}
        open={printOrderId !== null}
        onClose={() => setPrintOrderId(null)}
      />

      <OrderDetailsDialog
        orderId={viewOrderId}
        open={viewOrderId !== null}
        onClose={() => setViewOrderId(null)}
      />

      <OrderChatDrawer
        target={chatTarget}
        open={chatTarget !== null}
        onClose={() => setChatTarget(null)}
      />
    </>
  );
}



