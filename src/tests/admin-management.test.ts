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
import { createAdminRouter } from "../modules/admin/admin.routes.js";
import { createDoctorProfileRouter } from "../modules/doctor-profile/doctor-profile.routes.js";
import { createUserRouter } from "../modules/user/user.routes.js";
import { signAccessToken } from "../security/jwt.js";
import { createFakeDatabase, type SeedDocument } from "./test-helpers.js";

const TEST_JWT_SECRET = randomBytes(32).toString("hex");
const FIXED_NOW = new Date("2027-02-20T12:00:00.000Z");

function tokenFor(user: SeedDocument): string {
  return signAccessToken(
    {
      userId: user._id.toHexString(),
      role: user.role as "admin" | "operator" | "patient",
    },
    { secret: TEST_JWT_SECRET, expiresInSeconds: 900 },
  );
}

function createFixture(empty = false) {
  const now = FIXED_NOW;
  const adminUser: SeedDocument = {
    _id: new ObjectId(),
    name: "Admin Chief",
    email: "admin@example.com",
    passwordHash: "secret-admin-hash",
    role: "admin",
    status: "active",
    profileImage: null,
    createdAt: new Date("2027-02-01T10:00:00.000Z"),
    updatedAt: now,
  };
  const patientUser: SeedDocument = {
    _id: new ObjectId(),
    name: "Alice Patient",
    email: "alice@example.com",
    passwordHash: "secret-patient-hash",
    role: "patient",
    status: "active",
    profileImage: null,
    createdAt: new Date("2027-02-02T10:00:00.000Z"),
    updatedAt: now,
  };
  const operatorApproved: SeedDocument = {
    _id: new ObjectId(),
    name: "Dr. Carol Approved",
    email: "carol@example.com",
    passwordHash: "secret-op1-hash",
    role: "operator",
    status: "active",
    profileImage: null,
    createdAt: new Date("2027-02-03T10:00:00.000Z"),
    updatedAt: now,
  };
  const operatorPending: SeedDocument = {
    _id: new ObjectId(),
    name: "Dr. Dan Pending",
    email: "dan@example.com",
    passwordHash: "secret-op2-hash",
    role: "operator",
    status: "active",
    profileImage: null,
    createdAt: new Date("2027-02-04T10:00:00.000Z"),
    updatedAt: now,
  };

  const approvedProfile: SeedDocument = {
    _id: new ObjectId(),
    userId: operatorApproved._id,
    professionalTitle: "Senior Cardiologist",
    specialization: "Cardiology",
    qualifications: ["MBBS", "MD"],
    experienceYears: 10,
    consultationFee: 1500,
    bio: "Heart specialist",
    languages: ["English", "Bengali"],
    clinicIds: [],
    licenseNumber: "BMDC-1001",
    licenseDocuments: ["https://docs.example.com/1001.pdf"],
    verificationStatus: "approved",
    averageRating: 4.8,
    totalReviews: 12,
    isAvailable: true,
    createdAt: now,
    updatedAt: now,
  };
  const pendingProfile: SeedDocument = {
    _id: new ObjectId(),
    userId: operatorPending._id,
    professionalTitle: "Dermatologist",
    specialization: "Dermatology",
    qualifications: ["MBBS"],
    experienceYears: 4,
    consultationFee: 900,
    bio: "Skin care",
    languages: ["English"],
    clinicIds: [],
    licenseNumber: "BMDC-2002",
    licenseDocuments: ["https://docs.example.com/2002.pdf"],
    verificationStatus: "pending",
    averageRating: 0,
    totalReviews: 0,
    isAvailable: false,
    createdAt: now,
    updatedAt: now,
  };

  const collections = new Map<string, SeedDocument[]>([
    ["users", empty ? [adminUser] : [adminUser, patientUser, operatorApproved, operatorPending]],
    ["doctorProfiles", empty ? [] : [approvedProfile, pendingProfile]],
    [
      "appointments",
      empty
        ? []
        : [
            {
              _id: new ObjectId(),
              patientId: patientUser._id,
              doctorId: approvedProfile._id,
              clinicId: null,
              slotId: new ObjectId(),
              appointmentDate: new Date("2027-02-22T00:00:00.000Z"),
              startTime: "10:00",
              endTime: "10:30",
              consultationMode: "online",
              consultationFee: 1500,
              reasonForVisit: "Routine checkup",
              symptoms: "PRIVATE_SYMPTOM_SHOULD_NOT_LEAK",
              status: "completed",
              paymentStatus: "paid",
              createdAt: now,
              updatedAt: now,
            },
            {
              _id: new ObjectId(),
              patientId: patientUser._id,
              doctorId: approvedProfile._id,
              clinicId: null,
              slotId: new ObjectId(),
              appointmentDate: new Date("2027-02-23T00:00:00.000Z"),
              startTime: "11:00",
              endTime: "11:30",
              consultationMode: "online",
              consultationFee: 1500,
              reasonForVisit: "Follow up",
              symptoms: null,
              status: "pending",
              paymentStatus: "unpaid",
              createdAt: now,
              updatedAt: now,
            },
            {
              _id: new ObjectId(),
              patientId: patientUser._id,
              doctorId: approvedProfile._id,
              clinicId: null,
              slotId: new ObjectId(),
              appointmentDate: new Date("2027-02-24T00:00:00.000Z"),
              startTime: "12:00",
              endTime: "12:30",
              consultationMode: "online",
              consultationFee: 1500,
              reasonForVisit: "Cancel test",
              symptoms: null,
              status: "cancelled",
              paymentStatus: "unpaid",
              createdAt: now,
              updatedAt: now,
            },
          ],
    ],
    [
      "payments",
      empty
        ? []
        : [
            {
              _id: new ObjectId(),
              appointmentId: new ObjectId(),
              patientId: patientUser._id,
              gateway: "sslcommerz",
              transactionId: "TXN-1",
              amount: 1500,
              currency: "BDT",
              status: "paid",
              createdAt: now,
              updatedAt: now,
            },
            {
              _id: new ObjectId(),
              appointmentId: new ObjectId(),
              patientId: patientUser._id,
              gateway: "sslcommerz",
              transactionId: "TXN-2",
              amount: 900,
              currency: "BDT",
              status: "failed",
              createdAt: now,
              updatedAt: now,
            },
          ],
    ],
  ]);

  const db = createFakeDatabase(collections);
  const authenticateMiddleware = createAuthenticate({
    database: db,
    jwtSecret: TEST_JWT_SECRET,
  });

  const app: Express = express();
  app.use(express.json());
  app.use("/api/v1/admin", createAdminRouter({ database: db, authenticateMiddleware }));
  app.use("/api/v1/users", createUserRouter({ database: db, authenticateMiddleware }));
  app.use(
    "/api/v1/doctor-profiles",
    createDoctorProfileRouter({ database: db, authenticateMiddleware }),
  );
  app.use(notFoundHandler);
  app.use(errorHandler);

  return {
    app,
    users: { adminUser, patientUser, operatorApproved, operatorPending },
    profiles: { approvedProfile, pendingProfile },
  };
}

