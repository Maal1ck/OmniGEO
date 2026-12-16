# OmniGeo Desktop

A high-performance geospatial data processing workbench for reliable batch format conversion, coordinate reference system (CRS) transformation, visual validation, and large collections of spatial files.

---

## 1. Product Overview

OmniGeo provides a clean, modern, local-first processing workbench for GIS analysts, surveyors, cartographers, and engineering teams. It bridges the gap between ad-hoc command line GDAL scripts and bloated desktop GIS suites by focusing squarely on the core batch workflow:

**Import Data → Configure Conversion → Validate → Process Batch → Review Results → Export Manifest.**

### Supported Vector Formats
- **OGC GeoPackage (`.gpkg`)**: Standard SQLite spatial database with `gpkg_spatial_ref_sys`, `gpkg_contents`, and `gpkg_geometry_columns`.
- **Esri File Geodatabase (`.gdb.zip`)**: Written with the bundled GDAL OpenFileGDB driver; extract the archive to its `.gdb` folder before opening it in ArcGIS Pro.
- **ESRI Shapefile (`.zip`)**: Automated sidecar bundling (`.shp`, `.shx`, `.dbf`, `.prj`, `.cpg`) with ESRI WKT projection definitions.
- **RFC 7946 GeoJSON (`.geojson`, `.json`)**: High-fidelity Web GIS standard.
- **Keyhole Markup Language (`.kml`, `.kmz`)**: Google Earth Placemarks, Polygons, and LineStrings with ExtendedData attributes.
- **Spatial CSV (`.csv`)**: Tabular export and ingestion with coordinate detection (`latitude`/`longitude`, `northing`/`easting`).

---

## 2. Key Architecture & Features

### 2.1 Batch Workspace
- **Desktop Workspace & Craft Tools:** The compact workspace combines drag-and-drop ingestion with a searchable, right-side Craft tools panel that can be toggled from the workspace toolbar.
- **Drag-and-Drop Ingestion:** Accepts multiple files or folders.
- **Sidecar Intelligence:** Recognizes a Shapefile as an interdependent bundle (`.shp`, `.shx`, `.dbf`, `.prj`, `.cpg`). Warns immediately when critical index (`.shx`) or table (`.dbf`) sidecars are missing.
- **Non-blocking Metadata Extraction:** Inspects geometry type, feature count, detected CRS, and coordinate bounds.
- **Filtering & Search:** Real-time search across file names, detected CRS, format pills, and validation status.
- **Local Workspace Persistence:** Imported datasets and their edits are saved in browser/Electron IndexedDB and restored on restart. Original files on disk are never overwritten.

### 2.2 Workspace Processing & Version History
- **Integrated Processing Controls:** Choose output format, target CRS, coordinate operation, and naming pattern directly in the Workspace.
- **Update or Copy:** Apply successful batch changes to the current workspace dataset or add the processed result as a separate copy. Dry-run validates without changing workspace data.
- **Coordinate Reference System (CRS) Registry:** Searchable offline catalogue of more than 6,900 EPSG geographic and projected coordinate systems plus custom PROJ string definitions. Shapefile `.prj` detection uses the top-level authority identifier and preserves the source coordinate values.
- **Reproject vs. Assign CRS Distinction:**
  - *Reproject:* Transforms coordinates via PROJ mathematical equations.
  - *Assign:* Metadata override only; preserves numerical coordinates without distortion.
- **Undo and Version Restore:** Each workspace dataset retains its latest 20 saved versions, with undo, redo, and restore controls in its version history.
- **Combined Export:** Optionally package processed outputs into a single GeoPackage or File Geodatabase archive.

### 2.3 Interactive Map Preview & Attribute Inspection
- **Leaflet Vector Canvas:** Interactive map with pan, zoom to extent, and layer switching.
- **Basemap Engine:** Switch between Dark Minimalist, OpenStreetMap, Satellite, and a **100% Offline Spatial Grid** requiring zero internet requests.
- **Source vs. Output Comparison:** Overlay processed output geometries against source geometries to visually audit reprojection fidelity.
- **Tabular Attribute Inspector:** Sortable, searchable table viewer with column schema analysis and feature popups.
- **Cursor Coordinates:** Read live latitude/longitude in EPSG:4326 at the map pointer.

