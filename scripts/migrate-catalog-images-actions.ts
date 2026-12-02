import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { CATALOG_IMAGE_FIELDS, COSMIC_SUPABASE_URL, COSMIC_STORE_URL, selectCatalogMigrationFiles, validMigrationMode } from "../lib/catalog-image-migration";
import { prepareCatalogImage } from "../lib/catalog-image-optimization";
import { preparedCatalogNames } from "../lib/catalog-image-url";

type Ref = { table: string; column: string; id: string; path: string; oldUrl: string };
const bucketName = "product-images";
const prefix = `${COSMIC_SUPABASE_URL}/storage/v1/object/public/${bucketName}/`;
function pathOf(value: unknown) {
  if (typeof value !== "string" || !value.startsWith(prefix)) return null;
  const path = value.slice(prefix.length);
  return /^[a-zA-Z0-9_-]+\.(png|jpe?g|webp)$/i.test(path) && !path.startsWith("catalog-v1-") ? path : null;
}
function mime(file: string) { return file.endsWith(".png") ? "image/png" : file.endsWith(".webp") ? "image/webp" : "image/jpeg"; }
function cleanError(e: unknown) { return (e instanceof Error ? e.message : String(e)).replace(/sb_secret_[\w-]+/g, "[REDACTED]"); }
async function main() {
  const mode = process.env.MIGRATION_MODE || "plan";
  if (!validMigrationMode(mode)) throw new Error("Modo inválido.");
  if (process.env.GITHUB_REF !== "refs/heads/main" || process.env.GITHUB_EVENT_NAME !== "workflow_dispatch") throw new Error("Somente execução manual em main.");
  if (mode !== "plan" && process.env.MIGRATION_CONFIRMATION !== "MIGRAR-IMAGENS") throw new Error("Confirmação ausente.");
  const key = process.env.COSMIC_MIGRATION_STORAGE_KEY;
  if (!key) throw new Error("Secret COSMIC_MIGRATION_STORAGE_KEY não configurado.");
  const client = createClient(COSMIC_SUPABASE_URL, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const bucket = client.storage.from(bucketName);
  const refs: Ref[] = [];
  for (const f of CATALOG_IMAGE_FIELDS) {
    for (let start = 0; ; start += 500) {
      const { data, error } = await client.from(f.table).select(`id,${f.column}`).range(start, start + 499);
      if (error) throw new Error(`Falha ao consultar ${f.table}.`);
      for (const row of (data || []) as unknown as Record<string, unknown>[]) {
        const path = pathOf(row[f.column]);
        if (path) refs.push({ table: f.table, column: f.column, id: String(row.id), path, oldUrl: String(row[f.column]) });
      }
      if ((data || []).length < 500) break;
    }
  }
  const chosen = selectCatalogMigrationFiles([...new Set(refs.map(r => r.path))], mode);
  console.log(JSON.stringify({ mode, originalsReferenced: new Set(refs.map(r => r.path)).size, candidates: chosen }, null, 2));
  if (mode === "plan") { console.log("SIMULAÇÃO: zero uploads e zero alterações."); return; }
  if (chosen.length > 15) throw new Error("Máximo 15 imagens por lote.");
  if (!chosen.length) { console.log("Nenhuma imagem restante neste lote."); return; }
  type Item = { old: string; main: string; preview: string | null; mainBytes: Buffer; previewBytes: Buffer | null; oldBytes: number };
  const items: Item[] = [];
  for (const name of chosen) {
    const { data, error } = await bucket.download(name);
    if (error || !data) throw new Error(`Não foi possível baixar ${name}.`);
    const original = Buffer.from(await data.arrayBuffer());
    const converted = await prepareCatalogImage(original, mime(name));
    const mainBytes = Buffer.from(converted.main.bytes);
    const previewBytes = converted.preview ? Buffer.from(converted.preview) : null;
    if (mainBytes.length + (previewBytes?.length || 0) >= original.length) {
      console.log(`IGNORADA por não reduzir bytes: ${name}`);
      continue;
    }
    for (const bytes of [mainBytes, previewBytes].filter((v): v is Buffer => Boolean(v))) {
      const metadata = await sharp(bytes, { limitInputPixels: 20_000_000, failOn: "error" }).metadata();
      if (!metadata.width || !metadata.height) throw new Error(`Imagem convertida inválida: ${name}`);
    }
    const hash = createHash("sha256").update(mainBytes).update(previewBytes || Buffer.alloc(0)).digest("hex").slice(0, 32);
    const names = preparedCatalogNames(hash, converted.main.extension, Boolean(previewBytes));
    items.push({ old: name, main: names.main, preview: names.preview, mainBytes, previewBytes, oldBytes: original.length });
    console.log(JSON.stringify({ original: name, bytesBefore: original.length, bytesAfter: mainBytes.length + (previewBytes?.length || 0) }));
  }
  if (!items.length) { console.log("Nenhuma imagem elegível para otimização neste lote."); return; }
  const uploaded: string[] = [];
  async function ensureUpload(path: string, content: Buffer, contentType: string) {
    const { error } = await bucket.upload(path, content, { upsert: false, cacheControl: "31536000", contentType });
    if (error && !(String(error.statusCode) === "409" || /already exists/i.test(error.message))) throw new Error(`Upload não autorizado ou indisponível: ${path}.`);
    if (!error) uploaded.push(path);
    const { data, error: err } = await bucket.download(path);
    if (err || !data || !Buffer.from(await data.arrayBuffer()).equals(content)) throw new Error(`Bytes de upload divergentes: ${path}.`);
  }
  async function ensurePublic(file: string, width: number, expected: Buffer) {
    const url = `${COSMIC_STORE_URL}/api/catalog-image?file=${encodeURIComponent(file)}&w=${width}`;
    const r = await fetch(url, { signal: AbortSignal.timeout(25000), cache: "no-store" });
    if (!r.ok || !Buffer.from(await r.arrayBuffer()).equals(expected)) throw new Error(`Rota pública falhou: ${file}, largura ${width}.`);
  }
  type Change = Ref & { newUrl: string };
  const changes: Change[] = items.flatMap(item => refs.filter(r => r.path === item.old).map(r => ({ ...r, newUrl: prefix + item.main })));
  const applied: Change[] = [];
  try {
    for (const item of items) {
      if (item.preview && item.previewBytes) await ensureUpload(item.preview, item.previewBytes, "image/webp");
      await ensureUpload(item.main, item.mainBytes, mime(item.main));
      await ensurePublic(item.main, 1200, item.mainBytes);
      if (item.preview && item.previewBytes) await ensurePublic(item.main, 480, item.previewBytes);
    }
    // Revalidar TODAS as URLs antes da primeira alteração.
    for (const r of changes) {
      const { data, error } = await client.from(r.table).select(r.column).eq("id", r.id).single();
      if (error || (data as unknown as Record<string, unknown>)[r.column] !== r.oldUrl) throw new Error("Referências alteradas desde o plano. Abortando.");
    }
    // Compare-and-set por registro, com rollback compensatório.
    // A API REST não fornece transação SQL entre várias tabelas.
    for (const r of changes) {
      const { data, error } = await client.from(r.table).update({ [r.column]: r.newUrl }).eq("id", r.id).eq(r.column, r.oldUrl).select("id");
      if (error || data?.length !== 1) throw new Error("Conflito na atualização do catálogo.");
      applied.push(r);
    }
    for (const r of changes) {
      const { data, error } = await client.from(r.table).select(r.column).eq("id", r.id).single();
      if (error || (data as unknown as Record<string, unknown>)[r.column] !== r.newUrl) throw new Error("Validação da URL final falhou.");
    }
    console.log(JSON.stringify({ result: "SUCCESS", migrated: items.length, changedRefs: changes.length, originalsDeleted: 0, originalBytes: items.reduce((n, i) => n + i.oldBytes, 0), variantBytes: items.reduce((n, i) => n + i.mainBytes.length + (i.previewBytes?.length || 0), 0) }));
  } catch (err) {
    let rollbackFailures = 0;
    for (const r of applied.reverse()) {
      const { data, error } = await client.from(r.table).update({ [r.column]: r.oldUrl }).eq("id", r.id).eq(r.column, r.newUrl).select("id");
      if (error || data?.length !== 1) rollbackFailures++;
    }
    console.error(`Falha no lote: ${cleanError(err)}. Rollbacks não concluídos: ${rollbackFailures}. Variantes novas preservadas: ${uploaded.length}.`);
    throw new Error("Execução interrompida. Se houver rollback incompleto, não execute outro lote.");
  }
}
main().catch(error => { console.error(cleanError(error)); process.exitCode = 1; });
