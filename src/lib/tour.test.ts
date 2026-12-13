import { describe, expect, it } from "vitest";
import {
  advanceTourOnArrival,
  INACTIVE_TOUR,
  nextTourStepId,
  startTour,
} from "@/lib/tour";
import { makePanorama } from "@/lib/testFixtures";

// Chain 1 - 2 - 3 along the equator, plus isolated 4.
const panoramas = [
  makePanorama(1, 0, 0, [2]),
  makePanorama(2, 0, 0.001, [1, 3]),
  makePanorama(3, 0, 0.002, [2]),
  makePanorama(4, 0, 0.01, []),
];

describe("startTour", () => {
  it("builds a tour along the shortest path", () => {
    const tour = startTour(panoramas, 1, 3);
    expect(tour).toEqual({
      active: true,
      path: [1, 2, 3],
      index: 0,
      destinationId: 3,
    });
  });

  it("returns null when no path exists", () => {
    expect(startTour(panoramas, 1, 4)).toBeNull();
    expect(startTour(panoramas, 1, 99)).toBeNull();
  });

  it("returns null when start equals destination", () => {
    expect(startTour(panoramas, 2, 2)).toBeNull();
  });
});

describe("advanceTourOnArrival", () => {
  const tour = { active: true, path: [1, 2, 3], index: 0, destinationId: 3 };

  it("advances when arriving at the next step", () => {
    const result = advanceTourOnArrival(tour, 2);
    expect(result.tour.index).toBe(1);
    expect(result.tour.active).toBe(true);
    expect(result.completed).toBe(false);
    expect(result.wentOffPath).toBe(false);
  });

  it("completes on arrival at the destination", () => {
    const result = advanceTourOnArrival({ ...tour, index: 1 }, 3);
    expect(result.completed).toBe(true);
    expect(result.tour.active).toBe(false);
  });

  it("stays put when arriving at the current step again", () => {
    const result = advanceTourOnArrival(tour, 1);
    expect(result.tour).toEqual(tour);
    expect(result.completed).toBe(false);
    expect(result.wentOffPath).toBe(false);
  });

  it("stops the tour when navigating off-path (legacy behaviour)", () => {
    const result = advanceTourOnArrival(tour, 4);
    expect(result.wentOffPath).toBe(true);
    expect(result.tour.active).toBe(false);
    expect(result.completed).toBe(false);
  });

  it("ignores arrivals when the tour is inactive", () => {
    const result = advanceTourOnArrival(INACTIVE_TOUR, 2);
    expect(result.tour).toEqual(INACTIVE_TOUR);
    expect(result.completed).toBe(false);
    expect(result.wentOffPath).toBe(false);
  });
});

describe("nextTourStepId", () => {
  it("returns the upcoming panorama id while touring", () => {
    expect(
      nextTourStepId({
        active: true,
        path: [1, 2, 3],
        index: 0,
        destinationId: 3,
      }),
    ).toBe(2);
    expect(
      nextTourStepId({
        active: true,
        path: [1, 2, 3],
        index: 1,
        destinationId: 3,
      }),
    ).toBe(3);
  });

  it("returns null when inactive or at the final step", () => {
    expect(nextTourStepId(INACTIVE_TOUR)).toBeNull();
    expect(
      nextTourStepId({
        active: true,
        path: [1, 2, 3],
        index: 2,
        destinationId: 3,
      }),
    ).toBeNull();
  });
});
