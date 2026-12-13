import { describe, expect, it } from "vitest";
import { getHealthStatus } from "@/lib/health";

describe("getHealthStatus", () => {
  it("reports ok with the package version", () => {
    const health = getHealthStatus("2.0.0");
    expect(health.status).toBe("ok");
    expect(health.version).toBe("2.0.0");
    expect(typeof health.timestamp).toBe("string");
    expect(Number.isNaN(Date.parse(health.timestamp))).toBe(false);
  });

  it("falls back to 'unknown' when no version is supplied", () => {
    expect(getHealthStatus().version).toBe("unknown");
    expect(getHealthStatus("").version).toBe("unknown");
  });
});
