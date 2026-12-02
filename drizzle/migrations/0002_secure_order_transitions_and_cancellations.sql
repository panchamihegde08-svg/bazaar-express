DROP POLICY IF EXISTS orders_agent_update ON public.orders;
DROP POLICY IF EXISTS live_locations_update_participant ON public.live_locations;
DROP POLICY IF EXISTS live_locations_upsert_customer ON public.live_locations;

CREATE OR REPLACE FUNCTION public.transition_order_status(
  p_order_id uuid,
  p_status public.order_status
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_order public.orders%ROWTYPE;
  v_is_admin boolean;
  v_is_agent boolean;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Sign in is required';
  END IF;

  SELECT orders.* INTO v_order
  FROM public.orders AS orders
  WHERE orders.id = p_order_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;
  IF v_order.status = p_status THEN
    RETURN true;
  END IF;
  IF v_order.status IN ('delivered'::public.order_status, 'cancelled'::public.order_status) THEN
    RAISE EXCEPTION 'This order is already complete';
  END IF;

  v_is_admin := public.has_role(v_user_id, 'admin'::public.app_role);
  IF NOT v_is_admin THEN
    v_is_agent := public.has_role(v_user_id, 'agent'::public.app_role);
    IF NOT v_is_agent OR v_order.agent_id IS DISTINCT FROM v_user_id THEN
      RAISE EXCEPTION 'Forbidden';
    END IF;
    IF NOT (
      (v_order.status = 'accepted'::public.order_status AND p_status = 'picked'::public.order_status)
      OR (v_order.status = 'picked'::public.order_status AND p_status = 'out_for_delivery'::public.order_status)
      OR (v_order.status = 'out_for_delivery'::public.order_status AND p_status = 'delivered'::public.order_status)
    ) THEN
      RAISE EXCEPTION 'Delivery status can only move to the next step';
    END IF;
  END IF;

  IF p_status = 'cancelled'::public.order_status THEN
    UPDATE public.products AS product
    SET stock = product.stock + item.qty
    FROM public.order_items AS item
    WHERE item.order_id = v_order.id
      AND product.id = item.product_id;

    IF v_order.wallet_used > 0 THEN
      UPDATE public.profiles
      SET wallet_balance = wallet_balance + v_order.wallet_used
      WHERE id = v_order.customer_id;
      INSERT INTO public.wallet_transactions (user_id, amount, reason, order_id)
      VALUES (
        v_order.customer_id,
        v_order.wallet_used,
        'Refunded for cancelled order #' || upper(left(v_order.id::text, 8)),
        v_order.id
      );
    END IF;

    IF v_order.coupon_code IS NOT NULL THEN
      UPDATE public.coupons
      SET used_count = greatest(used_count - 1, 0)
      WHERE code = v_order.coupon_code;
    END IF;
  END IF;

  UPDATE public.orders
  SET status = p_status
  WHERE id = v_order.id;

  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.transition_order_status(uuid, public.order_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_order_status(uuid, public.order_status) TO authenticated;