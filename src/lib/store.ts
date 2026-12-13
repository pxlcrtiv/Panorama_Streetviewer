/**
 * Application store (zustand) — the single state owner replacing the legacy
 * circular viewer↔db↔map module imports.
 *
 * The sql.js repository instance and geocoder live outside reactive state;
 * actions perform IO (DB, IndexedDB, EXIF, network) and publish results.
 * Tour transitions themselves are pure (see tour.ts).
 */
import { create } from "zustand";
import { computeAutoConnections } from "@/lib/connections";
import { seedDemoTour } from "@/lib/demo";
import { PanoramaRepository, RepositoryError } from "@/lib/db/repository";
import {
  loadPersistedProject,
  savePersistedProject,
} from "@/lib/db/persistence";
import { extractExifGps } from "@/lib/exif";
import {
  createReverseGeocoder,
  formatStreetName,
  type ReverseGeocoder,
} from "@/lib/geocode";
import {
  advanceTourOnArrival,
  INACTIVE_TOUR,
  startTour,
  type TourState,
} from "@/lib/tour";
import { normalizeDegrees } from "@/lib/geo";
import type { LatLng, Panorama } from "@/lib/types";
import type { ViewAngles } from "@/lib/viewerMath";

/** Shared Nominatim client (same-origin proxy; see /api/geocode). */
export const streetGeocoder: ReverseGeocoder = createReverseGeocoder({
  baseUrl: "/api/geocode",
});

let repository: PanoramaRepository | null = null;
let initPromise: Promise<void> | null = null;
let persistChain: Promise<void> = Promise.resolve();
const streetInFlight = new Set<number>();

const PENDING_CLEARED = {
  pendingShiftId: null,
  tourDestinationPending: false,
} as const;

const DEFAULT_IMPORT_CENTER: LatLng = { lat: 39.76, lng: -84.19 };

export interface ImportProgress {
  done: number;
  total: number;
  currentFile: string;
}

type Status = "loading" | "empty" | "ready" | "error";

export interface StreetviewerState {
  status: Status;
  panoramas: Panorama[];
  currentPanoramaId: number | null;
  textureBlob: Blob | null;
  projectFilename: string;
  viewAngles: ViewAngles;
  tour: TourState;
  /** First shift-clicked panorama awaiting a second (connect/tour target). */
  pendingShiftId: number | null;
  tourDestinationPending: boolean;
  streetNames: Record<number, string>;
  debugMessages: string[];
  importProgress: ImportProgress | null;
  /** Per-file failures from the most recent import (production-visible). */
  importFailures: string[];
  /** Transient user-visible notice (e.g. tour completion). */
  notice: string | null;
  /** True while a load/import/demo operation runs (mutual exclusion). */
  operationBusy: boolean;
  error: string | null;

  init: () => Promise<void>;
  log: (message: string) => void;
  clearImportFailures: () => void;
  clearNotice: () => void;
  showNotice: (message: string) => void;
  setError: (message: string | null) => void;
  refreshPanoramas: () => void;
  persistNow: () => Promise<void>;
  selectPanorama: (id: number) => Promise<void>;
  loadProjectFile: (file: Blob, filename: string) => Promise<void>;
  importImages: (files: readonly File[]) => Promise<void>;
  loadDemoTour: () => Promise<void>;
  addPanoramaAt: (point: LatLng, filename: string) => Promise<number | null>;
  handleShiftClick: (id: number) => Promise<void>;
  armManualConnection: () => void;
  armTourDestination: () => void;
  startTourTo: (destinationId: number, fromId?: number) => Promise<boolean>;
  stopTour: () => void;
  setViewAngles: (angles: ViewAngles) => void;
  setHeadingFromView: () => Promise<void>;
  fetchStreetName: (id: number) => Promise<void>;
  exportProjectZip: () => Promise<Blob | null>;
  exportDatabase: () => Promise<Blob | null>;
}

function requireRepository(): PanoramaRepository {
  if (!repository) {
    throw new RepositoryError("Project is not ready yet.");
  }
  return repository;
}

