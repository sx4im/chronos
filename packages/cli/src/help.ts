import { CHRONOS_VERSION } from "@sx4im/chronos-core";
import { C } from "./ui.js";
import { ASCII_BANNER } from "./assets/logo.js";

export function buildHelpText(): string {
  const banner = process.stdout.isTTY && process.stdout.columns >= 84 ? ASCII_BANNER + "\n" : "";
  return banner + [
    `${C.badgeIndigo(" CHRONOS CLI ")} v${CHRONOS_VERSION}  Deterministic simulation testing for Node.js`,
    "",
    `${C.bold("Usage")}  chronos <command> [args] [flags]`,
    `       Try ${C.cyan("chronos demo --open")} to inspect a retry bug.`,
    "",
    C.bold("COMMAND REFERENCE"),
    "  demo [--open]                Reproduce a duplicate order, no files needed",
    "  mcp [--dir <folder>]         Inspect recordings via read-only MCP over stdio",
    "  sweep <scenario> [seeds]     Find failing seeds and save the first failure",
    "  replay <capsule> [scenario]  Inspect a recording or verify a scenario",
    "  diff <a> <b>                 Locate the first different trace event",
    "  shrink <capsule> <scenario>  Reduce a reproducing fault configuration",
    "  open <capsule>               Serve the bundled Inspector on loopback",
    "  trace <capsule>              Print the event timeline",
    "  stats <capsule>              Summarize events, loss and latency",
    "  export <capsule>             Write a Markdown or CSV timeline",
    "  explain <capsule>            Send a summary to a configured AI provider",
    "  check [paths...]             Scan source for nondeterministic APIs",
    "  doctor [paths...]            Check Node.js, guards and Inspector assets",
    "",
    C.bold("Flags"),
    "  --json                        Machine-readable stats, replay or sweep",
    "  --seeds <n>                   Sweep count, from 1 to 1000000",
    "  --fail-on-violation           Make sweep exit 1 on a failing seed",
    "  --format, -f markdown|csv     Export format",
    "  --output, -o <path>           Export destination",
    "  --version, -v                 Show the CLI version",
    "  --help, -h                    Show this reference",
    "",
    "Use CHRONOS_SEED to replay a test and CHRONOS_MAX_SEEDS to cap sweeps.",
    "Read the CLI guide at https://docs-site-chronos.vercel.app/guide/cli",
    "",
  ].join("\n");
}
