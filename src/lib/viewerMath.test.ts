import { describe, expect, it } from "vitest";
import {
  applyDrag,
  clampFov,
  clampLat,
  closestByCardinal,
  findNextPanoramaInView,
  signedRelativeBearing,
  skipLevelForClickY,
} from "@/lib/viewerMath";
import { makePanorama } from "@/lib/testFixtures";

describe("clampLat / clampFov", () => {
  it("clamps latitude to [-85, 85]", () => {
    expect(clampLat(90)).toBe(85);
    expect(clampLat(-90)).toBe(-85);
    expect(clampLat(10)).toBe(10);
  });

  it("clamps FOV to [30, 90]", () => {
    expect(clampFov(10)).toBe(30);
    expect(clampFov(120)).toBe(90);
    expect(clampFov(75)).toBe(75);
  });
});

describe("applyDrag (legacy pointer math)", () => {
  it("moves lon opposite to horizontal drag and lat with vertical drag", () => {
    // Legacy: lon = (startX - x) * 0.1 + startLon; lat = (y - startY) * 0.1 + startLat
    expect(applyDrag({ lon: 100, lat: 0 }, { dx: -50, dy: 0 })).toEqual({
      lon: 105,
      lat: 0,
    });
    expect(applyDrag({ lon: 100, lat: 0 }, { dx: 50, dy: 0 })).toEqual({
      lon: 95,
      lat: 0,
    });
    expect(applyDrag({ lon: 100, lat: 0 }, { dx: 0, dy: 30 })).toEqual({
      lon: 100,
      lat: 3,
    });
  });

  it("wraps lon into [0, 360) and clamps lat", () => {
    expect(applyDrag({ lon: 359, lat: 84 }, { dx: -50, dy: 100 })).toEqual({
      lon: 4,
      lat: 85,
    });
  });

  it("honours a custom sensitivity", () => {
    expect(applyDrag({ lon: 0, lat: 0 }, { dx: -100, dy: 0 }, 0.05).lon).toBe(
      5,
    );
  });
});

describe("signedRelativeBearing", () => {
  it("returns the signed smallest turn from current lon to target bearing", () => {
    expect(signedRelativeBearing(90, 0)).toBe(90);
    expect(signedRelativeBearing(270, 0)).toBe(-90);
    expect(signedRelativeBearing(10, 350)).toBe(20);
    expect(signedRelativeBearing(350, 10)).toBe(-20);
    expect(signedRelativeBearing(180, 0)).toBe(-180);
    expect(signedRelativeBearing(0, 0)).toBe(0);
  });
});

describe("skipLevelForClickY (legacy double-click zones)", () => {
  it("maps screen-Y ratio to skip levels 5 / 3 / 1", () => {
    expect(skipLevelForClickY(0.1)).toBe(5);
    expect(skipLevelForClickY(0.29)).toBe(5);
    expect(skipLevelForClickY(0.3)).toBe(3);
    expect(skipLevelForClickY(0.59)).toBe(3);
    expect(skipLevelForClickY(0.6)).toBe(1);
    expect(skipLevelForClickY(0.9)).toBe(1);
  });
});

describe("closestByCardinal", () => {
  it("keeps only the closest connection per cardinal direction", () => {
    const result = closestByCardinal([
      { panoramaId: 2, bearing: 95, distance: 30 },
      { panoramaId: 3, bearing: 80, distance: 10 },
      { panoramaId: 4, bearing: 270, distance: 20 },
    ]);
    expect(result.get("E")?.panoramaId).toBe(3);
    expect(result.get("W")?.panoramaId).toBe(4);
    expect(result.size).toBe(2);
  });

  it("skips non-finite bearings", () => {
    const result = closestByCardinal([
      { panoramaId: 2, bearing: NaN, distance: 10 },
    ]);
    expect(result.size).toBe(0);
  });
});

describe("findNextPanoramaInView", () => {
  const current = makePanorama(1, 0, 0);
  // Along the equator: east is bearing 90 from origin.
  const eastNear = makePanorama(2, 0, 0.0002); // ~22 m
  const eastFar = makePanorama(3, 0, 0.0004); // ~44 m
  const eastFarther = makePanorama(4, 0, 0.0006); // ~67 m
  const northNear = makePanorama(5, 0.0002, 0);
  const southWest = makePanorama(7, -0.0002, -0.0002); // bearing ~225°: outside an east-facing ±90° window
  const tooFar = makePanorama(6, 0, 0.002); // ~222 m > 150 m search cap
  const all = [current, eastNear, eastFar, eastFarther, southWest, tooFar];

  it("finds the nearest panorama in the view direction for a bottom click (skip 1)", () => {
    const found = findNextPanoramaInView({
      panoramas: all,
      currentPanorama: current,
      lon: 90,
      clickYRatio: 0.9,
    });
    expect(found?.panorama.id).toBe(2);
    expect(found?.skipLevel).toBe(1);
  });

  it("skips ahead for top-zone clicks, clamped to available candidates", () => {
    const found = findNextPanoramaInView({
      panoramas: all,
      currentPanorama: current,
      lon: 90,
      clickYRatio: 0.1, // wants skip 5, only 3 east candidates in view
    });
    expect(found?.panorama.id).toBe(4);
    expect(found?.skipLevel).toBe(3);
  });

  it("returns null when nothing eligible is in view", () => {
    const found = findNextPanoramaInView({
      panoramas: [current, northNear], // due north only
      currentPanorama: current,
      lon: 180, // facing south: north is 180° away, outside the window
      clickYRatio: 0.9,
    });
    expect(found).toBeNull();
  });

  it("includes candidates exactly at the ±90° bearing boundary (legacy)", () => {
    const found = findNextPanoramaInView({
      panoramas: [current, eastNear],
      currentPanorama: current,
      lon: 180, // east is exactly 90° from south-facing
      clickYRatio: 0.9,
    });
    expect(found?.panorama.id).toBe(2);
    expect(found?.bearingDiffDeg).toBeCloseTo(90, 6);
  });

  it("excludes the current panorama and panoramas beyond the distance cap", () => {
    const found = findNextPanoramaInView({
      panoramas: [current, tooFar],
      currentPanorama: current,
      lon: 90,
      clickYRatio: 0.9,
    });
    expect(found).toBeNull();
  });

  it("returns null for a current panorama without valid coordinates", () => {
    const invalid = makePanorama(9, NaN, 0);
    expect(
      findNextPanoramaInView({
        panoramas: [invalid, eastNear],
        currentPanorama: invalid,
        lon: 90,
        clickYRatio: 0.9,
      }),
    ).toBeNull();
  });
});
