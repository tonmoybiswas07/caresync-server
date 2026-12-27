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
import { createDoctorProfileRouter } from "../modules/doctor-profile/doctor-profile.routes.js";
import { signAccessToken } from "../security/jwt.js";
import { hashPassword } from "../security/password.js";
import {
  createFakeDatabase,
  getCollectionDocs,
  type SeedDocument,
} from "./test-helpers.js";

const TEST_JWT_SECRET = randomBytes(32).toString("hex");
const TEST_PASSWORD = ["Doc", "Pass", "123", "!"].join("");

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

function createDoctorProfileTestApp(options: {
  users: SeedDocument[];
  clinics?: SeedDocument[];
  doctorProfiles?: SeedDocument[];
}) {
  const collections = new Map<string, SeedDocument[]>([
    ["users", options.users.map((u) => ({ ...u }))],
    ["clinics", (options.clinics ?? []).map((c) => ({ ...c }))],
    ["doctorProfiles", (options.doctorProfiles ?? []).map((d) => ({ ...d }))],
  ]);

  const db = createFakeDatabase(collections, [
    { collection: "doctorProfiles", fields: ["userId"] },
  ]);
  const authenticate = createAuthenticate({ database: db, jwtSecret: TEST_JWT_SECRET });

  const app = express();
  app.use(express.json());
  app.use(
    "/api/v1/doctor-profiles",
    createDoctorProfileRouter({ database: db, authenticateMiddleware: authenticate }),
  );
  app.use(notFoundHandler);
  app.use(errorHandler);

  return { app, collections };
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

function validProfilePayload(clinicIds: string[] = []) {
  return {
    professionalTitle: "Senior Consultant Cardiologist",
    specialization: "Cardiology",
    qualifications: ["MBBS", "MD (Cardiology)"],
    experienceYears: 10,
    consultationFee: 1200,
    bio: "Experienced specialist in interventional cardiology.",
    languages: ["English", "Bengali"],
    clinicIds,
    licenseNumber: "BMDC-98765",
    licenseDocuments: ["https://cdn.example.com/licenses/bmdc-98765.pdf"],
  };
}

describe("Doctor profile operator APIs", () => {
  it("allows operator to create, read, and update own profile while preventing duplicate creation and role/field abuse", async () => {
    const operator = await seedUser("operator", "doc1@example.com");
    const otherOperator = await seedUser("operator", "doc2@example.com");
    const patient = await seedUser("patient", "patient@example.com");
    const activeClinicId = new ObjectId();
    const inactiveClinicId = new ObjectId();

    const { app, collections } = createDoctorProfileTestApp({
      users: [operator, otherOperator, patient],
      clinics: [
        { _id: activeClinicId, isActive: true },
        { _id: inactiveClinicId, isActive: false },
      ],
    });

    const operatorToken = tokenFor(operator);
    const otherOperatorToken = tokenFor(otherOperator);
    const patientToken = tokenFor(patient);

    await withServer(app, async (baseUrl) => {
      // Unauthenticated -> 401
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/doctor-profiles/me`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(validProfilePayload()),
          })
        ).status,
        401,
      );

      // Patient cannot create -> 403
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/doctor-profiles/me`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${patientToken}`,
            },
            body: JSON.stringify(validProfilePayload()),
          })
        ).status,
        403,
      );

      // GET /me before creation -> 404
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/doctor-profiles/me`, {
            headers: { Authorization: `Bearer ${operatorToken}` },
          })
        ).status,
        404,
      );

      // Reject protected fields on creation (userId, verificationStatus, averageRating)
      for (const extra of [
        { userId: otherOperator._id.toHexString() },
        { verificationStatus: "approved" },
        { averageRating: 5 },
        { totalReviews: 99 },
        { isAvailable: true },
      ]) {
        const res = await fetch(`${baseUrl}/api/v1/doctor-profiles/me`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${operatorToken}`,
          },
          body: JSON.stringify({ ...validProfilePayload(), ...extra }),
        });
        assert.equal(res.status, 400);
      }

      // Reject invalid, nonexistent, and inactive clinicIds
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/doctor-profiles/me`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${operatorToken}`,
            },
            body: JSON.stringify(validProfilePayload(["not-an-object-id"])),
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/doctor-profiles/me`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${operatorToken}`,
            },
            body: JSON.stringify(validProfilePayload([new ObjectId().toHexString()])),
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/doctor-profiles/me`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${operatorToken}`,
            },
            body: JSON.stringify(validProfilePayload([inactiveClinicId.toHexString()])),
          })
        ).status,
        400,
      );

      // Valid creation -> 201
      const createRes = await fetch(`${baseUrl}/api/v1/doctor-profiles/me`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${operatorToken}`,
        },
        body: JSON.stringify(validProfilePayload([activeClinicId.toHexString()])),
      });
      assert.equal(createRes.status, 201);
      const createdBody = (await createRes.json()) as {
        data: { doctorProfile: Record<string, unknown> };
      };
      assert.equal(createdBody.data.doctorProfile.userId, operator._id.toHexString());
      assert.equal(createdBody.data.doctorProfile.verificationStatus, "pending");
      assert.equal(createdBody.data.doctorProfile.isAvailable, false);
      assert.deepEqual(createdBody.data.doctorProfile.clinicIds, [
        activeClinicId.toHexString(),
      ]);

      // Duplicate creation -> 409
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/doctor-profiles/me`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${operatorToken}`,
            },
            body: JSON.stringify(validProfilePayload()),
          })
        ).status,
        409,
      );

      // Operator can read own profile
      const getMeRes = await fetch(`${baseUrl}/api/v1/doctor-profiles/me`, {
        headers: { Authorization: `Bearer ${operatorToken}` },
      });
      assert.equal(getMeRes.status, 200);

      // Other operator without profile gets 404 (cannot read or update operator's profile)
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/doctor-profiles/me`, {
            headers: { Authorization: `Bearer ${otherOperatorToken}` },
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/doctor-profiles/me`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${otherOperatorToken}`,
            },
            body: JSON.stringify({ consultationFee: 100 }),
          })
        ).status,
        404,
      );

      // Operator cannot update protected fields
      for (const protectedPayload of [
        { verificationStatus: "approved" },
        { userId: otherOperator._id.toHexString() },
        { averageRating: 4.9 },
        { totalReviews: 50 },
        { isAvailable: true },
      ]) {
        const res = await fetch(`${baseUrl}/api/v1/doctor-profiles/me`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${operatorToken}`,
          },
          body: JSON.stringify(protectedPayload),
        });
        assert.equal(res.status, 400);
      }

      // Updating verification-sensitive field on an approved profile resets to pending & unavailable
      const stored = getCollectionDocs(collections, "doctorProfiles")[0];
      assert.ok(stored);
      stored.verificationStatus = "approved";
      stored.isAvailable = true;

      const patchRes = await fetch(`${baseUrl}/api/v1/doctor-profiles/me`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${operatorToken}`,
        },
        body: JSON.stringify({ licenseNumber: "BMDC-NEW-111" }),
      });
      assert.equal(patchRes.status, 200);
      const patchBody = (await patchRes.json()) as {
        data: { doctorProfile: { verificationStatus: string; isAvailable: boolean } };
      };
      assert.equal(patchBody.data.doctorProfile.verificationStatus, "pending");
      assert.equal(patchBody.data.doctorProfile.isAvailable, false);
    });
  });

  it("enforces availability rules and verification submission transitions", async () => {
    const operator = await seedUser("operator", "doc@example.com");
    const now = new Date();
    const profile: SeedDocument = {
      _id: new ObjectId(),
      userId: operator._id,
      ...validProfilePayload(),
      clinicIds: [],
      verificationStatus: "pending",
      averageRating: 0,
      totalReviews: 0,
      isAvailable: false,
      createdAt: now,
      updatedAt: now,
    };

    const { app, collections } = createDoctorProfileTestApp({
      users: [operator],
      doctorProfiles: [profile],
    });
    const operatorToken = tokenFor(operator);

    await withServer(app, async (baseUrl) => {
      // Non-boolean availability rejected -> 400
      for (const badVal of ["true", 1, null]) {
        const res = await fetch(`${baseUrl}/api/v1/doctor-profiles/me/availability`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${operatorToken}`,
          },
          body: JSON.stringify({ isAvailable: badVal }),
        });
        assert.equal(res.status, 400);
      }

      // Cannot enable availability while pending -> 403
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/doctor-profiles/me/availability`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${operatorToken}`,
            },
            body: JSON.stringify({ isAvailable: true }),
          })
        ).status,
        403,
      );

      // Submit verification while already pending -> 409
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/doctor-profiles/me/submit-verification`, {
            method: "POST",
            headers: { Authorization: `Bearer ${operatorToken}` },
          })
        ).status,
        409,
      );

      // Rejected profile can be re-submitted -> 200 (status becomes pending, not approved)
      const stored = getCollectionDocs(collections, "doctorProfiles")[0];
      assert.ok(stored);
      stored.verificationStatus = "rejected";

      const resubmitRes = await fetch(
        `${baseUrl}/api/v1/doctor-profiles/me/submit-verification`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${operatorToken}` },
        },
      );
      assert.equal(resubmitRes.status, 200);
      const resubmitBody = (await resubmitRes.json()) as {
        data: { doctorProfile: { verificationStatus: string } };
      };
      assert.equal(resubmitBody.data.doctorProfile.verificationStatus, "pending");

      // Approved profile can toggle availability -> 200, and cannot re-submit -> 409
      stored.verificationStatus = "approved";
      const availRes = await fetch(`${baseUrl}/api/v1/doctor-profiles/me/availability`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${operatorToken}`,
        },
        body: JSON.stringify({ isAvailable: true }),
      });
      assert.equal(availRes.status, 200);
      const availBody = (await availRes.json()) as {
        data: { doctorProfile: { isAvailable: boolean } };
      };
      assert.equal(availBody.data.doctorProfile.isAvailable, true);

      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/doctor-profiles/me/submit-verification`, {
            method: "POST",
            headers: { Authorization: `Bearer ${operatorToken}` },
          })
        ).status,
        409,
      );
    });
  });
});

