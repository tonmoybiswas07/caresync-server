import type { Request, Response } from "express";
import { ApiError } from "../../utils/api-error.js";
import { sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import {
  createMySlot,
  deleteMySlot,
  getPublicSlotById,
  listMySlots,
  listPublicDoctorSlots,
  updateMySlot,
  type SlotServiceDependencies,
} from "./slot.service.js";
import {
  validateCreateSlotInput,
  validateListSlotsQuery,
  validateSlotIdParam,
  validateUpdateSlotInput,
} from "./slot.validation.js";

function requireAuthenticatedUserId(request: Request) {
  if (!request.user) {
    throw ApiError.unauthorized("Authentication required");
  }
  return request.user.userId;
}

export function createSlotControllers(deps: SlotServiceDependencies = {}) {
  const currentNow = () => (deps.now ? deps.now() : new Date());

  const create = asyncHandler(async (request: Request, response: Response) => {
    const userId = requireAuthenticatedUserId(request);
    const input = validateCreateSlotInput(request.body, currentNow());
    const slot = await createMySlot(userId, input, deps);

    sendSuccess(response, {
      statusCode: 201,
      message: "Slot created successfully",
      data: { slot },
      meta: null,
    });
  });

  const listMine = asyncHandler(async (request: Request, response: Response) => {
    const userId = requireAuthenticatedUserId(request);
    const query = validateListSlotsQuery(request.query as Record<string, unknown>, true);
    const result = await listMySlots(userId, query, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Slots retrieved",
      data: { slots: result.slots },
      meta: result.meta,
    });
  });

  const update = asyncHandler(async (request: Request, response: Response) => {
    const userId = requireAuthenticatedUserId(request);
    const slotId = validateSlotIdParam(request.params.id);
    const input = validateUpdateSlotInput(request.body, currentNow());
    const slot = await updateMySlot(userId, slotId, input, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Slot updated successfully",
      data: { slot },
      meta: null,
    });
  });

  const remove = asyncHandler(async (request: Request, response: Response) => {
    const userId = requireAuthenticatedUserId(request);
    const slotId = validateSlotIdParam(request.params.id);
    const slot = await deleteMySlot(userId, slotId, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Slot cancelled successfully",
      data: { slot },
      meta: null,
    });
  });

  const listPublicByDoctor = asyncHandler(async (request: Request, response: Response) => {
    const doctorId = validateSlotIdParam(request.params.doctorId, "doctorId");
    const query = validateListSlotsQuery(request.query as Record<string, unknown>, false);
    const result = await listPublicDoctorSlots(doctorId, query, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Available slots retrieved",
      data: { slots: result.slots },
      meta: result.meta,
    });
  });

  const getPublicById = asyncHandler(async (request: Request, response: Response) => {
    const slotId = validateSlotIdParam(request.params.id);
    const slot = await getPublicSlotById(slotId, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Slot retrieved",
      data: { slot },
      meta: null,
    });
  });

  return {
    create,
    listMine,
    update,
    remove,
    listPublicByDoctor,
    getPublicById,
  };
}

export const slotControllers = createSlotControllers();
