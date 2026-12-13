import "fake-indexeddb/auto";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { PanoramaRepository } from "@/lib/db/repository";
import { useStreetviewerStore } from "@/lib/store";

const wasmDir = join(process.cwd(), "node_modules/sql.js/dist");
const locateFile = (file: string): string => join(wasmDir, file);

function store() {
  return useStreetviewerStore.getState();
}

async function buildProjectBlob(
  build: (repo: PanoramaRepository) => { a: number; b: number; c: number },
): Promise<{ file: Blob; ids: { a: number; b: number; c: number } }> {
  const repo = await PanoramaRepository.create({ wasmLocateFile: locateFile });
  const ids = build(repo);
  const bytes = repo.exportBytes();
  repo.close();
  return { file: new Blob([bytes.buffer as ArrayBuffer]), ids };
}

function chainProject() {
  return buildProjectBlob((repo) => {
    const img = new TextEncoder().encode("jpeg");
    const a = repo.insertPanorama({
      filename: "a.jpg",
      imageData: img,
      lat: 0,
      lng: 0,
      heading: 0,
    });
    const b = repo.insertPanorama({
      filename: "b.jpg",
      imageData: img,
      lat: 0,
      lng: 0.001,
      heading: 0,
    });
    const c = repo.insertPanorama({
      filename: "c.jpg",
      imageData: img,
      lat: 0,
      lng: 0.002,
      heading: 0,
    });
    repo.addBidirectionalConnection(a, b);
    repo.addBidirectionalConnection(b, c);
    return { a, b, c };
  });
}

beforeAll(async () => {
  // Geocoder endpoint is same-origin in the browser; in Node answer 400
  // (non-retryable) so street lookups settle immediately as "Unknown".
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("nope", { status: 400 })),
  );
  await store().init();
});

describe("store init + project loading", () => {
  it("initialises to empty when no persisted project exists", () => {
    expect(store().status).toBe("empty");
    expect(store().panoramas).toEqual([]);
  });

  it("loads a project file, selects the first panorama, and exposes its texture", async () => {
    const { file, ids } = await chainProject();
    await store().loadProjectFile(file, "tour.sqlite");
    expect(store().status).toBe("ready");
    expect(store().panoramas).toHaveLength(3);
    expect(store().currentPanoramaId).toBe(ids.a);
    expect(store().textureBlob).not.toBeNull();
    expect(store().projectFilename).toBe("tour.sqlite");
  });

  it("rejects a corrupt project file without losing the current project", async () => {
    const before = store().panoramas.length;
    await store().loadProjectFile(new Blob(["garbage"]), "broken.sqlite");
    expect(store().error).toBeTruthy();
    expect(store().panoramas).toHaveLength(before);
    store().setError(null);
  });
});

describe("tours through the store", () => {
  it("starts, advances, and completes a tour", async () => {
    const { file, ids } = await chainProject();
    await store().loadProjectFile(file, "tour.sqlite");

    expect(await store().startTourTo(ids.c)).toBe(true);
    expect(store().tour).toMatchObject({
      active: true,
      path: [ids.a, ids.b, ids.c],
    });

    await store().selectPanorama(ids.b);
    expect(store().tour.index).toBe(1);
    expect(store().tour.active).toBe(true);

    await store().selectPanorama(ids.c);
    expect(store().tour.active).toBe(false);
  });

  it("stops the tour when navigating off-path", async () => {
    const { file, ids } = await chainProject();
    await store().loadProjectFile(file, "tour.sqlite");
    await store().startTourTo(ids.c);
    await store().selectPanorama(ids.a); // still at start: no-op
    expect(store().tour.active).toBe(true);
    // Jump backwards via a non-next panorama: select c is next-next from a?
    // From a, next is b; selecting c directly is off-path per tour rules
    // only if c is not next — it is not, so the tour stops.
    await store().selectPanorama(ids.c);
    expect(store().tour.active).toBe(false);
  });

  it("reports no-path tours", async () => {
    const { file, ids } = await chainProject();
    await store().loadProjectFile(file, "tour.sqlite");
    store().stopTour();
    expect(await store().startTourTo(9999)).toBe(false);
    expect(store().error).toBeTruthy();
    store().setError(null);
    expect(ids.a).toBeGreaterThan(0);
  });
});

