// Typed provider errors shared by every AI provider and the router.

export type AiErrorCode =
  | 'NOT_CONFIGURED'
  | 'NOT_ENABLED'
  | 'NOT_LOGGED_IN'
  | 'UI_CHANGED'
  | 'SEND_FAILED'
  | 'TIMEOUT'
  | 'AUTH'
  | 'QUOTA'
  | 'RATE_LIMITED'
  | 'UNAVAILABLE'
  | 'JOB_FAILED'
  | 'JOB_PENDING'
  | 'BAD_REQUEST'
  /** The model declined for safety/policy reasons (not retryable for this item). */
  | 'REFUSED';

export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
    readonly retryable: boolean,
    /** Do not retry before this time (epoch ms). */
    readonly retryAt?: number,
    /** Revoye job still running (JOB_PENDING): keep polling this id. */
    readonly jobId?: string,
  ) {
    super(message);
    this.name = 'AiError';
  }
}
