import { ObjectId, type Collection, type Db } from "mongodb";
import { getDatabase } from "../../config/database.js";
import { getAppointmentCollection } from "../appointment/appointment.model.js";
import { getDoctorProfileCollection } from "../doctor-profile/doctor-profile.model.js";
import { getUserCollection } from "../user/user.model.js";
import {
  PRESCRIPTION_COLLECTION_NAME,
  PRESCRIPTION_ELIGIBLE_APPOINTMENT_STATUSES,
  prescriptionCollectionValidator,
  prescriptionIndexes,
  type CreatePrescriptionInput,
  type PrescriptionDocument,
  type PrescriptionMedicine,
} from "./prescription.schema.js";

export {
  PRESCRIPTION_COLLECTION_NAME,
  PRESCRIPTION_ELIGIBLE_APPOINTMENT_STATUSES,
  PRESCRIPTION_NON_BLANK_PATTERN,
  prescriptionCollectionValidator,
  prescriptionIndexes,
} from "./prescription.schema.js";
export type {
  CreatePrescriptionInput,
  PrescriptionDocument,
  PrescriptionMedicine,
} from "./prescription.schema.js";

const NAMESPACE_EXISTS_ERROR_CODE = 48;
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

export const PRESCRIPTION_VALIDATION_ERROR_CODES = [
  "INVALID_APPOINTMENT_ID",
  "INVALID_PATIENT_ID",
  "INVALID_DOCTOR_ID",
  "INVALID_DIAGNOSIS",
  "INVALID_MEDICINES",
  "INVALID_MEDICINE_NAME",
  "INVALID_MEDICINE_DOSAGE",
  "INVALID_MEDICINE_FREQUENCY",
  "INVALID_MEDICINE_DURATION",
  "INVALID_MEDICINE_INSTRUCTIONS",
  "INVALID_TESTS",
  "INVALID_ADVICE",
  "INVALID_FOLLOW_UP_DATE",
  "INVALID_NOTES",
  "APPOINTMENT_NOT_FOUND",
  "APPOINTMENT_NOT_ELIGIBLE",
  "PATIENT_NOT_FOUND",
  "INVALID_PATIENT_ROLE",
  "DOCTOR_NOT_FOUND",
  "INVALID_DOCTOR_ROLE",
  "DOCTOR_PROFILE_NOT_FOUND",
  "PATIENT_APPOINTMENT_MISMATCH",
  "DOCTOR_APPOINTMENT_MISMATCH",
  "PRESCRIPTION_ALREADY_EXISTS",
] as const;
export type PrescriptionValidationErrorCode =
  (typeof PRESCRIPTION_VALIDATION_ERROR_CODES)[number];

export type PrescriptionValidationField = keyof CreatePrescriptionInput;

/** Error thrown when prescription input fails validation before reaching MongoDB. */
export class PrescriptionValidationError extends Error {
  readonly code: PrescriptionValidationErrorCode;
  readonly field: PrescriptionValidationField;

  constructor(
    code: PrescriptionValidationErrorCode,
    field: PrescriptionValidationField,
    message: string,
  ) {
    super(message);
    this.name = "PrescriptionValidationError";
    this.code = code;
    this.field = field;
  }
}

type PrescriptionObjectIdField = "appointmentId" | "patientId" | "doctorId";

const OBJECT_ID_ERROR_CODES: Record<PrescriptionObjectIdField, PrescriptionValidationErrorCode> = {
  appointmentId: "INVALID_APPOINTMENT_ID",
  patientId: "INVALID_PATIENT_ID",
  doctorId: "INVALID_DOCTOR_ID",
};

