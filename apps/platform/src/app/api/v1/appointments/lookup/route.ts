import { z } from 'zod';
import { callApi, errorResponse, json, rateLimit, readBody, siteKeyHash } from '@/lib/booking-api';
import { manageTokenHash } from '@/lib/manage-token';

export const dynamic = 'force-dynamic';

/** POST /api/v1/appointments/lookup {token} — the customer's view of their booking. (POST keeps the token out of URLs and logs.) */
export async function POST(request: Request) {
  try {
    const keyHash = siteKeyHash(request);
    rateLimit(request, keyHash, 30);
    const { token } = await readBody(request, z.object({ token: z.string() }));
    return json(await callApi('api_get_appointment', { p_key_hash: keyHash, p_manage_token_hash: manageTokenHash(token) }));
  } catch (err) {
    return errorResponse(err);
  }
}
