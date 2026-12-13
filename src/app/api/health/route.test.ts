import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/health/route";
import packageJson from "../../../../package.json";

describe("GET /api/health", () => {
  it("returns ok with the package version regardless of launch method", async () => {
    const res = GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(body.version).toBe(packageJson.version);
  });
});
