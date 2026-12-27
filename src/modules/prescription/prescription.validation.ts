import { ObjectId } from "mongodb";
import { ApiError } from "../../utils/api-error.js";
import type { ApiErrorDetail } from "../../utils/api-response.js";
import type { PrescriptionMedicine } from "./prescription.schema.js";

const OBJECT_ID_HEX_PATTERN = /^[0-9a-fA-F]{24}$/;
const MAX_DIAGNOSIS_LENGTH = 2000;
const MAX_MEDICINES = 50;
const MAX_MEDICINE_NAME_LENGTH = 200;
const MAX_MEDICINE_DOSAGE_LENGTH = 100;
const MAX_MEDICINE_FREQUENCY_LENGTH = 100;
const MAX_MEDICINE_DURATION_LENGTH = 100;
const MAX_MEDICINE_INSTRUCTIONS_LENGTH = 500;
const MAX_TESTS = 50;
const MAX_TEST_LENGTH = 200;
const MAX_ADVICE_LENGTH = 2000;
const MAX_NOTES_LENGTH = 2000;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

const CREATE_PRESCRIPTION_ALLOWED_KEYS = new Set([
  "appointmentId",
  "diagnosis",
  "medicines",
  "tests",
  "advice",
  "followUpDate",
  "notes",
]);

const UPDATE_PRESCRIPTION_ALLOWED_KEYS = new Set([
  "diagnosis",
  "medicines",
  "tests",
  "advice",
  "followUpDate",
  "notes",
]);

export interface CreatePrescriptionPayload {
  appointmentId: ObjectId;
  diagnosis: string;
  medicines: PrescriptionMedicine[];
  tests: string[] | null;
  advice: string | null;
  followUpDate: Date | null;
  notes: string | null;
}

export interface UpdatePrescriptionPayload {
  diagnosis?: string;
  medicines?: PrescriptionMedicine[];
  tests?: string[] | null;
  advice?: string | null;
  followUpDate?: Date | null;
  notes?: string | null;
}

export interface ListPrescriptionsQuery {
  page: number;
  limit: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validatePrescriptionIdParam(rawId: unknown, field = "id"): ObjectId {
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

function validateRequiredString(
  value: unknown,
  field: string,
  maxLength: number,
  errors: ApiErrorDetail[],
): string | undefined {
  if (typeof value !== "string") {
    errors.push({
      field,
      code: "INVALID_STRING",
      message: `${field} must be a non-empty string (max ${maxLength} characters)`,
    });
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) {
    errors.push({
      field,
      code: "INVALID_STRING",
      message: `${field} must be between 1 and ${maxLength} characters`,
    });
    return undefined;
  }
  return trimmed;
}

function validateOptionalString(
  value: unknown,
  field: string,
  maxLength: number,
  errors: ApiErrorDetail[],
): string | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null) {
    return null;
  }
  if (typeof value !== "string") {
    errors.push({
      field,
      code: "INVALID_STRING",
      message: `${field} must be a string or null`,
    });
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > maxLength) {
    errors.push({
      field,
      code: "INVALID_STRING",
      message: `${field} must not exceed ${maxLength} characters`,
    });
    return undefined;
  }
  return trimmed;
}

function validateMedicines(
  value: unknown,
  errors: ApiErrorDetail[],
): PrescriptionMedicine[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_MEDICINES) {
    errors.push({
      field: "medicines",
      code: "INVALID_MEDICINES",
      message: `medicines must contain between 1 and ${MAX_MEDICINES} entries`,
    });
    return undefined;
  }

  const normalized: PrescriptionMedicine[] = [];
  for (const [index, item] of value.entries()) {
    if (!isPlainObject(item)) {
      errors.push({
        field: `medicines[${index}]`,
        code: "INVALID_MEDICINES",
        message: `medicines[${index}] must be an object`,
      });
      return undefined;
    }

    for (const key of Object.keys(item)) {
      if (
        key !== "name" &&
        key !== "dosage" &&
        key !== "frequency" &&
        key !== "duration" &&
        key !== "instructions"
      ) {
        errors.push({
          field: `medicines[${index}].${key}`,
          code: "FIELD_NOT_ALLOWED",
          message: `Unexpected field '${key}' in medicine entry`,
        });
        return undefined;
      }
    }

    const name = validateRequiredString(
      item.name,
      `medicines[${index}].name`,
      MAX_MEDICINE_NAME_LENGTH,
      errors,
    );
    const dosage = validateRequiredString(
      item.dosage,
      `medicines[${index}].dosage`,
      MAX_MEDICINE_DOSAGE_LENGTH,
      errors,
    );
    const frequency = validateRequiredString(
      item.frequency,
      `medicines[${index}].frequency`,
      MAX_MEDICINE_FREQUENCY_LENGTH,
      errors,
    );
    const duration = validateRequiredString(
      item.duration,
      `medicines[${index}].duration`,
      MAX_MEDICINE_DURATION_LENGTH,
      errors,
    );
    const instructions = validateOptionalString(
      item.instructions,
      `medicines[${index}].instructions`,
      MAX_MEDICINE_INSTRUCTIONS_LENGTH,
      errors,
    );

    if (!name || !dosage || !frequency || !duration) {
      return undefined;
    }

    normalized.push({
      name,
      dosage,
      frequency,
      duration,
      instructions: instructions ?? null,
    });
  }

  return normalized;
}

