import { symlinkSync } from "node:fs";
import type { TestContext } from "vitest";

/** Exercise real links whenever the test volume and account support them. */
export function testLink(
  context: TestContext,
  target: string,
  link: string,
  type: "file" | "dir" = "file",
): void {
  const windows = process.platform === "win32";
  try {
    // Directory junctions don't require Windows file-symlink privileges.
    symlinkSync(target, link, windows && type === "dir" ? "junction" : type);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (
      (windows && code === "EPERM") ||
      code === "ENOSYS" ||
      code === "ENOTSUP"
    ) {
      context.skip(
        "Creating a " + type + " link is unavailable (" + code + ")",
      );
    }
    throw error;
  }
}
