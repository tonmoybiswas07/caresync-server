import { ObjectId, type Collection, type Db } from "mongodb";
import { getDatabase } from "../../config/database.js";
import {
  USER_COLLECTION_NAME,
  USER_DEFAULT_ROLE,
  USER_DEFAULT_STATUS,
  userCollectionValidator,
  userIndexes,
  type CreateUserInput,
  type UserDocument,
} from "./user.schema.js";

export {
  USER_COLLECTION_NAME,
  USER_DEFAULT_ROLE,
  USER_DEFAULT_STATUS,
  USER_ROLES,
  USER_STATUSES,
  userCollectionValidator,
  userIndexes,
} from "./user.schema.js";
export type { CreateUserInput, UserDocument, UserRole, UserStatus } from "./user.schema.js";

const NAMESPACE_EXISTS_ERROR_CODE = 48;

function resolveDatabase(database?: Db): Db {
  const db = database ?? getDatabase();
  if (!db) {
    throw new Error(
      "Database is not connected. Call connectToDatabase() before using the User model.",
    );
  }
  return db;
}

function hasMongoErrorCode(error: unknown, code: number): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "number" &&
    error.code === code
  );
}

async function ensureUserCollection(database: Db): Promise<void> {
  const collectionExists = await database
    .listCollections({ name: USER_COLLECTION_NAME }, { nameOnly: true })
    .hasNext();

  if (collectionExists) {
    return;
  }

  try {
    await database.createCollection<UserDocument>(USER_COLLECTION_NAME, {
      validator: userCollectionValidator,
      validationLevel: "strict",
      validationAction: "error",
    });
  } catch (error) {
    // Another process may have created the collection between the check and createCollection().
    if (!hasMongoErrorCode(error, NAMESPACE_EXISTS_ERROR_CODE)) {
      throw error;
    }
  }
}

export function getUserCollection(database?: Db): Collection<UserDocument> {
  return resolveDatabase(database).collection<UserDocument>(USER_COLLECTION_NAME);
}

/**
 * Creates the users collection with its JSON Schema validator (if missing)
 * and ensures the model's indexes exist. Safe to call on every startup.
 */
export async function initializeUserModel(database?: Db): Promise<Collection<UserDocument>> {
  const db = resolveDatabase(database);
  await ensureUserCollection(db);

  const collection = getUserCollection(db);
  await collection.createIndexes(userIndexes);
  return collection;
}

/**
 * Inserts a new user with defaults, normalized email and timestamps.
 * Duplicate emails are rejected by the unique index (MongoDB error code 11000).
 */
export async function createUser(input: CreateUserInput, database?: Db): Promise<UserDocument> {
  const now = new Date();

  const user: UserDocument = {
    _id: new ObjectId(),
    name: input.name.trim(),
    email: input.email.trim().toLowerCase(),
    passwordHash: input.passwordHash,
    role: input.role ?? USER_DEFAULT_ROLE,
    status: input.status ?? USER_DEFAULT_STATUS,
    profileImage: input.profileImage ?? null,
    createdAt: now,
    updatedAt: now,
  };

  await getUserCollection(database).insertOne(user);
  return user;
}
