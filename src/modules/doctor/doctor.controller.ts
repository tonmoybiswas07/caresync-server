import type { Request, Response } from "express";
import { sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import {
  getPublicDoctorById,
  searchPublicDoctors,
  type DoctorSearchServiceDependencies,
} from "./doctor.service.js";
import {
  validateDoctorIdParam,
  validateListPublicDoctorsQuery,
} from "./doctor.validation.js";

export function createDoctorControllers(deps: DoctorSearchServiceDependencies = {}) {
  const list = asyncHandler(async (request: Request, response: Response) => {
    const query = validateListPublicDoctorsQuery(request.query as Record<string, unknown>);
    const result = await searchPublicDoctors(query, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Doctors retrieved",
      data: {
        results: result.results,
        currentPage: result.currentPage,
        limit: result.limit,
        totalResults: result.totalResults,
        totalPages: result.totalPages,
        hasNextPage: result.hasNextPage,
        hasPreviousPage: result.hasPreviousPage,
      },
      meta: {
        currentPage: result.currentPage,
        limit: result.limit,
        totalResults: result.totalResults,
        totalPages: result.totalPages,
        hasNextPage: result.hasNextPage,
        hasPreviousPage: result.hasPreviousPage,
      },
    });
  });

  const getById = asyncHandler(async (request: Request, response: Response) => {
    const doctorId = validateDoctorIdParam(request.params.id);
    const doctor = await getPublicDoctorById(doctorId, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Doctor retrieved",
      data: { doctor },
      meta: null,
    });
  });

  return { list, getById };
}

export const doctorControllers = createDoctorControllers();
