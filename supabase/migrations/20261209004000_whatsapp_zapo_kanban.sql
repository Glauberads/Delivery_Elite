-- ============================================================================
-- WhatsApp (Zapo) per-tenant sessions + Kanban real-time chat messages
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.tenant_whatsapp_sessions (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'disconnected'
    CHECK (status IN ('disconnected', 'connecting', 'qr_ready', 'connected')),
  qr_code text,
  phone_number text,
  last_error text,
  connected_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.tenant_whatsapp_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tenants can view own whatsapp session" ON public.tenant_whatsapp_sessions;
CREATE POLICY "Tenants can view own whatsapp session"
  ON public.tenant_whatsapp_sessions
  FOR SELECT
  USING (tenant_id = public.get_my_tenant_id());

CREATE TABLE IF NOT EXISTS public.order_chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  customer_phone text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  body text NOT NULL,
  wa_message_id text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_order_chat_messages_tenant_order
  ON public.order_chat_messages (tenant_id, order_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_order_chat_messages_tenant_phone
  ON public.order_chat_messages (tenant_id, customer_phone, created_at DESC);

ALTER TABLE public.order_chat_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tenants can view own order chat messages" ON public.order_chat_messages;
CREATE POLICY "Tenants can view own order chat messages"
  ON public.order_chat_messages
  FOR SELECT
  USING (tenant_id = public.get_my_tenant_id());

DROP POLICY IF EXISTS "Tenants can mark own order chat messages read" ON public.order_chat_messages;
CREATE POLICY "Tenants can mark own order chat messages read"
  ON public.order_chat_messages
  FOR UPDATE
  USING (tenant_id = public.get_my_tenant_id())
  WITH CHECK (tenant_id = public.get_my_tenant_id());

-- Enable Realtime for Kanban live updates
ALTER TABLE public.tenant_whatsapp_sessions REPLICA IDENTITY FULL;
ALTER TABLE public.order_chat_messages REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'tenant_whatsapp_sessions'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.tenant_whatsapp_sessions;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'order_chat_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.order_chat_messages;
  END IF;
END $$;
