import type { Document, IndexDescription, ObjectId } from "mongodb";

export const APPOINTMENT_COLLECTION_NAME = "appointments";

export const APPOINTMENT_STATUSES = [
  "pending",
  "confirmed",
  "in_progress",
  "completed",
  "cancelled",
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];
export const APPOINTMENT_DEFAULT_STATUS: AppointmentStatus = "pending";

/** Statuses that occupy a slot; only one active appointment is allowed per slot. */
export const APPOINTMENT_ACTIVE_STATUSES = [
  "pending",
  "confirmed",
  "in_progress",
] as const;

export const APPOINTMENT_PAYMENT_STATUSES = [
  "unpaid",
  "paid",
  "refunded",
  "failed",
] as const;
export type AppointmentPaymentStatus = (typeof APPOINTMENT_PAYMENT_STATUSES)[number];
export const APPOINTMENT_DEFAULT_PAYMENT_STATUS: AppointmentPaymentStatus = "unpaid";

export const APPOINTMENT_CONSULTATION_MODES = ["online", "in_person"] as const;
export type AppointmentConsultationMode = (typeof APPOINTMENT_CONSULTATION_MODES)[number];

export const APPOINTMENT_TIME_PATTERN = "^([01][0-9]|2[0-3]):[0-5][0-9]$";

export interface AppointmentDocument extends Document {
  _id: ObjectId;
  patientId: ObjectId;
  doctorId: ObjectId;
  clinicId?: ObjectId | null;
  slotId: ObjectId;
  /** Appointment date normalized to UTC midnight. */
  appointmentDate: Date;
  /** Start time in 24-hour HH:MM format. */
  startTime: string;
  /** End time in 24-hour HH:MM format; must be later than startTime. */
  endTime: string;
  consultationMode: AppointmentConsultationMode;
  consultationFee: number;
  reasonForVisit?: string | null;
  symptoms?: string | null;
  status: AppointmentStatus;
  paymentStatus: AppointmentPaymentStatus;
  cancellationReason?: string | null;
  /** Optional reference to the User document that cancelled the appointment. */
  cancelledBy?: ObjectId | null;
  completedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateAppointmentInput {
  patientId: ObjectId;
  doctorId: ObjectId;
  clinicId?: ObjectId | null;
  slotId: ObjectId;
  appointmentDate: Date;
  startTime: string;
  endTime: string;
  consultationMode: AppointmentConsultationMode;
  consultationFee: number;
  reasonForVisit?: string | null;
  symptoms?: string | null;
  status?: AppointmentStatus;
  paymentStatus?: AppointmentPaymentStatus;
  cancellationReason?: string | null;
  cancelledBy?: ObjectId | null;
  completedAt?: Date | null;
}

export const appointmentCollectionValidator: Document = {
  $jsonSchema: {
    bsonType: "object",
    title: "Appointment",
    required: [
      "patientId",
      "doctorId",
      "slotId",
      "appointmentDate",
      "startTime",
      "endTime",
      "consultationMode",
      "consultationFee",
      "status",
      "paymentStatus",
      "createdAt",
      "updatedAt",
    ],
    additionalProperties: false,
    properties: {
      _id: { bsonType: "objectId" },
      patientId: {
        bsonType: "objectId",
        description: "Reference to the patient User document (_id in the users collection).",
      },
      doctorId: {
        bsonType: "objectId",
        description: "Reference to the DoctorProfile document (_id in the doctorProfiles collection).",
      },
      clinicId: {
        bsonType: ["objectId", "null"],
        description: "Optional reference to a Clinic document (_id in the clinics collection), or null.",
      },
      slotId: {
        bsonType: "objectId",
        description: "Reference to the Slot document (_id in the slots collection).",
      },
      appointmentDate: {
        bsonType: "date",
        description: "Appointment date. createAppointment() normalizes it to UTC midnight.",
      },
      startTime: {
        bsonType: "string",
        pattern: APPOINTMENT_TIME_PATTERN,
        description: "Start time in 24-hour HH:MM format (00:00-23:59).",
      },
      endTime: {
        bsonType: "string",
        pattern: APPOINTMENT_TIME_PATTERN,
        description: "End time in 24-hour HH:MM format (00:00-23:59), later than startTime.",
      },
      consultationMode: {
        bsonType: "string",
        enum: [...APPOINTMENT_CONSULTATION_MODES],
        description: "Consultation mode: online or in_person.",
      },
      consultationFee: {
        bsonType: "number",
        minimum: 0,
        exclusiveMinimum: true,
        description: "Consultation fee; must be a positive number.",
      },
      reasonForVisit: {
        bsonType: ["string", "null"],
        minLength: 1,
        maxLength: 1000,
        description: "Optional reason for the visit (max 1000 characters) or null.",
      },
      symptoms: {
        bsonType: ["string", "null"],
        minLength: 1,
        maxLength: 2000,
        description: "Optional reported symptoms (max 2000 characters) or null.",
      },
      status: {
        bsonType: "string",
        enum: [...APPOINTMENT_STATUSES],
        description: "Appointment status: pending, confirmed, in_progress, completed or cancelled.",
      },
      paymentStatus: {
        bsonType: "string",
        enum: [...APPOINTMENT_PAYMENT_STATUSES],
        description: "Payment status: unpaid, paid, refunded or failed.",
      },
      cancellationReason: {
        bsonType: ["string", "null"],
        minLength: 1,
        maxLength: 1000,
        description: "Optional cancellation reason (max 1000 characters) or null.",
      },
      cancelledBy: {
        bsonType: ["objectId", "null"],
        description: "Optional reference to the User document that cancelled the appointment, or null.",
      },
      completedAt: {
        bsonType: ["date", "null"],
        description: "Optional timestamp when the appointment was completed, or null.",
      },
      createdAt: {
        bsonType: "date",
        description: "Timestamp when the appointment was created.",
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

export const appointmentIndexes: IndexDescription[] = [
  {
    key: { patientId: 1, appointmentDate: -1 },
    name: "patientId_1_appointmentDate_-1",
  },
  {
    key: { doctorId: 1, appointmentDate: -1 },
    name: "doctorId_1_appointmentDate_-1",
  },
  {
    key: { slotId: 1 },
    name: "slotId_1_active_unique",
    unique: true,
    partialFilterExpression: {
      status: { $in: [...APPOINTMENT_ACTIVE_STATUSES] },
    },
  },
  {
    key: { status: 1, appointmentDate: 1 },
    name: "status_1_appointmentDate_1",
  },
  {
    key: { appointmentDate: 1 },
    name: "appointmentDate_1",
  },
  // Payment-status queues (for example unpaid or failed appointments) ordered by date.
  {
    key: { paymentStatus: 1, appointmentDate: 1 },
    name: "paymentStatus_1_appointmentDate_1",
  },
];
