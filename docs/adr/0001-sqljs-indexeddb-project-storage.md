# 0001 — Project storage: sql.js in the browser, IndexedDB autosave

Status: accepted (ticket 04, epic #2)

## Context

The legacy app stores a Project (panoramas, connections, locations, image
blobs) in a SQLite database held in memory by sql.js. Projects are shared as
`.sqlite` files; a page reload loses unsaved work. The rewrite must keep
opening legacy `.sqlite` files unchanged, and should not lose work on reload.

## Decision

- Keep **sql.js** (SQLite compiled to WebAssembly) as the Project store,
  with the **identical schema** as legacy (`panoramas`, `connections`,
  `locations`, plus the `location_id` migration). Self-host
  `sql-wasm.wasm` from `public/` instead of the legacy cdnjs script tag.
- Access it only through `PanoramaRepository` (`src/lib/db/repository.ts`);
  nothing else talks to sql.js directly.
- **Autosave** the exported database bytes to **IndexedDB** (single
  "current project" slot) via `src/lib/db/persistence.ts`, and restore on
  load. Explicit `.sqlite`/ZIP import and export remain the sharing and
  backup mechanism.

## Alternatives considered

- **Server-side database (Postgres/SQLite on the server)** — rejected for
  now: it would change the product from a self-contained, file-based tool
  into a hosted service (accounts, uploads, hosting costs) and break
  compatibility with existing `.sqlite` project files. The repository seam
  keeps this door open: a server-backed implementation could replace the
  sql.js one behind the same interface later.
- **localStorage** — rejected: ~5 MB quota is too small for image blobs.
- **OPFS (Origin Private File System)** — promising for large files, but
  browser support is narrower than IndexedDB's; IndexedDB structured-clone
  storage of an ArrayBuffer is sufficient and simpler.

## Consequences

- Existing legacy `.sqlite` files open unchanged (tested, including a
  pre-`location_id` schema fixture).
- Reloads restore the last project; users can still export/import files to
  move projects between machines.
- One-project autosave only: opening a second project file replaces the
  autosaved slot (the previous file on disk is unaffected).
- Corrupt or non-project files are rejected with an error (legacy alerted
  and silently fell back to an empty project, which could destroy work if
  the user then exported over their original file).
- sql.js wasm (~690 KB) is served from our own origin, cached as a static
  asset.
