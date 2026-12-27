import type { Request, Response } from "express";
import { ApiError } from "../../utils/api-error.js";
import { sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import {
  bookAppointment,
  cancelAppointment,
  getAppointmentByIdForActor,
  listDoctorAppointments,
  listPatientAppointments,
  updateAppointmentStatus,
  type AppointmentServiceDependencies,
} from "./appointment.service.js";
import {
  validateAppointmentIdParam,
  validateBookAppointmentInput,
  validateCancelAppointmentInput,
  validateListAppointmentsQuery,
  validateUpdateAppointmentStatusInput,
} from "./appointment.validation.js";

function requireAuthenticatedUser(request: Request) {
  if (!request.user) {
    throw ApiError.unauthorized("Authentication required");
  }
  return request.user;
}

export function createAppointmentControllers(
  deps: AppointmentServiceDependencies = {},
) {
  const book = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const input = validateBookAppointmentInput(request.body);
    const appointment = await bookAppointment(user.userId, input, deps);

    sendSuccess(response, {
      statusCode: 201,
      message: "Appointment booked successfully",
      data: { appointment },
      meta: null,
    });
  });

  const listMine = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const query = validateListAppointmentsQuery(request.query as Record<string, unknown>);
    const result = await listPatientAppointments(user.userId, query, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Appointments retrieved",
      data: { appointments: result.appointments },
      meta: result.meta,
    });
  });

  const listDoctorMine = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const query = validateListAppointmentsQuery(request.query as Record<string, unknown>);
    const result = await listDoctorAppointments(user.userId, query, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Doctor appointments retrieved",
      data: { appointments: result.appointments },
      meta: result.meta,
    });
  });

  const getById = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const appointmentId = validateAppointmentIdParam(request.params.id);
    const appointment = await getAppointmentByIdForActor(
      appointmentId,
      { userId: user.userId, role: user.role },
      deps,
    );

    sendSuccess(response, {
      statusCode: 200,
      message: "Appointment retrieved",
      data: { appointment },
      meta: null,
    });
  });

  const cancel = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const appointmentId = validateAppointmentIdParam(request.params.id);
    const { cancellationReason } = validateCancelAppointmentInput(request.body);
    const appointment = await cancelAppointment(
      appointmentId,
      { userId: user.userId, role: user.role },
      cancellationReason,
      deps,
    );

    sendSuccess(response, {
      statusCode: 200,
      message: "Appointment cancelled successfully",
      data: { appointment },
      meta: null,
    });
  });

  const updateStatus = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    if (user.role !== "admin" && user.role !== "operator") {
      throw ApiError.forbidden("You do not have permission to update appointment status");
    }
    const appointmentId = validateAppointmentIdParam(request.params.id);
    const input = validateUpdateAppointmentStatusInput(request.body);
    const appointment = await updateAppointmentStatus(
      appointmentId,
      { userId: user.userId, role: user.role },
      input.status,
      input.cancellationReason,
      deps,
    );

    sendSuccess(response, {
      statusCode: 200,
      message: "Appointment status updated successfully",
      data: { appointment },
      meta: null,
    });
  });

  return {
    book,
    listMine,
    listDoctorMine,
    getById,
    cancel,
    updateStatus,
  };
}

export const appointmentControllers = createAppointmentControllers();
