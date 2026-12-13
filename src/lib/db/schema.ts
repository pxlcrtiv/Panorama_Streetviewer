import type { Database } from "sql.js";

/**
 * Project schema — identical to the legacy sql.js schema (db.js) so existing
 * `panoramas.sqlite` files open unchanged. `CREATE TABLE IF NOT EXISTS` plus
 * the `location_id` migration make creation idempotent for both fresh and
 * legacy databases.
 */
export const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS panoramas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT,
      image_data BLOB,
      lat REAL,
      lng REAL,
      heading REAL
  )`,
  `CREATE TABLE IF NOT EXISTS connections (
      panorama_id_from INTEGER,
      panorama_id_to INTEGER,
      PRIMARY KEY (panorama_id_from, panorama_id_to),
      FOREIGN KEY (panorama_id_from) REFERENCES panoramas(id),
      FOREIGN KEY (panorama_id_to) REFERENCES panoramas(id)
  )`,
  `CREATE TABLE IF NOT EXISTS locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE,
      description TEXT
  )`,
];

export function createSchema(db: Database): void {
  for (const statement of SCHEMA_STATEMENTS) {
    db.run(statement);
  }
  ensureLocationIdColumn(db);
}

/** Legacy databases created before locations existed lack `location_id`. */
export function ensureLocationIdColumn(db: Database): void {
  const result = db.exec("PRAGMA table_info(panoramas)");
  const columns = result[0]?.values ?? [];
  const hasLocationId = columns.some((column) => column[1] === "location_id");
  if (!hasLocationId) {
    db.run(
      "ALTER TABLE panoramas ADD COLUMN location_id INTEGER REFERENCES locations(id)",
    );
  }
}
