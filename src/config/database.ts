import { MongoClient, type Db } from "mongodb";
import { env } from "./env.js";

const SERVER_SELECTION_TIMEOUT_MS = 10_000;

let client: MongoClient | null = null;
let database: Db | null = null;

/**
 * Connects to MongoDB Atlas once and reuses the same connection afterwards.
 */
export async function connectToDatabase(): Promise<Db> {
  if (database) {
    return database;
  }

  const mongoClient = new MongoClient(env.mongoUri, {
    appName: "caresync-server",
    serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MS,
  });

  try {
    await mongoClient.connect();
    const db = mongoClient.db(env.mongoDbName);
    await db.command({ ping: 1 });

    client = mongoClient;
    database = db;
    return db;
  } catch (error) {
    await mongoClient.close().catch(() => undefined);
    throw error;
  }
}

export function getDatabase(): Db | null {
  return database;
}

export function getMongoClient(): MongoClient | null {
  return client;
}

export async function isDatabaseConnected(): Promise<boolean> {
  if (!database) {
    return false;
  }

  try {
    await database.command({ ping: 1 });
    return true;
  } catch {
    return false;
  }
}

export async function closeDatabase(): Promise<void> {
  if (!client) {
    return;
  }

  await client.close();
  client = null;
  database = null;
}
