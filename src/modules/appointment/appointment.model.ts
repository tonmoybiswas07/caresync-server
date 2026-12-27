import { ObjectId, type Collection, type Db } from "mongodb";
import { getDatabase } from "../../config/database.js";
import {
  checkDoctorClinicAssignment,
  getDoctorProfileCollection,
  type DoctorClinicAssignmentIssue,
} from "../doctor-profile/doctor-profile.model.js";
import { getSlotCollection } from "../slot/slot.model.js";
import { getUserCollection } from "../user/user.model.js";
import {
  APPOINTMENT_COLLECTION_NAME,
  APPOINTMENT_CONSULTATION_MODES,
  APPOINTMENT_DEFAULT_PAYMENT_STATUS,
  APPOINTMENT_DEFAULT_STATUS,
  APPOINTMENT_PAYMENT_STATUSES,
  APPOINTMENT_STATUSES,
  APPOINTMENT_TIME_PATTERN,
  appointmentCollectionValidator,
  appointmentIndexes,
  type AppointmentDocument,
  type CreateAppointmentInput,
} from "./appointment.schema.js";

export {
  APPOINTMENT_ACTIVE_STATUSES,
  APPOINTMENT_COLLECTION_NAME,
  APPOINTMENT_CONSULTATION_MODES,
  APPOINTMENT_DEFAULT_PAYMENT_STATUS,
  APPOINTMENT_DEFAULT_STATUS,
  APPOINTMENT_PAYMENT_STATUSES,
  APPOINTMENT_STATUSES,
  appointmentCollectionValidator,
  appointmentIndexes,
} from "./appointment.schema.js";
export type {
  AppointmentConsultationMode,
  AppointmentDocument,
  AppointmentPaymentStatus,
  AppointmentStatus,
  CreateAppointmentInput,
} from "./appointment.schema.js";

const NAMESPACE_EXISTS_ERROR_CODE = 48;
const APPOINTMENT_TIME_REGEX = new RegExp(APPOINTMENT_TIME_PATTERN);

export const APPOINTMENT_VALIDATION_ERROR_CODES = [
  "INVALID_PATIENT_ID",
  "INVALID_DOCTOR_ID",
  "INVALID_CLINIC_ID",
  "INVALID_SLOT_ID",
  "INVALID_APPOINTMENT_DATE",
  "INVALID_TIME_FORMAT",
  "INVALID_TIME_RANGE",
  "INVALID_CONSULTATION_FEE",
  "INVALID_CONSULTATION_MODE",
  "INVALID_STATUS",
  "INVALID_PAYMENT_STATUS",
  "INVALID_CANCELLED_BY",
  "INVALID_COMPLETED_AT",
  "INVALID_TEXT",
  "PATIENT_NOT_FOUND",
  "INVALID_PATIENT_ROLE",
  "DOCTOR_NOT_FOUND",
  "CLINIC_NOT_FOUND",
  "CLINIC_INACTIVE",
  "CLINIC_NOT_ASSIGNED",
  "SLOT_NOT_FOUND",
  "SLOT_NOT_AVAILABLE",
  "SLOT_DOCTOR_MISMATCH",
  "SLOT_CLINIC_MISMATCH",
  "SLOT_DATE_MISMATCH",
  "SLOT_TIME_MISMATCH",
  "SLOT_MODE_MISMATCH",
  "SLOT_FEE_MISMATCH",
] as const;
export type AppointmentValidationErrorCode =
  (typeof APPOINTMENT_VALIDATION_ERROR_CODES)[number];

export type AppointmentValidationField = keyof CreateAppointmentInput;

/** Error thrown when an appointment input fails validation before reaching MongoDB. */
export class AppointmentValidationError extends Error {
  readonly code: AppointmentValidationErrorCode;
  readonly field: AppointmentValidationField;

  constructor(
    code: AppointmentValidationErrorCode,
    field: AppointmentValidationField,
    message: string,
  ) {
    super(message);
    this.name = "AppointmentValidationError";
    this.code = code;
    this.field = field;
  }
}

