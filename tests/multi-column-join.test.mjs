import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: './vite.config.ts',
  appType: 'custom',
  logLevel: 'silent',
  server: { middlewareMode: true },
});

const { executeAttributeJoin, executeSpatialJoin } = await vite.ssrLoadModule('/src/core/spatialJoinEngine.ts');
after(() => vite.close());

function makeTable(id, name, rows, fields) {
  return {
    id,
    name,
    originalFileName: `${name}.csv`,
    format: 'csv',
    sizeBytes: 1000,
    featureCount: rows.length,
    geometryType: 'Unknown',
    detectedCRS: { code: 'EPSG:4326', name: 'WGS 84', proj4: '' },
    crsStatus: 'verified',
    bounds: [0, 0, 0, 0],
    fields,
    geojson: {
      type: 'FeatureCollection',
      features: rows.map((properties) => ({ type: 'Feature', geometry: null, properties })),
    },
    validationIssues: [],
    status: 'ready',
    addedAt: Date.now(),
    isNonSpatial: true,
  };
}

function makeSpatialLayer(id, name, features, geometryType = 'Polygon') {
  return {
    id,
    name,
    originalFileName: `${name}.geojson`,
    format: 'geojson',
    sizeBytes: 1000,
    featureCount: features.length,
    geometryType,
    detectedCRS: { code: 'EPSG:4326', name: 'WGS 84', proj4: '' },
    crsStatus: 'verified',
    bounds: [0, 0, 10, 10],
    fields: features[0]?.properties
      ? Object.keys(features[0].properties).map((name) => ({ name, type: 'string', sampleValues: [] }))
      : [],
    geojson: { type: 'FeatureCollection', features },
    validationIssues: [],
    status: 'ready',
    addedAt: Date.now(),
  };
}

test('2-column composite exact join matches only when both columns match', () => {
  const target = makeTable(
    't1',
    'parcels',
    [
      { region: 'Dakar', commune: 'Plateau', area: 12 },
      { region: 'Dakar', commune: 'Medina', area: 20 },
      { region: 'Thies', commune: 'Plateau', area: 15 },
      { region: 'Dakar', commune: '', area: 8 },
    ],
    [
      { name: 'region', type: 'string', sampleValues: ['Dakar'] },
      { name: 'commune', type: 'string', sampleValues: ['Plateau'] },
      { name: 'area', type: 'number', sampleValues: [12] },
    ],
  );

  const source = makeTable(
    's1',
    'metrics',
    [
      { reg: 'Dakar', com: 'Plateau', score: 95 },
      { reg: 'Dakar', com: 'Medina', score: 80 },
      { reg: 'Thies', com: 'Mbour', score: 70 },
    ],
    [
      { name: 'reg', type: 'string', sampleValues: ['Dakar'] },
      { name: 'com', type: 'string', sampleValues: ['Plateau'] },
      { name: 'score', type: 'number', sampleValues: [95] },
    ],
  );

  const result = executeAttributeJoin({
    targetDataset: target,
    sourceDataset: source,
    keyPairs: [
      { targetField: 'region', sourceField: 'reg' },
      { targetField: 'commune', sourceField: 'com' },
    ],
    joinType: 'left',
    selectedSourceFields: ['score'],
    prefix: 'j_',
    outputName: 'joined_2col',
    fuzzyMatching: false,
  });

  assert.equal(result.matchedCount, 2);
  assert.equal(result.unmatchedCount, 2);
  const scores = result.dataset.geojson.features.map((f) => f.properties.j_score);
  assert.deepEqual(scores, [95, 80, null, null]);
});

