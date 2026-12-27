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
import { createClinicRouter } from "../modules/clinic/clinic.routes.js";
import { createDepartmentRouter } from "../modules/department/department.routes.js";
import { createDoctorProfileRouter } from "../modules/doctor-profile/doctor-profile.routes.js";
import { signAccessToken } from "../security/jwt.js";
import { hashPassword } from "../security/password.js";
import {
  createFakeDatabase,
  getCollectionDocs,
  type SeedDocument,
} from "./test-helpers.js";

const TEST_JWT_SECRET = randomBytes(32).toString("hex");
const TEST_PASSWORD = ["Dept", "Clinic", "123", "!"].join("");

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

function createAppFixture(options: {
  users: SeedDocument[];
  departments?: SeedDocument[];
  clinics?: SeedDocument[];
  doctorProfiles?: SeedDocument[];
}) {
  const collections = new Map<string, SeedDocument[]>([
    ["users", options.users.map((u) => ({ ...u }))],
    ["departments", (options.departments ?? []).map((d) => ({ ...d }))],
    ["clinics", (options.clinics ?? []).map((c) => ({ ...c }))],
    ["doctorProfiles", (options.doctorProfiles ?? []).map((p) => ({ ...p }))],
  ]);

  const db = createFakeDatabase(collections, [
    { collection: "departments", fields: ["name"] },
    { collection: "departments", fields: ["slug"] },
    { collection: "clinics", fields: ["slug"] },
    { collection: "doctorProfiles", fields: ["userId"] },
  ]);
  const authenticate = createAuthenticate({ database: db, jwtSecret: TEST_JWT_SECRET });

  const app = express();
  app.use(express.json());
  app.use(
    "/api/v1/departments",
    createDepartmentRouter({ database: db, authenticateMiddleware: authenticate }),
  );
  app.use(
    "/api/v1/clinics",
    createClinicRouter({ database: db, authenticateMiddleware: authenticate }),
  );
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

describe("Department management APIs", () => {
  it("supports admin create/update/soft-delete, duplicate rejection, and public active reads", async () => {
    const admin = await seedUser("admin", "admin@example.com");
    const operator = await seedUser("operator", "doc@example.com");
    const patient = await seedUser("patient", "patient@example.com");

    const { app, collections } = createAppFixture({ users: [admin, operator, patient] });
    const adminToken = tokenFor(admin);
    const operatorToken = tokenFor(operator);
    const patientToken = tokenFor(patient);

    await withServer(app, async (baseUrl) => {
      // Unauthenticated & non-admin cannot create -> 401 / 403
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/departments`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "Cardiology" }),
          })
        ).status,
        401,
      );
      for (const token of [operatorToken, patientToken]) {
        assert.equal(
          (
            await fetch(`${baseUrl}/api/v1/departments`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ name: "Cardiology" }),
            })
          ).status,
          403,
        );
      }

      // Admin creates department -> 201
      const createRes = await fetch(`${baseUrl}/api/v1/departments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          name: "Cardiology",
          slug: "cardiology",
          description: "Heart and vascular care",
          displayOrder: 1,
        }),
      });
      assert.equal(createRes.status, 201);
      const createBody = (await createRes.json()) as {
        data: { department: { id: string; name: string; slug: string; isActive: boolean } };
      };
      const deptId = createBody.data.department.id;
      assert.equal(createBody.data.department.name, "Cardiology");
      assert.equal(createBody.data.department.slug, "cardiology");
      assert.equal(createBody.data.department.isActive, true);

      // Duplicate name/slug rejected -> 409
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/departments`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({ name: "Cardiology", slug: "cardiology" }),
          })
        ).status,
        409,
      );

      // Public can list & view active department
      const listRes = await fetch(`${baseUrl}/api/v1/departments?page=1&limit=10&search=cardio`);
      assert.equal(listRes.status, 200);
      const listBody = (await listRes.json()) as {
        data: { departments: Array<{ id: string }> };
        meta: { page: number; limit: number; total: number; totalPages: number };
      };
      assert.equal(listBody.data.departments.length, 1);
      assert.deepEqual(listBody.meta, { page: 1, limit: 10, total: 1, totalPages: 1 });

      assert.equal((await fetch(`${baseUrl}/api/v1/departments/${deptId}`)).status, 200);
      assert.equal((await fetch(`${baseUrl}/api/v1/departments/invalid-id`)).status, 400);
      assert.equal(
        (await fetch(`${baseUrl}/api/v1/departments/${new ObjectId().toHexString()}`)).status,
        404,
      );

      // Admin updates department & rejects disallowed fields
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/departments/${deptId}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({ _id: "bad" }),
          })
        ).status,
        400,
      );
      const patchRes = await fetch(`${baseUrl}/api/v1/departments/${deptId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ displayOrder: 5 }),
      });
      assert.equal(patchRes.status, 200);

      // Admin soft-deletes (isActive: false) while keeping document intact
      const deleteRes = await fetch(`${baseUrl}/api/v1/departments/${deptId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(deleteRes.status, 200);
      assert.equal(getCollectionDocs(collections, "departments").length, 1);
      assert.equal(getCollectionDocs(collections, "departments")[0]?.isActive, false);

      // Public listing/detail hides inactive department
      const afterList = await fetch(`${baseUrl}/api/v1/departments`);
      const afterBody = (await afterList.json()) as {
        data: { departments: unknown[] };
      };
      assert.equal(afterBody.data.departments.length, 0);
      assert.equal((await fetch(`${baseUrl}/api/v1/departments/${deptId}`)).status, 404);
    });
  });
});

describe("Clinic management APIs and DoctorProfile relationship", () => {
  const validClinicBody = {
    name: "CareSync Dhaka Clinic",
    slug: "caresync-dhaka-clinic",
    address: "100 Gulshan Avenue",
    city: "Dhaka",
    country: "Bangladesh",
    email: "dhaka@caresync.example",
    phone: "+8801711111111",
    location: { type: "Point", coordinates: [90.4125, 23.8103] },
    openingHours: { monday: { open: "09:00", close: "18:00" }, friday: null },
  };

  it("supports admin create/update, public reads, validation, and duplicate rejection", async () => {
    const admin = await seedUser("admin", "admin@example.com");
    const patient = await seedUser("patient", "patient@example.com");
    const { app } = createAppFixture({ users: [admin, patient] });

    const adminToken = tokenFor(admin);
    const patientToken = tokenFor(patient);

    await withServer(app, async (baseUrl) => {
      // Non-admin cannot create -> 403
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/clinics`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${patientToken}`,
            },
            body: JSON.stringify(validClinicBody),
          })
        ).status,
        403,
      );

      // Invalid location and opening hours rejected -> 400
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/clinics`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
              ...validClinicBody,
              location: { type: "Point", coordinates: [250, 23] },
            }),
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/clinics`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
              ...validClinicBody,
              openingHours: { monday: { open: "18:00", close: "09:00" } },
            }),
          })
        ).status,
        400,
      );

      // Admin creates clinic -> 201
      const createRes = await fetch(`${baseUrl}/api/v1/clinics`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(validClinicBody),
      });
      assert.equal(createRes.status, 201);
      const createBody = (await createRes.json()) as {
        data: { clinic: { id: string; slug: string; city: string } };
      };
      const clinicId = createBody.data.clinic.id;

      // Duplicate slug rejected -> 409
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/clinics`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify(validClinicBody),
          })
        ).status,
        409,
      );

      // Public can list & view clinic, invalid ID -> 400
      const listRes = await fetch(`${baseUrl}/api/v1/clinics?search=gulshan&city=dhaka`);
      assert.equal(listRes.status, 200);
      const listBody = (await listRes.json()) as {
        data: { clinics: Array<{ id: string }> };
      };
      assert.equal(listBody.data.clinics.length, 1);

      assert.equal((await fetch(`${baseUrl}/api/v1/clinics/${clinicId}`)).status, 200);
      assert.equal((await fetch(`${baseUrl}/api/v1/clinics/bad-id`)).status, 400);

      // Updating protected/unknown field rejected -> 400
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/clinics/${clinicId}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({ createdAt: new Date().toISOString() }),
          })
        ).status,
        400,
      );
    });
  });

  it("prevents deleting a clinic referenced by a DoctorProfile and blocks inactive clinic association", async () => {
    const admin = await seedUser("admin", "admin@example.com");
    const operator = await seedUser("operator", "doc@example.com");
    const activeClinicId = new ObjectId();
    const inactiveClinicId = new ObjectId();
    const unusedClinicId = new ObjectId();
    const now = new Date();

    const { app, collections } = createAppFixture({
      users: [admin, operator],
      clinics: [
        {
          _id: activeClinicId,
          name: "Active Clinic",
          slug: "active-clinic",
          address: "1 Main St",
          images: [],
          facilities: [],
          openingHours: {},
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          _id: inactiveClinicId,
          name: "Inactive Clinic",
          slug: "inactive-clinic",
          address: "2 Main St",
          images: [],
          facilities: [],
          openingHours: {},
          isActive: false,
          createdAt: now,
          updatedAt: now,
        },
        {
          _id: unusedClinicId,
          name: "Unused Clinic",
          slug: "unused-clinic",
          address: "3 Main St",
          images: [],
          facilities: [],
          openingHours: {},
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
      ],
    });

    const adminToken = tokenFor(admin);
    const operatorToken = tokenFor(operator);

    await withServer(app, async (baseUrl) => {
      // Inactive and nonexistent clinics cannot be associated with DoctorProfile -> 400
      for (const badClinicId of [inactiveClinicId.toHexString(), new ObjectId().toHexString()]) {
        const res = await fetch(`${baseUrl}/api/v1/doctor-profiles/me`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${operatorToken}`,
          },
          body: JSON.stringify({
            professionalTitle: "Consultant",
            specialization: "Cardiology",
            qualifications: ["MBBS"],
            experienceYears: 5,
            consultationFee: 500,
            bio: "Bio",
            languages: ["English"],
            clinicIds: [badClinicId],
            licenseNumber: "LIC-1",
            licenseDocuments: ["https://cdn.example.com/lic.pdf"],
          }),
        });
        assert.equal(res.status, 400);
      }

      // Valid active clinic association succeeds -> 201
      const createDocRes = await fetch(`${baseUrl}/api/v1/doctor-profiles/me`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${operatorToken}`,
        },
        body: JSON.stringify({
          professionalTitle: "Consultant",
          specialization: "Cardiology",
          qualifications: ["MBBS"],
          experienceYears: 5,
          consultationFee: 500,
          bio: "Bio",
          languages: ["English"],
          clinicIds: [activeClinicId.toHexString()],
          licenseNumber: "LIC-1",
          licenseDocuments: ["https://cdn.example.com/lic.pdf"],
        }),
      });
      assert.equal(createDocRes.status, 201);

      // Referenced clinic cannot be deleted -> 409 CLINIC_IN_USE
      const delReferencedRes = await fetch(
        `${baseUrl}/api/v1/clinics/${activeClinicId.toHexString()}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${adminToken}` },
        },
      );
      assert.equal(delReferencedRes.status, 409);

      // Unreferenced clinic can be soft-deactivated -> 200 (record preserved, isActive: false)
      const delUnusedRes = await fetch(
        `${baseUrl}/api/v1/clinics/${unusedClinicId.toHexString()}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${adminToken}` },
        },
      );
      assert.equal(delUnusedRes.status, 200);
      const unusedDoc = getCollectionDocs(collections, "clinics").find((c) =>
        c._id.equals(unusedClinicId),
      );
      assert.ok(unusedDoc);
      assert.equal(unusedDoc.isActive, false);
    });
  });
});
