import { redirect } from "next/navigation";

export default function LegacyPage() {
  redirect("/subscriptions");
}
