# Last-writer-wins register

This example checks whether replicas converge after a period of faults. Run it with `pnpm test examples/crdt`.

1. Each replica schedules a write. Drops, duplicates, partitions and crashes can interrupt the workload. The harness records the writes that actually ran.
2. After the workload drains, the harness stops injecting faults, heals partitions and restarts failed nodes with their retained state. Each replica broadcasts its state over the simulated network. The original fault settings are restored for replay.
3. Once that reliable exchange drains, every replica must have the same value, timestamp and writer ID. The winning tuple must also match the highest timestamp in the write history, breaking ties by writer ID.

The register advances its logical timestamp on each local write, even when two writes share a virtual millisecond.

The suite sweeps 1,000 seeds. [Seed 55](./fixtures/chaos-55.json) captures a failure in the earlier harness. A fresh partition interrupted the round that was supposed to restore connectivity. The regression test replays those settings and checks that recovery now completes deterministically.
