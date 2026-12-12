import React, { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  UtensilsCrossed,
  Clock,
  Eye,
  Printer,
  CheckCircle2,
  Search,
  Loader2,
  Receipt,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { PrintReceiptDialog } from "./PrintReceiptDialog";
import { OrderDetailsDialog } from "./OrderDetailsDialog";

interface TableOrderItemAddon {
  quantity: number;
  addon: { name: string } | null;
}

interface TableOrderItem {
  id: string;
  quantity: number;
  total_price: number;
  notes?: string | null;
  product: { name: string } | null;
  addons?: TableOrderItemAddon[];
}

interface TableOrderRow {
  id: string;
  number: string | null;
  customer_name: string;
  customer_phone: string;
  status: string;
  payment_status: string;
  payment_method: string;
  total: number;
  table_number: string | null;
  order_type: string;
  created_at: string;
  items?: TableOrderItem[];
}

interface TableGroup {
  tableNumber: string;
  orders: TableOrderRow[];
  totalAmount: number;
  paidAmount: number;
  pendingAmount: number;
  openedAt: string;
  customerNames: string[];
}

const STATUS_LABELS: Record<string, { label: string; className: string }> = {
  pending: { label: "Pendente", className: "bg-yellow-100 text-yellow-800 border-yellow-200" },
  preparing: { label: "Em Preparo", className: "bg-blue-100 text-blue-800 border-blue-200" },
  ready: { label: "Pronto", className: "bg-green-100 text-green-800 border-green-200" },
  out_for_delivery: { label: "Em Entrega", className: "bg-indigo-100 text-indigo-800 border-indigo-200" },
  delivered: { label: "Entregue", className: "bg-emerald-100 text-emerald-800 border-emerald-200" },
};

function formatCurrency(value: number) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(value || 0);
}

