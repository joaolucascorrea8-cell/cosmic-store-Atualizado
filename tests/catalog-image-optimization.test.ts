import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { prepareCatalogImage } from "../lib/catalog-image-optimization";
import { createCatalogImageResponder } from "../lib/catalog-image-response";
import { catalogDeliveryWidth, preparedCatalogNames } from "../lib/catalog-image-url";

test("conversão reduz PNG, não amplia e conserva canal alfa", async () => {
  const width = 700;
  const height = 701;
  const pixels = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const at = i * 4;
    pixels[at] = 126;
    pixels[at + 1] = 48;
    pixels[at + 2] = 154;
    pixels[at + 3] = Math.floor((i % width) * 255 / width);
  }
  const png = await sharp(pixels, { raw: { width, height, channels: 4 } })
    .png({ compressionLevel: 0 }).toBuffer();
  const prepared = await prepareCatalogImage(png, "image/png");
  assert.equal(prepared.main.mime, "image/webp");
  assert.ok(prepared.main.bytes.length < png.length);
  const decoded = await sharp(prepared.main.bytes).raw().toBuffer({ resolveWithObject: true });
  assert.equal(decoded.info.width, width);
  assert.equal(decoded.info.height, height);
  for (let i = 3; i < pixels.length; i += 4) assert.equal(decoded.data[i], pixels[i]);

  const preserved = await prepareCatalogImage(png, "image/png", true);
  assert.ok(preserved.preview);
  assert.equal((await sharp(preserved.preview).metadata()).height, 480);
  assert.equal(preserved.main.mime, "image/png");
  assert.ok(preserved.main.bytes.equals(png));
  const small = await sharp(png).resize(120).png().toBuffer();
  const tiny = await prepareCatalogImage(small, "image/png");
  assert.equal(tiny.preview, null);
  assert.equal((await sharp(tiny.main.bytes).metadata()).width, 120);
  await assert.rejects(prepareCatalogImage(png, "image/webp"));
  await assert.rejects(prepareCatalogImage(png.subarray(0, 96), "image/png"));
});

test("variantes prontas têm duas URLs canônicas e saem do cache sem reencodar", async () => {
  const { main, preview } = preparedCatalogNames("a".repeat(32), "webp", true);
  const small = await sharp({ create: { width: 8, height: 8, channels: 4, background: "#9911dd" } }).webp().toBuffer();
  const large = await sharp({ create: { width: 32, height: 32, channels: 4, background: "#9911dd" } }).webp().toBuffer();
  const respond = createCatalogImageResponder();
  const root = "https://example.test";
  const fetched: string[] = [];
  const fetcher: typeof fetch = async url => {
    const name = String(url).split("/").at(-1)!;
    fetched.push(name);
    return new Response(name === preview ? small : large);
  };
  const ask = (width: number) => respond(new Request(`https://store.test/api/catalog-image?file=${main}&w=${width}`), root, fetcher);
  assert.equal(catalogDeliveryWidth(main, 256), 480);
  assert.equal(catalogDeliveryWidth(main, 480, true), 1200);
  assert.equal(catalogDeliveryWidth(main, 640), 1200);
  assert.equal(catalogDeliveryWidth("old.png", 384), 384);
  assert.equal((await ask(640)).status, 400);
  const thumbnail = await ask(480);
  assert.match(thumbnail.headers.get("Cache-Control")!, /immutable/);
  assert.deepEqual(Buffer.from(await thumbnail.arrayBuffer()), small);
  assert.deepEqual(Buffer.from(await (await ask(480)).arrayBuffer()), small);
  assert.deepEqual(Buffer.from(await (await ask(1200)).arrayBuffer()), large);
  assert.deepEqual(fetched, [preview, main]);
});
