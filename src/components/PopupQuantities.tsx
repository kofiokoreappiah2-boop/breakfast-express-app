export function PopupQuantities({
  rows,
  values,
  onChange,
}: {
  rows: { id: string; label: string; max: number; detail?: string }[];
  values: Record<string, number>;
  onChange: (values: Record<string, number>) => void;
}) {
  return (
    <div className="divide-y">
      {rows.map((row) => (
        <label key={row.id} className="flex items-center justify-between gap-4 py-3">
          <span>
            {row.label}
            {row.detail && <small className="block text-muted-foreground">{row.detail}</small>}
          </span>
          <input
            className="w-20 rounded-lg border bg-background p-2"
            type="number"
            min={0}
            max={row.max}
            step={1}
            disabled={row.max === 0}
            value={values[row.id] || ""}
            placeholder="0"
            onChange={(event) => onChange({ ...values, [row.id]: Number(event.target.value) })}
          />
        </label>
      ))}
    </div>
  );
}

export const selectedQuantities = (values: Record<string, number>) =>
  Object.fromEntries(Object.entries(values).filter(([, quantity]) => quantity > 0));
