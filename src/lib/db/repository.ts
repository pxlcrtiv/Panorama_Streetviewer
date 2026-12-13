/**
 * `PanoramaRepository` — typed access to the sql.js Project database.
 *
 * Replaces the legacy `db.js` module-level singleton and its circular
 * imports with viewer/map. The schema is unchanged (see schema.ts), so
 * existing `.sqlite` project files open in the rewrite directly.
 *
 * sql.js runs in the browser; the wasm binary is self-hosted from
 * `public/sql-wasm.wasm` (served at `/sql-wasm.wasm`). In Node (tests),
 * `wasmLocateFile` points at `node_modules/sql.js/dist`.
 */
import JSZip from "jszip";
import initSqlJs, { type Database, type SqlValue } from "sql.js";
import { createSchema } from "@/lib/db/schema";
import { isValidLatLng, normalizeDegrees } from "@/lib/geo";
import type { LatLng, Panorama } from "@/lib/types";

const CONNECTION_INSERT_SQL =
  "INSERT OR IGNORE INTO connections (panorama_id_from, panorama_id_to) VALUES (:from, :to)";

export class RepositoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RepositoryError";
  }
}

export interface InsertPanoramaInput extends LatLng {
  filename: string;
  imageData: Uint8Array | null;
  heading: number;
  locationId?: number | null;
}

/** A row of the legacy `locations` table (named places; see CONTEXT.md). */
export interface ProjectLocation {
  id: number;
  name: string;
  description: string | null;
}

export interface CreateRepositoryOptions {
  /** Existing project bytes (e.g. an imported `.sqlite` file). */
  bytes?: Uint8Array | ArrayBuffer;
  wasmLocateFile?: (file: string) => string;
}

async function fetchWasmBinary(): Promise<ArrayBuffer> {
  const response = await fetch("/sql-wasm.wasm");
  if (!response.ok) {
    throw new RepositoryError(
      `Failed to load the SQLite engine: HTTP ${response.status} for /sql-wasm.wasm.`,
    );
  }
  return response.arrayBuffer();
}

function defaultLocateFile(file: string): string {
  // String concat (not node:path) so this module stays browser-bundleable;
  // the Node branch only runs under tests/server rendering.
  if (typeof window !== "undefined") return `/${file}`;
  return `${process.cwd()}/node_modules/sql.js/dist/${file}`;
}

export function sanitizeImageFilename(filename: string): string {
  const base = filename
    .split(/[\\/]/)
    .pop()
    ?.replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^\.+/, "");
  return base && base !== "." ? base : "panorama.jpg";
}

interface PanoramaRow {
  id: number;
  filename: string;
  lat: number;
  lng: number;
  heading: number;
  locationId: number | null;
}

function rowToPanorama(row: PanoramaRow, connections: number[]): Panorama {
  return {
    id: row.id,
    filename: row.filename,
    lat: row.lat,
    lng: row.lng,
    heading: row.heading,
    locationId: row.locationId,
    connections,
  };
}

function hasTable(db: Database, table: string): boolean {
  const stmt = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = :table",
  );
  try {
    stmt.bind({ ":table": table });
    return stmt.step();
  } finally {
    stmt.free();
  }
}

const REQUIRED_PANORAMA_COLUMNS = [
  "id",
  "filename",
  "image_data",
  "lat",
  "lng",
  "heading",
  "location_id",
] as const;

function assertPanoramaColumns(db: Database): void {
  const result = db.exec("PRAGMA table_info(panoramas)");
  const present = new Set(
    (result[0]?.values ?? []).map((column) => String(column[1])),
  );
  const missing = REQUIRED_PANORAMA_COLUMNS.filter((c) => !present.has(c));
  if (missing.length > 0) {
    throw new RepositoryError(
      `Invalid project file: panoramas table is missing columns: ${missing.join(", ")}.`,
    );
  }
}

export class PanoramaRepository {
  readonly #db: Database;
  #closed = false;

  private constructor(db: Database) {
    this.#db = db;
  }

