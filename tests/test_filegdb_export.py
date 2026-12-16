import json
import zipfile

import pyogrio
import pytest

from src.geoflow.filegdb_export import export_filegdb


def _point_feature(x, y, label):
    return {
        "type": "Feature",
        "properties": {"label": label},
        "geometry": {"type": "Point", "coordinates": [x, y]},
    }


def test_exports_arcgis_readable_multilayer_gdb_with_per_layer_crs(tmp_path):
    output = tmp_path / "delivery.zip"
    request = {
        "gdbBaseName": "delivery",
        "datasets": [
            {
                "name": "source_crs",
                "crsCode": "EPSG:4261",
                "geojson": {
                    "type": "FeatureCollection",
                    "features": [_point_feature(-7, 32, "preserved")],
                },
            },
            {
                "name": "target_crs",
                "crsCode": "EPSG:4326",
                "geojson": {
                    "type": "FeatureCollection",
                    "features": [_point_feature(2, 3, "target")],
                },
            },
            {
                "name": "attributes",
                "crsCode": None,
                "isNonSpatial": True,
                "geojson": {
                    "type": "FeatureCollection",
                    "features": [{"type": "Feature", "properties": {"record": 7}, "geometry": None}],
                },
            },
        ],
    }

    export_filegdb(request, output)

    with zipfile.ZipFile(output) as archive:
        archive.extractall(tmp_path / "extracted")
    gdb_path = tmp_path / "extracted" / "delivery.gdb"
    layers = pyogrio.list_layers(gdb_path)
    assert set(layers[:, 0]) == {"source_crs", "target_crs", "attributes"}

    source = pyogrio.read_dataframe(gdb_path, layer="source_crs")
    target = pyogrio.read_dataframe(gdb_path, layer="target_crs")
    attributes = pyogrio.read_dataframe(gdb_path, layer="attributes")
    assert source.crs.to_epsg() == 4261
    assert target.crs.to_epsg() == 4326
    assert source.geometry.iloc[0].x == -7
    assert target.geometry.iloc[0].y == 3
    assert source.loc[0, "label"] == "preserved"
    assert attributes.loc[0, "record"] == 7


def test_invalid_request_does_not_create_output(tmp_path):
    output = tmp_path / "invalid.zip"
    with pytest.raises(ValueError, match="at least one dataset"):
        export_filegdb({"datasets": []}, output)
    assert not output.exists()


def test_spatial_geometry_takes_precedence_over_stale_nonspatial_flag(tmp_path):
    output = tmp_path / "geometry.zip"
    request = {
        "gdbBaseName": "geometry",
        "datasets": [{
            "name": "points",
            "crsCode": "EPSG:4326",
            "isNonSpatial": True,
            "geojson": {
                "type": "FeatureCollection",
                "features": [_point_feature(-7, 32, "preserved")],
            },
        }],
    }

    export_filegdb(request, output)

    with zipfile.ZipFile(output) as archive:
        archive.extractall(tmp_path / "extracted")
    points = pyogrio.read_dataframe(tmp_path / "extracted" / "geometry.gdb", layer="points")
    assert points.geometry.iloc[0].x == -7


def test_spatial_layer_without_geometry_fails_instead_of_becoming_a_table(tmp_path):
    output = tmp_path / "missing-geometry.zip"
    request = {
        "gdbBaseName": "missing_geometry",
        "datasets": [{
            "name": "points",
            "crsCode": "EPSG:4326",
            "geojson": {
                "type": "FeatureCollection",
                "features": [{"type": "Feature", "properties": {"label": "missing"}, "geometry": None}],
            },
        }],
    }

    with pytest.raises(ValueError, match="marked spatial but has no valid geometry"):
        export_filegdb(request, output)
    assert not output.exists()
