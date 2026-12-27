import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const SCRYPT_ALGORITHM = "scrypt";
const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SALT_BYTES = 16;
const KEY_BYTES = 32;
const MAX_MEM_BYTES = 64 * 1024 * 1024;
const HEX_PATTERN = /^[0-9a-f]+$/i;

function deriveKey(
  password: string,
  salt: Buffer,
  cost: number,
  blockSize: number,
  parallelization: number,
  keyLength: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      keyLength,
      { N: cost, r: blockSize, p: parallelization, maxmem: MAX_MEM_BYTES },
      (error, derivedKey) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(derivedKey);
      },
    );
  });
}

/**
 * Hashes a plaintext password using Node's memory-hard `scrypt` KDF with a
 * cryptographically random 16-byte salt. Encoded output is 114 characters long
 * (fits within the User schema's `passwordHash` maxLength of 255).
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const derivedKey = await deriveKey(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P, KEY_BYTES);
  return `${SCRYPT_ALGORITHM}$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("hex")}$${derivedKey.toString("hex")}`;
}

/**
 * Verifies a plaintext password against a stored `scrypt` hash using
 * constant-time comparison. Returns false for malformed hashes instead of throwing.
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (typeof password !== "string" || typeof storedHash !== "string") {
    return false;
  }

  const parts = storedHash.split("$");
  if (parts.length !== 6) {
    return false;
  }

  const [algorithm, nStr, rStr, pStr, saltHex, hashHex] = parts;
  if (algorithm !== SCRYPT_ALGORITHM || !nStr || !rStr || !pStr || !saltHex || !hashHex) {
    return false;
  }

  const cost = Number(nStr);
  const blockSize = Number(rStr);
  const parallelization = Number(pStr);
  if (
    !Number.isInteger(cost) ||
    cost < 1024 ||
    !Number.isInteger(blockSize) ||
    blockSize < 1 ||
    !Number.isInteger(parallelization) ||
    parallelization < 1 ||
    !HEX_PATTERN.test(saltHex) ||
    !HEX_PATTERN.test(hashHex) ||
    saltHex.length % 2 !== 0 ||
    hashHex.length % 2 !== 0
  ) {
    return false;
  }

  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(hashHex, "hex");
  if (expected.length === 0 || salt.length === 0) {
    return false;
  }

  try {
    const actual = await deriveKey(password, salt, cost, blockSize, parallelization, expected.length);
    if (actual.length !== expected.length) {
      return false;
    }
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

let dummyHashPromise: Promise<string> | null = null;

/**
 * Lazily generated random scrypt hash used during login when an email does not
 * exist, reducing timing differences between unknown emails and wrong passwords.
 */
export function getDummyPasswordHash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword(randomBytes(32).toString("hex"));
  }
  return dummyHashPromise;
}
