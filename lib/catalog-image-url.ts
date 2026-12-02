export const CATALOG_IMAGE_WIDTHS = [16, 32, 48, 64, 96, 128, 256, 384, 480, 640, 750, 828, 1080, 1200, 1920];
export function catalogImagePath(src: string, root: string | undefined) {
  if (!root) return null;
  const prefix = `${root.replace(/\/$/, "")}/storage/v1/object/public/product-images/`;
  if (!src.startsWith(prefix)) return null;
  const file = src.slice(prefix.length);
  return /^[a-zA-Z0-9_-]+\.(?:png|jpe?g|webp)$/i.test(file) ? file : null;
}

export const CATALOG_PREVIEW_WIDTH = 480;
export const CATALOG_DETAIL_WIDTH = 1200;

const preparedName = /^catalog-v1-(pair-)?([a-f0-9]{32})\.(jpg|png|webp)$/;

export function catalogPreviewFile(file: string) {
  const match = preparedName.exec(file);
  return match?.[1] ? `catalog-v1-preview-${match[2]}.webp` : null;
}

export function preparedCatalogNames(id: string, extension: string, hasPreview: boolean) {
  return {
    main: `catalog-v1-${hasPreview ? "pair-" : ""}${id}.${extension}`,
    preview: hasPreview ? `catalog-v1-preview-${id}.webp` : null,
  };
}

export function isPreparedCatalogImage(file: string) {
  return preparedName.test(file);
}

export function catalogDeliveryWidth(file: string, width: number, detailOnly = false) {
  if (!isPreparedCatalogImage(file)) return Math.min(width, 1920);
  return !detailOnly && width <= CATALOG_PREVIEW_WIDTH && catalogPreviewFile(file)
    ? CATALOG_PREVIEW_WIDTH
    : CATALOG_DETAIL_WIDTH;
}
