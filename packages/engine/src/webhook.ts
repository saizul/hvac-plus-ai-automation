import { createHmac, timingSafeEqual } from 'node:crypto';

/** Sign a webhook body: hex HMAC-SHA256 over `${timestamp}.${body}`. */
export function sign(secret: string, timestamp: number, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

export type VerifyResult = { ok: true } | { ok: false; reason: 'missing' | 'stale' | 'bad_signature' };

/** Verify signature and reject replays older than `toleranceSec` (default 5 minutes). */
export function verifyWebhook(
  secret: string,
  body: string,
  signature: string | undefined,
  timestamp: number | undefined,
  nowMs: number,
  toleranceSec = 300,
): VerifyResult {
  if (!signature || !timestamp) return { ok: false, reason: 'missing' };
  if (Math.abs(nowMs / 1000 - timestamp) > toleranceSec) return { ok: false, reason: 'stale' };
  const want = Buffer.from(sign(secret, timestamp, body), 'hex');
  const got = Buffer.from(signature, 'hex');
  if (want.length !== got.length || !timingSafeEqual(want, got)) return { ok: false, reason: 'bad_signature' };
  return { ok: true };
}
