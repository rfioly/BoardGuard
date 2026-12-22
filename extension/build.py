"""Build the SDK-compatible IIFE and a self-contained panel. No npm project changes."""
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parent
manifest = json.loads((ROOT / "extension.json").read_text(encoding="utf-8-sig"))
npm = shutil.which("npm.cmd") or shutil.which("npm")
bundle = ROOT / f"{manifest['name']}_v{manifest['version']}.eext"

with TemporaryDirectory() as temp:
    assert manifest.get("license"), "Confirm a valid license before building the marketplace package."
    assets = {"extension.json": json.dumps(manifest, ensure_ascii=False, indent=2)}
    for name in ("index", "panel"):
        out = Path(temp) / (name + ".js")
        args = [npm, "exec", "--yes", "--package=esbuild@0.28.2", "--", "esbuild",
                name + ".ts", "--bundle", "--platform=browser", "--format=iife",
                "--charset=utf8", "--target=es2022", "--outfile=" + str(out)]
        if name == "index":
            args.append("--global-name=edaEsbuildExportName")
        subprocess.run(args, cwd=ROOT, check=True)
        js = out.read_text(encoding="utf-8")
        if name == "index":
            assets["dist/index.js"] = js
        else:
            html = (ROOT / "index.html").read_text(encoding="utf-8-sig")
            assert html.count("/* BOARDGUARD_PANEL */") == 1 and "</script" not in js.lower()
            assets["iframe/index.html"] = html.replace("/* BOARDGUARD_PANEL */", js)
    binary = {
        "images/logo.png": (ROOT / "images/logo.png").read_bytes(),
        "README.md": (ROOT / "marketplace-readme.md").read_text(encoding="utf-8").encode("utf-8"),
        "CHANGELOG.md": (ROOT / "CHANGELOG.md").read_text(encoding="utf-8").encode("utf-8"),
        "THIRD-PARTY-NOTICES.txt": (ROOT / "THIRD-PARTY-NOTICES.txt").read_text(encoding="utf-8").encode("utf-8"),
        "LICENSE": (ROOT.parent / "LICENSE").read_text(encoding="utf-8").encode("utf-8"),
    }
    with ZipFile(bundle, "w") as archive:
        for filename, text in assets.items():
            entry = ZipInfo(filename)
            entry.create_system = 3  # Keep ZIP metadata identical on Windows and Unix.
            archive.writestr(entry, text.encode("utf-8"), compress_type=ZIP_DEFLATED)
        for filename, payload in binary.items():
            entry = ZipInfo(filename)
            entry.create_system = 3
            archive.writestr(entry, payload, compress_type=ZIP_DEFLATED)
    with ZipFile(bundle) as archive:
        assert archive.testzip() is None
        assert all(archive.read(k).decode("utf-8") == v for k, v in assets.items())
        assert all(archive.read(k) == v for k, v in binary.items())
        if manifest["version"] == "4.0.4":
            with ZipFile(ROOT / "boardguard_v4.0.3.eext") as historical:
                for name in ("dist/index.js", "iframe/index.html"):
                    assert archive.read(name) == historical.read(name), f"4.0.4 is packaging-only: {name}"
    print(bundle)
