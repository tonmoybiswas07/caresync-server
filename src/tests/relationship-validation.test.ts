import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ObjectId, type Db } from "mongodb";
import { appointmentIndexes } from "../modules/appointment/appointment.schema.js";
import { createAppointment } from "../modules/appointment/appointment.model.js";
import { doctorProfileIndexes } from "../modules/doctor-profile/doctor-profile.schema.js";
import { createDoctorProfile } from "../modules/doctor-profile/doctor-profile.model.js";
import { createNotification } from "../modules/notification/notification.model.js";
import { createPayment } from "../modules/payment/payment.model.js";
import { prescriptionIndexes } from "../modules/prescription/prescription.schema.js";
import { createPrescription } from "../modules/prescription/prescription.model.js";
import { reviewIndexes } from "../modules/review/review.schema.js";
import { createReview } from "../modules/review/review.model.js";
import { createSlot } from "../modules/slot/slot.model.js";

type SeedDocument = Record<string, unknown> & { _id: ObjectId };
type Projection = Record<string, 0 | 1>;

interface FakeCollection {
  findOne(
    filter: Record<string, unknown>,
    options?: { projection?: Projection },
  ): Promise<SeedDocument | null>;
  find(
    filter: Record<string, unknown>,
    options?: { projection?: Projection },
  ): { toArray(): Promise<SeedDocument[]> };
  insertOne(document: SeedDocument): Promise<{ acknowledged: true; insertedId: ObjectId }>;
  findOneAndUpdate(
    filter: Record<string, unknown>,
    update: { $set?: Record<string, unknown> },
  ): Promise<SeedDocument | null>;
}

interface TestContext {
  db: Db;
  collections: Map<string, SeedDocument[]>;
  date: Date;
  ids: {
    patientId: ObjectId;
    otherPatientId: ObjectId;
    doctorUserId: ObjectId;
    otherDoctorUserId: ObjectId;
    applicantDoctorUserId: ObjectId;
    adminUserId: ObjectId;
    doctorProfileId: ObjectId;
    otherDoctorProfileId: ObjectId;
    activeClinicId: ObjectId;
    secondClinicId: ObjectId;
    unassignedClinicId: ObjectId;
    inactiveClinicId: ObjectId;
    slotId: ObjectId;
    appointmentId: ObjectId;
  };
}

function getCollectionDocs(
  collections: Map<string, SeedDocument[]>,
  name: string,
): SeedDocument[] {
  let docs = collections.get(name);
  if (!docs) {
    docs = [];
    collections.set(name, docs);
  }
  return docs;
}

function valuesEqual(stored: unknown, expected: unknown): boolean {
  if (expected instanceof ObjectId) {
    return stored instanceof ObjectId && stored.equals(expected);
  }
  return stored === expected;
}

function matchesFilter(document: SeedDocument, filter: Record<string, unknown>): boolean {
  return Object.entries(filter).every(([key, condition]) => {
    if (condition !== null && typeof condition === "object" && "$in" in condition) {
      const candidates = (condition as { $in?: unknown[] }).$in;
      if (Array.isArray(candidates)) {
        return candidates.some((candidate) => valuesEqual(document[key], candidate));
      }
    }
    return valuesEqual(document[key], condition);
  });
}

function projectDocument(document: SeedDocument, projection?: Projection): SeedDocument {
  if (!projection) {
    return { ...document };
  }
  const projected: Record<string, unknown> = {};
  for (const [key, include] of Object.entries(projection)) {
    if (include === 1 && key in document) {
      projected[key] = document[key];
    }
  }
  if (projection._id !== 0 && !("_id" in projected)) {
    projected._id = document._id;
  }
  return projected as SeedDocument;
}

