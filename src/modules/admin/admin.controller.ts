import type { Request, Response } from "express";
import { sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import {
  getAdminDashboardSummary,
  getOperatorById,
  listDoctorVerifications,
  listOperators,
  updateOperatorStatus,
  type AdminServiceDependencies,
} from "./admin.service.js";
import {
  validateAdminObjectIdParam,
  validateListOperatorsQuery,
  validateListVerificationsQuery,
  validateUpdateOperatorStatusInput,
} from "./admin.validation.js";

export function createAdminControllers(deps: AdminServiceDependencies = {}) {
  const dashboard = asyncHandler(async (_request: Request, response: Response) => {
    const summary = await getAdminDashboardSummary(deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Admin dashboard summary retrieved",
      data: summary,
      meta: null,
    });
  });

  const listAllOperators = asyncHandler(async (request: Request, response: Response) => {
    const query = validateListOperatorsQuery(request.query as Record<string, unknown>);
    const result = await listOperators(query, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Operators retrieved",
      data: { operators: result.operators },
      meta: result.meta,
    });
  });

  const getOperator = asyncHandler(async (request: Request, response: Response) => {
    const operatorId = validateAdminObjectIdParam(request.params.id);
    const operator = await getOperatorById(operatorId, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Operator retrieved",
      data: operator,
      meta: null,
    });
  });

  const patchOperatorStatus = asyncHandler(async (request: Request, response: Response) => {
    const operatorId = validateAdminObjectIdParam(request.params.id);
    const input = validateUpdateOperatorStatusInput(request.body);
    const user = await updateOperatorStatus(operatorId, input.status, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Operator status updated successfully",
      data: { user },
      meta: null,
    });
  });

  const listVerifications = asyncHandler(async (request: Request, response: Response) => {
    const query = validateListVerificationsQuery(request.query as Record<string, unknown>);
    const result = await listDoctorVerifications(query, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Doctor verification requests retrieved",
      data: { doctorProfiles: result.doctorProfiles },
      meta: result.meta,
    });
  });

  return {
    dashboard,
    listAllOperators,
    getOperator,
    patchOperatorStatus,
    listVerifications,
  };
}

export const adminControllers = createAdminControllers();
