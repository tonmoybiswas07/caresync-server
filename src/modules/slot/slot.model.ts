import { ObjectId, type Collection, type Db } from "mongodb";
import { getDatabase } from "../../config/database.js";
import {
  checkDoctorClinicAssignment,
  getDoctorProfileCollection,
  type DoctorClinicAssignmentIssue,
} from "../doctor-profile/doctor-profile.model.js";
import {
  SLOT_COLLECTION_NAME,
  SLOT_CONSULTATION_MODES,
  SLOT_DEFAULT_STATUS,
  SLOT_STATUSES,
  SLOT_TIME_PATTERN,
  slotCollectionValidator,
  slotIndexes,
  type CreateSlotInput,
  type SlotDocument,
} from "./slot.schema.js";

export {
  SLOT_COLLECTION_NAME,
  SLOT_CONSULTATION_MODES,
  SLOT_DEFAULT_STATUS,
  SLOT_STATUSES,
  slotCollectionValidator,
  slotIndexes,
} from "./slot.schema.js";
export type {
  CreateSlotInput,
  SlotConsultationMode,
  SlotDocument,
  SlotStatus,
} from "./slot.schema.js";

const NAMESPACE_EXISTS_ERROR_CODE = 48;
const SLOT_TIME_REGEX = new RegExp(SLOT_TIME_PATTERN);

export const SLOT_VALIDATION_ERROR_CODES = [
  "INVALID_DOCTOR_ID",
  "INVALID_CLINIC_ID",
  "INVALID_DATE",
  "INVALID_TIME_FORMAT",
  "INVALID_TIME_RANGE",
  "INVALID_CONSULTATION_FEE",
  "INVALID_CONSULTATION_MODE",
  "INVALID_STATUS",
  "DOCTOR_NOT_FOUND",
  "CLINIC_NOT_FOUND",
  "CLINIC_INACTIVE",
  "CLINIC_NOT_ASSIGNED",
] as const;
export type SlotValidationErrorCode = (typeof SLOT_VALIDATION_ERROR_CODES)[number];

export type SlotValidationField =
  | "doctorId"
  | "clinicId"
  | "date"
  | "startTime"
  | "endTime"
  | "consultationFee"
  | "consultationMode"
  | "status";

/** Error thrown when a slot input fails validation before reaching MongoDB. */
export class SlotValidationError extends Error {
  readonly code: SlotValidationErrorCode;
  readonly field: SlotValidationField;

  constructor(code: SlotValidationErrorCode, field: SlotValidationField, message: string) {
    super(message);
    this.name = "SlotValidationError";
    this.code = code;
    this.field = field;
  }
}

function resolveDatabase(database?: Db): Db {
  const db = database ?? getDatabase();
  if (!db) {
    throw new Error(
      "Database is not connected. Call connectToDatabase() before using the Slot model.",
    );
  }
  return db;
}

function hasMongoErrorCode(error: unknown, code: number): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "number" &&
    error.code === code
  );
}

function validateObjectId(value: unknown, field: "doctorId" | "clinicId"): ObjectId {
  if (!(value instanceof ObjectId)) {
    throw new SlotValidationError(
      field === "doctorId" ? "INVALID_DOCTOR_ID" : "INVALID_CLINIC_ID",
      field,
      `${field} must be a valid MongoDB ObjectId.`,
    );
  }
  return value;
}

function normalizeSlotDate(value: unknown): Date {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new SlotValidationError("INVALID_DATE", "date", "date must be a valid Date.");
  }

  const normalized = new Date(value.getTime());
  normalized.setUTCHours(0, 0, 0, 0);
  return normalized;
}

function normalizeSlotTime(value: unknown, field: "startTime" | "endTime"): string {
  if (typeof value !== "string") {
    throw new SlotValidationError(
      "INVALID_TIME_FORMAT",
      field,
      `${field} must be a string in 24-hour HH:MM format.`,
    );
  }

  const trimmed = value.trim();
  if (!SLOT_TIME_REGEX.test(trimmed)) {
    throw new SlotValidationError(
      "INVALID_TIME_FORMAT",
      field,
      `${field} must be in 24-hour HH:MM format (00:00-23:59).`,
    );
  }
  return trimmed;
}

function throwClinicAssignmentIssue(issue: DoctorClinicAssignmentIssue): never {
  if (issue === "CLINIC_NOT_FOUND") {
    throw new SlotValidationError(
      "CLINIC_NOT_FOUND",
      "clinicId",
      "clinicId does not reference an existing Clinic.",
    );
  }
  if (issue === "CLINIC_INACTIVE") {
    throw new SlotValidationError(
      "CLINIC_INACTIVE",
      "clinicId",
      "Only active clinics can be referenced by a slot.",
    );
  }
  throw new SlotValidationError(
    "CLINIC_NOT_ASSIGNED",
    "clinicId",
    "clinicId must be assigned to the slot's doctor profile.",
  );
}

