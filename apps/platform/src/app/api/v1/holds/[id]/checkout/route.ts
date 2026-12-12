import { randomBytes, createHash } from 'node:crypto';
import { z } from 'zod';
import { ApiError, callApi, errorResponse, json, rateLimit, readBody, siteKeyHash } from '@/lib/booking-api';

export const dynamic = 'force-dynamic';

const body = z.object({
  fullName: z.string().trim().min(1).max(200),
  email: z.string().trim().toLowerCase().email().max(320),
  phone: z.string().trim().max(40).optional(),
  policyVersion: z.number().int().positive(),
  note: z.string().trim().max(2000).optional(),
});

/**
 * POST /api/v1/holds/{id}/checkout — attach the customer and the accepted
 * policy version. Returns the status: confirmed / pending_approval, or
 * pending_payment when a deposit is due (confirmed only by a verified
 * payment, never by this request). Also returns the customer's manage token
 * once; PEACH stores only its hash.
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const keyHash = siteKeyHash(request);
    rateLimit(request, keyHash, 20);
    const { id } = await ctx.params;
    if (!z.string().uuid().safeParse(id).success) throw new ApiError(404, 'appointment_not_found');
    const b = await readBody(request, body);
    const manageToken = randomBytes(32).toString('base64url');
    const result = await callApi<Record<string, unknown>>('api_checkout', {
      p_key_hash: keyHash,
      p_appointment_id: id,
      p_full_name: b.fullName,
      p_email: b.email,
      p_phone: b.phone ?? null,
      p_policy_version: b.policyVersion,
      p_note: b.note ?? null,
      p_manage_token_hash: `\\x${createHash('sha256').update(manageToken).digest('hex')}`,
    });
    if (result.status === 'expired') throw new ApiError(410, 'hold_expired');
    return json({ ...result, manageToken });
  } catch (err) {
    return errorResponse(err);
  }
}
