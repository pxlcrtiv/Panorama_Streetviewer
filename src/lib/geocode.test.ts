import { describe, expect, it, vi } from "vitest";
import { createReverseGeocoder, formatAddress } from "@/lib/geocode";
import type { NominatimReverseResult } from "@/lib/geocode";

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

function makeGeocoder(fetchFn: (url: string) => Promise<Response>) {
  const delays: number[] = [];
  const geocoder = createReverseGeocoder({
    baseUrl: "https://nominatim.test/reverse",
    fetchFn: (url) => fetchFn(String(url)),
    minIntervalMs: 1000,
    sleep: (ms) => {
      delays.push(ms);
      return Promise.resolve();
    },
  });
  return { geocoder, delays };
}

const sample: NominatimReverseResult = {
  display_name: "123 Main Street, Springfield, Illinois, United States",
  address: {
    house_number: "123",
    road: "Main Street",
    city: "Springfield",
    state: "Illinois",
    country: "United States",
  },
};

describe("reverseGeocode (queued client)", () => {
  it("returns the parsed result and builds the expected URL", async () => {
    const seen: string[] = [];
    const { geocoder } = makeGeocoder(async (url) => {
      seen.push(url);
      return jsonResponse(sample);
    });
    const result = await geocoder.reverseGeocode(39.76, -84.19);
    expect(result?.displayName).toBe(sample.display_name);
    expect(result?.address?.road).toBe("Main Street");
    expect(seen[0]).toContain("lat=39.76");
    expect(seen[0]).toContain("lng=-84.19");
  });

  it("resolves null without a request for invalid coordinates", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(sample));
    const { geocoder } = makeGeocoder(fetchFn);
    await expect(geocoder.reverseGeocode(NaN, 0)).resolves.toBeNull();
    await expect(geocoder.reverseGeocode(91, 0)).resolves.toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("resolves null when the payload has no display_name", async () => {
    const { geocoder } = makeGeocoder(async () => jsonResponse({}));
    await expect(geocoder.reverseGeocode(0, 0)).resolves.toBeNull();
  });

  it("retries on 429 then succeeds", async () => {
    let calls = 0;
    const { geocoder, delays } = makeGeocoder(async () => {
      calls += 1;
      return calls === 1
        ? new Response("rate limited", { status: 429 })
        : jsonResponse(sample);
    });
    const result = await geocoder.reverseGeocode(1, 2);
    expect(result?.displayName).toBe(sample.display_name);
    expect(calls).toBe(2);
    expect(delays.length).toBeGreaterThanOrEqual(1);
  });

  it("rejects with GeocodeError after exhausting retries on 5xx", async () => {
    let calls = 0;
    const { geocoder } = makeGeocoder(async () => {
      calls += 1;
      return new Response("boom", { status: 503 });
    });
    await expect(geocoder.reverseGeocode(1, 2)).rejects.toThrow(
      /reverse geocoding failed/i,
    );
    expect(calls).toBeGreaterThan(1);
  });

  it("caches results per rounded coordinate (second call: no fetch)", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(sample));
    const { geocoder } = makeGeocoder(fetchFn);
    await geocoder.reverseGeocode(39.760001, -84.190001);
    await geocoder.reverseGeocode(39.760004, -84.190004);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("serialises concurrent calls through the queue", async () => {
    let calls = 0;
    let active = 0;
    let maxActive = 0;
    const { geocoder } = makeGeocoder(async () => {
      calls += 1;
      active += 1;
      maxActive = Math.max(maxActive, active);
      await Promise.resolve();
      active -= 1;
      return jsonResponse(sample);
    });
    await Promise.all([
      geocoder.reverseGeocode(1, 1),
      geocoder.reverseGeocode(2, 2),
      geocoder.reverseGeocode(3, 3),
    ]);
    expect(calls).toBe(3);
    expect(maxActive).toBe(1);
  });
});

describe("formatAddress", () => {
  it("joins house number, road, city, state without duplication", () => {
    expect(formatAddress(sample)).toBe(
      "123 Main Street, Springfield, Illinois",
    );
  });

  it("uses road alone when there is no house number", () => {
    expect(
      formatAddress({
        display_name: "Main Street, Springfield, United States",
        address: { road: "Main Street", city: "Springfield" },
      }),
    ).toBe("Main Street, Springfield");
  });

  it("falls back to display_name parts when address components are empty", () => {
    const formatted = formatAddress({
      display_name: "42 Elm Avenue, Dayton, Ohio, 45402, United States",
      address: {},
    });
    expect(formatted).toContain("Elm Avenue");
  });

  it("returns 'Unknown Location' for null or empty payloads", () => {
    expect(formatAddress(null)).toBe("Unknown Location");
    expect(formatAddress(undefined)).toBe("Unknown Location");
    expect(formatAddress({})).toBe("Unknown Location");
  });

  it("drops a trailing duplicated component", () => {
    expect(
      formatAddress({
        display_name: "x",
        address: {
          road: "Main Street",
          city: "Springfield",
          county: "Springfield",
        },
      }),
    ).toBe("Main Street, Springfield");
  });
});
