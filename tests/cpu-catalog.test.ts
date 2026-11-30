import test from "node:test";
import assert from "node:assert/strict";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { config } from "../proxy";
import { livePageConfig } from "../lib/live-pages";

test("o proxy de sessão só atende rotas com cookies que podem precisar de renovação", () => {
  function matches(url: string, signedIn: boolean) {
    return unstable_doesMiddlewareMatch({
      config, nextConfig: {}, url,
      cookies: signedIn ? { "sb-example-auth-token.0": "fixture" } : {},
    });
  }
  for (const url of ["/", "/produtos", "/checkout", "/admin", "/api/orders", "/auth/callback"]) {
    assert.equal(matches(url, false), false, url);
    assert.equal(matches(url, true), true, url);
  }
  assert.equal(matches("/api/catalog-image?file=item.png&w=384", true), false);
  assert.equal(matches("/api/catalog-image-other", true), true);
});

test("catálogo mantém verificação de versão e Robux e operação preservam seus prazos", () => {
  for (const path of ["/", "/produtos", "/jogos", "/produto/item", "/jogo/categoria"]) {
    const config = livePageConfig(path);
    assert.equal(config?.pollMs, 30_000);
    assert.equal(config.maxRefreshAgeMs, 300_000);
    assert.ok(config.scopes.includes("catalog"));
  }
  for (const path of ["/robux", "/robux/contas", "/admin/catalogo", "/pedidos"]) {
    assert.equal(livePageConfig(path)?.maxRefreshAgeMs, undefined);
  }
  assert.equal(livePageConfig("/checkout"), null);
});
