/** Error classes an integration adapter can raise. */
export type ErrorKind = 'transient' | 'permanent' | 'uncertain';

export class IntegrationError extends Error {
  constructor(
    message: string,
    readonly kind: ErrorKind,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'IntegrationError';
  }
}

/** Map an HTTP status to a retry class. 429/5xx retry; 4xx auth and validation do not. */
export function classifyStatus(status: number): ErrorKind {
  if (status === 429 || status === 408 || status >= 500) return 'transient';
  return 'permanent';
}

export function classify(err: unknown): ErrorKind {
  if (err instanceof IntegrationError) return err.kind;
  return 'transient';
}

export interface RetryPolicy {
  /** Delay before each retry, in seconds. Length = max retries. */
  delays: number[];
}

export const defaultPolicy: RetryPolicy = { delays: [30, 120, 300] };

export type RetryDecision =
  | { action: 'retry'; attempt: number; delaySeconds: number }
  | { action: 'dead_letter'; reason: string }
  | { action: 'reconcile' };

/**
 * attempt = number of attempts already made (1 after the first failure).
 * Permanent errors go straight to the dead-letter queue; uncertain outcomes
 * (e.g. timeout after the request was sent) are reconciled before any retry.
 */
export function decide(err: unknown, attempt: number, policy: RetryPolicy = defaultPolicy): RetryDecision {
  const kind = classify(err);
  if (kind === 'permanent') return { action: 'dead_letter', reason: `permanent error: ${(err as Error).message}` };
  if (kind === 'uncertain') return { action: 'reconcile' };
  if (attempt > policy.delays.length) return { action: 'dead_letter', reason: `retries exhausted after ${attempt} attempts` };
  return { action: 'retry', attempt: attempt + 1, delaySeconds: policy.delays[attempt - 1]! };
}
