/** A bare or global-object call to a timer function — but not a method call
 *  such as `env.setTimeout(`, which is the DI-compliant fix being suggested. */
function timerCall(name: string): RegExp {
  return new RegExp(String.raw`(?:\b(?:globalThis|window|self|global)\.|(?<![\w$.]))${name}\s*\(`, "g");
}

// Rule definition
interface Rule {
  name: string;
  regex: RegExp;
  suggestion: string;
}

export const RULES: Rule[] = [
  {
    name: "crypto randomness",
    // Recognize common direct imports, crypto.randomUUID(), and Web Crypto.
    // This is a source scan, so aliases and computed access can evade it.
    regex: /(?<![\w$.])(?:(?:(?:globalThis|window|self|global)\.)?(?:crypto\.(?:webcrypto\.)?|webcrypto\.))?(?:randomUUID(?:v7)?|randomBytes|randomInt|randomFill(?:Sync)?|getRandomValues)\s*\(/g,
    suggestion: "Use env.uuid() or env.random() for simulated IDs and randomness",
  },
  {
    name: "Math.random()",
    regex: /\bMath\.random\s*\(/g,
    suggestion: "Use simulator's RNG: rng.nextFloat() or env.random()",
  },
  {
    name: "Date.now()",
    regex: /\bDate\.now\s*\(/g,
    suggestion: "Use virtual clock: env.now()",
  },
  {
    name: "new Date() (wall-clock)",
    regex: /\bnew\s+Date\s*\(\s*\)/g,
    suggestion: "Use virtual clock: new Date(env.now())",
  },
  {
    name: "performance.now()",
    regex: /\bperformance\.now\s*\(/g,
    suggestion: "Use virtual clock: env.now()",
  },
  {
    name: "process.hrtime()",
    regex: /\bprocess\.hrtime(\.bigint)?\s*\(/g,
    suggestion: "Use virtual clock: env.now()",
  },
  {
    name: "setInterval()",
    regex: timerCall("setInterval"),
    suggestion: "Use recursive env.setTimeout() or scheduled events",
  },
  {
    name: "setTimeout()",
    regex: timerCall("setTimeout"),
    suggestion: "Use simulator's clock: env.setTimeout()",
  },
  {
    name: "setImmediate()",
    regex: timerCall("setImmediate"),
    suggestion: "Use simulator's clock: env.sleep(0) or env.setTimeout(cb, 0)",
  },
  {
    name: "clearTimeout()",
    regex: timerCall("clearTimeout"),
    suggestion: "Use simulator's timer handle: handle.cancel()",
  },
  {
    name: "clearInterval()",
    regex: timerCall("clearInterval"),
    suggestion: "Use simulator's timer handle: handle.cancel()",
  },
  {
    name: "clearImmediate()",
    regex: timerCall("clearImmediate"),
    suggestion: "Use simulator's timer handle: handle.cancel()",
  },
];