function createFakeDatabase(collections: Map<string, SeedDocument[]>): Db {
  const fakeDb = {
    collection(name: string): FakeCollection {
      const docs = getCollectionDocs(collections, name);
      return {
        async findOne(filter, options) {
          const found = docs.find((document) => matchesFilter(document, filter));
          return found ? projectDocument(found, options?.projection) : null;
        },
        find(filter, options) {
          const results = docs
            .filter((document) => matchesFilter(document, filter))
            .map((document) => projectDocument(document, options?.projection));
          return {
            async toArray() {
              return results;
            },
          };
        },
        async insertOne(document) {
          docs.push({ ...document });
          return { acknowledged: true, insertedId: document._id };
        },
        async findOneAndUpdate(filter, update) {
          const found = docs.find((document) => matchesFilter(document, filter));
          if (!found) {
            return null;
          }
          Object.assign(found, update.$set ?? {});
          return { ...found };
        },
      };
    },
  };
  return fakeDb as unknown as Db;
}

function createFixture(): TestContext {
  const ids: TestContext["ids"] = {
    patientId: new ObjectId(),
    otherPatientId: new ObjectId(),
    doctorUserId: new ObjectId(),
    otherDoctorUserId: new ObjectId(),
    applicantDoctorUserId: new ObjectId(),
    adminUserId: new ObjectId(),
    doctorProfileId: new ObjectId(),
    otherDoctorProfileId: new ObjectId(),
    activeClinicId: new ObjectId(),
    secondClinicId: new ObjectId(),
    unassignedClinicId: new ObjectId(),
    inactiveClinicId: new ObjectId(),
    slotId: new ObjectId(),
    appointmentId: new ObjectId(),
  };
  const date = new Date(Date.UTC(2027, 0, 15, 0, 0, 0, 0));

  const users: SeedDocument[] = [
    { _id: ids.patientId, role: "patient" },
    { _id: ids.otherPatientId, role: "patient" },
    { _id: ids.doctorUserId, role: "operator" },
    { _id: ids.otherDoctorUserId, role: "operator" },
    { _id: ids.applicantDoctorUserId, role: "operator" },
    { _id: ids.adminUserId, role: "admin" },
  ];
  const doctorProfiles: SeedDocument[] = [
    {
      _id: ids.doctorProfileId,
      userId: ids.doctorUserId,
      clinicIds: [ids.activeClinicId, ids.secondClinicId],
    },
    {
      _id: ids.otherDoctorProfileId,
      userId: ids.otherDoctorUserId,
      clinicIds: [ids.secondClinicId],
    },
  ];
  const clinics: SeedDocument[] = [
    { _id: ids.activeClinicId, isActive: true },
    { _id: ids.secondClinicId, isActive: true },
    { _id: ids.unassignedClinicId, isActive: true },
    { _id: ids.inactiveClinicId, isActive: false },
  ];
  const slots: SeedDocument[] = [
    {
      _id: ids.slotId,
      doctorId: ids.doctorProfileId,
      clinicId: ids.activeClinicId,
      date,
      startTime: "09:00",
      endTime: "09:30",
      consultationFee: 500,
      consultationMode: "online",
      status: "available",
    },
  ];
  const appointments: SeedDocument[] = [
    {
      _id: ids.appointmentId,
      patientId: ids.patientId,
      doctorId: ids.doctorProfileId,
      clinicId: ids.activeClinicId,
      slotId: ids.slotId,
      appointmentDate: date,
      startTime: "09:00",
      endTime: "09:30",
      consultationMode: "online",
      consultationFee: 500,
      status: "completed",
    },
  ];

  const collections = new Map<string, SeedDocument[]>([
    ["users", users],
    ["doctorProfiles", doctorProfiles],
    ["clinics", clinics],
    ["slots", slots],
    ["appointments", appointments],
  ]);

  return {
    db: createFakeDatabase(collections),
    collections,
    date,
    ids,
  };
}

function docsIn(context: TestContext, collectionName: string): SeedDocument[] {
  return getCollectionDocs(context.collections, collectionName);
}

function doctorProfileInput(userId: ObjectId, clinicIds: ObjectId[] = []) {
  return {
    userId,
    professionalTitle: "Consultant Cardiologist",
    specialization: "Cardiology",
    qualifications: ["MBBS", "MD"],
    experienceYears: 8,
    consultationFee: 500,
    bio: "Experienced cardiologist.",
    languages: ["English"],
    clinicIds,
    licenseNumber: "LIC-12345",
    licenseDocuments: ["https://example.com/license.pdf"],
  };
}

