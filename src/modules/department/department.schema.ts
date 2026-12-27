import type { Document, IndexDescription, ObjectId } from "mongodb";

export const DEPARTMENT_COLLECTION_NAME = "departments";

export const DEPARTMENT_DEFAULT_IS_ACTIVE = true;
export const DEPARTMENT_DEFAULT_DISPLAY_ORDER = 0;

export interface DepartmentDocument extends Document {
  _id: ObjectId;
  name: string;
  slug: string;
  description?: string | null;
  icon?: string | null;
  image?: string | null;
  isActive: boolean;
  displayOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateDepartmentInput {
  name: string;
  slug: string;
  description?: string | null;
  icon?: string | null;
  image?: string | null;
  isActive?: boolean;
  displayOrder?: number;
}

const SLUG_PATTERN = "^[a-z0-9]+(?:-[a-z0-9]+)*$";

export const departmentCollectionValidator: Document = {
  $jsonSchema: {
    bsonType: "object",
    title: "Department",
    required: ["name", "slug", "isActive", "displayOrder", "createdAt", "updatedAt"],
    additionalProperties: false,
    properties: {
      _id: { bsonType: "objectId" },
      name: {
        bsonType: "string",
        minLength: 1,
        maxLength: 120,
        description: "Unique department name (1-120 characters).",
      },
      slug: {
        bsonType: "string",
        minLength: 1,
        maxLength: 100,
        pattern: SLUG_PATTERN,
        description: "Unique URL-safe slug: lowercase letters, digits and single hyphens.",
      },
      description: {
        bsonType: ["string", "null"],
        maxLength: 2000,
        description: "Optional department description (max 2000 characters) or null.",
      },
      icon: {
        bsonType: ["string", "null"],
        maxLength: 100,
        description: "Optional icon identifier or URL (max 100 characters) or null.",
      },
      image: {
        bsonType: ["string", "null"],
        maxLength: 2048,
        description: "Optional image URL or storage path (max 2048 characters) or null.",
      },
      isActive: {
        bsonType: "bool",
        description: "Whether the department is active and visible.",
      },
      displayOrder: {
        bsonType: "number",
        minimum: 0,
        description: "Non-negative ordering value used when listing departments.",
      },
      createdAt: {
        bsonType: "date",
        description: "Timestamp when the department was created.",
      },
      updatedAt: {
        bsonType: "date",
        description: "Timestamp of the most recent update.",
      },
    },
  },
};

export const departmentIndexes: IndexDescription[] = [
  {
    key: { name: 1 },
    name: "name_1",
    unique: true,
  },
  {
    key: { slug: 1 },
    name: "slug_1",
    unique: true,
  },
  {
    key: { isActive: 1, displayOrder: 1 },
    name: "isActive_1_displayOrder_1",
  },
];