  static async create(
    options: CreateRepositoryOptions = {},
  ): Promise<PanoramaRepository> {
    let db: Database;
    try {
      // In the browser, fetch the wasm binary ourselves and hand it to
      // sql.js as `wasmBinary`. Letting emscripten locate/fetch it fails
      // in bundled apps ("both async and sync fetching of the wasm
      // failed"): its environment sniffing sees bundler process shims,
      // misdetects Node, and tries fs reads. Verified in a real browser
      // by the Playwright suite (ticket 08).
      const initConfig = options.wasmLocateFile
        ? { locateFile: options.wasmLocateFile }
        : typeof window !== "undefined"
          ? { wasmBinary: await fetchWasmBinary() }
          : { locateFile: defaultLocateFile };
      const SQL = await initSqlJs(initConfig);
      if (options.bytes !== undefined) {
        if (options.bytes.byteLength === 0) {
          throw new RepositoryError("Invalid project file: file is empty.");
        }
        const bytes =
          options.bytes instanceof Uint8Array
            ? options.bytes
            : new Uint8Array(options.bytes);
        try {
          db = new SQL.Database(bytes);
        } catch {
          throw new RepositoryError(
            "Invalid project file: not a readable SQLite file.",
          );
        }
        if (!hasTable(db, "panoramas")) {
          db.close();
          throw new RepositoryError(
            "Invalid project file: no panoramas table (not a Panorama project file).",
          );
        }
      } else {
        db = new SQL.Database();
      }
    } catch (err) {
      if (err instanceof RepositoryError) throw err;
      throw new RepositoryError(
        `Failed to load the SQLite engine: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    try {
      createSchema(db);
      assertPanoramaColumns(db);
    } catch (err) {
      db.close();
      if (err instanceof RepositoryError) throw err;
      throw new RepositoryError(
        `Failed to initialise project schema: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return new PanoramaRepository(db);
  }

  #assertOpen(): void {
    if (this.#closed) throw new RepositoryError("Repository is closed.");
  }

  close(): void {
    if (!this.#closed) {
      this.#db.close();
      this.#closed = true;
    }
  }

  /**
   * SQL NULL coordinates become NaN (not 0) so downstream `isFinite`
   * checks skip the panorama exactly as legacy did; `Number(null)` would
   * silently teleport it to (0, 0).
   */
  #queryPanoramaRows(
    whereClause = "",
    params?: Record<string, SqlValue>,
  ): PanoramaRow[] {
    const stmt = this.#db.prepare(
      `SELECT id, filename, lat, lng, heading, location_id FROM panoramas ${whereClause} ORDER BY id ASC`,
    );
    const rows: PanoramaRow[] = [];
    const toNumberOrNaN = (value: SqlValue | undefined): number =>
      value === null || value === undefined ? NaN : Number(value);
    try {
      if (params) stmt.bind(params);
      while (stmt.step()) {
        const row = stmt.getAsObject() as Record<string, SqlValue>;
        rows.push({
          id: Number(row.id),
          filename: String(row.filename ?? ""),
          lat: toNumberOrNaN(row.lat),
          lng: toNumberOrNaN(row.lng),
          heading: toNumberOrNaN(row.heading),
          locationId: row.location_id === null ? null : Number(row.location_id),
        });
      }
    } finally {
      stmt.free();
    }
    return rows;
  }

