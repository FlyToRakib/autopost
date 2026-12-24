export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Uniform random integer in [min, max]. */
export function randomBetween(min: number, max: number): number {
  return Math.floor(min + Math.random() * (max - min + 1));
}

/** Serialises async work per key: one holder at a time, FIFO. */
export class KeyedMutex {
  private tails = new Map<string, Promise<void>>();

  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => (release = resolve));
    const tail = previous.then(() => current);
    this.tails.set(key, tail);
    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }

  isBusy(key: string): boolean {
    return this.tails.has(key);
  }
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

/**
 * Keep the MV3 service worker alive while `fn` runs: an extension API call
 * every 20 s resets Chrome's 30 s idle timer during long AI/Facebook work.
 */
export async function keepAlive<T>(fn: () => Promise<T>): Promise<T> {
  const ping = () => {
    const rt = (globalThis as { chrome?: { runtime?: { getPlatformInfo?: () => Promise<unknown> } } }).chrome?.runtime;
    void rt?.getPlatformInfo?.()?.catch?.(() => undefined);
  };
  const timer = setInterval(ping, 20_000);
  try {
    return await fn();
  } finally {
    clearInterval(timer);
  }
}
