import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);

function collectTearFiles(directory: string): Array<string> {
  const results: Array<string> = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === ".output" ||
      entry.name === "dist" ||
      entry.name === ".artifacts"
    ) {
      continue;
    }
    const full = join(directory, entry.name);
    if (entry.isDirectory()) {
      for (const nested of collectTearFiles(full)) {
        results.push(nested);
      }
    } else if (entry.isFile() && entry.name.endsWith(".tear.ts")) {
      results.push(full);
    }
  }
  return results.sort();
}

const explicitFiles = args.filter((arg) => arg.endsWith(".tear.ts"));
const extraFlags = args.filter((arg) => !arg.endsWith(".tear.ts"));
const files =
  explicitFiles.length > 0
    ? explicitFiles.map((file) => resolve(root, file))
    : collectTearFiles(join(root, "packages"));

if (files.length === 0) {
  console.error("No *.tear.ts model tests found.");
  process.exit(1);
}

const runs = process.env["TEAR_RUNS"] ?? "50";
const hasRunsFlag = extraFlags.some((flag) => flag === "--runs" || flag.startsWith("--runs="));
const hasFixedFlag = extraFlags.includes("--fixed");
const baseFlags = [
  ...(hasFixedFlag ? [] : ["--fixed"]),
  ...(hasRunsFlag ? [] : ["--runs", runs]),
  ...extraFlags,
];

for (const file of files) {
  const display = relative(root, file);
  console.log(`\n==> tear test ${display} ${baseFlags.join(" ")}`);
  const result = spawnSync("bunx", ["tear", "test", file, ...baseFlags], {
    cwd: root,
    stdio: "inherit",
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}
