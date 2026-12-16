import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: './vite.config.ts',
  appType: 'custom',
  logLevel: 'silent',
  server: { middlewareMode: true },
});
const analytics = await vite.ssrLoadModule('/src/core/spatialAnalytics.ts');
const generator = await vite.ssrLoadModule('/src/core/enrichmentScriptGenerator.ts');
after(() => vite.close());

function createColumn(sourceName) {
  return {
    sourceName,
    targetName: sourceName,
    alias: sourceName,
    selected: true,
    existsInTarget: true,
    inferredType: 'string',
    targetType: 'string',
    length: 64,
    nullable: true,
    defaultValue: '',
    maxObservedLength: 10,
    nonNullCount: 1,
    totalRows: 1,
    sampleValues: [],
  };
}

const sourceDataset = {
  name: 'points',
  originalFileName: 'points.geojson',
  format: 'geojson',
  featureCount: 1,
  geometryType: 'Point',
  isNonSpatial: false,
  detectedCRS: { code: 'EPSG:4326' },
  geojson: {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      properties: { id: 'A', code: '01', name: 'Alpha' },
      geometry: { type: 'Point', coordinates: [-7, 32] },
    }],
  },
};

const baseConfig = {
  sourceDataset,
  targetSchema: 'public',
  targetTableName: 'target',
  sourceSchema: 'public',
  sourceTableName: 'source',
  arcpyTargetPath: 'C:\\data\\target.gdb\\target',
  arcpySourcePath: 'C:\\data\\source.geojson',
  arcpyMode: 'insert_from_source',
  arcpyUseEditSession: false,
  arcpyAddMessages: true,
  sqlDialect: 'postgresql',
  sqlMode: 'insert_from_source',
  sqlWrapTransaction: true,
  sqlIncludeComments: false,
  targetJoinKey: 'id',
  sourceJoinKey: 'id',
  additionalJoinKeys: [{ sourceKey: 'code', targetKey: 'code' }],
  caseInsensitiveJoin: true,
  overwritePolicy: 'overwrite',
  embeddedRowLimit: 0,
  sourceGeometryColumn: 'geom',
  targetGeometryColumn: 'geom',
  targetGeometrySRID: 3857,
  targetGeometryType: 'Point',
  targetFieldsKnown: true,
  knownTargetFields: ['id', 'code', 'name', 'geom'],
  columns: ['id', 'code', 'name'].map(createColumn),
};

test('geodesic perimeter handles polygons in geographic and projected CRSs', () => {
  const geographic = analytics.calculateGeometryLength({
    type: 'Polygon',
    coordinates: [[[0, 0], [0.01, 0], [0.01, 0.01], [0, 0.01], [0, 0]]],
  });
  assert(geographic > 4400 && geographic < 4500);

  const projected = analytics.calculateGeometryLength({
    type: 'Polygon',
    coordinates: [[[0, 0], [1000, 0], [1000, 1000], [0, 1000], [0, 0]]],
  }, 'EPSG:3857');
  assert(projected > 3990 && projected < 4010);
});

test('geometry Craft adds zero-valued point X/Y and polygon perimeter fields', () => {
  const pointResult = analytics.appendCoordinateAndLengthColumnsToDataset({
    detectedCRS: { code: 'EPSG:4326' },
    fields: [],
    geojson: {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: {},
        geometry: { type: 'Point', coordinates: [0, 0] },
      }],
    },
  });
  assert.deepEqual(pointResult.addedColumns, ['x_coord', 'y_coord']);
  assert.equal(pointResult.updatedDataset.geojson.features[0].properties.x_coord, 0);
  assert.equal(pointResult.updatedDataset.geojson.features[0].properties.y_coord, 0);

  const polygonResult = analytics.appendCoordinateAndLengthColumnsToDataset({
    detectedCRS: { code: 'EPSG:3857' },
    fields: [],
    geojson: {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: {},
        geometry: { type: 'Polygon', coordinates: [[[0, 0], [1000, 0], [1000, 1000], [0, 1000], [0, 0]]] },
      }],
    },
  });
  assert.deepEqual(polygonResult.addedColumns, ['length_m']);
  assert(polygonResult.updatedDataset.geojson.features[0].properties.length_m > 3990);
});

test('SQL generator inserts unmatched rows using composite keys without DDL or updates', () => {
  const result = generator.generateEnrichmentScript({ ...baseConfig, engine: 'sql' });
  assert.match(result.code, /INSERT INTO/);
  assert.match(result.code, /ROW_NUMBER/);
  assert.match(result.code, /NOT EXISTS/);
  assert.match(result.code, /\"id\"/);
  assert.match(result.code, /\"code\"/);
  assert.doesNotMatch(result.code, /ALTER TABLE|UPDATE\s+(?:target|tgt)/i);
});

test('embedded SQL and ArcPy inserts include compatible geometry', () => {
  const sql = generator.generateEnrichmentScript({
    ...baseConfig,
    engine: 'sql',
    sqlMode: 'standalone_embedded',
  });
  assert.match(sql.code, /ST_GeomFromGeoJSON/);
  assert.match(sql.code, /ST_Transform/);
  assert.match(sql.code, /SELECT .*\nWHERE NOT EXISTS/);
  assert.doesNotMatch(sql.code, /^\s+AND NOT EXISTS/m);
  const insertColumns = sql.code.match(/INSERT INTO [^\n]+\(([^)]+)\)/)?.[1];
  assert.ok(insertColumns);
  assert.equal((insertColumns.match(/"geom"/g) || []).length, 1);

  const noSridSql = generator.generateEnrichmentScript({
    ...baseConfig,
    sourceDataset: { ...sourceDataset, detectedCRS: undefined },
    engine: 'sql',
    sqlMode: 'standalone_embedded',
  });
  assert.match(noSridSql.warnings.join(' '), /no EPSG SRID/);
  assert.doesNotMatch(noSridSql.code, /INSERT INTO [^\n]+\([^)]*"geom"/);

  const python = generator.generateEnrichmentScript({
    ...baseConfig,
    engine: 'arcpy',
    arcpyMode: 'standalone_embedded',
  });
  assert.match(python.code, /arcpy\.da\.InsertCursor/);
  assert.match(python.code, /arcpy\.FromWKT/);
  assert.doesNotMatch(python.code, /AddFields|UpdateCursor|JoinField/);
});
