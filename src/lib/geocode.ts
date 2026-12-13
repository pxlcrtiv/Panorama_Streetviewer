/**
 * Reverse geocoding (Nominatim) — queued, rate-limited, cached.
 *
 * Replaces the legacy global queue in utils.js (1500 ms spacing, mixed
 * string/object results, rejected with a bare string). Browser code should
 * point `baseUrl` at the same-origin `/api/geocode` proxy (which sets a
 * proper User-Agent server-side); direct Nominatim use is for tests/tools.
 *
 * Coordinate policy: non-finite or out-of-range input resolves `null`
 * without a request. (Legacy additionally special-cased Null Island (0,0)
 * — dropped: (0,0) is a real, if unpopulated, location.)
 */
import { isValidLatLng } from "@/lib/geo";

export interface NominatimReverseResult {
  display_name?: string;
  name?: string;
  osm_type?: string;
  osm_id?: number;
  address?: Record<string, string>;
  [key: string]: unknown;
}

export interface ReverseGeocodeResult {
  displayName: string;
  address: Record<string, string> | undefined;
  name: string | undefined;
  osmType: string | undefined;
  osmId: number | undefined;
}

export class GeocodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeocodeError";
  }
}

export interface ReverseGeocoderOptions {
  /** Endpoint base, e.g. "/api/geocode" or "https://nominatim…/reverse". */
  baseUrl?: string;
  fetchFn?: (input: string, init?: RequestInit) => Promise<Response>;
  /** Minimum spacing between request starts (Nominatim policy: 1 req/s). */
  minIntervalMs?: number;
  /** Total attempts per call including the first (retries on 429/5xx/network). */
  maxAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
  cacheMaxEntries?: number;
}

export interface ReverseGeocoder {
  reverseGeocode(
    lat: number,
    lng: number,
    options?: { signal?: AbortSignal },
  ): Promise<ReverseGeocodeResult | null>;
  clearCache(): void;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

function abortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error) return reason;
  const err = new Error("Reverse geocoding aborted");
  err.name = "AbortError";
  return err;
}

