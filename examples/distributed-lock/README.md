# Distributed lock with lease expiration

A **lease-based distributed lock** (the pattern behind Redlock, etcd leases and
database advisory locks with a TTL) run under Chronos. One `LockCoordinator`
grants leases on a resource; several `LockClient`s compete for it, renew while
they work, and release when done.

Leases are where "two nodes both think they hold the lock" bugs live: a holder
pauses or gets cut off, its lease expires, someone else takes the lock, and the
old holder carries on. Chronos makes those interleavings cheap to search for.

## Layout

| File           | Role                                                                          |
| -------------- | ----------------------------------------------------------------------------- |
| `lock.ts`      | `LockCoordinator` and `LockClient`, written only against the injected `env`.  |
| `harness.ts`   | Network/chaos configs, the two safety invariants, and the shared sim body.    |
| `lock.test.ts` | Seed sweeps, directed crash / partition / late-renewal scenarios, a bug demo. |

## The protocol

- **Acquire.** A client sends `ACQUIRE(resource, ttl)`. The coordinator grants
  only if no unexpired lease exists, setting `expiresAt = env.now() + ttl` in
  virtual time and issuing a monotonically increasing `leaseId`, which doubles as
  a fencing token.
- **Renew.** Every `ttl / 3` the holder sends `RENEW(resource, leaseId, ttl)`.
  The coordinator extends the lease only if that exact lease is still unexpired.
  A renewal that arrives late gets `LOST`; an expired lease is never revived.
- **Release.** When the work is done the holder sends `RELEASE(leaseId)`.
- **Client-side timing.** A client believes it holds the lock only while
  `now < sentAt + ttl`, where `sentAt` is when it *sent* the acquire or renew
  that was answered. The coordinator received that request later, so its
  `expiresAt` is always at or after the client's deadline: by the time the
  coordinator lets anyone else in, the old holder has already stopped trusting
  its lease, even if it never heard anything back.
- **Retries and duplicates.** A repeated `ACQUIRE` from the current holder
  extends its existing lease rather than replacing it, and a client hands back
  any grant it no longer wants.

The coordinator's lease table models durable storage (like etcd), so it
survives a coordinator crash. Real deployments also need a margin for clock
drift between nodes; Chronos runs one virtual clock, so the example leaves it
out.

## Invariants

Both are registered with the per-step (1-arg) form of `expectInvariant`, so the
Simulator checks them after every scheduler step:

```ts
expectInvariant("lock: at most one client holds an unexpired lease", (w) =>
  mutualExclusionHolds(world.clients, w.time),
);
expectInvariant("lock: coordinator leases never overlap", (_w) =>
  grantsNeverOverlap(world.coordinator),
);
```

1. **Mutual exclusion**: at any virtual instant, at most one client believes
   it holds an unexpired lease. Crashed clients count too: a frozen holder's
   belief has to lapse on its own.
2. **No overlapping grants**: the coordinator never issues a lease before the
   previous one was released or expired, and fencing tokens only go up.

## What the tests cover

- 50 seeds with latency, drops and duplicates, and 50 seeds with partitions
  longer than the TTL plus client and coordinator crashes, then a 500-seed
  chaos sweep.
- **Crashed holder**: `client-a` takes the lock and is crashed; `client-b`
  gets it only after `client-a`'s lease has expired.
- **Partitioned holder**: same, with `client-a` partitioned away for 300 ms.
- **Late renewal**: every `RENEW` is delayed by twice the TTL. The coordinator
  refuses the late renewals and never grants a new lease before the old one
  expired.
- **Bug demo**: with `trustReplyArrival: true` the client times its lease from
  when the reply *arrives*. Under network delay it then outlives the
  coordinator's lease, and the sweep finds a seed where two clients hold the
  lock at once and writes a failure capsule.
- **Determinism**: the same seed yields a bit-identical trace.

Chronos also caught a real bug while this example was written: the first
version let a delayed duplicate `ACQUIRE` from the holder replace its lease.
The client then released the replacement as unwanted, the resource looked free,
and a second client got the lock while the first still trusted the original.
Extending the existing lease instead fixed it.

## Run it

```bash
pnpm vitest run examples/distributed-lock/lock.test.ts
```