### 2.4 Batch Job Monitor & Reporting
- **Multi-threaded Worker Pool:** Configurable concurrency limit to protect system memory and disk I/O.
- **Per-file Pipeline Logging:** Detailed, timestamped execution steps (Inspect, CRS Transform, Validate, Serialize, Finalize).
- **Failure Isolation:** Corrupt files fail independently without interrupting or stopping the remaining batch jobs.
- **GIS Data Dictionary:** Import PostgreSQL metadata, ArcGIS Pro JSON, or DDL schemas to document tables, feature classes, and relationships; imported table structures can also guide target-column and join-key mapping in Schema Enrichment. Distinguish PostGIS from ArcGIS spatial layers, export a standalone HTML dictionary grouped by service, and compare two PostgreSQL/ArcGIS JSON snapshots in an HTML change report.
- **Schema Enrichment:** Generate ArcPy or SQL scripts that insert only rows missing from the target by one or more matching keys. Existing rows are left unchanged and the target schema is never altered; geometry is copied when the source and target support it.
- **Geometry Attributes Craft:** Add source-CRS X/Y fields for points, and geodesic length fields for lines or polygon perimeters.
### 2.5 Groundbreaking GIS Engineering Capabilities
1. **Spatial Pre-Flight Doctor & Auto-Repair:**
   - Heuristic coordinate axis-inversion ($X \leftrightarrow Y$ / Lat vs. Lon) diagnosis with confidence score and 1-click swap repair.
   - CRS bounding box fingerprinting matching coordinate ranges against global/regional envelopes (e.g. Lambert-93, British National Grid, UTM zones).
   - 1-Click topology repair snapping unclosed rings, removing duplicate consecutive vertices, and cleaning NaNs.
2. **Interactive Map "Swipe Curtain" & Datum Shift Visualizer:**
   - Draggable vertical split-screen curtain comparing raw source features against reprojected target features.
   - Real-time geodetic vertex drift calculator verifying sub-millimeter survey tolerance.
3. **Multi-Layer GeoPackage Consolidator & QGIS Handoff Generator:**
   - Consolidates an entire batch of disparate files into a single unified OGC GeoPackage container (`.gpkg`).
   - Automatically generates an accompanying styled QGIS 3.x project file (`.qgs`) with symbology and layer grouping.
4. **Certified Geospatial QA/QC Audit Certificate:**
   - Cryptographically sealed with SHA-256 checksums of input and output files.
   - Full PROJ geodetic transformation pipeline disclosure, geometry validation metrics, and exportable/printable HTML report.
5. **Visual Batch Schema Harmonizer:**
   - Interactive matrix table mapping disparate column names from multiple contractors into a standardized schema with type coercion and casing rules.

---

## 3. Windows Desktop App (Electron)

The desktop app loads the built workbench directly inside an Electron window. It does
not require opening a browser or connecting to a local web server.

### 3.1 Build and run the desktop app
\`\`\`powershell
npm install
python -m pip install ".[filegdb-exporter]"
npm run filegdb:build
npm run electron:start
\`\`\`

### 3.2 Create the Windows installer

Install the Python GIS dependencies and PyInstaller once, then create the
distributable Windows x64 setup installer. The build bundles the FileGDB
exporter and its Pyogrio-provided GDAL runtime with the app. End users do not
need Python or a separate GDAL installation:

\`\`\`powershell
python -m pip install ".[filegdb-exporter]"
npm run dist:win
\`\`\`

The installer is written to the \`release\` directory.

The standalone \`gdal\` Python package is intentionally not installed. Pyogrio
provides the GDAL runtime used by the bundled OpenFileGDB exporter.

---

## 4. Running the Web GIS Workbench

The application runs directly in modern desktop browsers via Vite and TypeScript:

\`\`\`bash
# Install dependencies
npm install

# Start development server
npm run dev
\`\`\`

Open [http://localhost:3000](http://localhost:3000) in your browser.

The EPSG catalogue is generated from [epsg-index](https://www.npmjs.com/package/epsg-index) and its ISC license is included in the app at `licenses/epsg-index.txt`.
