import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ObjectId } from "mongodb";
import { createAppointment } from "../modules/appointment/appointment.model.js";
import {
  appointmentCollectionValidator,
  appointmentIndexes,
} from "../modules/appointment/appointment.schema.js";
import {
  clinicCollectionValidator,
  clinicIndexes,
} from "../modules/clinic/clinic.schema.js";
import {
  departmentCollectionValidator,
  departmentIndexes,
} from "../modules/department/department.schema.js";
import {
  doctorProfileCollectionValidator,
  doctorProfileIndexes,
} from "../modules/doctor-profile/doctor-profile.schema.js";
import { createNotification } from "../modules/notification/notification.model.js";
import {
  notificationCollectionValidator,
  notificationIndexes,
} from "../modules/notification/notification.schema.js";
import { createPayment } from "../modules/payment/payment.model.js";
import {
  paymentCollectionValidator,
  paymentIndexes,
} from "../modules/payment/payment.schema.js";
import { createPrescription } from "../modules/prescription/prescription.model.js";
import {
  prescriptionCollectionValidator,
  prescriptionIndexes,
} from "../modules/prescription/prescription.schema.js";
import { createReview } from "../modules/review/review.model.js";
import {
  reviewCollectionValidator,
  reviewIndexes,
} from "../modules/review/review.schema.js";
import { createSlot } from "../modules/slot/slot.model.js";
import {
  slotCollectionValidator,
  slotIndexes,
} from "../modules/slot/slot.schema.js";
import { createUser } from "../modules/user/user.model.js";
import {
  userCollectionValidator,
  userIndexes,
} from "../modules/user/user.schema.js";
import {
  createTestFixture,
  expectCodedError,
  validateCollectionValidator,
  type TestContext,
} from "./test-helpers.js";