async function expectCodedError(
  action: () => Promise<unknown>,
  name: string,
  code: string,
): Promise<void> {
  await assert.rejects(action, (error: unknown) => {
    assert.ok(error instanceof Error, "Expected an Error instance.");
    assert.equal(error.name, name);
    assert.equal((error as Error & { code?: unknown }).code, code);
    return true;
  });
}

describe("User -> DoctorProfile relationship", () => {
  it("creates a doctor profile for an existing operator user", async () => {
    const context = createFixture();
    const profile = await createDoctorProfile(
      doctorProfileInput(context.ids.applicantDoctorUserId),
      context.db,
    );

    assert.ok(profile.userId.equals(context.ids.applicantDoctorUserId));
    assert.equal(docsIn(context, "doctorProfiles").length, 3);
  });

  it("rejects a malformed userId", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createDoctorProfile(
          doctorProfileInput("not-an-object-id" as unknown as ObjectId),
          context.db,
        ),
      "DoctorProfileValidationError",
      "INVALID_USER_ID",
    );
  });

  it("rejects a missing user", async () => {
    const context = createFixture();
    await expectCodedError(
      () => createDoctorProfile(doctorProfileInput(new ObjectId()), context.db),
      "DoctorProfileValidationError",
      "USER_NOT_FOUND",
    );
  });

  it("rejects a user that does not have the operator role", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createDoctorProfile(
          doctorProfileInput(context.ids.adminUserId),
          context.db,
        ),
      "DoctorProfileValidationError",
      "INVALID_DOCTOR_ROLE",
    );
  });

  it("prevents a second doctor profile for the same user", async () => {
    const context = createFixture();
    const before = docsIn(context, "doctorProfiles").length;

    await expectCodedError(
      () =>
        createDoctorProfile(
          doctorProfileInput(context.ids.doctorUserId),
          context.db,
        ),
      "DoctorProfileValidationError",
      "DOCTOR_PROFILE_ALREADY_EXISTS",
    );
    assert.equal(docsIn(context, "doctorProfiles").length, before);
  });
});

describe("DoctorProfile -> Clinic relationship", () => {
  it("assigns existing active clinics to a valid doctor owner", async () => {
    const context = createFixture();
    const profile = await createDoctorProfile(
      doctorProfileInput(context.ids.applicantDoctorUserId, [
        context.ids.activeClinicId,
        context.ids.secondClinicId,
      ]),
      context.db,
    );

    assert.deepEqual(
      profile.clinicIds.map((clinicId) => clinicId.toHexString()),
      [context.ids.activeClinicId.toHexString(), context.ids.secondClinicId.toHexString()],
    );
  });

  it("rejects a clinic reference that does not exist", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createDoctorProfile(
          doctorProfileInput(context.ids.applicantDoctorUserId, [new ObjectId()]),
          context.db,
        ),
      "DoctorClinicError",
      "CLINIC_NOT_FOUND",
    );
  });

  it("rejects an inactive clinic reference", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createDoctorProfile(
          doctorProfileInput(context.ids.applicantDoctorUserId, [
            context.ids.inactiveClinicId,
          ]),
          context.db,
        ),
      "DoctorClinicError",
      "CLINIC_INACTIVE",
    );
  });

  it("rejects duplicate clinic assignments", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createDoctorProfile(
          doctorProfileInput(context.ids.applicantDoctorUserId, [
            context.ids.activeClinicId,
            context.ids.activeClinicId,
          ]),
          context.db,
        ),
      "DoctorClinicError",
      "DUPLICATE_CLINIC_ID",
    );
  });
});

