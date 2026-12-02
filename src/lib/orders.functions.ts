import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { canAgentAdvanceStatus } from "@/lib/order-rules";

const cartItem = z.object({
  product_id: z.string().uuid(),
  qty: z.number().int().positive().max(50),
});

export const placeOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({
      items: z.array(cartItem).min(1).max(50),
      address: z.string().min(5).max(500),
      customer_lat: z.number().nullable().optional(),
      customer_lng: z.number().nullable().optional(),
      notes: z.string().max(500).optional().nullable(),
      coupon_code: z.string().max(40).nullable().optional(),
      use_wallet: z.boolean().optional(),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    if ((data.customer_lat == null) !== (data.customer_lng == null)) {
      throw new Error("Both location coordinates are required");
    }

    const { data: orderId, error: placeError } = await context.supabase.rpc("place_order_atomic", {
      p_items: data.items,
      p_address: data.address,
      p_use_wallet: data.use_wallet ?? false,
      ...(data.customer_lat != null && data.customer_lng != null
        ? { p_customer_lat: data.customer_lat, p_customer_lng: data.customer_lng }
        : {}),
      ...(data.notes ? { p_notes: data.notes } : {}),
      ...(data.coupon_code ? { p_coupon_code: data.coupon_code } : {}),
    });
    if (placeError) throw new Error(placeError.message);
    if (!orderId) throw new Error("The order could not be created");

    const { data: order, error: orderError } = await context.supabase
      .from("orders")
      .select("*, order_items(*)")
      .eq("id", orderId)
      .single();
    if (orderError) throw new Error(orderError.message);
    return order;
  });


export const listMyOrders = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("orders")
      .select("*, order_items(*)")
      .eq("customer_id", context.userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const getOrder = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: order, error } = await context.supabase
      .from("orders")
      .select("*, order_items(*)")
      .eq("id", data.id)
      .single();
    if (error) throw new Error(error.message);
    return order;
  });

export const listAllOrders = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");
    const { data, error } = await context.supabase
      .from("orders")
      .select("*, order_items(*)")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const listAgentOrders = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: isAgent, error: agentError } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "agent",
    });
    const { data: isAdmin, error: adminError } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (agentError || adminError) throw new Error(agentError?.message ?? adminError?.message);
    if (!isAgent && !isAdmin) throw new Error("Forbidden");

    const { data, error } = await context.supabase
      .from("orders")
      .select("*, order_items(*)")
      .eq("agent_id", context.userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const assignAgent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ order_id: z.string().uuid(), agent_id: z.string().uuid().nullable() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");
    if (data.agent_id) {
      const { data: isAgent, error: roleError } = await context.supabase.rpc("has_role", {
        _user_id: data.agent_id,
        _role: "agent",
      });
      if (roleError) throw new Error(roleError.message);
      if (!isAgent) throw new Error("Choose an active delivery agent");
    }
    const { error } = await context.supabase
      .from("orders")
      .update({ agent_id: data.agent_id, status: data.agent_id ? "accepted" : "placed" })
      .eq("id", data.order_id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const updateOrderStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({
      order_id: z.string().uuid(),
      status: z.enum(["placed", "accepted", "picked", "out_for_delivery", "delivered", "cancelled"]),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { data: isAdmin, error: adminError } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (adminError) throw new Error(adminError.message);

    if (!isAdmin) {
      const { data: isAgent, error: agentError } = await context.supabase.rpc("has_role", {
        _user_id: context.userId,
        _role: "agent",
      });
      if (agentError) throw new Error(agentError.message);
      if (!isAgent) throw new Error("Forbidden");

      const { data: order, error: orderError } = await context.supabase
        .from("orders")
        .select("agent_id, status")
        .eq("id", data.order_id)
        .maybeSingle();
      if (orderError) throw new Error(orderError.message);
      if (!order || order.agent_id !== context.userId) throw new Error("Forbidden");
      if (!canAgentAdvanceStatus(order.status, data.status)) {
        throw new Error("Delivery status can only move to the next step");
      }
    }

    const { error } = await context.supabase.rpc("transition_order_status", {
      p_order_id: data.order_id,
      p_status: data.status,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const upsertLiveLocation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({
      order_id: z.string().uuid(),
      role: z.enum(["customer", "agent"]),
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.rpc("set_order_live_location", {
      p_order_id: data.order_id,
      p_role: data.role,
      p_lat: data.lat,
      p_lng: data.lng,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });
