import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  root: process.cwd(),
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

const { detectCRSFromPRJRobust, detectCRSFromCoordinates } =
  await vite.ssrLoadModule('/src/core/crsDetection.ts');
const catalog = JSON.parse(
  await readFile(new URL('../src/core/epsgCatalog.json', import.meta.url), 'utf8'),
);

after(async () => {
  await vite.close();
});

test('resolves projected Sud Maroc WKT without mistaking its nested degree CRS for the layer CRS', () => {
  const detectedCRS = detectCRSFromPRJRobust(catalog['102192'].wkt);

  assert.equal(detectedCRS?.code, 'EPSG:26192');

  const coordinates = detectCRSFromCoordinates(
    [400000, 200000, 500000, 350000],
    detectedCRS,
  );
  assert.equal(coordinates.detectedCRS?.code, 'EPSG:26192');
  assert.equal(coordinates.crsStatus, 'verified');
});

test('continues to identify geographic Merchich WKT as EPSG:4261', () => {
  assert.equal(detectCRSFromPRJRobust(catalog['4261'].wkt)?.code, 'EPSG:4261');
});
