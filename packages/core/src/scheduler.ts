// The Scheduler: a controlled single-threaded event loop.
// It owns a min-heap of SimEvent ordered by (time, seq) and pops the earliest,
// advances the virtual clock to it, runs it, then drains microtasks before the next step.

import { setImmediate as realSetImmediate } from "node:timers";
import { MinHeap } from "./heap.js";
import type { VirtualClock } from "./clock.js";
import type { Rng } from "./random.js";

export interface SimEvent {
  time: number; // virtual time at which to run
  seq: number; // tiebreaker — assigned at insertion (monotonic, never reused)
  kind: string; // "timer" | "wake" | "deliver" | "crash" | "restart" | ... (for the log)
  nodeId?: string; // owning node, if any (for crash cancellation & the log)
  run: () => unknown; // a returned thenable is observed without blocking future steps
  canceled?: boolean;
  // trace-only extras, used when kind === "deliver":
  from?: string;
  to?: string;
  summary?: string;
}

/** Metadata you may pass when scheduling an event. */
export interface ScheduleMeta {
  kind?: string;
  nodeId?: string;
  from?: string;
  to?: string;
  summary?: string;
}

// The public event is also a cancellation handle. Track direct writes to
// event.canceled as well as timer cancellation and node crashes. Detaching at
// pop keeps stale handles from changing the count or retaining the scheduler.
class QueuedEvent implements SimEvent {
  #counter: { live: number } | undefined;
  #canceled = false;
  kind: string;
  declare nodeId?: string;
  declare from?: string;
  declare to?: string;
  declare summary?: string;

  constructor(
    public time: number,
    public seq: number,
    public run: () => unknown,
    meta: ScheduleMeta,
    counter: { live: number },
  ) {
    this.kind = meta.kind ?? "timer";
    if (meta.nodeId !== undefined) this.nodeId = meta.nodeId;
    if (meta.from !== undefined) this.from = meta.from;
    if (meta.to !== undefined) this.to = meta.to;
    if (meta.summary !== undefined) this.summary = meta.summary;
    this.#counter = counter;
    counter.live++;
  }

  get canceled(): boolean {
    return this.#canceled;
  }

