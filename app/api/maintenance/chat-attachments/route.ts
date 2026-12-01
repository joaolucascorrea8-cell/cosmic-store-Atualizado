import { createAdminClient } from "@/lib/supabase/admin";
import { recordStoreIssue } from "@/lib/store-issues";
import { NextRequest, NextResponse } from "next/server";

import { cleanupExpiredChatAttachments } from "@/lib/chat-attachment-retention";
import { recoverOrderOperations } from "@/lib/order-recovery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function isAuthorized(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return request.headers.get("authorization") === `Bearer ${secret}`;
}

export async function GET(request: NextRequest) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json(
      { error: "CRON_SECRET não configurado." },
      { status: 503 },
    );
  }
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  if (request.nextUrl.searchParams.has("dryRun")) {
    if (request.nextUrl.searchParams.get("dryRun") !== "1")
      return NextResponse.json({ error: "Use dryRun=1 para simular." }, { status: 400 });
    try {
      return NextResponse.json(await cleanupExpiredChatAttachments(true), { headers: { "Cache-Control": "private, no-store" } });
    } catch {
      return NextResponse.json({ error: "Falha na simulação." }, { status: 503 });
    }
  }

  let closedOrders = 0,
    cleanup = null;
  let failed = false;
  let recovery = null;
  try {
    const { data, error } = await createAdminClient().rpc("ops_expire_orders");
    if (error)
      throw new Error(
        error.code === "P0001"
          ? error.message
          : `Rotina de pedidos: ${error.code}`,
      );
    closedOrders = data ?? 0;
  } catch (error) {
    failed = true;
    await recordStoreIssue("cron", error, "/api/maintenance/chat-attachments");
  }
  try {
    cleanup = await cleanupExpiredChatAttachments();
  } catch (error) {
    failed = true;
    await recordStoreIssue("cron", error, "/api/maintenance/chat-attachments");
  }
  try {
    recovery = await recoverOrderOperations();
    if (recovery.failures) failed = true;
  } catch (error) {
    failed = true;
    await recordStoreIssue("cron", error, "/api/maintenance/chat-attachments");
  }
  return NextResponse.json(
    { ok: !failed, closedOrders, cleanup, recovery },
    { status: failed ? 500 : 200 },
  );
}
