import { createHash, randomBytes } from 'node:crypto';

/** Owner invitations are valid for 7 days (the database allows 1 hour to 14 days). */
export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface InvitationToken {
  /** Goes in the link sent to the invitee, once. Never stored or logged. */
  token: string;
  /** SHA-256 of the token: the only form the database keeps. */
  hash: Buffer;
}

/** 256 bits from the OS CSPRNG, base64url encoded (43 characters). */
export function generateInvitationToken(): InvitationToken {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashInvitationToken(token) };
}

export function isWellFormedInvitationToken(token: unknown): token is string {
  return typeof token === 'string' && TOKEN_PATTERN.test(token);
}

export function hashInvitationToken(token: string): Buffer {
  if (!isWellFormedInvitationToken(token)) throw new Error('Malformed invitation token');
  return createHash('sha256').update(token, 'utf8').digest();
}

/** Postgres bytea literal for passing a hash through PostgREST RPC calls. */
export function toByteaHex(bytes: Buffer): string {
  return `\\x${bytes.toString('hex')}`;
}

export function invitationExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + INVITATION_TTL_MS);
}

/**
 * The token travels in the URL fragment, which browsers never send to the
 * server, so it stays out of request logs, proxies and Referer headers.
 */
export function invitationLink(hubUrl: string, token: string): string {
  const base = new URL(hubUrl);
  base.pathname = '/invite';
  base.search = '';
  base.hash = `t=${token}`;
  return base.toString();
}
