import { ObjectId } from "mongodb";
import { ApiError } from "../../utils/api-error.js";
import type { ApiErrorDetail } from "../../utils/api-response.js";
import {
  APPOINTMENT_CONSULTATION_MODES,
  APPOINTMENT_STATUSES,
  type AppointmentConsultationMode,
  type AppointmentStatus,
} from "./appointment.schema.js";

const OBJECT_ID_HEX_PATTERN = /^[0-9a-fA-F]{24}$/;
const DATE_YYYY_MM_DD_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const REASON_MAX_LENGTH = 1000;
const SYMPTOMS_MAX_LENGTH = 2000;
const CANCELLATION_REASON_MAX_LENGTH = 1000;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

const BOOK_APPOINTMENT_ALLOWED_KEYS = new Set([
  "slotId",
  "consultationMode",
  "reasonForVisit",
  "symptoms",
]);

const CANCEL_APPOINTMENT_ALLOWED_KEYS = new Set(["cancellationReason"]);
const STATUS_UPDATE_ALLOWED_KEYS = new Set(["status", "cancellationReason"]);

export interface BookAppointmentInput {
  slotId: ObjectId;
  consultationMode?: AppointmentConsultationMode;
  reasonForVisit: string | null;
  symptoms: string | null;
}

export interface ListAppointmentsQuery {
  page: number;
  limit: number;
  status?: AppointmentStatus;
  date?: Date;
}

export interface CancelAppointmentInput {
  cancellationReason: string | null;
}

export interface UpdateAppointmentStatusInput {
  status: AppointmentStatus;
  cancellationReason: string | null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateAppointmentIdParam(rawId: unknown, field = "id"): ObjectId {
  if (typeof rawId !== "string" || !OBJECT_ID_HEX_PATTERN.test(rawId)) {
    throw ApiError.badRequest(`Invalid ${field} format`, [
      {
        field,
        code: "INVALID_OBJECT_ID",
        message: `${field} must be a valid 24-character hex ObjectId`,
      },
    ]);
  }
  return new ObjectId(rawId);
}

function parseOptionalText(
  value: unknown,
  field: string,
  maxLength: number,
  errors: ApiErrorDetail[],
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== "string") {
    errors.push({
      field,
      code: "INVALID_TEXT",
      message: `${field} must be a string or null`,
    });
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > maxLength) {
    errors.push({
      field,
      code: "INVALID_TEXT",
      message: `${field} must not exceed ${maxLength} characters`,
    });
    return null;
  }
  return trimmed;
}

function parseUtcDate(value: unknown, field: string, errors: ApiErrorDetail[]): Date | undefined {
  if (typeof value !== "string") {
    errors.push({
      field,
      code: "INVALID_DATE",
      message: `${field} must be an ISO date string (YYYY-MM-DD)`,
    });
    return undefined;
  }
  const trimmed = value.trim();
  const ymd = DATE_YYYY_MM_DD_PATTERN.exec(trimmed);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]);
    const day = Number(ymd[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
    if (
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() !== month - 1 ||
      parsed.getUTCDate() !== day
    ) {
      errors.push({
        field,
        code: "INVALID_DATE",
        message: `${field} is not a valid calendar date`,
      });
      return undefined;
    }
    return parsed;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    errors.push({
      field,
      code: "INVALID_DATE",
      message: `${field} must be a valid ISO date string`,
    });
    return undefined;
  }
  return new Date(
    Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate(), 0, 0, 0, 0),
  );
}

export function validateBookAppointmentInput(body: unknown): BookAppointmentInput {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!BOOK_APPOINTMENT_ALLOWED_KEYS.has(key)) {
      errors.push({
        field: key,
        code: "FIELD_NOT_ALLOWED",
        message: `Field '${key}' is not allowed when booking an appointment`,
      });
    }
  }
  if (errors.length > 0) {
    throw ApiError.badRequest("Booking payload contains disallowed fields", errors);
  }

  let slotId: ObjectId | undefined;
  if (typeof body.slotId !== "string" || !OBJECT_ID_HEX_PATTERN.test(body.slotId)) {
    errors.push({
      field: "slotId",
      code: "INVALID_SLOT_ID",
      message: "slotId must be a valid 24-character hex ObjectId",
    });
  } else {
    slotId = new ObjectId(body.slotId);
  }

  let consultationMode: AppointmentConsultationMode | undefined;
  if (body.consultationMode !== undefined) {
    if (
      typeof body.consultationMode !== "string" ||
      !(APPOINTMENT_CONSULTATION_MODES as readonly string[]).includes(body.consultationMode)
    ) {
      errors.push({
        field: "consultationMode",
        code: "INVALID_CONSULTATION_MODE",
        message: `consultationMode must be one of: ${APPOINTMENT_CONSULTATION_MODES.join(", ")}`,
      });
    } else {
      consultationMode = body.consultationMode as AppointmentConsultationMode;
    }
  }

  const reasonForVisit = parseOptionalText(
    body.reasonForVisit,
    "reasonForVisit",
    REASON_MAX_LENGTH,
    errors,
  );
  const symptoms = parseOptionalText(body.symptoms, "symptoms", SYMPTOMS_MAX_LENGTH, errors);

  if (errors.length > 0) {
    throw ApiError.badRequest("Appointment booking validation failed", errors);
  }

  return {
    slotId: slotId!,
    consultationMode,
    reasonForVisit,
    symptoms,
  };
}