function validateConsultationFee(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new SlotValidationError(
      "INVALID_CONSULTATION_FEE",
      "consultationFee",
      "consultationFee must be a positive number.",
    );
  }
  return value;
}

async function ensureSlotCollection(database: Db): Promise<void> {
  const collectionExists = await database
    .listCollections({ name: SLOT_COLLECTION_NAME }, { nameOnly: true })
    .hasNext();

  if (collectionExists) {
    return;
  }

  try {
    await database.createCollection<SlotDocument>(SLOT_COLLECTION_NAME, {
      validator: slotCollectionValidator,
      validationLevel: "strict",
      validationAction: "error",
    });
  } catch (error) {
    // Another process may have created the collection between the check and createCollection().
    if (!hasMongoErrorCode(error, NAMESPACE_EXISTS_ERROR_CODE)) {
      throw error;
    }
  }
}

export function getSlotCollection(database?: Db): Collection<SlotDocument> {
  return resolveDatabase(database).collection<SlotDocument>(SLOT_COLLECTION_NAME);
}

/**
 * Creates the slots collection with its JSON Schema validator (if missing)
 * and ensures the model's indexes exist. Safe to call on every startup.
 */
export async function initializeSlotModel(database?: Db): Promise<Collection<SlotDocument>> {
  const db = resolveDatabase(database);
  await ensureSlotCollection(db);

  const collection = getSlotCollection(db);
  await collection.createIndexes(slotIndexes);
  return collection;
}

/**
 * Inserts a new available slot after validating its references, date, time
 * range, fee, mode and status. doctorId must reference an existing
 * DoctorProfile. When clinicId is provided it must reference an existing active
 * Clinic assigned to that doctor profile. Dates are normalized to UTC midnight.
 * Duplicate doctor/date/time slots are rejected by the unique index (MongoDB
 * error code 11000).
 */
export async function createSlot(
  input: CreateSlotInput,
  database?: Db,
): Promise<SlotDocument> {
  const db = resolveDatabase(database);

  const doctorId = validateObjectId(input.doctorId, "doctorId");
  const clinicId =
    input.clinicId === undefined || input.clinicId === null
      ? null
      : validateObjectId(input.clinicId, "clinicId");
  const date = normalizeSlotDate(input.date);
  const startTime = normalizeSlotTime(input.startTime, "startTime");
  const endTime = normalizeSlotTime(input.endTime, "endTime");

  if (endTime <= startTime) {
    throw new SlotValidationError(
      "INVALID_TIME_RANGE",
      "endTime",
      "endTime must be later than startTime.",
    );
  }

  const consultationFee = validateConsultationFee(input.consultationFee);

  if (!SLOT_CONSULTATION_MODES.includes(input.consultationMode)) {
    throw new SlotValidationError(
      "INVALID_CONSULTATION_MODE",
      "consultationMode",
      `consultationMode must be one of: ${SLOT_CONSULTATION_MODES.join(", ")}.`,
    );
  }

  const status = input.status === undefined ? SLOT_DEFAULT_STATUS : input.status;
  if (!SLOT_STATUSES.includes(status)) {
    throw new SlotValidationError(
      "INVALID_STATUS",
      "status",
      `status must be one of: ${SLOT_STATUSES.join(", ")}.`,
    );
  }

  const doctorProfile = await getDoctorProfileCollection(db).findOne(
    { _id: doctorId },
    { projection: { _id: 1, clinicIds: 1 } },
  );
  if (!doctorProfile) {
    throw new SlotValidationError(
      "DOCTOR_NOT_FOUND",
      "doctorId",
      "doctorId does not reference an existing DoctorProfile.",
    );
  }

  if (clinicId !== null) {
    const clinicIssue = await checkDoctorClinicAssignment(doctorProfile, clinicId, db);
    if (clinicIssue) {
      throwClinicAssignmentIssue(clinicIssue);
    }
  }

  const now = new Date();
  const slot: SlotDocument = {
    _id: new ObjectId(),
    doctorId,
    clinicId,
    date,
    startTime,
    endTime,
    consultationFee,
    consultationMode: input.consultationMode,
    status,
    createdAt: now,
    updatedAt: now,
  };

  await getSlotCollection(db).insertOne(slot);
  return slot;
}
