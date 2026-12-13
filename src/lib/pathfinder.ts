/**
 * Navigation graph + Dijkstra shortest path over Panorama Connections.
 * Pure: callers supply panoramas, nothing is read from globals (legacy
 * pathfinder.js imported the mutable `panoramas` array from viewer.js).
 */
import { haversineDistanceMeters, isValidLatLng } from "@/lib/geo";
import type { PanoramaNode } from "@/lib/types";

/** Adjacency list: node id -> (neighbour id -> distance in metres). */
export type NavigationGraph = Map<number, Map<number, number>>;

/**
 * Builds the weighted graph from each Panorama's Connection ids.
 * Edges to missing panoramas, self-loops, and edges touching invalid
 * coordinates are skipped (legacy silently produced Infinity/NaN weights).
 */
export function buildNavigationGraph(
  panoramas: readonly PanoramaNode[],
): NavigationGraph {
  const byId = new Map(panoramas.map((p) => [p.id, p]));
  const graph: NavigationGraph = new Map();

  for (const pano of panoramas) {
    graph.set(pano.id, new Map());
  }

  for (const pano of panoramas) {
    if (!isValidLatLng(pano.lat, pano.lng)) continue;
    const edges = graph.get(pano.id);
    if (!edges) continue;
    for (const connId of pano.connections) {
      if (connId === pano.id) continue;
      const target = byId.get(connId);
      if (!target || !isValidLatLng(target.lat, target.lng)) continue;
      const distance = haversineDistanceMeters(pano, target);
      if (Number.isFinite(distance)) {
        edges.set(connId, distance);
      }
    }
  }

  return graph;
}

/**
 * Dijkstra shortest path from `startId` to `endId` (inclusive, in order).
 * Returns [] when either node is absent from the graph or no path exists,
 * and [startId] when start equals end. Ties keep the first route found.
 *
 * O(V^2) min-scan is fine for tour-sized graphs (hundreds of nodes); swap
 * for a binary heap if project sizes grow past a few thousand panoramas.
 */
export function findShortestPath(
  graph: NavigationGraph,
  startId: number,
  endId: number,
): number[] {
  if (!graph.has(startId) || !graph.has(endId)) return [];
  if (startId === endId) return [startId];

  const distances = new Map<number, number>();
  const previous = new Map<number, number | null>();
  const unvisited = new Set<number>(graph.keys());
  for (const id of graph.keys()) {
    distances.set(id, Infinity);
    previous.set(id, null);
  }
  distances.set(startId, 0);

  while (unvisited.size > 0) {
    let minNode: number | null = null;
    let minDistance = Infinity;
    for (const node of unvisited) {
      const d = distances.get(node) ?? Infinity;
      if (d < minDistance) {
        minDistance = d;
        minNode = node;
      }
    }
    if (minNode === null || minDistance === Infinity) break;
    if (minNode === endId) break;
    unvisited.delete(minNode);

    for (const [neighbour, weight] of graph.get(minNode) ?? []) {
      if (!unvisited.has(neighbour)) continue;
      const alt = minDistance + weight;
      if (alt < (distances.get(neighbour) ?? Infinity)) {
        distances.set(neighbour, alt);
        previous.set(neighbour, minNode);
      }
    }
  }

  if ((distances.get(endId) ?? Infinity) === Infinity) return [];

  const path: number[] = [];
  let current: number | null = endId;
  while (current !== null) {
    path.unshift(current);
    current = previous.get(current) ?? null;
  }
  return path[0] === startId ? path : [];
}
