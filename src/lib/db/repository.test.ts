import { join } from "node:path";
import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import initSqlJs from "sql.js";
import { PanoramaRepository, RepositoryError } from "@/lib/db/repository";

const wasmDir = join(process.cwd(), "node_modules/sql.js/dist");
const locateFile = (file: string): string => join(wasmDir, file);

async function createRepo(bytes?: Uint8Array): Promise<PanoramaRepository> {
  return PanoramaRepository.create({ bytes, wasmLocateFile: locateFile });
}

const img = (label: string): Uint8Array => new TextEncoder().encode(label);

describe("PanoramaRepository.create", () => {
  it("creates an empty project with the schema applied", async () => {
    const repo = await createRepo();
    expect(repo.listPanoramas()).toEqual([]);
    repo.close();
  });

  it("rejects empty bytes", async () => {
    await expect(createRepo(new Uint8Array([]))).rejects.toBeInstanceOf(
      RepositoryError,
    );
  });

  it("rejects a valid SQLite file that is not a project database", async () => {
    const SQL = await initSqlJs({ locateFile });
    const foreign = new SQL.Database();
    foreign.run("CREATE TABLE unrelated (id INTEGER)");
    const bytes = foreign.export();
    foreign.close();
    await expect(createRepo(bytes)).rejects.toBeInstanceOf(RepositoryError);
  });

  it("rejects a project file whose panoramas table has wrong columns", async () => {
    const SQL = await initSqlJs({ locateFile });
    const wrong = new SQL.Database();
    wrong.run("CREATE TABLE panoramas (id INTEGER PRIMARY KEY, title TEXT)");
    const bytes = wrong.export();
    wrong.close();
    await expect(createRepo(bytes)).rejects.toBeInstanceOf(RepositoryError);
  });

  it("rejects corrupt bytes", async () => {
    await expect(
      createRepo(new Uint8Array([1, 2, 3, 4])),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("migrates a legacy database missing location_id", async () => {
    // Legacy schema before the location_id column existed.
    const SQL = await initSqlJs({ locateFile });
    const legacy = new SQL.Database();
    legacy.run(
      "CREATE TABLE panoramas (id INTEGER PRIMARY KEY AUTOINCREMENT, filename TEXT, image_data BLOB, lat REAL, lng REAL, heading REAL)",
    );
    legacy.run(
      "INSERT INTO panoramas (filename, image_data, lat, lng, heading) VALUES ('old.jpg', x'0102', 1, 2, 30)",
    );
    const bytes = legacy.export();
    legacy.close();

    const repo = await createRepo(bytes);
    const panos = repo.listPanoramas();
    expect(panos).toHaveLength(1);
    expect(panos[0]?.filename).toBe("old.jpg");
    expect(panos[0]?.locationId).toBeNull();
    expect(panos[0]?.heading).toBe(30);
    repo.close();
  });
});

describe("panorama CRUD", () => {
  it("inserts and lists panoramas with image data round-trip", async () => {
    const repo = await createRepo();
    const id1 = repo.insertPanorama({
      filename: "a.jpg",
      imageData: img("jpeg-a"),
      lat: 39.76,
      lng: -84.19,
      heading: 42,
    });
    const id2 = repo.insertPanorama({
      filename: "b.jpg",
      imageData: img("jpeg-b"),
      lat: 39.77,
      lng: -84.2,
      heading: 0,
    });
    expect(id2).toBeGreaterThan(id1);

    const panos = repo.listPanoramas();
    expect(panos.map((p) => p.filename)).toEqual(["a.jpg", "b.jpg"]);
    expect(panos[0]).toMatchObject({ lat: 39.76, lng: -84.19, heading: 42 });
    expect(repo.getPanorama(id1)?.filename).toBe("a.jpg");
    expect(repo.getImageData(id1)).toEqual(img("jpeg-a"));
    expect(repo.getImageData(9999)).toBeNull();
    expect(repo.getPanorama(9999)).toBeNull();
    repo.close();
  });

  it("adds a panorama at a location without image data (manual add)", async () => {
    const repo = await createRepo();
    const id = repo.insertPanorama({
      filename: "manual.jpg",
      imageData: null,
      lat: 10,
      lng: 20,
      heading: 0,
    });
    expect(repo.getPanorama(id)?.lat).toBe(10);
    expect(repo.getImageData(id)).toBeNull();
    repo.close();
  });

  it("updates heading and reports unknown ids", async () => {
    const repo = await createRepo();
    const id = repo.insertPanorama({
      filename: "a.jpg",
      imageData: null,
      lat: 0,
      lng: 0,
      heading: 0,
    });
    expect(repo.setHeading(id, 271.5)).toBe(true);
    expect(repo.getPanorama(id)?.heading).toBe(271.5);
    expect(repo.setHeading(9999, 10)).toBe(false);
    repo.close();
  });
});

describe("connections", () => {
  it("persists replaced connections and lists them on panoramas", async () => {
    const repo = await createRepo();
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
    repo.replaceConnections(
      new Map([
        [a, [b]],
        [b, [a]],
      ]),
    );
    const panos = repo.listPanoramas();
    expect(panos.find((p) => p.id === a)?.connections).toEqual([b]);
    expect(panos.find((p) => p.id === b)?.connections).toEqual([a]);

    // Replacing again clears previous rows (legacy DELETE-all semantics).
    repo.replaceConnections(new Map([[a, []]]));
    expect(repo.listPanoramas().find((p) => p.id === b)?.connections).toEqual(
      [],
    );
    repo.close();
  });

  it("adds bidirectional manual connections idempotently", async () => {
    const repo = await createRepo();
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
    repo.addBidirectionalConnection(a, b);
    repo.addBidirectionalConnection(a, b);
    expect(repo.getPanorama(a)?.connections).toEqual([b]);
    expect(repo.getPanorama(b)?.connections).toEqual([a]);
    repo.close();
  });
});

describe("locations", () => {
  it("stores locations and links panoramas to them", async () => {
    const repo = await createRepo();
    const locationId = repo.createLocation("Downtown", "City centre");
    expect(repo.listLocations()).toEqual([
      { id: locationId, name: "Downtown", description: "City centre" },
    ]);
    const id = repo.insertPanorama({
      filename: "a.jpg",
      imageData: null,
      lat: 1,
      lng: 2,
      heading: 0,
      locationId,
    });
    expect(repo.getPanorama(id)?.locationId).toBe(locationId);
    repo.close();
  });
});

describe("export", () => {
  it("round-trips through exportBytes -> create", async () => {
    const repo = await createRepo();
    const a = repo.insertPanorama({
      filename: "a.jpg",
      imageData: img("A"),
      lat: 1,
      lng: 2,
      heading: 3,
    });
    const b = repo.insertPanorama({
      filename: "b.jpg",
      imageData: img("B"),
      lat: 4,
      lng: 5,
      heading: 6,
    });
    repo.addBidirectionalConnection(a, b);
    const bytes = repo.exportBytes();
    repo.close();

    const restored = await createRepo(bytes);
    expect(restored.listPanoramas()).toHaveLength(2);
    expect(restored.getImageData(a)).toEqual(img("A"));
    expect(restored.getPanorama(b)?.connections).toEqual([a]);
    restored.close();
  });

  it("exports a project ZIP with database, images, and manifest", async () => {
    const repo = await createRepo();
    const a = repo.insertPanorama({
      filename: "../evil name.jpg",
      imageData: img("A"),
      lat: 1,
      lng: 2,
      heading: 3,
    });
    repo.insertPanorama({
      filename: "noimg.jpg",
      imageData: null,
      lat: 5,
      lng: 6,
      heading: 0,
    });

    const blob = await repo.exportProjectZip("tour.sqlite");
    repo.close();

    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const names = Object.keys(zip.files);
    expect(names).toContain("panoramas.sqlite");
    expect(names).toContain("manifest.json");
    expect(names.some((n) => n.includes(".."))).toBe(false);
    expect(
      names.some((n) => n.startsWith("images/") && n.includes("evil")),
    ).toBe(true);
    // Panorama without image data produces no image entry.
    expect(
      names.filter((n) => n.startsWith("images/") && !zip.files[n]?.dir),
    ).toHaveLength(1);

    const manifest = JSON.parse(
      await zip.file("manifest.json")!.async("string"),
    ) as { sqlite: string; panoramas: Array<Record<string, unknown>> };
    expect(manifest.sqlite).toBe("panoramas.sqlite");
    expect(manifest.panoramas).toHaveLength(2);
    expect(manifest.panoramas[0]).toMatchObject({
      id: a,
      filename: "../evil name.jpg",
      connections: [],
    });
  });

  it("round-trips export -> ZIP import", async () => {
    const repo = await createRepo();
    const a = repo.insertPanorama({
      filename: "a.jpg",
      imageData: img("A"),
      lat: 1,
      lng: 2,
      heading: 3,
    });
    const b = repo.insertPanorama({
      filename: "b.jpg",
      imageData: img("B"),
      lat: 4,
      lng: 5,
      heading: 6,
    });
    repo.addBidirectionalConnection(a, b);
    const zipBlob = await repo.exportProjectZip("tour.sqlite");
    repo.close();

    const restored = await PanoramaRepository.importProjectZip(zipBlob);
    expect(restored.listPanoramas()).toHaveLength(2);
    expect(restored.getImageData(a)).toEqual(img("A"));
    expect(restored.getPanorama(b)?.connections).toEqual([a]);
    restored.close();
  });

  it("rejects a ZIP without a database entry", async () => {
    const zip = new JSZip();
    zip.file("readme.txt", "hello");
    const blob = await zip.generateAsync({ type: "blob" });
    await expect(
      PanoramaRepository.importProjectZip(blob),
    ).rejects.toBeInstanceOf(RepositoryError);
  });
});
