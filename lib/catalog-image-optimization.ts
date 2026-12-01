import sharp from "sharp";
import { PRODUCT_IMAGE_MAX_BYTES } from "./product-images";
import { CATALOG_PREVIEW_WIDTH, CATALOG_DETAIL_WIDTH } from "./catalog-image-url";

const inputOptions = { limitInputPixels: 20_000_000, failOn: "error" } as const;
const extensions = { jpeg: "jpg", png: "png", webp: "webp" } as const;

export async function prepareCatalogImage(input: Buffer, mime: string, preserveOriginal = false) {
  if (!input.length || input.length > PRODUCT_IMAGE_MAX_BYTES) {
    throw new Error("A imagem deve ter no máximo 5 MB.");
  }
  const image = sharp(input, inputOptions);
  const metadata = await image.metadata();
  const format = metadata.format as keyof typeof extensions;
  if (!Object.hasOwn(extensions, format) || mime !== `image/${format}` || (metadata.pages ?? 1) > 1) {
    throw new Error("Use uma imagem estática PNG, JPG ou WEBP.");
  }

  // Decode even when retaining the original, so truncated files fail before upload.
  const base = image.autoOrient().toColourspace("srgb");
  const dimensions = metadata.autoOrient;
  const largestSide = Math.max(dimensions.width, dimensions.height);
  const encode = (side: number) =>
    base.clone().resize(side, side, { fit: "inside", withoutEnlargement: true })
      .webp(preserveOriginal
        ? { lossless: true, effort: 4 }
        : { quality: 92, alphaQuality: 100, smartSubsample: true, effort: 4 })
      .toBuffer();

  const candidate = await encode(preserveOriginal ? CATALOG_PREVIEW_WIDTH : CATALOG_DETAIL_WIDTH);
  const optimized = !preserveOriginal && candidate.length < input.length;
  const main = optimized
    ? { bytes: candidate, extension: "webp", mime: "image/webp" }
    : { bytes: input, extension: extensions[format], mime };
  const preview = largestSide > CATALOG_PREVIEW_WIDTH
    ? (preserveOriginal ? candidate : await encode(CATALOG_PREVIEW_WIDTH))
    : null;

  return { main, preview: preview && preview.length < main.bytes.length ? preview : null };
}
