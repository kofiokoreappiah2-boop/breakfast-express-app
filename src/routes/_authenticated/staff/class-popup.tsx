import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { PopupQuantities, selectedQuantities } from "@/components/PopupQuantities";
import { StaffNav } from "@/components/StaffNav";
import { PickupImageEditor } from "@/components/PickupImageEditor";
import {
  configurePopupClass,
  listPopupClasses,
  loadClassPopupSeller,
  loadPopupHistory,
  updateClassPopup,
  type PopupClass,
} from "@/lib/class-popup.functions";
import { formatCedis } from "@/lib/format";
import { defaultApron } from "@/lib/pickup-images";

export const Route = createFileRoute("/_authenticated/staff/class-popup")({
  head: () => ({
    meta: [{ title: "Class pop-up — Einyornose" }, { name: "robots", content: "noindex" }],
  }),
  component: Seller,
});

const button = "rounded-lg border px-3 py-2 font-semibold disabled:opacity-50";
const input = "mt-1 block w-full rounded-lg border bg-background p-2";
const primary = button + " bg-primary text-primary-foreground";
const roleFields = ["delivery", "manager", "social", "finance"] as const;

function Seller() {
  const list = useServerFn(listPopupClasses);
  const config = useQuery({ queryKey: ["popup-classes"], queryFn: () => list({}), retry: false });
  const [selected, setSelected] = useState<string>();
  const [creating, setCreating] = useState(false);
  const owners = config.data?.isOwner === true;
  const choice = selected ?? (owners ? "" : config.data?.classes[0]?.id);
  const group = config.data?.classes.find((item) => item.id === choice);
  return (
    <>
      <StaffNav />
      <main className="mx-auto max-w-3xl space-y-5 p-5">
        <h1 className="text-3xl font-bold">Class pop-up</h1>
        {config.isPending && <p>Loading classes…</p>}
        {config.error && <p role="alert">{config.error.message}</p>}
        {config.data && (owners || config.data.classes.length > 0) && (
          <label className="block">
            Class
            <select
              className={input}
              value={choice}
              onChange={(e) => {
                setSelected(e.target.value);
                setCreating(false);
              }}
            >
              {owners && <option value="">Original pop-up</option>}
              {config.data.classes.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                  {item.active ? "" : " · Draft"}
                </option>
              ))}
            </select>
          </label>
        )}
        {config.data && !owners && !group && <p>Ask the owner to assign your class.</p>}
        {owners && (
          <button className={button} onClick={() => setCreating(!creating)}>
            {creating ? "Cancel new class" : "Add a class"}
          </button>
        )}
        {owners && (creating || group) && (
          <ClassSetup
            key={creating ? "new" : group?.id}
            group={creating ? undefined : group}
            onSaved={() => {
              if (creating) setCreating(false);
            }}
          />
        )}
        {owners && !creating && group && (
          <PickupImageEditor key={group.id} classId={group.id} title="Representative portrait"
            value={group.portrait ?? null} preview={group.portraitPreview} />
        )}
        {owners && !creating && (
          <details className="surface-card p-4">
            <summary className="cursor-pointer font-bold">Apron for all classes</summary>
            <div className="mt-3">
              {config.data?.apron === undefined ? (
                <p role="alert">Could not load the apron setting. Refresh to try again.</p>
              ) : (
                <PickupImageEditor title="Official Einyornose Representative Apron Image"
                  value={config.data.apron} fallback={defaultApron} />
              )}
            </div>
          </details>
        )}
        {config.data && (owners || group) && !creating && (
          <Session key={choice} group={group} owner={owners} />
        )}
      </main>
    </>
  );
}

