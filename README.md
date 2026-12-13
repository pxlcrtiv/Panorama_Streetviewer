# 360° Panorama Viewer with Smart Navigation

Explore panoramic imagery with advanced navigation — similar to Google
Street View, but driven by your own panorama photos: view them in 3D, find
them on a map, auto-connect nearby shots, and take guided tours along the
shortest path between any two panoramas.

Built with **Next.js (App Router) + TypeScript**. The previous static
HTML/JS implementation lives in git history (pre-rewrite commits); project
files (`.sqlite`) created by either version are fully compatible.

## Quick start

Prerequisites: Node.js ≥ 20.9.

```bash
npm install
npm run dev        # http://localhost:3000
```

Open the app and click **Load Demo Tour** to explore four synthetic
panoramas with no setup. Or load an existing project file
(`panoramas.sqlite`), or switch to **Admin mode** (`/admin`) to import your
own 360° images.

## Scripts

| Script                 | Description                              |
| ---------------------- | ---------------------------------------- |
| `npm run dev`          | Development server                       |
| `npm run build`        | Production build                         |
| `npm run start`        | Serve the production build               |
| `npm run lint`         | ESLint                                   |
| `npm run typecheck`    | TypeScript (strict, `--noEmit`)          |
| `npm run test`         | Vitest unit/component tests              |
| `npm run test:e2e`     | Playwright browser tests (needs a build) |
| `npm run format:check` | Prettier check                           |

`GET /api/health` returns `{status, version, timestamp}` for uptime checks.

## Usage

### Viewer mode (`/`)

- **Look around**: drag (mouse or touch), scroll to zoom, arrow keys to
  pan, `+`/`-` to zoom. The compass (top right) rotates with your view.
- **Map**: browse panorama locations; blue dots are connected, red dots
  have no connections, the green dot is where you are. Click a marker (or
  a directional arrow in the viewer) to jump there.
- **Double-click** the viewer to advance to the next panorama in the
  direction you're facing (click near the top/middle/bottom to skip
  further).

### Admin mode (`/admin`)

Everything in viewer mode, plus:

- **Import Images**: batch-import 360° photos. EXIF GPS coordinates and
  heading are read automatically; photos without GPS land at the default
  centre (Dayton, OH) with small jitter. Connections are recalculated
  automatically (closest neighbour within 50 m, plus angularly unique
  neighbours).
- **Right-click the map**: add a panorama at a point, create a manual
  connection (shift-click two markers), or start/stop a guided tour.
- **Set current heading**: store the current view direction as the
  panorama's heading.
- **Export**: download the project as a `.sqlite` file or as a ZIP
  package (database + images + `manifest.json`).

### Tours

Right-click → _Start Tour From Current Panorama_, then shift-click the
destination on the map. The app computes the shortest path (Dijkstra over
the connection graph), highlights each next step with a green arrow, and
orients the camera toward it. Navigating off the path stops the tour.

### Data

- Projects are SQLite files (`panoramas`, `connections`, `locations`
  tables) — the same schema as the legacy app, so old files open directly.
- Your working project **autosaves in the browser** (IndexedDB) and is
  restored on reload. Use Export to save/share a file.
- Street names come from OpenStreetMap Nominatim via the same-origin
  `/api/geocode` proxy (1 request/second, cached).

## Architecture

```
src/
  app/            pages (/, /admin), api/health, api/geocode proxy
  components/     StreetviewerShell, PanoramaViewer, PanoramaMap,
                  InfoPanel, DebugPanel
  lib/
    geo.ts        haversine, bearing, cardinal directions
    connections.ts  auto-connection rules (50 m / 90°)
    pathfinder.ts   navigation graph + Dijkstra
    tour.ts         pure tour state machine
    exif.ts         EXIF GPS/heading extraction (exifr)
    geocode.ts      queued Nominatim client + Street-name formatting
    viewerMath.ts   drag/zoom/double-click math
    mapMath.ts      marker states, connection lines, heat points
    demo.ts         built-in demo tour (synthetic panoramas)
    store.ts        zustand app store (single state owner)
    db/             sql.js PanoramaRepository, schema, IndexedDB autosave
```

Key decisions are recorded as ADRs in `docs/adr/` (start with
`0001-sqljs-indexeddb-project-storage.md`). Domain vocabulary lives in
`CONTEXT.md`; agent/skill configuration in `docs/agents/`.

## Deployment

```bash
npm run build
npm run start        # serves on http://localhost:3000
```

- Self-host `public/sql-wasm.wasm` is served automatically (no CDN).
- Optional env var: `NOMINATIM_USER_AGENT` — identifying User-Agent sent
  to Nominatim by the geocode proxy (defaults to the GitHub repo URL).
- Security headers including a Content-Security-Policy (tuned for map
  tiles, blob: panorama images, and sql.js WebAssembly) are set in
  `next.config.ts`.

## Development

Work happens ticket-by-ticket on branches (`feat/<ticket>-<slug>`) →
pull request → CI (lint, format, typecheck, unit tests, build, Playwright
E2E) → merge. Never commit directly to `main`. The rewrite epic is
[#2](https://github.com/pxlcrtiv/Panorama_Streetviewer/issues/2).

```bash
npm run lint && npm run typecheck && npm run test   # fast gates
npx playwright install chromium && npm run test:e2e # browser gates
```

## Troubleshooting

- **Demo tour button missing?** It only appears while the project is
  empty; use _Load Project File_ afterwards.
- **Panorama shows a dark viewer?** The image may lack stored image data
  (manually added map points have none until you import photos) — check
  the info panel and the debug log (`?debug=1`).
- **Street says "Unknown Location"?** Reverse geocoding is best-effort;
  failures are not cached and retry on the next visit.
- **Map tiles blank?** Tiles load from public Esri/Google/OSM/USGS
  servers and need network access; the app itself (viewer, tours, saved
  projects) works fully offline.

## License

MIT — see [LICENSE.md](LICENSE.md).
