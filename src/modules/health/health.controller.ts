import type { Request, Response } from "express";
import { getHealthReport } from "./health.service.js";

export async function getHealth(_request: Request, response: Response): Promise<void> {
  const report = await getHealthReport();

  response.status(report.status === "ok" ? 200 : 503).json(report);
}