function resolveDatabase(database?: Db): Db {
  const db = database ?? getDatabase();
  if (!db) {
    throw new Error(
      "Database is not connected. Call connectToDatabase() before using the Prescription model.",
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

function validateObjectId(value: unknown, field: PrescriptionObjectIdField): ObjectId {
  if (!(value instanceof ObjectId)) {
    throw new PrescriptionValidationError(
      OBJECT_ID_ERROR_CODES[field],
      field,
      `${field} must be a valid MongoDB ObjectId.`,
    );
  }
  return value;
}

function normalizeRequiredText(
  value: unknown,
  code: PrescriptionValidationErrorCode,
  field: PrescriptionValidationField,
  label: string,
  maxLength: number,
): string {
  if (typeof value !== "string") {
    throw new PrescriptionValidationError(
      code,
      field,
      `${label} must be a non-empty string (max ${maxLength} characters).`,
    );
  }

  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) {
    throw new PrescriptionValidationError(
      code,
      field,
      `${label} must be a non-empty string (max ${maxLength} characters).`,
    );
  }
  return trimmed;
}

function normalizeOptionalText(
  value: unknown,
  code: PrescriptionValidationErrorCode,
  field: PrescriptionValidationField,
  label: string,
  maxLength: number,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== "string") {
    throw new PrescriptionValidationError(
      code,
      field,
      `${label} must be a string or null (max ${maxLength} characters).`,
    );
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > maxLength) {
    throw new PrescriptionValidationError(
      code,
      field,
      `${label} must be a string or null (max ${maxLength} characters).`,
    );
  }
  return trimmed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeMedicines(value: unknown): PrescriptionMedicine[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_MEDICINES) {
    throw new PrescriptionValidationError(
      "INVALID_MEDICINES",
      "medicines",
      `medicines must be an array containing between 1 and ${MAX_MEDICINES} medicines.`,
    );
  }

  return value.map((item: unknown, index: number): PrescriptionMedicine => {
    if (!isRecord(item)) {
      throw new PrescriptionValidationError(
        "INVALID_MEDICINES",
        "medicines",
        `medicines[${index}] must be an object.`,
      );
    }

    const name = normalizeRequiredText(
      item.name,
      "INVALID_MEDICINE_NAME",
      "medicines",
      `medicines[${index}].name`,
      MAX_MEDICINE_NAME_LENGTH,
    );
    const dosage = normalizeRequiredText(
      item.dosage,
      "INVALID_MEDICINE_DOSAGE",
      "medicines",
      `medicines[${index}].dosage`,
      MAX_MEDICINE_DOSAGE_LENGTH,
    );
    const frequency = normalizeRequiredText(
      item.frequency,
      "INVALID_MEDICINE_FREQUENCY",
      "medicines",
      `medicines[${index}].frequency`,
      MAX_MEDICINE_FREQUENCY_LENGTH,
    );
    const duration = normalizeRequiredText(
      item.duration,
      "INVALID_MEDICINE_DURATION",
      "medicines",
      `medicines[${index}].duration`,
      MAX_MEDICINE_DURATION_LENGTH,
    );
    const instructions = normalizeOptionalText(
      item.instructions,
      "INVALID_MEDICINE_INSTRUCTIONS",
      "medicines",
      `medicines[${index}].instructions`,
      MAX_MEDICINE_INSTRUCTIONS_LENGTH,
    );

    return { name, dosage, frequency, duration, instructions };
  });
}

function normalizeTests(value: unknown): string[] | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (!Array.isArray(value) || value.length > MAX_TESTS) {
    throw new PrescriptionValidationError(
      "INVALID_TESTS",
      "tests",
      `tests must be an array of up to ${MAX_TESTS} non-empty strings (each max ${MAX_TEST_LENGTH} characters), or null.`,
    );
  }

  return value.map((test: unknown, index: number): string => {
    if (typeof test !== "string") {
      throw new PrescriptionValidationError(
        "INVALID_TESTS",
        "tests",
        `tests[${index}] must be a non-empty string (max ${MAX_TEST_LENGTH} characters).`,
      );
    }
    const trimmed = test.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_TEST_LENGTH) {
      throw new PrescriptionValidationError(
        "INVALID_TESTS",
        "tests",
        `tests[${index}] must be a non-empty string (max ${MAX_TEST_LENGTH} characters).`,
      );
    }
    return trimmed;
  });
}

function normalizeFollowUpDate(value: unknown): Date | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new PrescriptionValidationError(
      "INVALID_FOLLOW_UP_DATE",
      "followUpDate",
      "followUpDate must be a valid Date or null.",
    );
  }
  return new Date(value.getTime());
}

async function assertAppointmentEligibleForPrescription(
  appointmentId: ObjectId,
  patientId: ObjectId,
  doctorId: ObjectId,
  database: Db,
): Promise<void> {
  const appointment = await getAppointmentCollection(database).findOne(
    { _id: appointmentId },
    { projection: { _id: 1, patientId: 1, doctorId: 1, status: 1 } },
  );
  if (!appointment) {
    throw new PrescriptionValidationError(
      "APPOINTMENT_NOT_FOUND",
      "appointmentId",
      "appointmentId does not reference an existing Appointment.",
    );
  }
  if (
    !(PRESCRIPTION_ELIGIBLE_APPOINTMENT_STATUSES as readonly string[]).includes(
      appointment.status,
    )
  ) {
    throw new PrescriptionValidationError(
      "APPOINTMENT_NOT_ELIGIBLE",
      "appointmentId",
      `Prescriptions can only be issued for appointments with status: ${PRESCRIPTION_ELIGIBLE_APPOINTMENT_STATUSES.join(", ")} (current status: ${appointment.status}).`,
    );
  }

  if (!appointment.patientId.equals(patientId)) {
    throw new PrescriptionValidationError(
      "PATIENT_APPOINTMENT_MISMATCH",
      "patientId",
      "patientId must match the referenced appointment's patient.",
    );
  }
  const patient = await getUserCollection(database).findOne(
    { _id: patientId },
    { projection: { _id: 1, role: 1 } },
  );
  if (!patient) {
    throw new PrescriptionValidationError(
      "PATIENT_NOT_FOUND",
      "patientId",
      "patientId does not reference an existing User.",
    );
  }
  if (patient.role !== "patient") {
    throw new PrescriptionValidationError(
      "INVALID_PATIENT_ROLE",
      "patientId",
      "patientId must reference a User with the patient role.",
    );
  }

  // appointment.doctorId references doctorProfiles._id, while the prescription
  // stores the doctor's users._id. Map through the unique doctorProfiles.userId.
  const doctorProfile = await getDoctorProfileCollection(database).findOne(
    { _id: appointment.doctorId },
    { projection: { _id: 1, userId: 1 } },
  );
  if (!doctorProfile) {
    throw new PrescriptionValidationError(
      "DOCTOR_PROFILE_NOT_FOUND",
      "doctorId",
      "The referenced appointment's DoctorProfile could not be found.",
    );
  }
  if (!doctorProfile.userId.equals(doctorId)) {
    throw new PrescriptionValidationError(
      "DOCTOR_APPOINTMENT_MISMATCH",
      "doctorId",
      "doctorId must reference the User who owns the appointment's DoctorProfile.",
    );
  }

  const doctorUser = await getUserCollection(database).findOne(
    { _id: doctorId },
    { projection: { _id: 1, role: 1 } },
  );
  if (!doctorUser) {
    throw new PrescriptionValidationError(
      "DOCTOR_NOT_FOUND",
      "doctorId",
      "doctorId does not reference an existing User.",
    );
  }
  if (doctorUser.role !== "operator") {
    throw new PrescriptionValidationError(
      "INVALID_DOCTOR_ROLE",
      "doctorId",
      "doctorId must reference a User with the operator role.",
    );
  }

  const existingPrescription = await getPrescriptionCollection(database).findOne(
    { appointmentId },
    { projection: { _id: 1 } },
  );
  if (existingPrescription) {
    throw new PrescriptionValidationError(
      "PRESCRIPTION_ALREADY_EXISTS",
      "appointmentId",
      "A prescription already exists for this appointment.",
    );
  }
}

