import { createHash, randomBytes } from 'node:crypto';

/**
 * Secret per-website keys (blueprint section 4). Only the SHA-256 hash is
 * stored; the key is shown once and set as an environment variable on the
 * site's Vercel project.
 */
const PREFIX = 'sk_site_';
const KEY_PATTERN = /^sk_site_[A-Za-z0-9_-]{43}$/;

export interface GeneratedSiteKey {
  key: string;
  /** Safe to display: identifies the key without revealing it. */
  displayPrefix: string;
  hash: Buffer;
}

export function generateSiteKey(): GeneratedSiteKey {
  const key = PREFIX + randomBytes(32).toString('base64url');
  return { key, displayPrefix: key.slice(0, PREFIX.length + 6), hash: hashSiteKey(key) };
}

export function isWellFormedSiteKey(value: string): boolean {
  return KEY_PATTERN.test(value);
}

export function hashSiteKey(key: string): Buffer {
  return createHash('sha256').update(key, 'utf8').digest();
}
