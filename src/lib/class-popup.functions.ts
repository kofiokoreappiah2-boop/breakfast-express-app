import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Json } from "@/integrations/supabase/types";
import {
  maxPickupImageBytes,
  pickupImagePath,
  pickupImageUrl,
  storedPickupImagePath,
} from "@/lib/pickup-images";

export type PopupState = {
  run?: {
    id: string;
    label: string;
    open: boolean;
    taking_orders: boolean;
    access_code: string;
    settlement: Settlement | null;
  };
  profile?: {
    label: string;
    repName?: string;
    repTitle?: string;
    portrait?: string;
    momo?: string;
  };
  apron?: string;
  stock: { product_id: string; label: string; price: number; remaining: number }[];
  sales: {
    id: string;
    buyer: string;
    amount: number;
    status: "Pickup" | "Served" | "Completed" | "Cancelled";
    payment_reference?: string;
    payment_method?: "Cash" | "Mobile Money";
    payment_status?: string;
    items: { productId: string; label: string; quantity: number }[];
  }[];
};

export type Settlement = {
  cash: number;
  momo: number;
  reference?: string;
  leftovers: string;
  expectedCash: number;
  expectedMomo: number;
  cashVerified?: string;
  momoVerified?: string;
};

export type PopupClass = {
  id: string;
  label: string;
  code: string;
  active: boolean;
  rep_email?: string;
  rep_name?: string;
  rep_title?: string | null;
  momo?: string;
  portrait?: string;
  portraitPreview?: string;
  payees: Partial<Record<"delivery" | "manager" | "social" | "finance", string>>;
};

const uuid = z.string().uuid();
const items = z
  .record(uuid, z.number().int().min(1).max(1000))
  .refine(
    (value) => Object.keys(value).length > 0 && Object.keys(value).length <= 30,
    "Select between one and 30 products.",
  );
const payment = z.enum(["Cash", "Mobile Money"]);
const reference = z.string().trim().max(100).optional();
const order = z.object({ popupId: uuid, items, requestId: uuid });
const saleAction = z.object({ popupId: uuid, saleId: uuid });
const amount = z.number().int().min(0).max(10_000_000);
const sellerAction = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("open"),
    label: z.string().trim().min(2).max(80),
    classId: uuid.optional(),
    items,
  }),
  z.object({ action: z.literal("close"), popupId: uuid }),
  z.object({ action: z.literal("stop"), popupId: uuid }),
  order.extend({ action: z.literal("topup") }),
  order.extend({ action: z.literal("quick"), buyer: z.string().trim().min(2).max(80) }),
  saleAction.extend({ action: z.literal("complete"), payment, reference }),
  saleAction.extend({ action: z.literal("serve") }),
  saleAction.extend({ action: z.literal("cancel") }),
  z.object({
    action: z.literal("settle"),
    popupId: uuid,
    cash: amount,
    momo: amount,
    reference,
    leftovers: z.string().trim().max(500),
  }),
  z.object({
    action: z.literal("verifySettlement"),
    popupId: uuid,
    method: z.enum(["cash", "momo"]),
  }),
]);

async function database() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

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
  .handler(async ({ data }) => {
    const state = await popupRpc<PopupState>("browse", data);
    if (!state.profile && !state.run) return state;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = await database();
    const [{ data: settings }, { data: group }] = await Promise.all([
      supabaseAdmin
        .from("business_settings")
        .select("popup_apron_url")
        .eq("id", true)
        .maybeSingle(),
      state.profile
        ? db
            .from("popup_classes")
            .select("rep_title")
            .eq("code", data.code)
            .eq("active", true)
            .maybeSingle()
        : { data: null },
    ]);
    if (state.profile && group?.rep_title) state.profile.repTitle = group.rep_title;
    return { ...state, apron: settings?.popup_apron_url ?? undefined };
  });

export const reserveClassPickup = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    order.extend({ buyer: z.string().trim().min(2).max(80), code: uuid }).parse(input),
  )
  .handler(({ data }) => popupRpc<{ ok: boolean }>("reserve", data));

