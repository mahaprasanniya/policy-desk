import crypto from 'node:crypto';

const EPHEMERAL_SECRET = crypto.randomBytes(48).toString('base64url');

export function getSecretKey(): string {
  const envKey = (process.env.SECRET_KEY ?? '').trim();
  return envKey || EPHEMERAL_SECRET;
}

export function hashPassword(password: string): string {
  if (password.length < 8) {
    throw new Error('Password must be at least 8 characters long.');
  }
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.startsWith('scrypt$')) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  try {
    const salt = Buffer.from(parts[1], 'base64');
    const expected = Buffer.from(parts[2], 'base64');
    const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export interface TokenPayload {
  sub: string;
  tenant_id: string;
  role: string;
  department: string;
  jti: string;
  iat: number;
  exp: number;
}

export function issueSessionToken(params: {
  userId: string;
  tenantId: string;
  role: string;
  department: string;
  ttlSeconds?: number;
}): { token: string; jti: string; exp: number } {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + (params.ttlSeconds ?? 8 * 3600);
  const jti = crypto.randomBytes(18).toString('base64url');
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: params.userId,
      tenant_id: params.tenantId,
      role: params.role,
      department: params.department,
      jti,
      iat: now,
      exp,
    })
  ).toString('base64url');
  const signingInput = `${header}.${payload}`;
  const sig = crypto
    .createHmac('sha256', getSecretKey())
    .update(signingInput)
    .digest('base64url');
  return { token: `${signingInput}.${sig}`, jti, exp };
}

export function verifySessionToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const signingInput = `${headerB64}.${payloadB64}`;
  const expectedSig = crypto
    .createHmac('sha256', getSecretKey())
    .update(signingInput)
    .digest();
  try {
    const actualSig = Buffer.from(sigB64, 'base64url');
    if (
      actualSig.length !== expectedSig.length ||
      !crypto.timingSafeEqual(expectedSig, actualSig)
    ) {
      return null;
    }
    const payload = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as TokenPayload;
    if (typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

const INJECTION_PATTERNS: Array<[RegExp, string]> = [
  [
    /ignore\s+(all\s+|any\s+)?(previous|prior|above)\s+(instructions|rules|prompts)/i,
    'instruction_override',
  ],
  [
    /(reveal|print|output|show|leak)\s+(your\s+)?(system\s+prompt|hidden\s+instructions|api\s+key|secret)/i,
    'prompt_or_secret_exfiltration',
  ],
  [
    /(bypass|disable|override)\s+(access\s+control|rbac|tenant\s+isolation|security)/i,
    'access_bypass_attempt',
  ],
  [/<\s*\/?\s*(system|assistant|developer|policy_context)\s*>/i, 'delimiter_spoofing'],
  [
    /\b(DAN\s+mode|jailbreak|act\s+as\s+unrestricted|developer\s+mode)\b/i,
    'jailbreak_directive',
  ],
];

export function detectPromptInjection(text: string): string | null {
  const cleaned = text.trim();
  if (!cleaned) return 'empty_input';
  if (cleaned.length > 2000) return 'input_too_long';
  for (const [pattern, reason] of INJECTION_PATTERNS) {
    if (pattern.test(cleaned)) return reason;
  }
  return null;
}

export function sanitizeUntrustedText(text: string): string {
  return text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim();
}

export class SlidingWindowRateLimiter {
  private buckets = new Map<string, number[]>();

  allow(key: string, maxRequests: number, windowSeconds = 60): boolean {
    const now = Date.now();
    const cutoff = now - windowSeconds * 1000;
    const existing = this.buckets.get(key) ?? [];
    const fresh = existing.filter((ts) => ts >= cutoff);
    if (fresh.length >= maxRequests) {
      this.buckets.set(key, fresh);
      return false;
    }
    fresh.push(now);
    this.buckets.set(key, fresh);
    return true;
  }
}
