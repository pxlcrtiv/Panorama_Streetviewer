import { describe, expect, it } from "vitest";
import { DEMO_PANORAMAS, demoAutoConnections } from "@/lib/demo";

describe("demo tour metadata", () => {
  it("defines four panoramas in a chain within auto-connection range", () => {
    expect(DEMO_PANORAMAS).toHaveLength(4);
    const connections = demoAutoConnections();
    const sorted = (id: number): number[] =>
      [...(connections.get(id) ?? [])].sort((a, b) => a - b);
    // Endpoints connect inward only; middles connect both ways.
    // (Equal-distance neighbour order is float-dependent, hence sets.)
    expect(sorted(1)).toEqual([2]);
    expect(sorted(2)).toEqual([1, 3]);
    expect(sorted(3)).toEqual([2, 4]);
    expect(sorted(4)).toEqual([3]);
  });

  it("orders panoramas west to east at the legacy default centre", () => {
    const lngs = DEMO_PANORAMAS.map((d) => d.lng);
    expect(lngs).toEqual([...lngs].sort((a, b) => a - b));
    expect(DEMO_PANORAMAS[0]?.lat).toBeCloseTo(39.76, 6);
  });
});
