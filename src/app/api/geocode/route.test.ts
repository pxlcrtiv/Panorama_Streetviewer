import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/geocode/route";

function request(query: string): Request {
  return new Request(`http://localhost/api/geocode?${query}`);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GET /api/geocode", () => {
  it("rejects missing/invalid coordinates with 400", async () => {
    vi.stubGlobal("fetch", vi.fn());
    expect((await GET(request("lat=39"))).status).toBe(400);
    expect((await GET(request("lat=abc&lng=0"))).status).toBe(400);
    expect((await GET(request("lat=91&lng=0"))).status).toBe(400);
    expect((await GET(request("lng=0"))).status).toBe(400);
  });

  it("proxies a successful Nominatim response with cache headers", async () => {
    const fetchMock = vi.fn<(...args: unknown[]) => Promise<Response>>(
      async () =>
        new Response(JSON.stringify({ display_name: "Somewhere" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const res = await GET(request("lat=39.76&lng=-84.19"));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ display_name: "Somewhere" });
    expect(res.headers.get("cache-control")).toContain("max-age=");
    const calledUrl = String(fetchMock.mock.calls[0]?.[0]);
    expect(calledUrl).toContain("nominatim.openstreetmap.org/reverse");
    expect(calledUrl).toContain("lat=39.76");
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
    const headers = init?.headers as Record<string, string> | undefined;
    expect(headers?.["User-Agent"]).toContain("PanoramaStreetviewer");
  });

  it("maps upstream failures to 502 and passes 429 through", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("boom", { status: 503 })),
    );
    expect((await GET(request("lat=1&lng=2"))).status).toBe(502);

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("slow down", {
            status: 429,
            headers: { "retry-after": "2" },
          }),
      ),
    );
    const limited = await GET(request("lat=1&lng=2"));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("2");
  });

  it("maps network errors to 502", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    expect((await GET(request("lat=1&lng=2"))).status).toBe(502);
  });
});
