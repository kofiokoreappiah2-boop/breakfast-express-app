import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { savePickupImage, type PickupImageChange } from "@/lib/class-popup.functions";
import {
  displayPickupImage,
  maxPickupImageBytes,
  pickupImageHeight,
  pickupImageWidth,
} from "@/lib/pickup-images";

const button = "rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50";
const initialCrop = { zoom: 1, x: 50, y: 50 };
const imageTypes = ["image/jpeg", "image/png", "image/webp"];

export function PickupImageEditor({
  title,
  classId,
  value,
  preview,
  fallback,
}: {
  title: string;
  classId?: string;
  value: string | null;
  preview?: string | undefined;
  fallback?: string;
}) {
  const [mode, setMode] = useState<"upload" | "url">("upload");
  const [file, setFile] = useState<File>();
  const [image, setImage] = useState<ImageBitmap>();
  const [crop, setCrop] = useState(initialCrop);
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const client = useQueryClient();
  const save = useServerFn(savePickupImage);
  const mutation = useMutation({
    mutationFn: (change: PickupImageChange) => save({ data: { classId, previous: value, change } }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["popup-classes"] });
      setFile(undefined);
      setUrl("");
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: ["popup-classes"] });
    },
  });
  const [encoding, setEncoding] = useState(false);
  const busy = encoding || mutation.isPending;

  useEffect(() => {
    setImage(undefined);
    if (!file) return;
    let cancelled = false;
    let bitmap: ImageBitmap | undefined;
    void createImageBitmap(file)
      .then((decoded) => {
        if (cancelled) {
          decoded.close();
          return;
        }
        bitmap = decoded;
        setImage(decoded);
      })
      .catch(() => {
        if (!cancelled) {
          setError("This image could not be opened. Choose a JPEG, PNG or WebP image.");
          setFile(undefined);
        }
      });
    return () => {
      cancelled = true;
      bitmap?.close();
    };
  }, [file]);

  useEffect(() => {
    const context = canvas.current?.getContext("2d", { alpha: false });
    if (!image || !context || mode !== "upload") return;
    const scale =
      Math.max(pickupImageWidth / image.width, pickupImageHeight / image.height) * crop.zoom;
    const width = image.width * scale;
    const height = image.height * scale;
    context.fillStyle = "#faf1e8";
    context.fillRect(0, 0, pickupImageWidth, pickupImageHeight);
    context.drawImage(
      image,
      ((pickupImageWidth - width) * crop.x) / 100,
      ((pickupImageHeight - height) * crop.y) / 100,
      width,
      height,
    );
  }, [image, crop, mode]);

  async function upload() {
    const surface = canvas.current;
    if (!surface || !image || busy) return;
    setEncoding(true);
    setError("");
    try {
      const encode = (type: string) =>
        new Promise<Blob | null>((resolve) => surface.toBlob(resolve, type, 0.88));
      let output = await encode("image/webp");
      if (output?.type !== "image/webp") output = await encode("image/jpeg");
      if (!output || output.size > maxPickupImageBytes) throw new Error("Try a smaller image.");
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
        reader.onerror = reject;
        reader.readAsDataURL(output);
      });
      mutation.mutate({
        action: "upload",
        type: output.type === "image/webp" ? "image/webp" : "image/jpeg",
        base64,
      });
    } catch {
      setError("Could not prepare the photo. Try another image.");
    } finally {
      setEncoding(false);
    }
  }

  const current = preview ?? (value ? displayPickupImage(value) : fallback);
  let urlPreview: string | undefined;
  try {
    const entered = new URL(url);
    if (entered.protocol === "https:" && url.startsWith("https://")) urlPreview = entered.href;
  } catch {
    // Partial URLs are not ready for preview.
  }

  return (
    <section className="space-y-3 rounded-xl border p-3">
      <h3 className="font-semibold">{title}</h3>
      <div className="flex flex-wrap gap-2" aria-label="Image source">
        <button
          type="button"
          className={button}
          disabled={busy}
          aria-pressed={mode === "upload"}
          onClick={() => {
            setMode("upload");
            setError("");
          }}
        >
          Upload image
        </button>
        <button
          type="button"
          className={button}
          disabled={busy}
          aria-pressed={mode === "url"}
          onClick={() => {
            setMode("url");
            setError("");
          }}
        >
          Enter image URL
        </button>
      </div>
      <div className="flex flex-wrap items-start gap-4">
        {mode === "upload" && image ? (
          <canvas
            ref={canvas}
            width={pickupImageWidth}
            height={pickupImageHeight}
            className="aspect-[4/5] w-32 rounded-xl"
            aria-label="Cropped image preview"
          />
        ) : (mode === "url" && urlPreview ? urlPreview : current) ? (
          <img
            src={mode === "url" && urlPreview ? urlPreview : current}
            alt={mode === "url" && urlPreview ? "Image URL preview" : title}
            referrerPolicy="no-referrer"
            className="aspect-[4/5] w-32 rounded-xl object-cover"
          />
        ) : null}
        <div className="min-w-48 flex-1 space-y-3">
          {mode === "upload" ? (
            <>
              <label className="block text-sm">
                Choose a JPEG, PNG or WebP image
                <input
                  type="file"
                  accept={imageTypes.join(",")}
                  disabled={busy}
                  className="mt-1 block w-full text-sm"
                  onChange={(event) => {
                    const selected = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    if (!selected) return;
                    mutation.reset();
                    setFile(undefined);
                    setImage(undefined);
                    setError("");
                    if (!imageTypes.includes(selected.type) || selected.size > 16_000_000) {
                      setError("Choose a JPEG, PNG or WebP image under 16 MB.");
                      return;
                    }
                    setCrop(initialCrop);
                    setFile(selected);
                  }}
                />
              </label>
              {file && !image && <p role="status">Opening image…</p>}
              {image && (
                <fieldset className="grid gap-2 text-sm" disabled={busy}>
                  <legend>Adjust the 4:5 crop</legend>
                  {(
                    [
                      ["zoom", "Zoom", 1, 3, 0.05],
                      ["x", "Horizontal position", 0, 100, 1],
                      ["y", "Vertical position", 0, 100, 1],
                    ] as const
                  ).map(([key, label, min, max, step]) => (
                    <label key={key} className="flex flex-wrap items-center justify-between gap-1">
                      {label}
                      <input
                        type="range"
                        min={min}
                        max={max}
                        step={step}
                        value={crop[key]}
                        onChange={(event) =>
                          setCrop({ ...crop, [key]: event.target.valueAsNumber })
                        }
                      />
                    </label>
                  ))}
                  <button type="button" className={button} onClick={() => void upload()}>
                    Save cropped image
                  </button>
                </fieldset>
              )}
            </>
          ) : (
            <>
              <label className="block text-sm">
                HTTPS image URL
                <input
                  className="mt-1 block w-full rounded-lg border bg-background p-2"
                  type="url"
                  maxLength={500}
                  disabled={busy}
                  value={url}
                  placeholder={value ?? "https://"}
                  onChange={(event) => {
                    setUrl(event.target.value);
                    mutation.reset();
                  }}
                />
              </label>
              <button
                type="button"
                className={button}
                disabled={!urlPreview || busy}
                onClick={() => mutation.mutate({ action: "url", url: url.trim() })}
              >
                Save image URL
              </button>
            </>
          )}
          {value && (
            <button
              type="button"
              className={button}
              disabled={busy}
              onClick={() => {
                setError("");
                mutation.mutate({ action: "remove" });
              }}
            >
              {fallback ? "Restore original apron" : "Remove portrait"}
            </button>
          )}
        </div>
      </div>
      {busy && <p role="status">Saving image…</p>}
      {mutation.isSuccess && <p role="status">Image setting saved.</p>}
      {(error || mutation.error) && <p role="alert">{error || mutation.error?.message}</p>}
    </section>
  );
}
