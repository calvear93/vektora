"""Makes the signed package that puts "Open with Vektora" in the first menu of the file
manager of Windows 11, which only takes entries from one.

    python scripts/menu_package.py

Builds the library (src-tauri/shell-menu), packs its manifest and signs it with a
certificate of whoever builds, made the first time in their own store (its key cannot be
taken out of it). What the app is built with is left in src-tauri/windows/menu/, which is
not kept in the repository: a build without it only has the entry of the classic menu.

Needs the SDK of Windows (makeappx and signtool).
"""

import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "src-tauri" / "shell-menu"
OUT = ROOT / "src-tauri" / "windows" / "menu"
KITS = Path(os.environ.get("ProgramFiles(x86)", "")) / "Windows Kits" / "10" / "bin"

# made once: ten years, only to sign code, and with it no other certificate can be made
CERTIFICATE = """
$ErrorActionPreference = 'Stop'
$subject = '{subject}'
$own = Get-ChildItem Cert:\\CurrentUser\\My -CodeSigningCert |
    Where-Object {{ $_.Subject -eq $subject -and $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date).AddMonths(3) }} |
    Sort-Object NotAfter -Descending | Select-Object -First 1
if (-not $own) {{
    $own = New-SelfSignedCertificate -Type Custom -Subject $subject -FriendlyName 'Vektora menu' `
        -KeyUsage DigitalSignature -KeyExportPolicy NonExportable -CertStoreLocation Cert:\\CurrentUser\\My `
        -NotAfter (Get-Date).AddYears(10) `
        -TextExtension @('2.5.29.37={{text}}1.3.6.1.5.5.7.3.3', '2.5.29.19={{text}}')
}}
Export-Certificate -Cert $own -FilePath '{file}' | Out-Null
$own.Thumbprint
"""


def run(*command: str, **more) -> str:
    done = subprocess.run(command, capture_output=True, text=True, errors="replace", **more)

    if done.returncode:
        sys.exit(f"{command[0]} failed:\n{done.stdout}{done.stderr}")

    return done.stdout


def tool(name: str) -> str:
    found = sorted(KITS.glob(f"10.*/x64/{name}"), key=lambda path: [int(n) for n in re.findall(r"\d+", path.parts[-3])])

    if not found:
        sys.exit(f"{name} is not there: install the SDK of Windows")

    return str(found[-1])


def powershell(script: str) -> str:
    # the modules of another PowerShell are not for this one
    env = {name: value for name, value in os.environ.items() if name.upper() != "PSMODULEPATH"}

    return run("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script, env=env)


def main() -> None:
    if sys.platform != "win32":
        sys.exit("only for Windows")

    manifest = (SOURCE / "AppxManifest.xml").read_text("utf-8")
    subject = re.search(r'Publisher="([^"]+)"', manifest)[1]

    run("cargo", "build", "--release", "--manifest-path", str(SOURCE / "Cargo.toml"))
    OUT.mkdir(parents=True, exist_ok=True)

    package = OUT / "vektora-menu.msix"
    certificate = OUT / "vektora-menu.cer"
    thumbprint = powershell(CERTIFICATE.format(file=certificate, subject=subject)).strip()

    with tempfile.TemporaryDirectory() as folder:
        shutil.copy(SOURCE / "AppxManifest.xml", folder)
        shutil.copy(ROOT / "src-tauri" / "icons" / "StoreLogo.png", folder)
        run(tool("makeappx.exe"), "pack", "/o", "/nv", "/d", folder, "/p", str(package))

    run(tool("signtool.exe"), "sign", "/fd", "SHA256", "/sha1", thumbprint, str(package))
    (OUT / "vektora-menu.thumbprint").write_text(thumbprint, "ascii")

    # and what registers it as it is, for who has the developer mode on
    for part in (
        SOURCE / "AppxManifest.xml",
        SOURCE / "target" / "release" / "vektora_menu.dll",
        ROOT / "src-tauri" / "icons" / "StoreLogo.png",
    ):
        shutil.copy(part, OUT)

    print(f"{OUT}\ncertificate {thumbprint}")


if __name__ == "__main__":
    main()
