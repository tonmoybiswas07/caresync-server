import assert from "node:assert/strict";
import { ObjectId, type Db, type Document, type MongoClient } from "mongodb";

export type SeedDocument = Record<string, unknown> & { _id: ObjectId };
type Projection = Record<string, 0 | 1>;

export interface UniqueKeySpec {
  collection: string;
  fields: string[];
  transform?: (doc: SeedDocument) => boolean;
}

interface FakeCursor {
  sort(spec: Record<string, 1 | -1>): FakeCursor;
  skip(count: number): FakeCursor;
  limit(count: number): FakeCursor;
  toArray(): Promise<SeedDocument[]>;
}

interface FakeCollection {
  findOne(
    filter: Record<string, unknown>,
    options?: { projection?: Projection },
  ): Promise<SeedDocument | null>;
  find(
    filter: Record<string, unknown>,
    options?: { projection?: Projection },
  ): FakeCursor;
  aggregate(pipeline: Document[]): { toArray(): Promise<Document[]> };
  countDocuments(filter: Record<string, unknown>): Promise<number>;
  insertOne(document: SeedDocument): Promise<{ acknowledged: true; insertedId: ObjectId }>;
  findOneAndUpdate(
    filter: Record<string, unknown>,
    update: { $set?: Record<string, unknown> },
    options?: { returnDocument?: "before" | "after"; projection?: Projection },
  ): Promise<SeedDocument | null>;
  deleteOne(filter: Record<string, unknown>): Promise<{ acknowledged: true; deletedCount: number }>;
  updateMany(
    filter: Record<string, unknown>,
    update: { $set?: Record<string, unknown> },
  ): Promise<{ acknowledged: true; modifiedCount: number }>;
}

export interface TestContext {
  db: Db;
  collections: Map<string, SeedDocument[]>;
  date: Date;
  ids: {
    patientId: ObjectId;
    otherPatientId: ObjectId;
    doctorUserId: ObjectId;
    otherDoctorUserId: ObjectId;
    applicantDoctorUserId: ObjectId;
    adminUserId: ObjectId;
    doctorProfileId: ObjectId;
    otherDoctorProfileId: ObjectId;
    activeClinicId: ObjectId;
    secondClinicId: ObjectId;
    unassignedClinicId: ObjectId;
    inactiveClinicId: ObjectId;
    slotId: ObjectId;
    appointmentId: ObjectId;
  };
}

class DuplicateKeyError extends Error {
  readonly code = 11000;

  constructor(collection: string, fields: string[]) {
    super(`E11000 duplicate key error in ${collection} on [${fields.join(", ")}]`);
    this.name = "MongoServerError";
  }
}

export function getCollectionDocs(
  collections: Map<string, SeedDocument[]>,
  name: string,
): SeedDocument[] {
  let docs = collections.get(name);
  if (!docs) {
    docs = [];
    collections.set(name, docs);
  }
  return docs;
}

function valuesEqual(stored: unknown, expected: unknown): boolean {
  if (expected instanceof ObjectId) {
    return stored instanceof ObjectId && stored.equals(expected);
  }
  if (expected instanceof Date) {
    return stored instanceof Date && stored.getTime() === expected.getTime();
  }
  return stored === expected;
}