type AppointmentObjectIdField =
  | "patientId"
  | "doctorId"
  | "clinicId"
  | "slotId"
  | "cancelledBy";

type AppointmentTextField = "reasonForVisit" | "symptoms" | "cancellationReason";

const OBJECT_ID_ERROR_CODES: Record<AppointmentObjectIdField, AppointmentValidationErrorCode> = {
  patientId: "INVALID_PATIENT_ID",
  doctorId: "INVALID_DOCTOR_ID",
  clinicId: "INVALID_CLINIC_ID",
  slotId: "INVALID_SLOT_ID",
  cancelledBy: "INVALID_CANCELLED_BY",
};

function resolveDatabase(database?: Db): Db {
  const db = database ?? getDatabase();
  if (!db) {
    throw new Error(
      "Database is not connected. Call connectToDatabase() before using the Appointment model.",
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

function validateObjectId(value: unknown, field: AppointmentObjectIdField): ObjectId {
  if (!(value instanceof ObjectId)) {
    throw new AppointmentValidationError(
      OBJECT_ID_ERROR_CODES[field],
      field,
      `${field} must be a valid MongoDB ObjectId.`,
    );
  }
  return value;
}

function normalizeOptionalObjectId(
  value: unknown,
  field: "clinicId" | "cancelledBy",
): ObjectId | null {
  if (value === undefined || value === null) {
    return null;
  }
  return validateObjectId(value, field);
}

function normalizeAppointmentDate(value: unknown): Date {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new AppointmentValidationError(
      "INVALID_APPOINTMENT_DATE",
      "appointmentDate",
      "appointmentDate must be a valid Date.",
    );
  }

  const normalized = new Date(value.getTime());
  normalized.setUTCHours(0, 0, 0, 0);
  return normalized;
}

function normalizeAppointmentTime(value: unknown, field: "startTime" | "endTime"): string {
  if (typeof value !== "string") {
    throw new AppointmentValidationError(
      "INVALID_TIME_FORMAT",
      field,
      `${field} must be a string in 24-hour HH:MM format.`,
    );
  }

  const trimmed = value.trim();
  if (!APPOINTMENT_TIME_REGEX.test(trimmed)) {
    throw new AppointmentValidationError(
      "INVALID_TIME_FORMAT",
      field,
      `${field} must be in 24-hour HH:MM format (00:00-23:59).`,
    );
  }
  return trimmed;
}

function validateConsultationFee(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new AppointmentValidationError(
      "INVALID_CONSULTATION_FEE",
      "consultationFee",
      "consultationFee must be a positive number.",
    );
  }
  return value;
}

function normalizeOptionalText(value: unknown, field: AppointmentTextField): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== "string") {
    throw new AppointmentValidationError(
      "INVALID_TEXT",
      field,
      `${field} must be a string or null.`,
    );
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeCompletedAt(value: unknown): Date | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new AppointmentValidationError(
      "INVALID_COMPLETED_AT",
      "completedAt",
      "completedAt must be a valid Date or null.",
    );
  }
  return new Date(value.getTime());
}

function throwClinicAssignmentIssue(issue: DoctorClinicAssignmentIssue): never {
  if (issue === "CLINIC_NOT_FOUND") {
    throw new AppointmentValidationError(
      "CLINIC_NOT_FOUND",
      "clinicId",
      "clinicId does not reference an existing Clinic.",
    );
  }
  if (issue === "CLINIC_INACTIVE") {
    throw new AppointmentValidationError(
      "CLINIC_INACTIVE",
      "clinicId",
      "Only active clinics can be referenced by an appointment.",
    );
  }
  throw new AppointmentValidationError(
    "CLINIC_NOT_ASSIGNED",
    "clinicId",
    "clinicId must be assigned to the appointment's doctor profile.",
  );
}

