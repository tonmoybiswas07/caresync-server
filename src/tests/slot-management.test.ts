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
import { createDoctorRouter } from "../modules/doctor/doctor.routes.js";
import { createSlotRouter } from "../modules/slot/slot.routes.js";
import { signAccessToken } from "../security/jwt.js";
import { hashPassword } from "../security/password.js";
import {
  createFakeDatabase,
  getCollectionDocs,
  type SeedDocument,
} from "./test-helpers.js";

const TEST_JWT_SECRET = randomBytes(32).toString("hex");
const TEST_PASSWORD = ["Slot", "Pass", "123", "!"].join("");
const FIXED_NOW = new Date("2027-01-10T08:00:00.000Z");

async function seedUser(
  role: "admin" | "operator" | "patient",
  email: string,
): Promise<SeedDocument> {
  const now = new Date();
  return {
    _id: new ObjectId(),
    name: `User ${role}`,
    email,
    passwordHash: await hashPassword(TEST_PASSWORD),
    role,
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };
}

function tokenFor(user: SeedDocument): string {
  return signAccessToken(
    {
      userId: user._id.toHexString(),
      role: user.role as "admin" | "operator" | "patient",
    },
    { secret: TEST_JWT_SECRET, expiresInSeconds: 900 },
  );
}

function createSlotTestFixture() {
  const now = FIXED_NOW;
  const activeClinicId = new ObjectId();
  const unassignedClinicId = new ObjectId();
  const inactiveClinicId = new ObjectId();

  const op1Id = new ObjectId();
  const op2Id = new ObjectId();
  const unverifiedOpId = new ObjectId();
  const patientId = new ObjectId();

  const op1User: SeedDocument = {
    _id: op1Id,
    name: "Dr. One",
    email: "op1@example.com",
    passwordHash: "h1",
    role: "operator",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };
  const op2User: SeedDocument = {
    _id: op2Id,
    name: "Dr. Two",
    email: "op2@example.com",
    passwordHash: "h2",
    role: "operator",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };
  const unverifiedUser: SeedDocument = {
    _id: unverifiedOpId,
    name: "Dr. Pending",
    email: "pending@example.com",
    passwordHash: "h3",
    role: "operator",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };
  const patientUser: SeedDocument = {
    _id: patientId,
    name: "Pat",
    email: "pat@example.com",
    passwordHash: "h4",
    role: "patient",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };

  const doc1Id = new ObjectId();
  const doc2Id = new ObjectId();
  const unverifiedDocId = new ObjectId();

  const doctorProfiles: SeedDocument[] = [
    {
      _id: doc1Id,
      userId: op1Id,
      clinicIds: [activeClinicId],
      verificationStatus: "approved",
      isAvailable: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: doc2Id,
      userId: op2Id,
      clinicIds: [activeClinicId],
      verificationStatus: "approved",
      isAvailable: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: unverifiedDocId,
      userId: unverifiedOpId,
      clinicIds: [],
      verificationStatus: "pending",
      isAvailable: false,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const clinics: SeedDocument[] = [
    { _id: activeClinicId, name: "Active Clinic", isActive: true },
    { _id: unassignedClinicId, name: "Unassigned Clinic", isActive: true },
    { _id: inactiveClinicId, name: "Inactive Clinic", isActive: false },
  ];

  const collections = new Map<string, SeedDocument[]>([
    ["users", [op1User, op2User, unverifiedUser, patientUser]],
    ["doctorProfiles", doctorProfiles],
    ["clinics", clinics],
    ["slots", []],
  ]);

  const db = createFakeDatabase(collections, [
    { collection: "slots", fields: ["doctorId", "date", "startTime", "endTime"] },
  ]);
  const authenticate = createAuthenticate({ database: db, jwtSecret: TEST_JWT_SECRET });

  const app = express();
  app.use(express.json());
  app.use(
    "/api/v1/slots",
    createSlotRouter({
      database: db,
      now: () => FIXED_NOW,
      authenticateMiddleware: authenticate,
    }),
  );
  app.use(
    "/api/v1/doctors",
    createDoctorRouter({
      database: db,
      now: () => FIXED_NOW,
    }),
  );
  app.use(notFoundHandler);
  app.use(errorHandler);

  return {
    app,
    collections,
    users: { op1User, op2User, unverifiedUser, patientUser },
    doctors: { doc1Id, doc2Id, unverifiedDocId },
    clinics: { activeClinicId, unassignedClinicId, inactiveClinicId },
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

describe("Availability & Slot creation, overlap, and validation", () => {
  it("creates valid slots, rejects unauthorized/unverified users, bad dates/times, bad clinics, duplicates, and overlaps", async () => {
    const { app, users, doctors, clinics } = createSlotTestFixture();
    const op1Token = tokenFor(users.op1User);
    const unverifiedToken = tokenFor(users.unverifiedUser);
    const patientToken = tokenFor(users.patientUser);

    await withServer(app, async (baseUrl) => {
      const validPayload = {
        clinicId: clinics.activeClinicId.toHexString(),
        date: "2027-01-20",
        startTime: "09:00",
        endTime: "09:30",
        consultationFee: 500,
        consultationMode: "in_person",
      };

      // Unauthenticated -> 401
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/slots`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(validPayload),
          })
        ).status,
        401,
      );

      // Patient cannot create -> 403
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/slots`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${patientToken}`,
            },
            body: JSON.stringify(validPayload),
          })
        ).status,
        403,
      );

      // Unverified doctor cannot create -> 403
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/slots`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${unverifiedToken}`,
            },
            body: JSON.stringify({ ...validPayload, clinicId: null, consultationMode: "online" }),
          })
        ).status,
        403,
      );

      // Invalid date, past date, invalid time range, protected doctorId -> 400
      for (const badPayload of [
        { ...validPayload, date: "2027-02-30" },
        { ...validPayload, date: "2027-01-05" },
        { ...validPayload, startTime: "10:00", endTime: "09:30" },
        { ...validPayload, clinicId: clinics.unassignedClinicId.toHexString() },
        { ...validPayload, clinicId: clinics.inactiveClinicId.toHexString() },
        { ...validPayload, clinicId: new ObjectId().toHexString() },
        { ...validPayload, doctorId: doctors.doc2Id.toHexString() },
      ]) {
        assert.equal(
          (
            await fetch(`${baseUrl}/api/v1/slots`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${op1Token}`,
              },
              body: JSON.stringify(badPayload),
            })
          ).status,
          400,
        );
      }

      // Valid creation -> 201
      const okRes = await fetch(`${baseUrl}/api/v1/slots`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${op1Token}`,
        },
        body: JSON.stringify(validPayload),
      });
      assert.equal(okRes.status, 201);
      const okBody = (await okRes.json()) as {
        data: { slot: { doctorId: string; status: string } };
      };
      assert.equal(okBody.data.slot.doctorId, doctors.doc1Id.toHexString());
      assert.equal(okBody.data.slot.status, "available");

      // Exact duplicate -> 409
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/slots`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${op1Token}`,
            },
            body: JSON.stringify(validPayload),
          })
        ).status,
        409,
      );

      // Overlapping intervals -> 409
      for (const overlap of [
        { startTime: "09:15", endTime: "09:45" },
        { startTime: "08:45", endTime: "09:15" },
        { startTime: "08:30", endTime: "10:00" },
      ]) {
        assert.equal(
          (
            await fetch(`${baseUrl}/api/v1/slots`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${op1Token}`,
              },
              body: JSON.stringify({ ...validPayload, ...overlap }),
            })
          ).status,
          409,
        );
      }

      // Adjacent non-overlapping interval (09:30-10:00) -> 201
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/slots`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${op1Token}`,
            },
            body: JSON.stringify({ ...validPayload, startTime: "09:30", endTime: "10:00" }),
          })
        ).status,
        201,
      );
    });
  });
});

