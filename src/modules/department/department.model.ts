import { ObjectId, type Collection, type Db } from "mongodb";
import { getDatabase } from "../../config/database.js";
import {
  DEPARTMENT_COLLECTION_NAME,
  DEPARTMENT_DEFAULT_DISPLAY_ORDER,
  DEPARTMENT_DEFAULT_IS_ACTIVE,
  departmentCollectionValidator,
  departmentIndexes,
  type CreateDepartmentInput,
  type DepartmentDocument,
} from "./department.schema.js";

export {
  DEPARTMENT_COLLECTION_NAME,
  DEPARTMENT_DEFAULT_DISPLAY_ORDER,
  DEPARTMENT_DEFAULT_IS_ACTIVE,
  departmentCollectionValidator,
  departmentIndexes,
} from "./department.schema.js";
export type {
  CreateDepartmentInput,
  DepartmentDocument,
} from "./department.schema.js";

const NAMESPACE_EXISTS_ERROR_CODE = 48;

function resolveDatabase(database?: Db): Db {
  const db = database ?? getDatabase();
  if (!db) {
    throw new Error(
      "Database is not connected. Call connectToDatabase() before using the Department model.",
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

async function ensureDepartmentCollection(database: Db): Promise<void> {
  const collectionExists = await database
    .listCollections({ name: DEPARTMENT_COLLECTION_NAME }, { nameOnly: true })
    .hasNext();

  if (collectionExists) {
    return;
  }

  try {
    await database.createCollection<DepartmentDocument>(DEPARTMENT_COLLECTION_NAME, {
      validator: departmentCollectionValidator,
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

export function getDepartmentCollection(database?: Db): Collection<DepartmentDocument> {
  return resolveDatabase(database).collection<DepartmentDocument>(DEPARTMENT_COLLECTION_NAME);
}

/**
 * Creates the departments collection with its JSON Schema validator (if missing)
 * and ensures the model's indexes exist. Safe to call on every startup.
 */
export async function initializeDepartmentModel(
  database?: Db,
): Promise<Collection<DepartmentDocument>> {
  const db = resolveDatabase(database);
  await ensureDepartmentCollection(db);

  const collection = getDepartmentCollection(db);
  await collection.createIndexes(departmentIndexes);
  return collection;
}

/**
 * Inserts a new department with trimmed text fields, defaults and timestamps.
 * Duplicate names or slugs are rejected by the unique indexes (MongoDB error code 11000).
 */
export async function createDepartment(
  input: CreateDepartmentInput,
  database?: Db,
): Promise<DepartmentDocument> {
  const now = new Date();

  const department: DepartmentDocument = {
    _id: new ObjectId(),
    name: input.name.trim(),
    slug: input.slug.trim().toLowerCase(),
    description: input.description?.trim() ?? null,
    icon: input.icon?.trim() ?? null,
    image: input.image?.trim() ?? null,
    isActive: input.isActive ?? DEPARTMENT_DEFAULT_IS_ACTIVE,
    displayOrder: input.displayOrder ?? DEPARTMENT_DEFAULT_DISPLAY_ORDER,
    createdAt: now,
    updatedAt: now,
  };

  await getDepartmentCollection(database).insertOne(department);
  return department;
}
