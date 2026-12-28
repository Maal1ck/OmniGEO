import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: './vite.config.ts',
  appType: 'custom',
  logLevel: 'silent',
  server: { middlewareMode: true },
});

const { PackedRTree } = await vite.ssrLoadModule('/src/core/spatialIndex.ts');
const { executeSpatialJoin, executeAttributeJoin } = await vite.ssrLoadModule('/src/core/spatialJoinEngine.ts');
const { queryAndSortFeatureIndices } = await vite.ssrLoadModule('/src/core/tableQueryEngine.ts');
after(() => vite.close());

test('PackedRTree matches brute-force bbox search across 1,000 random rectangles', () => {
  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  const items = [];
  for (let i = 0; i < 1000; i++) {
    const x = rand() * 1000;
    const y = rand() * 1000;
    const w = rand() * 40;
    const h = rand() * 40;
    items.push({ minX: x, minY: y, maxX: x + w, maxY: y + h, index: i });
  }

  const tree = new PackedRTree(items, 16);
  for (let q = 0; q < 50; q++) {
    const qx = rand() * 1000;
    const qy = rand() * 1000;
    const qx2 = qx + rand() * 80;
    const qy2 = qy + rand() * 80;

    const expected = items
      .filter((it) => it.maxX >= qx && it.minX <= qx2 && it.maxY >= qy && it.minY <= qy2)
      .map((it) => it.index)
      .sort((a, b) => a - b);
    const actual = tree.search(qx, qy, qx2, qy2).sort((a, b) => a - b);
    assert.deepEqual(actual, expected);

    const someMatches = [];
    const found = tree.searchSome(qx, qy, qx2, qy2, (idx) => {
      someMatches.push(idx);
      return someMatches.length >= 1;
    });
    assert.equal(found, expected.length > 0);
  }
});

test('executeSpatialJoin uses R-tree index and handles 2,000 points x 400 polygons accurately and fast', () => {
  const polygons = [];
  for (let gx = 0; gx < 20; gx++) {
    for (let gy = 0; gy < 20; gy++) {
      polygons.push({
        type: 'Feature',
        properties: { zone_id: `Z-${gx}-${gy}` },
        geometry: {
          type: 'Polygon',
          coordinates: [[[gx, gy], [gx + 1, gy], [gx + 1, gy + 1], [gx, gy + 1], [gx, gy]]],
        },
      });
    }
  }

  const points = [];
  for (let i = 0; i < 2000; i++) {
    const gx = i % 20;
    const gy = Math.floor(i / 20) % 20;
    points.push({
      type: 'Feature',
      properties: { id: i, expectedZone: `Z-${gx}-${gy}` },
      geometry: { type: 'Point', coordinates: [gx + 0.5, gy + 0.5] },
    });
  }

  const start = performance.now();
  const result = executeSpatialJoin({
    targetDataset: {
      id: 'pts',
      name: 'pts',
      fields: [{ name: 'id', type: 'number' }, { name: 'expectedZone', type: 'string' }],
      geometryType: 'Point',
      detectedCRS: { code: 'EPSG:4326', name: 'WGS84' },
      sizeBytes: 1000,
      geojson: { type: 'FeatureCollection', features: points },
    },
    sourceDataset: {
      id: 'polys',
      name: 'polys',
      fields: [{ name: 'zone_id', type: 'string' }],
      geometryType: 'Polygon',
      detectedCRS: { code: 'EPSG:4326', name: 'WGS84' },
      sizeBytes: 1000,
      geojson: { type: 'FeatureCollection', features: polygons },
    },
    predicate: 'intersects',
    joinType: 'left',
    selectedSourceFields: ['zone_id'],
    outputName: 'joined',
  });
  const elapsedMs = performance.now() - start;

  assert.equal(result.matchedCount, 2000);
  assert.equal(result.dataset.geojson.features[0].properties.zone_id, 'Z-0-0');
  assert.equal(result.dataset.geojson.features[1999].properties.zone_id, 'Z-19-19');
  assert.ok(elapsedMs < 1500, `Expected spatial join to finish quickly, took ${elapsedMs.toFixed(1)}ms`);
});

