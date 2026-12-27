import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import express, { type Express } from "express";
import { ObjectId } from "mongodb";
import { errorHandler } from "../middleware/error-handler.js";
import { notFoundHandler } from "../middleware/not-found-handler.js";
import { createDoctorRouter } from "../modules/doctor/doctor.routes.js";
import { createFakeDatabase, type SeedDocument } from "./test-helpers.js";

function createSearchFixture() {
  const now = new Date();
  const clinicDhaka = new ObjectId();
  const clinicChittagong = new ObjectId();
  const inactiveClinic = new ObjectId();

  const u1 = new ObjectId();
  const u2 = new ObjectId();
  const u3 = new ObjectId();
  const u4Pending = new ObjectId();
  const u5Rejected = new ObjectId();
  const u6Suspended = new ObjectId();

  const users: SeedDocument[] = [
    { _id: u1, name: "Dr. Ayesha Rahman", email: "ayesha@secret.com", passwordHash: "hash1", role: "operator", status: "active", profileImage: "https://cdn.example.com/u1.png", createdAt: now, updatedAt: now },
    { _id: u2, name: "Dr. Tariq Hasan", email: "tariq@secret.com", passwordHash: "hash2", role: "operator", status: "active", profileImage: null, createdAt: now, updatedAt: now },
    { _id: u3, name: "Dr. Bilal Chowdhury", email: "bilal@secret.com", passwordHash: "hash3", role: "operator", status: "active", profileImage: null, createdAt: now, updatedAt: now },
    { _id: u4Pending, name: "Dr. Pending User", email: "p@secret.com", passwordHash: "hash4", role: "operator", status: "active", profileImage: null, createdAt: now, updatedAt: now },
    { _id: u5Rejected, name: "Dr. Rejected User", email: "r@secret.com", passwordHash: "hash5", role: "operator", status: "active", profileImage: null, createdAt: now, updatedAt: now },
    { _id: u6Suspended, name: "Dr. Suspended User", email: "s@secret.com", passwordHash: "hash6", role: "operator", status: "suspended", profileImage: null, createdAt: now, updatedAt: now },
  ];

  const clinics: SeedDocument[] = [
    { _id: clinicDhaka, name: "CareSync Dhaka", slug: "caresync-dhaka", city: "Dhaka", address: "Gulshan 1", isActive: true, createdAt: now, updatedAt: now },
    { _id: clinicChittagong, name: "CareSync Chattogram", slug: "caresync-ctg", city: "Chattogram", address: "GEC Circle", isActive: true, createdAt: now, updatedAt: now },
    { _id: inactiveClinic, name: "Closed Clinic", slug: "closed-clinic", city: "Dhaka", address: "Old Town", isActive: false, createdAt: now, updatedAt: now },
  ];

  const d1 = new ObjectId("650000000000000000000001");
  const d2 = new ObjectId("650000000000000000000002");
  const d3 = new ObjectId("650000000000000000000003");
  const d4Pending = new ObjectId("650000000000000000000004");
  const d5Rejected = new ObjectId("650000000000000000000005");
  const d6Suspended = new ObjectId("650000000000000000000006");

  const doctorProfiles: SeedDocument[] = [
    {
      _id: d1,
      userId: u1,
      professionalTitle: "Senior Consultant Cardiologist",
      specialization: "Cardiology",
      qualifications: ["MBBS", "MD"],
      experienceYears: 12,
      consultationFee: 1500,
      bio: "Heart care specialist",
      languages: ["English", "Bengali"],
      clinicIds: [clinicDhaka, inactiveClinic],
      licenseNumber: "PRIVATE-LIC-1",
      licenseDocuments: ["https://private.example.com/1.pdf"],
      verificationStatus: "approved",
      averageRating: 4.8,
      totalReviews: 40,
      isAvailable: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: d2,
      userId: u2,
      professionalTitle: "Associate Cardiologist",
      specialization: "Cardiology",
      qualifications: ["MBBS"],
      experienceYears: 6,
      consultationFee: 800,
      bio: "Preventive cardiology",
      languages: ["Bengali"],
      clinicIds: [clinicChittagong],
      licenseNumber: "PRIVATE-LIC-2",
      licenseDocuments: ["https://private.example.com/2.pdf"],
      verificationStatus: "approved",
      averageRating: 4.8,
      totalReviews: 15,
      isAvailable: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: d3,
      userId: u3,
      professionalTitle: "Consultant Dermatologist",
      specialization: "Dermatology",
      qualifications: ["MBBS", "DDV"],
      experienceYears: 9,
      consultationFee: 1000,
      bio: "Skin specialist",
      languages: ["English"],
      clinicIds: [clinicDhaka],
      licenseNumber: "PRIVATE-LIC-3",
      licenseDocuments: ["https://private.example.com/3.pdf"],
      verificationStatus: "approved",
      averageRating: 4.2,
      totalReviews: 20,
      isAvailable: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: d4Pending,
      userId: u4Pending,
      professionalTitle: "Pending Neurologist",
      specialization: "Neurology",
      qualifications: ["MBBS"],
      experienceYears: 5,
      consultationFee: 900,
      bio: "Pending",
      languages: ["English"],
      clinicIds: [clinicDhaka],
      licenseNumber: "PRIVATE-LIC-4",
      licenseDocuments: ["https://private.example.com/4.pdf"],
      verificationStatus: "pending",
      averageRating: 5.0,
      totalReviews: 1,
      isAvailable: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: d5Rejected,
      userId: u5Rejected,
      professionalTitle: "Rejected Surgeon",
      specialization: "Surgery",
      qualifications: ["MBBS"],
      experienceYears: 5,
      consultationFee: 900,
      bio: "Rejected",
      languages: ["English"],
      clinicIds: [clinicDhaka],
      licenseNumber: "PRIVATE-LIC-5",
      licenseDocuments: ["https://private.example.com/5.pdf"],
      verificationStatus: "rejected",
      averageRating: 5.0,
      totalReviews: 1,
      isAvailable: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: d6Suspended,
      userId: u6Suspended,
      professionalTitle: "Suspended Physician",
      specialization: "Cardiology",
      qualifications: ["MBBS"],
      experienceYears: 10,
      consultationFee: 1000,
      bio: "Suspended user",
      languages: ["English"],
      clinicIds: [clinicDhaka],
      licenseNumber: "PRIVATE-LIC-6",
      licenseDocuments: ["https://private.example.com/6.pdf"],
      verificationStatus: "approved",
      averageRating: 5.0,
      totalReviews: 1,
      isAvailable: true,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const collections = new Map<string, SeedDocument[]>([
    ["users", users],
    ["clinics", clinics],
    ["doctorProfiles", doctorProfiles],
  ]);

  const db = createFakeDatabase(collections);
  const app = express();
  app.use(express.json());
  app.use("/api/v1/doctors", createDoctorRouter({ database: db }));
  app.use(notFoundHandler);
  app.use(errorHandler);

  return {
    app,
    ids: { clinicDhaka, clinicChittagong, inactiveClinic, d1, d2, d3, d4Pending, d5Rejected, d6Suspended },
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

describe("Public Doctor Search, Filtering, Sorting & Pagination APIs", () => {
  it("returns only approved, active-user doctors and excludes sensitive fields", async () => {
    const { app } = createSearchFixture();

    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/v1/doctors`);
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        success: boolean;
        data: {
          results: Array<Record<string, unknown>>;
          currentPage: number;
          limit: number;
          totalResults: number;
          totalPages: number;
          hasNextPage: boolean;
          hasPreviousPage: boolean;
        };
      };

      assert.equal(body.success, true);
      assert.equal(body.data.currentPage, 1);
      assert.equal(body.data.limit, 10);
      assert.equal(body.data.totalResults, 3);
      assert.equal(body.data.totalPages, 1);
      assert.equal(body.data.hasNextPage, false);
      assert.equal(body.data.hasPreviousPage, false);

      // Only d1, d2, d3 are approved + active user (pending, rejected, suspended excluded)
      assert.equal(body.data.results.length, 3);
      for (const doc of body.data.results) {
        assert.equal("passwordHash" in doc, false);
        assert.equal("email" in doc, false);
        assert.equal("licenseNumber" in doc, false);
        assert.equal("licenseDocuments" in doc, false);
      }

      // Inactive clinics are excluded from joined clinic summaries
      const ayesha = body.data.results.find((d) => d.name === "Dr. Ayesha Rahman");
      assert.ok(ayesha);
      assert.equal((ayesha.clinics as unknown[]).length, 1);
    });
  });

  it("supports search by name/specialization, combined filters, and safe regex escaping", async () => {
    const { app, ids } = createSearchFixture();

    await withServer(app, async (baseUrl) => {
      // Search by user name
      const byName = await fetch(`${baseUrl}/api/v1/doctors?search=Ayesha`);
      const byNameBody = (await byName.json()) as { data: { results: Array<{ id: string }> } };
      assert.deepEqual(
        byNameBody.data.results.map((r) => r.id),
        [ids.d1.toHexString()],
      );

      // Search by specialization
      const bySpec = await fetch(`${baseUrl}/api/v1/doctors?specialization=Cardiology`);
      const bySpecBody = (await bySpec.json()) as { data: { totalResults: number } };
      assert.equal(bySpecBody.data.totalResults, 2);

      // Combined filters: clinicId + minFee + maxFee + minExperience + minRating + available
      const combined = await fetch(
        `${baseUrl}/api/v1/doctors?clinicId=${ids.clinicDhaka.toHexString()}&minFee=1200&maxFee=2000&minExperience=10&minRating=4.5&available=true`,
      );
      const combinedBody = (await combined.json()) as { data: { results: Array<{ id: string }> } };
      assert.deepEqual(
        combinedBody.data.results.map((r) => r.id),
        [ids.d1.toHexString()],
      );

      // Inactive clinic returns empty results safely
      const inactiveClinicRes = await fetch(
        `${baseUrl}/api/v1/doctors?clinicId=${ids.inactiveClinic.toHexString()}`,
      );
      assert.equal(inactiveClinicRes.status, 200);
      const inactiveBody = (await inactiveClinicRes.json()) as {
        data: { results: unknown[]; totalResults: number };
      };
      assert.equal(inactiveBody.data.totalResults, 0);
      assert.equal(inactiveBody.data.results.length, 0);

      // Regex injection attempt is escaped safely
      const regexAttempt = await fetch(`${baseUrl}/api/v1/doctors?search=.*%24%5B`);
      assert.equal(regexAttempt.status, 200);
    });
  });

  it("rejects invalid filter, range, sort, and pagination parameters", async () => {
    const { app } = createSearchFixture();

    await withServer(app, async (baseUrl) => {
      for (const qs of [
        "clinicId=not-an-id",
        "minFee=-10",
        "minFee=abc",
        "minFee=2000&maxFee=500",
        "minExperience=-1",
        "minExperience=100",
        "minRating=6",
        "available=yes",
        "sortBy=passwordHash",
        "order=sideways",
        "limit=51",
        "page=0",
      ]) {
        const res = await fetch(`${baseUrl}/api/v1/doctors?${qs}`);
        assert.equal(res.status, 400, `Expected 400 for ?${qs}`);
      }
    });
  });

  it("sorts deterministically and paginates without duplicate records across pages", async () => {
    const { app, ids } = createSearchFixture();

    await withServer(app, async (baseUrl) => {
      // Equal averageRating (4.8 for d1 & d2) uses deterministic _id: 1 tie-breaker -> d1 before d2
      const ratingDesc = await fetch(`${baseUrl}/api/v1/doctors?sortBy=rating&order=desc`);
      const ratingBody = (await ratingDesc.json()) as {
        data: { results: Array<{ id: string }> };
      };
      assert.deepEqual(
        ratingBody.data.results.map((r) => r.id),
        [ids.d1.toHexString(), ids.d2.toHexString(), ids.d3.toHexString()],
      );

      // Fee ascending: d2 (800), d3 (1000), d1 (1500)
      const feeAsc = await fetch(`${baseUrl}/api/v1/doctors?sortBy=fee&order=asc`);
      const feeBody = (await feeAsc.json()) as {
        data: { results: Array<{ id: string }> };
      };
      assert.deepEqual(
        feeBody.data.results.map((r) => r.id),
        [ids.d2.toHexString(), ids.d3.toHexString(), ids.d1.toHexString()],
      );

      // Experience descending: d1 (12), d3 (9), d2 (6)
      const expDesc = await fetch(`${baseUrl}/api/v1/doctors?sortBy=experience&order=desc`);
      const expBody = (await expDesc.json()) as {
        data: { results: Array<{ id: string }> };
      };
      assert.deepEqual(
        expBody.data.results.map((r) => r.id),
        [ids.d1.toHexString(), ids.d3.toHexString(), ids.d2.toHexString()],
      );

      // Pagination across pages (limit=2, page 1 and page 2)
      const p1 = await fetch(`${baseUrl}/api/v1/doctors?sortBy=fee&order=asc&page=1&limit=2`);
      const p1Body = (await p1.json()) as {
        data: {
          results: Array<{ id: string }>;
          totalResults: number;
          totalPages: number;
          hasNextPage: boolean;
          hasPreviousPage: boolean;
        };
      };
      assert.equal(p1Body.data.totalResults, 3);
      assert.equal(p1Body.data.totalPages, 2);
      assert.equal(p1Body.data.hasNextPage, true);
      assert.equal(p1Body.data.hasPreviousPage, false);

      const p2 = await fetch(`${baseUrl}/api/v1/doctors?sortBy=fee&order=asc&page=2&limit=2`);
      const p2Body = (await p2.json()) as {
        data: {
          results: Array<{ id: string }>;
          hasNextPage: boolean;
          hasPreviousPage: boolean;
        };
      };
      assert.equal(p2Body.data.results.length, 1);
      assert.equal(p2Body.data.hasNextPage, false);
      assert.equal(p2Body.data.hasPreviousPage, true);

      const allIds = [...p1Body.data.results, ...p2Body.data.results].map((r) => r.id);
      assert.equal(new Set(allIds).size, 3);
    });
  });

  it("serves public doctor details only for approved active doctors and returns 400/404 safely", async () => {
    const { app, ids } = createSearchFixture();

    await withServer(app, async (baseUrl) => {
      const okRes = await fetch(`${baseUrl}/api/v1/doctors/${ids.d1.toHexString()}`);
      assert.equal(okRes.status, 200);
      const okBody = (await okRes.json()) as {
        data: { doctor: Record<string, unknown> };
      };
      assert.equal(okBody.data.doctor.name, "Dr. Ayesha Rahman");
      assert.equal("licenseNumber" in okBody.data.doctor, false);
      assert.equal("licenseDocuments" in okBody.data.doctor, false);
      assert.equal("passwordHash" in okBody.data.doctor, false);

      // Pending, rejected, suspended-user, and nonexistent return 404
      for (const hiddenId of [
        ids.d4Pending,
        ids.d5Rejected,
        ids.d6Suspended,
        new ObjectId(),
      ]) {
        assert.equal(
          (await fetch(`${baseUrl}/api/v1/doctors/${hiddenId.toHexString()}`)).status,
          404,
        );
      }

      // Invalid ObjectId returns 400
      assert.equal((await fetch(`${baseUrl}/api/v1/doctors/not-an-id`)).status, 400);
    });
  });
});
