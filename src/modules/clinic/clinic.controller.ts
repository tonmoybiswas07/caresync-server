import type { Request, Response } from "express";
import { sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import {
  createClinicRecord,
  deactivateClinicRecord,
  getActiveClinicById,
  listActiveClinics,
  updateClinicRecord,
  type ClinicServiceDependencies,
} from "./clinic.service.js";
import {
  validateClinicIdParam,
  validateCreateClinicInput,
  validateListClinicsQuery,
  validateUpdateClinicInput,
} from "./clinic.validation.js";

export function createClinicControllers(deps: ClinicServiceDependencies = {}) {
  const create = asyncHandler(async (request: Request, response: Response) => {
    const input = validateCreateClinicInput(request.body);
    const clinic = await createClinicRecord(input, deps);

    sendSuccess(response, {
      statusCode: 201,
      message: "Clinic created successfully",
      data: { clinic },
      meta: null,
    });
  });

  const list = asyncHandler(async (request: Request, response: Response) => {
    const query = validateListClinicsQuery(request.query as Record<string, unknown>);
    const result = await listActiveClinics(query, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Clinics retrieved",
      data: { clinics: result.clinics },
      meta: result.meta,
    });
  });

  const getById = asyncHandler(async (request: Request, response: Response) => {
    const clinicId = validateClinicIdParam(request.params.id);
    const clinic = await getActiveClinicById(clinicId, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Clinic retrieved",
      data: { clinic },
      meta: null,
    });
  });

  const update = asyncHandler(async (request: Request, response: Response) => {
    const clinicId = validateClinicIdParam(request.params.id);
    const input = validateUpdateClinicInput(request.body);
    const clinic = await updateClinicRecord(clinicId, input, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Clinic updated successfully",
      data: { clinic },
      meta: null,
    });
  });

  const remove = asyncHandler(async (request: Request, response: Response) => {
    const clinicId = validateClinicIdParam(request.params.id);
    const clinic = await deactivateClinicRecord(clinicId, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Clinic deactivated successfully",
      data: { clinic },
      meta: null,
    });
  });

  return { create, list, getById, update, remove };
}

export const clinicControllers = createClinicControllers();
