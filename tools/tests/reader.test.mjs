// Two files that the tests of the viewer read. They are made here, so that both languages test the same bytes.
// To write them again: node tools/tests/reader.test.mjs --write
//
//   evals/reader/features-by-node.json  a features file with very large counts and half of a character, which Node writes as U+FFFD
//   evals/reader/names-by-node.json     a features file with names of features that Go would write in another way
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { fileText } from "../clean.mjs";
import { featuresViolations } from "../features.mjs";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const smallest = () => JSON.parse(read("evals/features/smallest-table.json"));

function withLargeCounts() {
  const counts = { shown: 0, opened: 1000000, stated: 1e21, paid: 123456789012345680000, maker: 1.5e300 };
  // The same numbers as Node prints them in a sentence.
  const facts = Object.values(counts).map((count) => `${count}`);
  return { ...smallest(), need: fileText("Fan for a small room \ud83d"), sources: counts, facts };
}

// Each name as it stands by itself, and as it stands in a sentence. All these letters are old, so each Node agrees.
const NAMES = [
  ["\u0130nce ayar", "i\u0307nce ayar"], // the large letter joins with the mark behind it
  ["Islak", "\u0131slak"],
  ["\u01c4 plug", "\u01c6 plug"], // Go also has a third form of this letter
  ["\u1c90 mode", "\u10d0 mode"],
  ["\u1fb3 mode", "\u1fb3 mode"], // the large form has two letters, so the name stays as it is
  ["\u00dfa", "\u00dfa"],
  ["A" + "\u0331".repeat(12), "a" + "\u0331".repeat(12)],
  ["A: ? not found. B", "a: ? not found. B"], // this name holds the text of the answer
];

function withRareNames() {
  const features = smallest();
  const [{ mark, enough }] = features.table.features;
  features.table.features = NAMES.map(([name], i) => ({ name, mark: i ? "" : mark, enough }));
  const unknown = { level: null, word: "not found", tag: "", text: "? not found", bar: null, strength: "none", glyphs: "·".repeat(12) + "│" + "·".repeat(8) };
  features.table.products.forEach((product, p) => {
    const [known] = product.cells;
    product.cells = NAMES.map(([feature, small], i) => (i + p) % 2
      ? { feature, ...unknown, behind: `${product.product}, ${small}: ? not found.` }
      : { ...known, feature, behind: known.behind.replace("quiet at night", small) });
  });
  return features;
}

const FILES = { "evals/reader/features-by-node.json": withLargeCounts(), "evals/reader/names-by-node.json": withRareNames() };
const textOf = (features) => JSON.stringify(features, null, 2) + "\n";

if (process.argv.includes("--write")) {
  for (const [path, features] of Object.entries(FILES)) writeFileSync(new URL(path, root), textOf(features));
  console.log(Object.keys(FILES).join(" and ") + " are written");
  process.exit(0);
}

for (const [path, features] of Object.entries(FILES))
  test(path + " is valid, and it is what Node writes", () => {
    assert.deepEqual(featuresViolations(features), []);
    assert.equal(read(path), textOf(features));
  });
