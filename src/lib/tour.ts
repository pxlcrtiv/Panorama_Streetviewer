/**
 * Guided-tour state machine (pure).
 *
 * Legacy tour logic lived inside viewer.js `loadPanorama`/`startTour` with
 * DOM side effects. Extracted here as pure transitions over an immutable
 * TourState; the store applies them and performs the side effects
 * (loading panoramas, logging); the shell orients the camera.
 */
import { buildNavigationGraph, findShortestPath } from "@/lib/pathfinder";
import type { PanoramaWithConnections } from "@/lib/types";

export interface TourState {
  active: boolean;
  /** Panorama ids from start to destination, inclusive. */
  path: number[];
  /** Index into `path` of the panorama the user is currently on. */
  index: number;
  destinationId: number | null;
}

export const INACTIVE_TOUR: TourState = Object.freeze({
  active: false,
  path: Object.freeze([]) as unknown as number[],
  index: 0,
  destinationId: null,
});

/**
 * Start a tour from `fromId` to `destinationId` along the shortest path.
 * Returns null when no route exists or start equals destination.
 */
export function startTour(
  panoramas: readonly PanoramaWithConnections[],
  fromId: number,
  destinationId: number,
): TourState | null {
  if (fromId === destinationId) return null;
  const graph = buildNavigationGraph(panoramas);
  const path = findShortestPath(graph, fromId, destinationId);
  if (path.length < 2) return null;
  return { active: true, path, index: 0, destinationId };
}

export interface TourArrival {
  tour: TourState;
  completed: boolean;
  wentOffPath: boolean;
}

/**
 * Apply "the user arrived at panorama X" (legacy loadPanorama tour hooks):
 * arriving at the next step advances; arriving at the destination
 * completes; arriving anywhere else stops the tour (off-path).
 */
export function advanceTourOnArrival(
  tour: TourState,
  arrivedId: number,
): TourArrival {
  if (!tour.active) {
    return { tour, completed: false, wentOffPath: false };
  }
  const currentId = tour.path[tour.index];
  if (arrivedId === currentId) {
    return { tour, completed: false, wentOffPath: false };
  }
  const nextId = tour.path[tour.index + 1];
  if (arrivedId === nextId) {
    const index = tour.index + 1;
    const completed = index >= tour.path.length - 1;
    return {
      tour: completed ? { ...tour, active: false, index } : { ...tour, index },
      completed,
      wentOffPath: false,
    };
  }
  return {
    tour: { ...tour, active: false },
    completed: false,
    wentOffPath: true,
  };
}

export function nextTourStepId(tour: TourState): number | null {
  if (!tour.active) return null;
  return tour.path[tour.index + 1] ?? null;
}
