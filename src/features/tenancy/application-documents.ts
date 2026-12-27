import { z } from "zod";

const manifest = z.array(z.object({ label: z.string().min(1), path: z.string().min(1) })).max(30);

// Match each active asset at most once, even when two selections share a filename.
export function documentProgress(input: unknown, assets: { id: string; original_filename: string }[]) {
  const result = manifest.safeParse(input ?? []);
  // A malformed legacy submission must not take down the admin queue.
  if (!result.success) return null;
  const files = result.data;
  const remaining = [...assets];
  return files.map(({ label, path }) => {
    const index = remaining.findIndex((file) => file.original_filename === path.trim());
    return { label, name: path.trim(), assetId: index < 0 ? null : remaining.splice(index, 1)[0].id };
  });
}
