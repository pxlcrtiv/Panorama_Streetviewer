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
 *
 * Deviations from the legacy queue (utils.js), deliberate: spacing is
 * 1000 ms (Nominatim's documented 1 req/s) instead of 1500 ms; retries are
 * unified to `maxAttempts` total for 429/5xx/network errors (legacy: 429×5,
 * 5xx×3, network errors rejected immediately) with back-off
 * `minIntervalMs * attempt`.
 */
import { isValidLatLng } from "@/lib/geo";
import type { LatLng } from "@/lib/types";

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
    point: LatLng,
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

/** Sleep that rejects promptly when the caller's signal aborts. */
function sleepAbortable(
  ms: number,
  sleep: (ms: number) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  if (!signal) return sleep(ms);
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => reject(abortError(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    sleep(ms).then(
      () => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      },
      (err: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

/** Reject when the signal aborts, without cancelling the underlying job. */
function raceWithAbort<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

function parseRetryAfterMs(response: Response): number {
  const raw = response.headers.get("retry-after");
  if (!raw) return 0;
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : 0;
}

// Queue state is module-shared: Nominatim's 1 req/s policy applies per
// client (this app), so separate ReverseGeocoder instances must not be
// able to fire requests in parallel by being created separately.
let sharedTail: Promise<unknown> = Promise.resolve();
let sharedHasRequested = false;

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

  // Cache stores the in-flight promise so concurrent calls for the same
  // coordinate share one request (legacy had no cache at all). Failures
  // are evicted below, so a later call retries afresh.
  const cache = new Map<string, Promise<ReverseGeocodeResult | null>>();

  async function requestWithRetries(
    point: LatLng,
    signal?: AbortSignal,
  ): Promise<ReverseGeocodeResult | null> {
    const { lat, lng } = point;
    // Nominatim's parameter is `lon`; our proxy accepts both, so direct
    // and proxied modes share this URL shape.
    const url = `${baseUrl}?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18`;
    let retryAfterMs = 0;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (signal?.aborted) throw abortError(signal);
      if (attempt > 1) {
        await sleepAbortable(
          Math.max(minIntervalMs * attempt, retryAfterMs),
          sleep,
          signal,
        );
      } else if (sharedHasRequested) {
        await sleepAbortable(minIntervalMs, sleep, signal);
      }
      if (signal?.aborted) throw abortError(signal);
      sharedHasRequested = true;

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
      retryAfterMs = parseRetryAfterMs(response);
    }
    // Unreachable: the loop either returns or throws on its last attempt.
    throw new GeocodeError(`reverse geocoding failed for ${lat},${lng}`);
  }

  return {
    reverseGeocode(point, callOptions = {}) {
      if (!isValidLatLng(point)) return Promise.resolve(null);
      const { lat, lng } = point;
      const key = `${lat.toFixed(5)},${lng.toFixed(5)}`;
      const cached = cache.get(key);
      if (cached) return raceWithAbort(cached, callOptions.signal);

      const run = (): Promise<ReverseGeocodeResult | null> =>
        requestWithRetries(point, callOptions.signal);

      // Serial queue: each job waits for the previous one to settle.
      const job = sharedTail.then(run, run);
      sharedTail = job.then(
        () => undefined,
        () => undefined,
      );
      cache.set(key, job);
      if (cache.size > cacheMaxEntries) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined && oldest !== key) cache.delete(oldest);
      }
      job.catch(() => {
        if (cache.get(key) === job) cache.delete(key);
      });
      return raceWithAbort(job, callOptions.signal);
    },
    clearCache() {
      cache.clear();
    },
  };
}

/**
 * Format a Nominatim result into a short Street name.
 * Port of legacy `formatAddressFromNominatim` (utils.js). Deviations,
 * deliberate: the legacy junction-name block (empty body, mixed &&/||)
 * is dropped; when `address` components are absent we fall back to
 * display_name segments (legacy returned "Unknown Location" whenever
 * `address` was missing, discarding a usable display_name); parts are
 * de-duplicated throughout (legacy only popped one trailing duplicate);
 * the last-segment country trim is narrowed to 2–3-letter codes (legacy
 * also stripped capitalised place names like "France").
 */
export function formatStreetName(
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