test('3-column composite mixed join uses exact numeric match plus fuzzy text match', () => {
  const target = makeTable(
    't2',
    'census',
    [
      { region: 'Thies', commune: 'Mbour', year: 2024 },
      { region: 'Thies', commune: 'Mbour', year: 2025 },
      { region: 'Saint-Louis', commune: 'Dagana', year: 2024 },
    ],
    [
      { name: 'region', type: 'string', sampleValues: ['Thies'] },
      { name: 'commune', type: 'string', sampleValues: ['Mbour'] },
      { name: 'year', type: 'number', sampleValues: [2024] },
    ],
  );

  const source = makeTable(
    's2',
    'reference',
    [
      { region: 'Thiès', commune: 'Mboor', year: 2024, population: 120000 },
      { region: 'Thiès', commune: 'Mboor', year: 2023, population: 110000 },
      { region: 'Saint Louis', commune: 'Dagana', year: 2024, population: 45000 },
    ],
    [
      { name: 'region', type: 'string', sampleValues: ['Thiès'] },
      { name: 'commune', type: 'string', sampleValues: ['Mboor'] },
      { name: 'year', type: 'number', sampleValues: [2024] },
      { name: 'population', type: 'number', sampleValues: [120000] },
    ],
  );

  const result = executeAttributeJoin({
    targetDataset: target,
    sourceDataset: source,
    keyPairs: [
      { targetField: 'region', sourceField: 'region' },
      { targetField: 'commune', sourceField: 'commune' },
      { targetField: 'year', sourceField: 'year' },
    ],
    joinType: 'inner',
    selectedSourceFields: ['population'],
    prefix: '',
    outputName: 'joined_3col_fuzzy',
    fuzzyMatching: true,
    fuzzyThreshold: 0.78,
  });

  assert.equal(result.matchedCount, 2);
  assert.equal(result.fuzzyMatchedCount, 2);
  assert.equal(result.dataset.geojson.features.length, 2);
  const pops = result.dataset.geojson.features.map((f) => f.properties.population);
  assert.deepEqual(pops, [120000, 45000]);
});

test('single-column backward compatibility works without keyPairs', () => {
  const target = makeTable(
    't3',
    'sites',
    [{ id: 'A1' }, { id: 'A2' }],
    [{ name: 'id', type: 'string', sampleValues: ['A1'] }],
  );
  const source = makeTable(
    's3',
    'lookup',
    [{ code: 'a1', label: 'North' }],
    [
      { name: 'code', type: 'string', sampleValues: ['a1'] },
      { name: 'label', type: 'string', sampleValues: ['North'] },
    ],
  );

  const result = executeAttributeJoin({
    targetDataset: target,
    sourceDataset: source,
    targetKeyField: 'id',
    sourceKeyField: 'code',
    joinType: 'left',
    selectedSourceFields: ['label'],
    prefix: 'src_',
    outputName: 'compat',
    fuzzyMatching: false,
  });

  assert.equal(result.matchedCount, 1);
  assert.equal(result.dataset.geojson.features[0].properties.src_label, 'North');
  assert.equal(result.dataset.geojson.features[1].properties.src_label, null);
});

test('normalizeKeyValue matches leading zeros, float/comma decimals, zero, and NBSP whitespace', () => {
  const target = makeTable(
    't-norm',
    'target',
    [
      { code: '01', name: 'Dakar\u00A0  Plateau' },
      { code: '0042', name: 'Thies' },
      { code: '12,50', name: 'Mbour' },
      { code: '00', name: 'Origin' },
      { code: '12.0', name: 'FloatKey' },
    ],
    [
      { name: 'code', type: 'string', sampleValues: ['01'] },
      { name: 'name', type: 'string', sampleValues: ['Dakar'] },
    ],
  );
  const source = makeTable(
    's-norm',
    'source',
    [
      { id: 1, label: 'dakar plateau', tag: 'M1' },
      { id: 42, label: 'thies', tag: 'M2' },
      { id: 12.5, label: 'mbour', tag: 'M3' },
      { id: 0, label: 'origin', tag: 'M4' },
      { id: 12, label: 'floatkey', tag: 'M5' },
    ],
    [
      { name: 'id', type: 'number', sampleValues: [1] },
      { name: 'label', type: 'string', sampleValues: ['dakar plateau'] },
      { name: 'tag', type: 'string', sampleValues: ['M1'] },
    ],
  );

  const result = executeAttributeJoin({
    targetDataset: target,
    sourceDataset: source,
    keyPairs: [
      { targetField: 'code', sourceField: 'id' },
      { targetField: 'name', sourceField: 'label' },
    ],
    joinType: 'left',
    selectedSourceFields: ['tag'],
    prefix: '',
    outputName: 'norm_joined',
    fuzzyMatching: false,
  });

  assert.equal(result.matchedCount, 5);
  assert.equal(result.unmatchedCount, 0);
  assert.equal(result.matchPercentage, 100);
  assert.deepEqual(
    result.dataset.geojson.features.map((f) => f.properties.tag),
    ['M1', 'M2', 'M3', 'M4', 'M5'],
  );
});

