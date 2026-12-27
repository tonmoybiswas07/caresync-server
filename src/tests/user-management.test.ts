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
import { createUserRouter } from "../modules/user/user.routes.js";
import { signAccessToken } from "../security/jwt.js";
import { hashPassword, verifyPassword } from "../security/password.js";
import {
  createFakeDatabase,
  getCollectionDocs,
  type SeedDocument,
} from "./test-helpers.js";

const TEST_JWT_SECRET = randomBytes(32).toString("hex");
const TEST_PASSWORD = ["Current", "Pass", "123", "!"].join("");
const TEST_NEW_PASSWORD = ["Updated", "Pass", "456", "@"].join("");

async function seedUser(options: {
  name: string;
  email: string;
  role: "admin" | "operator" | "patient";
  status?: "active" | "inactive" | "suspended";
  createdAt?: Date;
  profileImage?: string | null;
}): Promise<SeedDocument> {
  const createdAt = options.createdAt ?? new Date();
  return {
    _id: new ObjectId(),
    name: options.name,
    email: options.email,
    passwordHash: await hashPassword(TEST_PASSWORD),
    role: options.role,
    status: options.status ?? "active",
    profileImage: options.profileImage ?? null,
    createdAt,
    updatedAt: createdAt,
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

function createUserTestApp(initialUsers: SeedDocument[]) {
  const collections = new Map<string, SeedDocument[]>([
    ["users", initialUsers.map((u) => ({ ...u }))],
  ]);
  const db = createFakeDatabase(collections, [{ collection: "users", fields: ["email"] }]);
  const authenticate = createAuthenticate({ database: db, jwtSecret: TEST_JWT_SECRET });

  const app = express();
  app.use(express.json());
  app.use(
    "/api/v1/users",
    createUserRouter({ database: db, authenticateMiddleware: authenticate }),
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

describe("User profile self-service endpoints", () => {
  it("retrieves own profile safely, enforces auth, updates allowed fields, and rejects protected fields", async () => {
    const patient = await seedUser({
      name: "Alice Patient",
      email: "alice@example.com",
      role: "patient",
    });
    const operator = await seedUser({
      name: "Dr. Bob",
      email: "bob@example.com",
      role: "operator",
    });
    const { app } = createUserTestApp([patient, operator]);
    const patientToken = tokenFor(patient);

    await withServer(app, async (baseUrl) => {
      // Unauthenticated -> 401
      assert.equal((await fetch(`${baseUrl}/api/v1/users/me`)).status, 401);

      // Own profile (ignores spoofed query userId)
      const meRes = await fetch(`${baseUrl}/api/v1/users/me?userId=${operator._id.toHexString()}`, {
        headers: { Authorization: `Bearer ${patientToken}` },
      });
      assert.equal(meRes.status, 200);
      const meBody = (await meRes.json()) as {
        data: { user: Record<string, unknown> };
      };
      assert.equal(meBody.data.user.id, patient._id.toHexString());
      assert.equal(meBody.data.user.email, "alice@example.com");
      assert.equal(meBody.data.user.role, "patient");
      assert.equal("passwordHash" in meBody.data.user, false);

      // Update allowed fields
      const patchRes = await fetch(`${baseUrl}/api/v1/users/me`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${patientToken}`,
        },
        body: JSON.stringify({
          name: "  Alice Updated  ",
          profileImage: "https://cdn.example.com/avatars/alice.png",
        }),
      });
      assert.equal(patchRes.status, 200);
      const patchBody = (await patchRes.json()) as {
        data: { user: Record<string, unknown> };
      };
      assert.equal(patchBody.data.user.name, "Alice Updated");
      assert.equal(
        patchBody.data.user.profileImage,
        "https://cdn.example.com/avatars/alice.png",
      );
      assert.equal("passwordHash" in patchBody.data.user, false);

      // Reject protected and unsupported fields
      for (const payload of [
        { role: "admin" },
        { status: "suspended" },
        { passwordHash: "fake" },
        { email: "new@example.com" },
        { phone: "+8801700000000" },
        {},
      ]) {
        const res = await fetch(`${baseUrl}/api/v1/users/me`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${patientToken}`,
          },
          body: JSON.stringify(payload),
        });
        assert.equal(res.status, 400);
      }

      // Avatar endpoint validates URL safety and allows clearing with null
      const badAvatar = await fetch(`${baseUrl}/api/v1/users/me/avatar`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${patientToken}`,
        },
        body: JSON.stringify({ profileImage: "javascript:alert(1)" }),
      });
      assert.equal(badAvatar.status, 400);

      const clearAvatar = await fetch(`${baseUrl}/api/v1/users/me/avatar`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${patientToken}`,
        },
        body: JSON.stringify({ profileImage: null }),
      });
      assert.equal(clearAvatar.status, 200);
      const clearBody = (await clearAvatar.json()) as {
        data: { user: Record<string, unknown> };
      };
      assert.equal(clearBody.data.user.profileImage, null);
    });
  });

  it("changes password securely, rejects wrong/weak/same password, and never exposes passwordHash", async () => {
    const user = await seedUser({
      name: "Alice",
      email: "alice@example.com",
      role: "patient",
    });
    const { app, collections } = createUserTestApp([user]);
    const token = tokenFor(user);

    await withServer(app, async (baseUrl) => {
      const change = (payload: unknown) =>
        fetch(`${baseUrl}/api/v1/users/me/password`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
        });

      assert.equal(
        (await change({ currentPassword: "WrongPassword123!", newPassword: TEST_NEW_PASSWORD }))
          .status,
        401,
      );
      assert.equal(
        (await change({ currentPassword: TEST_PASSWORD, newPassword: "weak" })).status,
        400,
      );
      assert.equal(
        (await change({ currentPassword: TEST_PASSWORD, newPassword: TEST_PASSWORD })).status,
        400,
      );

      const okRes = await change({
        currentPassword: TEST_PASSWORD,
        newPassword: TEST_NEW_PASSWORD,
      });
      assert.equal(okRes.status, 200);
      const okBody = (await okRes.json()) as { data: Record<string, unknown> };
      assert.equal(okBody.data.passwordChanged, true);
      assert.equal("passwordHash" in okBody.data, false);

      const stored = getCollectionDocs(collections, "users")[0];
      assert.ok(stored);
      assert.notEqual(stored.passwordHash, TEST_NEW_PASSWORD);
      assert.equal(await verifyPassword(TEST_NEW_PASSWORD, String(stored.passwordHash)), true);
      assert.equal(await verifyPassword(TEST_PASSWORD, String(stored.passwordHash)), false);
    });
  });
});

