import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Json } from "@/integrations/supabase/types";

export type PopupState = {
  run?: { id: string; label: string; open: boolean; access_code: string };
  stock: { product_id: string; label: string; price: number; remaining: number }[];
  sales: {
    id: string;
    buyer: string;
    amount: number;
    status: "Pickup" | "Completed" | "Cancelled";
    items: { productId: string; label: string; quantity: number }[];
  }[];
};

const uuid = z.string().uuid();
const items = z
  .record(uuid, z.number().int().min(1).max(1000))
  .refine(
    (value) => Object.keys(value).length > 0 && Object.keys(value).length <= 30,
    "Select between one and 30 products.",
  );
const payment = z.enum(["Cash", "Mobile Money"]);
const order = z.object({ popupId: uuid, items, requestId: uuid });
const sellerAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("open"), label: z.string().trim().min(2).max(80), items }),
  z.object({ action: z.literal("close"), popupId: uuid }),
  order.extend({ action: z.literal("quick"), payment }),
  z.object({ action: z.literal("complete"), popupId: uuid, saleId: uuid, payment }),
  z.object({ action: z.literal("cancel"), popupId: uuid, saleId: uuid }),
]);

async function popupRpc<T>(action: string, data: Json = {}, staff?: string): Promise<T> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // The pilot migration adds this RPC. Keep its contract local until schema types are regenerated.
  const rpc = supabaseAdmin.rpc.bind(supabaseAdmin) as unknown as (
    name: "class_popup_action",
    args: { p_action: string; p_data: Json; p_staff?: string },
  ) => PromiseLike<{ data: unknown; error: { code: string; message: string } | null }>;
  const result = await rpc("class_popup_action", {
    p_action: action,
    p_data: data,
    ...(staff ? { p_staff: staff } : {}),
  });
  if (result.error) {
    if (result.error.code === "P0001") throw new Error(result.error.message);
    if (result.error.code === "23505" && action === "open") {
      throw new Error("A class pop-up is already open.");
    }
    throw new Error("Could not update the class pop-up. Please try again.");
  }
  return result.data as T;
}

export const browseClassPopup = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ code: uuid }).parse(input))
  .handler(({ data }) => popupRpc<PopupState>("browse", data));

export const reserveClassPickup = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    order.extend({ buyer: z.string().trim().min(2).max(80), code: uuid }).parse(input),
  )
  .handler(({ data }) => popupRpc<{ ok: boolean }>("reserve", data));

export const loadClassPopupSeller = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { assertOwner } = await import("@/lib/control-center.server");
    await assertOwner(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [state, products] = await Promise.all([
      popupRpc<PopupState>("seller", {}, context.userId),
      supabaseAdmin
        .from("products")
        .select("id, name, size")
        .eq("kind", "item")
        .gt("price", 0)
        .order("sort_order"),
    ]);
    if (products.error) throw new Error("Could not load the menu.");
    return { ...state, products: products.data };
  });

export const updateClassPopup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => sellerAction.parse(input))
  .handler(async ({ context, data }) => {
    const { assertOwner } = await import("@/lib/control-center.server");
    await assertOwner(context);
    return popupRpc<{ ok: boolean }>(data.action, data, context.userId);
  });