export const loadClassPopupSeller = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z.object({ classId: uuid.optional(), popupId: uuid.optional() }).parse(input ?? {}),
  )
  .handler(async ({ context, data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [state, products] = await Promise.all([
      popupRpc<PopupState>("seller", data, context.userId),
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
    if (data.action === "settle" && data.momo > 0 && !data.reference) {
      throw new Error("Enter the MoMo handover reference.");
    }
    return popupRpc<{ ok: boolean }>(data.action, data, context.userId);
  });

export const listPopupClasses = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: roles } = await context.supabase
      .from("user_roles")
      .select("role")
      .eq("active", true)
      .eq("user_id", context.userId);
    const isOwner = Boolean(roles?.some(({ role }) => role === "owner" || role === "admin"));
    const db = await database();
    const query = db
      .from("popup_classes")
      .select(
        isOwner
          ? "id,label,code,active,rep_email,rep_name,rep_title,momo,portrait,payees"
          : "id,label,code,active,rep_name,momo,portrait",
      )
      .order("label");
    const { data, error } = await (
      isOwner ? query : query.eq("rep_id", context.userId).eq("active", true)
    ).returns<PopupClass[]>();
    if (error) throw new Error("Could not load your classes.");
    if (!isOwner) return { isOwner, classes: data, apron: null };

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { signImagePaths } = await import("@/lib/images.server");
    const [settings, previews] = await Promise.all([
      supabaseAdmin.from("business_settings").select("popup_apron_url").eq("id", true).single(),
      signImagePaths(
        data.flatMap(({ portrait }) => {
          const path = storedPickupImagePath(portrait);
          return path ? [path] : [];
        }),
      ),
    ]);
    const classes = data.map((group) => {
      const portraitPreview = previews[storedPickupImagePath(group.portrait) ?? ""];
      return portraitPreview ? { ...group, portraitPreview } : group;
    });
    return { isOwner, classes, apron: settings.data?.popup_apron_url };
  });

export const loadPopupHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z.object({ classId: uuid.optional(), offset: z.number().int().min(0) }).parse(input),
  )
  .handler(({ context, data }) =>
    popupRpc<{ id: string; created_at: string; label: string }[]>("history", data, context.userId),
  );

const shortName = z.string().trim().min(2).max(80);
export const configurePopupClass = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        id: uuid.optional(),
        label: shortName,
        repEmail: z.string().trim().email().optional(),
        repName: shortName.optional(),
        repTitle: shortName.optional(),
        momo: z
          .string()
          .trim()
          .regex(/^0\d{9}$/)
          .optional(),
        payees: z.object({
          delivery: shortName.optional(),
          manager: shortName.optional(),
          social: shortName.optional(),
          finance: shortName.optional(),
        }),
        active: z.boolean(),
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { assertOwner } = await import("@/lib/control-center.server");
    await assertOwner(context);
    const db = await database();
    const { error } = await db.rpc("configure_popup_class_with_title", {
      p_id: data.id ?? null,
      p_label: data.label,
      p_email: data.repEmail ?? null,
      p_rep_name: data.repName ?? null,
      p_rep_title: data.repTitle ?? null,
      p_momo: data.momo ?? null,
      p_payees: data.payees,
      p_active: data.active,
    });
    if (error)
      throw new Error(error.code === "P0001" ? error.message : "Could not save the class setup.");
    return { ok: true };
  });

const pickupImageChange = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("upload"),
    type: z.enum(["image/webp", "image/jpeg"]),
    base64: z
      .string()
      .min(16)
      .max(Math.ceil(maxPickupImageBytes / 3) * 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  }),
  z.object({
    action: z.literal("url"),
    url: z
      .string()
      .trim()
      .url()
      .startsWith("https://")
      .max(500)
      .refine(
        (url) => !storedPickupImagePath(url),
        "Choose Upload image for Einyornose-hosted photos.",
      ),
  }),
  z.object({ action: z.literal("remove") }),
]);
export type PickupImageChange = z.infer<typeof pickupImageChange>;

export const savePickupImage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        classId: uuid.optional(),
        previous: z.string().max(500).nullable(),
        change: pickupImageChange,
      })
      .parse(input),
  )
  .handler(async ({ context, data: { classId, previous, change } }) => {
    const { assertOwner, storeImageBytes, removeImage } =
      await import("@/lib/control-center.server");
    await assertOwner(context);
    const db = await database();
    const table = classId
      ? { name: "popup_classes", column: "portrait", id: classId }
      : { name: "business_settings", column: "popup_apron_url", id: true };
    let path: string | undefined;
    let url = change.action === "url" ? change.url : null;

    if (change.action === "upload") {
      const bytes = Uint8Array.from(atob(change.base64), (value) => value.charCodeAt(0));
      const webp = change.type === "image/webp";
      const valid = webp
        ? new TextDecoder().decode(bytes.slice(0, 4)) === "RIFF" &&
          new TextDecoder().decode(bytes.slice(8, 12)) === "WEBP"
        : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
      if (!valid || bytes.length > maxPickupImageBytes)
        throw new Error("Upload a processed WebP or JPEG image.");
      const file = crypto.randomUUID() + (webp ? ".webp" : ".jpg");
      path = pickupImagePath(file);
      if (!path) throw new Error("Could not name the image.");
      await storeImageBytes(path, change.type, bytes);
      url = pickupImageUrl(file);
    }

    const update = db
      .from(table.name)
      .update({ [table.column]: url })
      .eq("id", table.id);
    const { data: saved, error } = await (
      previous === null ? update.is(table.column, null) : update.eq(table.column, previous)
    )
      .select("id")
      .maybeSingle();
    if (error) throw new Error("Could not save the pickup image. Refresh before retrying.");
    if (!saved) {
      await removeImage(path);
      throw new Error("The image setting changed. Refresh and try again.");
    }
    if (previous !== url) await removeImage(storedPickupImagePath(previous));
    return { ok: true };
  });
