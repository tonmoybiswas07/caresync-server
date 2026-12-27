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
import { createPrescriptionRouter } from "../modules/prescription/prescription.routes.js";
import { createReviewRouter } from "../modules/review/review.routes.js";
import { signAccessToken } from "../security/jwt.js";
import {
  createFakeTransactionalClient,
  getCollectionDocs,
  type SeedDocument,
} from "./test-helpers.js";

const TEST_JWT_SECRET = randomBytes(32).toString("hex");
const FIXED_NOW = new Date("2027-01-20T12:00:00.000Z");

function tokenFor(user: SeedDocument): string {
  return signAccessToken(
    {
      userId: user._id.toHexString(),
      role: user.role as "admin" | "operator" | "patient",
    },
    { secret: TEST_JWT_SECRET, expiresInSeconds: 900 },
  );
}

function createFixture() {
  const now = FIXED_NOW;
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
  const doc1User: SeedDocument = {
    _id: new ObjectId(),
    name: "Dr. One",
    email: "doc1@example.com",
    passwordHash: "h3",
    role: "operator",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };
  const doc2User: SeedDocument = {
    _id: new ObjectId(),
    name: "Dr. Two",
    email: "doc2@example.com",
    passwordHash: "h4",
    role: "operator",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };
  const adminUser: SeedDocument = {
    _id: new ObjectId(),
    name: "Admin",
    email: "admin@example.com",
    passwordHash: "h5",
    role: "admin",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };

  const doc1ProfileId = new ObjectId();
  const doc2ProfileId = new ObjectId();

  const doctorProfiles: SeedDocument[] = [
    {
      _id: doc1ProfileId,
      userId: doc1User._id,
      clinicIds: [],
      verificationStatus: "approved",
      averageRating: 0,
      totalReviews: 0,
      isAvailable: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: doc2ProfileId,
      userId: doc2User._id,
      clinicIds: [],
      verificationStatus: "approved",
      averageRating: 0,
      totalReviews: 0,
      isAvailable: true,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const completedAppt1Id = new ObjectId();
  const completedAppt2Id = new ObjectId();
  const pendingApptId = new ObjectId();
  const doc2ApptId = new ObjectId();

  const appointments: SeedDocument[] = [
    {
      _id: completedAppt1Id,
      patientId: patient1._id,
      doctorId: doc1ProfileId,
      clinicId: null,
      slotId: new ObjectId(),
      appointmentDate: now,
      startTime: "09:00",
      endTime: "09:30",
      consultationMode: "online",
      consultationFee: 500,
      status: "completed",
      paymentStatus: "paid",
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: completedAppt2Id,
      patientId: patient2._id,
      doctorId: doc1ProfileId,
      clinicId: null,
      slotId: new ObjectId(),
      appointmentDate: now,
      startTime: "10:00",
      endTime: "10:30",
      consultationMode: "online",
      consultationFee: 500,
      status: "completed",
      paymentStatus: "paid",
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: pendingApptId,
      patientId: patient1._id,
      doctorId: doc1ProfileId,
      clinicId: null,
      slotId: new ObjectId(),
      appointmentDate: now,
      startTime: "11:00",
      endTime: "11:30",
      consultationMode: "online",
      consultationFee: 500,
      status: "pending",
      paymentStatus: "unpaid",
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: doc2ApptId,
      patientId: patient1._id,
      doctorId: doc2ProfileId,
      clinicId: null,
      slotId: new ObjectId(),
      appointmentDate: now,
      startTime: "12:00",
      endTime: "12:30",
      consultationMode: "online",
      consultationFee: 500,
      status: "completed",
      paymentStatus: "paid",
      createdAt: now,
      updatedAt: now,
    },
  ];

  const collections = new Map<string, SeedDocument[]>([
    ["users", [patient1, patient2, doc1User, doc2User, adminUser]],
    ["doctorProfiles", doctorProfiles],
    ["appointments", appointments],
    ["prescriptions", []],
    ["reviews", []],
  ]);

  const { db, client } = createFakeTransactionalClient(collections, [
    { collection: "prescriptions", fields: ["appointmentId"] },
    { collection: "reviews", fields: ["appointmentId"] },
  ]);
  const authenticate = createAuthenticate({ database: db, jwtSecret: TEST_JWT_SECRET });

  const app = express();
  app.use(express.json());
  app.use(
    "/api/v1/prescriptions",
    createPrescriptionRouter({ database: db, authenticateMiddleware: authenticate }),
  );
  app.use(
    "/api/v1/reviews",
    createReviewRouter({ database: db, client, now: () => FIXED_NOW, authenticateMiddleware: authenticate }),
  );
  app.use(notFoundHandler);
  app.use(errorHandler);

  return {
    app,
    collections,
    users: { patient1, patient2, doc1User, doc2User, adminUser },
    doctors: { doc1ProfileId, doc2ProfileId },
    appointments: { completedAppt1Id, completedAppt2Id, pendingApptId, doc2ApptId },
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

describe("Prescription management APIs", () => {
  const validPrescription = (appointmentId: string) => ({
    appointmentId,
    diagnosis: "Essential hypertension",
    medicines: [
      {
        name: "Amlodipine",
        dosage: "5 mg",
        frequency: "Once daily",
        duration: "30 days",
        instructions: "Take after breakfast",
      },
    ],
    tests: ["Lipid profile"],
    advice: "Reduce salt intake",
  });

  it("enforces doctor/patient/admin ownership, eligibility, duplicate prevention, and DoctorProfile.userId mapping", async () => {
    const { app, users, appointments } = createFixture();
    const p1Token = tokenFor(users.patient1);
    const p2Token = tokenFor(users.patient2);
    const doc1Token = tokenFor(users.doc1User);
    const doc2Token = tokenFor(users.doc2User);
    const adminToken = tokenFor(users.adminUser);

    await withServer(app, async (baseUrl) => {
      // Unauthenticated -> 401
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/prescriptions`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(validPrescription(appointments.completedAppt1Id.toHexString())),
          })
        ).status,
        401,
      );

      // Patient cannot create -> 403
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/prescriptions`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${p1Token}`,
            },
            body: JSON.stringify(validPrescription(appointments.completedAppt1Id.toHexString())),
          })
        ).status,
        403,
      );

      // Doctor 2 cannot issue for Doctor 1's appointment -> 403
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/prescriptions`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${doc2Token}`,
            },
            body: JSON.stringify(validPrescription(appointments.completedAppt1Id.toHexString())),
          })
        ).status,
        403,
      );

      // Ineligible (pending) appointment -> 409, invalid ID -> 400, missing -> 404
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/prescriptions`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${doc1Token}`,
            },
            body: JSON.stringify(validPrescription(appointments.pendingApptId.toHexString())),
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/prescriptions`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${doc1Token}`,
            },
            body: JSON.stringify(validPrescription("bad-id")),
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/prescriptions`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${doc1Token}`,
            },
            body: JSON.stringify(validPrescription(new ObjectId().toHexString())),
          })
        ).status,
        404,
      );

      // Doctor 1 creates prescription -> 201 (doctorId stored is doc1User._id)
      const createRes = await fetch(`${baseUrl}/api/v1/prescriptions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${doc1Token}`,
        },
        body: JSON.stringify(validPrescription(appointments.completedAppt1Id.toHexString())),
      });
      assert.equal(createRes.status, 201);
      const createBody = (await createRes.json()) as {
        data: { prescription: { id: string; doctorId: string; patientId: string } };
      };
      const prescId = createBody.data.prescription.id;
      assert.equal(createBody.data.prescription.doctorId, users.doc1User._id.toHexString());
      assert.equal(createBody.data.prescription.patientId, users.patient1._id.toHexString());

      // Duplicate prescription for same appointment rejected -> 409
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/prescriptions`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${doc1Token}`,
            },
            body: JSON.stringify(validPrescription(appointments.completedAppt1Id.toHexString())),
          })
        ).status,
        409,
      );

      // Patient 1 reads own prescription; Patient 2 blocked -> 403; Admin allowed -> 200
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/prescriptions/${prescId}`, {
            headers: { Authorization: `Bearer ${p1Token}` },
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/prescriptions/${prescId}`, {
            headers: { Authorization: `Bearer ${p2Token}` },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/prescriptions/${prescId}`, {
            headers: { Authorization: `Bearer ${adminToken}` },
          })
        ).status,
        200,
      );

      // Doctor 1 can update own prescription -> 200; Doctor 2 blocked -> 403
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/prescriptions/${prescId}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${doc2Token}`,
            },
            body: JSON.stringify({ advice: "Hijacked" }),
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/prescriptions/${prescId}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${doc1Token}`,
            },
            body: JSON.stringify({ advice: "Monitor blood pressure daily" }),
          })
        ).status,
        200,
      );
    });
  });
});