export function createReverseGeocoder(
  options: ReverseGeocoderOptions = {},
): ReverseGeocoder {
  const baseUrl = options.baseUrl ?? "/api/geocode";
  const fetchFn =
    options.fetchFn ??
    ((input: string, init?: RequestInit) => fetch(input, init));
  const minIntervalMs = options.minIntervalMs ?? 1000;
  const maxAttempts = Math.max(1, options.maxAttempts ?? 4);
  const sleep = options.sleep ?? defaultSleep;
  const cacheMaxEntries = options.cacheMaxEntries ?? 512;

  const cache = new Map<string, ReverseGeocodeResult | null>();
  let tail: Promise<unknown> = Promise.resolve();
  let hasRequested = false;

  async function requestWithRetries(
    lat: number,
    lng: number,
    signal?: AbortSignal,
  ): Promise<ReverseGeocodeResult | null> {
    const url = `${baseUrl}?format=jsonv2&lat=${lat}&lng=${lng}&zoom=18`;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (signal?.aborted) throw abortError(signal);
      if (attempt > 1) {
        await sleep(minIntervalMs * attempt);
      } else if (hasRequested) {
        await sleep(minIntervalMs);
      }
      if (signal?.aborted) throw abortError(signal);
      hasRequested = true;

      let response: Response;
      try {
        response = await fetchFn(url, {
          headers: { Accept: "application/json" },
          signal,
        });
      } catch (err) {
        if (signal?.aborted) throw abortError(signal);
        if (attempt >= maxAttempts) {
          throw new GeocodeError(
            `reverse geocoding failed for ${lat},${lng}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        continue;
      }

      if (response.ok) {
        const data = (await response
          .json()
          .catch(() => null)) as NominatimReverseResult | null;
        if (!data?.display_name) return null;
        return {
          displayName: data.display_name,
          address: data.address,
          name: data.name,
          osmType: data.osm_type,
          osmId: data.osm_id,
        };
      }

      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= maxAttempts) {
        throw new GeocodeError(
          `reverse geocoding failed for ${lat},${lng}: HTTP ${response.status}`,
        );
      }
    }
    // Unreachable: the loop either returns or throws on its last attempt.
    throw new GeocodeError(`reverse geocoding failed for ${lat},${lng}`);
  }

  return {
    reverseGeocode(lat, lng, callOptions = {}) {
      if (!isValidLatLng({ lat, lng })) return Promise.resolve(null);
      const key = `${lat.toFixed(5)},${lng.toFixed(5)}`;
      const cached = cache.get(key);
      if (cached !== undefined) return Promise.resolve(cached);

      const run = async (): Promise<ReverseGeocodeResult | null> => {
        const result = await requestWithRetries(lat, lng, callOptions.signal);
        cache.set(key, result);
        if (cache.size > cacheMaxEntries) {
          const oldest = cache.keys().next().value;
          if (oldest !== undefined) cache.delete(oldest);
        }
        return result;
      };

      // Serial queue: each job waits for the previous one to settle.
      const job = tail.then(run, run);
      tail = job.then(
        () => undefined,
        () => undefined,
      );
      return job;
    },
    clearCache() {
      cache.clear();
    },
  };
}

/**
 * Format a Nominatim result into a short Street name.
 * Port of legacy `formatAddressFromNominatim` (utils.js), cleaned up:
 * the legacy junction-name block had an empty body (dead code) and a
 * mixed &&/|| condition; both dropped.
 */
export function formatAddress(
  input: NominatimReverseResult | ReverseGeocodeResult | null | undefined,
): string {
  if (!input) return "Unknown Location";

  const rawDisplayName: unknown =
    "displayName" in input
      ? input.displayName
      : (input as { display_name?: unknown }).display_name;
  const displayName =
    typeof rawDisplayName === "string" ? rawDisplayName : undefined;
  const address: Record<string, string> | undefined = input.address;

  const parts: string[] = [];
  const seen = new Set<string>();
  const addPart = (part: string | undefined): void => {
    if (!part) return;
    const trimmed = part.trim();
    if (trimmed === "") return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    parts.push(trimmed);
  };

  if (address) {
    if (address.house_number && address.road) {
      addPart(`${address.house_number} ${address.road}`);
    } else if (address.road) {
      addPart(address.road);
    } else if (address.pedestrian) {
      addPart(address.pedestrian);
    } else if (address.footway) {
      addPart(address.footway);
    }
    addPart(address.suburb);
    addPart(address.neighbourhood);
    addPart(address.city || address.town || address.village);
    addPart(address.county);
    addPart(address.state);
  }

  const generic = new Set([
    "unnamed road",
    "up",
    "down",
    "left",
    "right",
    "here",
    "location",
  ]);
  const filtered = parts.filter((p) => !generic.has(p.toLowerCase()));

  if (filtered.length > 0) return filtered.join(", ");

  if (displayName) {
    const segments = displayName
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const adminLike =
      /(country|state|region|postcode|zip|district|borough|county|administrative|area|republic|kingdom)/i;
    const streetLike = (part: string): boolean =>
      /^(st|rd|ave|blvd|ln|dr|ct|pl|wy|street|road|avenue|boulevard|lane|drive|way|court|place)\.?$/i.test(
        part,
      ) ||
      (/^\d+\s/.test(part) &&
        /(street|road|avenue|boulevard|lane|drive|way|court|place|st|rd|ave|blvd|ln|dr|ct|pl|wy)\.?$/i.test(
          part,
        ));

    const fallback: string[] = [];
    let foundStreet = false;
    for (const segment of segments) {
      if (streetLike(segment)) {
        fallback.push(segment);
        foundStreet = true;
      } else if (!foundStreet && !adminLike.test(segment)) {
        fallback.push(segment);
      }
      if (foundStreet && fallback.length >= 3) break;
      if (!foundStreet && fallback.length >= 4) break;
    }
    if (fallback.length > 0) return fallback.join(", ");

    // Last resort: full display_name minus a trailing short country/state segment.
    const last = segments[segments.length - 1];
    if (
      segments.length > 1 &&
      last &&
      last.length < 20 &&
      /^[A-Z]{2,3}$/.test(last)
    ) {
      return segments.slice(0, -1).join(", ");
    }
    return displayName;
  }

  return "Unknown Location";
}
