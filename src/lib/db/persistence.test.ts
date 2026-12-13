import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearPersistedProject,
  loadPersistedProject,
  savePersistedProject,
} from "@/lib/db/persistence";

afterEach(async () => {
  vi.unstubAllGlobals();
  await clearPersistedProject();
});

describe("IndexedDB project persistence", () => {
  it("returns null when nothing is stored", async () => {
    await expect(loadPersistedProject()).resolves.toBeNull();
  });

  it("round-trips filename and bytes", async () => {
    const bytes = new Uint8Array([9, 8, 7, 6]);
    await savePersistedProject({ filename: "tour.sqlite", bytes });
    const loaded = await loadPersistedProject();
    expect(loaded?.filename).toBe("tour.sqlite");
    expect(loaded?.bytes).toEqual(bytes);
    expect(typeof loaded?.savedAt).toBe("number");
  });

  it("overwrites the previous project", async () => {
    await savePersistedProject({
      filename: "one.sqlite",
      bytes: new Uint8Array([1]),
    });
    await savePersistedProject({
      filename: "two.sqlite",
      bytes: new Uint8Array([2]),
    });
    const loaded = await loadPersistedProject();
    expect(loaded?.filename).toBe("two.sqlite");
    expect(loaded?.bytes).toEqual(new Uint8Array([2]));
  });

  it("clears the stored project", async () => {
    await savePersistedProject({
      filename: "tour.sqlite",
      bytes: new Uint8Array([1]),
    });
    await clearPersistedProject();
    await expect(loadPersistedProject()).resolves.toBeNull();
  });

  it("no-ops gracefully when IndexedDB is unavailable", async () => {
    vi.stubGlobal("indexedDB", undefined);
    await expect(
      savePersistedProject({
        filename: "x.sqlite",
        bytes: new Uint8Array([1]),
      }),
    ).resolves.toBeUndefined();
    await expect(loadPersistedProject()).resolves.toBeNull();
    await expect(clearPersistedProject()).resolves.toBeUndefined();
  });
});
