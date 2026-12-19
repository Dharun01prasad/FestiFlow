/**
 * Accounts: password hashing and the account records in the KV store.
 *
 * KV layout (all lead-owned):
 *   user/{userId}                      UserRecord
 *   email/{role}:{email}               userId (unique per role, claimed with putIfAbsent)
 *   org/{orgId}                        OrgRecord
 *   orgevents#{orgId}/{eventId}        { eventId }
 *   orgvendors#{orgId}/{userId}        { userId }
 *   eventorg/{eventId}                 orgId
 *   eventindex/{eventId}               EventSummary (public listing)
 *   signin-fail/{role}:{email}         failed attempts, expires after the cool-down
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import type { AccountRole, IsoUtc } from '@festiflow/contracts';

const N = 16384, R = 8, P = 1, KEYLEN = 32;

function scrypt(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password.normalize('NFKC'), salt, KEYLEN, { N, r: R, p: P, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/** scrypt$N$r$p$salt$hash, base64url. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt);
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

const DUMMY = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

/** Constant-time check. With no stored hash it still does the work, so timing does not reveal unknown emails. */
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const parts = (stored ?? DUMMY).split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[4]!, 'base64url');
  const expected = Buffer.from(parts[5]!, 'base64url');
  const key = await scrypt(password, salt);
  return stored !== null && key.length === expected.length && timingSafeEqual(key, expected);
}

export interface UserRecord {
  id: string;
  role: AccountRole;
  name: string;
  email: string;
  passwordHash: string;
  orgId: string | null;
  eventId: string | null;
  stallId: string | null;
  createdAt: IsoUtc;
  /** Set when an organiser removes a vendor; their sessions stop working. */
  removedAt: IsoUtc | null;
  lastSeenAt: IsoUtc | null;
  demo: boolean;
}

export interface OrgRecord { id: string; name: string; ownerUserId: string; createdAt: IsoUtc; demo: boolean }

export const newId = (prefix: string) => `${prefix}_${randomBytes(9).toString('base64url')}`;
export const emailKey = (role: AccountRole, email: string) => `${role}:${email}`;
