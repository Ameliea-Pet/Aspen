import { z } from "zod";
import { requireRole } from "@/server/auth/guard";
import { limitRequest } from "@/server/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server-client";
import { createR2DownloadUrl } from "@/lib/r2/client";

const ids = z.object({ application: z.string().uuid(), asset: z.string().uuid() });
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export async function GET(_request: Request, context: { params: Promise<{ application: string; asset: string }> }) {
  const current = await requireRole("admin", "/admin/provider-applications");
  const blocked = await limitRequest("document", current.user.id);
  if (blocked) return blocked;
  const missing = () => new Response("Document unavailable.", { status: 404, headers });
  const result = ids.safeParse(await context.params);
  if (!result.success) return missing();
  const { application, asset } = result.data;
  try {
    const db = await createSupabaseServerClient();
    const owner = await db.from("provider_applications").select("applicant_id").eq("id", application).maybeSingle();
    if (owner.error) throw owner.error;
    if (!owner.data) return missing();
    const { data, error } = await db.from("media_assets").select("object_key")
      .eq("id", asset).eq("provider_application_id", application).eq("owner_id", owner.data.applicant_id)
      .eq("category", "identity_document").eq("visibility", "private").eq("status", "active").maybeSingle();
    if (error) throw error;
    const prefix = "applications/" + application + "/identity_document/" + asset + "-";
    if (!data?.object_key.startsWith(prefix) || !/^[a-z0-9._-]+$/i.test(data.object_key.slice(prefix.length))) return missing();
    return new Response(null, { status: 302, headers: { ...headers, Location: await createR2DownloadUrl(data.object_key, 60) } });
  } catch {
    return new Response("Document temporarily unavailable. Try again.", { status: 503, headers });
  }
}
