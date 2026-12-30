// The sample run: store/example/ is what the program makes from evals/sample-run.json, and README and the site show that output.
// Run: node tools/tests/sample.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { seedExample } from "../seed-example.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url)), example = join(root, "store/example");
const read = (path) => readFileSync(join(root, path), "utf8");
const filesOf = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((one) => one.isFile())
  .map((one) => join(one.parentPath, one.name).slice(dir.length + 1).replaceAll("\\", "/")).sort();
const ID = "20261230T100000Z-sample-data-quiet-headphones-for-the-tra";
// The last line of the report names its folder, and the features file has the hash of the report.
const anyFolder = (text) => text.replace(/ Saved in .*\.\n$/, "\n").replace(/"report": "[0-9a-f]{64}"/, "");
const html = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const block = read(`store/example/runs/${ID}.md`).split("## How they compare")[1].split("```\n")[1].trimEnd();

test("the example store is made from the sample run, two times with the same bytes", () => {
  const dir = mkdtempSync(join(tmpdir(), "discern-sample-"));
  try {
    for (let i = 0; i < 2; i++) {
      assert.equal(seedExample(dir), ID);
      assert.deepEqual(filesOf(dir), filesOf(example));
      for (const name of filesOf(example)) assert.equal(anyFolder(readFileSync(join(dir, name), "utf8")), anyFolder(read("store/example/" + name)), name);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the sample breaks no rule and shows a pick, a removed product and an unknown answer", () => {
  const { state, table } = JSON.parse(read(`store/example/runs/${ID}.features.compare.json`));
  assert.equal(state, "ok");
  assert.equal(table.products.length, 3);
  assert.ok(table.products.some(({ cells }) => cells.some((cell) => cell.level === null || cell.text.startsWith("?"))));
  assert.match(read(`store/example/runs/${ID}.md`), /Removed for a recall: "Cedar Calm"/);
});

test("README and the site show the output of the sample, and say that it is invented", () => {
  const readme = read("README.md"), site = read("site/index.html"), { table } = JSON.parse(read(`store/example/runs/${ID}.features.compare.json`));
  assert.ok(readme.includes("```text\n" + block + "\n```"));
  assert.equal(site.match(/<pre id="sample-chart"[^>]*>([\s\S]*?)<\/pre>/)[1], html(block));
  const label = "Sample data." + table.features.map((one, i) => table.products.map((p) => ` ${p.product}, ${one.name}: ${p.cells[i].text}.`).join("")).join("");
  assert.equal(site.match(/<pre id="sample-chart"[^>]*aria-label="([^"]*)"/)[1], html(label));
  assert.equal(read("site/sample.html"), read(`store/example/runs/${ID}.html`));
  for (const text of [readme, site]) {
    assert.ok(text.includes("Sample data, rendered. The products, sources and prices are invented."));
    assert.doesNotMatch(text, /Sony|Bose|Acme|20260623T100000Z|down-weight|DISQUALIFIED|self\.example\.md|by chatting|real run, rendered/);
  }
});
