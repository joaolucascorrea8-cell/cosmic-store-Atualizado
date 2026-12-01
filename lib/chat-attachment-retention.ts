import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { CHAT_ATTACHMENT_BUCKET } from "@/lib/chat-attachments";
import { UUID_PATTERN } from "@/lib/catalog";

type Candidate = {
  scope: "orders" | "support";
  conversation_id: string;
  message_id: string;
  path: string;
  object_present: boolean;
  token?: string;
};

const eligiblePath = /^(orders|support)\/([^/]+)\/([^.]+)\.(jpg|png|webp)$/;

export async function cleanupExpiredChatAttachments(preview = false) {
  const admin = createAdminClient();
  const hours = Number(process.env.DELIVERY_ATTACHMENT_RETENTION_HOURS?.trim() || "3");
  if (![3, 24].includes(hours)) throw new Error("Configure a retenção de entrega para 3 ou 24 horas.");
  const days = Number.parseInt(process.env.CHAT_ATTACHMENT_RETENTION_DAYS ?? "", 10);
  const supportDays = Number.isFinite(days) && days >= 1 ? Math.min(days, 3650) : 60;
  const { data, error } = await admin.rpc("chat_cleanup_batch", {
    p_hours: hours,
    p_support_days: supportDays,
    p_preview: preview,
  });
  if (error || !Array.isArray(data)) throw new Error("Não foi possível consultar o lote de anexos.");
  const batch = data as Candidate[];
  for (const row of batch) {
    const match = eligiblePath.exec(row.path);
    if (
      !match ||
      match[1] !== row.scope ||
      match[2] !== row.conversation_id ||
      !UUID_PATTERN.test(row.conversation_id) ||
      !UUID_PATTERN.test(row.message_id) ||
      !UUID_PATTERN.test(match[3]) ||
      typeof row.object_present !== "boolean" ||
      (!preview && !UUID_PATTERN.test(row.token ?? ""))
    ) {
      throw new Error("Referência de anexo inválida.");
    }
  }
  if (preview) {
    const candidates = batch.map(({ scope, message_id, path, object_present }) => ({
      scope,
      message_id,
      path,
      object_present,
    }));
    return { preview, hours, supportDays, candidates };
  }
  if (!batch.length) return { preview, hours, supportDays, totalDeleted: 0 };
  const paths = batch.filter(row => row.object_present).map(row => row.path);
  if (paths.length) {
    const { error: storageError } = await admin.storage.from(CHAT_ATTACHMENT_BUCKET).remove(paths);
    if (storageError) throw new Error("Falha na remoção dos anexos. O lote poderá ser retomado.");
  }
  const { data: completed, error: finishError } = await admin.rpc("finish_chat_cleanup", { p_tokens: batch.map(row => row.token) });
  if (finishError || completed !== batch.length) throw new Error("Limpeza de anexos incompleta. A próxima execução reconciliará o lote.");
  console.info("[chat-attachments] limpeza concluída", { totalDeleted: paths.length, finalized: completed, hours, supportDays });
  return { preview, hours, supportDays, totalDeleted: paths.length, finalized: completed };
}