  set canceled(value: boolean) {
    const canceled = Boolean(value);
    if (this.#canceled === canceled) return;
    this.#canceled = canceled;
    if (this.#counter) this.#counter.live += canceled ? -1 : 1;
  }

  dequeue(): void {
    if (this.#counter && !this.#canceled) this.#counter.live--;
    this.#counter = undefined;
  }
}

/** Only the scheduler's barrier uses the native primitive. Importing from
 *  node:timers keeps this independent of strict-mode global timer routing. */
export function drainMicrotasks(): Promise<void> {
  return new Promise<void>((resolve) => realSetImmediate(resolve));
}

const cmp = (a: SimEvent, b: SimEvent): number =>
  a.time !== b.time ? a.time - b.time : a.seq - b.seq;

export interface RunOptions {
  maxSteps?: number;
  onStep?: (ev: SimEvent) => void; // fired before ev.run(), with the virtual clock advanced
  onStepEnd?: (ev: SimEvent) => void; // fired after ev.run() + microtask drain (safety invariants live here)
}

/** Outcome of a scheduler run. `completed: false` means the step budget was
 *  exhausted while events were still pending — the simulation was truncated,
 *  NOT finished, so end-of-run semantics (liveness checks, "system settled")
 *  must not fire downstream. The return value is the load-bearing signal that
 *  replaces the old silent truncation. */
export interface SchedulerRunResult {
  /** true ⇔ the heap drained (the system reached quiescence). */
  completed: boolean;
  /** Number of events actually executed. */
  steps: number;
}

export class Scheduler {
  private heap = new MinHeap<QueuedEvent>(cmp);
  private readonly counter = { live: 0 };
  private seqCounter = 0;
  private failures: unknown[] = [];
  private pendingHandlers = 0;
  // The popped event whose step is in progress — no longer in the heap, so
  // `cancelNode` must cancel it explicitly (chaos may crash its node in onStep).
  private current: SimEvent | undefined;

  // The clock and rng are exposed for the env/network to read/write.
  constructor(
    public readonly clock: VirtualClock,
    public readonly rng: Rng,
    private readonly beforeStep?: () => void,
  ) {}

  schedule(time: number, run: () => unknown, meta: ScheduleMeta = {}): SimEvent {
    // Fail fast on a non-finite scheduled time. If a `time` of NaN reached the
    // heap, the `(time, seq)` comparator would return NaN even on reaches with
    // other finite events and break the ordering — events would fire out of
    // virtual-time order and the run would no longer be deterministic. A NaN
    // time typically enters via a scenario's `env.sleep(NaN)`/`env.setTimeout(NaN)`
    // or a malformed capsule config (e.g. `network.minLatency: NaN`), so this is
    // the load-bearing boundary between "weird input" and "corrupted run".
    if (!Number.isFinite(time)) {
      throw new Error(`scheduled time must be finite (got ${time})`);
    }
    if (time < this.clock.now()) {
      throw new Error(
        `cannot schedule event in the past (now=${this.clock.now()}, attempted=${time})`,
      );
    }
    const ev = new QueuedEvent(time, this.seqCounter++, run, meta, this.counter);
    this.heap.push(ev);
    return ev;
  }

  /** Run until the queue drains, a step budget is hit, or an invariant throws.
   *  Returns whether the run actually completed (heap drained) or was truncated
   *  by the step budget — the Simulator turns that into the `timeout` status. */
  async run(opts: RunOptions = {}): Promise<SchedulerRunResult> {
    if (opts.maxSteps !== undefined && (!Number.isSafeInteger(opts.maxSteps) || opts.maxSteps < 0)) {
      throw new RangeError("maxSteps must be a non-negative safe integer");
    }
    let steps = 0;
    // A scenario can release a parked handler between two drains. Observe it
    // before advancing time, even if this phase starts with an empty queue.
    if (this.pendingHandlers > 0) await drainMicrotasks();
    this.throwFailures();
    while (!this.heap.isEmpty()) {
      // Canceled work consumes no budget and cannot cause a false timeout.
      if (!this.heap.peek()!.canceled) {
        if (opts.maxSteps !== undefined && steps >= opts.maxSteps) {
          return { completed: false, steps };
        }
        this.beforeStep?.();
      }
      const ev = this.heap.pop()!;
      ev.dequeue();
      if (ev.canceled) continue;
      this.clock.advanceTo(ev.time); // time jumps forward
      this.current = ev;
      try {
        opts.onStep?.(ev); // hook for logging + chaos (may crash ev's node)
        if (!ev.canceled) this.observe(ev, ev.run());
      } catch (error) {
        this.recordFailure(ev, error);
      } finally {
        this.current = undefined;
      }
      await drainMicrotasks(); // let Promise continuations settle (§3.4)
      this.throwFailures();
      opts.onStepEnd?.(ev); // hook for safety-invariant checks
      steps++;
      // The final hook can release an earlier continuation. Never await the
      // handler itself: its wake might be canceled by a crash.
      if (opts.onStepEnd && this.pendingHandlers > 0 && !this.hasPending()) {
        await drainMicrotasks();
        this.throwFailures();
      }
    }
    return { completed: true, steps };
  }

  private observe(ev: SimEvent, result: unknown): void {
    if (result === null || (typeof result !== "object" && typeof result !== "function")) return;
    // Promise.resolve also assimilates thenables that have no .catch method.
    this.pendingHandlers++;
    void Promise.resolve(result).then(
      () => { this.pendingHandlers--; },
      (error: unknown) => {
        this.pendingHandlers--;
        this.recordFailure(ev, error);
      },
    );
  }

  private recordFailure(ev: SimEvent, error: unknown): void {
    // Keep the original error class, identity and message (including non-Error
    // rejections such as undefined). Include both the start and failure times.
    this.failures.push(error);
    if (!(error instanceof Error)) return;
    const observedAt = this.clock.now();
    const { nodeId, kind, time, seq } = ev;
    try {
      Object.defineProperty(error, "chronosStep", {
        value: { nodeId, kind, time, seq, observedAt }, configurable: true,
      });
      error.stack = `${error.stack}\n    at Chronos ${kind} #${seq} on ${nodeId ?? "scheduler"} (t=${time}, failed at t=${observedAt})`;
    } catch {
      // A frozen or custom error must still propagate unchanged.
    }
  }

  private throwFailures(): void {
    if (this.failures.length === 0) return;
    const errors = this.failures;
    this.failures = [];
    if (errors.length === 1) throw errors[0];
    throw new AggregateError(errors, `${errors.length} handlers failed at t=${this.clock.now()}`);
  }

  /** Lazy-cancel all pending events owned by a node (used on crash). */
  cancelNode(nodeId: string): void {
    if (this.current?.nodeId === nodeId) this.current.canceled = true;
    for (const ev of this.heap) {
      if (ev.nodeId === nodeId) ev.canceled = true;
    }
  }

  /** Count live queued events in constant time, excluding canceled work. */
  pendingCount(): number {
    return this.counter.live;
  }

  hasPending(): boolean {
    return this.counter.live > 0;
  }
}
