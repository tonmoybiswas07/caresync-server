import {
  ObjectId,
  type ClientSession,
  type Db,
  type Filter,
  type MongoClient,
} from "mongodb";
import { getDatabase, getMongoClient } from "../../config/database.js";
import { ApiError } from "../../utils/api-error.js";
import type { UserRole } from "../user/user.schema.js";
import { getUserCollection } from "../user/user.model.js";
import { getClinicCollection } from "../clinic/clinic.model.js";
import { getDoctorProfileCollection } from "../doctor-profile/doctor-profile.model.js";
import { emitNotificationSafely } from "../notification/notification.service.js";
import { getSlotCollection } from "../slot/slot.model.js";
import { getAppointmentCollection } from "./appointment.model.js";
import {
  APPOINTMENT_ACTIVE_STATUSES,
  APPOINTMENT_DEFAULT_PAYMENT_STATUS,
  APPOINTMENT_DEFAULT_STATUS,
  type AppointmentConsultationMode,
  type AppointmentDocument,
  type AppointmentPaymentStatus,
  type AppointmentStatus,
} from "./appointment.schema.js";
import type {
  BookAppointmentInput,
  ListAppointmentsQuery,
} from "./appointment.validation.js";

export interface AppointmentServiceDependencies {
  database?: Db;
  client?: MongoClient;
  now?: () => Date;
}

