import type { Document, IndexDescription, ObjectId } from "mongodb";

export const PRESCRIPTION_COLLECTION_NAME = "prescriptions";

/** Appointment statuses in which a prescription may be issued. */
export const PRESCRIPTION_ELIGIBLE_APPOINTMENT_STATUSES = [
  "in_progress",
  "completed",
] as const;

/** Required text fields must contain at least one non-whitespace character. */
export const PRESCRIPTION_NON_BLANK_PATTERN = "\\S";

export interface PrescriptionMedicine {
  name: string;
  dosage: string;
  frequency: string;
  duration: string;
  instructions?: string | null;
}

export interface PrescriptionDocument extends Document {
  _id: ObjectId;
  /** Reference to the Appointment document (_id in the appointments collection). */
  appointmentId: ObjectId;
  /** Reference to the patient User document (_id in the users collection). */
  patientId: ObjectId;
  /** Reference to the doctor User document (_id in the users collection). */
  doctorId: ObjectId;
  diagnosis: string;
  medicines: PrescriptionMedicine[];
  tests?: string[] | null;
  advice?: string | null;
  followUpDate?: Date | null;
  notes?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreatePrescriptionInput {
  appointmentId: ObjectId;
  patientId: ObjectId;
  doctorId: ObjectId;
  diagnosis: string;
  medicines: PrescriptionMedicine[];
  tests?: string[] | null;
  advice?: string | null;
  followUpDate?: Date | null;
  notes?: string | null;
}

export const prescriptionCollectionValidator: Document = {
  $jsonSchema: {
    bsonType: "object",
    title: "Prescription",
    required: [
      "appointmentId",
      "patientId",
      "doctorId",
      "diagnosis",
      "medicines",
      "createdAt",
      "updatedAt",
    ],
    additionalProperties: false,
    properties: {
      _id: { bsonType: "objectId" },
      appointmentId: {
        bsonType: "objectId",
        description: "Reference to the Appointment document (_id in the appointments collection).",
      },
      patientId: {
        bsonType: "objectId",
        description: "Reference to the patient User document (_id in the users collection).",
      },
      doctorId: {
        bsonType: "objectId",
        description: "Reference to the doctor User document (_id in the users collection).",
      },
      diagnosis: {
        bsonType: "string",
        minLength: 1,
        maxLength: 2000,
        pattern: PRESCRIPTION_NON_BLANK_PATTERN,
        description:
          "Clinical diagnosis; required and must contain at least one non-whitespace character (max 2000 characters).",
      },
      medicines: {
        bsonType: "array",
        minItems: 1,
        maxItems: 50,
        description:
          "At least one prescribed medicine. Each medicine requires name, dosage, frequency and duration; instructions are optional.",
        items: {
          bsonType: "object",
          required: ["name", "dosage", "frequency", "duration"],
          additionalProperties: false,
          properties: {
            name: {
              bsonType: "string",
              minLength: 1,
              maxLength: 200,
              pattern: PRESCRIPTION_NON_BLANK_PATTERN,
              description: "Medicine name (required, max 200 characters).",
            },
            dosage: {
              bsonType: "string",
              minLength: 1,
              maxLength: 100,
              pattern: PRESCRIPTION_NON_BLANK_PATTERN,
              description: "Medicine dosage, for example 500 mg (required, max 100 characters).",
            },
            frequency: {
              bsonType: "string",
              minLength: 1,
              maxLength: 100,
              pattern: PRESCRIPTION_NON_BLANK_PATTERN,
              description:
                "How often the medicine is taken, for example twice daily (required, max 100 characters).",
            },
            duration: {
              bsonType: "string",
              minLength: 1,
              maxLength: 100,
              pattern: PRESCRIPTION_NON_BLANK_PATTERN,
              description: "Treatment duration, for example 7 days (required, max 100 characters).",
            },
            instructions: {
              bsonType: ["string", "null"],
              minLength: 1,
              maxLength: 500,
              description: "Optional instructions for taking the medicine, or null (max 500 characters).",
            },
          },
        },
      },
      tests: {
        bsonType: ["array", "null"],
        maxItems: 50,
        items: {
          bsonType: "string",
          minLength: 1,
          maxLength: 200,
          pattern: PRESCRIPTION_NON_BLANK_PATTERN,
        },
        description:
          "Optional list of recommended tests (each max 200 characters, up to 50 entries), or null.",
      },
      advice: {
        bsonType: ["string", "null"],
        minLength: 1,
        maxLength: 2000,
        description: "Optional advice for the patient, or null (max 2000 characters).",
      },
      followUpDate: {
        bsonType: ["date", "null"],
        description: "Optional follow-up date, or null.",
      },
      notes: {
        bsonType: ["string", "null"],
        minLength: 1,
        maxLength: 2000,
        description: "Optional additional notes, or null (max 2000 characters).",
      },
      createdAt: {
        bsonType: "date",
        description: "Timestamp when the prescription was created.",
      },
      updatedAt: {
        bsonType: "date",
        description: "Timestamp of the most recent update.",
      },
    },
  },
};

export const prescriptionIndexes: IndexDescription[] = [
  {
    key: { appointmentId: 1 },
    name: "appointmentId_1",
    unique: true,
  },
  {
    key: { patientId: 1, createdAt: -1 },
    name: "patientId_1_createdAt_-1",
  },
  {
    key: { doctorId: 1, createdAt: -1 },
    name: "doctorId_1_createdAt_-1",
  },
];
