// A token-bucket rate limiter shared by a cluster of API clients, written only
// against the injected `SimEnv`. The limiter node owns the buckets and reads
// time from `env.now()`; clients carry their own, deliberately skewed, clocks.

import type { SimEnv, TimerHandle } from "@sx4im/chronos-core";

export type LimiterMessage =
  | { type: "REQUEST"; key: string; reqId: number; clientTime: number }
  | { type: "DECISION"; key: string; reqId: number; allowed: boolean };

/**
 * Classic token bucket: holds at most `capacity` tokens and refills at
 * `refillPerSec`. Starts full. Pure: the caller passes the time in.
 */
export class TokenBucket {
  tokens: number;
  private lastRefill: number;

  constructor(
    readonly capacity: number,
    readonly refillPerSec: number,
    now: number,
  ) {
    this.tokens = capacity;
    this.lastRefill = now;
  }

  /** Spend one token at `now` if one is available. */
  tryTake(now: number): boolean {
    this.refill(now);
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }

  private refill(now: number): void {
    // Time only moves forward for the bucket: a reading from the past adds
    // nothing rather than rewinding `lastRefill` and paying for the same
    // interval twice.
    if (now <= this.lastRefill) return;
    const earned = ((now - this.lastRefill) * this.refillPerSec) / 1000;
    this.tokens = Math.min(this.capacity, this.tokens + earned);
    this.lastRefill = now;
  }
}

export interface RateLimiterOptions {
  capacity: number;
  refillPerSec: number;
  /**
   * Seeded-in bug, off by default: refill from the timestamp the *client* put
   * on its request instead of the limiter's own clock. Clients' clocks are
   * skewed, so a client running ahead mints tokens that real time never paid
   * for. The tests turn it on to show Chronos catching it.
   */
  trustClientClock?: boolean;
}

/** One admitted request, timed by the limiter's own clock. */
export interface Admission {
  key: string;
  from: string;
  reqId: number;
  at: number;
}

/**
 * The limiter node. One bucket per key. Answers are cached per (client,
 * reqId), so a retried or duplicated request gets the same answer and never
 * spends a second token.
 */
export class RateLimiter {
  readonly admissions: Admission[] = [];
  readonly buckets = new Map<string, TokenBucket>();
  private readonly decisions = new Map<string, boolean>();

  constructor(
    public readonly env: SimEnv,
    private readonly opts: RateLimiterOptions,
  ) {
    this.env.net.onReceive((from, msg) => {
      const m = msg as LimiterMessage;
      if (m?.type === "REQUEST") this.onRequest(from, m);
    });
  }

  private onRequest(from: string, m: Extract<LimiterMessage, { type: "REQUEST" }>): void {
    const id = `${from}#${m.reqId}`;
    let allowed = this.decisions.get(id);
    if (allowed === undefined) {
      const now = this.env.now();
      const clock = this.opts.trustClientClock === true ? m.clientTime : now;
      allowed = this.bucket(m.key, clock).tryTake(clock);
      this.decisions.set(id, allowed);
      if (allowed) this.admissions.push({ key: m.key, from, reqId: m.reqId, at: now });
    }
    this.env.net.send(from, { type: "DECISION", key: m.key, reqId: m.reqId, allowed });
  }

  private bucket(key: string, now: number): TokenBucket {
    let b = this.buckets.get(key);
    if (b === undefined) {
      b = new TokenBucket(this.opts.capacity, this.opts.refillPerSec, now);
      this.buckets.set(key, b);
    }
    return b;
  }
}

export interface ClientOptions {
  key: string;
  /** How many distinct requests this client makes before it stops. */
  requests: number;
  /** Gap between requests, drawn uniformly from [minGapMs, maxGapMs]. */
  minGapMs: number;
  maxGapMs: number;
  /** Fixed offset of this client's clock from true (virtual) time. */
  skewMs: number;
  /** Resend an unanswered request (same reqId) after this long. */
  retryMs: number;
  maxRetries: number;
}

/** An API client that calls through the shared limiter before doing work. */
export class RateLimitedClient {
  allowed = 0;
  denied = 0;
  private nextReqId = 1;
  private sent = 0;
  private readonly pending = new Map<number, { retries: number; timer: TimerHandle }>();

  constructor(
    public readonly env: SimEnv,
    public readonly limiterId: string,
    private readonly opts: ClientOptions,
  ) {
    this.env.net.onReceive((from, msg) => {
      const m = msg as LimiterMessage;
      if (from !== this.limiterId || m?.type !== "DECISION") return;
      const p = this.pending.get(m.reqId);
      if (p === undefined) return; // duplicate answer
      p.timer.cancel();
      this.pending.delete(m.reqId);
      if (m.allowed) this.allowed++;
      else this.denied++;
    });
  }

  /** The client's own wall clock: true time plus its fixed skew. */
  localTime(): number {
    return this.env.now() + this.opts.skewMs;
  }

  start(): void {
    this.env.setTimeout(() => this.next(), this.gap());
  }

  private gap(): number {
    const { minGapMs, maxGapMs } = this.opts;
    return minGapMs + Math.floor(this.env.random() * (maxGapMs - minGapMs + 1));
  }

  private next(): void {
    if (this.sent >= this.opts.requests) return;
    this.sent++;
    this.send(this.nextReqId++, 0);
    this.env.setTimeout(() => this.next(), this.gap());
  }

  private send(reqId: number, retries: number): void {
    this.env.net.send(this.limiterId, {
      type: "REQUEST",
      key: this.opts.key,
      reqId,
      clientTime: this.localTime(),
    });
    const timer = this.env.setTimeout(() => {
      if (!this.pending.has(reqId)) return;
      if (retries >= this.opts.maxRetries) {
        this.pending.delete(reqId);
        return;
      }
      this.send(reqId, retries + 1);
    }, this.opts.retryMs);
    this.pending.set(reqId, { retries, timer });
  }
}