describe("DoctorProfile -> Slot relationship", () => {
  it("creates a slot for an existing doctor and assigned active clinic", async () => {
    const context = createFixture();
    const slot = await createSlot(
      {
        doctorId: context.ids.doctorProfileId,
        clinicId: context.ids.activeClinicId,
        date: context.date,
        startTime: "10:00",
        endTime: "10:30",
        consultationFee: 500,
        consultationMode: "online",
      },
      context.db,
    );

    assert.ok(slot.doctorId.equals(context.ids.doctorProfileId));
    assert.ok(slot.clinicId?.equals(context.ids.activeClinicId));
    assert.equal(slot.status, "available");
  });

  it("allows a slot without a clinic when the doctor exists", async () => {
    const context = createFixture();
    const slot = await createSlot(
      {
        doctorId: context.ids.doctorProfileId,
        date: context.date,
        startTime: "11:00",
        endTime: "11:30",
        consultationFee: 500,
        consultationMode: "in_person",
      },
      context.db,
    );

    assert.equal(slot.clinicId, null);
  });

  it("rejects a slot referencing a missing doctor profile", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createSlot(
          {
            doctorId: new ObjectId(),
            date: context.date,
            startTime: "10:00",
            endTime: "10:30",
            consultationFee: 500,
            consultationMode: "online",
          },
          context.db,
        ),
      "SlotValidationError",
      "DOCTOR_NOT_FOUND",
    );
  });

  it("rejects a slot referencing a clinic not assigned to the doctor", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createSlot(
          {
            doctorId: context.ids.doctorProfileId,
            clinicId: context.ids.unassignedClinicId,
            date: context.date,
            startTime: "10:00",
            endTime: "10:30",
            consultationFee: 500,
            consultationMode: "online",
          },
          context.db,
        ),
      "SlotValidationError",
      "CLINIC_NOT_ASSIGNED",
    );
  });

  it("rejects a slot referencing an inactive clinic", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createSlot(
          {
            doctorId: context.ids.doctorProfileId,
            clinicId: context.ids.inactiveClinicId,
            date: context.date,
            startTime: "10:00",
            endTime: "10:30",
            consultationFee: 500,
            consultationMode: "online",
          },
          context.db,
        ),
      "SlotValidationError",
      "CLINIC_INACTIVE",
    );
  });

  it("rejects a slot referencing a clinic that does not exist", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createSlot(
          {
            doctorId: context.ids.doctorProfileId,
            clinicId: new ObjectId(),
            date: context.date,
            startTime: "10:00",
            endTime: "10:30",
            consultationFee: 500,
            consultationMode: "online",
          },
          context.db,
        ),
      "SlotValidationError",
      "CLINIC_NOT_FOUND",
    );
  });
});

function appointmentInput(context: TestContext, overrides: Record<string, unknown> = {}) {
  return {
    patientId: context.ids.patientId,
    doctorId: context.ids.doctorProfileId,
    clinicId: context.ids.activeClinicId,
    slotId: context.ids.slotId,
    appointmentDate: context.date,
    startTime: "09:00",
    endTime: "09:30",
    consultationMode: "online" as const,
    consultationFee: 500,
    ...overrides,
  };
}

