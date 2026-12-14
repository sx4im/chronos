// A lease-based distributed lock (Redlock / etcd-lease style) written only
// against the injected `SimEnv`: virtual time, seeded randomness, virtual
// timers and the simulated network. No `Date.now`, no `Math.random`, no real
// timers, so every run is reproducible from its seed.

import type { SimEnv, TimerHandle } from "@sx4im/chronos-core";

export type LockMessage =
  | { type: "ACQUIRE"; resource: string; reqId: number; ttl: number }
  | { type: "RENEW"; resource: string; reqId: number; leaseId: number; ttl: number }
  | { type: "RELEASE"; resource: string; leaseId: number }
  | { type: "GRANTED"; resource: string; reqId: number; leaseId: number; ttl: number }
  | { type: "RENEWED"; resource: string; reqId: number; leaseId: number; ttl: number }
  | { type: "DENIED"; resource: string; reqId: number }
  | { type: "LOST"; resource: string; reqId: number; leaseId: number };

/** One lease as the coordinator granted it. `expiresAt` moves forward on each
 *  accepted renewal; `endedAt` is set when the lease is released or replaced. */
export interface GrantRecord {
  resource: string;
  holder: string;
  /** Monotonic per coordinator, so it doubles as a fencing token. */
  leaseId: number;
  grantedAt: number;
  expiresAt: number;
  endedAt: number | null;
}

/**
 * Grants at most one unexpired lease per resource. A lease expires at
 * `env.now() + ttl` in virtual time unless the holder renews it first; a renewal
 * that arrives after expiry is refused with `LOST`, never resurrected.
 *
 * The coordinator's lease table models durable storage (as in etcd or a
 * database): it survives a crash/restart of the coordinator node.
 */
export class LockCoordinator {
  readonly grants: GrantRecord[] = [];
  lateRenewalsRejected = 0;
  private readonly active = new Map<string, GrantRecord>();
  private nextLeaseId = 1;

  constructor(public readonly env: SimEnv) {
    this.env.net.onReceive((from, msg) => this.onMessage(from, msg as LockMessage));
  }

  /** The lease that is unexpired right now, if any. */
  current(resource: string): GrantRecord | null {
    const lease = this.active.get(resource);
    return lease !== undefined && this.env.now() < lease.expiresAt ? lease : null;
  }

  private onMessage(from: string, m: LockMessage): void {
    const now = this.env.now();
    if (m.type === "ACQUIRE") {
      const held = this.current(m.resource);
      if (held !== null && held.holder !== from) {
        this.env.net.send(from, { type: "DENIED", resource: m.resource, reqId: m.reqId });
        return;
      }
      if (held !== null) {
        // The holder asked again (a retry or a duplicate still in flight).
        // Never replace its lease: a replacement would let the old leaseId be
        // released while the client still trusts it. Extend it instead, so the
        // client's new deadline (send time + ttl) stays inside expiresAt.
        held.expiresAt = Math.max(held.expiresAt, now + m.ttl);
        this.env.net.send(from, {
          type: "GRANTED",
          resource: m.resource,
          reqId: m.reqId,
          leaseId: held.leaseId,
          ttl: m.ttl,
        });
        return;
      }
      // Free or expired: issue a new lease with the next fencing token.
      this.end(m.resource, now);
      const lease: GrantRecord = {
        resource: m.resource,
        holder: from,
        leaseId: this.nextLeaseId++,
        grantedAt: now,
        expiresAt: now + m.ttl,
        endedAt: null,
      };
      this.active.set(m.resource, lease);
      this.grants.push(lease);
      this.env.net.send(from, {
        type: "GRANTED",
        resource: m.resource,
        reqId: m.reqId,
        leaseId: lease.leaseId,
        ttl: m.ttl,
      });
    } else if (m.type === "RENEW") {
      const held = this.current(m.resource);
      if (held === null || held.leaseId !== m.leaseId || held.holder !== from) {
        this.lateRenewalsRejected++;
        this.env.net.send(from, {
          type: "LOST",
          resource: m.resource,
          reqId: m.reqId,
          leaseId: m.leaseId,
        });
        return;
      }
      held.expiresAt = Math.max(held.expiresAt, now + m.ttl);
      this.env.net.send(from, {
        type: "RENEWED",
        resource: m.resource,
        reqId: m.reqId,
        leaseId: m.leaseId,
        ttl: m.ttl,
      });
    } else if (m.type === "RELEASE") {
      const lease = this.active.get(m.resource);
      if (lease !== undefined && lease.leaseId === m.leaseId && lease.holder === from) {
        this.end(m.resource, now);
      }
    }
  }

  private end(resource: string, now: number): void {
    const lease = this.active.get(resource);
    if (lease === undefined) return;
    lease.endedAt = Math.min(now, lease.expiresAt);
    this.active.delete(resource);
  }
}

export interface LockClientOptions {
  resource: string;
  ttl: number;
  /** How long the client keeps the lock once it has it (renewing as needed). */
  holdMs: number;
  /** How many times the client takes and releases the lock before it stops. */
  rounds: number;
  /** Give up after this many acquire attempts so every run drains. */
  maxAttempts: number;
  /**
   * Seeded-in bug, off by default. When true the client times its lease from
   * the moment the reply *arrives* instead of the moment its request was
   * *sent*. Under network delay the client then believes it holds the lock
   * after the coordinator has already expired it. The tests turn it on to show
   * Chronos catching the violation.
   */
  trustReplyArrival?: boolean;
}

