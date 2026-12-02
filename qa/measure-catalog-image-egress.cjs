// node --import tsx qa/measure-catalog-image-egress.cjs ORIGINALS PREPARED
// Uses local HTTP and Chromium. Never contacts the store or Supabase.
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const sharp = require('sharp');
const { createCatalogImageResponder } = require('../lib/catalog-image-response.ts');
const { catalogDeliveryWidth, CATALOG_IMAGE_WIDTHS } = require('../lib/catalog-image-url.ts');

async function compare(source, output) {
  const meta = await sharp(output).metadata();
  const input = sharp(source).autoOrient().toColourspace('srgb')
    .resize(meta.width, meta.height, { fit: 'fill' }).ensureAlpha();
  const [a, b] = await Promise.all([input.raw().toBuffer(), sharp(output).ensureAlpha().raw().toBuffer()]);
  assert.equal(a.length, b.length);
  let squaredError = 0;
  let alphaError = 0;
  for (let i = 0; i < a.length; i += 4) {
    alphaError = Math.max(alphaError, Math.abs(a[i + 3] - b[i + 3]));
    for (let c = 0; c < 3; c++) {
      const compositeA = (a[i + c] * a[i + 3] + 30 * (255 - a[i + 3])) / 255;
      const compositeB = (b[i + c] * b[i + 3] + 30 * (255 - b[i + 3])) / 255;
      squaredError += (compositeA - compositeB) ** 2;
    }
  }
  return {
    alphaError,
    psnr: squaredError ? +(10 * Math.log10(255 ** 2 / (squaredError / (a.length / 4 * 3)))).toFixed(2) : null,
  };
}

async function run() {
  const [originals, prepared] = process.argv.slice(2);
  if (!originals || !prepared) throw new Error('Indique os diretórios originais e preparados.');
  const manifest = JSON.parse(await readFile(join(prepared, 'manifest.json'), 'utf8'));
  assert.ok(manifest.length && manifest.every(item => !item.error));
  const objects = new Map();
  const quality = [];
  for (const row of manifest) {
    const source = await readFile(join(originals, row.original));
    assert.equal(source.length, row.originalBytes);
    objects.set(row.original, source);
    const files = {};
    for (const key of ['main', 'preview']) {
      if (!row[key]) continue;
      const bytes = await readFile(join(prepared, row[key]));
      assert.equal(bytes.length, row[key + 'Bytes']);
      files[key] = await compare(source, bytes);
      objects.set(row[key], bytes);
    }
    quality.push({ ...row, quality: files });
  }

  let responder;
  let originBytes;
  let originRequests;
  const fetchOrigin = async url => {
    const file = new URL(url).pathname.split('/').at(-1);
    const bytes = objects.get(file);
    if (!bytes) return new Response(null, { status: 404 });
    originBytes += bytes.length;
    originRequests++;
    await new Promise(resolve => setTimeout(resolve, 15));
    return new Response(bytes);
  };
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/api/catalog-image') {
        const response = await responder(new Request(url), 'http://supabase.test', fetchOrigin);
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      }
      const candidate = url.searchParams.get('variant') === 'prepared';
      const detail = url.searchParams.get('layout') === 'detail';
      const sizes = detail ? '(max-width:1024px) 100vw,50vw' : '(max-width:600px) 50vw, (max-width:1000px) 33vw,25vw';
      const widths = CATALOG_IMAGE_WIDTHS.filter(width => width !== 16 && (candidate || width !== 480));
      const cards = manifest.map(row => {
        const file = candidate ? row.main : row.original;
        const srcset = widths.map(width => {
          const deliveryWidth = catalogDeliveryWidth(file, width);
          return `/api/catalog-image?file=${file}&amp;w=${deliveryWidth} ${width}w`;
        }).join(', ');
        return `<img sizes="${sizes}" srcset="${srcset}" alt="Imagem de catálogo">`;
      }).join('');
      res.setHeader('content-type', 'text/html');
      res.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><style>
        body{background:#1e1e1e}img{object-fit:contain;width:${detail ? 'min(90vw, 680px)' : '22vw'};height:180px}
      </style>${cards}`);
    } catch {
      res.statusCode = 500;
      res.end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await require('./chromium.cjs')();
  const runs = [];
  try {
    for (let rep = 0; rep < 3; rep++) {
      for (const [desktop, width, dpr] of [[true, 1440, 1], [false, 390, 2]]) {
        for (const layout of ['cards', 'detail']) {
          for (const variant of rep % 2 ? ['prepared', 'legacy'] : ['legacy', 'prepared']) {
            responder = createCatalogImageResponder();
            originBytes = 0;
            originRequests = 0;
            const context = await browser.newContext({
              viewport: { width, height: 900 }, deviceScaleFactor: dpr, isMobile: !desktop,
            });
            const page = await context.newPage();
            const cdp = await context.newCDPSession(page);
            await cdp.send('Network.enable');
            await cdp.send('Network.emulateNetworkConditions', {
              offline: false, latency: 30, downloadThroughput: 1_000_000, uploadThroughput: 500_000,
            });
            await page.goto(`${base}/?variant=${variant}&layout=${layout}`, { waitUntil: 'load' });
            const result = await page.evaluate(() => {
              const responses = performance.getEntriesByType('resource').filter(entry => entry.name.includes('/api/catalog-image?'));
              return {
                images: [...document.images].filter(img => img.naturalWidth > 0).length,
                transferred: responses.reduce((sum, entry) => sum + entry.transferSize, 0),
                imageMs: Math.round(Math.max(...responses.map(entry => entry.responseEnd)) - Math.min(...responses.map(entry => entry.startTime))),
              };
            });
            assert.equal(result.images, manifest.length);
            runs.push({ variant, width, dpr, layout, originBytes, originRequests, ...result });
            await context.close();
          }
        }
      }
    }
  } finally {
    await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  console.log(JSON.stringify({ quality, runs }, null, 2));
}
run().catch(error => { console.error(error); process.exitCode = 1; });
