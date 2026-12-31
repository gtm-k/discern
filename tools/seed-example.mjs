// Makes store/example/ from evals/sample-run.json. The products, sources and prices of this run are invented. The time, the
// version and the mark of the rules come from the file, so each call writes the same bytes. Run: node tools/seed-example.mjs
import { recordRun } from "./store.mjs";
import { readFileSync, realpathSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Makes the example store in this folder again, from nothing. Returns the id of its one run. */
export function seedExample(storeDir) {
  const { recorded, ...rec } = JSON.parse(readFileSync(join(root, "evals/sample-run.json"), "utf8"));
  for (const old of ["index.json", "runs"]) rmSync(join(storeDir, old), { recursive: true, force: true });
  return recordRun(rec, { storeDir, now: recorded.at, recorded }).id;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  console.log("seeded example store:", seedExample(join(root, "store/example")));
}
