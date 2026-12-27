import "server-only";
import { revalidatePath } from "next/cache";

export function invalidatePublicCatalog() {
  revalidatePath("/");
  revalidatePath("/wishlist");
  revalidatePath("/business-profile/[slug]", "layout");
}
