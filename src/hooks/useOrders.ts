import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  Order,
  PaymentMethod,
  OrderType,
  OrderStatus,
  PaymentStatus,
} from "@/types";
import { useAuth } from "@/contexts/AuthContext";

// Define database schema types
interface ProductFromDB {
  id: string;
  name: string;
  description?: string;
  price: number;
  category_id: string;
  image_url?: string;
  available: boolean;
  featured: boolean;
  created_at: string;
  updated_at: string;
}

interface AddonFromDB {
  id: string;
  name: string;
  description?: string;
  price: number;
  category_id?: string;
  available: boolean;
  created_at: string;
  updated_at: string;
}

type OrderFromDB = {
  id: string;
  number: string;
  customer_name: string;
  customer_phone: string;
  status: OrderStatus;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  subtotal: number;
  delivery_fee: number;
  discount: number;
  total: number;
  notes?: string;
  created_at: string;
  updated_at: string;
  items?: OrderItemFromDB[];
  order_type: OrderType;
  table_number?: string;
};

type OrderItemFromDB = {
  id: string;
  order_id: string;
  product_id: string;
  quantity: number;
  unit_price: number;
  total_price: number;
  notes?: string;
  created_at: string;
  product: ProductFromDB;
  addons?: OrderItemAddonFromDB[];
};

type OrderItemAddonFromDB = {
  id: string;
  order_item_id: string;
  addon_id: string;
  quantity: number;
  unit_price: number;
  total_price: number;
  created_at: string;
  addon: AddonFromDB;
};

// Define payment method types
export type PaymentMethodFromDB = {
  id: string;
  name: string;
  description?: string;
  icon?: string;
  enabled: boolean;
  display_order?: number;
  created_at?: string;
  updated_at?: string;
  restaurant_id?: string;
};

// Convert database schema to our app's type schema
function mapOrderFromDB(order: OrderFromDB): Order {
  return {
    id: order.id,
    number: order.number,
    customer: {
      id: "",
      name: order.customer_name,
      phone: order.customer_phone,
      email: "",
      createdAt: new Date(order.created_at),
    },
    items:
      order.items?.map((item) => ({
        id: item.id,
        product: {
          id: item.product.id,
          name: item.product.name,
          description: item.product.description,
          price: item.product.price,
          category: item.product.category_id,
          imageUrl: item.product.image_url,
          available: item.product.available,
          createdAt: new Date(item.product.created_at),
          updatedAt: new Date(item.product.updated_at),
        },
        quantity: item.quantity,
        price: item.total_price,
        basePrice: item.unit_price,
        addons:
          item.addons?.map((addon) => ({
            addon: {
              id: addon.addon.id,
              name: addon.addon.name,
              price: addon.addon.price,
            },
            quantity: addon.quantity,
            price: addon.total_price,
          })) || [],
        notes: item.notes,
      })) || [],
    status: order.status,
    paymentMethod: order.payment_method,
    paymentStatus: order.payment_status,
    subtotal: order.subtotal,
    deliveryFee: order.delivery_fee,
    discount: order.discount,
    total: order.total,
    notes: order.notes,
    createdAt: new Date(order.created_at),
    updatedAt: new Date(order.updated_at),
    orderType: order.order_type,
  };
}

export function useOrders() {
  const { user } = useAuth();

  return useQuery({
    queryKey: ["orders", user?.tenantId],
    enabled: !!user?.tenantId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("orders")
        .select(
          `
          *,
          items:order_items(
            *,
            product:products(*),
            addons:order_item_addons(
              *,
              addon:product_addons(*)
            )
          )
        `
        )
        .eq("tenant_id", user?.tenantId)
        .order("created_at", { ascending: false });

      if (error) {
        throw error;
      }

      return (data as unknown as OrderFromDB[]).map(mapOrderFromDB);
    },
  });
}

interface PaginatedOrdersParams {
  page?: number;
  limit?: number;
  searchQuery?: string;
  statusFilter?: string;
}

