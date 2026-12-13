import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "360° Panorama Viewer with Smart Navigation",
  description:
    "Explore panoramic imagery with advanced navigation, similar to Google Street View but with custom tours, connections, and project import/export.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
