# Stash HD single-file build

Run from the repository root with Node, esbuild 0.28.2 and Mashi 0.1.4.
RESTORATION points to the local demoscene-restoration checkout with its
dependencies installed. Set MASHI to override the Apple Silicon binary path.

```sh
# In the Pages checkout the reference XMs are already in out/stash.
# In ixalance-js first run npm run stash:prepare.
RESTORATION="/path/to/demoscene-restoration" node stash/size/build.mjs
node stash/size/check.mjs
node stash/size/check-audio.mjs
python3 stash/size/package.py
python3 -m http.server 8731 --bind 127.0.0.1
```

Open [the packed intro](http://127.0.0.1:8731/out/tbl_stash-hd-64k/index.html)
in a WebGPU browser. Mashi fetches the same HTML to decompress it, so use
localhost or HTTPS. Click to start with sound. Escape stops playback and
double-click requests fullscreen. The packed player omits seeking and pause.

The only executable is `out/tbl_stash-hd-64k/index.html`. The build checks
both original XM files, enforces 65,536 bytes and runs the Mashi decoder to
verify the complete JS and data before copying the release. The empty-name
WASM custom section holds sparse data. No WASM code section is expected.
Intermediate files in `out/stash-size` are for verification only.

Probe's synth fills the original XM sample slots at startup, building BLUISH
first. The original shared sample bank is included as stored in STASH.IXA.
The compact tracker runs in an AudioWorklet. The PCM check compares both
songs with the repository player at 44.1 and 48 kHz.

This build is independent of GitHub Pages. See [licensing](../../LICENSE)
for attribution and redistribution terms before distributing the release.
