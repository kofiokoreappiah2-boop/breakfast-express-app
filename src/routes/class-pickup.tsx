import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { PopupQuantities, selectedQuantities } from "@/components/PopupQuantities";
import { browseClassPopup, reserveClassPickup } from "@/lib/class-popup.functions";
import { formatCedis } from "@/lib/format";

export const Route = createFileRoute("/class-pickup")({
  validateSearch: (search) => ({
    code: z.string().uuid().safeParse(search.code).data,
  }),
  head: () => ({
    meta: [{ title: "Class pickup — Einyornose" }, { name: "robots", content: "noindex" }],
  }),
  component: ClassPickup,
});

function ClassPickup() {
  const { code } = Route.useSearch();
  const browse = useServerFn(browseClassPopup);
  const reserve = useServerFn(reserveClassPickup);
  const [buyer, setBuyer] = useState("");
  const [values, setValues] = useState<Record<string, number>>({});
  const [requestId, setRequestId] = useState("");
  const stock = useQuery({
    queryKey: ["class-pickup", code],
    queryFn: () => browse({ data: { code: code! } }),
    enabled: Boolean(code),
    refetchInterval: 8000,
  });
  const run = stock.data?.run;
  const request = useMutation({
    mutationFn: (id: string) =>
      reserve({
        data: {
          code: code!,
          popupId: run!.id,
          buyer,
          requestId: id,
          items: selectedQuantities(values),
        },
      }),
    onSuccess: () => {
      setValues({});
      setRequestId("");
    },
    onSettled: () => stock.refetch(),
  });
  const rows = stock.data?.stock ?? [];
  const total = rows.reduce((sum, row) => sum + row.price * (values[row.product_id] || 0), 0);
  return (
    <main className="mx-auto max-w-lg space-y-4 p-5">
      <p className="font-semibold text-primary">Einyornose</p>
      <h1 className="text-3xl font-bold">{run?.label ?? "Class pickup"}</h1>
      <p>Collect in class and pay at handover.</p>
      {request.isSuccess && (
        <p role="status" className="rounded-lg bg-secondary p-3">
          Pickup requested. Give the seller your name when you collect.
        </p>
      )}
      {request.error && <p role="alert">{request.error.message}</p>}
      {!code && <p>Open the pickup link shared with your class.</p>}
      {code && stock.isPending && <p>Checking availability…</p>}
      {stock.isError && <p role="alert">Could not load stock. Refresh to try again.</p>}
      {stock.isSuccess && !run && <p>There is no open pop-up on this link.</p>}
      {run && (
        <form
          className="surface-card space-y-3 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (request.isPending || total <= 0) return;
            const id = requestId || crypto.randomUUID();
            setRequestId(id);
            request.mutate(id);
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
              onChange={(event) => {
                setBuyer(event.target.value);
                setRequestId("");
              }}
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
              onChange={(next) => {
                setValues(next);
                setRequestId("");
              }}
            />
          </fieldset>
          <button
            className="w-full rounded-xl bg-primary p-3 font-bold text-primary-foreground disabled:opacity-50"
            disabled={!total || request.isPending}
          >
            {request.isPending ? "Sending…" : `Request pickup · ${formatCedis(total)}`}
          </button>
        </form>
      )}
    </main>
  );
}