  #runStatement(sql: string, params: Record<string, SqlValue>): void {
    const stmt = this.#db.prepare(sql);
    try {
      stmt.bind(params);
      stmt.step();
    } finally {
      stmt.free();
    }
  }

  #transact(run: () => void): void {
    this.#db.run("BEGIN TRANSACTION");
    try {
      run();
      this.#db.run("COMMIT");
    } catch (err) {
      try {
        this.#db.run("ROLLBACK");
      } catch {
        // Rollback failure must not mask the original error.
      }
      throw err;
    }
  }

  #existingPanoramaIds(ids: Iterable<number>): Set<number> {
    const wanted = new Set(ids);
    if (wanted.size === 0) return wanted;
    const stmt = this.#db.prepare("SELECT id FROM panoramas");
    const existing = new Set<number>();
    try {
      while (stmt.step()) {
        const row = stmt.getAsObject() as Record<string, SqlValue>;
        const id = Number(row.id);
        if (wanted.has(id)) existing.add(id);
      }
    } finally {
      stmt.free();
    }
    return existing;
  }

  #assertPanoramasExist(ids: Iterable<number>, action: string): void {
    const list = [...new Set(ids)];
    const existing = this.#existingPanoramaIds(list);
    const missing = list.filter((id) => !existing.has(id));
    if (missing.length > 0) {
      throw new RepositoryError(
        `Cannot ${action}: unknown panorama id(s): ${missing.join(", ")}.`,
      );
    }
  }

  #connectionsByPanorama(validIds: ReadonlySet<number>): Map<number, number[]> {
    const stmt = this.#db.prepare(
      "SELECT panorama_id_from, panorama_id_to FROM connections ORDER BY panorama_id_from ASC, panorama_id_to ASC",
    );
    const byPanorama = new Map<number, number[]>();
    try {
      while (stmt.step()) {
        const row = stmt.getAsObject() as Record<string, SqlValue>;
        const from = Number(row.panorama_id_from);
        const to = Number(row.panorama_id_to);
        // Dangling rows (target deleted outside this API) are dropped.
        if (!validIds.has(from) || !validIds.has(to) || from === to) continue;
        const list = byPanorama.get(from) ?? [];
        list.push(to);
        byPanorama.set(from, list);
      }
    } finally {
      stmt.free();
    }
    return byPanorama;
  }

  listPanoramas(): Panorama[] {
    this.#assertOpen();
    const rows = this.#queryPanoramaRows();
    const connections = this.#connectionsByPanorama(
      new Set(rows.map((r) => r.id)),
    );
    return rows.map((row) => rowToPanorama(row, connections.get(row.id) ?? []));
  }

  getPanorama(id: number): Panorama | null {
    this.#assertOpen();
    const row = this.#queryPanoramaRows("WHERE id = :id", { ":id": id })[0];
    if (!row) return null;
    const stmt = this.#db.prepare(
      `SELECT panorama_id_to FROM connections
       WHERE panorama_id_from = :id
         AND panorama_id_to IN (SELECT id FROM panoramas)
       ORDER BY panorama_id_to ASC`,
    );
    const connections: number[] = [];
    try {
      stmt.bind({ ":id": id });
      while (stmt.step()) {
        const connRow = stmt.getAsObject() as Record<string, SqlValue>;
        connections.push(Number(connRow.panorama_id_to));
      }
    } finally {
      stmt.free();
    }
    return rowToPanorama(row, connections);
  }

  insertPanorama(input: InsertPanoramaInput): number {
    this.#assertOpen();
    if (!isValidLatLng(input)) {
      throw new RepositoryError(
        `Cannot insert panorama "${input.filename}": invalid coordinates (${input.lat}, ${input.lng}).`,
      );
    }
    if (!Number.isFinite(input.heading)) {
      throw new RepositoryError(
        `Cannot insert panorama "${input.filename}": heading must be finite.`,
      );
    }
    this.#runStatement(
      "INSERT INTO panoramas (filename, image_data, lat, lng, heading, location_id) VALUES (:filename, :image_data, :lat, :lng, :heading, :location_id)",
      {
        ":filename": input.filename,
        ":image_data": input.imageData,
        ":lat": input.lat,
        ":lng": input.lng,
        ":heading": normalizeDegrees(input.heading),
        ":location_id": input.locationId ?? null,
      },
    );
    return this.#lastInsertRowId();
  }

  getImageData(id: number): Uint8Array | null {
    this.#assertOpen();
    const stmt = this.#db.prepare(
      "SELECT image_data FROM panoramas WHERE id = :id",
    );
    try {
      stmt.bind({ ":id": id });
      if (!stmt.step()) return null;
      const row = stmt.getAsObject() as Record<string, SqlValue>;
      const data = row.image_data;
      if (data === null || data === undefined) return null;
      if (data instanceof Uint8Array) return data;
      if (typeof data === "string") return new TextEncoder().encode(data);
      return null;
    } finally {
      stmt.free();
    }
  }

  setHeading(id: number, heading: number): boolean {
    this.#assertOpen();
    if (!Number.isFinite(heading)) {
      throw new RepositoryError("Heading must be a finite number of degrees.");
    }
    this.#runStatement(
      "UPDATE panoramas SET heading = :heading WHERE id = :id",
      {
        ":heading": normalizeDegrees(heading),
        ":id": id,
      },
    );
    return this.#db.getRowsModified() > 0;
  }

  /**
   * Replaces all Connection rows (legacy `DELETE` + re-insert semantics).
   * All endpoint ids must exist; unknown ids are rejected before anything
   * is deleted, so a bad call cannot wipe the connection graph.
   */
  replaceConnections(
    connections: ReadonlyMap<number, readonly number[]>,
  ): void {
    this.#assertOpen();
    const allIds: number[] = [];
    for (const [from, targets] of connections) {
      allIds.push(from, ...targets);
    }
    this.#assertPanoramasExist(allIds, "replace connections");

    const stmt = this.#db.prepare(CONNECTION_INSERT_SQL);
    try {
      this.#transact(() => {
        this.#db.run("DELETE FROM connections");
        for (const [from, targets] of connections) {
          for (const to of targets) {
            if (from !== to) stmt.run({ ":from": from, ":to": to });
          }
        }
      });
    } finally {
      stmt.free();
    }
  }

  /**
   * Manual connection: bidirectional, per legacy `createManualConnection`
   * (which validated both endpoints). Unknown ids and self-connections
   * are rejected (legacy silently inserted a self-row; reads filtered it).
   */
  addBidirectionalConnection(a: number, b: number): void {
    this.#assertOpen();
    if (a === b) {
      throw new RepositoryError("Cannot connect a panorama to itself.");
    }
    this.#assertPanoramasExist([a, b], "create a connection");
    const stmt = this.#db.prepare(CONNECTION_INSERT_SQL);
    try {
      this.#transact(() => {
        stmt.run({ ":from": a, ":to": b });
        stmt.run({ ":from": b, ":to": a });
      });
    } finally {
      stmt.free();
    }
  }

  #lastInsertRowId(): number {
    const result = this.#db.exec("SELECT last_insert_rowid()");
    const value = result[0]?.values[0]?.[0];
    if (typeof value !== "number") {
      throw new RepositoryError("Failed to read the inserted panorama id.");
    }
    return value;
  }

  createLocation(name: string, description: string | null = null): number {
    this.#assertOpen();
    this.#runStatement(
      "INSERT INTO locations (name, description) VALUES (:name, :description)",
      { ":name": name, ":description": description },
    );
    return this.#lastInsertRowId();
  }

  listLocations(): ProjectLocation[] {
    this.#assertOpen();
    const stmt = this.#db.prepare(
      "SELECT id, name, description FROM locations ORDER BY id ASC",
    );
    const locations: ProjectLocation[] = [];
    try {
      while (stmt.step()) {
        const row = stmt.getAsObject() as Record<string, SqlValue>;
        locations.push({
          id: Number(row.id),
          name: String(row.name ?? ""),
          description:
            row.description === null ? null : String(row.description),
        });
      }
    } finally {
      stmt.free();
    }
    return locations;
  }

  /**
   * Import a project ZIP previously produced by `exportProjectZip`.
   * The database inside the ZIP is authoritative (images are duplicated
   * there for external use); it is opened through the normal validated
   * `create` path.
   */
  static async importProjectZip(
    data: Blob | ArrayBuffer | Uint8Array,
  ): Promise<PanoramaRepository> {
    const buffer = data instanceof Blob ? await data.arrayBuffer() : data;
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(buffer);
    } catch {
      throw new RepositoryError(
        "Invalid project ZIP: not a readable ZIP archive.",
      );
    }
    const entry =
      zip.file("panoramas.sqlite") ??
      zip.file(/\.sqlite3?$/)?.[0] ??
      zip.file(/\.db$/)?.[0];
    if (!entry) {
      throw new RepositoryError(
        "Invalid project ZIP: no database file found inside.",
      );
    }
    const bytes = new Uint8Array(await entry.async("uint8array"));
    return PanoramaRepository.create({ bytes });
  }

  exportBytes(): Uint8Array {
    this.#assertOpen();
    return this.#db.export();
  }

  /**
   * Project ZIP: the `.sqlite` database (deterministic entry name
   * `panoramas.sqlite` so `importProjectZip` can find it; the original
   * filename is kept in `manifest.name`), every image under `images/`
   * (duplicated from the database blobs for external use), and a
   * `manifest.json`. (Legacy `saveProjectAsZip` only exported the DB.)
   */
  async exportProjectZip(projectFilename: string): Promise<Blob> {
    this.#assertOpen();
    const panoramas = this.listPanoramas();
    const zip = new JSZip();
    zip.file("panoramas.sqlite", this.exportBytes());

    const manifestPanoramas: Array<Record<string, unknown>> = [];
    for (const pano of panoramas) {
      const imageData = this.getImageData(pano.id);
      let imageEntry: string | null = null;
      if (imageData && imageData.byteLength > 0) {
        imageEntry = `images/${pano.id}-${sanitizeImageFilename(pano.filename)}`;
        zip.file(imageEntry, imageData);
      }
      manifestPanoramas.push({
        id: pano.id,
        filename: pano.filename,
        lat: pano.lat,
        lng: pano.lng,
        heading: pano.heading,
        locationId: pano.locationId,
        connections: pano.connections,
        image: imageEntry,
      });
    }

    zip.file(
      "manifest.json",
      JSON.stringify(
        {
          name: projectFilename,
          sqlite: "panoramas.sqlite",
          exportedAt: new Date().toISOString(),
          panoramas: manifestPanoramas,
        },
        null,
        2,
      ),
    );
    return zip.generateAsync({ type: "blob", compression: "STORE" });
  }
}
