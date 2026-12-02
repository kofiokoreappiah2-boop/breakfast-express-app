import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { PopupQuantities, selectedQuantities } from "@/components/PopupQuantities";
import { StaffNav } from "@/components/StaffNav";
import { loadClassPopupSeller, updateClassPopup } from "@/lib/class-popup.functions";
import { formatCedis } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/staff/class-popup")({
  head: () => ({
    meta: [{ title: "Class pop-up — Einyornose" }, { name: "robots", content: "noindex" }],
  }),
  component: Seller,
});

const buttonClass = "rounded-lg border px-3 py-2 font-semibold disabled:opacity-50";
const payments = ["Cash", "Mobile Money"] as const;

function Seller() {
  const load = useServerFn(loadClassPopupSeller);
  const update = useServerFn(updateClassPopup);
  const [label, setLabel] = useState("UCC SMS Class of 2028");
  const [values, setValues] = useState<Record<string, number>>({});
  const [quickId, setQuickId] = useState("");
  const state = useQuery({
    queryKey: ["popup-seller"],
    queryFn: () => load({}),
    refetchInterval: 6000,
    retry: false,
  });
  const action = useMutation({
    mutationFn: (data: Parameters<typeof update>[0]["data"]) => update({ data }),
    onSuccess: (_, data) => {
      if (data.action === "open" || data.action === "quick") setValues({});
      if (data.action === "quick") setQuickId("");
    },
    onSettled: () => state.refetch(),
  });
  const run = state.data?.run;
  const rows = state.data?.stock ?? [];
  const sales = state.data?.sales ?? [];
  const pickups = sales.filter((sale) => sale.status === "Pickup");
  const received = sales
    .filter((sale) => sale.status === "Completed")
    .reduce((sum, sale) => sum + sale.amount, 0);
  const locked = action.isPending;
  return (
    <>
      <StaffNav />
      <main className="mx-auto max-w-3xl space-y-5 p-5">
        <h1 className="text-3xl font-bold">Class pop-up</h1>
        {state.isPending && <p>Loading pop-up…</p>}
        {state.error && <p role="alert">{state.error.message}</p>}
        {action.error && <p role="alert">{action.error.message}</p>}
        {run && (
          <Link
            to="/class-pickup"
            search={{ code: run.access_code }}
            target="_blank"
            className="text-primary underline"
          >
            Open shareable class pickup link
          </Link>
        )}
        {state.data && !run?.open && (
          <form
            className="surface-card space-y-3 p-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!locked)
                action.mutate({ action: "open", label, items: selectedQuantities(values) });
            }}
          >
            <h2 className="text-xl font-bold">Open sales</h2>
            <label className="block">
              Class name
              <input
                className="mt-1 w-full rounded-lg border p-2"
                required
                minLength={2}
                maxLength={80}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
              />
            </label>
            <PopupQuantities
              rows={state.data.products.map((product) => ({
                id: product.id,
                label: [product.name, product.size].filter(Boolean).join(" · "),
                max: 1000,
              }))}
              values={values}
              onChange={setValues}
            />
            <button
              className={buttonClass}
              disabled={locked || !Object.keys(selectedQuantities(values)).length}
            >
              Open sales
            </button>
            {run && <p>Last pop-up received {formatCedis(received)}.</p>}
          </form>
        )}
        {run?.open && (
          <>
            <section className="surface-card space-y-3 p-4">
              <h2 className="text-xl font-bold">{run.label}</h2>
              <p>
                Received {formatCedis(received)} · {pickups.length} waiting for pickup
              </p>
              <button
                className={buttonClass}
                disabled={locked || pickups.length > 0}
                onClick={() => action.mutate({ action: "close", popupId: run.id })}
              >
                Close sales
              </button>
              {pickups.length > 0 && (
                <p className="text-sm text-muted-foreground">
                  Complete or cancel all pickups to close sales.
                </p>
              )}
            </section>
            <form
              className="surface-card space-y-3 p-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (locked) return;
                const payment = new FormData(event.currentTarget).get("payment");
                if (payment !== "Cash" && payment !== "Mobile Money") return;
                const requestId = quickId || crypto.randomUUID();
                setQuickId(requestId);
                action.mutate({
                  action: "quick",
                  popupId: run.id,
                  items: selectedQuantities(values),
                  payment,
                  requestId,
                });
              }}
            >
              <h2 className="text-xl font-bold">Quick sale</h2>
              <PopupQuantities
                rows={rows.map((row) => ({
                  id: row.product_id,
                  label: row.label,
                  max: row.remaining,
                  detail: `${formatCedis(row.price)} · ${row.remaining} left`,
                }))}
                values={values}
                onChange={(next) => {
                  setValues(next);
                  setQuickId("");
                }}
              />
              <label>
                Payment{" "}
                <select className="rounded-lg border p-2" name="payment">
                  {payments.map((method) => (
                    <option key={method}>{method}</option>
                  ))}
                </select>
              </label>
              <p>
                Sale total{" "}
                {formatCedis(
                  rows.reduce((sum, row) => sum + row.price * (values[row.product_id] || 0), 0),
                )}
              </p>
              <button
                className={buttonClass}
                disabled={locked || !Object.keys(selectedQuantities(values)).length}
              >
                Record paid sale
              </button>
            </form>
            <section className="surface-card space-y-3 p-4">
              <h2 className="text-xl font-bold">Ready for collection</h2>
              {pickups.length === 0 && <p>No pickups waiting.</p>}
              {pickups.map((sale) => (
                <article key={sale.id} className="space-y-2 border-t pt-3">
                  <p className="font-semibold">
                    {sale.buyer} · {formatCedis(sale.amount)}
                  </p>
                  <p>{sale.items.map((item) => `${item.quantity} × ${item.label}`).join(", ")}</p>
                  <form
                    className="flex flex-wrap items-center gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (locked) return;
                      const payment = new FormData(event.currentTarget).get("payment");
                      if (payment !== "Cash" && payment !== "Mobile Money") return;
                      action.mutate({
                        action: "complete",
                        popupId: run.id,
                        saleId: sale.id,
                        payment,
                      });
                    }}
                  >
                    <label>
                      Payment{" "}
                      <select className="rounded-lg border p-2" name="payment">
                        {payments.map((method) => (
                          <option key={method}>{method}</option>
                        ))}
                      </select>
                    </label>
                    <button className={buttonClass} disabled={locked}>
                      Complete sale
                    </button>
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={locked}
                      onClick={() =>
                        action.mutate({ action: "cancel", popupId: run.id, saleId: sale.id })
                      }
                    >
                      Cancel pickup
                    </button>
                  </form>
                </article>
              ))}
            </section>
          </>
        )}
      </main>
    </>
  );
}