test('fuzzy join resolves duplicate source rows instead of dropping valid matches', () => {
  const target = makeTable(
    't-dup',
    'target',
    [{ commune: 'Mboor' }],
    [{ name: 'commune', type: 'string', sampleValues: ['Mboor'] }],
  );
  const source = makeTable(
    's-dup',
    'source',
    [
      { commune: 'Mbour', zone: 'West' },
      { commune: 'Mbour', zone: 'East' },
    ],
    [
      { name: 'commune', type: 'string', sampleValues: ['Mbour'] },
      { name: 'zone', type: 'string', sampleValues: ['West'] },
    ],
  );

  const result = executeAttributeJoin({
    targetDataset: target,
    sourceDataset: source,
    keyPairs: [{ targetField: 'commune', sourceField: 'commune' }],
    joinType: 'left',
    selectedSourceFields: ['zone'],
    prefix: '',
    outputName: 'dup_fuzzy',
    fuzzyMatching: true,
    fuzzyThreshold: 0.75,
  });

  assert.equal(result.matchedCount, 1);
  assert.equal(result.fuzzyMatchedCount, 1);
  assert.equal(result.duplicateSourceKeyCount, 1);
  assert.equal(result.dataset.geojson.features[0].properties.zone, 'West');
});

test('exact join preview computes full-dataset exact match count even when leading rows are unmatched', () => {
  const rows = [];
  for (let i = 0; i < 600; i++) {
    rows.push({ code: i < 100 ? `MISS-${i}` : `HIT-${i % 10}` });
  }
  const target = makeTable(
    't-prev',
    'big_target',
    rows,
    [{ name: 'code', type: 'string', sampleValues: ['MISS-0'] }],
  );
  const source = makeTable(
    's-prev',
    'lookup',
    Array.from({ length: 10 }, (_, i) => ({ code: `HIT-${i}`, ok: 'yes' })),
    [
      { name: 'code', type: 'string', sampleValues: ['HIT-0'] },
      { name: 'ok', type: 'string', sampleValues: ['yes'] },
    ],
  );

  const preview = executeAttributeJoin({
    targetDataset: target,
    sourceDataset: source,
    keyPairs: [{ targetField: 'code', sourceField: 'code' }],
    joinType: 'inner',
    selectedSourceFields: ['ok'],
    prefix: '',
    outputName: 'preview',
    fuzzyMatching: false,
    previewMaxRows: 50,
  });

  assert.equal(preview.isEstimate, false);
  assert.equal(preview.targetCount, 600);
  assert.equal(preview.matchedCount, 500);
  assert.equal(preview.unmatchedCount, 100);
  assert.equal(preview.matchPercentage, 83.3);
  assert.equal(preview.dataset.featureCount, 500);
  assert.ok((preview.unmatchedTargetKeySamples?.length || 0) > 0);
});

test('spatial join detects cross-overlapping polygons and rejects point contains polygon', () => {
  const horizontal = makeSpatialLayer('t-poly', 'horiz', [
    {
      type: 'Feature',
      properties: { id: 'H' },
      geometry: {
        type: 'Polygon',
        coordinates: [[[0, 4], [10, 4], [10, 6], [0, 6], [0, 4]]],
      },
    },
  ]);
  const vertical = makeSpatialLayer('s-poly', 'vert', [
    {
      type: 'Feature',
      properties: { tag: 'V' },
      geometry: {
        type: 'Polygon',
        coordinates: [[[4, 0], [6, 0], [6, 10], [4, 10], [4, 0]]],
      },
    },
  ]);
  const cross = executeSpatialJoin({
    targetDataset: horizontal,
    sourceDataset: vertical,
    predicate: 'intersects',
    joinType: 'left',
    selectedSourceFields: ['tag'],
    prefix: '',
    outputName: 'cross',
  });
  assert.equal(cross.matchedCount, 1);

  const pt = makeSpatialLayer('t-pt', 'pt', [
    {
      type: 'Feature',
      properties: { id: 'P' },
      geometry: { type: 'Point', coordinates: [5, 5] },
    },
  ], 'Point');
  const impossibleContains = executeSpatialJoin({
    targetDataset: pt,
    sourceDataset: vertical,
    predicate: 'contains',
    joinType: 'left',
    selectedSourceFields: ['tag'],
    prefix: '',
    outputName: 'pt_contains',
  });
  assert.equal(impossibleContains.matchedCount, 0);
});
