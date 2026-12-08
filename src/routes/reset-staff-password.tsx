import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/reset-staff-password")({
  ssr: false,
  head: () => ({
    meta: [{ title: "Reset Staff Password — Einyornose" }, { name: "robots", content: "noindex" }],
  }),
  component: ResetStaffPassword,
});

function ResetStaffPassword() {
  const navigate = useNavigate();
  const [status, setStatus] = useState<"checking" | "invalid" | "ready">("checking");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const query = new URLSearchParams(window.location.search);
    if (hash.get("type") !== "recovery" && !query.has("code")) {
      setStatus("invalid");
      return;
    }

    let active = true;
    const auth = supabase.auth;
    const {
      data: { subscription },
    } = auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") setStatus("ready");
      if (event === "SIGNED_OUT") setStatus("invalid");
    });

    // Supabase dispatches the recovery event after processing the email link.
    const timeout = window.setTimeout(() => {
      setStatus((current) => (current === "checking" ? "invalid" : current));
    }, 5000);
    void auth.initialize().then(({ error }) => {
      if (active && error) setStatus("invalid");
    });

    return () => {
      active = false;
      window.clearTimeout(timeout);
      subscription.unsubscribe();
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || status !== "ready") return;
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get("password") ?? "");
    if (password !== fields.get("confirmPassword")) {
      toast.error("The passwords don’t match.");
      return;
    }

    setBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        toast.error(error.message);
        return;
      }
      toast.success("Your password has been updated.");
      await navigate({ to: "/staff/dashboard", replace: true });
    } catch {
      toast.error("Could not save your new password. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="surface-card w-full max-w-sm p-6">
        <h1 className="text-2xl font-bold">Set a new staff password</h1>
        {status === "checking" && (
          <p className="mt-3 text-sm" role="status">
            Checking your reset link…
          </p>
        )}
        {status === "invalid" && (
          <p className="mt-3 text-sm" role="alert">
            This reset link is unavailable. Return to staff login and select Forgot password? to
            request a new one.
          </p>
        )}
        {status === "ready" && (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <label className="block text-sm font-semibold">
              New password
              <input
                name="password"
                type="password"
                autoComplete="new-password"
                minLength={6}
                required
                className="mt-1.5 h-12 w-full rounded-xl border border-input bg-card px-3 text-base"
              />
            </label>
            <label className="block text-sm font-semibold">
              Confirm new password
              <input
                name="confirmPassword"
                type="password"
                autoComplete="new-password"
                minLength={6}
                required
                className="mt-1.5 h-12 w-full rounded-xl border border-input bg-card px-3 text-base"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="h-12 w-full rounded-xl bg-primary text-base font-semibold text-primary-foreground disabled:opacity-60"
            >
              {busy ? "Saving…" : "Save new password"}
            </button>
          </form>
        )}
        <Link to="/staff" className="mt-4 inline-block text-sm font-medium underline">
          Back to staff login
        </Link>
      </div>
    </main>
  );
}
