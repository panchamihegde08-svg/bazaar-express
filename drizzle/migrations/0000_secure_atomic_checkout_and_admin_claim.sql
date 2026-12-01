CREATE OR REPLACE FUNCTION public.claim_first_admin()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Sign in is required';
  END IF;

  PERFORM pg_advisory_xact_lock(151515, 260001);

  IF public.has_role(v_user_id, 'admin'::public.app_role) THEN
    RETURN true;
  END IF;

  IF EXISTS (SELECT 1 FROM public.user_roles WHERE role = 'admin'::public.app_role) THEN
    RETURN false;
  END IF;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (v_user_id, 'admin'::public.app_role)
  ON CONFLICT (user_id, role) DO NOTHING;

  RETURN public.has_role(v_user_id, 'admin'::public.app_role);
END;
$$;
REVOKE ALL ON FUNCTION public.claim_first_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_first_admin() TO authenticated;

CREATE OR REPLACE FUNCTION public.place_order_atomic(
  p_items jsonb,
  p_address text,
  p_customer_lat numeric DEFAULT NULL,
  p_customer_lng numeric DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_coupon_code text DEFAULT NULL,
  p_use_wallet boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_line record;
  v_product public.products%ROWTYPE;
  v_coupon public.coupons%ROWTYPE;
  v_subtotal numeric(10,2) := 0;
  v_delivery_fee numeric(10,2) := 0;
  v_discount numeric(10,2) := 0;
  v_raw_discount numeric(10,2) := 0;
  v_total numeric(10,2) := 0;
  v_wallet_balance numeric(10,2) := 0;
  v_wallet_used numeric(10,2) := 0;
  v_coupon_code text := NULL;
  v_order_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Sign in is required';
  END IF;
  IF p_address IS NULL OR length(btrim(p_address)) < 5 OR length(p_address) > 500 THEN
    RAISE EXCEPTION 'Enter a complete delivery address';
  END IF;
  IF p_notes IS NOT NULL AND length(p_notes) > 500 THEN
    RAISE EXCEPTION 'Delivery notes are too long';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'The cart is invalid';
  END IF;
  IF jsonb_array_length(p_items) < 1 OR jsonb_array_length(p_items) > 50 THEN
    RAISE EXCEPTION 'The cart must contain between 1 and 50 items';
  END IF;
  IF (p_customer_lat IS NULL) <> (p_customer_lng IS NULL) THEN
    RAISE EXCEPTION 'Both location coordinates are required';
  END IF;
  IF p_customer_lat IS NOT NULL AND (p_customer_lat < -90 OR p_customer_lat > 90) THEN
    RAISE EXCEPTION 'Customer latitude is outside the valid range';
  END IF;
  IF p_customer_lng IS NOT NULL AND (p_customer_lng < -180 OR p_customer_lng > 180) THEN
    RAISE EXCEPTION 'Customer longitude is outside the valid range';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_items) AS item(product_id uuid, qty integer)
    WHERE item.product_id IS NULL OR item.qty IS NULL OR item.qty < 1 OR item.qty > 50
  ) THEN
    RAISE EXCEPTION 'Cart quantities are invalid';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_items) AS item(product_id uuid, qty integer)
    GROUP BY item.product_id
    HAVING sum(item.qty) > 50
  ) THEN
    RAISE EXCEPTION 'A product quantity cannot exceed 50';
  END IF;

  FOR v_line IN
    SELECT item.product_id, sum(item.qty)::integer AS qty
    FROM jsonb_to_recordset(p_items) AS item(product_id uuid, qty integer)
    GROUP BY item.product_id
    ORDER BY item.product_id
  LOOP
    SELECT product.* INTO v_product
    FROM public.products AS product
    WHERE product.id = v_line.product_id
      AND product.is_active = true
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'A product in your cart is no longer available';
    END IF;
    IF v_product.stock < v_line.qty THEN
      RAISE EXCEPTION 'Only % left for %', greatest(v_product.stock, 0), v_product.name;
    END IF;

    v_subtotal := v_subtotal + (v_product.price * v_line.qty);
  END LOOP;

  IF p_coupon_code IS NOT NULL AND length(btrim(p_coupon_code)) > 0 THEN
    v_coupon_code := upper(btrim(p_coupon_code));
    SELECT coupon.* INTO v_coupon
    FROM public.coupons AS coupon
    WHERE coupon.code = v_coupon_code
      AND coupon.is_active = true
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Invalid coupon code';
    END IF;
    IF v_coupon.expires_at IS NOT NULL AND v_coupon.expires_at <= now() THEN
      RAISE EXCEPTION 'Coupon expired';
    END IF;
    IF v_coupon.usage_limit IS NOT NULL AND v_coupon.used_count >= v_coupon.usage_limit THEN
      RAISE EXCEPTION 'Coupon usage limit reached';
    END IF;
    IF v_subtotal < v_coupon.min_order THEN
      RAISE EXCEPTION 'Minimum order ₹% required', to_char(v_coupon.min_order, 'FM999999990.00');
    END IF;

    IF v_coupon.discount_type = 'flat' THEN
      v_raw_discount := v_coupon.discount_value;
    ELSIF v_coupon.discount_type = 'percent' THEN
      v_raw_discount := round(v_subtotal * v_coupon.discount_value / 100, 2);
    ELSE
      RAISE EXCEPTION 'Coupon discount type is invalid';
    END IF;

    v_discount := greatest(0, least(v_subtotal, v_raw_discount));
    IF v_coupon.max_discount IS NOT NULL THEN
      v_discount := least(v_discount, v_coupon.max_discount);
    END IF;
  END IF;

  v_delivery_fee := CASE WHEN v_subtotal >= 199 THEN 0 ELSE 25 END;
  v_total := greatest(0, v_subtotal - v_discount + v_delivery_fee);

  IF coalesce(p_use_wallet, false) THEN
    SELECT profile.wallet_balance INTO v_wallet_balance
    FROM public.profiles AS profile
    WHERE profile.id = v_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Your account wallet is unavailable';
    END IF;
    v_wallet_used := least(v_wallet_balance, v_total);
    v_total := v_total - v_wallet_used;
  END IF;

  INSERT INTO public.orders (
    customer_id, subtotal, delivery_fee, discount, coupon_code, wallet_used,
    total, address, customer_lat, customer_lng, notes
  ) VALUES (
    v_user_id, v_subtotal, v_delivery_fee, v_discount, v_coupon_code, v_wallet_used,
    v_total, btrim(p_address), p_customer_lat, p_customer_lng, nullif(btrim(p_notes), '')
  ) RETURNING id INTO v_order_id;

  FOR v_line IN
    SELECT item.product_id, sum(item.qty)::integer AS qty
    FROM jsonb_to_recordset(p_items) AS item(product_id uuid, qty integer)
    GROUP BY item.product_id
    ORDER BY item.product_id
  LOOP
    SELECT product.* INTO v_product
    FROM public.products AS product
    WHERE product.id = v_line.product_id;

    INSERT INTO public.order_items (order_id, product_id, product_name, qty, price)
    VALUES (v_order_id, v_product.id, v_product.name, v_line.qty, v_product.price);

    UPDATE public.products
    SET stock = stock - v_line.qty
    WHERE id = v_product.id;
  END LOOP;

  IF v_wallet_used > 0 THEN
    UPDATE public.profiles
    SET wallet_balance = wallet_balance - v_wallet_used
    WHERE id = v_user_id;

    INSERT INTO public.wallet_transactions (user_id, amount, reason, order_id)
    VALUES (
      v_user_id,
      -v_wallet_used,
      'Used on order #' || upper(left(v_order_id::text, 8)),
      v_order_id
    );
  END IF;

  IF v_coupon_code IS NOT NULL THEN
    UPDATE public.coupons
    SET used_count = used_count + 1
    WHERE id = v_coupon.id;
  END IF;

  IF p_customer_lat IS NOT NULL AND p_customer_lng IS NOT NULL THEN
    INSERT INTO public.live_locations (order_id, customer_lat, customer_lng)
    VALUES (v_order_id, p_customer_lat, p_customer_lng);
  END IF;

  RETURN v_order_id;
END;
$$;
REVOKE ALL ON FUNCTION public.place_order_atomic(jsonb, text, numeric, numeric, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.place_order_atomic(jsonb, text, numeric, numeric, text, text, boolean) TO authenticated;