describe("Appointment relationships and slot consistency", () => {
  it("creates a consistent appointment for an available slot", async () => {
    const context = createFixture();
    const appointment = await createAppointment(appointmentInput(context), context.db);

    assert.ok(appointment.patientId.equals(context.ids.patientId));
    assert.ok(appointment.doctorId.equals(context.ids.doctorProfileId));
    assert.ok(appointment.slotId.equals(context.ids.slotId));
    assert.equal(docsIn(context, "appointments").length, 2);
  });

  it("rejects a missing patient", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createAppointment(
          appointmentInput(context, { patientId: new ObjectId() }),
          context.db,
        ),
      "AppointmentValidationError",
      "PATIENT_NOT_FOUND",
    );
  });

  it("rejects a patientId that references a non-patient user", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createAppointment(
          appointmentInput(context, { patientId: context.ids.doctorUserId }),
          context.db,
        ),
      "AppointmentValidationError",
      "INVALID_PATIENT_ROLE",
    );
  });

  it("rejects a missing doctor profile", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createAppointment(
          appointmentInput(context, { doctorId: new ObjectId() }),
          context.db,
        ),
      "AppointmentValidationError",
      "DOCTOR_NOT_FOUND",
    );
  });

  it("rejects an unassigned clinic", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createAppointment(
          appointmentInput(context, { clinicId: context.ids.unassignedClinicId }),
          context.db,
        ),
      "AppointmentValidationError",
      "CLINIC_NOT_ASSIGNED",
    );
  });

  it("rejects a missing slot", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createAppointment(
          appointmentInput(context, { slotId: new ObjectId() }),
          context.db,
        ),
      "AppointmentValidationError",
      "SLOT_NOT_FOUND",
    );
  });

  it("rejects a blocked or otherwise unavailable slot", async () => {
    const context = createFixture();
    const slot = docsIn(context, "slots").find((document) =>
      document._id.equals(context.ids.slotId),
    );
    assert.ok(slot);
    slot.status = "blocked";

    await expectCodedError(
      () => createAppointment(appointmentInput(context), context.db),
      "AppointmentValidationError",
      "SLOT_NOT_AVAILABLE",
    );
  });

  it("rejects a slot that belongs to a different doctor profile", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createAppointment(
          appointmentInput(context, {
            doctorId: context.ids.otherDoctorProfileId,
            clinicId: null,
          }),
          context.db,
        ),
      "AppointmentValidationError",
      "SLOT_DOCTOR_MISMATCH",
    );
  });

  it("rejects an appointment clinic that differs from a clinic-specific slot", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createAppointment(
          appointmentInput(context, { clinicId: context.ids.secondClinicId }),
          context.db,
        ),
      "AppointmentValidationError",
      "SLOT_CLINIC_MISMATCH",
    );
  });

  it("rejects a mismatched appointment date", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createAppointment(
          appointmentInput(context, {
            appointmentDate: new Date(Date.UTC(2027, 0, 16)),
          }),
          context.db,
        ),
      "AppointmentValidationError",
      "SLOT_DATE_MISMATCH",
    );
  });

  it("rejects mismatched slot times", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createAppointment(
          appointmentInput(context, { startTime: "09:15", endTime: "09:45" }),
          context.db,
        ),
      "AppointmentValidationError",
      "SLOT_TIME_MISMATCH",
    );
  });

  it("rejects a mismatched consultation mode", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createAppointment(
          appointmentInput(context, { consultationMode: "in_person" }),
          context.db,
        ),
      "AppointmentValidationError",
      "SLOT_MODE_MISMATCH",
    );
  });

  it("rejects a mismatched consultation fee", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createAppointment(
          appointmentInput(context, { consultationFee: 600 }),
          context.db,
        ),
      "AppointmentValidationError",
      "SLOT_FEE_MISMATCH",
    );
  });
});

function paymentInput(context: TestContext, overrides: Record<string, unknown> = {}) {
  return {
    appointmentId: context.ids.appointmentId,
    patientId: context.ids.patientId,
    transactionId: "TXN-1001",
    gateway: "sslcommerz" as const,
    amount: 500,
    currency: "BDT",
    ...overrides,
  };
}

describe("Payment -> Appointment relationship", () => {
  it("creates a payment for the appointment's patient", async () => {
    const context = createFixture();
    const payment = await createPayment(paymentInput(context), context.db);

    assert.ok(payment.appointmentId.equals(context.ids.appointmentId));
    assert.ok(payment.patientId.equals(context.ids.patientId));
    assert.equal(payment.currency, "BDT");
  });

  it("rejects a payment for a missing appointment", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createPayment(
          paymentInput(context, { appointmentId: new ObjectId() }),
          context.db,
        ),
      "PaymentValidationError",
      "APPOINTMENT_NOT_FOUND",
    );
  });

  it("rejects a payment whose patient does not own the appointment", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createPayment(
          paymentInput(context, { patientId: context.ids.otherPatientId }),
          context.db,
        ),
      "PaymentValidationError",
      "PATIENT_APPOINTMENT_MISMATCH",
    );
  });

  it("rejects a payment with a non-patient user reference", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createPayment(
          paymentInput(context, { patientId: context.ids.doctorUserId }),
          context.db,
        ),
      "PaymentValidationError",
      "INVALID_PATIENT_ROLE",
    );
  });

  it("rejects invalid payment amount and currency values", async () => {
    const context = createFixture();
    await expectCodedError(
      () => createPayment(paymentInput(context, { amount: 0 }), context.db),
      "PaymentValidationError",
      "INVALID_AMOUNT",
    );
    await expectCodedError(
      () => createPayment(paymentInput(context, { currency: "US" }), context.db),
      "PaymentValidationError",
      "INVALID_CURRENCY",
    );
  });
});

