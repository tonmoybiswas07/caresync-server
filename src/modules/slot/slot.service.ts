import type { Db, Filter, ObjectId } from "mongodb";
import { getDatabase } from "../../config/database.js";
import { ApiError } from "../../utils/api-error.js";
import {
  checkDoctorClinicAssignment,
  getDoctorProfileCollection,
  type DoctorClinicAssignmentIssue,
} from "../doctor-profile/doctor-profile.model.js";
import { getUserCollection } from "../user/user.model.js";
import {
  createSlot,
  getSlotCollection,
  type SlotConsultationMode,
  type SlotDocument,
  type SlotStatus,
} from "./slot.model.js";
import type {
  CreateMySlotInput,
  ListSlotsQuery,
  UpdateMySlotInput,
} from "./slot.validation.js";

export interface SlotServiceDependencies {
  database?: Db;
  now?: () => Date;
}

export interface SafeSlot {
  id: string;
  doctorId: string;
  clinicId: string | null;
  date: Date;
  startTime: string;
  endTime: string;
  consultationFee: number;
  consultationMode: SlotConsultationMode;
  status: SlotStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaginatedSlotsResult {
  slots: SafeSlot[];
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
      "Database is not connected. Call connectToDatabase() before using the Slot service.",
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

function throwClinicIssue(issue: DoctorClinicAssignmentIssue): never {
  if (issue === "CLINIC_NOT_FOUND") {
    throw ApiError.badRequest("clinicId does not reference an existing Clinic", [
      { field: "clinicId", code: "CLINIC_NOT_FOUND", message: "Clinic not found" },
    ]);
  }
  if (issue === "CLINIC_INACTIVE") {
    throw ApiError.badRequest("Only active clinics can be referenced by a slot", [
      { field: "clinicId", code: "CLINIC_INACTIVE", message: "Clinic is inactive" },
    ]);
  }
  throw ApiError.badRequest("clinicId must be assigned to the doctor profile", [
    {
      field: "clinicId",
      code: "CLINIC_NOT_ASSIGNED",
      message: "Clinic is not assigned to this doctor profile",
    },
  ]);
}

export function toSafeSlot(slot: SlotDocument): SafeSlot {
  return {
    id: slot._id.toHexString(),
    doctorId: slot.doctorId.toHexString(),
    clinicId: slot.clinicId ? slot.clinicId.toHexString() : null,
    date: slot.date,
    startTime: slot.startTime,
    endTime: slot.endTime,
    consultationFee: slot.consultationFee,
    consultationMode: slot.consultationMode,
    status: slot.status,
    createdAt: slot.createdAt,
    updatedAt: slot.updatedAt,
  };
}

async function resolveOperatorDoctorProfile(userId: ObjectId, db: Db) {
  const profile = await getDoctorProfileCollection(db).findOne({ userId });
  if (!profile) {
    throw ApiError.notFound("Doctor profile not found", [
      { code: "DOCTOR_PROFILE_NOT_FOUND", message: "Create a doctor profile first" },
    ]);
  }
  return profile;
}

/**
 * Checks whether any active/booked slot for the same doctor and UTC date
 * overlaps `[startTime, endTime)` using `existing.startTime < new.endTime &&
 * existing.endTime > new.startTime`. Blocked slots do not block new slots.
 */
async function assertNoSlotOverlap(
  db: Db,
  doctorId: ObjectId,
  date: Date,
  startTime: string,
  endTime: string,
  excludeSlotId?: ObjectId,
): Promise<void> {
  const filter: Filter<SlotDocument> = {
    doctorId,
    date,
    status: { $in: ["available", "booked"] },
    startTime: { $lt: endTime },
    endTime: { $gt: startTime },
  };
  if (excludeSlotId) {
    filter._id = { $ne: excludeSlotId };
  }

  const conflicting = await getSlotCollection(db).findOne(filter, {
    projection: { _id: 1, startTime: 1, endTime: 1 },
  });
  if (conflicting) {
    throw ApiError.conflict(
      `Slot overlaps with an existing slot (${conflicting.startTime}-${conflicting.endTime})`,
      [
        {
          code: "SLOT_OVERLAP",
          message: `Time range ${startTime}-${endTime} overlaps with existing slot ${conflicting.startTime}-${conflicting.endTime}`,
        },
      ],
    );
  }
}

export async function createMySlot(
  userId: ObjectId,
  input: CreateMySlotInput,
  deps: SlotServiceDependencies = {},
): Promise<SafeSlot> {
  const db = resolveDb(deps.database);
  const doctorProfile = await resolveOperatorDoctorProfile(userId, db);

  if (doctorProfile.verificationStatus !== "approved") {
    throw ApiError.forbidden("Only approved doctor profiles can create slots", [
      {
        code: "PROFILE_NOT_APPROVED",
        message: "Doctor profile must be approved before creating slots",
      },
    ]);
  }

  await assertNoSlotOverlap(
    db,
    doctorProfile._id,
    input.date,
    input.startTime,
    input.endTime,
  );

  try {
    const slot = await createSlot(
      {
        doctorId: doctorProfile._id,
        clinicId: input.clinicId,
        date: input.date,
        startTime: input.startTime,
        endTime: input.endTime,
        consultationFee: input.consultationFee,
        consultationMode: input.consultationMode,
        status: "available",
      },
      db,
    );
    return toSafeSlot(slot);
  } catch (error) {
    if (hasMongoErrorCode(error, MONGO_DUPLICATE_KEY_ERROR_CODE)) {
      throw ApiError.conflict("An identical slot already exists for this doctor", [
        {
          code: "DUPLICATE_SLOT",
          message: "An identical slot already exists for this date and time",
        },
      ]);
    }
    throw error;
  }
}

export async function listMySlots(
  userId: ObjectId,
  query: ListSlotsQuery,
  deps: SlotServiceDependencies = {},
): Promise<PaginatedSlotsResult> {
  const db = resolveDb(deps.database);
  const doctorProfile = await resolveOperatorDoctorProfile(userId, db);

  const filter: Filter<SlotDocument> = { doctorId: doctorProfile._id };
  if (query.date) {
    filter.date = query.date;
  }
  if (query.status) {
    filter.status = query.status;
  }

  const collection = getSlotCollection(db);
  const skip = (query.page - 1) * query.limit;

  const [total, docs] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter)
      .sort({ date: 1, startTime: 1, _id: 1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  return {
    slots: docs.map(toSafeSlot),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
    },
  };
}

export async function updateMySlot(
  userId: ObjectId,
  slotId: ObjectId,
  input: UpdateMySlotInput,
  deps: SlotServiceDependencies = {},
): Promise<SafeSlot> {
  const db = resolveDb(deps.database);
  const doctorProfile = await resolveOperatorDoctorProfile(userId, db);
  const collection = getSlotCollection(db);

  const existing = await collection.findOne({ _id: slotId });
  if (!existing) {
    throw ApiError.notFound("Slot not found", [
      { field: "id", code: "SLOT_NOT_FOUND", message: "Slot not found" },
    ]);
  }
  if (!existing.doctorId.equals(doctorProfile._id)) {
    throw ApiError.forbidden("You do not have permission to update this slot", [
      { code: "SLOT_FORBIDDEN", message: "You can only update your own slots" },
    ]);
  }
  if (existing.status === "booked") {
    throw ApiError.conflict("Booked slots cannot be modified", [
      { code: "SLOT_BOOKED", message: "Booked slots cannot be modified" },
    ]);
  }

  if (input.clinicId !== undefined && input.clinicId !== null) {
    const clinicIssue = await checkDoctorClinicAssignment(
      doctorProfile,
      input.clinicId,
      db,
    );
    if (clinicIssue) {
      throwClinicIssue(clinicIssue);
    }
  }

  const nextDate = input.date ?? existing.date;
  const nextStart = input.startTime ?? existing.startTime;
  const nextEnd = input.endTime ?? existing.endTime;
  const nextStatus = input.status ?? existing.status;

  if (nextEnd <= nextStart) {
    throw ApiError.badRequest("endTime must be later than startTime", [
      {
        field: "endTime",
        code: "INVALID_TIME_RANGE",
        message: "endTime must be later than startTime",
      },
    ]);
  }

  if (nextStatus === "available") {
    await assertNoSlotOverlap(db, doctorProfile._id, nextDate, nextStart, nextEnd, slotId);
  }

  const setFields: Partial<SlotDocument> = {
    ...input,
    updatedAt: new Date(),
  };

  try {
    const updated = await collection.findOneAndUpdate(
      { _id: slotId, status: { $ne: "booked" } },
      { $set: setFields },
      { returnDocument: "after" },
    );
    if (!updated) {
      throw ApiError.conflict("Slot could not be updated because it is booked or missing", [
        { code: "SLOT_BOOKED", message: "Slot is no longer editable" },
      ]);
    }
    return toSafeSlot(updated);
  } catch (error) {
    if (hasMongoErrorCode(error, MONGO_DUPLICATE_KEY_ERROR_CODE)) {
      throw ApiError.conflict("An identical slot already exists for this doctor", [
        {
          code: "DUPLICATE_SLOT",
          message: "An identical slot already exists for this date and time",
        },
      ]);
    }
    throw error;
  }
}

/**
 * Soft-cancels an available slot by transitioning its status to `"blocked"`.
 * Booked slots are rejected (`409 SLOT_BOOKED`), and historical slot documents
 * are preserved rather than physically removed.
 */
export async function deleteMySlot(
  userId: ObjectId,
  slotId: ObjectId,
  deps: SlotServiceDependencies = {},
): Promise<SafeSlot> {
  const db = resolveDb(deps.database);
  const doctorProfile = await resolveOperatorDoctorProfile(userId, db);
  const collection = getSlotCollection(db);

  const existing = await collection.findOne({ _id: slotId });
  if (!existing) {
    throw ApiError.notFound("Slot not found", [
      { field: "id", code: "SLOT_NOT_FOUND", message: "Slot not found" },
    ]);
  }
  if (!existing.doctorId.equals(doctorProfile._id)) {
    throw ApiError.forbidden("You do not have permission to cancel this slot", [
      { code: "SLOT_FORBIDDEN", message: "You can only cancel your own slots" },
    ]);
  }
  if (existing.status === "booked") {
    throw ApiError.conflict("Booked slots cannot be cancelled or deleted", [
      { code: "SLOT_BOOKED", message: "Booked slots cannot be cancelled or deleted" },
    ]);
  }
  if (existing.status === "blocked") {
    throw ApiError.conflict("Slot is already blocked/cancelled", [
      { code: "SLOT_ALREADY_BLOCKED", message: "Slot is already blocked/cancelled" },
    ]);
  }

  const updated = await collection.findOneAndUpdate(
    { _id: slotId, status: "available" },
    { $set: { status: "blocked", updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) {
    throw ApiError.conflict("Slot could not be cancelled because it is no longer available", [
      { code: "SLOT_BOOKED", message: "Slot is no longer available" },
    ]);
  }
  return toSafeSlot(updated);
}

async function isDoctorPubliclyVisible(doctorId: ObjectId, db: Db): Promise<boolean> {
  const profile = await getDoctorProfileCollection(db).findOne(
    { _id: doctorId, verificationStatus: "approved" },
    { projection: { _id: 1, userId: 1 } },
  );
  if (!profile) {
    return false;
  }
  const user = await getUserCollection(db).findOne(
    { _id: profile.userId, status: "active" },
    { projection: { _id: 1 } },
  );
  return Boolean(user);
}

export async function listPublicDoctorSlots(
  doctorId: ObjectId,
  query: ListSlotsQuery,
  deps: SlotServiceDependencies = {},
): Promise<PaginatedSlotsResult> {
  const db = resolveDb(deps.database);
  const visible = await isDoctorPubliclyVisible(doctorId, db);
  if (!visible) {
    throw ApiError.notFound("Doctor not found", [
      { field: "doctorId", code: "DOCTOR_NOT_FOUND", message: "Doctor not found" },
    ]);
  }

  const now = (deps.now ?? (() => new Date()))();
  const todayUtc = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0),
  );

  const filter: Filter<SlotDocument> = {
    doctorId,
    status: "available",
    date: query.date ?? { $gte: todayUtc },
  };

  const collection = getSlotCollection(db);
  const skip = (query.page - 1) * query.limit;

  const [total, docs] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter)
      .sort({ date: 1, startTime: 1, _id: 1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  return {
    slots: docs.map(toSafeSlot),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
    },
  };
}

export async function getPublicSlotById(
  slotId: ObjectId,
  deps: SlotServiceDependencies = {},
): Promise<SafeSlot> {
  const db = resolveDb(deps.database);
  const slot = await getSlotCollection(db).findOne({
    _id: slotId,
    status: "available",
  });
  if (!slot) {
    throw ApiError.notFound("Slot not found", [
      { field: "id", code: "SLOT_NOT_FOUND", message: "Slot not found" },
    ]);
  }

  const visible = await isDoctorPubliclyVisible(slot.doctorId, db);
  if (!visible) {
    throw ApiError.notFound("Slot not found", [
      { field: "id", code: "SLOT_NOT_FOUND", message: "Slot not found" },
    ]);
  }

  return toSafeSlot(slot);
}