async function ensurePrescriptionCollection(database: Db): Promise<void> {
  const collectionExists = await database
    .listCollections({ name: PRESCRIPTION_COLLECTION_NAME }, { nameOnly: true })
    .hasNext();

  if (collectionExists) {
    return;
  }

  try {
    await database.createCollection<PrescriptionDocument>(PRESCRIPTION_COLLECTION_NAME, {
      validator: prescriptionCollectionValidator,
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

export function getPrescriptionCollection(database?: Db): Collection<PrescriptionDocument> {
  return resolveDatabase(database).collection<PrescriptionDocument>(PRESCRIPTION_COLLECTION_NAME);
}

/**
 * Creates the prescriptions collection with its JSON Schema validator (if missing)
 * and ensures the model's indexes exist. Safe to call on every startup.
 */
export async function initializePrescriptionModel(
  database?: Db,
): Promise<Collection<PrescriptionDocument>> {
  const db = resolveDatabase(database);
  await ensurePrescriptionCollection(db);

  const collection = getPrescriptionCollection(db);
  await collection.createIndexes(prescriptionIndexes);
  return collection;
}

/**
 * Inserts a new prescription after validating ObjectId references, appointment
 * eligibility and participant consistency, diagnosis, medicines and optional
 * fields. The appointment must exist with status in_progress or completed, the
 * patient must own it, and doctorId must be the User (users._id) owning the
 * appointment's DoctorProfile (mapped through doctorProfiles.userId). At least
 * one medicine with name, dosage, frequency and duration is required. Optional
 * text fields are trimmed and empty values are stored as null. A second
 * prescription for the same appointment is rejected by both the helper and the
 * unique appointmentId_1 index (MongoDB error code 11000).
 */
export async function createPrescription(
  input: CreatePrescriptionInput,
  database?: Db,
): Promise<PrescriptionDocument> {
  const db = resolveDatabase(database);

  const appointmentId = validateObjectId(input.appointmentId, "appointmentId");
  const patientId = validateObjectId(input.patientId, "patientId");
  const doctorId = validateObjectId(input.doctorId, "doctorId");
  const diagnosis = normalizeRequiredText(
    input.diagnosis,
    "INVALID_DIAGNOSIS",
    "diagnosis",
    "diagnosis",
    MAX_DIAGNOSIS_LENGTH,
  );
  const medicines = normalizeMedicines(input.medicines);
  const tests = normalizeTests(input.tests);
  const advice = normalizeOptionalText(
    input.advice,
    "INVALID_ADVICE",
    "advice",
    "advice",
    MAX_ADVICE_LENGTH,
  );
  const followUpDate = normalizeFollowUpDate(input.followUpDate);
  const notes = normalizeOptionalText(
    input.notes,
    "INVALID_NOTES",
    "notes",
    "notes",
    MAX_NOTES_LENGTH,
  );

  await assertAppointmentEligibleForPrescription(appointmentId, patientId, doctorId, db);

  const now = new Date();
  const prescription: PrescriptionDocument = {
    _id: new ObjectId(),
    appointmentId,
    patientId,
    doctorId,
    diagnosis,
    medicines,
    tests,
    advice,
    followUpDate,
    notes,
    createdAt: now,
    updatedAt: now,
  };

  await getPrescriptionCollection(db).insertOne(prescription);
  return prescription;
}
