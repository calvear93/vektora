"""Packs the built program as a portable zip: the executable, the mark that makes it
keep its settings beside itself, and a note.

    python scripts/portable.py [--out <folder>]

Run after a release build (`bun run app:build`, or `bun tauri build --no-bundle`). The
zip is written to src-tauri/target/release/bundle/portable/ unless told otherwise.
"""

import argparse
import json
import platform
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RELEASE = ROOT / "src-tauri" / "target" / "release"
# the same names as in src-tauri/src/config.rs
MARK = "vektora.portable"
DATA = "vektora-data"

NOTE = f"""Vektora, portable

Run the program from this folder. Its settings, its sessions and the record of its
tasks are kept in `{DATA}`, next to it: nothing is written to the folders of the
system, and deleting this folder removes it all.

Three things still live in the system, because that is where they belong:

- Secrets (Settings > Variables and secrets) are kept in the credential store of the system.
- "Start with the system" (Settings > Tasks) adds an entry to the session of the
  system that points at this folder. Turn it off before deleting the folder.

- "Open with Vektora" (Settings > Windows), when you turn it on, adds an entry to
  the file manager that points at this folder. Turn it off before deleting the folder.

Delete the file `{MARK}` and the program uses the folders of the system instead.

Windows needs WebView2 (part of Windows 11; for Windows 10, install the "Evergreen
Runtime" from Microsoft). The program is not code-signed: SmartScreen warns the first
time it runs.
"""


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, default=RELEASE / "bundle" / "portable")
    args = parser.parse_args()

    is_windows = platform.system() == "Windows"
    program = RELEASE / ("vektora.exe" if is_windows else "vektora")

    console = program.with_name("vektora-cli" + program.suffix)

    for built in (program, console):
        if not built.is_file():
            print(f"{built} is not there: build the app first", file=sys.stderr)
            return 1

    conf = json.loads((ROOT / "src-tauri" / "tauri.conf.json").read_text("utf-8"))
    arch = {"AMD64": "x64", "x86_64": "x64", "arm64": "arm64", "aarch64": "arm64"}.get(
        platform.machine(), platform.machine().lower()
    )
    name = f"{conf['productName']}_{conf['version']}_{arch}-portable"
    target = args.out / f"{name}.zip"

    args.out.mkdir(parents=True, exist_ok=True)

    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as pack:
        pack.write(program, f"{name}/{program.name}")
        # the commands for a shell, next to the app that tells its terminals of them
        pack.write(console, f"{name}/{console.name}")
        # the console its terminals run in (src-tauri/windows/console)
        if is_windows:
            for part in ("conpty.dll", "OpenConsole.exe"):
                pack.write(ROOT / "src-tauri" / "windows" / "console" / part, f"{name}/{part}")
        # what puts it in the first menu of Windows 11, when it was made (menu_package.py)
        for part in sorted((ROOT / "src-tauri" / "windows" / "menu").glob("*")):
            pack.write(part, f"{name}/menu/{part.name}")
        pack.writestr(f"{name}/{MARK}", "")
        pack.writestr(f"{name}/README.txt", NOTE)

    print(f"{target} ({target.stat().st_size / 1024 / 1024:.2f} MiB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
