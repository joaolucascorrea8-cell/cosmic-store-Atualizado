export type LivePageConfig = {
  scopes: string[];
  tables: string[];
  pollMs: number;
  maxRefreshAgeMs?: number;
};
const catalog = { scopes: ["catalog", "reviews"], tables: [], pollMs: 30000 };
// Signals cover product, price and inventory changes. Periodically reconcile missed events.
const publicCatalog = { ...catalog, maxRefreshAgeMs: 5 * 60_000 };
export function livePageConfig(pathname: string): LivePageConfig | null {
  if (pathname === "/admin/robux/contas")
    return { scopes: [], tables: [], pollMs: 90000 };
  if (pathname === "/conta/favoritos")
    return {
      scopes: ["catalog"],
      tables: ["customer_product_preferences"],
      pollMs: 15000,
    };
  if (["/admin/relatorios", "/admin/historico", "/admin/diagnostico"].includes(pathname)) return {scopes:["admin", "catalog"],tables:[],pollMs:30000};
  if (pathname === "/admin/cupons" || pathname === "/admin/atendimento")
    return { scopes: ["admin", "catalog"], tables: [], pollMs: 15000 };
  if (pathname === "/servidores")
    return { scopes: ["servers"], tables: [], pollMs: 30000 };
  if (pathname === "/admin/servidores")
    return { scopes: ["servers", "admin"], tables: [], pollMs: 15000 };
  if (
    pathname === "/admin" ||
    pathname === "/admin/pedidos" ||
    /^\/admin\/pedidos\/[^/]+$/.test(pathname) ||
    pathname === "/admin/suporte" ||
    /^\/admin\/suporte\/[^/]+$/.test(pathname)
  )
    return { scopes: ["admin", "catalog"], tables: [], pollMs: 15000 };
  if (
    pathname === "/admin/produtos" ||
    pathname === "/admin/catalogo"
  )
    return catalog;
  if (pathname === "/admin/avaliacoes")
    return { scopes: ["reviews"], tables: [], pollMs: 15000 };
  if (pathname === "/admin/comunidade")
    return {
      scopes: ["admin"],
      tables: ["global_messages", "chat_bans", "chat_mutes"],
      pollMs: 15000,
    };
  if (pathname === "/pedidos")
    return { scopes: [], tables: ["orders", "notifications"], pollMs: 15000 };
  if (pathname === "/suporte" || /^\/suporte\/[^/]+$/.test(pathname))
    return {
      scopes: [],
      tables: ["support_tickets", "notifications"],
      pollMs: 15000,
    };
  // OrderStatusWatcher and NotificationList already own these subscriptions.
  if (/^\/pedidos\/[^/]+$/.test(pathname) || pathname === "/notificacoes")
    return null;
  if (
    pathname === "/" ||
    pathname === "/jogos" ||
    pathname === "/produtos" ||
    /^\/produto\/[^/]+$/.test(pathname)
  )
    return publicCatalog;
  if (pathname === "/avaliacoes")
    return { scopes: ["reviews"], tables: [], pollMs: 30000 };
  const first = pathname.split("/")[1];
  // Dynamic game/category pages; exclude account, checkout, auth and legal routes.
  const fixed = [
    "admin",
    "combo",
    "combos",
    "api",
    "auth",
    "login",
    "forgot-password",
    "reset-password",
    "conta",
    "carrinho",
    "checkout",
    "chat",
    "ajuda",
    "privacidade",
    "termos",
    "reembolso",
    "servidores",
  ];
  if (first === "robux") return catalog; // Supplier rates change independently of the catalog.
  return first && !fixed.includes(first) && !first.includes(".")
    ? publicCatalog
    : null;
}
