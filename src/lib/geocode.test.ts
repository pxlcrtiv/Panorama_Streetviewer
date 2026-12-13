import { describe, expect, it, vi } from "vitest";
import { createReverseGeocoder, formatStreetName } from "@/lib/geocode";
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
    const result = await geocoder.reverseGeocode({ lat: 39.76, lng: -84.19 });
    expect(result?.displayName).toBe(sample.display_name);
    expect(result?.address?.road).toBe("Main Street");
    expect(seen[0]).toContain("lat=39.76");
    expect(seen[0]).toContain("lon=-84.19");
  });

  it("resolves null without a request for invalid coordinates", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(sample));
    const { geocoder } = makeGeocoder(fetchFn);
    await expect(
      geocoder.reverseGeocode({ lat: NaN, lng: 0 }),
    ).resolves.toBeNull();
    await expect(
      geocoder.reverseGeocode({ lat: 91, lng: 0 }),
    ).resolves.toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("resolves null when the payload has no display_name", async () => {
    const { geocoder } = makeGeocoder(async () => jsonResponse({}));
    await expect(
      geocoder.reverseGeocode({ lat: 0, lng: 0 }),
    ).resolves.toBeNull();
  });

  it("retries on 429 then succeeds", async () => {
    let calls = 0;
    const { geocoder, delays } = makeGeocoder(async () => {
      calls += 1;
      return calls === 1
        ? new Response("rate limited", { status: 429 })
        : jsonResponse(sample);
    });
    const result = await geocoder.reverseGeocode({ lat: 1, lng: 2 });
    expect(result?.displayName).toBe(sample.display_name);
    expect(calls).toBe(2);
    // Second attempt backs off by at least 2 * minIntervalMs.
    expect(Math.max(...delays)).toBeGreaterThanOrEqual(2000);
  });

  it("rejects with GeocodeError after exhausting retries on 5xx", async () => {
    let calls = 0;
    const { geocoder } = makeGeocoder(async () => {
      calls += 1;
      return new Response("boom", { status: 503 });
    });
    await expect(geocoder.reverseGeocode({ lat: 1, lng: 2 })).rejects.toThrow(
      /reverse geocoding failed/i,
    );
    expect(calls).toBeGreaterThan(1);
  });

  it("caches results per rounded coordinate (second call: no fetch)", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(sample));
    const { geocoder } = makeGeocoder(fetchFn);
    await geocoder.reverseGeocode({ lat: 39.760001, lng: -84.190001 });
    await geocoder.reverseGeocode({ lat: 39.760004, lng: -84.190004 });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("serialises concurrent calls through the queue", async () => {
    let calls = 0;
    let active = 0;
    let maxActive = 0;
    const { geocoder, delays } = makeGeocoder(async () => {
      calls += 1;
      active += 1;
      maxActive = Math.max(maxActive, active);
      await Promise.resolve();
      active -= 1;
      return jsonResponse(sample);
    });
    await Promise.all([
      geocoder.reverseGeocode({ lat: 1, lng: 1 }),
      geocoder.reverseGeocode({ lat: 2, lng: 2 }),
      geocoder.reverseGeocode({ lat: 3, lng: 3 }),
    ]);
    expect(calls).toBe(3);
    expect(maxActive).toBe(1);
    // Requests after the first are spaced by >= minIntervalMs (shared
    // module queue state may add one spacing sleep from earlier tests).
    expect(delays.filter((d) => d >= 1000).length).toBeGreaterThanOrEqual(2);
  });

  it("honours Retry-After on 429 over the default back-off", async () => {
    let calls = 0;
    const { geocoder, delays } = makeGeocoder(async () => {
      calls += 1;
      return calls === 1
        ? new Response("slow down", {
            status: 429,
            headers: { "retry-after": "5" },
          })
        : jsonResponse(sample);
    });
    await geocoder.reverseGeocode({ lat: 4, lng: 4 });
    expect(Math.max(...delays)).toBeGreaterThanOrEqual(5000);
  });

  it("deduplicates concurrent calls for the same coordinate", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(sample));
    const { geocoder } = makeGeocoder(fetchFn);
    const [a, b] = await Promise.all([
      geocoder.reverseGeocode({ lat: 5, lng: 5 }),
      geocoder.reverseGeocode({ lat: 5, lng: 5 }),
    ]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
  });

  it("rejects promptly when aborted before the call", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(sample));
    const { geocoder } = makeGeocoder(fetchFn);
    const controller = new AbortController();
    controller.abort();
    await expect(
      geocoder.reverseGeocode(
        { lat: 6, lng: 6 },
        { signal: controller.signal },
      ),
    ).rejects.toThrow(/abort/i);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("rejects promptly when aborted during a spacing sleep", async () => {
    const controller = new AbortController();
    const fetchFn = vi.fn(async () => jsonResponse(sample));
    const geocoder = createReverseGeocoder({
      baseUrl: "https://nominatim.test/reverse",
      fetchFn: () => fetchFn(),
      minIntervalMs: 1000,
      sleep: () => {
        queueMicrotask(() => controller.abort());
        return new Promise<void>(() => {});
      },
    });
    await expect(
      geocoder.reverseGeocode(
        { lat: 7, lng: 7 },
        { signal: controller.signal },
      ),
    ).rejects.toThrow(/abort/i);
  });
});

describe("formatStreetName", () => {
  it("joins house number, road, city, state without duplication", () => {
    expect(formatStreetName(sample)).toBe(
      "123 Main Street, Springfield, Illinois",
    );
  });

  it("uses road alone when there is no house number", () => {
    expect(
      formatStreetName({
        display_name: "Main Street, Springfield, United States",
        address: { road: "Main Street", city: "Springfield" },
      }),
    ).toBe("Main Street, Springfield");
  });

  it("falls back to display_name parts when address components are empty", () => {
    const formatted = formatStreetName({
      display_name: "42 Elm Avenue, Dayton, Ohio, 45402, United States",
      address: {},
    });
    expect(formatted).toContain("Elm Avenue");
  });

  it("returns 'Unknown Location' for null or empty payloads", () => {
    expect(formatStreetName(null)).toBe("Unknown Location");
    expect(formatStreetName(undefined)).toBe("Unknown Location");
    expect(formatStreetName({})).toBe("Unknown Location");
  });

  it("drops a trailing duplicated component", () => {
    expect(
      formatStreetName({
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
