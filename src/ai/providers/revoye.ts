// Revoye public API client, per docs/revoye-api-integration-skill.md.
// Adapted to MV3: we never hold a 10-minute `wait: true` request open in the
// service worker (it can be terminated). Jobs are submitted with `wait: false`
// and polled by id, so a restarted worker can resume from the stored job id.

export const REVOYE_DEFAULT_BASE_URL = 'https://api.revoye.com';
export const REVOYE_AUTO_MODEL = 'revoye/auto';

const QUICK_TIMEOUT_MS = 30_000;

export type RevoyeChannel = 'auto' | 'cloud' | 'desk';
export type RevoyeJobStatus = 'queued' | 'dispatched' | 'succeeded' | 'failed' | 'cancelled' | 'expired';
const TERMINAL: ReadonlySet<RevoyeJobStatus> = new Set(['succeeded', 'failed', 'cancelled', 'expired']);

export interface RevoyeJob {
  id: string;
  status: RevoyeJobStatus;
  response: string | null;
  provider: string | null;
  channel: 'cloud' | 'desk';
  conversation_ref: string | null;
  attempts: number;
  queue_ms: number | null;
  run_ms: number | null;
  created_at: string;
  finished_at: string | null;
  content_pruned_at: string | null;
  metadata: Record<string, unknown>;
  queue_position?: number;
  fallback_at?: string;
}

export interface RevoyeStatus {
  channels: {
    desk?: { available: boolean; devices?: { online: number } };
    cloud?: { available: boolean; providers?: Record<string, 'available' | 'unavailable'> };
  };
  quota: Partial<Record<'cloud' | 'desk', { used: number; limit: number | null; resets_at: string }>>;
  queue: { depth: number; oldest_queued_at: string | null };
}

export interface RevoyeModels {
  data: { id: string }[];
  _revoye?: { note?: string };
}

/** Codes where sending the same request again (same Idempotency-Key) can succeed. */
const RETRYABLE_CODES = new Set(['RATE_LIMITED', 'NO_DEVICE_ONLINE', 'NO_AGENT_AVAILABLE', 'INTERNAL_ERROR', 'NETWORK_ERROR']);

export class RevoyeError extends Error {
  readonly code: string;
  readonly status: number;
  readonly requestId: string | null;
  readonly details: Record<string, unknown> | null;
  readonly retryAfterSec: number | null;

  constructor(init: {
    code?: string;
    message?: string;
    status?: number;
    requestId?: string | null;
    details?: Record<string, unknown> | null;
    retryAfterSec?: number | null;
  }) {
    super(init.message ?? init.code ?? 'Revoye request failed');
    this.name = 'RevoyeError';
    this.code = init.code ?? 'NETWORK_ERROR';
    this.status = init.status ?? 0;
    this.requestId = init.requestId ?? null;
    this.details = init.details ?? null;
    this.retryAfterSec = init.retryAfterSec ?? null;
  }

  get retryable(): boolean {
    return RETRYABLE_CODES.has(this.code);
  }
}

export interface SubmitBody {
  prompt: string;
  channel?: RevoyeChannel;
  provider?: string | null;
  timeout_ms?: number;
  deadline_ms?: number;
  priority?: number;
  metadata?: Record<string, string>;
}

type FetchLike = typeof fetch;

export class RevoyeClient {
  private readonly baseUrl: string;

