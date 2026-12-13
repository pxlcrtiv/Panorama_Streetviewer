import { getHealthStatus } from "@/lib/health";

export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json(getHealthStatus(process.env.npm_package_version));
}
