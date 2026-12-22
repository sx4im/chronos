import { stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The installed CLI ships its own UI. Source tests use the workspace build. */
export async function inspectorDist(): Promise<string | undefined> {
  const here = dirname(fileURLToPath(import.meta.url));
  const override = process.env.CHRONOS_INSPECTOR_DIST;
  const dir = override
    ? resolve(override)
    : here.endsWith("src")
      ? resolve(here, "../../inspector/dist")
      : join(here, "inspector");
  const index = await stat(join(dir, "index.html")).catch(() => undefined);
  return index?.isFile() ? dir : undefined;
}

export const missingInspector =
  "Inspector assets are missing. Reinstall @sx4im/chronos-cli or set CHRONOS_INSPECTOR_DIST to a built Inspector directory.";
