import { z } from "zod";

export const payoutItems = [
  { id: "koko", label: "Hausa koko", margin: 100 },
  { id: "small", label: "Small bofrot", margin: 100 },
  { id: "large", label: "Large bofrot", margin: 100 },
  { id: "koose", label: "Koose", margin: 50 },
  { id: "milk", label: "Milk", margin: 50 },
  { id: "groundnuts", label: "Groundnuts", margin: 50 },
] as const;

export const payoutRoles = [
  { id: "rep", label: "Sales rep", percent: 25 },
  { id: "delivery", label: "Delivery", percent: 12 },
  { id: "manager", label: "Manager", percent: 5 },
  { id: "social", label: "Social media", percent: 5 },
  { id: "finance", label: "Finance", percent: 5 },
] as const;

export const businessAllocations = [
  { id: "operations", label: "Operations budget", percent: 13 },
  { id: "reserve", label: "Business reserve", percent: 10 },
  { id: "surplus", label: "Retained surplus", percent: 25 },
] as const;

export type ItemId = (typeof payoutItems)[number]["id"];
export type PayRole = (typeof payoutRoles)[number]["id"];
export type AllocationId = PayRole | (typeof businessAllocations)[number]["id"];

export const saleDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((date) => {
    const parsed = new Date(`${date}T00:00:00Z`);
    return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date;
  }, "Choose a valid date.");

const count = z.number().int().min(0).max(10000);
const name = z.string().trim().min(2).max(80);
const amount = z.number().int().min(0).max(10_000_000);
export const payoutEntrySchema = z
  .object({
    saleDate: saleDateSchema,
    className: name,
    seller: name,
    quantities: z.object({
      koko: count,
      small: count,
      large: count,
      koose: count,
      milk: count,
      groundnuts: count,
    }),
    payees: z.object({ delivery: name, manager: name, social: name, finance: name }),
    cashPesewas: amount,
    momoPesewas: amount,
  })
  .refine(
    (entry) => Object.values(entry.quantities).some((quantity) => quantity > 0),
    "Enter a paid quantity.",
  )
  .refine(
    (entry) => entry.cashPesewas + entry.momoPesewas > 0,
    "Enter the cash or MoMo collected.",
  );

export const emptyQuantities: Record<ItemId, number> = {
  koko: 0,
  small: 0,
  large: 0,
  koose: 0,
  milk: 0,
  groundnuts: 0,
};

export function calculatePayout(quantities: Record<ItemId, number>) {
  const margin = payoutItems.reduce((sum, item) => sum + quantities[item.id] * item.margin, 0);
  // Store hundredths of a pesewa as integers. Round only after summing a person's week.
  const allocations = {} as Record<AllocationId, number>;
  for (const role of [...payoutRoles, ...businessAllocations]) {
    allocations[role.id] = margin * role.percent;
  }
  return { margin, allocations };
}

export function payoutWeek(date: string) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  const start = day.toISOString().slice(0, 10);
  day.setUTCDate(day.getUTCDate() + 7);
  return { start, end: day.toISOString().slice(0, 10) };
}

export type PayoutEntry = {
  id: string;
  sale_date: string;
  class_name: string;
  seller: string;
  payees: Record<Exclude<PayRole, "rep">, string>;
  cash_pesewas: number;
  momo_pesewas: number;
  standard_margin_pesewas: number;
  allocation_units: Record<AllocationId, number>;
};

export function summarizePayouts(entries: PayoutEntry[]) {
  const people = new Map<
    string,
    { name: string; roles: Partial<Record<PayRole, number>>; units: number }
  >();
  for (const entry of entries) {
    for (const role of payoutRoles) {
      const name = role.id === "rep" ? entry.seller : entry.payees[role.id];
      const key = name.toLowerCase();
      const person = people.get(key) ?? { name, roles: {}, units: 0 };
      const amount = entry.allocation_units[role.id];
      person.roles[role.id] = (person.roles[role.id] ?? 0) + amount;
      person.units += amount;
      people.set(key, person);
    }
  }
  return [...people.values()].map((person) => ({
    ...person,
    payablePesewas: Math.floor((person.units + 50) / 100),
  }));
}
