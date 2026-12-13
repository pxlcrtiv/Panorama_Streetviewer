"use client";

import dynamic from "next/dynamic";
import type { ShellMode } from "@/components/StreetviewerShell";

const StreetviewerShell = dynamic(
  () =>
    import("@/components/StreetviewerShell").then((m) => m.StreetviewerShell),
  {
    ssr: false,
    loading: () => (
      <main style={{ padding: "2rem", fontFamily: "system-ui, sans-serif" }}>
        Loading panorama viewer…
      </main>
    ),
  },
);

export function ShellClient({ mode }: { mode: ShellMode }) {
  return <StreetviewerShell mode={mode} />;
}
