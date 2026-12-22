import { readFileSync } from "node:fs";
import { defineLoader } from "vitepress";

type Recording = {
  seed: string;
  trace: { events: { t: number; kind: string; from?: string; to?: string }[] };
};

declare const data: Recording;
export { data };

export default defineLoader({
  watch: ["../../public/retry-42.json"],
  load() {
    return JSON.parse(
      readFileSync("public/retry-42.json", "utf8"),
    ) as Recording;
  },
});
