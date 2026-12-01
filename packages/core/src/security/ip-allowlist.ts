/**
 * Admin IP allowlist (blueprint section 6). Exact IPv4/IPv6 addresses and
 * IPv4 CIDR ranges. Fails closed in production: no allowlist configured means
 * nobody gets in.
 */
export function isIpAllowed(ip: string | null, allowlist: string | undefined, production: boolean): boolean {
  const entries = (allowlist ?? '').split(',').map((e) => e.trim()).filter(Boolean);
  if (entries.length === 0) return !production;
  if (!ip) return false;
  const candidate = ip.trim().toLowerCase();
  return entries.some((entry) => (entry.includes('/') ? inIpv4Cidr(candidate, entry) : entry.toLowerCase() === candidate));
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

function inIpv4Cidr(ip: string, cidr: string): boolean {
  const [base, bitsText] = cidr.split('/');
  const bits = Number(bitsText);
  const ipInt = ipv4ToInt(ip);
  const baseInt = base ? ipv4ToInt(base) : null;
  if (ipInt === null || baseInt === null || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  const blockSize = 2 ** (32 - bits);
  return Math.floor(ipInt / blockSize) === Math.floor(baseInt / blockSize);
}

/** Client IP as set by Vercel's edge (it overwrites any client-supplied value). */
export function clientIpFromHeaders(headers: Headers): string | null {
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0]?.trim() || null;
  return headers.get('x-real-ip');
}
