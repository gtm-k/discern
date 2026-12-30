// The name of a feature in the sentence "behind" of a cell. The table shows the name with a large first letter, and the
// sentence may write it small. The other way round is another name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { featuresViolations } from "../features.mjs";

const tie = readFileSync(new URL("../../evals/features/tie.json", import.meta.url), "utf8");
const COLUMN = 1; // it holds two answers that are known and one that is not

/** The faults of a file in which the table has the name "feature" and each sentence has the name "written". */
function faults(feature, written) {
  const file = JSON.parse(tie);
  const { features, products } = file.table;
  const sentence = features[COLUMN].name.toLowerCase();
  features[COLUMN].name = feature;
  for (const { cells: { [COLUMN]: cell } } of products) {
    assert.ok(cell.behind.includes(", " + sentence + ": "));
    cell.feature = feature;
    cell.behind = cell.behind.replace(", " + sentence + ": ", () => ", " + written + ": ");
  }
  return featuresViolations(file).map((fault) => fault.slice(0, fault.indexOf(": ")));
}

test("the sentence may write a small first letter for a large one", () => {
  for (const [feature, written] of [
    ["Warm light", "warm light"], ["Écran mat", "écran mat"], ["Islak ağırlık", "ıslak ağırlık"], ["Islak ağırlık", "islak ağırlık"],
    ["\u0130nce kulp", "i\u0307nce kulp"],
  ]) assert.deepEqual(faults(feature, written), [], written);
});

test("the sentence may write the name exactly as it is", () => {
  for (const name of [
    "Warm light", "warm light", "ıslak ağırlık", "i\u0307nce kulp", "iPhone controls", "pH of the water", "LDAC", "ßa", "5 hours", "静音",
    // The name can hold the text of an answer.
    "warm: 3 meets [1]. light", "warm: ? not found. light",
  ]) assert.deepEqual(faults(name, name), [], name);
});

test("a large first letter for a small one, or another change, is another name", () => {
  const all = [0, 1, 2].map((product) => "table.products[" + product + "].cells[" + COLUMN + "].behind");
  for (const [feature, written] of [
    ["warm light", "Warm light"], ["écran mat", "Écran mat"], ["ıslak ağırlık", "Islak ağırlık"], ["ıslak ağırlık", "islak ağırlık"],
    ["i\u0307nce kulp", "\u0130nce kulp"], ["iPhone controls", "IPhone controls"], ["iPhone controls", "iphone controls"],
    ["LDAC", "lDAC"], ["LDAC", "ldac"], ["Warm light", "WARM light"], ["warm light", "warm Light"], ["Warm light", "warm Light"],
    ["warm light", "warm"], ["warm", "warm light"],
  ]) assert.deepEqual(faults(feature, written), all, feature + " / " + written);
});
