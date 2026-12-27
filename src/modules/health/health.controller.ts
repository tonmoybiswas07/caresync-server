import type { Request, Response } from "express";
import { sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import { getHealthReport } from "./health.service.js";

/**
 * Legacy Stage 01 health endpoint (GET /api/health) preserved for backward compatibility.
 */
export const getHealth = asyncHandler(async (_request: Request, response: Response) => {
  const report = await getHealthReport();

  response.status(report.status === "ok" ? 200 : 503).json(report);
});

/**
 * Versioned health endpoint (GET /api/v1/health) using the standard CareSync API envelope.
 */
export const getHealthV1 = asyncHandler(async (_request: Request, response: Response) => {
  const report = await getHealthReport();

  if (report.status === "ok") {
    sendSuccess(response, {
      statusCode: 200,
      message: "CareSync API is healthy",
      data: report,
      meta: null,
    });
    return;
  }

  response.status(503).json({
    success: false,
    message: "CareSync API is degraded",
    data: report,
    errors: [
      {
        code: "DATABASE_DISCONNECTED",
        message: "Database connection is currently unavailable",
      },
    ],
  });
});