export interface SafeAppointment {
  id: string;
  patientId: string;
  doctorId: string;
  clinicId: string | null;
  slotId: string;
  appointmentDate: Date;
  startTime: string;
  endTime: string;
  consultationMode: AppointmentConsultationMode;
  consultationFee: number;
  reasonForVisit: string | null;
  symptoms: string | null;
  status: AppointmentStatus;
  paymentStatus: AppointmentPaymentStatus;
  cancellationReason: string | null;
  cancelledBy: string | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DoctorAppointmentSummary extends SafeAppointment {
  patient: {
    id: string;
    name: string;
    profileImage: string | null;
  } | null;
}

export interface PaginatedAppointmentsResult<TItem = SafeAppointment> {
  appointments: TItem[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

const MONGO_DUPLICATE_KEY_ERROR_CODE = 11000;

const ALLOWED_STATUS_TRANSITIONS: Record<
  AppointmentStatus,
  readonly AppointmentStatus[]
> = {
  pending: ["confirmed", "cancelled"],
  confirmed: ["in_progress", "cancelled"],
  in_progress: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};

function resolveDb(database?: Db): Db {
  const db = database ?? getDatabase();
  if (!db) {
    throw new Error(
      "Database is not connected. Call connectToDatabase() before using the Appointment service.",
    );
  }
  return db;
}

function resolveClient(client?: MongoClient): MongoClient {
  const resolved = client ?? getMongoClient();
  if (!resolved) {
    throw ApiError.internal(
      "MongoDB client transaction support is unavailable for booking operations",
    );
  }
  return resolved;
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

async function runInTransaction<TResult>(
  deps: AppointmentServiceDependencies,
  work: (session: ClientSession) => Promise<TResult>,
): Promise<TResult> {
  const client = resolveClient(deps.client);
  const session = client.startSession();
  try {
    let result!: TResult;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

export function toSafeAppointment(doc: AppointmentDocument): SafeAppointment {
  return {
    id: doc._id.toHexString(),
    patientId: doc.patientId.toHexString(),
    doctorId: doc.doctorId.toHexString(),
    clinicId: doc.clinicId ? doc.clinicId.toHexString() : null,
    slotId: doc.slotId.toHexString(),
    appointmentDate: doc.appointmentDate,
    startTime: doc.startTime,
    endTime: doc.endTime,
    consultationMode: doc.consultationMode,
    consultationFee: doc.consultationFee,
    reasonForVisit: doc.reasonForVisit ?? null,
    symptoms: doc.symptoms ?? null,
    status: doc.status,
    paymentStatus: doc.paymentStatus,
    cancellationReason: doc.cancellationReason ?? null,
    cancelledBy: doc.cancelledBy ? doc.cancelledBy.toHexString() : null,
    completedAt: doc.completedAt ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/**
 * Books an available slot atomically inside a MongoDB transaction:
 * 1. Conditionally reserves the slot (`status: "available"` -> `"booked"`) via findOneAndUpdate.
 * 2. Verifies doctor approval, doctor user active status, optional active clinic, and mode.
 * 3. Inserts the Appointment using trusted DB slot fee/date/times and default pending/unpaid states.
 * Any failure aborts the transaction and rolls back the slot reservation.
 */
export async function bookAppointment(
  patientId: ObjectId,
  input: BookAppointmentInput,
  deps: AppointmentServiceDependencies = {},
): Promise<SafeAppointment> {
  const db = resolveDb(deps.database);
  const now = (deps.now ?? (() => new Date()))();
  const todayUtc = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0),
  );

  const booked = await runInTransaction(deps, async (session) => {
    const slots = getSlotCollection(db);
    const reservedSlot = await slots.findOneAndUpdate(
      {
        _id: input.slotId,
        status: "available",
        date: { $gte: todayUtc },
      },
      { $set: { status: "booked", updatedAt: now } },
      { returnDocument: "before", session },
    );

    if (!reservedSlot) {
      const existingSlot = await slots.findOne({ _id: input.slotId }, { session });
      if (!existingSlot) {
        throw ApiError.notFound("Slot not found", [
          { field: "slotId", code: "SLOT_NOT_FOUND", message: "Slot not found" },
        ]);
      }
      if (existingSlot.date.getTime() < todayUtc.getTime()) {
        throw ApiError.badRequest("Past slots cannot be booked", [
          { field: "slotId", code: "PAST_SLOT_NOT_ALLOWED", message: "Slot date is in the past" },
        ]);
      }
      throw ApiError.conflict("Slot is no longer available for booking", [
        {
          field: "slotId",
          code: "SLOT_NOT_AVAILABLE",
          message: `Slot is currently ${existingSlot.status}`,
        },
      ]);
    }

    const doctorProfile = await getDoctorProfileCollection(db).findOne(
      { _id: reservedSlot.doctorId },
      { projection: { _id: 1, userId: 1, verificationStatus: 1 }, session },
    );
    if (!doctorProfile || doctorProfile.verificationStatus !== "approved") {
      throw ApiError.forbidden("Doctor profile is not approved for booking", [
        {
          code: "DOCTOR_NOT_APPROVED",
          message: "Only approved doctors can receive appointments",
        },
      ]);
    }

    const doctorUser = await getUserCollection(db).findOne(
      { _id: doctorProfile.userId, status: "active" },
      { projection: { _id: 1 }, session },
    );
    if (!doctorUser) {
      throw ApiError.forbidden("Doctor account is not active", [
        { code: "DOCTOR_INACTIVE", message: "Doctor account is not active" },
      ]);
    }

    if (reservedSlot.clinicId) {
      const clinic = await getClinicCollection(db).findOne(
        { _id: reservedSlot.clinicId, isActive: true },
        { projection: { _id: 1 }, session },
      );
      if (!clinic) {
        throw ApiError.conflict("Associated clinic is no longer active", [
          { code: "CLINIC_INACTIVE", message: "Associated clinic is inactive" },
        ]);
      }
    }

    if (
      input.consultationMode !== undefined &&
      input.consultationMode !== reservedSlot.consultationMode
    ) {
      throw ApiError.badRequest("consultationMode does not match the selected slot", [
        {
          field: "consultationMode",
          code: "SLOT_MODE_MISMATCH",
          message: `This slot only supports '${reservedSlot.consultationMode}' consultations`,
        },
      ]);
    }

    const appointment: AppointmentDocument = {
      _id: new ObjectId(),
      patientId,
      doctorId: reservedSlot.doctorId,
      clinicId: reservedSlot.clinicId ?? null,
      slotId: reservedSlot._id,
      appointmentDate: reservedSlot.date,
      startTime: reservedSlot.startTime,
      endTime: reservedSlot.endTime,
      consultationMode: reservedSlot.consultationMode,
      consultationFee: reservedSlot.consultationFee,
      reasonForVisit: input.reasonForVisit,
      symptoms: input.symptoms,
      status: APPOINTMENT_DEFAULT_STATUS,
      paymentStatus: APPOINTMENT_DEFAULT_PAYMENT_STATUS,
      cancellationReason: null,
      cancelledBy: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await getAppointmentCollection(db).insertOne(appointment, { session });
    } catch (error) {
      if (hasMongoErrorCode(error, MONGO_DUPLICATE_KEY_ERROR_CODE)) {
        throw ApiError.conflict("This slot already has an active appointment", [
          {
            field: "slotId",
            code: "SLOT_ALREADY_BOOKED",
            message: "This slot is already reserved by an active appointment",
          },
        ]);
      }
      throw error;
    }

    return {
      appointment: toSafeAppointment(appointment),
      doctorUserId: doctorProfile.userId,
    };
  });

  const dateLabel = booked.appointment.appointmentDate.toISOString().slice(0, 10);
  const appointmentObjectId = new ObjectId(booked.appointment.id);
  await Promise.all([
    emitNotificationSafely(
      {
        recipientId: patientId,
        type: "appointment_booked",
        title: "Appointment Booked",
        message: `Your appointment on ${dateLabel} at ${booked.appointment.startTime} has been booked.`,
        relatedId: appointmentObjectId,
        relatedModel: "Appointment",
        actionUrl: `/appointments/${booked.appointment.id}`,
      },
      db,
    ),
    emitNotificationSafely(
      {
        recipientId: booked.doctorUserId,
        senderId: patientId,
        type: "appointment_booked",
        title: "New Appointment Booked",
        message: `A new appointment has been booked for ${dateLabel} at ${booked.appointment.startTime}.`,
        relatedId: appointmentObjectId,
        relatedModel: "Appointment",
        actionUrl: `/appointments/${booked.appointment.id}`,
      },
      db,
    ),
  ]);

  return booked.appointment;
}

export async function listPatientAppointments(
  patientId: ObjectId,
  query: ListAppointmentsQuery,
  deps: AppointmentServiceDependencies = {},
): Promise<PaginatedAppointmentsResult> {
  const db = resolveDb(deps.database);
  const filter: Filter<AppointmentDocument> = { patientId };
  if (query.status) filter.status = query.status;
  if (query.date) filter.appointmentDate = query.date;

  const collection = getAppointmentCollection(db);
  const skip = (query.page - 1) * query.limit;

  const [total, docs] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter)
      .sort({ appointmentDate: 1, startTime: 1, _id: 1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  return {
    appointments: docs.map(toSafeAppointment),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
    },
  };
}

export async function listDoctorAppointments(
  operatorUserId: ObjectId,
  query: ListAppointmentsQuery,
  deps: AppointmentServiceDependencies = {},
): Promise<PaginatedAppointmentsResult<DoctorAppointmentSummary>> {
  const db = resolveDb(deps.database);
  const doctorProfile = await getDoctorProfileCollection(db).findOne(
    { userId: operatorUserId },
    { projection: { _id: 1 } },
  );
  if (!doctorProfile) {
    throw ApiError.notFound("Doctor profile not found", [
      { code: "DOCTOR_PROFILE_NOT_FOUND", message: "Doctor profile not found for this user" },
    ]);
  }

  const filter: Filter<AppointmentDocument> = { doctorId: doctorProfile._id };
  if (query.status) filter.status = query.status;
  if (query.date) filter.appointmentDate = query.date;

  const collection = getAppointmentCollection(db);
  const skip = (query.page - 1) * query.limit;

  const [total, docs] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter)
      .sort({ appointmentDate: 1, startTime: 1, _id: 1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  const patientIds = [...new Set(docs.map((d) => d.patientId.toHexString()))].map(
    (hex) => new ObjectId(hex),
  );
  const patientDocs =
    patientIds.length > 0
      ? await getUserCollection(db)
          .find(
            { _id: { $in: patientIds } },
            { projection: { _id: 1, name: 1, profileImage: 1 } },
          )
          .toArray()
      : [];
  const patientMap = new Map(
    patientDocs.map((p) => [
      p._id.toHexString(),
      { id: p._id.toHexString(), name: p.name, profileImage: p.profileImage ?? null },
    ]),
  );

  return {
    appointments: docs.map((doc) => ({
      ...toSafeAppointment(doc),
      patient: patientMap.get(doc.patientId.toHexString()) ?? null,
    })),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
    },
  };
}

export async function getAppointmentByIdForActor(
  appointmentId: ObjectId,
  actor: { userId: ObjectId; role: UserRole },
  deps: AppointmentServiceDependencies = {},
): Promise<SafeAppointment> {
  const db = resolveDb(deps.database);
  const appointment = await getAppointmentCollection(db).findOne({ _id: appointmentId });
  if (!appointment) {
    throw ApiError.notFound("Appointment not found", [
      { field: "id", code: "APPOINTMENT_NOT_FOUND", message: "Appointment not found" },
    ]);
  }

  if (actor.role === "patient" && !appointment.patientId.equals(actor.userId)) {
    throw ApiError.forbidden("You do not have permission to view this appointment");
  }
  if (actor.role === "operator") {
    const profile = await getDoctorProfileCollection(db).findOne(
      { userId: actor.userId },
      { projection: { _id: 1 } },
    );
    if (!profile || !appointment.doctorId.equals(profile._id)) {
      throw ApiError.forbidden("You do not have permission to view this appointment");
    }
  }

  return toSafeAppointment(appointment);
}

async function releaseSlotIfUnowned(
  db: Db,
  slotId: ObjectId,
  cancelledAppointmentId: ObjectId,
  now: Date,
  session: ClientSession,
): Promise<void> {
  const otherActive = await getAppointmentCollection(db).findOne(
    {
      slotId,
      _id: { $ne: cancelledAppointmentId },
      status: { $in: [...APPOINTMENT_ACTIVE_STATUSES] },
    },
    { projection: { _id: 1 }, session },
  );
  if (!otherActive) {
    await getSlotCollection(db).findOneAndUpdate(
      { _id: slotId, status: "booked" },
      { $set: { status: "available", updatedAt: now } },
      { session },
    );
  }
}

export async function cancelAppointment(
  appointmentId: ObjectId,
  actor: { userId: ObjectId; role: UserRole },
  cancellationReason: string | null,
  deps: AppointmentServiceDependencies = {},
): Promise<SafeAppointment> {
  const db = resolveDb(deps.database);
  const now = (deps.now ?? (() => new Date()))();

  const cancelled = await runInTransaction(deps, async (session) => {
    const appointments = getAppointmentCollection(db);
    const existing = await appointments.findOne({ _id: appointmentId }, { session });
    if (!existing) {
      throw ApiError.notFound("Appointment not found", [
        { field: "id", code: "APPOINTMENT_NOT_FOUND", message: "Appointment not found" },
      ]);
    }

    if (actor.role === "patient" && !existing.patientId.equals(actor.userId)) {
      throw ApiError.forbidden("You can only cancel your own appointments");
    }
    if (actor.role === "operator") {
      const profile = await getDoctorProfileCollection(db).findOne(
        { userId: actor.userId },
        { projection: { _id: 1 }, session },
      );
      if (!profile || !existing.doctorId.equals(profile._id)) {
        throw ApiError.forbidden("You can only cancel appointments for your own profile");
      }
    }

    if (existing.status === "completed" || existing.status === "cancelled") {
      throw ApiError.conflict(`Cannot cancel an appointment that is already ${existing.status}`, [
        {
          code: "INVALID_STATUS_TRANSITION",
          message: `Appointment is already ${existing.status}`,
        },
      ]);
    }

    const updated = await appointments.findOneAndUpdate(
      { _id: appointmentId, status: { $in: [...APPOINTMENT_ACTIVE_STATUSES] } },
      {
        $set: {
          status: "cancelled",
          cancellationReason,
          cancelledBy: actor.userId,
          updatedAt: now,
        },
      },
      { returnDocument: "after", session },
    );
    if (!updated) {
      throw ApiError.conflict("Appointment could not be cancelled", [
        { code: "INVALID_STATUS_TRANSITION", message: "Appointment status changed concurrently" },
      ]);
    }

    await releaseSlotIfUnowned(db, existing.slotId, appointmentId, now, session);

    let notifyRecipientId: ObjectId | null = existing.patientId;
    if (actor.role === "patient") {
      const doctorProfile = await getDoctorProfileCollection(db).findOne(
        { _id: existing.doctorId },
        { projection: { userId: 1 }, session },
      );
      notifyRecipientId = doctorProfile?.userId ?? null;
    }

    return {
      appointment: toSafeAppointment(updated),
      notifyRecipientId,
    };
  });

  if (cancelled.notifyRecipientId) {
    await emitNotificationSafely(
      {
        recipientId: cancelled.notifyRecipientId,
        senderId: actor.userId,
        type: "appointment_cancelled",
        title: "Appointment Cancelled",
        message: `Appointment on ${cancelled.appointment.appointmentDate.toISOString().slice(0, 10)} at ${cancelled.appointment.startTime} was cancelled.`,
        relatedId: appointmentId,
        relatedModel: "Appointment",
        actionUrl: `/appointments/${cancelled.appointment.id}`,
      },
      db,
    );
  }

  return cancelled.appointment;
}

export async function updateAppointmentStatus(
  appointmentId: ObjectId,
  actor: { userId: ObjectId; role: "admin" | "operator" },
  nextStatus: AppointmentStatus,
  cancellationReason: string | null,
  deps: AppointmentServiceDependencies = {},
): Promise<SafeAppointment> {
  const db = resolveDb(deps.database);
  const now = (deps.now ?? (() => new Date()))();

  const updatedAppointment = await runInTransaction(deps, async (session) => {
    const appointments = getAppointmentCollection(db);
    const existing = await appointments.findOne({ _id: appointmentId }, { session });
    if (!existing) {
      throw ApiError.notFound("Appointment not found", [
        { field: "id", code: "APPOINTMENT_NOT_FOUND", message: "Appointment not found" },
      ]);
    }

    if (actor.role === "operator") {
      const profile = await getDoctorProfileCollection(db).findOne(
        { userId: actor.userId },
        { projection: { _id: 1 }, session },
      );
      if (!profile || !existing.doctorId.equals(profile._id)) {
        throw ApiError.forbidden("You can only manage appointments for your own profile");
      }
    }

    const allowedNext = ALLOWED_STATUS_TRANSITIONS[existing.status];
    if (!allowedNext.includes(nextStatus)) {
      throw ApiError.conflict(
        `Invalid status transition from '${existing.status}' to '${nextStatus}'`,
        [
          {
            field: "status",
            code: "INVALID_STATUS_TRANSITION",
            message: `Cannot transition appointment from '${existing.status}' to '${nextStatus}'`,
          },
        ],
      );
    }

    const setFields: Partial<AppointmentDocument> = {
      status: nextStatus,
      updatedAt: now,
    };
    if (nextStatus === "completed") {
      setFields.completedAt = now;
    }
    if (nextStatus === "cancelled") {
      setFields.cancellationReason = cancellationReason;
      setFields.cancelledBy = actor.userId;
    }

    const updated = await appointments.findOneAndUpdate(
      { _id: appointmentId, status: existing.status },
      { $set: setFields },
      { returnDocument: "after", session },
    );
    if (!updated) {
      throw ApiError.conflict("Appointment status changed concurrently", [
        { code: "INVALID_STATUS_TRANSITION", message: "Appointment status changed concurrently" },
      ]);
    }

    if (nextStatus === "cancelled") {
      await releaseSlotIfUnowned(db, existing.slotId, appointmentId, now, session);
    }

    return toSafeAppointment(updated);
  });

  const dateLabel = updatedAppointment.appointmentDate.toISOString().slice(0, 10);
  if (nextStatus === "confirmed") {
    await emitNotificationSafely(
      {
        recipientId: new ObjectId(updatedAppointment.patientId),
        senderId: actor.userId,
        type: "appointment_confirmed",
        title: "Appointment Confirmed",
        message: `Your appointment on ${dateLabel} at ${updatedAppointment.startTime} has been confirmed.`,
        relatedId: appointmentId,
        relatedModel: "Appointment",
        actionUrl: `/appointments/${updatedAppointment.id}`,
      },
      db,
    );
  } else if (nextStatus === "completed") {
    await emitNotificationSafely(
      {
        recipientId: new ObjectId(updatedAppointment.patientId),
        senderId: actor.userId,
        type: "appointment_completed",
        title: "Appointment Completed",
        message: `Your appointment on ${dateLabel} at ${updatedAppointment.startTime} has been marked completed.`,
        relatedId: appointmentId,
        relatedModel: "Appointment",
        actionUrl: `/appointments/${updatedAppointment.id}`,
      },
      db,
    );
  } else if (nextStatus === "cancelled") {
    await emitNotificationSafely(
      {
        recipientId: new ObjectId(updatedAppointment.patientId),
        senderId: actor.userId,
        type: "appointment_cancelled",
        title: "Appointment Cancelled",
        message: `Your appointment on ${dateLabel} at ${updatedAppointment.startTime} was cancelled.`,
        relatedId: appointmentId,
        relatedModel: "Appointment",
        actionUrl: `/appointments/${updatedAppointment.id}`,
      },
      db,
    );
  }

  return updatedAppointment;
}
