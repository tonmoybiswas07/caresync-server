import type { Document, IndexDescription, ObjectId } from "mongodb";

export const USER_COLLECTION_NAME = "users";

export const USER_ROLES = ["admin", "operator", "patient"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const USER_STATUSES = ["active", "inactive", "suspended"] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const USER_DEFAULT_ROLE: UserRole = "patient";
export const USER_DEFAULT_STATUS: UserStatus = "active";

export interface UserDocument extends Document {
  _id: ObjectId;
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  status: UserStatus;
  profileImage?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateUserInput {
  name: string;
  email: string;
  passwordHash: string;
  role?: UserRole;
  status?: UserStatus;
  profileImage?: string | null;
}

const EMAIL_PATTERN = "^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}$";

export const userCollectionValidator: Document = {
  $jsonSchema: {
    bsonType: "object",
    title: "User",
    required: ["name", "email", "passwordHash", "role", "status", "createdAt", "updatedAt"],
    additionalProperties: false,
    properties: {
      _id: { bsonType: "objectId" },
      name: {
        bsonType: "string",
        minLength: 1,
        maxLength: 100,
        description: "User's display name (1-100 characters).",
      },
      email: {
        bsonType: "string",
        maxLength: 254,
        pattern: EMAIL_PATTERN,
        description: "Email address. createUser() normalizes it to trimmed lowercase.",
      },
      passwordHash: {
        bsonType: "string",
        minLength: 1,
        maxLength: 255,
        description: "Hashed password. Plaintext passwords must never be stored.",
      },
      role: {
        bsonType: "string",
        enum: [...USER_ROLES],
        description: "User role: admin, operator or patient.",
      },
      status: {
        bsonType: "string",
        enum: [...USER_STATUSES],
        description: "Account status: active, inactive or suspended.",
      },
      profileImage: {
        bsonType: ["string", "null"],
        maxLength: 2048,
        description: "Optional profile image URL or storage path, or null when unset.",
      },
      createdAt: {
        bsonType: "date",
        description: "Timestamp when the user was created.",
      },
      updatedAt: {
        bsonType: "date",
        description: "Timestamp of the most recent update.",
      },
    },
  },
};

export const userIndexes: IndexDescription[] = [
  {
    key: { email: 1 },
    name: "email_1",
    unique: true,
  },
  // Admin/operator user management filtered by role and account status.
  {
    key: { role: 1, status: 1 },
    name: "role_1_status_1",
  },
  // Status-only filters (for example suspended accounts) cannot use the
  // role-prefixed compound index above.
  {
    key: { status: 1 },
    name: "status_1",
  },
];