function prescriptionInput(context: TestContext, overrides: Record<string, unknown> = {}) {
  return {
    appointmentId: context.ids.appointmentId,
    patientId: context.ids.patientId,
    doctorId: context.ids.doctorUserId,
    diagnosis: "Hypertension",
    medicines: [
      {
        name: "Amlodipine",
        dosage: "5 mg",
        frequency: "once daily",
        duration: "30 days",
      },
    ],
    ...overrides,
  };
}

describe("Prescription -> Appointment relationship", () => {
  it("creates a prescription using the DoctorProfile.userId mapping", async () => {
    const context = createFixture();
    const prescription = await createPrescription(
      prescriptionInput(context),
      context.db,
    );

    assert.ok(prescription.doctorId.equals(context.ids.doctorUserId));
    assert.ok(prescription.patientId.equals(context.ids.patientId));
  });

  it("allows prescription creation for an in_progress appointment", async () => {
    const context = createFixture();
    const appointment = docsIn(context, "appointments").find((document) =>
      document._id.equals(context.ids.appointmentId),
    );
    assert.ok(appointment);
    appointment.status = "in_progress";

    const prescription = await createPrescription(
      prescriptionInput(context),
      context.db,
    );
    assert.ok(prescription.appointmentId.equals(context.ids.appointmentId));
  });

  it("rejects a missing appointment", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createPrescription(
          prescriptionInput(context, { appointmentId: new ObjectId() }),
          context.db,
        ),
      "PrescriptionValidationError",
      "APPOINTMENT_NOT_FOUND",
    );
  });

  it("rejects a pending or otherwise ineligible appointment status", async () => {
    const context = createFixture();
    const appointment = docsIn(context, "appointments").find((document) =>
      document._id.equals(context.ids.appointmentId),
    );
    assert.ok(appointment);
    appointment.status = "pending";

    await expectCodedError(
      () => createPrescription(prescriptionInput(context), context.db),
      "PrescriptionValidationError",
      "APPOINTMENT_NOT_ELIGIBLE",
    );
  });

  it("rejects a patient that does not match the appointment", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createPrescription(
          prescriptionInput(context, { patientId: context.ids.otherPatientId }),
          context.db,
        ),
      "PrescriptionValidationError",
      "PATIENT_APPOINTMENT_MISMATCH",
    );
  });

  it("rejects a doctor that does not match the appointment's DoctorProfile.userId", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createPrescription(
          prescriptionInput(context, { doctorId: context.ids.otherDoctorUserId }),
          context.db,
        ),
      "PrescriptionValidationError",
      "DOCTOR_APPOINTMENT_MISMATCH",
    );
    await expectCodedError(
      () =>
        createPrescription(
          prescriptionInput(context, { doctorId: context.ids.doctorProfileId }),
          context.db,
        ),
      "PrescriptionValidationError",
      "DOCTOR_APPOINTMENT_MISMATCH",
    );
  });

  it("rejects a duplicate prescription for the same appointment", async () => {
    const context = createFixture();
    await createPrescription(prescriptionInput(context), context.db);

    await expectCodedError(
      () => createPrescription(prescriptionInput(context), context.db),
      "PrescriptionValidationError",
      "PRESCRIPTION_ALREADY_EXISTS",
    );
    assert.equal(docsIn(context, "prescriptions").length, 1);
  });
});

function reviewInput(context: TestContext, overrides: Record<string, unknown> = {}) {
  return {
    appointmentId: context.ids.appointmentId,
    patientId: context.ids.patientId,
    doctorId: context.ids.doctorUserId,
    rating: 5,
    comment: "Clear explanation and helpful consultation.",
    ...overrides,
  };
}

