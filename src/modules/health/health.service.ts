import { isDatabaseConnected } from "../../config/database.js";

export interface HealthReport {
  status: "ok" | "degraded";
  service: "caresync-server";
  database: "connected" | "disconnected";
  uptimeSeconds: number;
  timestamp: string;
}

export async function getHealthReport(): Promise<HealthReport> {
  const databaseConnected = await isDatabaseConnected();

  return {
    status: databaseConnected ? "ok" : "degraded",
    service: "caresync-server",
    database: databaseConnected ? "connected" : "disconnected",
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  };
}
