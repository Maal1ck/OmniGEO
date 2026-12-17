import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: './vite.config.ts',
  appType: 'custom',
  logLevel: 'silent',
  server: { middlewareMode: true },
});

const engine = await vite.ssrLoadModule('/src/core/postgresReportEngine.ts');
after(() => vite.close());

test('HTML Data Dictionary displays relationships per table, TOC counts, service counts, and matrix for unqualified & quoted names', () => {
  const html = engine.generateStandaloneHtmlReport(engine.SAMPLE_POSTGRES_DATABASES.cadastre, 'fr');

  // TOC should NOT show ↑0 ↓0 for linked tables like parcelles_cadastrales
  assert.doesNotMatch(html, /cadastre\.parcelles_cadastrales<\/a>\s*<span class="toc-tag">[^<]*↑0 ↓0/);
  assert.match(html, /cadastre\.parcelles_cadastrales<\/a>\s*<span class="toc-tag">[^<]*↑2 ↓2/);

  // Service groups should count connected relationships (including parent tables in Urbanisme)
  assert.doesNotMatch(html, /Aménagement du Territoire &amp; Urbanisme<\/h3>\s*<span class="svc-stats">[^<]*0 relations/);
  assert.match(html, /Conservation Foncière &amp; Cadastre[\s\S]*?4 relations/);

  // Per-table card header & body relationships strip
  assert.match(html, /<strong>4<\/strong>\s*relations/);
  assert.match(html, /class="table-rels-strip"/);
  assert.match(html, /FK code_commune_fk &rarr; communes_territoriales\.code_commune/);

  // Relationships matrix must contain relationship rows (not blank!)
  assert.match(html, /fk_parcelles_commune/);
  assert.match(html, /fk_droits_parcelle/);
  assert.match(html, /fk_bornes_parcelle/);
});

test('computeTableProfile and collectEffectiveRelationships resolve quoted, schema-qualified, and column-level FKs', () => {
  const schema = {
    databaseName: 'test_db',
    generatedAt: '2026-01-01T00:00:00Z',
    tables: [
      {
        name: 'parent_zones',
        schema: 'sig',
        estimatedRows: 10,
        primaryKeys: ['id'],
        foreignKeys: [],
        isSpatial: true,
        columns: [
          { name: 'id', dataType: 'integer', isNullable: false, defaultValue: null, isPrimaryKey: true, isForeignKey: false, isGeometry: false },
          { name: 'geom', dataType: 'geometry(Polygon, 4326)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: true },
        ],
      },
      {
        name: 'child_assets',
        schema: 'sig',
        estimatedRows: 25,
        primaryKeys: ['id'],
        foreignKeys: [],
        isSpatial: false,
        columns: [
          { name: 'id', dataType: 'integer', isNullable: false, defaultValue: null, isPrimaryKey: true, isForeignKey: false, isGeometry: false },
          {
            name: 'zone_id',
            dataType: 'integer',
            isNullable: false,
            defaultValue: null,
            isPrimaryKey: false,
            isForeignKey: true,
            foreignKeyTarget: { schema: 'sig', table: 'parent_zones', column: 'id' },
            isGeometry: false,
          },
        ],
      },
    ],
    relationships: [
      {
        id: 'rel_1',
        constraintName: 'fk_child_zone',
        sourceTable: '"sig"."child_assets"',
        sourceColumn: 'zone_id',
        targetTable: 'PARENT_ZONES',
        targetColumn: 'id',
        cardinality: '1:N',
      },
    ],
    summary: {
      totalTables: 2,
      totalRecords: 35,
      totalColumns: 4,
      totalRelationships: 1,
      totalSpatialTables: 1,
      dataTypesDistribution: {},
    },
  };

  const parentProfile = engine.computeTableProfile(schema.tables[0], schema, 'fr');
  assert.match(parentProfile.rattachement, /"sig"\."child_assets"\.zone_id → PARENT_ZONES\.id/);

  const html = engine.generateStandaloneHtmlReport(schema, 'en');
  assert.match(html, /<strong>1<\/strong>\s*relationship/);
  assert.match(html, /sig\.parent_zones<\/a>\s*<span class="toc-tag">[^<]*↑0 ↓1/);
  assert.match(html, /sig\.child_assets<\/a>\s*<span class="toc-tag">[^<]*↑1 ↓0/);
});

test('MCD HTML includes compact gathering layout and viewport auto-fit when filtering by Service', () => {
  const mpdHtml = engine.generatePhysicalDataModelHtml(engine.SAMPLE_POSTGRES_DATABASES.cadastre, 'fr');
  assert.match(mpdHtml, /function layoutVisibleTables\(/);
  assert.match(mpdHtml, /function fitVisibleTablesToViewport\(/);
  assert.match(mpdHtml, /function orderTablesByConnectivity\(/);
  assert.match(mpdHtml, /layoutVisibleTables\(\{\s*compact:\s*true,\s*fitView:\s*true\s*\}\)/);
});