describe("Review -> Appointment relationship", () => {
  it("creates a review for a completed appointment using the mapped doctor user id", async () => {
    const context = createFixture();
    const review = await createReview(reviewInput(context), context.db);

    assert.ok(review.doctorId.equals(context.ids.doctorUserId));
    assert.ok(review.patientId.equals(context.ids.patientId));
  });

  it("rejects a review for a non-completed appointment", async () => {
    const context = createFixture();
    const appointment = docsIn(context, "appointments").find((document) =>
      document._id.equals(context.ids.appointmentId),
    );
    assert.ok(appointment);
    appointment.status = "confirmed";

    await expectCodedError(
      () => createReview(reviewInput(context), context.db),
      "ReviewValidationError",
      "APPOINTMENT_NOT_COMPLETED",
    );
  });

  it("rejects a missing appointment", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createReview(
          reviewInput(context, { appointmentId: new ObjectId() }),
          context.db,
        ),
      "ReviewValidationError",
      "APPOINTMENT_NOT_FOUND",
    );
  });

  it("rejects a patient that does not match the appointment", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createReview(
          reviewInput(context, { patientId: context.ids.otherPatientId }),
          context.db,
        ),
      "ReviewValidationError",
      "PATIENT_APPOINTMENT_MISMATCH",
    );
  });

  it("rejects a doctor that does not match the appointment's DoctorProfile.userId", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createReview(
          reviewInput(context, { doctorId: context.ids.otherDoctorUserId }),
          context.db,
        ),
      "ReviewValidationError",
      "DOCTOR_APPOINTMENT_MISMATCH",
    );
    await expectCodedError(
      () =>
        createReview(
          reviewInput(context, { doctorId: context.ids.doctorProfileId }),
          context.db,
        ),
      "ReviewValidationError",
      "DOCTOR_APPOINTMENT_MISMATCH",
    );
  });
});

function notificationInput(context: TestContext, overrides: Record<string, unknown> = {}) {
  return {
    recipientId: context.ids.patientId,
    type: "appointment_completed" as const,
    title: "Appointment completed",
    message: "Your appointment has been marked as completed.",
    ...overrides,
  };
}

describe("Notification relationships", () => {
  it("creates a notification for an existing recipient", async () => {
    const context = createFixture();
    const notification = await createNotification(
      notificationInput(context, { senderId: context.ids.doctorUserId }),
      context.db,
    );

    assert.ok(notification.recipientId.equals(context.ids.patientId));
    assert.ok(notification.senderId?.equals(context.ids.doctorUserId));
  });

  it("rejects a notification with a missing recipient", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createNotification(
          notificationInput(context, { recipientId: new ObjectId() }),
          context.db,
        ),
      "NotificationValidationError",
      "RECIPIENT_NOT_FOUND",
    );
  });

  it("rejects a notification with a missing sender", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createNotification(
          notificationInput(context, { senderId: new ObjectId() }),
          context.db,
        ),
      "NotificationValidationError",
      "SENDER_NOT_FOUND",
    );
  });

  it("preserves the relatedModel validation rule", async () => {
    const context = createFixture();
    await expectCodedError(
      () =>
        createNotification(
          notificationInput(context, { relatedModel: "Clinic" }),
          context.db,
        ),
      "NotificationValidationError",
      "INVALID_RELATED_MODEL",
    );
  });
});

describe("Relationship-related unique index safety", () => {
  it("preserves unique profile ownership and appointment-scoped uniqueness", () => {
    const profileUserIdIndex = doctorProfileIndexes.find(
      (index) => index.name === "userId_1",
    );
    assert.ok(profileUserIdIndex);
    assert.equal(profileUserIdIndex.unique, true);

    const activeSlotIndex = appointmentIndexes.find(
      (index) => index.name === "slotId_1_active_unique",
    );
    assert.ok(activeSlotIndex);
    assert.equal(activeSlotIndex.unique, true);
    assert.deepEqual(activeSlotIndex.partialFilterExpression, {
      status: { $in: ["pending", "confirmed", "in_progress"] },
    });

    const prescriptionAppointmentIndex = prescriptionIndexes.find(
      (index) => index.name === "appointmentId_1",
    );
    assert.ok(prescriptionAppointmentIndex);
    assert.equal(prescriptionAppointmentIndex.unique, true);

    const reviewAppointmentIndex = reviewIndexes.find(
      (index) => index.name === "appointmentId_1",
    );
    assert.ok(reviewAppointmentIndex);
    assert.equal(reviewAppointmentIndex.unique, true);
  });
});
