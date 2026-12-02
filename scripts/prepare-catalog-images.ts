import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { prepareCatalogImage } from "../lib/catalog-image-optimization";
import { preparedCatalogNames } from "../lib/catalog-image-url";
import { PRODUCT_IMAGE_MAX_BYTES } from "../lib/product-images";

const mimeByExtension: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
};

async function main() {
  const [source, destination, exceptionsFile] = process.argv.slice(2);
  if (!source || !destination || resolve(source) === resolve(destination)) {
    throw new Error("Uso: node --import tsx scripts/prepare-catalog-images.ts ORIGINAIS SAÍDA [exceções.txt]");
  }
  const exceptions = new Set(exceptionsFile ? (await readFile(exceptionsFile, "utf8")).split(/\r?\n/).map(line => line.trim()) : []);
  await mkdir(destination); // Never write into an existing directory or overwrite an original.
  const files = (await readdir(source, { withFileTypes: true }))
    .filter(file => file.isFile() && /^[a-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(file.name))
    .map(file => file.name).sort();
  const objects = [];
  for (const file of files) {
    try {
      const path = join(source, file);
      if ((await stat(path)).size > PRODUCT_IMAGE_MAX_BYTES) throw new Error("Arquivo acima do limite.");
      const bytes = await readFile(path);
      const preserveOriginal = exceptions.has(file);
      const image = await prepareCatalogImage(bytes, mimeByExtension[file.split(".").at(-1)!.toLowerCase()], preserveOriginal);
      // Stable across reruns. Changing the bytes (or encoding) generates a new URL.
      const id = createHash("sha256").update(image.main.bytes).update(image.preview ?? "").digest("hex").slice(0, 32);
      const names = preparedCatalogNames(id, image.main.extension, Boolean(image.preview));
      await writeFile(join(destination, names.main), image.main.bytes);
      if (names.preview && image.preview) await writeFile(join(destination, names.preview), image.preview);
      objects.push({
        original: file,
        originalBytes: bytes.length,
        main: names.main,
        mainBytes: image.main.bytes.length,
        preview: names.preview,
        previewBytes: image.preview?.length ?? 0,
        preserveOriginal,
      });
    } catch (error) {
      objects.push({ original: file, error: error instanceof Error ? error.message : String(error) });
      process.exitCode = 1;
    }
  }
  await writeFile(join(destination, "manifest.json"), JSON.stringify(objects, null, 2) + "\n");
}
main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
