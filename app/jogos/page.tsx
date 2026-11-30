import { allRows } from "@/lib/query-pages";
import SiteHeader from "@/app/components/SiteHeader";
import SiteFooter from "@/app/components/SiteFooter";
import { createClient } from "@/lib/supabase/server";
import GameExplorer from "./GameExplorer";
export const dynamic = "force-dynamic";
export const metadata = { title: "Jogos", alternates: { canonical: "/jogos" } };
export default async function GamesPage() {
  const client = await createClient();
  const [g, c] = await Promise.all([
    client
      .from("games")
      .select("id,name,slug,image_url")
      .eq("is_active", true)
      .order("display_order")
      .order("name"),
    allRows(client.from("categories")
      .select("game_id,products(count)")
      .eq("products.is_active", true)
      .order("id")),
  ]);
  const totals = new Map<string, { categoryCount: number; productCount: number }>();
  for (const category of c.data ?? []) {
    const total = totals.get(category.game_id) ?? { categoryCount: 0, productCount: 0 };
    total.categoryCount++;
    total.productCount += category.products[0]?.count ?? 0;
    totals.set(category.game_id, total);
  }
  const games = (g.data ?? []).map(game => ({
    ...game,
    ...(totals.get(game.id) ?? { categoryCount: 0, productCount: 0 }),
  }));
  return (
    <div>
      <SiteHeader />
      <main id="conteudo-principal" tabIndex={-1} className="shell">
        <div className="catalog-page-head">
          <p className="eyebrow">Seu universo</p>
          <h1 className="section-title">Qual é o seu jogo?</h1>
          <p className="section-description">
            Entre no jogo para explorar categorias e itens disponíveis.
          </p>
        </div>
        {g.error || c.error ? (
          <div className="admin-error mb-12">
            Não foi possível carregar o catálogo de jogos.
          </div>
        ) : (
          <GameExplorer games={games} />
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
