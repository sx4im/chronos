# Distributed rate limiter (token bucket) under clock skew

A **token-bucket rate limiter** shared by a cluster of API clients, run under
Chronos. One `RateLimiter` node owns a bucket per API key (a 10-request burst,
then 20 requests per second); several `RateLimitedClient`s fire requests at it
concurrently, each with its own clock running up to 400 ms fast or slow.

Rate limiters tend to break in quiet ways: a retried request is charged twice,
a duplicate packet buys a second token, or the limiter trusts a timestamp from
a client whose clock is off and hands out tokens real time never paid for.

## Layout

| File              | Role                                                                       |
| ----------------- | -------------------------------------------------------------------------- |
| `limiter.ts`      | `TokenBucket`, the `RateLimiter` node and `RateLimitedClient`, `env`-only. |
| `harness.ts`      | Network/chaos configs, the safety invariants, and the shared sim body.     |
| `limiter.test.ts` | Unit tests, seed sweeps, a directed burst/refill scenario, a bug demo.     |

## The design

- **Bucket.** Starts full at `capacity` tokens and refills at `refillPerSec`,
  computed from elapsed virtual time (`env.now()`). A reading from the past
  adds nothing instead of rewinding the refill clock.
- **One clock.** The limiter refills from its own `env.now()`. Clients stamp
  requests with their skewed local time, but the limiter never uses it.
- **Idempotent requests.** Decisions are cached per `(client, reqId)`. Clients
  retry an unanswered request with the same `reqId`, and the network
  duplicates packets; either way the request is charged at most once and gets
  the same answer.

## Invariants

Checked after every scheduler step (the 1-arg `expectInvariant` form):

1. **Token-bucket bound**: for any two admissions of a key at limiter times
   `t_i <= t_j`, the admissions between them (inclusive) number at most
   `capacity + (t_j - t_i) * refillPerSec / 1000`. The checker is incremental,
   so each step only looks at new admissions.
2. **Charged once**: no `(client, reqId)` is admitted twice.
3. **Bucket level** stays within `[0, capacity]`.

## What the tests cover

- `TokenBucket` unit tests: burst, refill, cap, and ignoring a clock reading
  from the past.
- 50 seeds with drops and duplicates, 50 seeds with 50% duplicates, and a
  500-seed sweep that adds partitions and crashes.
- **Burst then refill**: `client-a` fires 25 requests at once and gets exactly
  10; `client-b` fires 25 more 600 ms later and again gets exactly 10.
- **Bug demo**: with `trustClientClock: true` the limiter refills from the
  client's timestamp. A client running ahead pushes the bucket's clock forward
  and mints extra tokens; the sweep finds a seed that breaks the bound and
  writes a failure capsule.
- **Determinism**: the same seed yields a bit-identical trace.

Only `env.now()`, `env.random()`, `env.setTimeout()` and `env.net` are used, so
no `Date.now()`, `Math.random()` or native timers are involved.

## Run it

```bash
pnpm vitest run examples/rate-limiter/limiter.test.ts
```