function ClassSetup({ group, onSaved }: { group?: PopupClass; onSaved: () => void }) {
  const save = useServerFn(configurePopupClass);
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: (data: Parameters<typeof save>[0]["data"]) => save({ data }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["popup-classes"] });
      onSaved();
    },
  });
  return (
    <details className="surface-card p-4" open={!group || undefined}>
      <summary className="cursor-pointer font-bold">{group ? "Class setup" : "New class"}</summary>
      <form
        className="mt-3 grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const read = (name: string) => String(data.get(name) ?? "").trim() || undefined;
          mutation.mutate({
            id: group?.id,
            label: read("label") ?? "",
            repEmail: read("email"),
            repName: read("repName"),
            repTitle: read("repTitle"),
            momo: read("momo"),
            payees: {
              delivery: read("delivery"),
              manager: read("manager"),
              social: read("social"),
              finance: read("finance"),
            },
            active: data.has("active"),
          });
        }}
      >
        <label>
          Class name
          <input className={input} name="label" required defaultValue={group?.label} />
        </label>
        <label>
          Rep’s confirmed sign-in email
          <input
            className={input}
            type="email"
            name="email"
            defaultValue={group?.rep_email ?? ""}
          />
        </label>
        <label>
          Rep name
          <input className={input} name="repName" defaultValue={group?.rep_name ?? ""} />
        </label>
        <label>
          Pickup page title
          <input
            className={input}
            name="repTitle"
            maxLength={80}
            placeholder="Class rep"
            defaultValue={group?.rep_title ?? ""}
          />
        </label>
        <label>
          Rep MoMo number
          <input
            className={input}
            name="momo"
            type="tel"
            pattern="0[0-9]{9}"
            defaultValue={group?.momo ?? ""}
          />
        </label>
        {roleFields.map((field) => (
          <label key={field}>
            {field === "social" ? "Social media" : field[0].toUpperCase() + field.slice(1)} payee
            <input className={input} name={field} defaultValue={group?.payees[field] ?? ""} />
          </label>
        ))}
        <label>
          <input type="checkbox" name="active" defaultChecked={group?.active} /> Activate class
        </label>
        <button className={primary} disabled={mutation.isPending}>
          Save class setup
        </button>
        {mutation.isSuccess && <p role="status">Class setup saved.</p>}
        {mutation.error && <p role="alert">{mutation.error.message}</p>}
      </form>
    </details>
  );
}