export function validateCancelAppointmentInput(body: unknown): CancelAppointmentInput {
  if (body === undefined || body === null) {
    return { cancellationReason: null };
  }
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!CANCEL_APPOINTMENT_ALLOWED_KEYS.has(key)) {
      errors.push({
        field: key,
        code: "FIELD_NOT_ALLOWED",
        message: `Field '${key}' is not allowed`,
      });
    }
  }
  const cancellationReason = parseOptionalText(
    body.cancellationReason,
    "cancellationReason",
    CANCELLATION_REASON_MAX_LENGTH,
    errors,
  );

  if (errors.length > 0) {
    throw ApiError.badRequest("Cancellation validation failed", errors);
  }

  return { cancellationReason };
}

export function validateUpdateAppointmentStatusInput(
  body: unknown,
): UpdateAppointmentStatusInput {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!STATUS_UPDATE_ALLOWED_KEYS.has(key)) {
      errors.push({
        field: key,
        code: "FIELD_NOT_ALLOWED",
        message: `Field '${key}' cannot be modified through the status endpoint`,
      });
    }
  }
  if (errors.length > 0) {
    throw ApiError.badRequest("Status update contains disallowed fields", errors);
  }

  let status: AppointmentStatus | undefined;
  if (
    typeof body.status !== "string" ||
    !(APPOINTMENT_STATUSES as readonly string[]).includes(body.status)
  ) {
    errors.push({
      field: "status",
      code: "INVALID_STATUS",
      message: `status must be one of: ${APPOINTMENT_STATUSES.join(", ")}`,
    });
  } else {
    status = body.status as AppointmentStatus;
  }

  const cancellationReason = parseOptionalText(
    body.cancellationReason,
    "cancellationReason",
    CANCELLATION_REASON_MAX_LENGTH,
    errors,
  );

  if (errors.length > 0) {
    throw ApiError.badRequest("Appointment status validation failed", errors);
  }

  return { status: status!, cancellationReason };
}

function parsePositiveInt(
  raw: unknown,
  field: "page" | "limit",
  fallback: number,
  max?: number,
): number {
  if (raw === undefined || raw === "") {
    return fallback;
  }
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) {
    throw ApiError.badRequest(`Invalid ${field} query parameter`, [
      { field, code: "INVALID_QUERY_PARAM", message: `${field} must be a positive integer` },
    ]);
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || (max !== undefined && value > max)) {
    throw ApiError.badRequest(`Invalid ${field} query parameter`, [
      {
        field,
        code: "INVALID_QUERY_PARAM",
        message:
          max !== undefined
            ? `${field} must be between 1 and ${max}`
            : `${field} must be >= 1`,
      },
    ]);
  }
  return value;
}

export function validateListAppointmentsQuery(
  query: Record<string, unknown>,
): ListAppointmentsQuery {
  const page = parsePositiveInt(query.page, "page", DEFAULT_PAGE);
  const limit = parsePositiveInt(query.limit, "limit", DEFAULT_LIMIT, MAX_LIMIT);

  const errors: ApiErrorDetail[] = [];

  let status: AppointmentStatus | undefined;
  if (query.status !== undefined && query.status !== "") {
    if (
      typeof query.status !== "string" ||
      !(APPOINTMENT_STATUSES as readonly string[]).includes(query.status)
    ) {
      errors.push({
        field: "status",
        code: "INVALID_QUERY_PARAM",
        message: `status must be one of: ${APPOINTMENT_STATUSES.join(", ")}`,
      });
    } else {
      status = query.status as AppointmentStatus;
    }
  }

  let date: Date | undefined;
  if (query.date !== undefined && query.date !== "") {
    date = parseUtcDate(query.date, "date", errors);
  }

  if (errors.length > 0) {
    throw ApiError.badRequest("Invalid appointment query parameters", errors);
  }

  return { page, limit, status, date };
}