interface HeldLease {
  leaseId: number;
  /** Local belief: the client treats the lock as held while `now < deadline`. */
  deadline: number;
  acquiredAt: number;
}

/**
 * Competes for one resource. The client's own view of its lease is
 * conservative: the deadline is the time it *sent* the request plus the TTL,
 * which can only be earlier than the coordinator's `expiresAt` (the coordinator
 * received the request later). So whenever the coordinator considers a lease
 * expired, the old holder has already stopped believing in it.
 */
export class LockClient {
  lease: HeldLease | null = null;
  completedRounds = 0;
  attempts = 0;
  readonly acquisitions: { leaseId: number; at: number }[] = [];

  private nextReqId = 1;
  private readonly acquireSentAt = new Map<number, number>();
  private readonly renewSentAt = new Map<number, number>();
  private retryTimer: TimerHandle | null = null;
  private renewTimer: TimerHandle | null = null;
  private releaseTimer: TimerHandle | null = null;

  constructor(
    public readonly env: SimEnv,
    public readonly coordinatorId: string,
    private readonly opts: LockClientOptions,
  ) {
    this.env.net.onReceive((from, msg) => {
      if (from !== this.coordinatorId) return;
      this.onMessage(msg as LockMessage);
    });
  }

  /** True while the client believes it holds the lock at virtual time `now`. */
  holds(now: number = this.env.now()): boolean {
    return this.lease !== null && now < this.lease.deadline;
  }

  start(): void {
    this.scheduleAcquire(this.jitter(0, 20));
  }

  private jitter(min: number, max: number): number {
    return min + Math.floor(this.env.random() * (max - min + 1));
  }

  private scheduleAcquire(delay: number): void {
    this.retryTimer?.cancel();
    this.retryTimer = this.env.setTimeout(() => this.acquire(), delay);
  }

  private acquire(): void {
    if (this.lease !== null || this.completedRounds >= this.opts.rounds) return;
    if (this.attempts >= this.opts.maxAttempts) return;
    this.attempts++;
    const reqId = this.nextReqId++;
    this.acquireSentAt.set(reqId, this.env.now());
    this.send({ type: "ACQUIRE", resource: this.opts.resource, reqId, ttl: this.opts.ttl });
    // No answer (dropped, partitioned, coordinator down) or denied: retry later.
    this.scheduleAcquire(this.jitter(15, 45));
  }

  private onMessage(m: LockMessage): void {
    if (m.resource !== this.opts.resource) return;
    const now = this.env.now();
    if (m.type === "GRANTED") {
      const sentAt = this.acquireSentAt.get(m.reqId);
      this.acquireSentAt.delete(m.reqId);
      if (sentAt === undefined || this.lease !== null || this.completedRounds >= this.opts.rounds) {
        // A duplicate or a grant we no longer want: hand it straight back.
        if (this.lease?.leaseId !== m.leaseId) {
          this.send({ type: "RELEASE", resource: m.resource, leaseId: m.leaseId });
        }
        return;
      }
      const start = this.opts.trustReplyArrival === true ? now : sentAt;
      if (now >= start + m.ttl) return; // arrived already expired; let it lapse
      this.retryTimer?.cancel();
      this.lease = { leaseId: m.leaseId, deadline: start + m.ttl, acquiredAt: now };
      this.acquisitions.push({ leaseId: m.leaseId, at: now });
      this.scheduleRenew();
      this.releaseTimer = this.env.setTimeout(() => this.release(), this.opts.holdMs);
    } else if (m.type === "RENEWED") {
      const sentAt = this.renewSentAt.get(m.reqId);
      this.renewSentAt.delete(m.reqId);
      if (sentAt === undefined || this.lease === null || this.lease.leaseId !== m.leaseId) return;
      const start = this.opts.trustReplyArrival === true ? now : sentAt;
      this.lease.deadline = Math.max(this.lease.deadline, start + m.ttl);
    } else if (m.type === "LOST" && this.lease?.leaseId === m.leaseId) {
      this.dropLease();
    }
    // DENIED needs no handling: the retry timer armed in acquire() tries again.
  }

  private scheduleRenew(): void {
    this.renewTimer?.cancel();
    this.renewTimer = this.env.setTimeout(() => this.renew(), Math.floor(this.opts.ttl / 3));
  }

  private renew(): void {
    if (this.lease === null) return;
    if (!this.holds()) {
      // Renewals did not get through in time; the lease is gone.
      this.dropLease();
      return;
    }
    const reqId = this.nextReqId++;
    this.renewSentAt.set(reqId, this.env.now());
    this.send({
      type: "RENEW",
      resource: this.opts.resource,
      reqId,
      leaseId: this.lease.leaseId,
      ttl: this.opts.ttl,
    });
    this.scheduleRenew();
  }

  private release(): void {
    if (this.lease === null) return;
    this.send({ type: "RELEASE", resource: this.opts.resource, leaseId: this.lease.leaseId });
    this.completedRounds++;
    this.clearLease();
    if (this.completedRounds < this.opts.rounds) this.scheduleAcquire(this.jitter(10, 40));
  }

  private dropLease(): void {
    this.clearLease();
    this.scheduleAcquire(this.jitter(10, 40));
  }

  private clearLease(): void {
    this.lease = null;
    this.renewTimer?.cancel();
    this.releaseTimer?.cancel();
    this.renewTimer = null;
    this.releaseTimer = null;
  }

  private send(m: LockMessage): void {
    this.env.net.send(this.coordinatorId, m);
  }
}
