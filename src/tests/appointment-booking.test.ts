import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import express, { type Express } from "express";
import { ObjectId } from "mongodb";
import { createAuthenticate } from "../middleware/auth.js";
import { errorHandler } from "../middleware/error-handler.js";
import { notFoundHandler } from "../middleware/not-found-handler.js";
import { createAppointmentRouter } from "../modules/appointment/appointment.routes.js";
import { signAccessToken } from "../security/jwt.js";
import {
  createFakeTransactionalClient,
  getCollectionDocs,
  type SeedDocument,
} from "./test-helpers.js";

const TEST_JWT_SECRET = randomBytes(32).toString("hex");
const FIXED_NOW = new Date("2027-01-10T08:00:00.000Z");

function tokenFor(user: SeedDocument): string {
  return signAccessToken(
    {
      userId: user._id.toHexString(),
      role: user.role as "admin" | "operator" | "patient",
    },
    { secret: TEST_JWT_SECRET, expiresInSeconds: 900 },
  );
}

function createAppointmentFixture() {
  const now = FIXED_NOW;
  const futureDate = new Date("2027-01-20T00:00:00.000Z");
  const pastDate = new Date("2027-01-05T00:00:00.000Z");

  const patient1: SeedDocument = {
    _id: new ObjectId(),
    name: "Alice Patient",
    email: "alice@example.com",
    passwordHash: "h1",
    role: "patient",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };
  const patient2: SeedDocument = {
    _id: new ObjectId(),
    name: "Bob Patient",
    email: "bob@example.com",
    passwordHash: "h2",
    role: "patient",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };
  const op1User: SeedDocument = {
    _id: new ObjectId(),
    name: "Dr. One",
    email: "op1@example.com",
    passwordHash: "h3",
    role: "operator",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };
  const op2User: SeedDocument = {
    _id: new ObjectId(),
    name: "Dr. Two",
    email: "op2@example.com",
    passwordHash: "h4",
    role: "operator",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };
  const pendingOpUser: SeedDocument = {
    _id: new ObjectId(),
    name: "Dr. Pending",
    email: "pending@example.com",
    passwordHash: "h5",
    role: "operator",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };
  const inactiveOpUser: SeedDocument = {
    _id: new ObjectId(),
    name: "Dr. Inactive",
    email: "inactive@example.com",
    passwordHash: "h6",
    role: "operator",
    status: "suspended",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };
  const adminUser: SeedDocument = {
    _id: new ObjectId(),
    name: "Admin",
    email: "admin@example.com",
    passwordHash: "h7",
    role: "admin",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };

  const activeClinicId = new ObjectId();
  const doc1Id = new ObjectId();
  const doc2Id = new ObjectId();
  const pendingDocId = new ObjectId();
  const inactiveDocId = new ObjectId();

  const doctorProfiles: SeedDocument[] = [
    {
      _id: doc1Id,
      userId: op1User._id,
      clinicIds: [activeClinicId],
      verificationStatus: "approved",
      isAvailable: true,
    },
    {
      _id: doc2Id,
      userId: op2User._id,
      clinicIds: [activeClinicId],
      verificationStatus: "approved",
      isAvailable: true,
    },
    {
      _id: pendingDocId,
      userId: pendingOpUser._id,
      clinicIds: [],
      verificationStatus: "pending",
      isAvailable: false,
    },
    {
      _id: inactiveDocId,
      userId: inactiveOpUser._id,
      clinicIds: [],
      verificationStatus: "approved",
      isAvailable: true,
    },
  ];

  const slot1Id = new ObjectId();
  const slot2Id = new ObjectId();
  const pastSlotId = new ObjectId();
  const pendingDocSlotId = new ObjectId();
  const inactiveDocSlotId = new ObjectId();

  const slots: SeedDocument[] = [
    {
      _id: slot1Id,
      doctorId: doc1Id,
      clinicId: activeClinicId,
      date: futureDate,
      startTime: "09:00",
      endTime: "09:30",
      consultationFee: 1200,
      consultationMode: "in_person",
      status: "available",
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: slot2Id,
      doctorId: doc1Id,
      clinicId: null,
      date: futureDate,
      startTime: "10:00",
      endTime: "10:30",
      consultationFee: 800,
      consultationMode: "online",
      status: "available",
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: pastSlotId,
      doctorId: doc1Id,
      clinicId: null,
      date: pastDate,
      startTime: "09:00",
      endTime: "09:30",
      consultationFee: 800,
      consultationMode: "online",
      status: "available",
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: pendingDocSlotId,
      doctorId: pendingDocId,
      clinicId: null,
      date: futureDate,
      startTime: "11:00",
      endTime: "11:30",
      consultationFee: 500,
      consultationMode: "online",
      status: "available",
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: inactiveDocSlotId,
      doctorId: inactiveDocId,
      clinicId: null,
      date: futureDate,
      startTime: "12:00",
      endTime: "12:30",
      consultationFee: 500,
      consultationMode: "online",
      status: "available",
      createdAt: now,
      updatedAt: now,
    },
  ];

  const collections = new Map<string, SeedDocument[]>([
    [
      "users",
      [patient1, patient2, op1User, op2User, pendingOpUser, inactiveOpUser, adminUser],
    ],
    ["doctorProfiles", doctorProfiles],
    ["clinics", [{ _id: activeClinicId, name: "Active Clinic", isActive: true }]],
    ["slots", slots],
    ["appointments", []],
  ]);

  const { db, client } = createFakeTransactionalClient(collections, [
    {
      collection: "appointments",
      fields: ["slotId"],
      transform: (doc) =>
        doc.status === "pending" || doc.status === "confirmed" || doc.status === "in_progress",
    },
  ]);

  const authenticate = createAuthenticate({ database: db, jwtSecret: TEST_JWT_SECRET });
  const app = express();
  app.use(express.json());
  app.use(
    "/api/v1/appointments",
    createAppointmentRouter({
      database: db,
      client,
      now: () => FIXED_NOW,
      authenticateMiddleware: authenticate,
    }),
  );
  app.use(notFoundHandler);
  app.use(errorHandler);

  return {
    app,
    collections,
    users: { patient1, patient2, op1User, op2User, adminUser },
    doctors: { doc1Id, doc2Id },
    slots: { slot1Id, slot2Id, pastSlotId, pendingDocSlotId, inactiveDocSlotId },
  };
}

