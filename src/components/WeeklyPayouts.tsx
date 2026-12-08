import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { formatCedis } from "@/lib/format";
import { getWeeklyPayouts, recordPayoutSale } from "@/lib/payout-register.functions";
import {
  businessAllocations,
  calculatePayout,
  emptyQuantities,
  payoutItems,
  payoutRoles,
} from "@/lib/payout-register";

const input = "mt-1 block w-full rounded-lg border bg-background px-3 py-2";
const button =
  "rounded-lg bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-50";
const paidRoles = payoutRoles.filter((role) => role.id !== "rep");
const today = () => new Date().toISOString().slice(0, 10);
const accrual = (units: number) => `GH₵${(units / 10000).toFixed(4)}`;

function pesewas(value: FormDataEntryValue | null) {
  const amount = String(value ?? "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(amount)) return Number.NaN;
  const [whole, fraction = ""] = amount.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export function WeeklyPayouts() {
  const [date, setDate] = useState(today);
  const [saleDate, setSaleDate] = useState(today);
  const [quantities, setQuantities] = useState(emptyQuantities);
  const [saved, setSaved] = useState(false);
  const queryClient = useQueryClient();
  const load = useServerFn(getWeeklyPayouts);
  const save = useServerFn(recordPayoutSale);
  const week = useQuery({
    queryKey: ["weekly-payouts", date],
    queryFn: () => load({ data: { date } }),
    enabled: Boolean(date),
  });
  const mutation = useMutation({
    mutationFn: (data: Parameters<typeof save>[0]["data"]) => save({ data }),
    onSuccess: (_, entry) => {
      setSaved(true);
      setDate(entry.saleDate);
      setQuantities(emptyQuantities);
      void queryClient.invalidateQueries({ queryKey: ["weekly-payouts"] });
    },
  });
  const preview = calculatePayout(quantities);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mutation.isPending) return;
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? "");
    setSaved(false);
    mutation.mutate({
      saleDate,
      className: field("className"),
      seller: field("seller"),
      payees: {
        delivery: field("delivery"),
        manager: field("manager"),
        social: field("social"),
        finance: field("finance"),
      },
      quantities,
      cashPesewas: pesewas(form.get("cash")),
      momoPesewas: pesewas(form.get("momo")),
    });
  }

  return (
    <section id="weekly-payouts" className="surface-card mt-6 space-y-5 p-5">
      <header>
        <h2 className="text-2xl font-bold">Weekly payouts</h2>
        <p className="text-sm text-muted-foreground">
          Paid class pop-up sales appear automatically. Enter paid quantities from off-app sales
          once per date, class and rep, and record that income in Finance.
        </p>
      </header>
      <details className="rounded-xl border p-4">
        <summary className="cursor-pointer font-semibold">Add itemised sales</summary>
        <form className="mt-4 space-y-4" onSubmit={submit}>
          <fieldset disabled={mutation.isPending} className="grid gap-3 sm:grid-cols-3">
            <label>
              Sale date
              <input
                type="date"
                required
                max={today()}
                value={saleDate}
                onChange={(event) => setSaleDate(event.target.value)}
                className={input}
              />
            </label>
            <label>
              Class
              <input
                name="className"
                minLength={2}
                maxLength={80}
                required
                placeholder="UCCSMS CO’28"
                className={input}
              />
            </label>
            <label>
              Sales rep
              <input name="seller" minLength={2} maxLength={80} required className={input} />
            </label>
            {payoutItems.map(({ id, label }) => (
              <label key={id}>
                {label}
                <input
                  type="number"
                  min="0"
                  max="10000"
                  step="1"
                  placeholder="0"
                  value={quantities[id] || ""}
                  onChange={(event) =>
                    setQuantities((current) => ({ ...current, [id]: Number(event.target.value) }))
                  }
                  className={input}
                />
              </label>
            ))}
            <label>
              Cash collected (GH₵)
              <input
                name="cash"
                type="number"
                min="0"
                step="0.01"
                required
                defaultValue="0"
                className={input}
              />
            </label>
            <label>
              MoMo collected (GH₵)
              <input
                name="momo"
                type="number"
                min="0"
                step="0.01"
                required
                defaultValue="0"
                className={input}
              />
            </label>
            {paidRoles.map(({ id, label }) => (
              <label key={id}>
                {label} payee
                <input name={id} minLength={2} maxLength={80} required className={input} />
              </label>
            ))}
          </fieldset>
          <p>
            Standard margin <strong>{formatCedis(preview.margin / 100)}</strong> · Rep commission{" "}
            <strong>{accrual(preview.allocations.rep)}</strong>
          </p>
          <button className={button} disabled={mutation.isPending || preview.margin <= 0}>
            {mutation.isPending ? "Saving…" : "Save sales entry"}
          </button>
          {mutation.error && <p role="alert">{mutation.error.message}</p>}
          {saved && <p role="status">Sales entry saved.</p>}
        </form>
      </details>
      <label className="block max-w-xs">
        Choose a date in the payout week
        <input
          type="date"
          value={date}
          onChange={(event) => setDate(event.target.value)}
          className={input}
        />
      </label>
      {date && week.isPending && <p>Loading weekly totals…</p>}
      {week.error && <p role="alert">{week.error.message}</p>}
      {week.data?.entries.length === 0 && <p>No itemised sales recorded for this week.</p>}
      {week.data && week.data.entries.length > 0 && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <section className="rounded-xl border p-4">
              <h3 className="font-bold">Amount due by payee</h3>
              <ul className="mt-2 divide-y">
                {week.data.people.map((person) => (
                  <li key={person.name} className="py-2">
                    <div className="flex justify-between gap-2">
                      <span>{person.name}</span>
                      <strong>{formatCedis(person.payablePesewas / 100)}</strong>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {payoutRoles
                        .filter((role) => person.roles[role.id] !== undefined)
                        .map((role) => `${role.label} ${accrual(person.roles[role.id]!)}`)
                        .join(" · ")}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
            <section className="rounded-xl border p-4">
              <h3 className="font-bold">Business allocations</h3>
              {businessAllocations.map((area) => {
                const total = week.data.entries.reduce(
                  (sum, entry) => sum + entry.allocation_units[area.id],
                  0,
                );
                return (
                  <p key={area.id} className="mt-2 flex justify-between gap-2">
                    <span>{area.label}</span>
                    <strong>{accrual(total)}</strong>
                  </p>
                );
              })}
            </section>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-left text-sm">
              <thead>
                <tr>
                  {["Sale date", "Class", "Rep", "Cash", "MoMo", "Margin"].map((heading) => (
                    <th key={heading} className="p-2">
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {week.data.entries.map((entry) => (
                  <tr className="border-t" key={entry.id}>
                    <td className="p-2">{entry.sale_date}</td>
                    <td className="p-2">{entry.class_name}</td>
                    <td className="p-2">{entry.seller}</td>
                    <td className="p-2">{formatCedis(entry.cash_pesewas / 100)}</td>
                    <td className="p-2">{formatCedis(entry.momo_pesewas / 100)}</td>
                    <td className="p-2">{formatCedis(entry.standard_margin_pesewas / 100)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