function Session({ group, owner }: { group?: PopupClass; owner: boolean }) {
  const load = useServerFn(loadClassPopupSeller);
  const history = useServerFn(loadPopupHistory);
  const update = useServerFn(updateClassPopup);
  const [label, setLabel] = useState("UCC SMS Class of 2028");
  const [popupId, setPopupId] = useState<string>();
  const [historyPage, setHistoryPage] = useState(0);
  const [buyerSearch, setBuyerSearch] = useState("");
  const state = useQuery({
    queryKey: ["popup-seller", group?.id, popupId],
    queryFn: () => load({ data: { classId: group?.id, popupId } }),
    refetchInterval: 6000,
    retry: false,
  });
  const archives = useQuery({
    queryKey: ["popup-history", group?.id, historyPage],
    queryFn: () => history({ data: { classId: group?.id, offset: historyPage * 30 } }),
  });
  const action = useMutation({
    mutationFn: (data: Parameters<typeof update>[0]["data"]) => update({ data }),
    onSuccess: () => {
      void archives.refetch();
    },
    onSettled: () => {
      void state.refetch();
    },
  });
  const run = state.data?.run;
  const sales = state.data?.sales ?? [];
  const open = run?.open === true;
  const taking = open && run.taking_orders;
  const pickups = sales.filter((sale) => sale.status === "Pickup");
  const waitingItems = new Map<string, { label: string; quantity: number }>();
  for (const pickup of pickups) {
    for (const item of pickup.items) {
      const key = item.productId || item.label;
      const existing = waitingItems.get(key);
      waitingItems.set(key, {
        label: existing?.label ?? item.label,
        quantity: (existing?.quantity ?? 0) + item.quantity,
      });
    }
  }
  const served = sales.filter((sale) => sale.status === "Served");
  const completed = sales.filter((sale) => sale.status === "Completed");
  const posted = completed.filter((sale) => sale.payment_status === "Posted");
  const cashDue = posted
    .filter((sale) => sale.payment_method === "Cash")
    .reduce((sum, sale) => sum + Number(sale.amount), 0);
  const momoDue = posted
    .filter((sale) => sale.payment_method === "Mobile Money")
    .reduce((sum, sale) => sum + Number(sale.amount), 0);
  const catalogue = (state.data?.products ?? []).map((p) => ({
    id: p.id,
    label: [p.name, p.size].filter(Boolean).join(" · "),
    max: 1000,
  }));
  const stock = (state.data?.stock ?? []).map((item) => ({
    id: item.product_id,
    label: item.label,
    max: item.remaining,
    detail: formatCedis(item.price) + " · " + item.remaining + " left",
  }));
  const link = group?.code ?? run?.access_code;
  const locked = action.isPending;
  return (
    <>
      {state.isPending && <p>Loading pop-up…</p>}
      {state.error && <p role="alert">{state.error.message}</p>}
      {action.error && <p role="alert">{action.error.message}</p>}
      {link && (!group || group.active) && (
        <Link
          to="/class-pickup"
          search={{ code: link }}
          target="_blank"
          className="text-primary underline"
        >
          Open class pickup link
        </Link>
      )}
      {group && !group.active && <p>Draft class. Assign a rep and activate it to open sales.</p>}
      <div className="flex flex-wrap items-end gap-2">
        <label>
          Sales history
          <select
            className={input}
            value={popupId ?? ""}
            onChange={(event) => {
              setPopupId(event.target.value || undefined);
              action.reset();
            }}
          >
            <option value="">Current or latest session</option>
            {archives.data?.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {new Intl.DateTimeFormat("en-GH", {
                  dateStyle: "medium",
                  timeStyle: "short",
                  timeZone: "Africa/Accra",
                }).format(new Date(entry.created_at))}
              </option>
            ))}
          </select>
        </label>
        <button
          className={button}
          disabled={historyPage === 0}
          onClick={() => {
            setPopupId(undefined);
            setHistoryPage((page) => page - 1);
          }}
        >
          Newer
        </button>
        <button
          className={button}
          disabled={(archives.data?.length ?? 0) < 30}
          onClick={() => {
            setPopupId(undefined);
            setHistoryPage((page) => page + 1);
          }}
        >
          Older
        </button>
        {archives.error && <p role="alert">{archives.error.message}</p>}
      </div>
      {state.data && !popupId && !open && (!group || group.active) && (
        <StockForm
          key={run?.id ?? "new"}
          title="Open sales"
          rows={catalogue}
          pending={locked}
          onSubmit={(items) =>
            action.mutateAsync({
              action: "open",
              label: group?.label ?? label,
              classId: group?.id,
              items,
            })
          }
        >
          {!group && (
            <label>
              Class name
              <input
                className={input}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                required
                minLength={2}
                maxLength={80}
              />
            </label>
          )}
        </StockForm>
      )}
      {run && (
        <section className="surface-card space-y-3 p-4">
          <h2 className="text-xl font-bold">{run.label}</h2>
          <p>
            Confirmed {formatCedis(completed.reduce((sum, sale) => sum + sale.amount, 0))} ·{" "}
            {served.length} to reconcile
          </p>
          {open && (
            <section className="space-y-2 rounded-xl border bg-secondary/30 p-3">
              <h3 className="font-bold">
                Waiting order summary · {pickups.length} {pickups.length === 1 ? "order" : "orders"}
              </h3>
              {waitingItems.size ? (
                <dl className="grid gap-2 sm:grid-cols-2">
                  {[...waitingItems].sort(([, a], [, b]) => a.label.localeCompare(b.label)).map(
                    ([key, item]) => (
                      <div key={key} className="flex justify-between gap-3 rounded-lg bg-card px-3 py-2">
                        <dt>{item.label}</dt>
                        <dd className="font-bold tabular-nums">{item.quantity}</dd>
                      </div>
                    ),
                  )}
                </dl>
              ) : (
                <p>No items waiting for pickup.</p>
              )}
            </section>
          )}
          {open && (
            <div className="flex flex-wrap gap-2">
              {taking && (
                <button
                  className={button}
                  disabled={locked}
                  onClick={() => action.mutate({ action: "stop", popupId: run.id })}
                >
                  Stop taking orders
                </button>
              )}
              <button
                className={button}
                disabled={locked || pickups.length + served.length > 0}
                onClick={() => action.mutate({ action: "close", popupId: run.id })}
              >
                Close session
              </button>
            </div>
          )}
          {open && !taking && <p>Ordering paused. Finish handouts and confirm payments below.</p>}
        </section>
      )}
      {run && taking && (
        <>
          <StockForm
            title="Add stock"
            rows={catalogue}
            pending={locked}
            onSubmit={(items, requestId) =>
              action.mutateAsync({ action: "topup", popupId: run.id, items, requestId })
            }
          />
          <StockForm
            title="Record walk-up as served"
            rows={stock}
            pending={locked}
            onSubmit={(items, requestId, form) =>
              action.mutateAsync({
                action: "quick",
                popupId: run.id,
                items,
                requestId,
                buyer: String(form.get("buyer") ?? ""),
              })
            }
          >
            <label>
              Customer name
              <input className={input} name="buyer" required minLength={2} maxLength={80} />
            </label>
          </StockForm>
        </>
      )}
      {run && open && (
        <section className="surface-card space-y-3 p-4">
          <h2 className="text-xl font-bold">Ready for collection</h2>
          {!pickups.length && <p>No pickups waiting.</p>}
          {pickups.map((sale) => (
            <article className="space-y-2 border-t pt-3" key={sale.id}>
              <SaleDetails sale={sale} />
              <div className="flex gap-2">
                <button
                  className={primary}
                  disabled={locked}
                  onClick={() =>
                    action.mutate({ action: "serve", popupId: run.id, saleId: sale.id })
                  }
                >
                  Mark served
                </button>
                <button
                  className={button}
                  disabled={locked}
                  onClick={() =>
                    action.mutate({ action: "cancel", popupId: run.id, saleId: sale.id })
                  }
                >
                  Cancel pickup
                </button>
              </div>
            </article>
          ))}
          <h2 className="pt-3 text-xl font-bold">Served · Payment to reconcile</h2>
          {!served.length && <p>No payments waiting for reconciliation.</p>}
          {served.map((sale) => (
            <article className="space-y-2 border-t pt-3" key={sale.id}>
              <SaleDetails sale={sale} />
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (locked) return;
                  const fields = new FormData(event.currentTarget);
                  const payment = fields.get("payment");
                  if (payment !== "Cash" && payment !== "Mobile Money") return;
                  action.mutate({
                    action: "complete",
                    popupId: run.id,
                    saleId: sale.id,
                    payment,
                    reference: String(fields.get("reference") ?? ""),
                  });
                }}
              >
                <label>
                  Payment
                  <select className={input} name="payment" required defaultValue="">
                    <option value="" disabled>
                      Choose method
                    </option>
                    <option>Cash</option>
                    <option>Mobile Money</option>
                  </select>
                </label>
                <label>
                  MoMo reference (optional)
                  <input className={input} name="reference" maxLength={100} />
                </label>
                <button className={primary} disabled={locked}>
                  Confirm payment
                </button>
              </form>
            </article>
          ))}
        </section>
      )}
      {run && (
        <section className="surface-card space-y-3 p-4">
          <h2 className="text-xl font-bold">Completed sales</h2>
          <label>
            Find a customer
            <input
              className={input}
              value={buyerSearch}
              onChange={(event) => setBuyerSearch(event.target.value)}
            />
          </label>
          {!completed.length && <p>No completed sales in this session.</p>}
          {completed
            .filter((sale) => sale.buyer.toLowerCase().includes(buyerSearch.trim().toLowerCase()))
            .map((sale) => (
              <article className="border-t pt-3" key={sale.id}>
                <SaleDetails sale={sale} />
                {sale.payment_method && (
                  <p>
                    {sale.payment_method}
                    {sale.payment_status === "Voided" ? " · Voided in Finance" : ""}
                  </p>
                )}
                {sale.payment_reference && <p>Reference {sale.payment_reference}</p>}
              </article>
            ))}
        </section>
      )}
      {run && !open && (
        <section className="surface-card space-y-3 p-4">
          <h2 className="text-xl font-bold">Evening settlement</h2>
          {!run.settlement && (
            <p>
              Expected handover: {formatCedis(cashDue)} cash · {formatCedis(momoDue)} MoMo
            </p>
          )}
          {run.settlement && (
            <>
              <p>
                Cash {formatCedis(run.settlement.cash / 100)} handed over ·{" "}
                {formatCedis(run.settlement.expectedCash / 100)} expected ·{" "}
                {run.settlement.cashVerified ? "Verified" : "Awaiting verification"}
              </p>
              <p>
                MoMo {formatCedis(run.settlement.momo / 100)} transferred ·{" "}
                {formatCedis(run.settlement.expectedMomo / 100)} expected ·{" "}
                {run.settlement.momoVerified ? "Verified" : "Awaiting verification"}
              </p>
              {run.settlement.reference && <p>Transfer reference {run.settlement.reference}</p>}
              {run.settlement.leftovers && <p>Leftovers {run.settlement.leftovers}</p>}
              {owner && (
                <div className="flex gap-2">
                  {!run.settlement.cashVerified && (
                    <button
                      className={button}
                      disabled={locked}
                      onClick={() =>
                        action.mutate({
                          action: "verifySettlement",
                          popupId: run.id,
                          method: "cash",
                        })
                      }
                    >
                      Verify cash
                    </button>
                  )}
                  {!run.settlement.momoVerified && (
                    <button
                      className={button}
                      disabled={locked}
                      onClick={() =>
                        action.mutate({
                          action: "verifySettlement",
                          popupId: run.id,
                          method: "momo",
                        })
                      }
                    >
                      Verify MoMo
                    </button>
                  )}
                </div>
              )}
            </>
          )}
          {!run.settlement?.cashVerified && !run.settlement?.momoVerified && (
            <form
              key={run.id}
              className="grid gap-3 sm:grid-cols-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (locked) return;
                const fields = new FormData(event.currentTarget);
                action.mutate({
                  action: "settle",
                  popupId: run.id,
                  cash: Math.round(Number(fields.get("cash")) * 100),
                  momo: Math.round(Number(fields.get("momo")) * 100),
                  reference: String(fields.get("reference") ?? ""),
                  leftovers: String(fields.get("leftovers") ?? ""),
                });
              }}
            >
              <label>
                Cash handed over (GH₵)
                <input
                  className={input}
                  name="cash"
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  defaultValue={(run.settlement?.cash ?? 0) / 100}
                />
              </label>
              <label>
                MoMo transferred (GH₵)
                <input
                  className={input}
                  name="momo"
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  defaultValue={(run.settlement?.momo ?? 0) / 100}
                />
              </label>
              <label>
                Transfer reference
                <input
                  className={input}
                  name="reference"
                  maxLength={100}
                  defaultValue={run.settlement?.reference ?? ""}
                />
              </label>
              <label>
                Physical leftovers
                <input
                  className={input}
                  name="leftovers"
                  maxLength={500}
                  defaultValue={run.settlement?.leftovers ?? ""}
                />
              </label>
              <button className={primary} disabled={locked}>
                Save settlement
              </button>
            </form>
          )}
        </section>
      )}
    </>
  );
}

