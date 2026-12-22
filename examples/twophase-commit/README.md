# Two-phase commit

Run `pnpm test examples/twophase-commit` to check transaction safety across 1,000 seeds.

One participant uses seeded randomness to choose its vote. The others vote to commit. The coordinator aborts on a negative vote or a 100 ms virtual timeout. It sends its decision and retries three times at 50 ms intervals.

Chronos checks two properties after every step, including the retained state of crashed participants.

- A committed participant and an aborted participant must never coexist.
- A participant may commit only after unanimous approval and a coordinator commit decision.

A separate reliable-network test exercises both commit and abort. The fault sweep checks safety even when the coordinator crashes or messages are lost. A participant can remain undecided in those cases.
