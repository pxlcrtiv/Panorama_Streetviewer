import { isValidLatLng } from "@/lib/geo";

/**
 * Same-origin reverse-geocode proxy.
 *
 * Browsers cannot set a User-Agent header, but Nominatim's usage policy
 * requires an identifying UA — so the client calls `/api/geocode?lat&lng`
 * and this route talks to Nominatim server-side. Results are cacheable
 * (a given coordinate's address rarely changes).
 */
export const dynamic = "force-dynamic";

const UPSTREAM_URL = "https://nominatim.openstreetmap.org/reverse";
const UPSTREAM_TIMEOUT_MS = 10_000;
const CACHE_CONTROL = "public, max-age=86400, stale-while-revalidate=604800";

function parseCoordinate(
  params: URLSearchParams,
  ...names: string[]
): number | null {
  for (const name of names) {
    const raw = params.get(name);
    if (raw === null || raw.trim() === "") continue;
    const value = Number(raw);
    return Number.isFinite(value) ? value : NaN;
  }
  return null;
}

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const lat = parseCoordinate(params, "lat");
  const lng = parseCoordinate(params, "lng", "lon");

  if (lat === null || lng === null || !isValidLatLng({ lat, lng })) {
    return Response.json(
      { error: "Query parameters lat and lng must be valid coordinates." },
      { status: 400 },
    );
  }

  const upstream = new URL(UPSTREAM_URL);
  upstream.searchParams.set("format", "jsonv2");
  upstream.searchParams.set("lat", String(lat));
  upstream.searchParams.set("lon", String(lng));
  upstream.searchParams.set("zoom", "18");

  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent":
      process.env.NOMINATIM_USER_AGENT ??
      "PanoramaStreetviewer/2.0 (+https://github.com/pxlcrtiv/Panorama_Streetviewer)",
  };
  const acceptLanguage = request.headers.get("accept-language");
  if (acceptLanguage) headers["Accept-Language"] = acceptLanguage;

  let upstreamResponse: Response;
  try {
    upstreamResponse = await fetch(upstream, {
      headers,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return Response.json(
      { error: "Reverse geocoding upstream unavailable." },
      { status: 502 },
    );
  }

  if (upstreamResponse.status === 429) {
    const retryAfter = upstreamResponse.headers.get("retry-after");
    return Response.json(
      { error: "Reverse geocoding rate limited." },
      {
        status: 429,
        headers: retryAfter ? { "Retry-After": retryAfter } : undefined,
      },
    );
  }
  if (!upstreamResponse.ok) {
    return Response.json(
      {
        error: `Reverse geocoding upstream returned HTTP ${upstreamResponse.status}.`,
      },
      { status: 502 },
    );
  }

  const data: unknown = await upstreamResponse.json().catch(() => null);
  if (data === null || typeof data !== "object") {
    return Response.json(
      { error: "Reverse geocoding upstream returned invalid JSON." },
      { status: 502 },
    );
  }

  return Response.json(data, { headers: { "Cache-Control": CACHE_CONTROL } });
}
