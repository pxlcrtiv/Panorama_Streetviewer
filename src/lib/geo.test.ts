import { describe, expect, it } from "vitest";
import {
  cardinalDirection,
  haversineDistanceMeters,
  initialBearingDegrees,
  isValidLatLng,
  normalizeDegrees,
  smallestAngleDifferenceDegrees,
} from "@/lib/geo";

describe("haversineDistanceMeters", () => {
  it("is zero for identical points", () => {
    expect(
      haversineDistanceMeters(
        { lat: 39.76, lng: -84.19 },
        { lat: 39.76, lng: -84.19 },
      ),
    ).toBe(0);
  });

  it("matches the known equatorial degree length (R = 6371 km)", () => {
    // 1 degree of longitude at the equator = R * pi / 180 metres.
    const d = haversineDistanceMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 1 });
    expect(d).toBeCloseTo(111194.9266, 3);
  });

  it("is symmetric", () => {
    const a = { lat: 51.5074, lng: -0.1278 };
    const b = { lat: 40.7128, lng: -74.006 };
    expect(haversineDistanceMeters(a, b)).toBeCloseTo(
      haversineDistanceMeters(b, a),
      6,
    );
  });

  it("returns NaN for non-finite input", () => {
    expect(
      Number.isNaN(
        haversineDistanceMeters({ lat: NaN, lng: 0 }, { lat: 0, lng: 0 }),
      ),
    ).toBe(true);
    expect(
      Number.isNaN(
        haversineDistanceMeters({ lat: 0, lng: Infinity }, { lat: 0, lng: 0 }),
      ),
    ).toBe(true);
  });
});

describe("initialBearingDegrees", () => {
  const origin = { lat: 0, lng: 0 };

  it("points north/east/south/west correctly", () => {
    expect(initialBearingDegrees(origin, { lat: 1, lng: 0 })).toBeCloseTo(0, 9);
    expect(initialBearingDegrees(origin, { lat: 0, lng: 1 })).toBeCloseTo(
      90,
      9,
    );
    expect(initialBearingDegrees(origin, { lat: -1, lng: 0 })).toBeCloseTo(
      180,
      9,
    );
    expect(initialBearingDegrees(origin, { lat: 0, lng: -1 })).toBeCloseTo(
      270,
      9,
    );
  });

  it("always returns a value in [0, 360)", () => {
    const bearing = initialBearingDegrees(
      { lat: 39.76, lng: -84.19 },
      { lat: 41, lng: -87 },
    );
    expect(bearing).toBeGreaterThanOrEqual(0);
    expect(bearing).toBeLessThan(360);
  });

  it("returns NaN for non-finite input", () => {
    expect(
      Number.isNaN(initialBearingDegrees({ lat: NaN, lng: 0 }, origin)),
    ).toBe(true);
  });
});

describe("normalizeDegrees", () => {
  it("wraps into [0, 360)", () => {
    expect(normalizeDegrees(0)).toBe(0);
    expect(normalizeDegrees(360)).toBe(0);
    expect(normalizeDegrees(725)).toBe(5);
    expect(normalizeDegrees(-10)).toBe(350);
    expect(normalizeDegrees(-360)).toBe(0);
  });

  it("returns NaN for non-finite input", () => {
    expect(Number.isNaN(normalizeDegrees(NaN))).toBe(true);
    expect(Number.isNaN(normalizeDegrees(Infinity))).toBe(true);
  });
});

describe("smallestAngleDifferenceDegrees", () => {
  it("handles wrap-around", () => {
    expect(smallestAngleDifferenceDegrees(350, 10)).toBe(20);
    expect(smallestAngleDifferenceDegrees(10, 350)).toBe(20);
    expect(smallestAngleDifferenceDegrees(0, 180)).toBe(180);
    expect(smallestAngleDifferenceDegrees(45, 45)).toBe(0);
    expect(smallestAngleDifferenceDegrees(90, 270)).toBe(180);
    expect(smallestAngleDifferenceDegrees(-10, 350)).toBe(0);
    expect(smallestAngleDifferenceDegrees(370, 10)).toBe(0);
  });

  it("returns NaN for non-finite input", () => {
    expect(Number.isNaN(smallestAngleDifferenceDegrees(NaN, 0))).toBe(true);
  });
});

describe("cardinalDirection", () => {
  it("maps 8-point sectors including the wrap at north", () => {
    expect(cardinalDirection(0)).toBe("N");
    expect(cardinalDirection(22.4)).toBe("N");
    expect(cardinalDirection(22.6)).toBe("NE");
    expect(cardinalDirection(22.5)).toBe("NE"); // boundary belongs to next sector
    expect(cardinalDirection(90)).toBe("E");
    expect(cardinalDirection(135)).toBe("SE");
    expect(cardinalDirection(225)).toBe("SW");
    expect(cardinalDirection(337.5)).toBe("N");
    expect(cardinalDirection(180)).toBe("S");
    expect(cardinalDirection(270)).toBe("W");
    expect(cardinalDirection(337.4)).toBe("NW");
    expect(cardinalDirection(337.6)).toBe("N");
    expect(cardinalDirection(360)).toBe("N");
    expect(cardinalDirection(-10)).toBe("N");
  });

  it("maps 16-point sectors when requested", () => {
    expect(cardinalDirection(20, 16)).toBe("NNE");
    expect(cardinalDirection(110, 16)).toBe("ESE");
    expect(cardinalDirection(200, 16)).toBe("SSW");
  });

  it("returns null for non-finite bearings", () => {
    expect(cardinalDirection(NaN)).toBeNull();
    expect(cardinalDirection(Infinity)).toBeNull();
  });
});

describe("isValidLatLng", () => {
  it("accepts in-range finite coordinates", () => {
    expect(isValidLatLng({ lat: 0, lng: 0 })).toBe(true);
    expect(isValidLatLng({ lat: 90, lng: 180 })).toBe(true);
    expect(isValidLatLng({ lat: -90, lng: -180 })).toBe(true);
  });

  it("rejects out-of-range and non-finite coordinates", () => {
    expect(isValidLatLng({ lat: 90.0001, lng: 0 })).toBe(false);
    expect(isValidLatLng({ lat: 0, lng: 180.0001 })).toBe(false);
    expect(isValidLatLng({ lat: NaN, lng: 0 })).toBe(false);
    expect(isValidLatLng({ lat: 0, lng: Infinity })).toBe(false);
  });
});
