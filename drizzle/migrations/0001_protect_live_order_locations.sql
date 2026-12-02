CREATE OR REPLACE FUNCTION public.set_order_live_location(
  p_order_id uuid,
  p_role text,
  p_lat numeric,
  p_lng numeric
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_order public.orders%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Sign in is required';
  END IF;
  IF p_lat IS NULL OR p_lat < -90 OR p_lat > 90 OR p_lng IS NULL OR p_lng < -180 OR p_lng > 180 THEN
    RAISE EXCEPTION 'Location coordinates are outside the valid range';
  END IF;

  SELECT orders.* INTO v_order
  FROM public.orders AS orders
  WHERE orders.id = p_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;
  IF v_order.status IN ('delivered'::public.order_status, 'cancelled'::public.order_status) THEN
    RAISE EXCEPTION 'Location sharing has ended for this order';
  END IF;

  IF p_role = 'customer' THEN
    IF v_order.customer_id <> v_user_id THEN
      RAISE EXCEPTION 'Forbidden';
    END IF;
    INSERT INTO public.live_locations (order_id, customer_lat, customer_lng, updated_at)
    VALUES (p_order_id, p_lat, p_lng, now())
    ON CONFLICT (order_id) DO UPDATE
    SET customer_lat = EXCLUDED.customer_lat,
        customer_lng = EXCLUDED.customer_lng,
        updated_at = EXCLUDED.updated_at;
  ELSIF p_role = 'agent' THEN
    IF v_order.agent_id IS DISTINCT FROM v_user_id
      OR NOT public.has_role(v_user_id, 'agent'::public.app_role) THEN
      RAISE EXCEPTION 'Forbidden';
    END IF;
    INSERT INTO public.live_locations (order_id, agent_lat, agent_lng, updated_at)
    VALUES (p_order_id, p_lat, p_lng, now())
    ON CONFLICT (order_id) DO UPDATE
    SET agent_lat = EXCLUDED.agent_lat,
        agent_lng = EXCLUDED.agent_lng,
        updated_at = EXCLUDED.updated_at;
  ELSE
    RAISE EXCEPTION 'Location role is invalid';
  END IF;

  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.set_order_live_location(uuid, text, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_order_live_location(uuid, text, numeric, numeric) TO authenticated;