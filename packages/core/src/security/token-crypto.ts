import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Application-level encryption for payment provider OAuth tokens
 * (blueprint section 5, "Credentials"). AES-256-GCM with versioned keys so
 * keys can be rotated: each ciphertext records the key version used.
 *
 * Format: [1 byte format=1][2 bytes key version][12 bytes IV][16 bytes tag][ciphertext]
 *
 * Keys come from the environment, e.g. PEACH_TOKEN_KEYS="1:<base64 32 bytes>,2:<base64>"
 * and PEACH_TOKEN_KEY_CURRENT=2. Only the platform app's server has them.
 */

const FORMAT = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = 1 + 2 + IV_BYTES + TAG_BYTES;

export interface Keyring {
  current: number;
  keys: ReadonlyMap<number, Buffer>;
}

export function parseKeyring(keysEnv: string | undefined, currentEnv: string | undefined): Keyring {
  if (!keysEnv || !currentEnv) throw new Error('Token encryption keys are not configured');
  const keys = new Map<number, Buffer>();
  for (const entry of keysEnv.split(',')) {
    const [versionText, material] = entry.trim().split(':');
    const version = Number(versionText);
    if (!Number.isInteger(version) || version < 1 || version > 65535 || !material) {
      throw new Error('Malformed token key entry');
    }
    const key = Buffer.from(material, 'base64');
    if (key.length !== 32) throw new Error(`Token key ${version} must be 32 bytes`);
    keys.set(version, key);
  }
  const current = Number(currentEnv);
  if (!keys.has(current)) throw new Error('Current token key version is not in the keyring');
  return { current, keys };
}

/**
 * `context` binds the ciphertext to its owner (e.g. "integration:<id>:access")
 * as additional authenticated data, so a ciphertext copied to another row
 * fails to decrypt.
 */
export function encryptToken(keyring: Keyring, plaintext: string, context: string): Buffer {
  const key = keyring.keys.get(keyring.current);
  if (!key) throw new Error('Current token key missing');
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const header = Buffer.alloc(3);
  header.writeUInt8(FORMAT, 0);
  header.writeUInt16BE(keyring.current, 1);
  return Buffer.concat([header, iv, cipher.getAuthTag(), body]);
}

export function decryptToken(keyring: Keyring, payload: Buffer, context: string): string {
  if (payload.length <= HEADER_BYTES || payload.readUInt8(0) !== FORMAT) {
    throw new Error('Unrecognised token ciphertext');
  }
  const version = payload.readUInt16BE(1);
  const key = keyring.keys.get(version);
  if (!key) throw new Error(`Token key version ${version} is not available`);
  const iv = payload.subarray(3, 3 + IV_BYTES);
  const tag = payload.subarray(3 + IV_BYTES, HEADER_BYTES);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(context, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(payload.subarray(HEADER_BYTES)), decipher.final()]).toString('utf8');
}

export function keyVersionOf(payload: Buffer): number {
  return payload.readUInt16BE(1);
}

/** True when a ciphertext should be re-encrypted with the current key. */
export function needsRotation(keyring: Keyring, payload: Buffer): boolean {
  return keyVersionOf(payload) !== keyring.current;
}
