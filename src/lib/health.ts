export interface HealthStatus {
  status: "ok";
  version: string;
  timestamp: string;
}

export function getHealthStatus(version?: string): HealthStatus {
  return {
    status: "ok",
    version: version?.trim() ? version : "unknown",
    timestamp: new Date().toISOString(),
  };
}
