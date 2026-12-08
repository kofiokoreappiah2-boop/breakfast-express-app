import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  calculatePayout,
  payoutEntrySchema,
  payoutWeek,
  saleDateSchema,
  summarizePayouts,
  type PayoutEntry,
} from "@/lib/payout-register";

async function payoutClient() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

export const getWeeklyPayouts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => z.object({ date: saleDateSchema }).parse(data))
  .handler(async ({ data, context }) => {
    const { assertOwner } = await import("@/lib/control-center.server");
    await assertOwner(context);
    const db = await payoutClient();
    const week = payoutWeek(data.date);
    const { data: entries, error } = await db
      .from("payout_sales_entries")
      .select(
        "id,sale_date,class_name,seller,payees,cash_pesewas,momo_pesewas,standard_margin_pesewas,allocation_units",
      )
      .gte("sale_date", week.start)
      .lt("sale_date", week.end)
      .order("sale_date", { ascending: false })
      .order("id")
      .returns<PayoutEntry[]>();
    if (error) throw new Error("Could not load the weekly payout register.");
    return { entries, people: summarizePayouts(entries) };
  });

export const recordPayoutSale = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => payoutEntrySchema.parse(data))
  .handler(async ({ data, context }) => {
    const { assertOwner } = await import("@/lib/control-center.server");
    await assertOwner(context);
    if (data.saleDate > new Date().toISOString().slice(0, 10)) {
      throw new Error("Choose today or an earlier sales date.");
    }
    const { margin, allocations } = calculatePayout(data.quantities);
    const db = await payoutClient();
    const { error } = await db.from("payout_sales_entries").insert({
      sale_date: data.saleDate,
      class_name: data.className,
      seller: data.seller,
      quantities: data.quantities,
      payees: data.payees,
      cash_pesewas: data.cashPesewas,
      momo_pesewas: data.momoPesewas,
      standard_margin_pesewas: margin,
      allocation_units: allocations,
      recorded_by: context.userId,
    });
    if (error?.code === "23505") {
      throw new Error("An entry already exists for this date, class and seller.");
    }
    if (error) throw new Error("Could not save the payout entry.");
    return { ok: true };
  });