function validateTests(
  value: unknown,
  errors: ApiErrorDetail[],
): string[] | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!Array.isArray(value) || value.length > MAX_TESTS) {
    errors.push({
      field: "tests",
      code: "INVALID_TESTS",
      message: `tests must be an array of at most ${MAX_TESTS} strings, or null`,
    });
    return undefined;
  }

  const normalized: string[] = [];
  for (const [index, item] of value.entries()) {
    const valid = validateRequiredString(
      item,
      `tests[${index}]`,
      MAX_TEST_LENGTH,
      errors,
    );
    if (!valid) return undefined;
    normalized.push(valid);
  }
  return normalized;
}

function validateFollowUpDate(
  value: unknown,
  errors: ApiErrorDetail[],
): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") {
    errors.push({
      field: "followUpDate",
      code: "INVALID_FOLLOW_UP_DATE",
      message: "followUpDate must be an ISO date string or null",
    });
    return undefined;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    errors.push({
      field: "followUpDate",
      code: "INVALID_FOLLOW_UP_DATE",
      message: "followUpDate must be a valid ISO date string",
    });
    return undefined;
  }
  return parsed;
}

export function validateCreatePrescriptionInput(
  body: unknown,
): CreatePrescriptionPayload {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!CREATE_PRESCRIPTION_ALLOWED_KEYS.has(key)) {
      errors.push({
        field: key,
        code: "FIELD_NOT_ALLOWED",
        message: `Field '${key}' is not allowed when creating a prescription`,
      });
    }
  }
  if (errors.length > 0) {
    throw ApiError.badRequest("Prescription payload contains disallowed fields", errors);
  }

  let appointmentId: ObjectId | undefined;
  if (
    typeof body.appointmentId !== "string" ||
    !OBJECT_ID_HEX_PATTERN.test(body.appointmentId)
  ) {
    errors.push({
      field: "appointmentId",
      code: "INVALID_APPOINTMENT_ID",
      message: "appointmentId must be a valid 24-character hex ObjectId",
    });
  } else {
    appointmentId = new ObjectId(body.appointmentId);
  }

  const diagnosis = validateRequiredString(
    body.diagnosis,
    "diagnosis",
    MAX_DIAGNOSIS_LENGTH,
    errors,
  );
  const medicines = validateMedicines(body.medicines, errors);
  const tests = validateTests(body.tests, errors);
  const advice = validateOptionalString(body.advice, "advice", MAX_ADVICE_LENGTH, errors);
  const followUpDate = validateFollowUpDate(body.followUpDate, errors);
  const notes = validateOptionalString(body.notes, "notes", MAX_NOTES_LENGTH, errors);

  if (errors.length > 0) {
    throw ApiError.badRequest("Prescription validation failed", errors);
  }

  return {
    appointmentId: appointmentId!,
    diagnosis: diagnosis!,
    medicines: medicines!,
    tests: tests ?? null,
    advice: advice ?? null,
    followUpDate: followUpDate ?? null,
    notes: notes ?? null,
  };
}

export function validateUpdatePrescriptionInput(
  body: unknown,
): UpdatePrescriptionPayload {
  if (!isPlainObject(body)) {
    throw ApiError.badRequest("Invalid request body");
  }

  const errors: ApiErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!UPDATE_PRESCRIPTION_ALLOWED_KEYS.has(key)) {
      errors.push({
        field: key,
        code: "FIELD_NOT_ALLOWED",
        message: `Field '${key}' cannot be modified`,
      });
    }
  }
  if (errors.length > 0) {
    throw ApiError.badRequest("Prescription update contains disallowed fields", errors);
  }

  const update: UpdatePrescriptionPayload = {};
  if (body.diagnosis !== undefined) {
    update.diagnosis = validateRequiredString(
      body.diagnosis,
      "diagnosis",
      MAX_DIAGNOSIS_LENGTH,
      errors,
    );
  }
  if (body.medicines !== undefined) {
    update.medicines = validateMedicines(body.medicines, errors);
  }
  const tests = validateTests(body.tests, errors);
  if (tests !== undefined) update.tests = tests;

  const advice = validateOptionalString(body.advice, "advice", MAX_ADVICE_LENGTH, errors);
  if (advice !== undefined) update.advice = advice;

  const followUpDate = validateFollowUpDate(body.followUpDate, errors);
  if (followUpDate !== undefined) update.followUpDate = followUpDate;

  const notes = validateOptionalString(body.notes, "notes", MAX_NOTES_LENGTH, errors);
  if (notes !== undefined) update.notes = notes;

  if (errors.length > 0) {
    throw ApiError.badRequest("Prescription validation failed", errors);
  }

  if (Object.keys(update).length === 0) {
    throw ApiError.badRequest("At least one editable field must be provided", [
      { code: "EMPTY_UPDATE", message: "Provide at least one prescription field to update" },
    ]);
  }

  return update;
}

export function validateListPrescriptionsQuery(
  query: Record<string, unknown>,
): ListPrescriptionsQuery {
  const parseIntParam = (raw: unknown, field: "page" | "limit", fallback: number, max?: number) => {
    if (raw === undefined || raw === "") return fallback;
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
  };

  return {
    page: parseIntParam(query.page, "page", DEFAULT_PAGE),
    limit: parseIntParam(query.limit, "limit", DEFAULT_LIMIT, MAX_LIMIT),
  };
}
