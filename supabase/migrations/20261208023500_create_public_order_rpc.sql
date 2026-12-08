-- ============================================================================
-- RPC atômica para criação de pedidos públicos no cardápio (Storefront)
-- Calcula preços de produtos, variações, adicionais, fracionados e taxa de
-- entrega diretamente no servidor, em uma única transação atômica.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.create_public_order(
  p_tenant_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_payment_method text,
  p_order_type text DEFAULT 'delivery',
  p_table_number text DEFAULT NULL,
  p_delivery_address text DEFAULT NULL,
  p_delivery_region_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_items jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order_id uuid;
  v_order_number text;
  v_delivery_fee numeric(10, 2) := 0;
  v_subtotal numeric(10, 2) := 0;
  v_total numeric(10, 2) := 0;
  v_item jsonb;
  v_product_id uuid;
  v_variation_id uuid;
  v_quantity integer;
  v_item_notes text;
  v_base_price numeric(10, 2);
  v_effective_base_price numeric(10, 2);
  v_addons_total numeric(10, 2);
  v_unit_price numeric(10, 2);
  v_item_total numeric(10, 2);
  v_order_item_id uuid;
  v_addon jsonb;
  v_addon_id uuid;
  v_addon_qty integer;
  v_addon_price numeric(10, 2);
  v_frac_id uuid;
  v_frac_prices numeric(10, 2)[];
  v_frac_price numeric(10, 2);
  v_frac_rule text;
  v_frac_sum numeric(10, 2);
  v_frac_max numeric(10, 2);
  v_payment_exists boolean;
BEGIN
  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Tenant não identificado para este pedido.';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'O carrinho está vazio.';
  END IF;

  IF p_order_type NOT IN ('delivery', 'takeaway', 'instore') THEN
    RAISE EXCEPTION 'Tipo de pedido inválido.';
  END IF;

  -- Validar método de pagamento pertencente ao tenant
  SELECT EXISTS (
    SELECT 1
    FROM public.payment_methods pm
    WHERE pm.id::text = p_payment_method
      AND pm.tenant_id = p_tenant_id
      AND pm.enabled = true
  ) INTO v_payment_exists;

  IF NOT v_payment_exists THEN
    RAISE EXCEPTION 'Forma de pagamento inválida ou desativada.';
  END IF;

  -- Buscar taxa de entrega autoritativa no servidor
  IF p_order_type = 'delivery' THEN
    IF p_delivery_region_id IS NULL THEN
      RAISE EXCEPTION 'Região de entrega não informada.';
    END IF;

    SELECT dr.fee
    INTO v_delivery_fee
    FROM public.delivery_regions dr
    WHERE dr.id = p_delivery_region_id
      AND dr.tenant_id = p_tenant_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Não realizamos entregas na região selecionada.';
    END IF;
  END IF;

  -- Criar pedido inicial (subtotal/total serão atualizados ao final da transação)
  INSERT INTO public.orders (
    tenant_id,
    customer_name,
    customer_phone,
    payment_method,
    payment_status,
    status,
    notes,
    subtotal,
    total,
    delivery_fee,
    discount,
    order_type,
    table_number,
    delivery_address,
    delivery_region_id
  )
  VALUES (
    p_tenant_id,
    trim(p_customer_name),
    trim(p_customer_phone),
    p_payment_method,
    'pending',
    'pending',
    NULLIF(trim(COALESCE(p_notes, '')), ''),
    0,
    0,
    v_delivery_fee,
    0,
    p_order_type,
    CASE WHEN p_order_type = 'instore' THEN NULLIF(trim(COALESCE(p_table_number, '')), '') ELSE NULL END,
    CASE WHEN p_order_type = 'delivery' THEN NULLIF(trim(COALESCE(p_delivery_address, '')), '') ELSE NULL END,
    CASE WHEN p_order_type = 'delivery' THEN p_delivery_region_id ELSE NULL END
  )
  RETURNING id, number INTO v_order_id, v_order_number;

  -- Processar itens e adicionais
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_product_id := (v_item->>'product_id')::uuid;
    v_variation_id := NULLIF(v_item->>'variation_id', '')::uuid;
    v_quantity := GREATEST(1, COALESCE((v_item->>'quantity')::integer, 1));
    v_item_notes := NULLIF(trim(COALESCE(v_item->>'notes', '')), '');

    -- Preço base do produto ou da variação no servidor
    IF v_variation_id IS NOT NULL THEN
      SELECT pv.price
      INTO v_base_price
      FROM public.product_variations pv
      JOIN public.products p ON p.id = pv.product_id
      WHERE pv.id = v_variation_id
        AND pv.product_id = v_product_id
        AND pv.tenant_id = p_tenant_id
        AND p.tenant_id = p_tenant_id
        AND p.available = true;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Variação do produto indisponível ou não encontrada.';
      END IF;
    ELSE
      SELECT p.price
      INTO v_base_price
      FROM public.products p
      WHERE p.id = v_product_id
        AND p.tenant_id = p_tenant_id
        AND p.available = true;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Produto indisponível ou não encontrado.';
      END IF;
    END IF;

    -- Verificar sabores fracionados (pizza/marmita fracionada), se houver
    v_effective_base_price := v_base_price;
    IF v_item ? 'fractional_addon_ids'
       AND jsonb_typeof(v_item->'fractional_addon_ids') = 'array'
       AND jsonb_array_length(v_item->'fractional_addon_ids') > 0 THEN

      v_frac_prices := ARRAY[v_base_price];
      FOR v_frac_id IN
        SELECT (val #>> '{}')::uuid
        FROM jsonb_array_elements(v_item->'fractional_addon_ids') AS val
      LOOP
        SELECT pa.price
        INTO v_frac_price
        FROM public.product_addons pa
        WHERE pa.id = v_frac_id
          AND pa.tenant_id = p_tenant_id;

        IF FOUND THEN
          v_frac_prices := array_append(v_frac_prices, v_frac_price);
        END IF;
      END LOOP;

      SELECT mg.pricing_rule
      INTO v_frac_rule
      FROM public.modifier_groups mg
      WHERE mg.tenant_id = p_tenant_id
        AND mg.behavior_type = 'fractional'
      LIMIT 1;

      SELECT sum(x), max(x)
      INTO v_frac_sum, v_frac_max
      FROM unnest(v_frac_prices) AS x;

      IF COALESCE(v_frac_rule, 'highest') = 'sum' THEN
        v_effective_base_price := round(v_frac_sum / array_length(v_frac_prices, 1), 2);
      ELSE
        v_effective_base_price := v_frac_max;
      END IF;
    END IF;

    -- Calcular adicionais normais
    v_addons_total := 0;
    IF v_item ? 'addons' AND jsonb_typeof(v_item->'addons') = 'array' THEN
      FOR v_addon IN SELECT * FROM jsonb_array_elements(v_item->'addons')
      LOOP
        v_addon_id := (v_addon->>'addon_id')::uuid;
        v_addon_qty := GREATEST(1, COALESCE((v_addon->>'quantity')::integer, 1));

        SELECT pa.price
        INTO v_addon_price
        FROM public.product_addons pa
        WHERE pa.id = v_addon_id
          AND pa.tenant_id = p_tenant_id;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'Adicional inválido ou não pertence ao restaurante.';
        END IF;

        v_addons_total := v_addons_total + round(v_addon_price * v_addon_qty, 2);
      END LOOP;
    END IF;

    v_unit_price := round(v_effective_base_price + v_addons_total, 2);
    v_item_total := round(v_unit_price * v_quantity, 2);
    v_subtotal := v_subtotal + v_item_total;

    INSERT INTO public.order_items (
      tenant_id,
      order_id,
      product_id,
      quantity,
      unit_price,
      total_price,
      notes
    )
    VALUES (
      p_tenant_id,
      v_order_id,
      v_product_id,
      v_quantity,
      v_unit_price,
      v_item_total,
      v_item_notes
    )
    RETURNING id INTO v_order_item_id;

    -- Inserir adicionais do item
    IF v_item ? 'addons' AND jsonb_typeof(v_item->'addons') = 'array' THEN
      FOR v_addon IN SELECT * FROM jsonb_array_elements(v_item->'addons')
      LOOP
        v_addon_id := (v_addon->>'addon_id')::uuid;
        v_addon_qty := GREATEST(1, COALESCE((v_addon->>'quantity')::integer, 1));

        SELECT pa.price
        INTO v_addon_price
        FROM public.product_addons pa
        WHERE pa.id = v_addon_id
          AND pa.tenant_id = p_tenant_id;

        INSERT INTO public.order_item_addons (
          tenant_id,
          order_item_id,
          addon_id,
          quantity,
          unit_price,
          total_price
        )
        VALUES (
          p_tenant_id,
          v_order_item_id,
          v_addon_id,
          v_addon_qty,
          round(v_addon_price, 2),
          round(v_addon_price * v_addon_qty, 2)
        );
      END LOOP;
    END IF;
  END LOOP;

  v_total := round(v_subtotal + v_delivery_fee, 2);

  UPDATE public.orders
  SET subtotal = round(v_subtotal, 2),
      total = v_total
  WHERE id = v_order_id;

  RETURN jsonb_build_object(
    'id', v_order_id,
    'number', v_order_number,
    'subtotal', round(v_subtotal, 2),
    'delivery_fee', v_delivery_fee,
    'total', v_total
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_public_order(uuid, text, text, text, text, text, text, uuid, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_order(uuid, text, text, text, text, text, text, uuid, text, jsonb) TO anon, authenticated;