function validUserDoc(overrides: Record<string, unknown> = {}) {
  const now = new Date();
  return {
    _id: new ObjectId(),
    name: "Jane Doe",
    email: "jane@example.com",
    passwordHash: "$2b$10$hashedvalueexample",
    role: "patient",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function validDoctorProfileDoc(overrides: Record<string, unknown> = {}) {
  const now = new Date();
  return {
    _id: new ObjectId(),
    userId: new ObjectId(),
    professionalTitle: "Consultant Cardiologist",
    specialization: "Cardiology",
    qualifications: ["MBBS", "MD"],
    experienceYears: 8,
    consultationFee: 500,
    bio: "Experienced specialist.",
    languages: ["English"],
    clinicIds: [],
    licenseNumber: "LIC-12345",
    licenseDocuments: ["https://example.com/license.pdf"],
    verificationStatus: "pending",
    averageRating: 0,
    totalReviews: 0,
    isAvailable: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function validDepartmentDoc(overrides: Record<string, unknown> = {}) {
  const now = new Date();
  return {
    _id: new ObjectId(),
    name: "Cardiology",
    slug: "cardiology",
    description: "Heart care",
    icon: "heart",
    image: null,
    isActive: true,
    displayOrder: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function validClinicDoc(overrides: Record<string, unknown> = {}) {
  const now = new Date();
  return {
    _id: new ObjectId(),
    name: "CareSync Central Clinic",
    slug: "caresync-central-clinic",
    description: "Main branch",
    logo: null,
    images: [],
    email: "clinic@example.com",
    phone: "+8801700000000",
    address: "123 Health Ave",
    city: "Dhaka",
    state: null,
    country: "Bangladesh",
    postalCode: "1200",
    location: { type: "Point", coordinates: [90.4125, 23.8103] },
    facilities: ["ECG", "Lab"],
    openingHours: { monday: { open: "09:00", close: "17:00" }, sunday: null },
    isActive: true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function slotInput(context: TestContext, overrides: Record<string, unknown> = {}) {
  return {
    doctorId: context.ids.doctorProfileId,
    clinicId: context.ids.activeClinicId,
    date: context.date,
    startTime: "10:00",
    endTime: "10:30",
    consultationFee: 500,
    consultationMode: "online" as const,
    ...overrides,
  };
}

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

function reviewInput(context: TestContext, overrides: Record<string, unknown> = {}) {
  return {
    appointmentId: context.ids.appointmentId,
    patientId: context.ids.patientId,
    doctorId: context.ids.doctorUserId,
    rating: 5,
    comment: "Very helpful consultation.",
    ...overrides,
  };
}

describe("User model and schema validation", () => {
  it("accepts a valid user document and rejects missing required fields, bad email, role, and status", () => {
    assert.deepEqual(validateCollectionValidator(userCollectionValidator, validUserDoc()), []);

    const missingEmail = validUserDoc();
    delete (missingEmail as Record<string, unknown>).email;
    assert.ok(validateCollectionValidator(userCollectionValidator, missingEmail).length > 0);

    const missingPasswordHash = validUserDoc();
    delete (missingPasswordHash as Record<string, unknown>).passwordHash;
    assert.ok(validateCollectionValidator(userCollectionValidator, missingPasswordHash).length > 0);

    assert.ok(
      validateCollectionValidator(userCollectionValidator, validUserDoc({ email: "not-an-email" }))
        .length > 0,
    );
    assert.ok(
      validateCollectionValidator(userCollectionValidator, validUserDoc({ role: "doctor" }))
        .length > 0,
    );
    assert.ok(
      validateCollectionValidator(userCollectionValidator, validUserDoc({ status: "banned" }))
        .length > 0,
    );
  });

  it("normalizes email and rejects duplicate email via simulated unique email_1 constraint", async () => {
    const context = createTestFixture([
      { collection: "users", fields: ["email"] },
    ]);

    const user = await createUser(
      {
        name: "  Alice Smith  ",
        email: "  Alice.Smith@Example.COM ",
        passwordHash: "$2b$10$hashedvalueexample",
      },
      context.db,
    );
    assert.equal(user.name, "Alice Smith");
    assert.equal(user.email, "alice.smith@example.com");
    assert.equal(user.role, "patient");
    assert.equal(user.status, "active");

    await assert.rejects(
      () =>
        createUser(
          {
            name: "Alice Duplicate",
            email: "ALICE.SMITH@example.com",
            passwordHash: "$2b$10$hashedvalueexample",
          },
          context.db,
        ),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal((error as Error & { code?: number }).code, 11000);
        return true;
      },
    );
  });
});

describe("DoctorProfile schema validation", () => {
  it("accepts a valid document and rejects missing userId, invalid status, fee, and experienceYears", () => {
    assert.deepEqual(
      validateCollectionValidator(doctorProfileCollectionValidator, validDoctorProfileDoc()),
      [],
    );

    const missingUser = validDoctorProfileDoc();
    delete (missingUser as Record<string, unknown>).userId;
    assert.ok(
      validateCollectionValidator(doctorProfileCollectionValidator, missingUser).length > 0,
    );

    assert.ok(
      validateCollectionValidator(
        doctorProfileCollectionValidator,
        validDoctorProfileDoc({ verificationStatus: "verified" }),
      ).length > 0,
    );
    assert.ok(
      validateCollectionValidator(
        doctorProfileCollectionValidator,
        validDoctorProfileDoc({ consultationFee: -10 }),
      ).length > 0,
    );
    assert.ok(
      validateCollectionValidator(
        doctorProfileCollectionValidator,
        validDoctorProfileDoc({ experienceYears: -1 }),
      ).length > 0,
    );
    assert.ok(
      validateCollectionValidator(
        doctorProfileCollectionValidator,
        validDoctorProfileDoc({ experienceYears: 81 }),
      ).length > 0,
    );
  });
});

describe("Department schema validation", () => {
  it("accepts a valid document and rejects missing name, missing slug, and invalid values", () => {
    assert.deepEqual(
      validateCollectionValidator(departmentCollectionValidator, validDepartmentDoc()),
      [],
    );

    const missingName = validDepartmentDoc();
    delete (missingName as Record<string, unknown>).name;
    assert.ok(validateCollectionValidator(departmentCollectionValidator, missingName).length > 0);

    const missingSlug = validDepartmentDoc();
    delete (missingSlug as Record<string, unknown>).slug;
    assert.ok(validateCollectionValidator(departmentCollectionValidator, missingSlug).length > 0);

    assert.ok(
      validateCollectionValidator(
        departmentCollectionValidator,
        validDepartmentDoc({ slug: "Invalid Slug!" }),
      ).length > 0,
    );
    assert.ok(
      validateCollectionValidator(
        departmentCollectionValidator,
        validDepartmentDoc({ displayOrder: -1 }),
      ).length > 0,
    );
    assert.ok(
      validateCollectionValidator(
        departmentCollectionValidator,
        validDepartmentDoc({ name: "" }),
      ).length > 0,
    );
  });
});

describe("Clinic schema validation", () => {
  it("accepts a valid document and rejects missing fields, invalid GeoJSON location, and bad opening hours", () => {
    assert.deepEqual(
      validateCollectionValidator(clinicCollectionValidator, validClinicDoc()),
      [],
    );

    const missingAddress = validClinicDoc();
    delete (missingAddress as Record<string, unknown>).address;
    assert.ok(validateCollectionValidator(clinicCollectionValidator, missingAddress).length > 0);

    assert.ok(
      validateCollectionValidator(
        clinicCollectionValidator,
        validClinicDoc({ location: { type: "Polygon", coordinates: [90, 23] } }),
      ).length > 0,
    );
    assert.ok(
      validateCollectionValidator(
        clinicCollectionValidator,
        validClinicDoc({ location: { type: "Point", coordinates: [181, 23] } }),
      ).length > 0,
    );
    assert.ok(
      validateCollectionValidator(
        clinicCollectionValidator,
        validClinicDoc({ location: { type: "Point", coordinates: [90, 95] } }),
      ).length > 0,
    );
    assert.ok(
      validateCollectionValidator(
        clinicCollectionValidator,
        validClinicDoc({ location: { type: "Point", coordinates: [90] } }),
      ).length > 0,
    );
    assert.ok(
      validateCollectionValidator(
        clinicCollectionValidator,
        validClinicDoc({ openingHours: { funday: { open: "09:00", close: "17:00" } } }),
      ).length > 0,
    );
    assert.ok(
      validateCollectionValidator(
        clinicCollectionValidator,
        validClinicDoc({ openingHours: { monday: { open: "25:00", close: "17:00" } } }),
      ).length > 0,
    );
  });
});

describe("Slot validation", () => {
  it("rejects invalid time range, time format, consultation fee, mode, and status", async () => {
    const context = createTestFixture();

    await expectCodedError(
      () => createSlot(slotInput(context, { startTime: "10:30", endTime: "10:00" }), context.db),
      "SlotValidationError",
      "INVALID_TIME_RANGE",
    );
    await expectCodedError(
      () => createSlot(slotInput(context, { startTime: "10:00", endTime: "10:00" }), context.db),
      "SlotValidationError",
      "INVALID_TIME_RANGE",
    );
    await expectCodedError(
      () => createSlot(slotInput(context, { startTime: "24:00" }), context.db),
      "SlotValidationError",
      "INVALID_TIME_FORMAT",
    );
    for (const badFee of [0, -100, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expectCodedError(
        () => createSlot(slotInput(context, { consultationFee: badFee }), context.db),
        "SlotValidationError",
        "INVALID_CONSULTATION_FEE",
      );
    }
    await expectCodedError(
      () => createSlot(slotInput(context, { consultationMode: "phone" }), context.db),
      "SlotValidationError",
      "INVALID_CONSULTATION_MODE",
    );
    await expectCodedError(
      () => createSlot(slotInput(context, { status: "expired" }), context.db),
      "SlotValidationError",
      "INVALID_STATUS",
    );
  });
});

describe("Appointment validation", () => {
  it("rejects missing references, invalid statuses, and invalid date/time values", async () => {
    const context = createTestFixture();

    await expectCodedError(
      () => createAppointment(appointmentInput(context, { patientId: undefined }), context.db),
      "AppointmentValidationError",
      "INVALID_PATIENT_ID",
    );
    await expectCodedError(
      () => createAppointment(appointmentInput(context, { doctorId: undefined }), context.db),
      "AppointmentValidationError",
      "INVALID_DOCTOR_ID",
    );
    await expectCodedError(
      () => createAppointment(appointmentInput(context, { slotId: undefined }), context.db),
      "AppointmentValidationError",
      "INVALID_SLOT_ID",
    );
    await expectCodedError(
      () => createAppointment(appointmentInput(context, { status: "no_show" }), context.db),
      "AppointmentValidationError",
      "INVALID_STATUS",
    );
    await expectCodedError(
      () => createAppointment(appointmentInput(context, { paymentStatus: "partial" }), context.db),
      "AppointmentValidationError",
      "INVALID_PAYMENT_STATUS",
    );
    await expectCodedError(
      () =>
        createAppointment(
          appointmentInput(context, { appointmentDate: new Date("invalid") }),
          context.db,
        ),
      "AppointmentValidationError",
      "INVALID_APPOINTMENT_DATE",
    );
    await expectCodedError(
      () => createAppointment(appointmentInput(context, { startTime: "9:00" }), context.db),
      "AppointmentValidationError",
      "INVALID_TIME_FORMAT",
    );
    await expectCodedError(
      () =>
        createAppointment(
          appointmentInput(context, { startTime: "11:00", endTime: "10:00" }),
          context.db,
        ),
      "AppointmentValidationError",
      "INVALID_TIME_RANGE",
    );
  });
});

describe("Payment validation", () => {
  it("rejects invalid amount, gateway, and payment status", async () => {
    const context = createTestFixture();
    const base = {
      appointmentId: context.ids.appointmentId,
      patientId: context.ids.patientId,
      transactionId: "TXN-VAL-1",
      gateway: "sslcommerz" as const,
      amount: 500,
    };

    for (const badAmount of [0, -50, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expectCodedError(
        () => createPayment({ ...base, amount: badAmount }, context.db),
        "PaymentValidationError",
        "INVALID_AMOUNT",
      );
    }
    await expectCodedError(
      () => createPayment({ ...base, gateway: "paypal" as "stripe" }, context.db),
      "PaymentValidationError",
      "INVALID_GATEWAY",
    );
    await expectCodedError(
      () => createPayment({ ...base, status: "authorized" as "paid" }, context.db),
      "PaymentValidationError",
      "INVALID_STATUS",
    );
  });
});

describe("Prescription validation", () => {
  it("rejects empty medicine list, invalid medicine entries, and invalid appointment reference", async () => {
    const context = createTestFixture();

    await expectCodedError(
      () => createPrescription(prescriptionInput(context, { medicines: [] }), context.db),
      "PrescriptionValidationError",
      "INVALID_MEDICINES",
    );
    await expectCodedError(
      () => createPrescription(prescriptionInput(context, { medicines: ["invalid"] }), context.db),
      "PrescriptionValidationError",
      "INVALID_MEDICINES",
    );
    await expectCodedError(
      () =>
        createPrescription(
          prescriptionInput(context, {
            medicines: [{ name: "   ", dosage: "5 mg", frequency: "daily", duration: "7 days" }],
          }),
          context.db,
        ),
      "PrescriptionValidationError",
      "INVALID_MEDICINE_NAME",
    );
    await expectCodedError(
      () =>
        createPrescription(
          prescriptionInput(context, {
            medicines: [{ name: "A", dosage: "", frequency: "daily", duration: "7 days" }],
          }),
          context.db,
        ),
      "PrescriptionValidationError",
      "INVALID_MEDICINE_DOSAGE",
    );
    await expectCodedError(
      () =>
        createPrescription(
          prescriptionInput(context, {
            medicines: [{ name: "A", dosage: "5 mg", frequency: "  ", duration: "7 days" }],
          }),
          context.db,
        ),
      "PrescriptionValidationError",
      "INVALID_MEDICINE_FREQUENCY",
    );
    await expectCodedError(
      () =>
        createPrescription(
          prescriptionInput(context, {
            medicines: [{ name: "A", dosage: "5 mg", frequency: "daily", duration: "" }],
          }),
          context.db,
        ),
      "PrescriptionValidationError",
      "INVALID_MEDICINE_DURATION",
    );
    await expectCodedError(
      () =>
        createPrescription(
          prescriptionInput(context, { appointmentId: "invalid-id" }),
          context.db,
        ),
      "PrescriptionValidationError",
      "INVALID_APPOINTMENT_ID",
    );
  });
});

describe("Review validation", () => {
  it("rejects ratings below 1, above 5, and non-integer values", async () => {
    const context = createTestFixture();

    for (const badRating of [0, -1, 6, 4.5, Number.NaN]) {
      await expectCodedError(
        () => createReview(reviewInput(context, { rating: badRating }), context.db),
        "ReviewValidationError",
        "INVALID_RATING",
      );
    }

    assert.ok(
      validateCollectionValidator(reviewCollectionValidator, {
        _id: new ObjectId(),
        appointmentId: new ObjectId(),
        patientId: new ObjectId(),
        doctorId: new ObjectId(),
        rating: 4.5,
        comment: null,
        isVisible: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      }).length > 0,
    );
  });
});

describe("Notification validation", () => {
  it("rejects invalid type, unsafe actionUrl, invalid recipient, and invalid message/title length", async () => {
    const context = createTestFixture();
    const base = {
      recipientId: context.ids.patientId,
      type: "system" as const,
      title: "System alert",
      message: "Scheduled maintenance tonight.",
    };

    await expectCodedError(
      () => createNotification({ ...base, type: "promo_spam" as "system" }, context.db),
      "NotificationValidationError",
      "INVALID_TYPE",
    );
    await expectCodedError(
      () => createNotification({ ...base, actionUrl: "https://evil.example" }, context.db),
      "NotificationValidationError",
      "INVALID_ACTION_URL",
    );
    await expectCodedError(
      () => createNotification({ ...base, recipientId: "bad-id" as unknown as ObjectId }, context.db),
      "NotificationValidationError",
      "INVALID_RECIPIENT_ID",
    );
    for (const badMessage of ["", "   ", "m".repeat(2001)]) {
      await expectCodedError(
        () => createNotification({ ...base, message: badMessage }, context.db),
        "NotificationValidationError",
        "INVALID_MESSAGE",
      );
    }
    for (const badTitle of ["", "   ", "t".repeat(201)]) {
      await expectCodedError(
        () => createNotification({ ...base, title: badTitle }, context.db),
        "NotificationValidationError",
        "INVALID_TITLE",
      );
    }
  });
});

describe("Index definitions across all 10 collections", () => {
  it("defines all 40 expected explicit indexes with required unique, partial, and geospatial flags", () => {
    const allIndexes = [
      userIndexes,
      doctorProfileIndexes,
      departmentIndexes,
      clinicIndexes,
      slotIndexes,
      appointmentIndexes,
      paymentIndexes,
      prescriptionIndexes,
      reviewIndexes,
      notificationIndexes,
    ];
    assert.equal(
      allIndexes.reduce((sum, list) => sum + list.length, 0),
      40,
    );

    assert.equal(userIndexes.find((i) => i.name === "email_1")?.unique, true);
    assert.equal(doctorProfileIndexes.find((i) => i.name === "userId_1")?.unique, true);
    assert.equal(departmentIndexes.find((i) => i.name === "name_1")?.unique, true);
    assert.equal(departmentIndexes.find((i) => i.name === "slug_1")?.unique, true);
    assert.equal(clinicIndexes.find((i) => i.name === "slug_1")?.unique, true);
    assert.deepEqual(
      clinicIndexes.find((i) => i.name === "location_2dsphere")?.key,
      { location: "2dsphere" },
    );
    assert.equal(
      slotIndexes.find((i) => i.name === "doctorId_1_date_1_startTime_1_endTime_1")?.unique,
      true,
    );

    const activeSlot = appointmentIndexes.find((i) => i.name === "slotId_1_active_unique");
    assert.equal(activeSlot?.unique, true);
    assert.deepEqual(activeSlot?.partialFilterExpression, {
      status: { $in: ["pending", "confirmed", "in_progress"] },
    });

    assert.equal(paymentIndexes.find((i) => i.name === "transactionId_1")?.unique, true);
    assert.deepEqual(
      paymentIndexes.find((i) => i.name === "gateway_1_gatewayTransactionId_1")
        ?.partialFilterExpression,
      { gatewayTransactionId: { $type: "string" } },
    );
    assert.equal(prescriptionIndexes.find((i) => i.name === "appointmentId_1")?.unique, true);
    assert.equal(reviewIndexes.find((i) => i.name === "appointmentId_1")?.unique, true);
    assert.equal(notificationIndexes.every((i) => !i.unique), true);
  });

  it("ensures every collection validator defines strict top-level additionalProperties: false", () => {
    const validators = [
      userCollectionValidator,
      doctorProfileCollectionValidator,
      departmentCollectionValidator,
      clinicCollectionValidator,
      slotCollectionValidator,
      appointmentCollectionValidator,
      paymentCollectionValidator,
      prescriptionCollectionValidator,
      reviewCollectionValidator,
      notificationCollectionValidator,
    ];
    for (const validator of validators) {
      const schema = validator.$jsonSchema as Record<string, unknown>;
      assert.equal(schema.bsonType, "object");
      assert.equal(schema.additionalProperties, false);
      assert.ok(Array.isArray(schema.required) && schema.required.length > 0);
    }
  });
});