describe("Doctor profile admin APIs", () => {
  it("enforces admin-only access, pagination, filtering, verification transitions, and availability", async () => {
    const admin = await seedUser("admin", "admin@example.com");
    const operator = await seedUser("operator", "doc@example.com");
    const patient = await seedUser("patient", "patient@example.com");
    const now = new Date();

    const p1: SeedDocument = {
      _id: new ObjectId(),
      userId: operator._id,
      ...validProfilePayload(),
      clinicIds: [],
      verificationStatus: "pending",
      averageRating: 0,
      totalReviews: 0,
      isAvailable: false,
      createdAt: new Date(now.getTime() - 1000),
      updatedAt: now,
    };
    const p2: SeedDocument = {
      _id: new ObjectId(),
      userId: new ObjectId(),
      ...validProfilePayload(),
      specialization: "Dermatology",
      clinicIds: [],
      verificationStatus: "approved",
      averageRating: 4.5,
      totalReviews: 12,
      isAvailable: true,
      createdAt: now,
      updatedAt: now,
    };

    const { app } = createDoctorProfileTestApp({
      users: [admin, operator, patient],
      doctorProfiles: [p1, p2],
    });
    const adminToken = tokenFor(admin);
    const operatorToken = tokenFor(operator);
    const patientToken = tokenFor(patient);

    await withServer(app, async (baseUrl) => {
      // Non-admins rejected -> 403
      for (const token of [operatorToken, patientToken]) {
        assert.equal(
          (
            await fetch(`${baseUrl}/api/v1/doctor-profiles`, {
              headers: { Authorization: `Bearer ${token}` },
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await fetch(`${baseUrl}/api/v1/doctor-profiles/${p1._id.toHexString()}`, {
              headers: { Authorization: `Bearer ${token}` },
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await fetch(
              `${baseUrl}/api/v1/doctor-profiles/${p1._id.toHexString()}/verification`,
              {
                method: "PATCH",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({ verificationStatus: "approved" }),
              },
            )
          ).status,
          403,
        );
      }

      // Admin paginated listing + filters
      const listRes = await fetch(
        `${baseUrl}/api/v1/doctor-profiles?page=1&limit=1&verificationStatus=approved&specialization=derma`,
        { headers: { Authorization: `Bearer ${adminToken}` } },
      );
      assert.equal(listRes.status, 200);
      const listBody = (await listRes.json()) as {
        data: { doctorProfiles: Array<{ id: string }> };
        meta: { page: number; limit: number; total: number; totalPages: number };
      };
      assert.equal(listBody.data.doctorProfiles.length, 1);
      assert.equal(listBody.data.doctorProfiles[0]?.id, p2._id.toHexString());
      assert.deepEqual(listBody.meta, { page: 1, limit: 1, total: 1, totalPages: 1 });

      // Invalid ID -> 400, missing ID -> 404
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/doctor-profiles/invalid-id`, {
            headers: { Authorization: `Bearer ${adminToken}` },
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/doctor-profiles/${new ObjectId().toHexString()}`, {
            headers: { Authorization: `Bearer ${adminToken}` },
          })
        ).status,
        404,
      );

      // Admin approves p1 -> 200
      const approveRes = await fetch(
        `${baseUrl}/api/v1/doctor-profiles/${p1._id.toHexString()}/verification`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ verificationStatus: "approved" }),
        },
      );
      assert.equal(approveRes.status, 200);

      // Redundant transition approved -> approved -> 409
      assert.equal(
        (
          await fetch(
            `${baseUrl}/api/v1/doctor-profiles/${p1._id.toHexString()}/verification`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${adminToken}`,
              },
              body: JSON.stringify({ verificationStatus: "approved" }),
            },
          )
        ).status,
        409,
      );

      // Invalid transition value / unsupported rejectionReason -> 400
      assert.equal(
        (
          await fetch(
            `${baseUrl}/api/v1/doctor-profiles/${p1._id.toHexString()}/verification`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${adminToken}`,
              },
              body: JSON.stringify({ verificationStatus: "pending" }),
            },
          )
        ).status,
        400,
      );

      // Admin enables availability on approved p1 -> 200
      const adminAvailRes = await fetch(
        `${baseUrl}/api/v1/doctor-profiles/${p1._id.toHexString()}/availability`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ isAvailable: true }),
        },
      );
      assert.equal(adminAvailRes.status, 200);

      // Admin rejects p1 -> resets isAvailable to false
      const rejectRes = await fetch(
        `${baseUrl}/api/v1/doctor-profiles/${p1._id.toHexString()}/verification`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ verificationStatus: "rejected" }),
        },
      );
      assert.equal(rejectRes.status, 200);
      const rejectBody = (await rejectRes.json()) as {
        data: { doctorProfile: { verificationStatus: string; isAvailable: boolean } };
      };
      assert.equal(rejectBody.data.doctorProfile.verificationStatus, "rejected");
      assert.equal(rejectBody.data.doctorProfile.isAvailable, false);

      // Admin cannot enable availability on rejected profile -> 409
      assert.equal(
        (
          await fetch(
            `${baseUrl}/api/v1/doctor-profiles/${p1._id.toHexString()}/availability`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${adminToken}`,
              },
              body: JSON.stringify({ isAvailable: true }),
            },
          )
        ).status,
        409,
      );
    });
  });
});