  constructor(
    private readonly apiKey: string,
    baseUrl: string = REVOYE_DEFAULT_BASE_URL,
    private readonly fetchImpl: FetchLike = (...args) => fetch(...args),
    private readonly sleepImpl: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {
    if (!apiKey) throw new RevoyeError({ code: 'UNAUTHORIZED', message: 'Revoye API key is missing' });
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  private async request<T>(method: string, path: string, opts: { body?: unknown; idempotencyKey?: string } = {}): Promise<T> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.apiKey}` };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;

    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: AbortSignal.timeout(QUICK_TIMEOUT_MS),
      });
    } catch (cause) {
      const timedOut = cause instanceof Error && cause.name === 'TimeoutError';
      throw new RevoyeError({ code: 'NETWORK_ERROR', message: timedOut ? 'Revoye request timed out' : 'Could not reach Revoye' });
    }

    const requestId = res.headers.get('x-request-id');
    const payload: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const error = ((payload as { error?: Record<string, unknown> } | null)?.error ?? {}) as {
        code?: string;
        message?: string;
        request_id?: string;
        details?: Record<string, unknown>;
      };
      const retryAfter = Number(res.headers.get('retry-after')) || null;
      throw new RevoyeError({
        code: error.code ?? (res.status >= 500 ? 'INTERNAL_ERROR' : `HTTP_${res.status}`),
        message: error.message,
        status: res.status,
        requestId: error.request_id ?? requestId,
        details: error.details ?? null,
        retryAfterSec: retryAfter,
      });
    }
    return payload as T;
  }

  /** POST with bounded, jittered backoff. Safe because the idempotency key is fixed. */
  private async postWithRetry<T>(path: string, body: unknown, idempotencyKey: string, attempts = 4): Promise<T> {
    let delayMs = 2_000;
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.request<T>('POST', path, { body, idempotencyKey });
      } catch (err) {
        if (!(err instanceof RevoyeError) || !err.retryable || attempt >= attempts) throw err;
        const wait = err.retryAfterSec ? err.retryAfterSec * 1000 : delayMs;
        await this.sleepImpl(wait + Math.random() * 1000);
        delayMs = Math.min(delayMs * 2, 60_000);
      }
    }
  }

  /** Queue a completion and return at once (202, or 200 when the key matched an existing job). */
  submit(body: SubmitBody, idempotencyKey: string): Promise<RevoyeJob> {
    return this.postWithRetry<RevoyeJob>('/v1/completions', { ...body, wait: false }, idempotencyKey);
  }

  getJob(id: string): Promise<RevoyeJob> {
    return this.request<RevoyeJob>('GET', `/v1/completions/${encodeURIComponent(id)}`);
  }

  /** Cancelling a finished job is a no-op, not an error. */
  cancelJob(id: string): Promise<RevoyeJob> {
    return this.request<RevoyeJob>('DELETE', `/v1/completions/${encodeURIComponent(id)}`);
  }

  listModels(): Promise<RevoyeModels> {
    return this.request<RevoyeModels>('GET', '/v1/models');
  }

  status(): Promise<RevoyeStatus> {
    return this.request<RevoyeStatus>('GET', '/v1/status');
  }

  /**
   * Poll a job until it settles. Network blips and read rate limits are
   * tolerated; the job keeps running on Revoye's side regardless.
   */
  async waitForJob(
    id: string,
    { deadlineAt, onPoll }: { deadlineAt: number; onPoll?: (job: RevoyeJob) => Promise<void> | void },
  ): Promise<RevoyeJob> {
    let interval = 3_000;
    for (;;) {
      let job: RevoyeJob | null = null;
      try {
        job = await this.getJob(id);
      } catch (err) {
        if (!(err instanceof RevoyeError) || !err.retryable) throw err;
        if (err.retryAfterSec) interval = Math.max(interval, err.retryAfterSec * 1000);
      }
      if (job) {
        await onPoll?.(job);
        if (TERMINAL.has(job.status)) return job;
      }
      if (Date.now() >= deadlineAt) {
        throw new RevoyeError({ code: 'JOB_TIMEOUT', message: `Revoye job ${id} is still running`, details: { job_id: id } });
      }
      await this.sleepImpl(interval);
      interval = Math.min(Math.round(interval * 1.5), 15_000);
    }
  }
}

/** Turn a settled job into its text, or a typed error. */
export function jobResult(job: RevoyeJob): string {
  if (job.status === 'succeeded') {
    if (job.response !== null) return job.response;
    throw new RevoyeError({ code: 'CONTENT_PRUNED', message: 'Revoye removed the response text under its retention setting' });
  }
  // A terminal "expired" job is over (JOB_EXPIRED → retried as a new job). Only a deadline hit
  // while polling a still-running job means JOB_TIMEOUT (keep polling, never resubmit).
  const code = job.status === 'cancelled' ? 'JOB_CANCELLED' : job.status === 'expired' ? 'JOB_EXPIRED' : 'JOB_FAILED';
  throw new RevoyeError({ code, message: `Revoye job ${job.status}`, details: { attempts: job.attempts } });
}

/** `revoye/auto` means "let Revoye choose": send no provider constraint. */
export function providerForModel(model: string | undefined): string | null {
  if (!model || model === REVOYE_AUTO_MODEL) return null;
  return model;
}
