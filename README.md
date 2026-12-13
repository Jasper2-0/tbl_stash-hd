# Stash HD · The Black Lotus

[Play in HD](https://jasper2-0.github.io/tbl_stash-hd/) · [Original graphics](https://jasper2-0.github.io/tbl_stash-hd/?original)

A WebGPU restoration of the 1997 64K intro. Code by Jace, Nix and Balance,
graphics by Danny and Sjaak/Trepaan, music by Probe.

Use a WebGPU browser on HTTPS or localhost. Press Space to start with sound
or pause, F for fullscreen and Escape to stop. To run locally, serve this
directory with `python3 -m http.server 8000` and open http://localhost:8000/.

## 64K HD edition

[Download the ZIP](https://jasper2-0.github.io/tbl_stash-hd/out/tbl_stash-hd-64k.zip?v=3)
and extract it. Serve the folder on localhost using the command above.
The self-contained HTML includes the HD graphics and synthesizes both XM
tracks at startup. The ZIP also includes instructions and license notices.
The [build sources](stash/size/) use Mashi 0.1.4.

## Restoration notes

The original mode reconstructs the 320×200 RGB565 display. The HD mode
renders at 1600×1200 with square-pixel 3D projection and generates 2048² materials on the GPU. It uses
GPU marching cubes for the morphs and denser parametric meshes for the
knots and petals. Inspired by Nix’s original on-demand sampling, the Julia
renderer skips empty regions while retaining 256 cells per axis at the surface. The poster shows
frame 1284 of the HD Julia sequence.

The player reads the original Stash container to recover scene and texture
instructions. Both XM tracks were captured unmodified from the original
program's music calls. The browser replays them using an AudioWorklet.
The static site includes the JavaScript and WGSL sources used for playback.

Part of the [demoscene restoration project](https://github.com/Jasper2-0/demoscene-restoration).

## Credits and licensing

Restoration code © 2026 Coat / Solar, [GPL-2.0-only](LICENSE).
The XM replay component retains the [FT2 clone BSD notice](LICENSES/BSD-3-Clause-ft2-clone.txt).

The original production, music, graphics and rendered artwork remain
copyright The Black Lotus and their respective creators. They are excluded
from the software license. The original release permits noncommercial
copying of the complete, unmodified production. This site is a noncommercial
restoration. No additional rights to the artwork or soundtrack are granted.
