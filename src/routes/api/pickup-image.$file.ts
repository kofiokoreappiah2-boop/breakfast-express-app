import { createFileRoute } from "@tanstack/react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { pickupImagePath, pickupImageUrl } from "@/lib/pickup-images";

export const Route = createFileRoute("/api/pickup-image/$file")({
  server: {
    handlers: {
      ANY: () => new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } }),
      GET: async ({ params }) => {
        const path = pickupImagePath(params.file);
        if (!path) return new Response(null, { status: 404 });

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const db = supabaseAdmin as unknown as SupabaseClient;
        const url = pickupImageUrl(params.file);
        const [classes, settings] = await Promise.all([
          db.from("popup_classes").select("id").eq("active", true).eq("portrait", url).limit(1),
          supabaseAdmin
            .from("business_settings")
            .select("id")
            .eq("id", true)
            .eq("popup_apron_url", url),
        ]);
        if (!classes.data?.length && !settings.data?.length) {
          return new Response(null, { status: classes.error || settings.error ? 503 : 404 });
        }

        const { downloadImagePath } = await import("@/lib/images.server");
        const { data, error } = await downloadImagePath(path);
        if (error || !data) return new Response(null, { status: 404 });
        return new Response(data, {
          headers: {
            "Content-Type": params.file.endsWith(".webp") ? "image/webp" : "image/jpeg",
            "Cache-Control": "public, max-age=0, must-revalidate",
            "X-Content-Type-Options": "nosniff",
          },
        });
      },
    },
  },
});