async function withServer(
  app: Express,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server: Server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  try {
    const address = server.address() as AddressInfo;
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.closeIdleConnections();
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

describe("Appointment booking, validation, and transaction rollback", () => {
  it("books a slot using trusted DB fee/doctor/patient and rolls back on validation/auth failures", async () => {
    const { app, collections, users, doctors, slots } = createAppointmentFixture();
    const p1Token = tokenFor(users.patient1);
    const op1Token = tokenFor(users.op1User);

    await withServer(app, async (baseUrl) => {
      // Unauthenticated -> 401
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/appointments`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ slotId: slots.slot1Id.toHexString() }),
          })
        ).status,
        401,
      );

      // Operator cannot book -> 403
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/appointments`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${op1Token}`,
            },
            body: JSON.stringify({ slotId: slots.slot1Id.toHexString() }),
          })
        ).status,
        403,
      );

      // Invalid & nonexistent slotId -> 400 / 404
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/appointments`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${p1Token}`,
            },
            body: JSON.stringify({ slotId: "bad-id" }),
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/appointments`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${p1Token}`,
            },
            body: JSON.stringify({ slotId: new ObjectId().toHexString() }),
          })
        ).status,
        404,
      );

      // Client cannot override patientId, doctorId, consultationFee, status, or paymentStatus -> 400
      for (const extra of [
        { patientId: users.patient2._id.toHexString() },
        { doctorId: doctors.doc2Id.toHexString() },
        { consultationFee: 1 },
        { status: "confirmed" },
        { paymentStatus: "paid" },
      ]) {
        const res = await fetch(`${baseUrl}/api/v1/appointments`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${p1Token}`,
          },
          body: JSON.stringify({ slotId: slots.slot1Id.toHexString(), ...extra }),
        });
        assert.equal(res.status, 400);
      }

      // Past slot -> 400
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/appointments`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${p1Token}`,
            },
            body: JSON.stringify({ slotId: slots.pastSlotId.toHexString() }),
          })
        ).status,
        400,
      );

      // Unapproved or inactive doctor -> 403, and transaction aborts so slot remains "available"
      for (const badSlotId of [slots.pendingDocSlotId, slots.inactiveDocSlotId]) {
        const res = await fetch(`${baseUrl}/api/v1/appointments`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${p1Token}`,
          },
          body: JSON.stringify({ slotId: badSlotId.toHexString() }),
        });
        assert.equal(res.status, 403);
        const slotDoc = getCollectionDocs(collections, "slots").find((s) =>
          s._id.equals(badSlotId),
        );
        assert.equal(slotDoc?.status, "available");
      }

      // Mismatched consultationMode rolls back slot reservation -> 400
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/appointments`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${p1Token}`,
            },
            body: JSON.stringify({
              slotId: slots.slot1Id.toHexString(),
              consultationMode: "online",
            }),
          })
        ).status,
        400,
      );
      assert.equal(
        getCollectionDocs(collections, "slots").find((s) => s._id.equals(slots.slot1Id))?.status,
        "available",
      );

      // Valid booking -> 201
      const okRes = await fetch(`${baseUrl}/api/v1/appointments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${p1Token}`,
        },
        body: JSON.stringify({
          slotId: slots.slot1Id.toHexString(),
          reasonForVisit: "Chest discomfort",
        }),
      });
      assert.equal(okRes.status, 201);
      const okBody = (await okRes.json()) as {
        data: { appointment: Record<string, unknown> };
      };
      assert.equal(okBody.data.appointment.patientId, users.patient1._id.toHexString());
      assert.equal(okBody.data.appointment.doctorId, doctors.doc1Id.toHexString());
      assert.equal(okBody.data.appointment.consultationFee, 1200);
      assert.equal(okBody.data.appointment.status, "pending");
      assert.equal(okBody.data.appointment.paymentStatus, "unpaid");
      assert.equal(
        getCollectionDocs(collections, "slots").find((s) => s._id.equals(slots.slot1Id))?.status,
        "booked",
      );
    });
  });
});

describe("Double-booking prevention & concurrent requests", () => {
  it("allows only one winner when two patients book the same slot concurrently", async () => {
    const { app, collections, users, slots } = createAppointmentFixture();
    const p1Token = tokenFor(users.patient1);
    const p2Token = tokenFor(users.patient2);

    await withServer(app, async (baseUrl) => {
      const [r1, r2] = await Promise.all([
        fetch(`${baseUrl}/api/v1/appointments`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${p1Token}`,
          },
          body: JSON.stringify({ slotId: slots.slot1Id.toHexString() }),
        }),
        fetch(`${baseUrl}/api/v1/appointments`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${p2Token}`,
          },
          body: JSON.stringify({ slotId: slots.slot1Id.toHexString() }),
        }),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [201, 409]);
      assert.equal(getCollectionDocs(collections, "appointments").length, 1);

      // Subsequent booking attempt also receives 409
      const r3 = await fetch(`${baseUrl}/api/v1/appointments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${p2Token}`,
        },
        body: JSON.stringify({ slotId: slots.slot1Id.toHexString() }),
      });
      assert.equal(r3.status, 409);
    });
  });
});

describe("Appointment access control, cancellation, slot release & status transitions", () => {
  it("enforces patient/doctor/admin access, atomic cancel + slot release, and status lifecycle", async () => {
    const { app, collections, users, slots } = createAppointmentFixture();
    const p1Token = tokenFor(users.patient1);
    const p2Token = tokenFor(users.patient2);
    const op1Token = tokenFor(users.op1User);
    const op2Token = tokenFor(users.op2User);
    const adminToken = tokenFor(users.adminUser);

    await withServer(app, async (baseUrl) => {
      // Patient 1 books slot1
      const bookRes = await fetch(`${baseUrl}/api/v1/appointments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${p1Token}`,
        },
        body: JSON.stringify({ slotId: slots.slot1Id.toHexString() }),
      });
      const apptId = ((await bookRes.json()) as { data: { appointment: { id: string } } })
        .data.appointment.id;

      // Patient 1 sees own appointment; Patient 2 sees 0 and cannot view or cancel -> 403
      const p1List = await fetch(`${baseUrl}/api/v1/appointments/me`, {
        headers: { Authorization: `Bearer ${p1Token}` },
      });
      assert.equal(((await p1List.json()) as { data: { appointments: unknown[] } }).data.appointments.length, 1);

      const p2List = await fetch(`${baseUrl}/api/v1/appointments/me`, {
        headers: { Authorization: `Bearer ${p2Token}` },
      });
      assert.equal(((await p2List.json()) as { data: { appointments: unknown[] } }).data.appointments.length, 0);

      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/appointments/${apptId}`, {
            headers: { Authorization: `Bearer ${p2Token}` },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/appointments/${apptId}/cancel`, {
            method: "PATCH",
            headers: { Authorization: `Bearer ${p2Token}` },
          })
        ).status,
        403,
      );

      // Operator 1 sees own doctor appointments; Operator 2 sees 0 and cannot manage -> 403
      const op1List = await fetch(`${baseUrl}/api/v1/appointments/doctor/me`, {
        headers: { Authorization: `Bearer ${op1Token}` },
      });
      assert.equal(op1List.status, 200);
      assert.equal(
        ((await op1List.json()) as { data: { appointments: unknown[] } }).data.appointments.length,
        1,
      );

      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/appointments/${apptId}/status`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${op2Token}`,
            },
            body: JSON.stringify({ status: "confirmed" }),
          })
        ).status,
        403,
      );

      // Admin can view appointment
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/appointments/${apptId}`, {
            headers: { Authorization: `Bearer ${adminToken}` },
          })
        ).status,
        200,
      );

      // Patient 1 cancels appointment -> status becomes cancelled, slot released to available, history preserved
      const cancelRes = await fetch(`${baseUrl}/api/v1/appointments/${apptId}/cancel`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${p1Token}`,
        },
        body: JSON.stringify({ cancellationReason: "Schedule conflict" }),
      });
      assert.equal(cancelRes.status, 200);
      assert.equal(
        getCollectionDocs(collections, "slots").find((s) => s._id.equals(slots.slot1Id))?.status,
        "available",
      );
      assert.equal(getCollectionDocs(collections, "appointments").length, 1);

      // Cancelled appointment cannot be cancelled again -> 409
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/appointments/${apptId}/cancel`, {
            method: "PATCH",
            headers: { Authorization: `Bearer ${p1Token}` },
          })
        ).status,
        409,
      );

      // Patient 2 can now rebook the released slot1 -> 201
      const rebookRes = await fetch(`${baseUrl}/api/v1/appointments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${p2Token}`,
        },
        body: JSON.stringify({ slotId: slots.slot1Id.toHexString() }),
      });
      assert.equal(rebookRes.status, 201);
      const appt2Id = ((await rebookRes.json()) as { data: { appointment: { id: string } } })
        .data.appointment.id;

      // Invalid transition pending -> completed rejected -> 409
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/appointments/${appt2Id}/status`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${op1Token}`,
            },
            body: JSON.stringify({ status: "completed" }),
          })
        ).status,
        409,
      );

      // Valid lifecycle: pending -> confirmed -> in_progress -> completed
      for (const nextStatus of ["confirmed", "in_progress", "completed"]) {
        const res = await fetch(`${baseUrl}/api/v1/appointments/${appt2Id}/status`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${op1Token}`,
          },
          body: JSON.stringify({ status: nextStatus }),
        });
        assert.equal(res.status, 200);
      }

      // Completed appointment cannot be cancelled -> 409
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/appointments/${appt2Id}/cancel`, {
            method: "PATCH",
            headers: { Authorization: `Bearer ${p2Token}` },
          })
        ).status,
        409,
      );
    });
  });
});
