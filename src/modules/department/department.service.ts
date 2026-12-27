import type { Db, Filter, ObjectId } from "mongodb";
import { ApiError } from "../../utils/api-error.js";
import {
  createDepartment,
  getDepartmentCollection,
  type DepartmentDocument,
} from "./department.model.js";
import type {
  CreateDepartmentPayload,
  ListDepartmentsQuery,
  UpdateDepartmentPayload,
} from "./department.validation.js";

export interface DepartmentServiceDependencies {
  database?: Db;
}

export interface SafeDepartment {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  icon: string | null;
  image: string | null;
  isActive: boolean;
  displayOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaginatedDepartmentsResult {
  departments: SafeDepartment[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

const MONGO_DUPLICATE_KEY_ERROR_CODE = 11000;

function hasMongoErrorCode(error: unknown, code: number): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "number" &&
    error.code === code
  );
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function toSafeDepartment(doc: DepartmentDocument): SafeDepartment {
  return {
    id: doc._id.toHexString(),
    name: doc.name,
    slug: doc.slug,
    description: doc.description ?? null,
    icon: doc.icon ?? null,
    image: doc.image ?? null,
    isActive: doc.isActive,
    displayOrder: doc.displayOrder,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export async function createDepartmentRecord(
  input: CreateDepartmentPayload,
  deps: DepartmentServiceDependencies = {},
): Promise<SafeDepartment> {
  const collection = getDepartmentCollection(deps.database);
  const existing = await collection.findOne(
    { $or: [{ name: input.name }, { slug: input.slug }] },
    { projection: { _id: 1 } },
  );
  if (existing) {
    throw ApiError.conflict("A department with this name or slug already exists", [
      {
        code: "DEPARTMENT_ALREADY_EXISTS",
        message: "A department with this name or slug already exists",
      },
    ]);
  }

  try {
    const department = await createDepartment(input, deps.database);
    return toSafeDepartment(department);
  } catch (error) {
    if (hasMongoErrorCode(error, MONGO_DUPLICATE_KEY_ERROR_CODE)) {
      throw ApiError.conflict("A department with this name or slug already exists", [
        {
          code: "DEPARTMENT_ALREADY_EXISTS",
          message: "A department with this name or slug already exists",
        },
      ]);
    }
    throw error;
  }
}

export async function listActiveDepartments(
  query: ListDepartmentsQuery,
  deps: DepartmentServiceDependencies = {},
): Promise<PaginatedDepartmentsResult> {
  const filter: Filter<DepartmentDocument> = { isActive: true };
  if (query.search) {
    filter.name = new RegExp(escapeRegex(query.search), "i");
  }

  const collection = getDepartmentCollection(deps.database);
  const skip = (query.page - 1) * query.limit;

  const [total, docs] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter)
      .sort({ displayOrder: 1, name: 1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  return {
    departments: docs.map((doc) => toSafeDepartment(doc)),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
    },
  };
}

export async function getActiveDepartmentById(
  departmentId: ObjectId,
  deps: DepartmentServiceDependencies = {},
): Promise<SafeDepartment> {
  const department = await getDepartmentCollection(deps.database).findOne({
    _id: departmentId,
    isActive: true,
  });
  if (!department) {
    throw ApiError.notFound("Department not found", [
      { field: "id", code: "DEPARTMENT_NOT_FOUND", message: "Department not found" },
    ]);
  }
  return toSafeDepartment(department);
}

export async function updateDepartmentRecord(
  departmentId: ObjectId,
  input: UpdateDepartmentPayload,
  deps: DepartmentServiceDependencies = {},
): Promise<SafeDepartment> {
  const collection = getDepartmentCollection(deps.database);
  const existing = await collection.findOne({ _id: departmentId });
  if (!existing) {
    throw ApiError.notFound("Department not found", [
      { field: "id", code: "DEPARTMENT_NOT_FOUND", message: "Department not found" },
    ]);
  }

  const conflictFilters: Filter<DepartmentDocument>[] = [];
  if (input.name !== undefined && input.name !== existing.name) {
    conflictFilters.push({ name: input.name });
  }
  if (input.slug !== undefined && input.slug !== existing.slug) {
    conflictFilters.push({ slug: input.slug });
  }
  if (conflictFilters.length > 0) {
    const conflict = await collection.findOne(
      { _id: { $ne: departmentId }, $or: conflictFilters },
      { projection: { _id: 1 } },
    );
    if (conflict) {
      throw ApiError.conflict("A department with this name or slug already exists", [
        {
          code: "DEPARTMENT_ALREADY_EXISTS",
          message: "A department with this name or slug already exists",
        },
      ]);
    }
  }

  const setFields: Partial<DepartmentDocument> = {
    ...input,
    updatedAt: new Date(),
  };

  try {
    const updated = await collection.findOneAndUpdate(
      { _id: departmentId },
      { $set: setFields },
      { returnDocument: "after" },
    );
    if (!updated) {
      throw ApiError.notFound("Department not found", [
        { field: "id", code: "DEPARTMENT_NOT_FOUND", message: "Department not found" },
      ]);
    }
    return toSafeDepartment(updated);
  } catch (error) {
    if (hasMongoErrorCode(error, MONGO_DUPLICATE_KEY_ERROR_CODE)) {
      throw ApiError.conflict("A department with this name or slug already exists", [
        {
          code: "DEPARTMENT_ALREADY_EXISTS",
          message: "A department with this name or slug already exists",
        },
      ]);
    }
    throw error;
  }
}

/**
 * Soft-deactivates a department (`isActive: false`) instead of physically deleting
 * the record so existing specialization references remain intact.
 */
export async function deactivateDepartmentRecord(
  departmentId: ObjectId,
  deps: DepartmentServiceDependencies = {},
): Promise<SafeDepartment> {
  const collection = getDepartmentCollection(deps.database);
  const existing = await collection.findOne({ _id: departmentId });
  if (!existing) {
    throw ApiError.notFound("Department not found", [
      { field: "id", code: "DEPARTMENT_NOT_FOUND", message: "Department not found" },
    ]);
  }

  const updated = await collection.findOneAndUpdate(
    { _id: departmentId },
    { $set: { isActive: false, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) {
    throw ApiError.notFound("Department not found", [
      { field: "id", code: "DEPARTMENT_NOT_FOUND", message: "Department not found" },
    ]);
  }
  return toSafeDepartment(updated);
}