test('executeAttributeJoin supports previewMaxRows estimate and Int32Array fuzzy matching', () => {
  const targetFeatures = Array.from({ length: 1200 }, (_, i) => ({
    type: 'Feature',
    geometry: null,
    properties: { city: i % 2 === 0 ? 'Dakkar' : 'Thies' },
  }));
  const sourceFeatures = [
    { type: 'Feature', geometry: null, properties: { name: 'Dakar', pop: 1146053 } },
    { type: 'Feature', geometry: null, properties: { name: 'Thiès', pop: 320000 } },
  ];

  const preview = executeAttributeJoin({
    targetDataset: {
      id: 't',
      name: 't',
      isNonSpatial: true,
      geometryType: 'Unknown',
      fields: [{ name: 'city', type: 'string' }],
      sizeBytes: 100,
      geojson: { type: 'FeatureCollection', features: targetFeatures },
    },
    sourceDataset: {
      id: 's',
      name: 's',
      isNonSpatial: true,
      geometryType: 'Unknown',
      fields: [{ name: 'name', type: 'string' }, { name: 'pop', type: 'number' }],
      sizeBytes: 100,
      geojson: { type: 'FeatureCollection', features: sourceFeatures },
    },
    targetKeyField: 'city',
    sourceKeyField: 'name',
    joinType: 'left',
    selectedSourceFields: ['pop'],
    outputName: 'preview',
    fuzzyMatching: true,
    fuzzyThreshold: 0.78,
    previewMaxRows: 50,
  });

  assert.equal(preview.isEstimate, true);
  assert.equal(preview.targetCount, 1200);
  assert.equal(preview.matchedCount, 50);
  assert.equal(preview.fuzzyMatchedCount, 50);
  assert.equal(preview.dataset.geojson.features.length, 50);
  assert.equal(preview.sampleRows[0].pop, 1146053);
});

test('queryAndSortFeatureIndices evaluates precompiled regex, numeric filters, and sorting', () => {
  const features = [
    { properties: { code: 'PAR-10', area: 350, note: 'Zone A' } },
    { properties: { code: 'PAR-02', area: 120, note: 'Zone B' } },
    { properties: { code: 'BLD-01', area: 900, note: 'Zone A' } },
    { properties: { code: 'PAR-25', area: 600, note: 'Zone A' } },
  ];
  const fields = [
    { name: 'code', type: 'string' },
    { name: 'area', type: 'number' },
    { name: 'note', type: 'string' },
  ];

  const indices = queryAndSortFeatureIndices(features, fields, {
    globalSearch: '',
    searchColumn: '__all__',
    caseSensitive: false,
    fuzzySearch: false,
    fuzzyThreshold: 0.78,
    rules: [
      { id: '1', field: 'code', operator: 'regex', value: '^PAR-' },
      { id: '2', field: 'area', operator: 'gte', value: '200' },
    ],
    ruleLogic: 'AND',
    sortField: 'area',
    sortDirection: 'desc',
  });

  assert.deepEqual(indices, [3, 0]);
});

test('340,000-row point dataset handles schema extraction, bounds, validation, and default table query quickly', async () => {
  const { extractSchemaFields } = await vite.ssrLoadModule('/src/core/formatParsers.ts');
  const { computeGeoJSONBounds, validateDatasetGeometries } = await vite.ssrLoadModule('/src/core/geometryValidation.ts');

  const count = 340_000;
  const features = new Array(count);
  for (let i = 0; i < count; i++) {
    features[i] = {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [-17.4 + (i % 1000) * 0.001, 14.7 + Math.floor(i / 1000) * 0.001] },
      properties: { id: i, name: `Row ${i}`, value: i * 1.5 },
    };
  }
  const geojson = { type: 'FeatureCollection', features };

  const t0 = performance.now();
  const fields = extractSchemaFields(geojson);
  const bounds = computeGeoJSONBounds(geojson);
  const issues = validateDatasetGeometries(geojson, 'EPSG:4326');
  const indices = queryAndSortFeatureIndices(features, fields, {
    globalSearch: '',
    searchColumn: '__all__',
    caseSensitive: false,
    fuzzySearch: false,
    fuzzyThreshold: 0.78,
    rules: [],
    ruleLogic: 'AND',
    sortField: null,
    sortDirection: 'asc',
  });
  const elapsed = performance.now() - t0;

  assert.equal(fields.length, 3);
  assert.equal(bounds[0], -17.4);
  assert.equal(issues.length, 0);
  assert.equal(indices.length, count);
  assert.ok(elapsed < 2000, `Expected 340k pipeline to run fast, took ${elapsed.toFixed(1)}ms`);
});

test('dense Excel sheet preview and import return full row count without full-sheet cloning', async () => {
  const XLSX = await import('xlsx');
  const { inspectAllExcelSheets, inspectExcelWorkbook } = await vite.ssrLoadModule('/src/core/excelParser.ts');

  const rows = [['id', 'name', 'lon', 'lat']];
  for (let i = 0; i < 5000; i++) {
    rows.push([i, `Site ${i}`, -17.4 + i * 0.0001, 14.7 + i * 0.0001]);
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Points');
  const arr = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  const buf = arr instanceof ArrayBuffer ? arr : arr.buffer.slice(arr.byteOffset, arr.byteOffset + arr.byteLength);

  const summaries = inspectAllExcelSheets(buf);
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].rowCount, 5000);
  assert.equal(summaries[0].hasCoordinates, true);
  assert.equal(summaries[0].previewRows.length, 5);

  const parsed = inspectExcelWorkbook(buf, 'sites.xlsx', 'Points');
  assert.equal(parsed.needsManualMapping, false);
  assert.equal(parsed.totalRowCount, 5000);
  assert.equal(parsed.dataset.featureCount, 5000);
  assert.equal(parsed.dataset.geojson.features[0].properties.name, 'Site 0');
});
