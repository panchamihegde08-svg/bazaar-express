import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";

function createPublicShopClient() {
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) throw new Error("The shop catalog is temporarily unavailable");

  return createClient<Database>(url, key, {
    global: {
      fetch: (input, init) => {
        const headers = new Headers(
          typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
        );
        if (init?.headers) {
          new Headers(init.headers).forEach((value, name) => headers.set(name, value));
        }
        if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`) {
          headers.delete("Authorization");
        }
        headers.set("apikey", key);
        return fetch(input, { ...init, headers });
      },
    },
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
  });
}

export const getActiveHomeBanners = createServerFn({ method: "GET" }).handler(async () => {
  const { data, error } = await createPublicShopClient()
    .from("banners")
    .select("id, title, subtitle, image_url, link_slug")
    .eq("is_active", true)
    .order("sort_order")
    .limit(6);

  if (error) {
    console.error("Could not load active shop offers", error.message);
    return [];
  }
  return data ?? [];
});

export const getPublicProductPage = createServerFn({ method: "GET" })
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const client = createPublicShopClient();
    const { data: product, error } = await client
      .from("products")
      .select("*")
      .eq("id", data.id)
      .eq("is_active", true)
      .maybeSingle();

    if (error) throw new Error("Could not load this product");
    if (!product) return { product: null, related: [] };

    if (!product.category_id) return { product, related: [] };
    const { data: related, error: relatedError } = await client
      .from("products")
      .select("*")
      .eq("is_active", true)
      .eq("category_id", product.category_id)
      .neq("id", product.id)
      .limit(6);

    if (relatedError) throw new Error("Could not load similar products");
    return { product, related: related ?? [] };
  });