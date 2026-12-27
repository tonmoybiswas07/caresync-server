import type { Request, Response } from "express";
import { sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import {
  createDepartmentRecord,
  deactivateDepartmentRecord,
  getActiveDepartmentById,
  listActiveDepartments,
  updateDepartmentRecord,
  type DepartmentServiceDependencies,
} from "./department.service.js";
import {
  validateCreateDepartmentInput,
  validateDepartmentIdParam,
  validateListDepartmentsQuery,
  validateUpdateDepartmentInput,
} from "./department.validation.js";

export function createDepartmentControllers(
  deps: DepartmentServiceDependencies = {},
) {
  const create = asyncHandler(async (request: Request, response: Response) => {
    const input = validateCreateDepartmentInput(request.body);
    const department = await createDepartmentRecord(input, deps);

    sendSuccess(response, {
      statusCode: 201,
      message: "Department created successfully",
      data: { department },
      meta: null,
    });
  });

  const list = asyncHandler(async (request: Request, response: Response) => {
    const query = validateListDepartmentsQuery(request.query as Record<string, unknown>);
    const result = await listActiveDepartments(query, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Departments retrieved",
      data: { departments: result.departments },
      meta: result.meta,
    });
  });

  const getById = asyncHandler(async (request: Request, response: Response) => {
    const departmentId = validateDepartmentIdParam(request.params.id);
    const department = await getActiveDepartmentById(departmentId, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Department retrieved",
      data: { department },
      meta: null,
    });
  });

  const update = asyncHandler(async (request: Request, response: Response) => {
    const departmentId = validateDepartmentIdParam(request.params.id);
    const input = validateUpdateDepartmentInput(request.body);
    const department = await updateDepartmentRecord(departmentId, input, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Department updated successfully",
      data: { department },
      meta: null,
    });
  });

  const remove = asyncHandler(async (request: Request, response: Response) => {
    const departmentId = validateDepartmentIdParam(request.params.id);
    const department = await deactivateDepartmentRecord(departmentId, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Department deactivated successfully",
      data: { department },
      meta: null,
    });
  });

  return { create, list, getById, update, remove };
}

export const departmentControllers = createDepartmentControllers();
