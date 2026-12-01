import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user)
      return NextResponse.json(
        { error: "Entre na sua conta para avaliar." },
        { status: 401 },
      );

    const form = await request.formData();
    const orderId = String(form.get("order_id") ?? "");
    const rating = Number(form.get("rating") ?? 0);
    const comment = String(form.get("comment") ?? "").trim();
    if (form.has("attachment") || Array.from(form.values()).some(value => typeof value !== "string"))
      return NextResponse.json({ error: "Avaliações aceitam apenas nota e comentário." }, { status: 400 });

    if (!orderId)
      return NextResponse.json({ error: "Pedido inválido." }, { status: 400 });
    if (!Number.isInteger(rating) || rating < 1 || rating > 5)
      return NextResponse.json(
        { error: "Escolha uma nota de 1 a 5 estrelas." },
        { status: 400 },
      );
    if (comment.length < 3 || comment.length > 600)
      return NextResponse.json(
        { error: "A avaliação deve ter entre 3 e 600 caracteres." },
        { status: 400 },
      );

    const admin = createAdminClient();
    const { data: order } = await admin
      .from("orders")
      .select("id,user_id,status")
      .eq("id", orderId)
      .maybeSingle();
    if (!order || order.user_id !== user.id || order.status !== "delivered") {
      return NextResponse.json(
        { error: "Somente pedidos entregues podem ser avaliados." },
        { status: 403 },
      );
    }

    const { data: existing, error: lookupError } = await admin.from("feedbacks").select("id").eq("order_id", orderId).maybeSingle();
    if (lookupError) throw new Error("Não foi possível consultar a avaliação.");
    const payload = {
      order_id: orderId,
      user_id: user.id,
      rating,
      comment,
      author_nickname: "temporario",
      source: "site",
    };

    const { error } = await admin
      .from("feedbacks")
      .upsert(payload, { onConflict: "order_id" });
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({
      ok: true,
      message: existing
        ? "Avaliação atualizada."
        : "Obrigado! Sua avaliação foi publicada.",
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Não foi possível enviar sua avaliação.",
      },
      { status: 500 },
    );
  }
}
