import { linkApplicationMedia } from "@/features/media/api/actions";
import { mediaUploadRequestSchema } from "@/features/media/schemas";
import { uploadMediaFile } from "@/features/media/client";
import type { ProviderApplicationSummary } from "./types";

const documentFormats: Record<string, RegExp> = {
  "image/jpeg": /\.jpe?g$/i,
  "image/png": /\.png$/i,
  "application/pdf": /\.pdf$/i,
};

const { fileName, byteSize, contentType } = mediaUploadRequestSchema.shape;

export function validateDocuments(names: Record<string, string>, selected: Record<string, File>) {
  for (const [label, name] of Object.entries(names)) {
    const file = selected[label];
    if (!file || file.name.trim() !== name.trim()) return "Reselect the file for " + label + ".";
    if (!fileName.safeParse(file.name).success || !byteSize.safeParse(file.size).success ||
        !contentType.safeParse(file.type).success || !documentFormats[file.type]?.test(file.name.trim())) {
      return "Choose a JPEG, PNG or PDF up to 5 MiB for " + label + ".";
    }
  }
  return null;
}

export async function submitDocuments(
  applicationId: string,
  documents: ProviderApplicationSummary["documents"],
  selected: Record<string, File>,
) {
  const ids: string[] = [];
  for (const doc of documents) {
    if (doc.assetId) {
      ids.push(doc.assetId);
      continue;
    }
    const file = selected[doc.label];
    const error = validateDocuments({ [doc.label]: doc.name }, selected);
    if (error) throw new Error(error);
    const asset = await uploadMediaFile(file, {
      providerApplicationId: applicationId,
      category: "identity_document",
      visibility: "private",
    });
    ids.push(asset.id);
  }
  if (ids.length) {
    const result = await linkApplicationMedia(applicationId, ids);
    if (!result.ok) throw new Error(result.error);
  }
}