function getByPath(doc: Record<string, unknown>, path: string): unknown {
  const parts = path.split(".");
  let current: unknown = doc;
  for (const part of parts) {
    if (current === null || typeof current !== "object" || !(part in current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function matchesFilter(document: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === "$or" && Array.isArray(condition)) {
      return condition.some((subFilter) =>
        matchesFilter(document, subFilter as Record<string, unknown>),
      );
    }
    const stored = key.includes(".") ? getByPath(document, key) : document[key];
    if (condition instanceof RegExp) {
      return typeof stored === "string" && condition.test(stored);
    }
    if (condition !== null && typeof condition === "object" && !(condition instanceof ObjectId) && !(condition instanceof Date)) {
      const ops = condition as Record<string, unknown>;
      if ("$in" in ops && Array.isArray(ops.$in)) {
        return ops.$in.some((candidate) => valuesEqual(stored, candidate));
      }
      if ("$ne" in ops) {
        return !valuesEqual(stored, ops.$ne);
      }
      if ("$gte" in ops || "$lte" in ops || "$gt" in ops || "$lt" in ops) {
        const cmpVal =
          stored instanceof Date ? stored.getTime() : stored;
        if (typeof cmpVal !== "number" && typeof cmpVal !== "string") return false;
        const norm = (v: unknown) => (v instanceof Date ? v.getTime() : v);
        if ("$gte" in ops && cmpVal < (norm(ops.$gte) as number | string)) return false;
        if ("$lte" in ops && cmpVal > (norm(ops.$lte) as number | string)) return false;
        if ("$gt" in ops && cmpVal <= (norm(ops.$gt) as number | string)) return false;
        if ("$lt" in ops && cmpVal >= (norm(ops.$lt) as number | string)) return false;
        return true;
      }
    }
    if (Array.isArray(stored)) {
      return stored.some((element) => valuesEqual(element, condition));
    }
    return valuesEqual(stored, condition);
  });
}

function sortRecords(
  records: Record<string, unknown>[],
  spec: Record<string, 1 | -1>,
): Record<string, unknown>[] {
  const entries = Object.entries(spec);
  return [...records].sort((a, b) => {
    for (const [field, direction] of entries) {
      const rawA = field.includes(".") ? getByPath(a, field) : a[field];
      const rawB = field.includes(".") ? getByPath(b, field) : b[field];
      const av = rawA instanceof Date ? rawA.getTime() : rawA instanceof ObjectId ? rawA.toHexString() : rawA;
      const bv = rawB instanceof Date ? rawB.getTime() : rawB instanceof ObjectId ? rawB.toHexString() : rawB;
      if (av === bv) {
        continue;
      }
      if (typeof av === "number" && typeof bv === "number") {
        return (av - bv) * direction;
      }
      return String(av).localeCompare(String(bv)) * direction;
    }
    return 0;
  });
}

function runPipeline(
  initialDocs: Record<string, unknown>[],
  pipeline: Document[],
  collections: Map<string, SeedDocument[]>,
): Record<string, unknown>[] {
  let rows = initialDocs.map((d) => ({ ...d }));

  for (const stage of pipeline) {
    if ("$match" in stage) {
      rows = rows.filter((row) => matchesFilter(row, stage.$match as Record<string, unknown>));
    } else if ("$lookup" in stage) {
      const spec = stage.$lookup as {
        from: string;
        localField: string;
        foreignField: string;
        pipeline?: Document[];
        as: string;
      };
      const targetDocs = getCollectionDocs(collections, spec.from);
      rows = rows.map((row) => {
        const localVal = row[spec.localField];
        const matched = targetDocs.filter((target) => {
          const targetVal = target[spec.foreignField];
          if (Array.isArray(localVal)) {
            return localVal.some((item) => valuesEqual(targetVal, item));
          }
          return valuesEqual(targetVal, localVal);
        });
        const joined = spec.pipeline
          ? runPipeline(matched, spec.pipeline, collections)
          : matched.map((m) => ({ ...m }));
        return { ...row, [spec.as]: joined };
      });
    } else if ("$unwind" in stage) {
      const field = String(stage.$unwind).replace(/^\$/, "");
      const unwound: Record<string, unknown>[] = [];
      for (const row of rows) {
        const arr = row[field];
        if (Array.isArray(arr)) {
          for (const item of arr) {
            unwound.push({ ...row, [field]: item });
          }
        }
      }
      rows = unwound;
    } else if ("$sort" in stage) {
      rows = sortRecords(rows, stage.$sort as Record<string, 1 | -1>);
    } else if ("$skip" in stage) {
      rows = rows.slice(stage.$skip as number);
    } else if ("$limit" in stage) {
      rows = rows.slice(0, stage.$limit as number);
    } else if ("$count" in stage) {
      const countField = String(stage.$count);
      rows = rows.length === 0 ? [] : [{ [countField]: rows.length }];
    } else if ("$group" in stage) {
      const groupSpec = stage.$group as Record<string, unknown>;
      if (rows.length === 0) {
        rows = [];
      } else {
        const buckets = new Map<string, { key: unknown; docs: Record<string, unknown>[] }>();
        const idSpec = groupSpec._id;
        for (const row of rows) {
          const key =
            typeof idSpec === "string" && idSpec.startsWith("$")
              ? row[idSpec.slice(1)] ?? null
              : idSpec ?? null;
          const bucketId = key instanceof ObjectId ? key.toHexString() : JSON.stringify(key);
          const existing = buckets.get(bucketId);
          if (existing) {
            existing.docs.push(row);
          } else {
            buckets.set(bucketId, { key, docs: [row] });
          }
        }
        const groupedRows: Record<string, unknown>[] = [];
        for (const bucket of buckets.values()) {
          const grouped: Record<string, unknown> = { _id: bucket.key };
          for (const [outKey, expr] of Object.entries(groupSpec)) {
            if (outKey === "_id") continue;
            if (expr !== null && typeof expr === "object") {
              const op = expr as Record<string, unknown>;
              if ("$sum" in op) {
                if (typeof op.$sum === "number") {
                  grouped[outKey] = bucket.docs.length * op.$sum;
                } else if (typeof op.$sum === "string" && op.$sum.startsWith("$")) {
                  const field = op.$sum.slice(1);
                  grouped[outKey] = bucket.docs.reduce(
                    (acc, doc) => acc + (typeof doc[field] === "number" ? doc[field] : 0),
                    0,
                  );
                } else {
                  grouped[outKey] = 0;
                }
              } else if ("$avg" in op && typeof op.$avg === "string") {
                const field = op.$avg.replace(/^\$/, "");
                const nums = bucket.docs
                  .map((row) => row[field])
                  .filter((v): v is number => typeof v === "number");
                grouped[outKey] =
                  nums.length === 0
                    ? 0
                    : nums.reduce((a, b) => a + b, 0) / nums.length;
              }
            }
          }
          groupedRows.push(grouped);
        }
        rows = groupedRows;
      }
    } else if ("$project" in stage) {
      const proj = stage.$project as Projection;
      rows = rows.map((row) => projectDocument(row as SeedDocument, proj));
    } else if ("$facet" in stage) {
      const facets = stage.$facet as Record<string, Document[]>;
      const facetResult: Record<string, unknown> = {};
      for (const [key, subPipeline] of Object.entries(facets)) {
        facetResult[key] = runPipeline(rows, subPipeline, collections);
      }
      rows = [facetResult];
    }
  }
  return rows;
}

function projectDocument(document: SeedDocument, projection?: Projection): SeedDocument {
  if (!projection) {
    return { ...document };
  }
  const entries = Object.entries(projection);
  const isExclusion = entries.some(([, value]) => value === 0);
  if (isExclusion && !entries.some(([, value]) => value === 1)) {
    const projected: Record<string, unknown> = { ...document };
    for (const [key, value] of entries) {
      if (value === 0) {
        delete projected[key];
      }
    }
    return projected as SeedDocument;
  }

  const projected: Record<string, unknown> = {};
  for (const [key, include] of entries) {
    if (include === 1 && key in document) {
      projected[key] = document[key];
    }
  }
  if (projection._id !== 0 && !("_id" in projected)) {
    projected._id = document._id;
  }
  return projected as SeedDocument;
}

/**
 * Creates an isolated in-memory stand-in for a MongoDB Db.
 * Never connects to MongoDB. Optional uniqueSpecs simulate MongoDB duplicate-key
 * error code 11000 for unit-testing duplicate handling in isolation.
 */
export function createFakeDatabase(
  collections: Map<string, SeedDocument[]>,
  uniqueSpecs: readonly UniqueKeySpec[] = [],
): Db {
  const fakeDb = {
    collection(name: string): FakeCollection {
      const docs = getCollectionDocs(collections, name);
      const specs = uniqueSpecs.filter((spec) => spec.collection === name);

      return {
        async findOne(filter, options) {
          const found = docs.find((document) => matchesFilter(document, filter));
          return found ? projectDocument(found, options?.projection) : null;
        },
        find(filter, options) {
          let results = docs.filter((document) => matchesFilter(document, filter));
          let skipCount = 0;
          let limitCount: number | undefined;
          const cursor: FakeCursor = {
            sort(spec) {
              const entries = Object.entries(spec);
              results = [...results].sort((a, b) => {
                for (const [field, direction] of entries) {
                  const av = a[field] instanceof Date ? (a[field] as Date).getTime() : a[field];
                  const bv = b[field] instanceof Date ? (b[field] as Date).getTime() : b[field];
                  if (av === bv) {
                    continue;
                  }
                  if (typeof av === "number" && typeof bv === "number") {
                    return (av - bv) * direction;
                  }
                  return String(av).localeCompare(String(bv)) * direction;
                }
                return 0;
              });
              return cursor;
            },
            skip(count) {
              skipCount = count;
              return cursor;
            },
            limit(count) {
              limitCount = count;
              return cursor;
            },
            async toArray() {
              const sliced =
                limitCount === undefined
                  ? results.slice(skipCount)
                  : results.slice(skipCount, skipCount + limitCount);
              return sliced.map((document) => projectDocument(document, options?.projection));
            },
          };
          return cursor;
        },
        aggregate(pipeline) {
          return {
            async toArray() {
              return runPipeline(docs, pipeline, collections);
            },
          };
        },
        async countDocuments(filter) {
          return docs.filter((document) => matchesFilter(document, filter)).length;
        },
        async insertOne(document) {
          for (const spec of specs) {
            if (spec.transform && !spec.transform(document)) {
              continue;
            }
            const conflict = docs.some((existing) => {
              if (spec.transform && !spec.transform(existing)) {
                return false;
              }
              return spec.fields.every((field) => valuesEqual(existing[field], document[field]));
            });
            if (conflict) {
              throw new DuplicateKeyError(name, spec.fields);
            }
          }
          docs.push({ ...document });
          return { acknowledged: true, insertedId: document._id };
        },
        async findOneAndUpdate(filter, update, options) {
          const found = docs.find((document) => matchesFilter(document, filter));
          if (!found) {
            return null;
          }
          const before = { ...found };
          Object.assign(found, update.$set ?? {});
          const result = options?.returnDocument === "before" ? before : { ...found };
          return projectDocument(result, options?.projection);
        },
        async deleteOne(filter) {
          const index = docs.findIndex((document) => matchesFilter(document, filter));
          if (index === -1) {
            return { acknowledged: true, deletedCount: 0 };
          }
          docs.splice(index, 1);
          return { acknowledged: true, deletedCount: 1 };
        },
        async updateMany(filter, update) {
          let modifiedCount = 0;
          for (const document of docs) {
            if (matchesFilter(document, filter)) {
              Object.assign(document, update.$set ?? {});
              modifiedCount += 1;
            }
          }
          return { acknowledged: true, modifiedCount };
        },
      };
    },
  };
  return fakeDb as unknown as Db;
}

function cloneCollections(
  collections: Map<string, SeedDocument[]>,
): Map<string, SeedDocument[]> {
  const snapshot = new Map<string, SeedDocument[]>();
  for (const [name, docs] of collections.entries()) {
    snapshot.set(
      name,
      docs.map((doc) => ({ ...doc })),
    );
  }
  return snapshot;
}

/**
 * Creates an isolated fake Db + MongoClient pair supporting `startSession()`,
 * `session.withTransaction()`, serialized write locks, and automatic snapshot
 * rollback when a transaction aborts/throws.
 */
export function createFakeTransactionalClient(
  collections: Map<string, SeedDocument[]>,
  uniqueSpecs: readonly UniqueKeySpec[] = [],
): { db: Db; client: MongoClient } {
  const db = createFakeDatabase(collections, uniqueSpecs);
  let txTail: Promise<void> = Promise.resolve();

  const fakeClient = {
    startSession() {
      return {
        async withTransaction(work: () => Promise<void>) {
          const prev = txTail;
          let release!: () => void;
          txTail = new Promise<void>((resolve) => {
            release = resolve;
          });

          await prev;
          const snapshot = cloneCollections(collections);
          try {
            await work();
          } catch (error) {
            // Roll back all collection mutations on abort.
            collections.clear();
            for (const [name, docs] of snapshot.entries()) {
              collections.set(name, docs);
            }
            throw error;
          } finally {
            release();
          }
        },
        async endSession() {
          return undefined;
        },
      };
    },
  };

  return { db, client: fakeClient as unknown as MongoClient };
}

export function createTestFixture(uniqueSpecs: readonly UniqueKeySpec[] = []): TestContext {
  const ids: TestContext["ids"] = {
    patientId: new ObjectId(),
    otherPatientId: new ObjectId(),
    doctorUserId: new ObjectId(),
    otherDoctorUserId: new ObjectId(),
    applicantDoctorUserId: new ObjectId(),
    adminUserId: new ObjectId(),
    doctorProfileId: new ObjectId(),
    otherDoctorProfileId: new ObjectId(),
    activeClinicId: new ObjectId(),
    secondClinicId: new ObjectId(),
    unassignedClinicId: new ObjectId(),
    inactiveClinicId: new ObjectId(),
    slotId: new ObjectId(),
    appointmentId: new ObjectId(),
  };
  const date = new Date(Date.UTC(2027, 0, 15, 0, 0, 0, 0));

  const users: SeedDocument[] = [
    { _id: ids.patientId, email: "patient@example.com", role: "patient", status: "active" },
    { _id: ids.otherPatientId, email: "other@example.com", role: "patient", status: "active" },
    { _id: ids.doctorUserId, email: "doctor@example.com", role: "operator", status: "active" },
    { _id: ids.otherDoctorUserId, email: "doctor2@example.com", role: "operator", status: "active" },
    { _id: ids.applicantDoctorUserId, email: "applicant@example.com", role: "operator", status: "active" },
    { _id: ids.adminUserId, email: "admin@example.com", role: "admin", status: "active" },
  ];
  const doctorProfiles: SeedDocument[] = [
    {
      _id: ids.doctorProfileId,
      userId: ids.doctorUserId,
      clinicIds: [ids.activeClinicId, ids.secondClinicId],
    },
    {
      _id: ids.otherDoctorProfileId,
      userId: ids.otherDoctorUserId,
      clinicIds: [ids.secondClinicId],
    },
  ];
  const clinics: SeedDocument[] = [
    { _id: ids.activeClinicId, isActive: true },
    { _id: ids.secondClinicId, isActive: true },
    { _id: ids.unassignedClinicId, isActive: true },
    { _id: ids.inactiveClinicId, isActive: false },
  ];
  const slots: SeedDocument[] = [
    {
      _id: ids.slotId,
      doctorId: ids.doctorProfileId,
      clinicId: ids.activeClinicId,
      date,
      startTime: "09:00",
      endTime: "09:30",
      consultationFee: 500,
      consultationMode: "online",
      status: "available",
    },
  ];
  const appointments: SeedDocument[] = [
    {
      _id: ids.appointmentId,
      patientId: ids.patientId,
      doctorId: ids.doctorProfileId,
      clinicId: ids.activeClinicId,
      slotId: ids.slotId,
      appointmentDate: date,
      startTime: "09:00",
      endTime: "09:30",
      consultationMode: "online",
      consultationFee: 500,
      status: "completed",
    },
  ];

  const collections = new Map<string, SeedDocument[]>([
    ["users", users],
    ["doctorProfiles", doctorProfiles],
    ["clinics", clinics],
    ["slots", slots],
    ["appointments", appointments],
  ]);

  return {
    db: createFakeDatabase(collections, uniqueSpecs),
    collections,
    date,
    ids,
  };
}

export async function expectCodedError(
  action: () => Promise<unknown>,
  name: string,
  code: string,
): Promise<void> {
  await assert.rejects(action, (error: unknown) => {
    assert.ok(error instanceof Error, "Expected an Error instance.");
    assert.equal(error.name, name);
    assert.equal((error as Error & { code?: unknown }).code, code);
    return true;
  });
}

function getBsonType(value: unknown): string {
  if (value === null) {
    return "null";
  }
  if (value instanceof ObjectId) {
    return "objectId";
  }
  if (value instanceof Date) {
    return "date";
  }
  if (Array.isArray(value)) {
    return "array";
  }
  if (typeof value === "boolean") {
    return "bool";
  }
  if (typeof value === "string") {
    return "string";
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return "double";
    }
    return Number.isInteger(value) ? "int" : "double";
  }
  if (typeof value === "object") {
    return "object";
  }
  return "undefined";
}