function tryRepository(
  log: (message: string) => void,
  action: string,
): PanoramaRepository | null {
  try {
    return requireRepository();
  } catch (err) {
    log(`${action}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

function blobFromBytes(bytes: Uint8Array): Blob {
  return new Blob([bytes.slice().buffer as ArrayBuffer], {
    type: "application/octet-stream",
  });
}

export const useStreetviewerStore = create<StreetviewerState>()((set, get) => ({
  status: "loading",
  panoramas: [],
  currentPanoramaId: null,
  textureBlob: null,
  projectFilename: "panoramas.sqlite",
  viewAngles: { lon: 180, lat: 0 },
  tour: INACTIVE_TOUR,
  pendingShiftId: null,
  tourDestinationPending: false,
  streetNames: {},
  debugMessages: [],
  importProgress: null,
  importFailures: [],
  notice: null,
  operationBusy: false,
  error: null,

  log: (message) => {
    set((s) => ({ debugMessages: [message, ...s.debugMessages].slice(0, 10) }));
  },

  setError: (message) => set({ error: message }),

  clearImportFailures: () => set({ importFailures: [] }),

  clearNotice: () => set({ notice: null }),

  showNotice: (message) => set({ notice: message }),

  refreshPanoramas: () => {
    if (!repository) return;
    const panoramas = repository.listPanoramas();
    set((s) => ({
      panoramas,
      status:
        s.status === "loading" || s.status === "error"
          ? panoramas.length > 0
            ? "ready"
            : "empty"
          : panoramas.length > 0
            ? "ready"
            : "empty",
    }));
  },

  persistNow: async () => {
    if (!repository) return;
    const snapshot = repository.exportBytes();
    const filename = get().projectFilename;
    // Serialize autosave writes: concurrent exportBytes/save pairs could
    // otherwise complete out of order and resurrect an older snapshot.
    persistChain = persistChain.then(async () => {
      try {
        await savePersistedProject({ filename, bytes: snapshot });
      } catch (err) {
        get().log(
          `Autosave failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    });
    await persistChain;
  },

  init: () => {
    if (initPromise) return initPromise;
    initPromise = (async () => {
      try {
        const persisted = await loadPersistedProject();
        repository?.close();
        try {
          repository = await PanoramaRepository.create(
            persisted ? { bytes: persisted.bytes } : {},
          );
        } catch (err) {
          // Corrupt autosave must not brick the app (the file on disk that
          // the user exported is untouched; only the IDB slot is bad).
          get().log(
            `Stored project could not be opened (${err instanceof Error ? err.message : String(err)}). Starting empty.`,
          );
          repository = await PanoramaRepository.create({});
          set({ projectFilename: "panoramas.sqlite" });
        }
        if (persisted && repository) {
          set({ projectFilename: persisted.filename });
        }
        get().refreshPanoramas();
        const first = get().panoramas[0];
        if (first) {
          await get().selectPanorama(first.id);
          get().log(
            `Restored project with ${get().panoramas.length} panoramas.`,
          );
        } else {
          set({ status: "empty" });
          get().log(
            "No project loaded yet. Load a project file or the demo tour.",
          );
        }
      } catch (err) {
        initPromise = null; // allow retry via init()
        set({
          status: "error",
          error: err instanceof Error ? err.message : "Failed to initialise.",
        });
      }
    })();
    return initPromise;
  },

  selectPanorama: async (id) => {
    const repo = tryRepository(get().log, "Could not select panorama");
    if (!repo) return;
    const pano = get().panoramas.find((p) => p.id === id);
    if (!pano) {
      get().log(`Panorama ${id} not found.`);
      return;
    }

    let { tour } = get();
    let notice = tour.active ? get().notice : null;
    if (tour.active) {
      const arrival = advanceTourOnArrival(tour, id);
      tour = arrival.tour;
      if (arrival.wentOffPath) {
        get().log("User navigated off tour path. Tour stopped.");
        notice = "Tour stopped — you navigated off the tour path.";
      }
      if (arrival.completed) {
        get().log("Tour completed — destination reached.");
        notice = "Tour completed — destination reached.";
      }
    }

    const imageData = repo.getImageData(id);
    set({
      currentPanoramaId: id,
      textureBlob: imageData ? blobFromBytes(imageData) : null,
      tour,
      notice,
      ...PENDING_CLEARED,
      // Match the viewer's initial view (heading + 180°) so a heading
      // save before any drag uses the angles actually on screen.
      viewAngles: { lon: normalizeDegrees(pano.heading + 180), lat: 0 },
    });
    await get().fetchStreetName(id);
  },

  loadProjectFile: async (file, filename) => {
    if (get().operationBusy) {
      get().log("Another operation is in progress; project load ignored.");
      return;
    }
    set({ operationBusy: true });
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const next = await PanoramaRepository.create({ bytes });
      repository?.close();
      repository = next;
      set({
        projectFilename: filename,
        tour: INACTIVE_TOUR,
        ...PENDING_CLEARED,
        streetNames: {},
        currentPanoramaId: null,
        textureBlob: null,
        error: null,
      });
      get().refreshPanoramas();
      const first = get().panoramas[0];
      if (first) {
        await get().selectPanorama(first.id);
        get().log(
          `Loaded ${get().panoramas.length} panoramas from ${filename}.`,
        );
      } else {
        set({ status: "empty" });
        get().log(`Project ${filename} contains no panoramas.`);
      }
      await get().persistNow();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ error: message });
      get().log(`Could not load project file ${filename}: ${message}`);
    } finally {
      set({ operationBusy: false });
    }
  },

  importImages: async (files) => {
    const repo = tryRepository(get().log, "Could not import images");
    if (!repo) return;
    if (files.length === 0) return;
    if (get().operationBusy) {
      get().log("Another operation is in progress; import ignored.");
      return;
    }
    set({ operationBusy: true });

    const newIds: number[] = [];
    const failures: string[] = [];
    set({
      importProgress: {
        done: 0,
        total: files.length,
        currentFile: files[0]?.name ?? "",
      },
      importFailures: [],
    });

    for (let i = 0; i < files.length; i += 1) {
      const file = files[i]!;
      set({
        importProgress: {
          done: i,
          total: files.length,
          currentFile: file.name,
        },
      });
      try {
        const gps = await extractExifGps(file);
        const imageData = new Uint8Array(await file.arrayBuffer());
        // Legacy substituted a random point near Dayton when EXIF GPS was
        // missing; keep the centre, shrink the jitter to ~±22 m so imported
        // photos still auto-connect (documented deviation).
        const lat =
          gps.latitude ??
          DEFAULT_IMPORT_CENTER.lat + (Math.random() * 0.0004 - 0.0002);
        const lng =
          gps.longitude ??
          DEFAULT_IMPORT_CENTER.lng + (Math.random() * 0.0004 - 0.0002);
        const id = repo.insertPanorama({
          filename: file.name,
          imageData,
          lat,
          lng,
          heading: gps.heading ?? 0,
        });
        newIds.push(id);
        if (gps.latitude === null) {
          get().log(
            `${file.name}: no EXIF GPS; placed at import default location.`,
          );
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        failures.push(`${file.name}: ${message}`);
        get().log(`Skipping ${file.name}: ${message}`);
      }
    }

    set({ importProgress: null, importFailures: failures });
    try {
      if (newIds.length === 0) {
        get().log("No valid panoramas were imported.");
        return;
      }
      repo.replaceConnections(computeAutoConnections(repo.listPanoramas()));
      get().refreshPanoramas();
      await get().persistNow();
      const firstNew = newIds[0]!;
      await get().selectPanorama(firstNew);
      get().log(
        `Imported ${newIds.length}/${files.length} panoramas (${get().panoramas.length} total). Connections recalculated.`,
      );
    } finally {
      set({ operationBusy: false });
    }
  },

  loadDemoTour: async () => {
    const repo = tryRepository(get().log, "Could not load demo tour");
    if (!repo) return;
    if (get().operationBusy) {
      get().log("Another operation is in progress; demo load ignored.");
      return;
    }
    set({ operationBusy: true });
    try {
      const inserted = await seedDemoTour(repo);
      get().refreshPanoramas();
      // Persist before selecting (select awaits a network geocode):
      // the project must be durable before the UI shows it as loaded.
      await get().persistNow();
      const first = get().panoramas[0];
      if (first) await get().selectPanorama(first.id);
      get().log(
        inserted > 0
          ? `Demo tour loaded: ${inserted} panoramas.`
          : "Project already has panoramas; demo not added.",
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ error: message });
      get().log(`Demo tour failed: ${message}`);
    } finally {
      set({ operationBusy: false });
    }
  },

  addPanoramaAt: async (point, filename) => {
    try {
      const repo = requireRepository();
      const id = repo.insertPanorama({
        filename,
        imageData: null,
        lat: point.lat,
        lng: point.lng,
        heading: 0,
      });
      get().refreshPanoramas();
      await get().persistNow();
      get().log(
        `Added panorama ${filename} at ${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}.`,
      );
      return id;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ error: message });
      get().log(`Could not add panorama: ${message}`);
      return null;
    }
  },

  handleShiftClick: async (id) => {
    const state = get();
    if (
      state.tourDestinationPending &&
      state.pendingShiftId !== null &&
      state.pendingShiftId !== id
    ) {
      const fromId = state.pendingShiftId;
      set({ pendingShiftId: null, tourDestinationPending: false });
      await get().startTourTo(id, fromId);
      return;
    }
    if (state.pendingShiftId === null) {
      set({ pendingShiftId: id });
      get().log(
        `Selected panorama ${id}. Shift-click a second panorama to connect it.`,
      );
      return;
    }
    if (state.pendingShiftId === id) {
      set({ ...PENDING_CLEARED });
      get().log("Selection cleared.");
      return;
    }
    // Deliberate: connections apply immediately (no legacy confirm());
    // shift-clicking the same marker again cancels before this point.
    try {
      const repo = requireRepository();
      repo.addBidirectionalConnection(state.pendingShiftId, id);
      get().refreshPanoramas();
      await get().persistNow();
      get().log(`Connected panoramas ${state.pendingShiftId} and ${id}.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ error: message });
      get().log(message);
    }
    set({ ...PENDING_CLEARED });
  },

  armManualConnection: () => {
    set({ pendingShiftId: null, tourDestinationPending: false });
    get().log(
      "Shift-click the first panorama marker, then a second one to connect them.",
    );
  },

  armTourDestination: () => {
    const { currentPanoramaId } = get();
    if (currentPanoramaId === null) {
      get().log("Load a panorama first to start a tour from it.");
      return;
    }
    set({ pendingShiftId: currentPanoramaId, tourDestinationPending: true });
    get().log(
      `Tour starts at panorama ${currentPanoramaId}. Shift-click the destination on the map.`,
    );
  },

  startTourTo: async (destinationId, fromId) => {
    const state = get();
    const from = fromId ?? state.currentPanoramaId;
    if (from === null) {
      get().log("No starting panorama selected for the tour.");
      return false;
    }
    const tour = startTour(state.panoramas, from, destinationId);
    if (!tour) {
      set({ error: "No valid path found to the destination panorama." });
      get().log("No valid path found to the destination panorama.");
      return false;
    }
    set({ tour, error: null, notice: null });
    get().log(`Tour started: ${tour.path.join(" → ")}`);
    if (state.currentPanoramaId !== from) {
      await get().selectPanorama(from);
    }
    return true;
  },

  stopTour: () => {
    if (get().tour.active) {
      set({ tour: INACTIVE_TOUR });
      get().log("Tour stopped.");
    }
  },

  setViewAngles: (angles) => set({ viewAngles: angles }),

  setHeadingFromView: async () => {
    const { currentPanoramaId, viewAngles } = get();
    if (currentPanoramaId === null) return;
    try {
      const repo = requireRepository();
      if (repo.setHeading(currentPanoramaId, viewAngles.lon)) {
        get().refreshPanoramas();
        await get().persistNow();
        get().log(
          `Heading saved for panorama ${currentPanoramaId}: ${viewAngles.lon.toFixed(1)}°.`,
        );
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ error: message });
      get().log(message);
    }
  },

  fetchStreetName: async (id) => {
    if (get().streetNames[id] !== undefined || streetInFlight.has(id)) return;
    const pano = get().panoramas.find((p) => p.id === id);
    if (!pano) return;
    streetInFlight.add(id);
    try {
      const result = await streetGeocoder.reverseGeocode(pano);
      const name = formatStreetName(result);
      set((s) => ({ streetNames: { ...s.streetNames, [id]: name } }));
    } catch {
      // Transient failure: do not cache, so the next selection retries.
      get().log(`Street lookup failed for panorama ${id}; will retry later.`);
    } finally {
      streetInFlight.delete(id);
    }
  },

  exportProjectZip: async () => {
    try {
      return await requireRepository().exportProjectZip(get().projectFilename);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ error: message });
      get().log(message);
      return null;
    }
  },

  exportDatabase: async () => {
    try {
      return blobFromBytes(requireRepository().exportBytes());
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ error: message });
      get().log(message);
      return null;
    }
  },
}));