async function validateAppointmentRelationships(
  database: Db,
  values: {
    patientId: ObjectId;
    doctorId: ObjectId;
    clinicId: ObjectId | null;
    slotId: ObjectId;
    appointmentDate: Date;
    startTime: string;
    endTime: string;
    consultationMode: AppointmentDocument["consultationMode"];
    consultationFee: number;
  },
): Promise<void> {
  const patient = await getUserCollection(database).findOne(
    { _id: values.patientId },
    { projection: { _id: 1, role: 1 } },
  );
  if (!patient) {
    throw new AppointmentValidationError(
      "PATIENT_NOT_FOUND",
      "patientId",
      "patientId does not reference an existing User.",
    );
  }
  if (patient.role !== "patient") {
    throw new AppointmentValidationError(
      "INVALID_PATIENT_ROLE",
      "patientId",
      "patientId must reference a User with the patient role.",
    );
  }

  const doctorProfile = await getDoctorProfileCollection(database).findOne(
    { _id: values.doctorId },
    { projection: { _id: 1, clinicIds: 1 } },
  );
  if (!doctorProfile) {
    throw new AppointmentValidationError(
      "DOCTOR_NOT_FOUND",
      "doctorId",
      "doctorId does not reference an existing DoctorProfile.",
    );
  }

  if (values.clinicId !== null) {
    const clinicIssue = await checkDoctorClinicAssignment(
      doctorProfile,
      values.clinicId,
      database,
    );
    if (clinicIssue) {
      throwClinicAssignmentIssue(clinicIssue);
    }
  }

  const slot = await getSlotCollection(database).findOne({ _id: values.slotId });
  if (!slot) {
    throw new AppointmentValidationError(
      "SLOT_NOT_FOUND",
      "slotId",
      "slotId does not reference an existing Slot.",
    );
  }
  if (slot.status !== "available") {
    throw new AppointmentValidationError(
      "SLOT_NOT_AVAILABLE",
      "slotId",
      `Only available slots can be booked (current status: ${slot.status}).`,
    );
  }
  if (!slot.doctorId.equals(values.doctorId)) {
    throw new AppointmentValidationError(
      "SLOT_DOCTOR_MISMATCH",
      "slotId",
      "slotId belongs to a different doctor profile than doctorId.",
    );
  }

  const slotClinicId = slot.clinicId ?? null;
  if (slotClinicId !== null) {
    if (values.clinicId === null || !values.clinicId.equals(slotClinicId)) {
      throw new AppointmentValidationError(
        "SLOT_CLINIC_MISMATCH",
        "clinicId",
        "clinicId must match the referenced slot's clinicId.",
      );
    }
  }

  if (slot.date.getTime() !== values.appointmentDate.getTime()) {
    throw new AppointmentValidationError(
      "SLOT_DATE_MISMATCH",
      "appointmentDate",
      "appointmentDate must match the referenced slot date.",
    );
  }
  if (
    slot.startTime !== values.startTime ||
    slot.endTime !== values.endTime
  ) {
    throw new AppointmentValidationError(
      "SLOT_TIME_MISMATCH",
      "startTime",
      "startTime and endTime must match the referenced slot.",
    );
  }
  if (slot.consultationMode !== values.consultationMode) {
    throw new AppointmentValidationError(
      "SLOT_MODE_MISMATCH",
      "consultationMode",
      "consultationMode must match the referenced slot.",
    );
  }
  if (slot.consultationFee !== values.consultationFee) {
    throw new AppointmentValidationError(
      "SLOT_FEE_MISMATCH",
      "consultationFee",
      "consultationFee must match the referenced slot.",
    );
  }
}

