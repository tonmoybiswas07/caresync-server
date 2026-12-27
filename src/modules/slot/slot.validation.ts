import { ObjectId } from "mongodb";
import { ApiError } from "../../utils/api-error.js";
import type { ApiErrorDetail } from "../../utils/api-response.js";
import {
  SLOT_CONSULTATION_MODES,
  SLOT_STATUSES,
  SLOT_TIME_PATTERN,
  type SlotConsultationMode,
  type SlotStatus,
} from "./slot.schema.js";

const OBJECT_ID_HEX_PATTERN = /^[0-9a-fA-F]{24}$/;
const DATE_YYYY_MM_DD_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const SLOT_TIME_REGEX = new RegExp(SLOT_TIME_PATTERN);
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

const CREATE_SLOT_ALLOWED_KEYS = new Set([
  "clinicId",
  "date",
  "startTime",
  "endTime",
  "consultationFee",
  "consultationMode",
]);

const UPDATE_SLOT_ALLOWED_KEYS = new Set([
  "clinicId",
  "date",
  "startTime",
  "endTime",
  "consultationFee",
  "consultationMode",
  "status",
]);

export interface CreateMySlotInput {
  clinicId: ObjectId | null;
  date: Date;
  startTime: string;
  endTime: string;
  consultationFee: number;
  consultationMode: SlotConsultationMode;
}

export interface UpdateMySlotInput {
  clinicId?: ObjectId | null;
  date?: Date;
  startTime?: string;
  endTime?: string;
  consultationFee?: number;
  consultationMode?: SlotConsultationMode;
  status?: "available" | "blocked";
}

