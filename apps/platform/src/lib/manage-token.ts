import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ApiError } from '@/lib/booking-api';

export const manageTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export function manageTokenHash(token: string): string {
  if (!manageTokenSchema.safeParse(token).success) throw new ApiError(404, 'appointment_not_found');
  return `\\x${createHash('sha256').update(token).digest('hex')}`;
}
