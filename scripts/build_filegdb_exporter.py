import importlib.util
import platform
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
ENTRY_POINT = ROOT / "src" / "geoflow" / "filegdb_export.py"
PLATFORM_DIRS = {
    "Windows": "win32",
    "Darwin": "darwin",
    "Linux": "linux",
}


def main() -> int:
    platform_dir = PLATFORM_DIRS.get(platform.system())
    if not platform_dir:
        raise RuntimeError(f"Unsupported File Geodatabase exporter platform: {platform.system()}")
    if importlib.util.find_spec("pyogrio") is None:
        raise RuntimeError("Install the geoflow exporter dependencies first: python -m pip install .[filegdb-exporter]")
    if importlib.util.find_spec("PyInstaller") is None:
        raise RuntimeError("PyInstaller is missing. Install the geoflow exporter dependencies: python -m pip install .[filegdb-exporter]")
    if not ENTRY_POINT.is_file():
        raise RuntimeError(f"Missing GDAL exporter entry point: {ENTRY_POINT}")

    output_dir = ROOT / "resources" / "filegdb-exporter" / platform_dir
    work_dir = ROOT / ".build" / "filegdb-exporter" / platform_dir
    spec_dir = work_dir / "spec"
    command = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--clean",
        "--noconfirm",
        "--onefile",
        "--name",
        "FileGdbExporter",
        "--distpath",
        str(output_dir),
        "--workpath",
        str(work_dir / "work"),
        "--specpath",
        str(spec_dir),
        "--collect-all",
        "pyogrio",
        "--collect-all",
        "geopandas",
        "--collect-all",
        "pandas",
        "--collect-all",
        "shapely",
        "--collect-all",
        "pyproj",
        str(ENTRY_POINT),
    ]
    subprocess.run(command, cwd=ROOT, check=True)
    print(f"Bundled FileGDB exporter written to {output_dir}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, RuntimeError, subprocess.CalledProcessError) as error:
        print(f"Could not build the FileGDB exporter: {error}", file=sys.stderr)
        raise SystemExit(1)
