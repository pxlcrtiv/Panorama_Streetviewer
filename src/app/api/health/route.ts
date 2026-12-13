import packageJson from "../../../../package.json";
import { getHealthStatus } from "@/lib/health";

export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json(getHealthStatus(packageJson.version));
}
