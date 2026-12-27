import type { Request, Response } from "express";
import { ApiError } from "../../utils/api-error.js";
import { sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import {
  getPrescriptionByIdForActor,
  issuePrescription,
  listDoctorPrescriptions,
  listPatientPrescriptions,
  updateDoctorPrescription,
  type PrescriptionServiceDependencies,
} from "./prescription.service.js";
import {
  validateCreatePrescriptionInput,
  validateListPrescriptionsQuery,
  validatePrescriptionIdParam,
  validateUpdatePrescriptionInput,
} from "./prescription.validation.js";

function requireAuthenticatedUser(request: Request) {
  if (!request.user) {
    throw ApiError.unauthorized("Authentication required");
  }
  return request.user;
}

export function createPrescriptionControllers(
  deps: PrescriptionServiceDependencies = {},
) {
  const create = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const input = validateCreatePrescriptionInput(request.body);
    const prescription = await issuePrescription(user.userId, input, deps);

    sendSuccess(response, {
      statusCode: 201,
      message: "Prescription created successfully",
      data: { prescription },
      meta: null,
    });
  });

  const listMine = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const query = validateListPrescriptionsQuery(request.query as Record<string, unknown>);
    const result = await listPatientPrescriptions(user.userId, query, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Prescriptions retrieved",
      data: { prescriptions: result.prescriptions },
      meta: result.meta,
    });
  });

  const listDoctorMine = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const query = validateListPrescriptionsQuery(request.query as Record<string, unknown>);
    const result = await listDoctorPrescriptions(user.userId, query, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Doctor prescriptions retrieved",
      data: { prescriptions: result.prescriptions },
      meta: result.meta,
    });
  });

  const getById = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const prescriptionId = validatePrescriptionIdParam(request.params.id);
    const prescription = await getPrescriptionByIdForActor(
      prescriptionId,
      { userId: user.userId, role: user.role },
      deps,
    );

    sendSuccess(response, {
      statusCode: 200,
      message: "Prescription retrieved",
      data: { prescription },
      meta: null,
    });
  });

  const update = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const prescriptionId = validatePrescriptionIdParam(request.params.id);
    const input = validateUpdatePrescriptionInput(request.body);
    const prescription = await updateDoctorPrescription(
      prescriptionId,
      user.userId,
      input,
      deps,
    );

    sendSuccess(response, {
      statusCode: 200,
      message: "Prescription updated successfully",
      data: { prescription },
      meta: null,
    });
  });

  return { create, listMine, listDoctorMine, getById, update };
}

export const prescriptionControllers = createPrescriptionControllers();