function matchesBsonType(value: unknown, expected: string | string[]): boolean {
  const candidates = Array.isArray(expected) ? expected : [expected];
  const actual = getBsonType(value);
  return candidates.some((candidate) => {
    if (candidate === "number") {
      return actual === "int" || actual === "double";
    }
    return candidate === actual;
  });
}

function itemKey(value: unknown): string {
  if (value instanceof ObjectId) {
    return `oid:${value.toHexString()}`;
  }
  if (value instanceof Date) {
    return `date:${value.getTime()}`;
  }
  return JSON.stringify(value);
}

/**
 * Lightweight offline evaluator for the MongoDB $jsonSchema keywords used by
 * CareSync's collection validators. Tests schema definitions without a live
 * MongoDB server; it is not a substitute for MongoDB integration testing.
 */
export function validateAgainstJsonSchema(
  schema: Record<string, unknown>,
  value: unknown,
  path = "$",
): string[] {
  const errors: string[] = [];

  if ("bsonType" in schema) {
    const bsonType = schema.bsonType as string | string[];
    if (!matchesBsonType(value, bsonType)) {
      errors.push(`${path}: expected bsonType ${JSON.stringify(bsonType)}, got ${getBsonType(value)}`);
      return errors;
    }
  }

  if (value === null) {
    if ("enum" in schema && !(schema.enum as unknown[]).includes(null)) {
      errors.push(`${path}: null is not in enum`);
    }
    return errors;
  }

  if ("enum" in schema && Array.isArray(schema.enum)) {
    if (!schema.enum.includes(value)) {
      errors.push(`${path}: value ${JSON.stringify(value)} is not in enum`);
    }
  }

  if (typeof value === "string") {
    if (typeof schema.minLength === "number" && value.length < schema.minLength) {
      errors.push(`${path}: length ${value.length} < minLength ${schema.minLength}`);
    }
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) {
      errors.push(`${path}: length ${value.length} > maxLength ${schema.maxLength}`);
    }
    if (typeof schema.pattern === "string" && !new RegExp(schema.pattern).test(value)) {
      errors.push(`${path}: does not match pattern ${schema.pattern}`);
    }
  }

  if (typeof value === "number") {
    if (typeof schema.minimum === "number") {
      if (schema.exclusiveMinimum === true ? value <= schema.minimum : value < schema.minimum) {
        errors.push(`${path}: value ${value} violates minimum ${schema.minimum}`);
      }
    }
    if (typeof schema.maximum === "number" && value > schema.maximum) {
      errors.push(`${path}: value ${value} exceeds maximum ${schema.maximum}`);
    }
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems) {
      errors.push(`${path}: array length ${value.length} < minItems ${schema.minItems}`);
    }
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) {
      errors.push(`${path}: array length ${value.length} > maxItems ${schema.maxItems}`);
    }
    if (schema.uniqueItems === true) {
      const seen = new Set<string>();
      for (const item of value) {
        const key = itemKey(item);
        if (seen.has(key)) {
          errors.push(`${path}: array items must be unique`);
          break;
        }
        seen.add(key);
      }
    }
    if (Array.isArray(schema.items)) {
      schema.items.forEach((itemSchema, index) => {
        if (index < value.length) {
          errors.push(
            ...validateAgainstJsonSchema(
              itemSchema as Record<string, unknown>,
              value[index],
              `${path}[${index}]`,
            ),
          );
        }
      });
    } else if (schema.items && typeof schema.items === "object") {
      value.forEach((item, index) => {
        errors.push(
          ...validateAgainstJsonSchema(
            schema.items as Record<string, unknown>,
            item,
            `${path}[${index}]`,
          ),
        );
      });
    }
  }

  if (typeof value === "object" && !Array.isArray(value) && !(value instanceof ObjectId) && !(value instanceof Date)) {
    const record = value as Record<string, unknown>;
    const properties = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
    const required = (schema.required ?? []) as string[];

    for (const reqField of required) {
      if (!(reqField in record) || record[reqField] === undefined) {
        errors.push(`${path}.${reqField}: required field is missing`);
      }
    }

    for (const [key, fieldValue] of Object.entries(record)) {
      if (fieldValue === undefined) {
        continue;
      }
      if (key in properties) {
        errors.push(...validateAgainstJsonSchema(properties[key]!, fieldValue, `${path}.${key}`));
      } else if (schema.additionalProperties === false) {
        errors.push(`${path}.${key}: additional property is not allowed`);
      }
    }
  }

  return errors;
}

export function validateCollectionValidator(
  validator: Document,
  document: Record<string, unknown>,
): string[] {
  const jsonSchema = validator.$jsonSchema as Record<string, unknown>;
  return validateAgainstJsonSchema(jsonSchema, document);
}