describe("Admin user management, status, and deactivation endpoints", () => {
  it("enforces admin-only access, pagination, search, filters, invalid ID, and not-found handling", async () => {
    const admin = await seedUser({
      name: "Admin One",
      email: "admin1@example.com",
      role: "admin",
      createdAt: new Date("2027-01-01T00:00:00Z"),
    });
    const operator = await seedUser({
      name: "Dr. Karim",
      email: "karim@example.com",
      role: "operator",
      createdAt: new Date("2027-01-02T00:00:00Z"),
    });
    const patient = await seedUser({
      name: "Sara Patient",
      email: "sara@example.com",
      role: "patient",
      status: "suspended",
      createdAt: new Date("2027-01-03T00:00:00Z"),
    });

    const { app } = createUserTestApp([admin, operator, patient]);
    const adminToken = tokenFor(admin);
    const operatorToken = tokenFor(operator);
    const patientToken = tokenFor(patient);

    await withServer(app, async (baseUrl) => {
      // Non-admins blocked -> 403 (suspended patient blocked at authenticate -> 401)
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/users`, {
            headers: { Authorization: `Bearer ${operatorToken}` },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/users`, {
            headers: { Authorization: `Bearer ${patientToken}` },
          })
        ).status,
        401,
      );

      // Admin paginated listing
      const page1 = await fetch(`${baseUrl}/api/v1/users?page=1&limit=2`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(page1.status, 200);
      const page1Body = (await page1.json()) as {
        data: { users: Array<Record<string, unknown>> };
        meta: { page: number; limit: number; total: number; totalPages: number };
      };
      assert.equal(page1Body.data.users.length, 2);
      assert.deepEqual(page1Body.meta, { page: 1, limit: 2, total: 3, totalPages: 2 });
      assert.ok(page1Body.data.users.every((u) => !("passwordHash" in u)));

      // Search & role/status filters
      const searchRes = await fetch(`${baseUrl}/api/v1/users?search=karim&role=operator`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(searchRes.status, 200);
      const searchBody = (await searchRes.json()) as {
        data: { users: Array<{ email: string }> };
      };
      assert.equal(searchBody.data.users.length, 1);
      assert.equal(searchBody.data.users[0]?.email, "karim@example.com");

      const statusFilter = await fetch(`${baseUrl}/api/v1/users?status=suspended`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(statusFilter.status, 200);
      const statusBody = (await statusFilter.json()) as {
        data: { users: Array<{ email: string }> };
      };
      assert.equal(statusBody.data.users.length, 1);
      assert.equal(statusBody.data.users[0]?.email, "sara@example.com");

      // Invalid ID -> 400, missing user -> 404, valid details -> 200 without passwordHash
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/users/not-an-object-id`, {
            headers: { Authorization: `Bearer ${adminToken}` },
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/users/${new ObjectId().toHexString()}`, {
            headers: { Authorization: `Bearer ${adminToken}` },
          })
        ).status,
        404,
      );
      const detailRes = await fetch(`${baseUrl}/api/v1/users/${operator._id.toHexString()}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(detailRes.status, 200);
      const detailBody = (await detailRes.json()) as {
        data: { user: Record<string, unknown> };
      };
      assert.equal(detailBody.data.user.email, "karim@example.com");
      assert.equal("passwordHash" in detailBody.data.user, false);
    });
  });

  it("updates status, soft-deactivates while preserving record, and protects last active admin", async () => {
    const admin = await seedUser({
      name: "Only Admin",
      email: "admin@example.com",
      role: "admin",
    });
    const patient = await seedUser({
      name: "Active Patient",
      email: "patient@example.com",
      role: "patient",
    });
    const { app, collections } = createUserTestApp([admin, patient]);
    const adminToken = tokenFor(admin);
    const patientToken = tokenFor(patient);

    await withServer(app, async (baseUrl) => {
      // Non-admin cannot change status
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/users/${patient._id.toHexString()}/status`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${patientToken}`,
            },
            body: JSON.stringify({ status: "suspended" }),
          })
        ).status,
        403,
      );

      // Invalid status and role change rejected
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/users/${patient._id.toHexString()}/status`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({ status: "banned" }),
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/users/${patient._id.toHexString()}/status`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({ status: "active", role: "admin" }),
          })
        ).status,
        400,
      );

      // Cannot deactivate last active admin -> 409
      const lastAdminRes = await fetch(
        `${baseUrl}/api/v1/users/${admin._id.toHexString()}/deactivate`,
        {
          method: "PATCH",
          headers: { Authorization: `Bearer ${adminToken}` },
        },
      );
      assert.equal(lastAdminRes.status, 409);

      // Admin updates patient status to suspended
      const suspendRes = await fetch(
        `${baseUrl}/api/v1/users/${patient._id.toHexString()}/status`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ status: "suspended" }),
        },
      );
      assert.equal(suspendRes.status, 200);

      // Admin soft-deactivates patient (record remains intact for historical references)
      const deactivateRes = await fetch(
        `${baseUrl}/api/v1/users/${patient._id.toHexString()}/deactivate`,
        {
          method: "PATCH",
          headers: { Authorization: `Bearer ${adminToken}` },
        },
      );
      assert.equal(deactivateRes.status, 200);
      const deactBody = (await deactivateRes.json()) as {
        data: { user: { status: string; id: string } };
      };
      assert.equal(deactBody.data.user.status, "inactive");
      assert.equal(getCollectionDocs(collections, "users").length, 2);

      // Deactivated patient can no longer authenticate -> 401
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/users/me`, {
            headers: { Authorization: `Bearer ${patientToken}` },
          })
        ).status,
        401,
      );
    });
  });
});