interface PaginatedOrdersResult {
  orders: Order[];
  totalCount: number;
  totalPages: number;
  currentPage: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export function usePaginatedOrders({
  page = 1,
  limit = 10,
  searchQuery = "",
  statusFilter = "all"
}: PaginatedOrdersParams = {}) {
  const { user } = useAuth();

  return useQuery({
    queryKey: ["orders", "paginated", page, limit, searchQuery, statusFilter, user?.tenantId],
    enabled: !!user?.tenantId,
    queryFn: async (): Promise<PaginatedOrdersResult> => {
      // Primeiro, vamos buscar o total de registros para calcular a paginação
      let countQuery = supabase
        .from("orders")
        .select("*", { count: "exact", head: true })
        .eq("tenant_id", user?.tenantId);

      // Aplicar filtros na contagem
      if (searchQuery) {
        countQuery = countQuery.or(
          `id.ilike.%${searchQuery}%,number.ilike.%${searchQuery}%,customer_name.ilike.%${searchQuery}%,customer_phone.ilike.%${searchQuery}%`
        );
      }

      if (statusFilter !== "all") {
        countQuery = countQuery.eq("status", statusFilter);
      }

      const { count, error: countError } = await countQuery;

      if (countError) {
        throw countError;
      }

      const totalCount = count || 0;
      const totalPages = Math.ceil(totalCount / limit);
      const offset = (page - 1) * limit;

      // Agora buscar os dados paginados
      let dataQuery = supabase
        .from("orders")
        .select(
          `
          *,
          items:order_items(
            *,
            product:products(*),
            addons:order_item_addons(
              *,
              addon:product_addons(*)
            )
          )
        `
        )
        .eq("tenant_id", user?.tenantId)
        .order("created_at", { ascending: false })
        .range(offset, offset + limit - 1);

      // Aplicar os mesmos filtros nos dados
      if (searchQuery) {
        dataQuery = dataQuery.or(
          `id.ilike.%${searchQuery}%,number.ilike.%${searchQuery}%,customer_name.ilike.%${searchQuery}%,customer_phone.ilike.%${searchQuery}%`
        );
      }

      if (statusFilter !== "all") {
        dataQuery = dataQuery.eq("status", statusFilter);
      }

      const { data, error } = await dataQuery;

      if (error) {
        throw error;
      }

      const orders = (data as unknown as OrderFromDB[]).map(mapOrderFromDB);

      return {
        orders,
        totalCount,
        totalPages,
        currentPage: page,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      };
    },
  });
}

export function useOrderCounts({
  searchQuery = "",
  statusFilter = "all",
}: {
  searchQuery?: string;
  statusFilter?: string;
} = {}) {
  const { user } = useAuth();

  return useQuery({
    queryKey: ["orders", "counts", searchQuery, statusFilter, user?.tenantId],
    enabled: !!user?.tenantId,
    queryFn: async () => {
      const buildCountQuery = (statuses: string[]) => {
        let q = supabase
          .from("orders")
          .select("*", { count: "exact", head: true })
          .eq("tenant_id", user!.tenantId!)
          .not("number", "like", "DELETED_%");

        if (searchQuery) {
          q = q.or(
            `id.ilike.%${searchQuery}%,number.ilike.%${searchQuery}%,customer_name.ilike.%${searchQuery}%,customer_phone.ilike.%${searchQuery}%`
          );
        }

        if (statusFilter !== "all") {
          const matching = statuses.filter((s) => s === statusFilter);
          if (matching.length === 0) return Promise.resolve({ count: 0, error: null });
          q = q.in("status", matching);
        } else {
          q = q.in("status", statuses);
        }

        return q;
      };

      const [pendingRes, completedRes, canceledRes] = await Promise.all([
        buildCountQuery(["pending", "confirmed", "preparing"]),
        buildCountQuery(["delivered", "ready"]),
        buildCountQuery(["canceled"]),
      ]);

      return {
        pending: pendingRes.count || 0,
        completed: completedRes.count || 0,
        canceled: canceledRes.count || 0,
      };
    },
  });
}

export async function fetchOrderById(tenantId: string, orderId: string): Promise<Order | null> {
  const { data, error } = await supabase
    .from("orders")
    .select(
      `
      *,
      items:order_items(
        *,
        product:products(*),
        addons:order_item_addons(
          *,
          addon:product_addons(*)
        )
      )
    `
    )
    .eq("tenant_id", tenantId)
    .eq("id", orderId)
    .maybeSingle();

  if (error || !data) return null;
  return mapOrderFromDB(data as unknown as OrderFromDB);
}

export function usePaymentMethods() {
  const { user } = useAuth();

  return useQuery({
    queryKey: ["paymentMethods", user?.tenantId],
    enabled: !!user?.tenantId,
    staleTime: 1000 * 60 * 10, // 10 minutos de cache
    refetchOnWindowFocus: false,
    queryFn: async () => {
      let query = supabase
        .from("payment_methods")
        .select("*")
        .eq("enabled", true)
        .order("display_order", { ascending: true });

      if (user?.tenantId) {
        query = query.eq("tenant_id", user.tenantId);
      }

      const { data, error } = await query;

      if (error) {
        throw error;
      }

      return data as PaymentMethodFromDB[];
    },
  });
}



