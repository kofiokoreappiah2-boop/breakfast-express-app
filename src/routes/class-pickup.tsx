import { useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { PopupQuantities, selectedQuantities } from "@/components/PopupQuantities";
import { browseClassPopup, reserveClassPickup } from "@/lib/class-popup.functions";
import { formatCedis } from "@/lib/format";
import { defaultApron, displayPickupImage, pickupImageWidth, pickupImageHeight } from "@/lib/pickup-images";

export const Route = createFileRoute("/class-pickup")({
  validateSearch: (search) => ({
    code: z.string().uuid().safeParse(search.code).data,
  }),
  head: () => ({
    meta: [{ title: "Class pickup — Einyornose" }, { name: "robots", content: "noindex" }],
  }),
  component: ClassPickup,
});

const pickupAttemptSchema = z.object({
  popupId: z.string().uuid(),
  requestId: z.string().uuid(),
  buyer: z.string(),
  total: z.number(),
  items: z.record(z.string(), z.number()),
  confirmed: z.boolean(),
});

type PickupAttempt = z.infer<typeof pickupAttemptSchema>;

const declinedMessages = new Set([
  "Pop-up not found.",
  "This pop-up has closed.",
  "Stock has changed. Refresh and check what is available.",
  "Select at least one item.",
]);

const pickupImageClass = "aspect-[4/5] w-full rounded-xl object-cover";

function ClassPickup() {
  const { code } = Route.useSearch();
  return <PickupForm key={code} code={code} />;
}

function PickupForm({ code }: { code?: string }) {
  const browse = useServerFn(browseClassPopup);
  const reserve = useServerFn(reserveClassPickup);
  const [buyer, setBuyer] = useState("");
  const [values, setValues] = useState<Record<string, number>>({});
  const [attempt, setAttempt] = useState<PickupAttempt>();
  const [storageReady, setStorageReady] = useState(false);
  const submitting = useRef(false);
  const storageKey = `einyornose:pickup:${code}`;

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) setAttempt(pickupAttemptSchema.safeParse(JSON.parse(saved)).data);
    } catch {
      // The receipt still works in memory when storage is unavailable.
    }
    setStorageReady(true);
  }, [storageKey]);

  function saveAttempt(next?: PickupAttempt) {
    setAttempt(next);
    try {
      if (next) sessionStorage.setItem(storageKey, JSON.stringify(next));
      else sessionStorage.removeItem(storageKey);
    } catch {
      // Keep the in-memory confirmation available.
    }
  }
  const stock = useQuery({
    queryKey: ["class-pickup", code],
    queryFn: () => browse({ data: { code: code! } }),
    enabled: Boolean(code),
    refetchInterval: 8000,
  });
  const run = stock.data?.run;
  const profile = stock.data?.profile;
  const request = useMutation({
    mutationFn: (pickup: PickupAttempt) =>
      reserve({
        data: {
          code: code!,
          popupId: pickup.popupId,
          buyer: pickup.buyer,
          requestId: pickup.requestId,
          items: pickup.items,
        },
      }),
    onSuccess: (_, pickup) => {
      setValues({});
      saveAttempt({ ...pickup, confirmed: true });
    },
    onError: (error) => {
      if (declinedMessages.has(error.message)) {
        setValues({});
        saveAttempt();
      }
    },
    onSettled: () => {
      submitting.current = false;
      void stock.refetch();
    },
  });

  function sendPickup(pickup: PickupAttempt) {
    if (submitting.current) return;
    submitting.current = true;
    saveAttempt(pickup);
    request.mutate(pickup);
  }

  const currentAttempt = attempt && (!run || attempt.popupId === run.id) ? attempt : undefined;
  const rows = stock.data?.stock ?? [];
  const total = rows.reduce((sum, row) => sum + row.price * (values[row.product_id] || 0), 0);
  return (
    <main className="mx-auto max-w-lg space-y-4 p-5">
      <p className="font-semibold text-primary">Einyornose</p>
      <h1 className="text-3xl font-bold">{profile?.label ?? run?.label ?? "Class pickup"}</h1>
      {(profile || run) && (
        <div className="grid max-w-xs grid-cols-2 items-start gap-3">
          <div>
            {profile?.portrait && (
              <img
                src={displayPickupImage(profile.portrait)}
                alt={profile.repName ?? "Class rep"}
                width={pickupImageWidth}
                height={pickupImageHeight}
                referrerPolicy="no-referrer"
                className={pickupImageClass}
              />
            )}
            {profile?.repName && (
              <p className="mt-1 text-sm font-semibold">
                {profile.repName} · {profile.repTitle ?? "Class rep"}
              </p>
            )}
          </div>
          <img
            src={stock.data?.apron ? displayPickupImage(stock.data.apron) : defaultApron}
            alt="Official Einyornose representative apron"
            width={pickupImageWidth}
            height={pickupImageHeight}
            referrerPolicy="no-referrer"
            className={pickupImageClass}
          />
        </div>
      )}
      <p>Collect in class and pay at handover.</p>
      {profile?.momo && (
        <p className="text-sm">
          MoMo at handover: <strong>{profile.momo}</strong>
        </p>
      )}
      {currentAttempt?.confirmed && (
        <section className="surface-card space-y-3 border border-primary/30 p-5">
          <div role="status">
            <h2 className="text-2xl font-bold text-primary">Order received</h2>
            <p className="mt-2">
              Your pickup is booked under <strong>{currentAttempt.buyer}</strong>. Give that name
              when you collect.
            </p>
            <p className="mt-2 font-semibold">
              Pay {formatCedis(currentAttempt.total)} at handover.
            </p>
          </div>
          {run && (
            <button
              type="button"
              className="rounded-lg border px-4 py-2 font-semibold"
              onClick={() => {
                setBuyer(currentAttempt.buyer);
                saveAttempt();
                request.reset();
              }}
            >
              Place another order
            </button>
          )}
        </section>
      )}
      {currentAttempt && !currentAttempt.confirmed && (
        <section className="surface-card space-y-3 p-5">
          <p role="status">
            {request.isPending
              ? "Sending your pickup request…"
              : "We haven’t confirmed your pickup yet. Retry to check the same order."}
          </p>
          <button
            type="button"
            className="rounded-lg bg-primary px-4 py-2 font-bold text-primary-foreground disabled:opacity-50"
            disabled={request.isPending}
            onClick={() => sendPickup(currentAttempt)}
          >
            {request.isPending ? "Sending…" : "Retry this order"}
          </button>
        </section>
      )}
      {request.error && !currentAttempt && <p role="alert">{request.error.message}</p>}
      {!code && <p>Open the pickup link shared with your class.</p>}
      {code && stock.isPending && <p>Checking availability…</p>}
      {stock.isError && <p role="alert">Could not load stock. Refresh to try again.</p>}
      {stock.isSuccess && !run && <p>There is no open pop-up on this link.</p>}
      {run && storageReady && !currentAttempt && (
        <form
          className="surface-card space-y-3 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            const name = buyer.trim();
            if (request.isPending || total <= 0 || name.length < 2) return;
            sendPickup({
              popupId: run.id,
              requestId: crypto.randomUUID(),
              buyer: name,
              total,
              items: selectedQuantities(values),
              confirmed: false,
            });
          }}
        >
          <label className="block">
            Your name
            <input
              className="mt-1 w-full rounded-lg border p-2"
              required
              minLength={2}
              maxLength={80}
              value={buyer}
              onChange={(event) => setBuyer(event.target.value)}
              disabled={request.isPending}
            />
          </label>
          <fieldset disabled={request.isPending}>
            <PopupQuantities
              rows={rows.map((row) => ({
                id: row.product_id,
                label: row.label,
                max: row.remaining,
                detail: `${formatCedis(row.price)} · ${row.remaining} left`,
              }))}
              values={values}
              onChange={setValues}
            />
          </fieldset>
          <button
            className="w-full rounded-xl bg-primary p-3 font-bold text-primary-foreground disabled:opacity-50"
            disabled={!total || request.isPending || buyer.trim().length < 2}
          >
            {request.isPending ? "Sending…" : `Request pickup · ${formatCedis(total)}`}
          </button>
        </form>
      )}
    </main>
  );
}
