"""Package the verified Mashi output for the title-page download."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

intro = Path("out/tbl_stash-hd-64k/index.html").read_bytes()
if not 0 < len(intro) <= 65536 or intro != Path("out/stash-size/index.html").read_bytes():
    raise SystemExit("Rebuild the 64K intro before packaging")
readme = f"""STASH HD  /  THE BLACK LOTUS  /  1997
WebGPU 64K edition  ·  {len(intro):,} bytes in index.html

Extract the ZIP. In the extracted directory run

    python3 -m http.server 8000 --bind 127.0.0.1

Open http://127.0.0.1:8000/ in a WebGPU browser. Click Start with sound.
Double-click for fullscreen. Escape stops the intro. Close the server
with Ctrl+C. Opening the HTML directly from disk will not work because
the Mashi loader reads its own file over HTTP.

Only index.html is needed for playback. It contains the HD renderer,
Probe's instrument synthesis and both scores. The other files are notes
and licenses. Packed with datatrash/Mashi 0.1.4.

Code by Jace, Nix and Balance. Graphics by Danny and Sjaak/Trepaan.
Music by Probe. Original production and assets © The Black Lotus and
their respective creators. Restoration © 2026 Jasper Schelling, GPL-2.0-only.
FT2 replay © 2016–2026 Olav Sørensen, BSD-3-Clause.

Source and restoration notes
https://github.com/Jasper2-0/tbl_stash-hd
"""
archive = Path("out/tbl_stash-hd-64k.zip")
with ZipFile(archive, "w") as z:
    for name, data in [
        ("index.html", intro),
        ("README.txt", readme.encode()),
        ("LICENSE", Path("LICENSE").read_bytes()),
        ("LICENSES/BSD-3-Clause-ft2-clone.txt", Path("LICENSES/BSD-3-Clause-ft2-clone.txt").read_bytes()),
    ]:
        entry = ZipInfo(name, (2026, 12, 13, 0, 0, 0))
        entry.external_attr = 0o100644 << 16
        z.writestr(entry, data, compress_type=ZIP_DEFLATED)
print(archive, archive.stat().st_size, "bytes")
