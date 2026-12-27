import type { ComponentProps } from "react";
import { requireUser } from "@/server/auth/guard";
import { createSupabaseServerClient } from "@/lib/supabase/server-client";
import { readPages } from "@/lib/supabase/pages";
import { NotificationCenter } from "./components/notification-center";

export async function NotificationInbox(props: ComponentProps<typeof NotificationCenter>) {
  const { user } = await requireUser();
  const db = await createSupabaseServerClient();
  const { data, error } = props.notifications.length
    ? await readPages((start, end) => db.from("notification_acknowledgements")
        .select("event_key", { count: "exact" }).eq("recipient", user.id)
        .like("event_key", props.audience + ":%").order("event_key").range(start, end))
    : { data: [], error: null };
  const keys = new Set(data.map((row) => row.event_key));
  const notifications = props.notifications.map((item) => ({
    ...item, read: item.read || keys.has(props.audience + ":" + item.id),
  }));
  return (
    <>
      {error ? <p role="alert">Read status is temporarily unavailable.</p> : null}
      <NotificationCenter key={user.id} {...props} notifications={notifications} />
    </>
  );
}
