import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getRequiredSupabaseConfig } from "@/lib/supabase/config";
import { deleteR2Object } from "@/lib/r2/client";

// Only the database trigger can enqueue a key. Repeated DeleteObject calls are safe.
export async function retryServiceCleanup(ownerId: string) {
  try {
    const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!secret) throw new Error();
    const db = createClient(getRequiredSupabaseConfig().url, secret, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await db.from("service_photo_cleanup").select("object_key")
      .eq("owner_id", ownerId).order("queued_at").limit(12);
    if (error) throw error;
    for (const { object_key: key } of data) {
      const current = await db.from("media_assets").select("id").eq("object_key", key).limit(1);
      if (current.error || current.data.length) continue;
      try {
        await deleteR2Object(key);
        const removal = await db.from("service_photo_cleanup").delete().eq("owner_id", ownerId).eq("object_key", key);
        if (removal.error) throw removal.error;
      } catch {
        console.warn("Service photo cleanup pending");
      }
    }
  } catch {
    console.warn("Service photo cleanup unavailable");
  }
}