async function ensureAppointmentCollection(database: Db): Promise<void> {
  const collectionExists = await database
    .listCollections({ name: APPOINTMENT_COLLECTION_NAME }, { nameOnly: true })
    .hasNext();

  if (collectionExists) {
    return;
  }

  try {
    await database.createCollection<AppointmentDocument>(APPOINTMENT_COLLECTION_NAME, {
      validator: appointmentCollectionValidator,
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

export function getAppointmentCollection(database?: Db): Collection<AppointmentDocument> {
  return resolveDatabase(database).collection<AppointmentDocument>(APPOINTMENT_COLLECTION_NAME);
}

/**
 * Creates the appointments collection with its JSON Schema validator (if missing)
 * and ensures the model's indexes exist. Safe to call on every startup.
 */
export async function initializeAppointmentModel(
  database?: Db,
): Promise<Collection<AppointmentDocument>> {
  const db = resolveDatabase(database);
  await ensureAppointmentCollection(db);

  const collection = getAppointmentCollection(db);
  await collection.createIndexes(appointmentIndexes);
  return collection;
}

/**
 * Inserts a new appointment after validating references, appointment/slot
 * consistency, date, time range, fee, enums and optional fields. The patient
 * must be an existing patient User, the doctor must be an existing
 * DoctorProfile, the slot must exist and be available for the same doctor, and
 * date, times, mode, fee and any clinic-specific slot must match. Dates are
 * normalized to UTC midnight. The partial unique slotId_1_active_unique index
 * rejects a second pending, confirmed or in_progress appointment for the same
 * slot (MongoDB error code 11000).
 */
export async function createAppointment(
  input: CreateAppointmentInput,
  database?: Db,
): Promise<AppointmentDocument> {
  const db = resolveDatabase(database);

  const patientId = validateObjectId(input.patientId, "patientId");
  const doctorId = validateObjectId(input.doctorId, "doctorId");
  const clinicId = normalizeOptionalObjectId(input.clinicId, "clinicId");
  const slotId = validateObjectId(input.slotId, "slotId");
  const appointmentDate = normalizeAppointmentDate(input.appointmentDate);
  const startTime = normalizeAppointmentTime(input.startTime, "startTime");
  const endTime = normalizeAppointmentTime(input.endTime, "endTime");

  if (endTime <= startTime) {
    throw new AppointmentValidationError(
      "INVALID_TIME_RANGE",
      "endTime",
      "endTime must be later than startTime.",
    );
  }

  const consultationFee = validateConsultationFee(input.consultationFee);

  if (!APPOINTMENT_CONSULTATION_MODES.includes(input.consultationMode)) {
    throw new AppointmentValidationError(
      "INVALID_CONSULTATION_MODE",
      "consultationMode",
      `consultationMode must be one of: ${APPOINTMENT_CONSULTATION_MODES.join(", ")}.`,
    );
  }

  const status = input.status === undefined ? APPOINTMENT_DEFAULT_STATUS : input.status;
  if (!APPOINTMENT_STATUSES.includes(status)) {
    throw new AppointmentValidationError(
      "INVALID_STATUS",
      "status",
      `status must be one of: ${APPOINTMENT_STATUSES.join(", ")}.`,
    );
  }

  const paymentStatus =
    input.paymentStatus === undefined
      ? APPOINTMENT_DEFAULT_PAYMENT_STATUS
      : input.paymentStatus;
  if (!APPOINTMENT_PAYMENT_STATUSES.includes(paymentStatus)) {
    throw new AppointmentValidationError(
      "INVALID_PAYMENT_STATUS",
      "paymentStatus",
      `paymentStatus must be one of: ${APPOINTMENT_PAYMENT_STATUSES.join(", ")}.`,
    );
  }

  const reasonForVisit = normalizeOptionalText(input.reasonForVisit, "reasonForVisit");
  const symptoms = normalizeOptionalText(input.symptoms, "symptoms");
  const cancellationReason = normalizeOptionalText(
    input.cancellationReason,
    "cancellationReason",
  );
  const cancelledBy = normalizeOptionalObjectId(input.cancelledBy, "cancelledBy");
  const completedAt = normalizeCompletedAt(input.completedAt);

  await validateAppointmentRelationships(db, {
    patientId,
    doctorId,
    clinicId,
    slotId,
    appointmentDate,
    startTime,
    endTime,
    consultationMode: input.consultationMode,
    consultationFee,
  });

  const now = new Date();
  const appointment: AppointmentDocument = {
    _id: new ObjectId(),
    patientId,
    doctorId,
    clinicId,
    slotId,
    appointmentDate,
    startTime,
    endTime,
    consultationMode: input.consultationMode,
    consultationFee,
    reasonForVisit,
    symptoms,
    status,
    paymentStatus,
    cancellationReason,
    cancelledBy,
    completedAt,
    createdAt: now,
    updatedAt: now,
  };

  await getAppointmentCollection(db).insertOne(appointment);
  return appointment;
}