async function withServer(
  app: Express,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  try {
    const address = server.address() as AddressInfo;
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

describe("Admin Dashboard API", () => {
  it("enforces admin-only access and returns aggregated dashboard summaries", async () => {
    const { app, users } = createFixture();
    await withServer(app, async (baseUrl) => {
      assert.equal((await fetch(`${baseUrl}/api/v1/admin/dashboard`)).status, 401);
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/admin/dashboard`, {
            headers: { Authorization: `Bearer ${tokenFor(users.patientUser)}` },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/admin/dashboard`, {
            headers: { Authorization: `Bearer ${tokenFor(users.operatorApproved)}` },
          })
        ).status,
        403,
      );

      const res = await fetch(`${baseUrl}/api/v1/admin/dashboard`, {
        headers: { Authorization: `Bearer ${tokenFor(users.adminUser)}` },
      });
      assert.equal(res.status, 200);
      const raw = await res.text();
      assert.ok(!raw.includes("passwordHash"));
      assert.ok(!raw.includes("secret-"));
      assert.ok(!raw.includes("PRIVATE_SYMPTOM_SHOULD_NOT_LEAK"));

      const body = JSON.parse(raw) as {
        success: boolean;
        data: {
          users: { total: number; patients: number; operators: number; admins: number };
          doctors: { approved: number; pendingVerification: number; rejected: number };
          appointments: {
            total: number;
            pending: number;
            completed: number;
            cancelled: number;
          };
          payments: { successfulCount: number; successfulAmount: number };
          recentUsers: unknown[];
          recentAppointments: unknown[];
        };
      };
      assert.equal(body.success, true);
      assert.deepEqual(body.data.users, {
        total: 4,
        patients: 1,
        operators: 2,
        admins: 1,
      });
      assert.deepEqual(body.data.doctors, {
        approved: 1,
        pendingVerification: 1,
        rejected: 0,
      });
      assert.equal(body.data.appointments.total, 3);
      assert.equal(body.data.appointments.pending, 1);
      assert.equal(body.data.appointments.completed, 1);
      assert.equal(body.data.appointments.cancelled, 1);
      assert.deepEqual(body.data.payments, {
        successfulCount: 1,
        successfulAmount: 1500,
      });
      assert.equal(body.data.recentUsers.length, 4);
      assert.equal(body.data.recentAppointments.length, 3);
    });
  });

  it("returns zero summaries safely when collections are empty", async () => {
    const { app, users } = createFixture(true);
    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/v1/admin/dashboard`, {
        headers: { Authorization: `Bearer ${tokenFor(users.adminUser)}` },
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        data: {
          users: { total: number };
          doctors: { approved: number; pendingVerification: number };
          appointments: { total: number };
          payments: { successfulCount: number; successfulAmount: number };
        };
      };
      assert.equal(body.data.users.total, 1);
      assert.equal(body.data.doctors.approved, 0);
      assert.equal(body.data.doctors.pendingVerification, 0);
      assert.equal(body.data.appointments.total, 0);
      assert.equal(body.data.payments.successfulCount, 0);
      assert.equal(body.data.payments.successfulAmount, 0);
    });
  });
});

describe("Operator & Doctor Verification Management APIs", () => {
  it("lists operators with doctorProfile summaries, supports filtering, and enforces admin access", async () => {
    const { app, users, profiles } = createFixture();
    const adminToken = tokenFor(users.adminUser);

    await withServer(app, async (baseUrl) => {
      const patientDenied = await fetch(`${baseUrl}/api/v1/admin/operators`, {
        headers: { Authorization: `Bearer ${tokenFor(users.patientUser)}` },
      });
      assert.equal(patientDenied.status, 403);

      const listRes = await fetch(
        `${baseUrl}/api/v1/admin/operators?page=1&limit=10&status=active`,
        { headers: { Authorization: `Bearer ${adminToken}` } },
      );
      assert.equal(listRes.status, 200);
      const raw = await listRes.text();
      assert.ok(!raw.includes("passwordHash"));
      const body = JSON.parse(raw) as {
        data: {
          operators: Array<{
            user: { id: string; role: string };
            doctorProfile: { verificationStatus: string } | null;
          }>;
        };
        meta: { total: number };
      };
      assert.equal(body.meta.total, 2);
      assert.ok(body.data.operators.every((o) => o.user.role === "operator"));
      assert.ok(body.data.operators.every((o) => o.doctorProfile !== null));

      // Pending verifications queue
      const pendingRes = await fetch(`${baseUrl}/api/v1/admin/doctor-verifications`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(pendingRes.status, 200);
      const pendingBody = (await pendingRes.json()) as {
        data: { doctorProfiles: Array<{ id: string; verificationStatus: string }> };
      };
      assert.equal(pendingBody.data.doctorProfiles.length, 1);
      assert.equal(
        pendingBody.data.doctorProfiles[0]?.id,
        profiles.pendingProfile._id.toHexString(),
      );

      // Operator cannot approve own profile
      const selfApprove = await fetch(
        `${baseUrl}/api/v1/doctor-profiles/${profiles.pendingProfile._id.toHexString()}/verification`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${tokenFor(users.operatorPending)}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ verificationStatus: "approved" }),
        },
      );
      assert.equal(selfApprove.status, 403);

      // Admin can approve pending profile
      const approveRes = await fetch(
        `${baseUrl}/api/v1/doctor-profiles/${profiles.pendingProfile._id.toHexString()}/verification`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${adminToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ verificationStatus: "approved" }),
        },
      );
      assert.equal(approveRes.status, 200);

      // Suspend operator account via admin endpoint
      const suspendRes = await fetch(
        `${baseUrl}/api/v1/admin/operators/${users.operatorPending._id.toHexString()}/status`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${adminToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ status: "suspended" }),
        },
      );
      assert.equal(suspendRes.status, 200);
      const suspendedBody = (await suspendRes.json()) as {
        data: { user: { status: string } };
      };
      assert.equal(suspendedBody.data.user.status, "suspended");

      // Last active admin cannot be deactivated
      const deactivateLastAdmin = await fetch(
        `${baseUrl}/api/v1/users/${users.adminUser._id.toHexString()}/deactivate`,
        {
          method: "PATCH",
          headers: { Authorization: `Bearer ${adminToken}` },
        },
      );
      assert.equal(deactivateLastAdmin.status, 409);

      // Patient cannot change own role
      const roleEsc = await fetch(`${baseUrl}/api/v1/users/me`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${tokenFor(users.patientUser)}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ role: "admin" }),
      });
      assert.equal(roleEsc.status, 400);
    });
  });
});
