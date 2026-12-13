import type { Metadata } from "next";
import { ShellClient } from "@/components/ShellClient";

export const metadata: Metadata = {
  title: "360° Panorama Viewer with Smart Navigation",
  description:
    "Explore panoramic imagery with map navigation and guided tours.",
};

export default function HomePage() {
  return <ShellClient mode="viewer" />;
}