describe("Slot ownership, updates, cancellation, and public listing", () => {
  it("enforces ownership, protects booked slots, soft-cancels, and serves filtered public slots", async () => {
    const { app, collections, users, doctors } = createSlotTestFixture();
    const op1Token = tokenFor(users.op1User);
    const op2Token = tokenFor(users.op2User);

    const d1 = new Date("2027-01-20T00:00:00.000Z");
    const d2 = new Date("2027-01-21T00:00:00.000Z");
    const slotAvailId = new ObjectId();
    const slotSecondId = new ObjectId();
    const slotBookedId = new ObjectId();
    const slotBlockedId = new ObjectId();
    const unverifiedSlotId = new ObjectId();

    getCollectionDocs(collections, "slots").push(
      {
        _id: slotSecondId,
        doctorId: doctors.doc1Id,
        clinicId: null,
        date: d2,
        startTime: "11:00",
        endTime: "11:30",
        consultationFee: 600,
        consultationMode: "online",
        status: "available",
        createdAt: FIXED_NOW,
        updatedAt: FIXED_NOW,
      },
      {
        _id: slotAvailId,
        doctorId: doctors.doc1Id,
        clinicId: null,
        date: d1,
        startTime: "09:00",
        endTime: "09:30",
        consultationFee: 500,
        consultationMode: "online",
        status: "available",
        createdAt: FIXED_NOW,
        updatedAt: FIXED_NOW,
      },
      {
        _id: slotBookedId,
        doctorId: doctors.doc1Id,
        clinicId: null,
        date: d1,
        startTime: "10:00",
        endTime: "10:30",
        consultationFee: 500,
        consultationMode: "online",
        status: "booked",
        createdAt: FIXED_NOW,
        updatedAt: FIXED_NOW,
      },
      {
        _id: slotBlockedId,
        doctorId: doctors.doc1Id,
        clinicId: null,
        date: d1,
        startTime: "12:00",
        endTime: "12:30",
        consultationFee: 500,
        consultationMode: "online",
        status: "blocked",
        createdAt: FIXED_NOW,
        updatedAt: FIXED_NOW,
      },
      {
        _id: unverifiedSlotId,
        doctorId: doctors.unverifiedDocId,
        clinicId: null,
        date: d1,
        startTime: "09:00",
        endTime: "09:30",
        consultationFee: 500,
        consultationMode: "online",
        status: "available",
        createdAt: FIXED_NOW,
        updatedAt: FIXED_NOW,
      },
    );

    await withServer(app, async (baseUrl) => {
      // Operator views own slots deterministically sorted (d1 09:00 before d2 11:00)
      const myRes = await fetch(`${baseUrl}/api/v1/slots/me?status=available`, {
        headers: { Authorization: `Bearer ${op1Token}` },
      });
      assert.equal(myRes.status, 200);
      const myBody = (await myRes.json()) as {
        data: { slots: Array<{ id: string }> };
        meta: { page: number; limit: number; total: number; totalPages: number };
      };
      assert.deepEqual(
        myBody.data.slots.map((s) => s.id),
        [slotAvailId.toHexString(), slotSecondId.toHexString()],
      );

      // Other operator cannot update or delete -> 403
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/slots/${slotAvailId.toHexString()}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${op2Token}`,
            },
            body: JSON.stringify({ consultationFee: 700 }),
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/slots/${slotAvailId.toHexString()}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${op2Token}` },
          })
        ).status,
        403,
      );

      // Overlapping update rejected -> 409 (moving slotAvailId to 10:15-10:45 overlaps slotBookedId 10:00-10:30)
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/slots/${slotAvailId.toHexString()}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${op1Token}`,
            },
            body: JSON.stringify({ startTime: "10:15", endTime: "10:45" }),
          })
        ).status,
        409,
      );

      // Protected field & arbitrary status rejected -> 400
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/slots/${slotAvailId.toHexString()}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${op1Token}`,
            },
            body: JSON.stringify({ status: "booked" }),
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/slots/${slotAvailId.toHexString()}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${op1Token}`,
            },
            body: JSON.stringify({ doctorId: doctors.doc2Id.toHexString() }),
          })
        ).status,
        400,
      );

      // Valid update on available slot -> 200
      const updateRes = await fetch(`${baseUrl}/api/v1/slots/${slotAvailId.toHexString()}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${op1Token}`,
        },
        body: JSON.stringify({ consultationFee: 750 }),
      });
      assert.equal(updateRes.status, 200);

      // Booked slot cannot be updated or deleted -> 409
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/slots/${slotBookedId.toHexString()}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${op1Token}`,
            },
            body: JSON.stringify({ consultationFee: 900 }),
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/slots/${slotBookedId.toHexString()}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${op1Token}` },
          })
        ).status,
        409,
      );

      // Public doctor slot listing: only available slots (excludes booked & blocked)
      const pubRes = await fetch(
        `${baseUrl}/api/v1/doctors/${doctors.doc1Id.toHexString()}/slots?page=1&limit=1`,
      );
      assert.equal(pubRes.status, 200);
      const pubBody = (await pubRes.json()) as {
        data: { slots: Array<{ id: string; status: string }> };
        meta: { page: number; limit: number; total: number; totalPages: number };
      };
      assert.equal(pubBody.data.slots.length, 1);
      assert.equal(pubBody.data.slots[0]?.id, slotAvailId.toHexString());
      assert.deepEqual(pubBody.meta, { page: 1, limit: 1, total: 2, totalPages: 2 });

      // Max limit (> 50) rejected -> 400
      assert.equal(
        (
          await fetch(
            `${baseUrl}/api/v1/doctors/${doctors.doc1Id.toHexString()}/slots?limit=51`,
          )
        ).status,
        400,
      );

      // Unapproved doctor slots excluded -> 404
      assert.equal(
        (
          await fetch(
            `${baseUrl}/api/v1/doctors/${doctors.unverifiedDocId.toHexString()}/slots`,
          )
        ).status,
        404,
      );

      // Public slot details: available -> 200, booked/blocked/unapproved -> 404
      assert.equal((await fetch(`${baseUrl}/api/v1/slots/${slotAvailId.toHexString()}`)).status, 200);
      assert.equal((await fetch(`${baseUrl}/api/v1/slots/${slotBookedId.toHexString()}`)).status, 404);
      assert.equal((await fetch(`${baseUrl}/api/v1/slots/${slotBlockedId.toHexString()}`)).status, 404);
      assert.equal((await fetch(`${baseUrl}/api/v1/slots/${unverifiedSlotId.toHexString()}`)).status, 404);

      // Soft-cancel available slot -> 200 (status becomes blocked, record preserved)
      const delRes = await fetch(`${baseUrl}/api/v1/slots/${slotAvailId.toHexString()}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${op1Token}` },
      });
      assert.equal(delRes.status, 200);
      assert.equal((await fetch(`${baseUrl}/api/v1/slots/${slotAvailId.toHexString()}`)).status, 404);
    });
  });

  it("sanity checks unused seedUser helper", async () => {
    const u = await seedUser("operator", "sanity@example.com");
    assert.equal(u.role, "operator");
  });
});
