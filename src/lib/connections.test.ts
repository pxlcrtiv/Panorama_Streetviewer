import { describe, expect, it } from "vitest";
import { computeAutoConnections } from "@/lib/connections";
import { makePanorama as pano } from "@/lib/testFixtures";

describe("computeAutoConnections", () => {
  it("always connects the closest neighbour within 50 m", () => {
    const panoramas = [pano(1, 0, 0), pano(2, 0, 0.00009)]; // ~10 m east
    const result = computeAutoConnections(panoramas);
    expect(result.get(1)).toEqual([2]);
    expect(result.get(2)).toEqual([1]);
  });

  it("adds angularly unique neighbours (>=90 deg separation), closest first", () => {
    const panoramas = [
      pano(1, 0, 0),
      pano(2, 0, 0.00009), // east, ~10 m — closest
      pano(3, 0.00018, 0), // north, ~20 m — bearing diff 90 from east
      pano(4, 0, -0.00027), // west, ~30 m — bearing diff 180 from east
      pano(5, 0.00036, 0), // north, ~40 m — same bearing as 3, excluded
      pano(6, 0.001, 0), // north, ~111 m — beyond 50 m, excluded
    ];
    const result = computeAutoConnections(panoramas);
    expect(result.get(1)).toEqual([2, 3, 4]);
  });

  it("excludes a second neighbour in nearly the same direction as the closest", () => {
    const panoramas = [
      pano(1, 0, 0),
      pano(2, 0, 0.00009), // east ~10 m
      pano(3, 0.00001, 0.00018), // east-northeast ~20 m, bearing ~3 deg off east
    ];
    const result = computeAutoConnections(panoramas);
    expect(result.get(1)).toEqual([2]);
  });

  it("gives a panorama with invalid coordinates no connections", () => {
    const panoramas = [pano(1, NaN, 0), pano(2, 0, 0.00009)];
    const result = computeAutoConnections(panoramas);
    expect(result.get(1)).toEqual([]);
    // The valid panorama still does not connect to the invalid one.
    expect(result.get(2)).toEqual([]);
  });

  it("honours custom max distance and angle threshold", () => {
    const panoramas = [
      pano(1, 0, 0),
      pano(2, 0, 0.00009), // east ~10 m
      pano(3, 0.00018, 0), // north ~20 m
    ];
    expect(
      computeAutoConnections(panoramas, { maxDistanceM: 15 }).get(1),
    ).toEqual([2]);
    expect(
      computeAutoConnections(panoramas, { angleThresholdDeg: 91 }).get(1),
    ).toEqual([2]);
    expect(
      computeAutoConnections(panoramas, { angleThresholdDeg: 90 }).get(1),
    ).toEqual([2, 3]);
  });

  it("applies the 50 m cutoff (49.9 m connects, 50.1 m does not)", () => {
    // Metres per degree of longitude at the equator: 6371000 * pi / 180.
    const metresPerDegree = 111194.92664455874;
    const inside = [pano(1, 0, 0), pano(2, 0, 49.9 / metresPerDegree)];
    expect(computeAutoConnections(inside).get(1)).toEqual([2]);
    const outside = [pano(1, 0, 0), pano(2, 0, 50.1 / metresPerDegree)];
    expect(computeAutoConnections(outside).get(1)).toEqual([]);
  });

  it("returns an entry for every panorama, empty for a lone panorama", () => {
    const result = computeAutoConnections([pano(7, 10, 20)]);
    expect(result.get(7)).toEqual([]);
    expect(computeAutoConnections([]).size).toBe(0);
  });
});
