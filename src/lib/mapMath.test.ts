import { describe, expect, it } from "vitest";
import {
  buildConnectionLines,
  firstValidPanorama,
  heatmapPoints,
  markerState,
  validPanoramas,
} from "@/lib/mapMath";
import { makePanorama } from "@/lib/testFixtures";

describe("markerState", () => {
  it("marks the current panorama", () => {
    expect(markerState(makePanorama(1, 0, 0, [2]), true)).toBe("current");
  });

  it("marks connection-less panoramas as unlinked (legacy red)", () => {
    expect(markerState(makePanorama(1, 0, 0, []), false)).toBe("unlinked");
  });

  it("marks linked non-current panoramas as default", () => {
    expect(markerState(makePanorama(1, 0, 0, [2]), false)).toBe("default");
  });

  it("current wins over unlinked", () => {
    expect(markerState(makePanorama(1, 0, 0, []), true)).toBe("current");
  });
});

describe("validPanoramas / firstValidPanorama", () => {
  it("filters out invalid coordinates", () => {
    const panos = [
      makePanorama(1, NaN, 0),
      makePanorama(2, 10, 20),
      makePanorama(3, 91, 0),
    ];
    expect(validPanoramas(panos).map((p) => p.id)).toEqual([2]);
    expect(firstValidPanorama(panos)?.id).toBe(2);
  });

  it("returns undefined when none are valid", () => {
    expect(firstValidPanorama([makePanorama(1, NaN, NaN)])).toBeUndefined();
    expect(firstValidPanorama([])).toBeUndefined();
  });
});

describe("buildConnectionLines", () => {
  it("deduplicates bidirectional connections into one line", () => {
    const panos = [makePanorama(1, 0, 0, [2]), makePanorama(2, 0, 0.001, [1])];
    const lines = buildConnectionLines(panos);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ fromId: 1, toId: 2 });
    expect(lines[0]?.points).toEqual([
      { lat: 0, lng: 0 },
      { lat: 0, lng: 0.001 },
    ]);
  });

  it("skips dangling, self, and invalid-coordinate connections", () => {
    const panos = [
      makePanorama(1, 0, 0, [99, 1, 2]),
      makePanorama(2, NaN, 0),
      makePanorama(3, 0, 0.002, []),
    ];
    expect(buildConnectionLines(panos)).toEqual([]);
  });

  it("sorts lines deterministically by endpoint ids", () => {
    const panos = [
      makePanorama(3, 0, 0.002, [1]),
      makePanorama(1, 0, 0, [2, 3]),
      makePanorama(2, 0, 0.001, []),
    ];
    expect(buildConnectionLines(panos).map((l) => [l.fromId, l.toId])).toEqual([
      [1, 2],
      [1, 3],
    ]);
  });
});

describe("heatmapPoints", () => {
  it("gives the current panorama full intensity and others 0.2 (legacy)", () => {
    const panos = [makePanorama(1, 10, 20), makePanorama(2, 30, 40)];
    expect(heatmapPoints(panos, 2)).toEqual([
      [10, 20, 0.2],
      [30, 40, 1.0],
    ]);
  });

  it("skips invalid coordinates and handles no current panorama", () => {
    const panos = [makePanorama(1, NaN, 0), makePanorama(2, 1, 2)];
    expect(heatmapPoints(panos, null)).toEqual([[1, 2, 0.2]]);
  });
});
