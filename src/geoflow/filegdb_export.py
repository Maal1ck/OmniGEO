import argparse
import json
import re
import sys
import tempfile
import zipfile
from pathlib import Path
from typing import Any

import geopandas as gpd
import pandas as pd
import pyogrio
from shapely.geometry import shape


_FIELD_NAME_LIMIT = 64
_LAYER_NAME_LIMIT = 160


def _unique_name(value: str, used: set[str], limit: int, fallback: str) -> str:
    base = re.sub(r"[^A-Za-z0-9_]", "_", value).strip("_")[:limit] or fallback
    if base[0].isdigit():
        base = f"layer_{base}"[:limit]
    candidate = base
    suffix = 2
    while candidate.casefold() in used:
        suffix_text = f"_{suffix}"
        candidate = f"{base[:limit - len(suffix_text)]}{suffix_text}"
        suffix += 1
    used.add(candidate.casefold())
    return candidate


def _safe_value(value: Any) -> Any:
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return value


def _features_for_layer(layer: dict[str, Any]) -> list[dict[str, Any]]:
    geojson = layer.get("geojson")
    if not isinstance(geojson, dict):
        raise ValueError(f'Layer "{layer.get("name", "unnamed")}" has no GeoJSON object.')
    if geojson.get("type") == "Feature":
        features = [geojson]
    else:
        features = geojson.get("features")
    if not isinstance(features, list):
        raise ValueError(f'Layer "{layer.get("name", "unnamed")}" is not a GeoJSON FeatureCollection.')
    if not all(isinstance(feature, dict) for feature in features):
        raise ValueError(f'Layer "{layer.get("name", "unnamed")}" contains a malformed feature.')
    return features


def _to_frame(layer: dict[str, Any], layer_name: str) -> pd.DataFrame:
    features = _features_for_layer(layer)
    rows: list[dict[str, Any]] = []
    geometries = []
    source_fields: list[str] = []

    for index, feature in enumerate(features):
        properties = feature.get("properties") or {}
        if not isinstance(properties, dict):
            raise ValueError(f'Layer "{layer_name}" feature {index + 1} has invalid properties.')
        for field in properties:
            if field not in source_fields:
                source_fields.append(field)
        rows.append({str(field): _safe_value(value) for field, value in properties.items()})

        geometry = feature.get("geometry")
        try:
            geometries.append(shape(geometry) if geometry is not None else None)
        except (AttributeError, TypeError, ValueError) as error:
            raise ValueError(f'Layer "{layer_name}" feature {index + 1} has invalid geometry: {error}') from error

    used_fields = {"objectid", "shape"}
    field_name_map = {}
    for index, source_field in enumerate(source_fields, start=1):
        clean_name = _unique_name(str(source_field), used_fields, _FIELD_NAME_LIMIT, f"field_{index}")
        if clean_name.casefold() in {"objectid", "shape"}:
            clean_name = _unique_name(f"{clean_name}_source", used_fields, _FIELD_NAME_LIMIT, f"field_{index}")
        field_name_map[source_field] = clean_name
    rows = [
        {field_name_map[field]: value for field, value in row.items()}
        for row in rows
    ]

    frame = pd.DataFrame(rows)
    has_geometry = any(geometry is not None and not geometry.is_empty for geometry in geometries)
    if not has_geometry and layer.get("isNonSpatial"):
        return frame
    if not has_geometry:
        raise ValueError(f'Layer "{layer_name}" is marked spatial but has no valid geometry to export.')

    return gpd.GeoDataFrame(
        frame,
        geometry=geometries,
        crs=layer.get("crsCode"),
    )


def export_filegdb(request: dict[str, Any], output_zip: Path) -> None:
    if not isinstance(request, dict):
        raise ValueError("The export request must be a JSON object.")
    datasets = request.get("datasets")
    if not isinstance(datasets, list) or not datasets:
        raise ValueError("The export request must contain at least one dataset.")
    if not all(isinstance(dataset, dict) for dataset in datasets):
        raise ValueError("The export request contains a malformed dataset.")

    requested_base_name = re.sub(
        r"\.(?:gdb(?:\.zip)?|zip)$",
        "",
        str(request.get("gdbBaseName") or "omnigeo_geodatabase"),
        flags=re.IGNORECASE,
    )
    gdb_name = _unique_name(requested_base_name, set(), 120, "geodatabase")
    gdb_folder_name = f"{gdb_name}.gdb"

    used_layer_names: set[str] = set()
    with tempfile.TemporaryDirectory(prefix="omnigeo-filegdb-") as temp_dir:
        gdb_path = Path(temp_dir) / gdb_folder_name
        for index, dataset in enumerate(datasets):
            layer_name = _unique_name(
                str(dataset.get("name") or f"layer_{index + 1}"),
                used_layer_names,
                _LAYER_NAME_LIMIT,
                f"layer_{index + 1}",
            )
            frame = _to_frame(dataset, layer_name)
            try:
                pyogrio.write_dataframe(
                    frame,
                    gdb_path,
                    layer=layer_name,
                    driver="OpenFileGDB",
                    append=index > 0,
                    layer_options={"TARGET_ARCGIS_VERSION": "ARCGIS_PRO_3_2_OR_LATER"},
                )
            except Exception as error:
                raise RuntimeError(f'GDAL could not write layer "{layer_name}": {error}') from error

        output_zip.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(output_zip, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for file_path in sorted(gdb_path.rglob("*")):
                if file_path.is_file():
                    archive.write(file_path, (Path(gdb_folder_name) / file_path.relative_to(gdb_path)).as_posix())


def main() -> int:
    parser = argparse.ArgumentParser(description="Export GeoJSON layers into an Esri File Geodatabase ZIP.")
    parser.add_argument("--input", required=True, type=Path, help="Path to the JSON export request.")
    parser.add_argument("--output", required=True, type=Path, help="Path for the output .gdb.zip archive.")
    args = parser.parse_args()

    try:
        request = json.loads(args.input.read_text(encoding="utf-8"))
        export_filegdb(request, args.output)
    except (OSError, ValueError, RuntimeError, json.JSONDecodeError) as error:
        print(f"FileGDB export failed: {error}", file=sys.stderr)
        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
