import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  root: process.cwd(),
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

const {
  parseCoordinateNumber,
  detectXYColumnsFromDataset,
  syncSingleFeatureGeometryFromXY,
  syncFeaturesGeometryFromXY,
  countXYGeometryMismatches,
  isBoundsOutOfGeographicRange,
} = await vite.ssrLoadModule('/src/core/coordinateSync.ts');
const { reprojectCoordinate, reprojectGeoJSON } = await vite.ssrLoadModule('/src/core/crsEngine.ts');
const { detectCRSFromCoordinates } = await vite.ssrLoadModule('/src/core/crsDetection.ts');
const { getCRSByCode } = await vite.ssrLoadModule('/src/core/crsDefinitions.ts');

after(async () => {
  await vite.close();
});

test('parseCoordinateNumber handles numbers, spaces, and decimal commas', () => {
  assert.equal(parseCoordinateNumber(100148), 100148);
  assert.equal(parseCoordinateNumber('100 148,5'), 100148.5);
  assert.equal(parseCoordinateNumber('30,0325'), 30.0325);
  assert.equal(parseCoordinateNumber('100.148,5'), 100148.5);
  assert.equal(parseCoordinateNumber('100,148.5'), 100148.5);
  assert.equal(parseCoordinateNumber(''), null);
  assert.equal(parseCoordinateNumber('abc'), null);
});

test('detectXYColumnsFromDataset detects x and y columns accurately', () => {
  const fields = [
    { name: 'id', type: 'number', sampleValues: [1] },
    { name: 'x', type: 'number', sampleValues: [100148] },
    { name: 'y', type: 'number', sampleValues: [344277] },
  ];
  const pair = detectXYColumnsFromDataset(fields, [
    { properties: { id: 1, x: 100148, y: 344277 } },
  ]);
  assert.deepEqual(pair, { xCol: 'x', yCol: 'y' });
});

test('syncFeaturesGeometryFromXY repositions points, preserves Z, and leaves polygons intact', () => {
  const features = [
    {
      type: 'Feature',
      properties: { x: 100148, y: 344277 },
      geometry: { type: 'Point', coordinates: [100.148, 344.277, 12] },
    },
    {
      type: 'Feature',
      properties: { x: 231976, y: 415301 },
      geometry: null,
    },
    {
      type: 'Feature',
      properties: { x: 10, y: 20 },
      geometry: {
        type: 'Polygon',
        coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]],
      },
    },
  ];

  assert.equal(countXYGeometryMismatches(features, 'x', 'y'), 2);

  const synced = syncFeaturesGeometryFromXY(features, 'x', 'y');
  assert.equal(synced.updatedCount, 2);
  assert.equal(synced.skippedCount, 1);
  assert.equal(synced.outOfGeographicBounds, true);
  assert.deepEqual(synced.features[0].geometry.coordinates, [100148, 344277, 12]);
  assert.deepEqual(synced.features[1].geometry, { type: 'Point', coordinates: [231976, 415301] });
  assert.equal(synced.features[2].geometry.type, 'Polygon');
  assert.equal(countXYGeometryMismatches(synced.features, 'x', 'y'), 0);

  // Ensure original feature was not mutated
  assert.deepEqual(features[0].geometry.coordinates, [100.148, 344.277, 12]);

  const single = syncSingleFeatureGeometryFromXY(
    { type: 'Feature', properties: { x: -9.5463, y: 30.0325 }, geometry: { type: 'Point', coordinates: [0, 0] } },
    'x',
    'y',
  );
  assert.equal(single.updated, true);
  assert.deepEqual(single.feature.geometry.coordinates, [-9.5463, 30.0325]);
  assert.equal(isBoundsOutOfGeographicRange([-9.6, 30.0, -8.1, 30.8]), false);
});

test('reprojectCoordinate gives clear error for out-of-range EPSG:4261 -> EPSG:26192 coordinates', () => {
  assert.throws(
    () => reprojectCoordinate([100148, 344277], 'EPSG:4261', 'EPSG:26192'),
    /Reprojection resulted in non-finite coordinates from EPSG:4261 to EPSG:26192.*Assign CRS only/,
  );

  const result = reprojectGeoJSON(
    {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: { type: 'Point', coordinates: [100148, 344277] },
        },
      ],
    },
    'EPSG:4261',
    'EPSG:26192',
  );
  assert.ok(result.warnings.some((w) => w.startsWith('Coordinate transform error:') && w.includes('Assign CRS only')));
});

test('detectCRSFromCoordinates rejects latitude 90.1 for geographic EPSG:4261', () => {
  const merchich = getCRSByCode('EPSG:4261');
  const res = detectCRSFromCoordinates([-9.5, 30.0, -8.0, 90.1], merchich);
  assert.equal(res.detectedCRS, null);
  assert.equal(res.crsStatus, 'missing');
});