function formatElapsed(isoDate: string) {
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(isoDate).getTime()) / 60000));
  if (diffMin < 60) return `${diffMin} min`;
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function TableTabsView() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [viewOrderId, setViewOrderId] = useState<string | null>(null);
  const [printOrderId, setPrintOrderId] = useState<string | null>(null);
  const [closingGroup, setClosingGroup] = useState<TableGroup | null>(null);
  const [isClosing, setIsClosing] = useState(false);

  const { data: orders = [], isLoading } = useQuery({
    queryKey: ["table-tabs-orders", user?.tenantId],
    enabled: !!user?.tenantId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("orders")
        .select(
          `
          id,
          number,
          customer_name,
          customer_phone,
          status,
          payment_status,
          payment_method,
          total,
          table_number,
          order_type,
          created_at,
          items:order_items(
            id,
            quantity,
            total_price,
            notes,
            product:products(name),
            addons:order_item_addons(
              quantity,
              addon:product_addons(name)
            )
          )
        `
        )
        .eq("tenant_id", user!.tenantId!)
        .not("table_number", "is", null)
        .neq("table_number", "")
        .neq("status", "canceled")
        .not("number", "like", "DELETED_%")
        .or("status.neq.delivered,payment_status.neq.paid")
        .order("created_at", { ascending: true });

      if (error) throw error;
      return (data || []) as unknown as TableOrderRow[];
    },
  });

  React.useEffect(() => {
    if (!user?.tenantId) return;
    const channel = supabase
      .channel(`table-tabs-live-${user.tenantId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "orders",
          filter: `tenant_id=eq.${user.tenantId}`,
        },
        () => {
          queryClient.invalidateQueries({ queryKey: ["table-tabs-orders", user.tenantId] });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user?.tenantId, queryClient]);

  const groups = useMemo<TableGroup[]>(() => {
    const map = new Map<string, TableOrderRow[]>();
    for (const order of orders) {
      const table = (order.table_number || "").trim();
      if (!table) continue;
      const list = map.get(table) || [];
      list.push(order);
      map.set(table, list);
    }

    const result: TableGroup[] = [];
    map.forEach((tableOrders, tableNumber) => {
      let totalAmount = 0;
      let paidAmount = 0;
      const names = new Set<string>();

      for (const o of tableOrders) {
        const val = Number(o.total) || 0;
        totalAmount += val;
        if (o.payment_status === "paid") {
          paidAmount += val;
        }
        if (o.customer_name?.trim()) {
          names.add(o.customer_name.trim());
        }
      }

      result.push({
        tableNumber,
        orders: tableOrders,
        totalAmount,
        paidAmount,
        pendingAmount: Math.max(0, totalAmount - paidAmount),
        openedAt: tableOrders[0].created_at,
        customerNames: Array.from(names),
      });
    });

    result.sort((a, b) =>
      a.tableNumber.localeCompare(b.tableNumber, "pt-BR", { numeric: true })
    );

    const term = search.trim().toLowerCase();
    if (!term) return result;
    return result.filter(
      (g) =>
        g.tableNumber.toLowerCase().includes(term) ||
        g.customerNames.some((n) => n.toLowerCase().includes(term)) ||
        g.orders.some((o) => (o.number || "").toLowerCase().includes(term))
    );
  }, [orders, search]);

  const handleCloseTable = async () => {
    if (!closingGroup) return;
    setIsClosing(true);
    try {
      const orderIds = closingGroup.orders.map((o) => o.id);
      const { error } = await supabase
        .from("orders")
        .update({
          status: "delivered",
          payment_status: "paid",
        })
        .in("id", orderIds);

      if (error) throw error;

      toast.success(
        `Mesa ${closingGroup.tableNumber} fechada (${orderIds.length} ${
          orderIds.length === 1 ? "pedido" : "pedidos"
        } quitados).`
      );
      setClosingGroup(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["table-tabs-orders"] }),
        queryClient.invalidateQueries({ queryKey: ["kanban-orders"] }),
        queryClient.invalidateQueries({ queryKey: ["orders"] }),
        queryClient.invalidateQueries({ queryKey: ["order-counts"] }),
      ]);
    } catch (err) {
      console.error("Erro ao fechar comanda da mesa:", err);
      toast.error("Não foi possível fechar a comanda da mesa.");
    } finally {
      setIsClosing(false);
    }
  };

  if (isLoading) {
    return (
      <div className="w-full p-8 flex justify-center items-center border rounded-md">
        <div className="flex flex-col items-center gap-2">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground">Carregando comandas das mesas...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative w-full sm:max-w-xs">
          <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Filtrar por mesa ou cliente..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <div className="text-sm text-muted-foreground">
          {groups.length} {groups.length === 1 ? "mesa aberta" : "mesas abertas"}
        </div>
      </div>

      {groups.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center space-y-2">
            <UtensilsCrossed className="h-10 w-10 mx-auto text-muted-foreground/60" />
            <p className="font-medium">Nenhuma comanda de mesa aberta no momento</p>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              Pedidos feitos pelo QR Code da mesa (?mesa=N) ou marcados como Consumo no Local aparecem agrupados aqui até o fechamento da conta.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {groups.map((group) => (
            <Card key={group.tableNumber} className="flex flex-col justify-between border-purple-500/20">
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="h-9 w-9 rounded-lg bg-purple-100 text-purple-700 flex items-center justify-center font-bold text-sm">
                      M{group.tableNumber}
                    </div>
                    <div>
                      <CardTitle className="text-base">Mesa {group.tableNumber}</CardTitle>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                        <span className="flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {formatElapsed(group.openedAt)}
                        </span>
                        <span>•</span>
                        <span>
                          {group.orders.length} {group.orders.length === 1 ? "pedido" : "pedidos"}
                        </span>
                      </div>
                    </div>
                  </div>

                  <Badge
                    variant="outline"
                    className={
                      group.pendingAmount > 0
                        ? "bg-amber-100 text-amber-800 border-amber-200"
                        : "bg-emerald-100 text-emerald-800 border-emerald-200"
                    }
                  >
                    {group.pendingAmount > 0 ? "Em aberto" : "Pago"}
                  </Badge>
                </div>

                {group.customerNames.length > 0 && (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground pt-2">
                    <Users className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{group.customerNames.join(", ")}</span>
                  </div>
                )}
              </CardHeader>

              <CardContent className="space-y-3 flex-1 flex flex-col justify-between">
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {group.orders.map((order) => {
                    const statusInfo = STATUS_LABELS[order.status] || {
                      label: order.status,
                      className: "bg-muted text-muted-foreground",
                    };
                    return (
                      <div
                        key={order.id}
                        className="rounded-md border bg-muted/30 p-2.5 text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 font-medium">
                            <span>#{order.number || order.id.slice(0, 6)}</span>
                            <Badge variant="outline" className={`text-[10px] px-1.5 py-0 ${statusInfo.className}`}>
                              {statusInfo.label}
                            </Badge>
                            {order.payment_status === "paid" ? (
                              <Badge variant="outline" className="text-[10px] px-1.5 py-0 bg-emerald-100 text-emerald-800 border-emerald-200">
                                Pago
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="text-[10px] px-1.5 py-0 bg-orange-100 text-orange-800 border-orange-200">
                                A Cobrar
                              </Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-1">
                            <span className="font-semibold">{formatCurrency(order.total)}</span>
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-6 w-6"
                              title="Ver detalhes"
                              onClick={() => setViewOrderId(order.id)}
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-6 w-6"
                              title="Imprimir pedido"
                              onClick={() => setPrintOrderId(order.id)}
                            >
                              <Printer className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>

                        {order.items && order.items.length > 0 && (
                          <ul className="space-y-0.5 text-muted-foreground">
                            {order.items.map((item) => (
                              <li key={item.id} className="flex justify-between gap-2">
                                <span className="truncate">
                                  {item.quantity}x {item.product?.name || "Item"}
                                  {item.addons && item.addons.length > 0
                                    ? ` (+${item.addons
                                        .map((a) => a.addon?.name)
                                        .filter(Boolean)
                                        .join(", ")})`
                                    : ""}
                                </span>
                                <span className="shrink-0">{formatCurrency(item.total_price)}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="border-t pt-3 space-y-2">
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>Total consumido</span>
                    <span>{formatCurrency(group.totalAmount)}</span>
                  </div>
                  {group.paidAmount > 0 && (
                    <div className="flex justify-between text-xs text-emerald-600">
                      <span>Já pago</span>
                      <span>- {formatCurrency(group.paidAmount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between items-center font-semibold text-base">
                    <span>A pagar</span>
                    <span className="text-primary">{formatCurrency(group.pendingAmount)}</span>
                  </div>

                  <Button
                    className="w-full mt-2"
                    onClick={() => setClosingGroup(group)}
                  >
                    <CheckCircle2 className="h-4 w-4 mr-2" />
                    Fechar Conta da Mesa {group.tableNumber}
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={closingGroup !== null} onOpenChange={(open) => !open && setClosingGroup(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Receipt className="h-5 w-5 text-primary" />
              Fechar Conta — Mesa {closingGroup?.tableNumber}
            </DialogTitle>
            <DialogDescription>
              Todos os {closingGroup?.orders.length} pedidos desta mesa serão marcados como{" "}
              <strong>Entregues</strong> e <strong>Pagos</strong>.
            </DialogDescription>
          </DialogHeader>

          {closingGroup && (
            <div className="space-y-3 py-2 text-sm">
              <div className="rounded-md border p-3 space-y-1.5 bg-muted/30">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Pedidos na comanda:</span>
                  <span className="font-medium">{closingGroup.orders.length}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Total consumido:</span>
                  <span>{formatCurrency(closingGroup.totalAmount)}</span>
                </div>
                {closingGroup.paidAmount > 0 && (
                  <div className="flex justify-between text-emerald-600">
                    <span>Já pago anteriormente:</span>
                    <span>{formatCurrency(closingGroup.paidAmount)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-base border-t pt-2">
                  <span>Saldo a receber agora:</span>
                  <span className="text-primary">{formatCurrency(closingGroup.pendingAmount)}</span>
                </div>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setClosingGroup(null)}
              disabled={isClosing}
            >
              Cancelar
            </Button>
            <Button onClick={handleCloseTable} disabled={isClosing}>
              {isClosing ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Fechando...
                </>
              ) : (
                "Confirmar Pagamento e Fechar"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
    </div>
  );
}
