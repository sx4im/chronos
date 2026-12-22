# Gossip replication

Run `pnpm test examples/gossip` to check version ordering and convergence across 1,000 seeds.

Each node writes two versions of its own key. It then shares its store with two randomly chosen peers every 20 virtual milliseconds for up to eight rounds. A crash cancels pending work. A late or duplicate message must never decrease a stored version. Chronos checks that property after every scheduler step.

After the workload drains, the harness stops injecting faults, restores connectivity and restarts failed nodes with their retained state. Each peer broadcasts its store once to every other peer over a reliable simulated link. When the queue drains, every peer must hold the latest value, version and origin of every write that ran.

The suite checks that the workload and recovery complete within the step budget. It makes no delivery guarantee during an active partition.
