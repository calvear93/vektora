"""Measures the memory a build of the app takes, as Task Manager counts it.

Starts the app once per variant (a set of settings), with one terminal, lets it
settle, and adds the private working set of its process tree: the app itself (the
core and the web view) apart from what runs in its terminals. Windows only.

    python e2e/memory-check.py <path to vektora.exe> [--settle 12] [--json]
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

def variant(renderer: str, shared: bool) -> dict:
    """The settings of one run: how terminals are drawn, and where the web view draws."""
    return {
        "name": f"{renderer}, {'shared' if shared else 'own'} GPU process",
        "config": {"terminal": {"renderer": renderer}, "window": {"sharedGpuProcess": shared}},
    }


VARIANTS: list[dict] = [
    variant(renderer, shared) for shared in (True, False) for renderer in ("webgl", "dom")
]

TREE_SCRIPT = r"""
$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, CommandLine
$perf = @{}
Get-CimInstance Win32_PerfRawData_PerfProc_Process | ForEach-Object { $perf[[int]$_.IDProcess] = $_.WorkingSetPrivate }
function Get-Tree($id, $session) {
    $all | Where-Object ParentProcessId -eq $id | ForEach-Object {
        # everything under a console host or a shell is a session of a terminal
        $isSession = $session -or ($_.Name -notmatch '^msedgewebview2')
        $type = if ($_.CommandLine -match '--type=([a-z-]+)') { $Matches[1] } else { 'browser' }
        [pscustomobject]@{ name = $_.Name; type = $type; session = $isSession; bytes = [long]$perf[[int]$_.ProcessId] }
        Get-Tree $_.ProcessId $isSession
    }
}
$root = $all | Where-Object ProcessId -eq ROOT_PID
@([pscustomobject]@{ name = $root.Name; type = 'core'; session = $false; bytes = [long]$perf[ROOT_PID] }) + @(Get-Tree ROOT_PID $false) | ConvertTo-Json -Compress
"""


def tree(pid: int) -> list[dict]:
    """The process tree of the app, each process with its private working set."""
    output = subprocess.run(
        ["powershell", "-NoProfile", "-Command", TREE_SCRIPT.replace("ROOT_PID", str(pid))],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    processes = json.loads(output)

    return processes if isinstance(processes, list) else [processes]


def measure(exe: Path, variant: dict, settle: float) -> dict:
    with tempfile.TemporaryDirectory(prefix="vektora-memory-") as config_dir:
        Path(config_dir, "config.json").write_text(json.dumps(variant["config"]), encoding="utf-8")
        env = {**os.environ, "VEKTORA_CONFIG_DIR": config_dir}
        app = subprocess.Popen([str(exe)], env=env)

        try:
            time.sleep(settle)
            processes = tree(app.pid)
        finally:
            subprocess.run(
                ["taskkill", "/pid", str(app.pid), "/t", "/f"], capture_output=True, check=False
            )
            # the web view lets go of its folder a moment after it ends
            time.sleep(1.5)

    megabytes = lambda items: round(sum(item["bytes"] for item in items) / 1024 / 1024)
    app_processes = [item for item in processes if not item["session"]]

    return {
        "variant": variant["name"],
        "app_mb": megabytes(app_processes),
        "sessions_mb": megabytes([item for item in processes if item["session"]]),
        "by_type": {
            kind: megabytes([item for item in app_processes if item["type"] == kind])
            for kind in sorted({item["type"] for item in app_processes})
        },
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("exe", type=Path)
    parser.add_argument("--settle", type=float, default=12, help="seconds before measuring")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--only", help="measure the variants whose name contains this")
    options = parser.parse_args()

    if not options.exe.is_file():
        print(f"not found: {options.exe}", file=sys.stderr)
        return 2

    variants = [v for v in VARIANTS if not options.only or options.only in v["name"]]
    results = [measure(options.exe, variant, options.settle) for variant in variants]

    if options.json:
        print(json.dumps(results, indent=2))
        return 0

    for result in results:
        parts = ", ".join(f"{kind} {size}" for kind, size in result["by_type"].items())
        print(
            f"{result['variant']:<26} app {result['app_mb']:>4} MB"
            f"   sessions {result['sessions_mb']:>4} MB   ({parts})"
        )

    return 0


if __name__ == "__main__":
    sys.exit(main())
