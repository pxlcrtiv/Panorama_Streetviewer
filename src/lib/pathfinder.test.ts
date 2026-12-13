import { describe, expect, it } from "vitest";
import { buildNavigationGraph, findShortestPath } from "@/lib/pathfinder";
import type { Panorama } from "@/lib/types";

function pano(
  id: number,
  lat: number,
  lng: number,
  connections: number[] = [],
): Panorama {
  return {
    id,
    filename: `p${id}.jpg`,
    lat,
    lng,
    heading: 0,
    locationId: null,
    connections,
  };
}

describe("buildNavigationGraph", () => {
  it("creates a node per panorama and weighted edges from connections", () => {
    const panoramas = [
      pano(1, 0, 0, [2]),
      pano(2, 0, 0.001, [1, 3]),
      pano(3, 0, 0.002, [2]),
    ];
    const graph = buildNavigationGraph(panoramas);
    expect([...graph.keys()].sort()).toEqual([1, 2, 3]);
    // 0.001 degree at the equator ~= 111.19 m
    expect(graph.get(1)?.get(2)).toBeCloseTo(111.19, 1);
    expect(graph.get(3)?.has(1)).toBe(false);
  });

  it("skips connections to missing panoramas, self-loops, and invalid coordinates", () => {
    const panoramas = [pano(1, 0, 0, [99, 1, 2]), pano(2, NaN, 0.001, [])];
    const graph = buildNavigationGraph(panoramas);
    expect(graph.get(1)?.size).toBe(0);
    expect(graph.get(2)?.size).toBe(0);
  });
});

describe("findShortestPath", () => {
  it("returns the straight line path", () => {
    const panoramas = [
      pano(1, 0, 0, [2]),
      pano(2, 0, 0.001, [1, 3]),
      pano(3, 0, 0.002, [2]),
    ];
    const graph = buildNavigationGraph(panoramas);
    expect(findShortestPath(graph, 1, 3)).toEqual([1, 2, 3]);
  });

  it("prefers the shorter of two routes", () => {
    // Direct-ish northern route 1-2-4 (short hops) vs southern detour 1-3-5-4 (long hops).
    const panoramas = [
      pano(1, 0, 0, [2, 3]),
      pano(2, 0.001, 0.001, [1, 4]),
      pano(3, -0.005, 0.005, [1, 5]),
      pano(4, 0.001, 0.002, [2, 5]),
      pano(5, -0.005, 0.002, [3, 4]),
    ];
    const graph = buildNavigationGraph(panoramas);
    expect(findShortestPath(graph, 1, 4)).toEqual([1, 2, 4]);
  });

  it("returns [start] when start equals end", () => {
    const graph = buildNavigationGraph([pano(1, 0, 0, [])]);
    expect(findShortestPath(graph, 1, 1)).toEqual([1]);
  });

  it("returns [] when unreachable or a node is missing", () => {
    const graph = buildNavigationGraph([
      pano(1, 0, 0, []),
      pano(2, 0, 0.001, []),
    ]);
    expect(findShortestPath(graph, 1, 2)).toEqual([]);
    expect(findShortestPath(graph, 1, 99)).toEqual([]);
    expect(findShortestPath(graph, 99, 1)).toEqual([]);
  });
});
