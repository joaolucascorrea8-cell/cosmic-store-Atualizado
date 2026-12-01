import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

export const REVIEW_ATTACHMENT_BUCKET = "review-attachments";

export async function withSignedReviewAttachments<
  T extends { attachment_path?: string | null },
>(rows: T[]) {
  const admin = rows.some((row) => row.attachment_path)
    ? createAdminClient()
    : null;
  return Promise.all(
    rows.map(async (row) => {
      if (!row.attachment_path)
        return { ...row, attachment_url: null as string | null };
      const { data } = await admin!.storage
        .from(REVIEW_ATTACHMENT_BUCKET)
        .createSignedUrl(row.attachment_path, 60 * 60);
      return { ...row, attachment_url: data?.signedUrl ?? null };
    }),
  );
}