describe("shift-click manual connections", () => {
  it("connects two panoramas via two shift-clicks", async () => {
    const { file, ids } = await buildProjectBlob((repo) => {
      const a = repo.insertPanorama({
        filename: "a.jpg",
        imageData: null,
        lat: 0,
        lng: 0,
        heading: 0,
      });
      const b = repo.insertPanorama({
        filename: "b.jpg",
        imageData: null,
        lat: 0,
        lng: 0.001,
        heading: 0,
      });
      const c = repo.insertPanorama({
        filename: "c.jpg",
        imageData: null,
        lat: 5,
        lng: 5,
        heading: 0,
      });
      return { a, b, c };
    });
    await store().loadProjectFile(file, "manual.sqlite");
    await store().handleShiftClick(ids.a);
    expect(store().pendingShiftId).toBe(ids.a);
    await store().handleShiftClick(ids.b);
    expect(store().pendingShiftId).toBeNull();
    expect(store().panoramas.find((p) => p.id === ids.a)?.connections).toEqual([
      ids.b,
    ]);
    expect(store().panoramas.find((p) => p.id === ids.b)?.connections).toEqual([
      ids.a,
    ]);
  });
});

describe("image import + heading + export", () => {
  it("imports image files without EXIF GPS at the default location", async () => {
    const { file } = await buildProjectBlob((repo) => {
      const a = repo.insertPanorama({
        filename: "seed.jpg",
        imageData: null,
        lat: 0,
        lng: 0,
        heading: 0,
      });
      return { a, b: a, c: a };
    });
    await store().loadProjectFile(file, "import.sqlite");
    const before = store().panoramas.length;

    const fake1 = new File(["not-a-jpeg"], "one.jpg", { type: "image/jpeg" });
    const fake2 = new File(["also-not"], "two.jpg", { type: "image/jpeg" });
    await store().importImages([fake1, fake2]);

    expect(store().panoramas).toHaveLength(before + 2);
    expect(store().importProgress).toBeNull();
    const imported = store().panoramas.filter(
      (p) => p.filename.endsWith(".jpg") && p.id > 1,
    );
    expect(imported.every((p) => Number.isFinite(p.lat))).toBe(true);
  });

  it("saves the current view longitude as heading", async () => {
    const { file, ids } = await chainProject();
    await store().loadProjectFile(file, "tour.sqlite");
    store().setViewAngles({ lon: 370, lat: 0 });
    await store().setHeadingFromView();
    expect(store().panoramas.find((p) => p.id === ids.a)?.heading).toBe(10);
  });

  it("reports per-file import failures without aborting the batch", async () => {
    const { file } = await buildProjectBlob((repo) => {
      const a = repo.insertPanorama({
        filename: "seed.jpg",
        imageData: null,
        lat: 0,
        lng: 0,
        heading: 0,
      });
      return { a, b: a, c: a };
    });
    await store().loadProjectFile(file, "failures.sqlite");
    const before = store().panoramas.length;

    const broken = new File(["x"], "broken.jpg", { type: "image/jpeg" });
    Object.defineProperty(broken, "arrayBuffer", {
      value: () => Promise.reject(new Error("read exploded")),
    });
    const good = new File(["fine"], "good.jpg", { type: "image/jpeg" });
    await store().importImages([broken, good]);

    expect(store().panoramas).toHaveLength(before + 1);
    expect(store().importFailures).toEqual([
      expect.stringContaining("broken.jpg"),
    ]);
    store().clearImportFailures();
    expect(store().importFailures).toEqual([]);
  });

  it("adds a panorama at a map point without image data", async () => {
    const { file } = await buildProjectBlob((repo) => {
      const a = repo.insertPanorama({
        filename: "seed.jpg",
        imageData: null,
        lat: 0,
        lng: 0,
        heading: 0,
      });
      return { a, b: a, c: a };
    });
    await store().loadProjectFile(file, "manual.sqlite");
    const before = store().panoramas.length;
    const id = await store().addPanoramaAt(
      { lat: 12.5, lng: -45.25 },
      "manual-spot.jpg",
    );
    expect(id).not.toBeNull();
    expect(store().panoramas).toHaveLength(before + 1);
    await store().selectPanorama(id!);
    expect(store().textureBlob).toBeNull();
  });

  it("exports database and ZIP blobs", async () => {
    const db = await store().exportDatabase();
    expect(db).not.toBeNull();
    expect(db!.size).toBeGreaterThan(0);
    const zip = await store().exportProjectZip();
    expect(zip).not.toBeNull();
    expect(zip!.type).toBe("application/zip");
  });
});
