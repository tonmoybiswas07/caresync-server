import type { Document, IndexDescription, ObjectId } from "mongodb";

export const SLOT_COLLECTION_NAME = "slots";

export const SLOT_CONSULTATION_MODES = ["online", "in_person"] as const;
export type SlotConsultationMode = (typeof SLOT_CONSULTATION_MODES)[number];

export const SLOT_STATUSES = ["available", "booked", "blocked"] as const;
export type SlotStatus = (typeof SLOT_STATUSES)[number];
export const SLOT_DEFAULT_STATUS: SlotStatus = "available";

export const SLOT_TIME_PATTERN = "^([01][0-9]|2[0-3]):[0-5][0-9]$";

export interface SlotDocument extends Document {
  _id: ObjectId;
  doctorId: ObjectId;
  clinicId?: ObjectId | null;
  /** Slot date normalized to UTC midnight. */
  date: Date;
  /** Start time in 24-hour HH:MM format. */
  startTime: string;
  /** End time in 24-hour HH:MM format; must be later than startTime. */
  endTime: string;
  consultationFee: number;
  consultationMode: SlotConsultationMode;
  status: SlotStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateSlotInput {
  doctorId: ObjectId;
  clinicId?: ObjectId | null;
  date: Date;
  startTime: string;
  endTime: string;
  consultationFee: number;
  consultationMode: SlotConsultationMode;
  status?: SlotStatus;
}

export const slotCollectionValidator: Document = {
  $jsonSchema: {
    bsonType: "object",
    title: "Slot",
    required: [
      "doctorId",
      "date",
      "startTime",
      "endTime",
      "consultationFee",
      "consultationMode",
      "status",
      "createdAt",
      "updatedAt",
    ],
    additionalProperties: false,
    properties: {
      _id: { bsonType: "objectId" },
      doctorId: {
        bsonType: "objectId",
        description: "Reference to the DoctorProfile document (_id in the doctorProfiles collection).",
      },
      clinicId: {
        bsonType: ["objectId", "null"],
        description: "Optional reference to a Clinic document (_id in the clinics collection), or null.",
      },
      date: {
        bsonType: "date",
        description: "Slot date. createSlot() normalizes it to UTC midnight.",
      },
      startTime: {
        bsonType: "string",
        pattern: SLOT_TIME_PATTERN,
        description: "Start time in 24-hour HH:MM format (00:00-23:59).",
      },
      endTime: {
        bsonType: "string",
        pattern: SLOT_TIME_PATTERN,
        description: "End time in 24-hour HH:MM format (00:00-23:59), later than startTime.",
      },
      consultationFee: {
        bsonType: "number",
        minimum: 0,
        exclusiveMinimum: true,
        description: "Consultation fee; must be a positive number.",
      },
      consultationMode: {
        bsonType: "string",
        enum: [...SLOT_CONSULTATION_MODES],
        description: "Consultation mode: online or in_person.",
      },
      status: {
        bsonType: "string",
        enum: [...SLOT_STATUSES],
        description: "Slot status: available, booked or blocked.",
      },
      createdAt: {
        bsonType: "date",
        description: "Timestamp when the slot was created.",
      },
      updatedAt: {
        bsonType: "date",
        description: "Timestamp of the most recent update.",
      },
    },
  },
  // JSON Schema cannot compare two fields, so enforce endTime > startTime at write time.
  $expr: { $gt: ["$endTime", "$startTime"] },
};

/**
 * Uniqueness is scoped to doctorId + date + startTime + endTime. clinicId is
 * intentionally excluded so the same doctor cannot hold duplicate slots at
 * different clinics (or with clinicId unset). Clinic-specific queries use the
 * separate clinicId index below.
 */
export const slotIndexes: IndexDescription[] = [
  {
    key: { doctorId: 1, date: 1, startTime: 1, endTime: 1 },
    name: "doctorId_1_date_1_startTime_1_endTime_1",
    unique: true,
  },
  {
    // Doctor availability filtered by status. Equality fields precede the date
    // range/sort; startTime orders same-day slots without a blocking sort.
    key: { doctorId: 1, status: 1, date: 1, startTime: 1 },
    name: "doctorId_1_status_1_date_1_startTime_1",
  },
  {
    // Clinic schedule queries that do not specify a consultation mode.
    key: { clinicId: 1, date: 1, status: 1 },
    name: "clinicId_1_date_1_status_1",
  },
  {
    // Clinic availability narrowed by consultation mode and status.
    // Equality fields precede the date range/sort; startTime orders
    // same-day slots without a blocking sort.
    key: {
      clinicId: 1,
      consultationMode: 1,
      status: 1,
      date: 1,
      startTime: 1,
    },
    name: "clinicId_1_consultationMode_1_status_1_date_1_startTime_1",
  },
  {
    key: { date: 1, status: 1 },
    name: "date_1_status_1",
  },
];
