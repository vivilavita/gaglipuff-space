# denizcagli.space

Interactive portfolio of Deniz Cagli. A plain static site (HTML + JS + Three.js from a CDN), no build step,
ready for GitHub Pages.

## Run it locally

```bash
python3 ~/Documents/GitHub/denizcagli-space/tools/serve.py
```

Then open http://127.0.0.1:8765. Add `?v=c`, `?v=d` or `?v=e` for the other styles (the STYLE buttons switch too).

## Tag works (series, tags, titles, descriptions)

With the server above running, open http://127.0.0.1:8765/tools/tag.html, edit, press SAVE.
It writes `assets/works.json` and `assets/series.json`. Click several images to set a series or add a tag to all of them at once.
Series with the same *group* (e.g. Paintings) show together on the Works page.

Also on that page:
- **key image** (per series): the picture shown for that series on the main scan.
- **★ key** (per work): always shown on the scan when a visitor is inside that series.
- **effect** (per work): `ascii` = hidden as letters until the visitor scans over it; `modulate` = an
  out-of-phase signal the visitor tunes and clicks to lock; `none`; or automatic (about half the works get one).
- **◂ ▸**: order of the work inside its series. Visitors travel a series in this order.

## Edit things

- **Artwork titles / years / medium:** `assets/works.json` (each work has `title`, `year`, `medium`).
- **About and Contact text:** `index.html`, search for `[ EDIT`.
- **Scan locations shown in the labels:** `GEO` at the top of `js/main.js`.

## Add new artworks or scans

```bash
python3 tools/prepare_works.py ~/Documents/Artworks
```

Re-run after adding images to the folder. Exact duplicates are skipped; titles you set in
`assets/works.json` are kept.

```bash
python3 tools/prepare_scans.py ~/Documents/Artworks/burdurpunk.glb ~/Documents/Artworks/kadıkoy.glb ~/Documents/Artworks/mycave.glb
```

Turns each textured `.glb` scan into a small point cloud (`.pts`) plus a lighter mesh with a 2048 px texture.
List every scan you want on the site in one command.

## Files

- `js/scan.js` – 3D scene: point cloud assembly, scanner sweep, glitch, solid mesh reveal
- `js/main.js` – loading screen, tracking boxes, telemetry, routing, works grid
- `js/viewer.js` – artwork viewer: doors lead forward through one series, a window opens at the end
- `js/reveal.js` – hidden paintings: ASCII scan and modulate games
- `assets/series.json` – series names, groups and descriptions
- `js/state.js` – discovered-works progress (saved in the visitor's browser)
