import {
  type BinaryLike,
  randomBytes,
  type ScryptOptions,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";

const KEY_LENGTH = 32;
const COST = 16384;
const STORED_FORMAT = /^scrypt\$(\d+)\$([A-Za-z0-9_-]+)\$([A-Za-z0-9_-]+)$/;

const scryptAsync = promisify<
  BinaryLike,
  BinaryLike,
  number,
  ScryptOptions,
  Buffer
>(scrypt);

function derive(password: string, salt: Buffer, cost: number) {
  return scryptAsync(password, salt, KEY_LENGTH, { N: cost });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, COST);
  return `scrypt$${COST}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const match = STORED_FORMAT.exec(stored);
  if (!match) return false;
  const cost = Number(match[1]);
  if (cost < 2 || cost > COST || (cost & (cost - 1)) !== 0) return false;
  const expected = Buffer.from(String(match[3]), "base64url");
  const actual = await derive(
    password,
    Buffer.from(String(match[2]), "base64url"),
    cost,
  );
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export const absentUserHash = hashPassword("no such user");