function SaleDetails({
  sale,
}: {
  sale: { buyer: string; amount: number; items: { quantity: number; label: string }[] };
}) {
  return (
    <>
      <p className="font-semibold">
        {sale.buyer} · {formatCedis(sale.amount)}
      </p>
      <p>{sale.items.map((item) => item.quantity + " × " + item.label).join(", ")}</p>
    </>
  );
}

function StockForm({
  title,
  rows,
  pending,
  onSubmit,
  children,
}: {
  title: string;
  rows: Parameters<typeof PopupQuantities>[0]["rows"];
  pending: boolean;
  onSubmit: (items: Record<string, number>, requestId: string, form: FormData) => Promise<unknown>;
  children?: React.ReactNode;
}) {
  const [values, setValues] = useState<Record<string, number>>({});
  const [requestId, setRequestId] = useState("");
  return (
    <form
      className="surface-card space-y-3 p-4"
      onChange={() => setRequestId("")}
      onSubmit={async (event) => {
        event.preventDefault();
        if (pending) return;
        const form = event.currentTarget;
        const items = selectedQuantities(values);
        if (!Object.keys(items).length) return;
        const id = requestId || crypto.randomUUID();
        setRequestId(id);
        try {
          await onSubmit(items, id, new FormData(form));
          setValues({});
          setRequestId("");
        } catch {
          /* Error displayed above the session. */
        }
      }}
    >
      <h2 className="text-xl font-bold">{title}</h2>
      <fieldset disabled={pending}>
        {children}
        <PopupQuantities rows={rows} values={values} onChange={setValues} />
      </fieldset>
      <button
        className={primary}
        disabled={pending || !Object.keys(selectedQuantities(values)).length}
      >
        {title}
      </button>
    </form>
  );
}
