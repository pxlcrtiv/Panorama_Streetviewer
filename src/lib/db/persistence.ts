/**
 * IndexedDB persistence for the working Project.
 *
 * sql.js keeps the database in memory only (a page reload would lose the
 * project — legacy behaviour). We autosave the exported bytes here so the
 * app restores the last project on load. One slot: the "current" project;
 * explicit .sqlite import/export remains the sharing mechanism (ADR-0001).
 *
 * No-ops gracefully where IndexedDB is unavailable (SSR, old browsers):
 * save resolves, load resolves null, clear resolves.
 */

export interface PersistedProject {
  filename: string;
  bytes: Uint8Array;
  savedAt: number;
}

const DB_NAME = "panorama-streetviewer";
const DB_VERSION = 1;
const STORE_NAME = "projects";
const PROJECT_KEY = "current-project";

interface StoredProject {
  filename: string;
  bytes: ArrayBuffer;
  savedAt: number;
}

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== "undefined";
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (!isIndexedDbAvailable()) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Failed to open IndexedDB."));
  });
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed."));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => Promise<T>,
): Promise<T | null> {
  const db = await openDatabase();
  if (!db) return null;
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, mode);
      const store = tx.objectStore(STORE_NAME);
      run(store).then(resolve, reject);
      tx.onerror = () =>
        reject(tx.error ?? new Error("IndexedDB transaction failed."));
      tx.onabort = () =>
        reject(tx.error ?? new Error("IndexedDB transaction aborted."));
    });
  } finally {
    db.close();
  }
}

export async function savePersistedProject(project: {
  filename: string;
  bytes: Uint8Array;
}): Promise<void> {
  const stored: StoredProject = {
    filename: project.filename,
    // Copy into a standalone ArrayBuffer (structured-clone safe everywhere).
    bytes: project.bytes.slice().buffer as ArrayBuffer,
    savedAt: Date.now(),
  };
  await withStore("readwrite", async (store) => {
    await requestToPromise(store.put(stored, PROJECT_KEY));
  });
}

export async function loadPersistedProject(): Promise<PersistedProject | null> {
  const stored = await withStore<StoredProject | undefined>(
    "readonly",
    async (store) =>
      requestToPromise(
        store.get(PROJECT_KEY) as IDBRequest<StoredProject | undefined>,
      ),
  );
  if (!stored) return null;
  return {
    filename: stored.filename,
    bytes: new Uint8Array(stored.bytes),
    savedAt: stored.savedAt,
  };
}

export async function clearPersistedProject(): Promise<void> {
  await withStore("readwrite", async (store) => {
    await requestToPromise(store.delete(PROJECT_KEY));
  });
}