export interface ListSlotsQuery {
  page: number;
  limit: number;
  date?: Date;
  status?: SlotStatus;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateSlotIdParam(rawId: unknown, field = "id"): ObjectId {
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

function parseUtcDate(value: unknown, field: string, errors: ApiErrorDetail[]): Date | undefined {
  if (typeof value !== "string") {
    errors.push({
      field,
      code: "INVALID_DATE",
      message: `${field} must be an ISO date string (YYYY-MM-DD or ISO-8601)`,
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

function assertNotPastDate(date: Date, now: Date, errors: ApiErrorDetail[]): void {
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0);
  if (date.getTime() < todayUtc) {
    errors.push({
      field: "date",
      code: "PAST_DATE_NOT_ALLOWED",
      message: "Slot date cannot be in the past",
    });
  }
}

function parseTime(
  value: unknown,
  field: "startTime" | "endTime",
  errors: ApiErrorDetail[],
): string | undefined {
  if (typeof value !== "string") {
    errors.push({
      field,
      code: "INVALID_TIME_FORMAT",
      message: `${field} must be a string in 24-hour HH:MM format`,
    });
    return undefined;
  }
  const trimmed = value.trim();
  if (!SLOT_TIME_REGEX.test(trimmed)) {
    errors.push({
      field,
      code: "INVALID_TIME_FORMAT",
      message: `${field} must be in 24-hour HH:MM format (00:00-23:59)`,
    });
    return undefined;
  }
  return trimmed;
}

function parseOptionalClinicId(
  value: unknown,
  errors: ApiErrorDetail[],
): ObjectId | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null) {
    return null;
  }
  if (typeof value !== "string" || !OBJECT_ID_HEX_PATTERN.test(value)) {
    errors.push({
      field: "clinicId",
      code: "INVALID_CLINIC_ID",
      message: "clinicId must be a valid 24-character hex ObjectId or null",
    });
    return undefined;
  }
  return new ObjectId(value);
}

export function validateCreateSlotInput(
  body: unknown,
  now: Date = new Date(),
): CreateMySlotInput {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!CREATE_SLOT_ALLOWED_KEYS.has(key)) {
      errors.push({
        field: key,
        code: "FIELD_NOT_ALLOWED",
        message: `Field '${key}' is not allowed`,
      });
    }
  }
  if (errors.length > 0) {
    throw ApiError.badRequest("Slot payload contains disallowed fields", errors);
  }

  const clinicId = parseOptionalClinicId(body.clinicId, errors) ?? null;
  const date = parseUtcDate(body.date, "date", errors);
  if (date) {
    assertNotPastDate(date, now, errors);
  }
  const startTime = parseTime(body.startTime, "startTime", errors);
  const endTime = parseTime(body.endTime, "endTime", errors);
  if (startTime && endTime && endTime <= startTime) {
    errors.push({
      field: "endTime",
      code: "INVALID_TIME_RANGE",
      message: "endTime must be later than startTime",
    });
  }

  let consultationFee: number | undefined;
  if (
    typeof body.consultationFee !== "number" ||
    !Number.isFinite(body.consultationFee) ||
    body.consultationFee <= 0
  ) {
    errors.push({
      field: "consultationFee",
      code: "INVALID_CONSULTATION_FEE",
      message: "consultationFee must be a positive number",
    });
  } else {
    consultationFee = body.consultationFee;
  }

  let consultationMode: SlotConsultationMode | undefined;
  if (
    typeof body.consultationMode !== "string" ||
    !(SLOT_CONSULTATION_MODES as readonly string[]).includes(body.consultationMode)
  ) {
    errors.push({
      field: "consultationMode",
      code: "INVALID_CONSULTATION_MODE",
      message: `consultationMode must be one of: ${SLOT_CONSULTATION_MODES.join(", ")}`,
    });
  } else {
    consultationMode = body.consultationMode as SlotConsultationMode;
  }

  if (errors.length > 0) {
    throw ApiError.badRequest("Slot validation failed", errors);
  }

  return {
    clinicId,
    date: date!,
    startTime: startTime!,
    endTime: endTime!,
    consultationFee: consultationFee!,
    consultationMode: consultationMode!,
  };
}

export function validateUpdateSlotInput(
  body: unknown,
  now: Date = new Date(),
): UpdateMySlotInput {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!UPDATE_SLOT_ALLOWED_KEYS.has(key)) {
      errors.push({
        field: key,
        code: "FIELD_NOT_ALLOWED",
        message: `Field '${key}' cannot be modified`,
      });
    }
  }
  if (errors.length > 0) {
    throw ApiError.badRequest("Slot update contains disallowed fields", errors);
  }

  const update: UpdateMySlotInput = {};

  if (body.clinicId !== undefined) {
    const clinicId = parseOptionalClinicId(body.clinicId, errors);
    if (clinicId !== undefined) update.clinicId = clinicId;
  }
  if (body.date !== undefined) {
    const date = parseUtcDate(body.date, "date", errors);
    if (date) {
      assertNotPastDate(date, now, errors);
      update.date = date;
    }
  }
  if (body.startTime !== undefined) {
    const startTime = parseTime(body.startTime, "startTime", errors);
    if (startTime !== undefined) update.startTime = startTime;
  }
  if (body.endTime !== undefined) {
    const endTime = parseTime(body.endTime, "endTime", errors);
    if (endTime !== undefined) update.endTime = endTime;
  }
  if (body.consultationFee !== undefined) {
    if (
      typeof body.consultationFee !== "number" ||
      !Number.isFinite(body.consultationFee) ||
      body.consultationFee <= 0
    ) {
      errors.push({
        field: "consultationFee",
        code: "INVALID_CONSULTATION_FEE",
        message: "consultationFee must be a positive number",
      });
    } else {
      update.consultationFee = body.consultationFee;
    }
  }
  if (body.consultationMode !== undefined) {
    if (
      typeof body.consultationMode !== "string" ||
      !(SLOT_CONSULTATION_MODES as readonly string[]).includes(body.consultationMode)
    ) {
      errors.push({
        field: "consultationMode",
        code: "INVALID_CONSULTATION_MODE",
        message: `consultationMode must be one of: ${SLOT_CONSULTATION_MODES.join(", ")}`,
      });
    } else {
      update.consultationMode = body.consultationMode as SlotConsultationMode;
    }
  }
  if (body.status !== undefined) {
    if (body.status !== "available" && body.status !== "blocked") {
      errors.push({
        field: "status",
        code: "INVALID_STATUS_TRANSITION",
        message: "status may only be set to 'available' or 'blocked'",
      });
    } else {
      update.status = body.status;
    }
  }

  if (errors.length > 0) {
    throw ApiError.badRequest("Slot validation failed", errors);
  }

  if (Object.keys(update).length === 0) {
    throw ApiError.badRequest("At least one editable field must be provided", [
      { code: "EMPTY_UPDATE", message: "Provide at least one slot field to update" },
    ]);
  }

  return update;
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

export function validateListSlotsQuery(
  query: Record<string, unknown>,
  allowStatusFilter: boolean,
): ListSlotsQuery {
  const page = parsePositiveInt(query.page, "page", DEFAULT_PAGE);
  const limit = parsePositiveInt(query.limit, "limit", DEFAULT_LIMIT, MAX_LIMIT);

  const errors: ApiErrorDetail[] = [];

  let date: Date | undefined;
  if (query.date !== undefined && query.date !== "") {
    date = parseUtcDate(query.date, "date", errors);
  }

  let status: SlotStatus | undefined;
  if (allowStatusFilter && query.status !== undefined && query.status !== "") {
    if (
      typeof query.status !== "string" ||
      !(SLOT_STATUSES as readonly string[]).includes(query.status)
    ) {
      errors.push({
        field: "status",
        code: "INVALID_QUERY_PARAM",
        message: `status must be one of: ${SLOT_STATUSES.join(", ")}`,
      });
    } else {
      status = query.status as SlotStatus;
    }
  }

  if (errors.length > 0) {
    throw ApiError.badRequest("Invalid slot query parameters", errors);
  }

  return { page, limit, date, status };
}
