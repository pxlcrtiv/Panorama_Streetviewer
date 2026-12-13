import type { Metadata } from "next";
import { ShellClient } from "@/components/ShellClient";

export const metadata: Metadata = {
  title: "Admin — 360° Panorama Viewer",
  description: "Import panoramas, manage connections, and export projects.",
};

export default function AdminPage() {
  return <ShellClient mode="admin" />;
}