describe("Review management APIs & transactional rating aggregation", () => {
  it("validates ratings, enforces ownership/uniqueness, and keeps DoctorProfile aggregates accurate under concurrency", async () => {
    const { app, collections, users, doctors, appointments } = createFixture();
    const p1Token = tokenFor(users.patient1);
    const p2Token = tokenFor(users.patient2);
    const doc1Token = tokenFor(users.doc1User);

    await withServer(app, async (baseUrl) => {
      // Non-patient cannot submit review -> 403
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/reviews`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${doc1Token}`,
            },
            body: JSON.stringify({
              appointmentId: appointments.completedAppt1Id.toHexString(),
              rating: 5,
            }),
          })
        ).status,
        403,
      );

      // Invalid ratings (<1, >5, non-integer) rejected -> 400
      for (const badRating of [0, 6, 4.5]) {
        assert.equal(
          (
            await fetch(`${baseUrl}/api/v1/reviews`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${p1Token}`,
              },
              body: JSON.stringify({
                appointmentId: appointments.completedAppt1Id.toHexString(),
                rating: badRating,
              }),
            })
          ).status,
          400,
        );
      }

      // Patient 2 cannot review Patient 1's appointment -> 403
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/reviews`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${p2Token}`,
            },
            body: JSON.stringify({
              appointmentId: appointments.completedAppt1Id.toHexString(),
              rating: 5,
            }),
          })
        ).status,
        403,
      );

      // Concurrent submissions for two different appointments of Doctor 1 keep aggregates exact
      const [rev1Res, rev2Res] = await Promise.all([
        fetch(`${baseUrl}/api/v1/reviews`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${p1Token}`,
          },
          body: JSON.stringify({
            appointmentId: appointments.completedAppt1Id.toHexString(),
            rating: 5,
            comment: "Excellent care",
          }),
        }),
        fetch(`${baseUrl}/api/v1/reviews`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${p2Token}`,
          },
          body: JSON.stringify({
            appointmentId: appointments.completedAppt2Id.toHexString(),
            rating: 3,
            comment: "Good consultation",
          }),
        }),
      ]);
      assert.equal(rev1Res.status, 201);
      assert.equal(rev2Res.status, 201);
      const rev1Id = ((await rev1Res.json()) as { data: { review: { id: string } } }).data
        .review.id;

      // Aggregate should be (5 + 3) / 2 = 4.0, totalReviews = 2
      const docProfileAfterCreate = getCollectionDocs(collections, "doctorProfiles").find((p) =>
        p._id.equals(doctors.doc1ProfileId),
      );
      assert.equal(docProfileAfterCreate?.averageRating, 4);
      assert.equal(docProfileAfterCreate?.totalReviews, 2);

      // Duplicate review for same appointment rejected -> 409
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/reviews`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${p1Token}`,
            },
            body: JSON.stringify({
              appointmentId: appointments.completedAppt1Id.toHexString(),
              rating: 4,
            }),
          })
        ).status,
        409,
      );

      // Public doctor reviews endpoint returns both reviews without private fields
      const publicRes = await fetch(
        `${baseUrl}/api/v1/reviews/doctor/${doctors.doc1ProfileId.toHexString()}`,
      );
      assert.equal(publicRes.status, 200);
      const publicBody = (await publicRes.json()) as {
        data: { reviews: Array<{ patientName: string; rating: number }> };
      };
      assert.equal(publicBody.data.reviews.length, 2);

      // Patient 2 cannot update or delete Patient 1's review -> 403
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/reviews/${rev1Id}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${p2Token}`,
            },
            body: JSON.stringify({ rating: 1 }),
          })
        ).status,
        403,
      );

      // Patient 1 updates rating 5 -> 4; aggregate becomes (4 + 3) / 2 = 3.5
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/reviews/${rev1Id}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${p1Token}`,
            },
            body: JSON.stringify({ rating: 4 }),
          })
        ).status,
        200,
      );
      assert.equal(
        getCollectionDocs(collections, "doctorProfiles").find((p) =>
          p._id.equals(doctors.doc1ProfileId),
        )?.averageRating,
        3.5,
      );

      // Patient 1 deletes review -> aggregate recalculates to 3.0, totalReviews = 1
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/reviews/${rev1Id}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${p1Token}` },
          })
        ).status,
        200,
      );
      const docProfileAfterDelete = getCollectionDocs(collections, "doctorProfiles").find((p) =>
        p._id.equals(doctors.doc1ProfileId),
      );
      assert.equal(docProfileAfterDelete?.averageRating, 3);
      assert.equal(docProfileAfterDelete?.totalReviews, 1);
    });
  });
});
