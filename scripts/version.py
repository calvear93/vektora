"""The version of the app, which is written in five files and in the README.

    python scripts/version.py                # says it, and fails if they differ
    python scripts/version.py --tag v0.3.0   # and that a tag and its notes are of it
    python scripts/version.py --set 0.4.0    # writes another in all of them
"""

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NUMBER = r"\d+\.\d+\.\d+"
# what comes before it in each file, and after
PLACES = {
    "package.json": (r'^\t"version": "', '"'),
    "src-tauri/Cargo.toml": (r'\A\[package\]\nname = "vektora"\nversion = "', '"'),
    "src-tauri/Cargo.lock": (r'^name = "vektora"\nversion = "', '"'),
    "src-tauri/tauri.conf.json": (r'^\t"version": "', '"'),
    "src-tauri/claude-plugin/plugin.json": (r'^\s*"version": "', '"'),
    "README.md": (r"badge/version-", "-"),
}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--set", dest="new", metavar="VERSION")
    parser.add_argument("--tag")
    args = parser.parse_args()

    if args.new and not re.fullmatch(NUMBER, args.new):
        parser.error(f"{args.new} is not a version, as 1.2.3")

    found = {}

    for name, (before, after) in PLACES.items():
        path = ROOT / name
        text = path.read_bytes().decode("utf-8")
        match = re.search(f"({before})({NUMBER})(?={after})", text, re.MULTILINE)

        if not match:
            print(f"{name}: its version is not where it was", file=sys.stderr)
            return 1
        if args.new:
            text = text[: match.start(2)] + args.new + text[match.end(2) :]
            path.write_bytes(text.encode("utf-8"))
        found[name] = args.new or match[2]

    version = found["package.json"]

    if len(set(found.values())) > 1:
        for name, one in found.items():
            print(f"{one}  {name}", file=sys.stderr)
        return 1
    if args.tag:
        if args.tag != f"v{version}":
            print(f"the tag is {args.tag} and the files say {version}", file=sys.stderr)
            return 1
        if not (ROOT / "docs" / "releases" / f"{version}.md").is_file():
            print(f"docs/releases/{version}.md is missing: its notes", file=sys.stderr)
            return 1

    print(version)
    return 0


if __name__ == "__main__":
    sys.exit(main())
