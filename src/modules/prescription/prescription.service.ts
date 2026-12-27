import type { Db, Filter, ObjectId } from "mongodb";
import { getDatabase } from "../../config/database.js";
import { ApiError } from "../../utils/api-error.js";
import { getAppointmentCollection } from "../appointment/appointment.model.js";
import { getDoctorProfileCollection } from "../doctor-profile/doctor-profile.model.js";
import { emitNotificationSafely } from "../notification/notification.service.js";
import type { UserRole } from "../user/user.schema.js";
import {
  createPrescription,
  getPrescriptionCollection,
  PRESCRIPTION_ELIGIBLE_APPOINTMENT_STATUSES,
  type PrescriptionDocument,
  type PrescriptionMedicine,
} from "./prescription.model.js";
import type {
  CreatePrescriptionPayload,
  ListPrescriptionsQuery,
  UpdatePrescriptionPayload,
} from "./prescription.validation.js";

export interface PrescriptionServiceDependencies {
  database?: Db;
}

export interface SafePrescription {
  id: string;
  appointmentId: string;
  patientId: string;
  doctorId: string;
  diagnosis: string;
  medicines: PrescriptionMedicine[];
  tests: string[] | null;
  advice: string | null;
  followUpDate: Date | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaginatedPrescriptionsResult {
  prescriptions: SafePrescription[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

const MONGO_DUPLICATE_KEY_ERROR_CODE = 11000;

function resolveDb(database?: Db): Db {
  const db = database ?? getDatabase();
  if (!db) {
    throw new Error(
      "Database is not connected. Call connectToDatabase() before using the Prescription service.",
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

export function toSafePrescription(doc: PrescriptionDocument): SafePrescription {
  return {
    id: doc._id.toHexString(),
    appointmentId: doc.appointmentId.toHexString(),
    patientId: doc.patientId.toHexString(),
    doctorId: doc.doctorId.toHexString(),
    diagnosis: doc.diagnosis,
    medicines: doc.medicines.map((m) => ({
      name: m.name,
      dosage: m.dosage,
      frequency: m.frequency,
      duration: m.duration,
      instructions: m.instructions ?? null,
    })),
    tests: doc.tests ? [...doc.tests] : null,
    advice: doc.advice ?? null,
    followUpDate: doc.followUpDate ?? null,
    notes: doc.notes ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/**
 * Creates a prescription for an eligible appointment (`in_progress` or `completed`).
 * Maps `appointment.doctorId` (DoctorProfile._id) to the authenticated operator's
 * `User._id` via `DoctorProfile.userId`, storing `User._id` in `Prescription.doctorId`.
 */
export async function issuePrescription(
  doctorUserId: ObjectId,
  input: CreatePrescriptionPayload,
  deps: PrescriptionServiceDependencies = {},
): Promise<SafePrescription> {
  const db = resolveDb(deps.database);

  const doctorProfile = await getDoctorProfileCollection(db).findOne(
    { userId: doctorUserId },
    { projection: { _id: 1, userId: 1 } },
  );
  if (!doctorProfile) {
    throw ApiError.notFound("Doctor profile not found", [
      { code: "DOCTOR_PROFILE_NOT_FOUND", message: "Doctor profile not found for this user" },
    ]);
  }

  const appointment = await getAppointmentCollection(db).findOne(
    { _id: input.appointmentId },
    { projection: { _id: 1, patientId: 1, doctorId: 1, status: 1 } },
  );
  if (!appointment) {
    throw ApiError.notFound("Appointment not found", [
      { field: "appointmentId", code: "APPOINTMENT_NOT_FOUND", message: "Appointment not found" },
    ]);
  }
  if (!appointment.doctorId.equals(doctorProfile._id)) {
    throw ApiError.forbidden("You can only issue prescriptions for your own appointments");
  }
  if (
    !(PRESCRIPTION_ELIGIBLE_APPOINTMENT_STATUSES as readonly string[]).includes(
      appointment.status,
    )
  ) {
    throw ApiError.conflict(
      `Prescriptions can only be issued for in_progress or completed appointments (current: ${appointment.status})`,
      [
        {
          field: "appointmentId",
          code: "APPOINTMENT_NOT_ELIGIBLE",
          message: `Appointment status '${appointment.status}' is not eligible for a prescription`,
        },
      ],
    );
  }

  try {
    const prescription = await createPrescription(
      {
        appointmentId: appointment._id,
        patientId: appointment.patientId,
        doctorId: doctorProfile.userId,
        diagnosis: input.diagnosis,
        medicines: input.medicines,
        tests: input.tests,
        advice: input.advice,
        followUpDate: input.followUpDate,
        notes: input.notes,
      },
      db,
    );
    await emitNotificationSafely(
      {
        recipientId: appointment.patientId,
        senderId: doctorProfile.userId,
        type: "prescription_created",
        title: "Prescription Available",
        message: "Your doctor has issued a new prescription for your appointment.",
        relatedId: prescription._id,
        relatedModel: "Prescription",
        actionUrl: `/appointments/${appointment._id.toHexString()}`,
      },
      db,
    );
    return toSafePrescription(prescription);
  } catch (error) {
    if (
      hasMongoErrorCode(error, MONGO_DUPLICATE_KEY_ERROR_CODE) ||
      (error instanceof Error &&
        "code" in error &&
        (error as { code?: unknown }).code === "PRESCRIPTION_ALREADY_EXISTS")
    ) {
      throw ApiError.conflict("A prescription already exists for this appointment", [
        {
          field: "appointmentId",
          code: "PRESCRIPTION_ALREADY_EXISTS",
          message: "A prescription already exists for this appointment",
        },
      ]);
    }
    throw error;
  }
}

export async function listPatientPrescriptions(
  patientId: ObjectId,
  query: ListPrescriptionsQuery,
  deps: PrescriptionServiceDependencies = {},
): Promise<PaginatedPrescriptionsResult> {
  const db = resolveDb(deps.database);
  const filter: Filter<PrescriptionDocument> = { patientId };
  const collection = getPrescriptionCollection(db);
  const skip = (query.page - 1) * query.limit;

  const [total, docs] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  return {
    prescriptions: docs.map(toSafePrescription),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
    },
  };
}

export async function listDoctorPrescriptions(
  doctorUserId: ObjectId,
  query: ListPrescriptionsQuery,
  deps: PrescriptionServiceDependencies = {},
): Promise<PaginatedPrescriptionsResult> {
  const db = resolveDb(deps.database);
  const filter: Filter<PrescriptionDocument> = { doctorId: doctorUserId };
  const collection = getPrescriptionCollection(db);
  const skip = (query.page - 1) * query.limit;

  const [total, docs] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  return {
    prescriptions: docs.map(toSafePrescription),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
    },
  };
}

export async function getPrescriptionByIdForActor(
  prescriptionId: ObjectId,
  actor: { userId: ObjectId; role: UserRole },
  deps: PrescriptionServiceDependencies = {},
): Promise<SafePrescription> {
  const db = resolveDb(deps.database);
  const prescription = await getPrescriptionCollection(db).findOne({ _id: prescriptionId });
  if (!prescription) {
    throw ApiError.notFound("Prescription not found", [
      { field: "id", code: "PRESCRIPTION_NOT_FOUND", message: "Prescription not found" },
    ]);
  }

  if (actor.role === "patient" && !prescription.patientId.equals(actor.userId)) {
    throw ApiError.forbidden("You do not have permission to view this prescription");
  }
  if (actor.role === "operator" && !prescription.doctorId.equals(actor.userId)) {
    throw ApiError.forbidden("You do not have permission to view this prescription");
  }

  return toSafePrescription(prescription);
}

export async function updateDoctorPrescription(
  prescriptionId: ObjectId,
  doctorUserId: ObjectId,
  input: UpdatePrescriptionPayload,
  deps: PrescriptionServiceDependencies = {},
): Promise<SafePrescription> {
  const db = resolveDb(deps.database);
  const collection = getPrescriptionCollection(db);

  const existing = await collection.findOne({ _id: prescriptionId });
  if (!existing) {
    throw ApiError.notFound("Prescription not found", [
      { field: "id", code: "PRESCRIPTION_NOT_FOUND", message: "Prescription not found" },
    ]);
  }
  if (!existing.doctorId.equals(doctorUserId)) {
    throw ApiError.forbidden("You can only update prescriptions you issued");
  }

  const appointment = await getAppointmentCollection(db).findOne(
    { _id: existing.appointmentId },
    { projection: { _id: 1, status: 1 } },
  );
  if (
    !appointment ||
    !(PRESCRIPTION_ELIGIBLE_APPOINTMENT_STATUSES as readonly string[]).includes(
      appointment.status,
    )
  ) {
    throw ApiError.conflict("Prescription cannot be edited for this appointment state", [
      {
        code: "APPOINTMENT_NOT_ELIGIBLE",
        message: "Associated appointment is not in an editable state",
      },
    ]);
  }

  const updated = await collection.findOneAndUpdate(
    { _id: prescriptionId, doctorId: doctorUserId },
    { $set: { ...input, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) {
    throw ApiError.notFound("Prescription not found", [
      { field: "id", code: "PRESCRIPTION_NOT_FOUND", message: "Prescription not found" },
    ]);
  }
  return toSafePrescription(updated);
}
