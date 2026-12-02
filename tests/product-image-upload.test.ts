import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Script } from "node:vm";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import sharp from "sharp";
import ts from "typescript";
import * as optimization from "../lib/catalog-image-optimization";
import * as imageUrls from "../lib/catalog-image-url";
import * as productImages from "../lib/product-images";

const source = ts.transpileModule(readFileSync("app/api/admin/product-images/route.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const load = new Script(`(function (require, exports) { ${source}\n})`).runInThisContext() as (
  require: (id: string) => unknown,
  exports: { POST?: (request: Request) => Promise<Response> },
) => void;

const scenarios = {
  storage: "falha do upload principal remove somente a miniatura recém-enviada",
  transport: "interrupção da conexão também remove a miniatura recém-enviada",
  success: "upload bem-sucedido mantém a imagem principal e a miniatura",
};
for (const [result, description] of Object.entries(scenarios)) {
  test(description, async (t) => {
    const logged = t.mock.method(console, "error", () => {});
    const existing = `catalog-v1-preview-${"a".repeat(32)}.webp`;
    const objects = new Set([existing]);
    const uploaded: string[] = [];
    const removed: string[][] = [];
    const supabase = createClient("https://storage.example.invalid", "somente-teste", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input, init) => {
          const request = new Request(input, init);
          const path = new URL(request.url).pathname;
          const bucket = "/storage/v1/object/product-images";
          if (request.method === "POST" && path.startsWith(bucket + "/")) {
            const name = path.slice(bucket.length + 1);
            uploaded.push(name);
            if (name.startsWith("catalog-v1-pair-") && result !== "success") {
              if (result === "transport") throw new Error("Conexão simulada interrompida");
              return Response.json({ message: "Falha simulada no arquivo principal" }, { status: 500 });
            }
            objects.add(name);
            return Response.json({ Key: `product-images/${name}` });
          }
          assert.equal(request.method, "DELETE");
          assert.equal(path, bucket);
          const { prefixes } = (await request.json()) as { prefixes: string[] };
          removed.push(prefixes);
          return Response.json(prefixes.map(name => {
            assert.ok(objects.delete(name));
            return { name };
          }));
        },
      },
    });
    const dependencies: Record<string, unknown> = {
      "node:crypto": { randomUUID },
      "next/server": { NextResponse },
      "@/lib/require-admin": { requireAdmin: async () => {} },
      "@/lib/supabase/admin": { createAdminClient: () => supabase },
      "@/lib/product-images": productImages,
      "@/lib/catalog-image-url": imageUrls,
      "@/lib/catalog-image-optimization": optimization,
    };
    const route: Parameters<typeof load>[1] = {};
    load(id => {
      assert.ok(id in dependencies, `Dependência não simulada: ${id}`);
      return dependencies[id];
    }, route);

    const image = await sharp({ create: { width: 1300, height: 850, channels: 4, background: "#9033cc88" } })
      .png({ compressionLevel: 0 }).toBuffer();
    const form = new FormData();
    form.set("image", new File([new Uint8Array(image)], "fixture.png", { type: "image/png" }));
    const response = await route.POST!(new Request("https://store.example.invalid/api/admin/product-images", {
      method: "POST", body: form,
    }));

    assert.equal(uploaded.length, 2);
    const [preview, main] = uploaded;
    assert.equal(preview, imageUrls.catalogPreviewFile(main));
    if (result === "success") {
      assert.equal(response.status, 200);
      assert.deepEqual(removed, []);
      assert.deepEqual(objects, new Set([existing, preview, main]));
      assert.equal(logged.mock.callCount(), 0);
    } else {
      assert.equal(response.status, 500);
      assert.equal((await response.json()).url, undefined);
      assert.deepEqual(removed, [[preview]]);
      assert.deepEqual(objects, new Set([existing]));
    }
  });
}
