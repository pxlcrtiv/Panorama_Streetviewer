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
import type { Panorama } from "@/lib/types";

export class RepositoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RepositoryError";
  }
}

export interface InsertPanoramaInput {
  filename: string;
  imageData: Uint8Array | null;
  lat: number;
  lng: number;
  heading: number;
}

export interface CreateRepositoryOptions {
  /** Existing project bytes (e.g. an imported `.sqlite` file). */
  bytes?: Uint8Array | ArrayBuffer;
  wasmLocateFile?: (file: string) => string;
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
      const SQL = await initSqlJs({
        locateFile: options.wasmLocateFile ?? defaultLocateFile,
      });
      if (options.bytes && options.bytes.byteLength > 0) {
        const bytes =
          options.bytes instanceof Uint8Array
            ? options.bytes
            : new Uint8Array(options.bytes);
        try {
          db = new SQL.Database(bytes);
        } catch {
          throw new RepositoryError(
            "Invalid project database: not a readable SQLite file.",
          );
        }
      } else {
        db = new SQL.Database();
      }
    } catch (err) {
      if (err instanceof RepositoryError) throw err;
      throw new RepositoryError(
        `Failed to load the database engine: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    try {
      createSchema(db);
    } catch (err) {
      db.close();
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

  #queryPanoramaRows(): PanoramaRow[] {
    const stmt = this.#db.prepare(
      "SELECT id, filename, lat, lng, heading, location_id FROM panoramas ORDER BY id ASC",
    );
    const rows: PanoramaRow[] = [];
    try {
      while (stmt.step()) {
        const row = stmt.getAsObject() as Record<string, SqlValue>;
        rows.push({
          id: Number(row.id),
          filename: String(row.filename ?? ""),
          lat: Number(row.lat),
          lng: Number(row.lng),
          heading: Number(row.heading ?? 0),
          locationId: row.location_id === null ? null : Number(row.location_id),
        });
      }
    } finally {
      stmt.free();
    }
    return rows;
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
    return this.listPanoramas().find((p) => p.id === id) ?? null;
  }

  insertPanorama(input: InsertPanoramaInput): number {
    this.#assertOpen();
    const stmt = this.#db.prepare(
      "INSERT INTO panoramas (filename, image_data, lat, lng, heading) VALUES (:filename, :image_data, :lat, :lng, :heading)",
    );
    try {
      stmt.bind({
        ":filename": input.filename,
        ":image_data": input.imageData,
        ":lat": input.lat,
        ":lng": input.lng,
        ":heading": input.heading,
      });
      stmt.step();
    } finally {
      stmt.free();
    }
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
    const stmt = this.#db.prepare(
      "UPDATE panoramas SET heading = :heading WHERE id = :id",
    );
    try {
      stmt.bind({ ":heading": heading, ":id": id });
      stmt.step();
    } finally {
      stmt.free();
    }
    return this.#db.getRowsModified() > 0;
  }

  /** Replaces all Connection rows (legacy `DELETE` + re-insert semantics). */
  replaceConnections(
    connections: ReadonlyMap<number, readonly number[]>,
  ): void {
    this.#assertOpen();
    const stmt = this.#db.prepare(
      "INSERT OR IGNORE INTO connections (panorama_id_from, panorama_id_to) VALUES (:from, :to)",
    );
    try {
      this.#db.run("BEGIN TRANSACTION");
      try {
        this.#db.run("DELETE FROM connections");
        for (const [from, targets] of connections) {
          for (const to of targets) {
            stmt.run({ ":from": from, ":to": to });
          }
        }
        this.#db.run("COMMIT");
      } catch (err) {
        this.#db.run("ROLLBACK");
        throw err;
      }
    } finally {
      stmt.free();
    }
  }

  /** Manual connection: bidirectional, per legacy `createManualConnection`. */
  addBidirectionalConnection(a: number, b: number): void {
    this.#assertOpen();
    if (a === b) return;
    const stmt = this.#db.prepare(
      "INSERT OR IGNORE INTO connections (panorama_id_from, panorama_id_to) VALUES (:from, :to)",
    );
    try {
      stmt.run({ ":from": a, ":to": b });
      stmt.run({ ":from": b, ":to": a });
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

  exportBytes(): Uint8Array {
    this.#assertOpen();
    return this.#db.export();
  }

  /**
   * Project ZIP: the `.sqlite` database, every image under `images/`, and a
   * `manifest.json` describing the panoramas. (Legacy `saveProjectAsZip`
   * only ever exported the database despite the name.)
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
          database: "panoramas.sqlite",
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
