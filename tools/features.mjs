// The features file of a run: runs/<id>.features.compare.json. The viewer and the visual page print it.
//
// featuresFile makes the whole file from the result of evaluate (rules.mjs), the opening text (lines.mjs) and the chart
// (chart.mjs). The caller has all three, so nothing is worked out again here. Every text goes through fileText.
//
// featuresViolations tests a file by itself: the form, and what its values must say together. The writer runs it
// before a save, and the tests run it over every fixture. It needs no package, and it never throws: a file that
// is damaged or written by hand must give a list of faults, not a crash.
//
// It cannot see if the file fits the run. The run id, the two hashes, the revision mark of the rules and the order
// of the keys are for the caller, who has the record and the other files.
import { readFileSync } from "node:fs";
import { cleanText, featureTitle, fileText, idProblem } from "./clean.mjs";
export { featureTitle };

const SCHEMA = JSON.parse(readFileSync(new URL("../schemas/store-features.schema.json", import.meta.url), "utf8"));

/**
 * The features file of a run. "result" is from evaluate, "text" from linesOf and "chart" from chartOf, all of the same run. "rules"
 * is the revision mark of the rules that tested the run at the save, or nothing. "files" holds the SHA-256 of the report and of the
 * comparison (or null).
 */
export function featuresFile(result, text, chart, { id, rules, files }) {
  const { view, state, broken, policy, withheld, labels } = result, { version } = text;
  const products = view?.products ?? [];
  const nameOf = (key) => fileText(products.find((product) => product.key === key).shown);
  const [first] = view?.finalists ?? [];
  const sources = products.find((product) => product.key === first)?.sources;
  return {
    format: 1, id, need: text.need, state, files,
    check: {
      version, rules: version === "0.2.0" ? "" : (rules ?? "00000000"), line: text.check.line,
      broken: broken.map(({ part, about, text: words }) => ({ part, about, text: fileText(words) })),
    },
    outcome: { code: text.code, words: text.words },
    policy, withheld, pick: policy === "pick" ? nameOf(first) : null, confidence: text.values.confidence, heading: text.heading,
    labels: products.map(({ key, maker }) => ({ key, product: nameOf(key), maker: fileText(maker), label: labels.find((one) => one.key === key).label })),
    facts: text.facts,
    sources: sources ? { shown: sources.shown, opened: sources.opened, stated: sources.stated, paid: sources.paid, maker: sources.maker } : null,
    price: text.price, table: chart.table,
    removed: (view?.removed ?? []).map((one) => ({ product: fileText(one.shown), text: fileText(one.text), confirmed: one.confirmed })),
    note: [chart.note, text.no_comparison].filter(Boolean).join(" "),
  };
}

const CHARACTERS = new Intl.Segmenter("en", { granularity: "grapheme" });

/**
 * A value from the file for a message. A message can reach a terminal, so the value is cleaned, and it is cut to 40
 * signs, but never inside a character as a person sees it. A list or an object gives only its type: one with very many
 * levels cannot be written as text.
 */
function show(value) {
  if (value === null || typeof value === "object") return "a value of the type " + typeOf(value);
  let cut = "";
  for (const { segment } of CHARACTERS.segment(fileText(value))) {
    if (cut.length + segment.length > 40) break;
    cut += segment;
  }
  return JSON.stringify(cut);
}

const typeOf = (value) => (value === null ? "null" : Array.isArray(value) ? "array" : typeof value);
const fitsType = (value, type) => (type === "integer" ? Number.isInteger(value) : typeOf(value) === type);

// testCell tests these three fields exactly, so what it accepts always fits the list or the form in the schema. It also
// names the field that is wrong: the form of "text" fails also if only the word or the tag is wrong.
const EXACT = /\.cells\[\d+\]\.(?:word|text|glyphs)$/;

/**
 * Tests a value against the schema of the file, with the few keywords that this schema uses. The schema is read
 * and not repeated here, so a new field needs no second list. Faults of the form go to "form", and texts that
 * did not go through fileText go to "text".
 */
function testForm(value, schema, path, form, text) {
  const at = path || "file";
  if (schema.type !== undefined && ![schema.type].flat().some((type) => fitsType(value, type))) {
    form.push(at + ": must be " + [schema.type].flat().join(" or "));
    return;
  }
  if (EXACT.test(path)) return;
  const allowed = schema.const !== undefined ? [schema.const] : schema.enum;
  if (allowed && !allowed.includes(value)) {
    form.push(at + ": " + show(value) + " is not one of " + allowed.map((one) => JSON.stringify(one)).join(", "));
    return;
  }
  if (typeof value === "number") {
    if (value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity))
      form.push(at + ": " + value + " is out of range");
  } else if (typeof value === "string") {
    if (schema.pattern && !new RegExp(schema.pattern, "u").test(value)) {
      form.push(at + ": has the wrong form");
      return;
    }
    // The signs of a bar stand only in "glyphs" and in the key that explains them.
    const clean = path === "table.bar_key" ? cleanText(value) : fileText(value);
    const unclean = clean === value ? null : "holds a character that clean text never has, or a false bar sign";
    const problem = path === "id" ? idProblem(value) : unclean;
    if (problem) text.push(at + ": " + problem);
  } else if (Array.isArray(value)) {
    if (value.length < (schema.minItems ?? 0)) form.push(at + ": must have " + schema.minItems + " entries or more");
    value.forEach((item, i) => testForm(item, schema.items, path + "[" + i + "]", form, text));
  } else if (typeOf(value) === "object") {
    const inside = (name) => (path ? path + "." + name : name);
    for (const name of schema.required) if (!Object.hasOwn(value, name)) form.push(inside(name) + ": is missing");
    for (const name of Object.keys(value)) {
      if (Object.hasOwn(schema.properties, name)) testForm(value[name], schema.properties[name], inside(name), form, text);
      else form.push(at + ": has the unknown key " + show(name));
    }
  }
}

// The two scales of a level. A file uses one of them in all cells.
const SIX_STEPS = {
  word: (level) => ["none", "poor", "weak", "meets", "good", "great"][level],
  bar: (level) => level * 4,
};
const THREE_STEPS = {
  word: (level) => (level < 3 ? "below" : level === 3 ? "meets" : "above"),
  bar: (level) => (level < 3 ? 6 : level === 3 ? 12 : 20),
};

// Why a level is not known: the words of the schema that are the word of no level.
const LEVEL_WORDS = [SIX_STEPS, THREE_STEPS].flatMap((scale) => [0, 1, 2, 3, 4, 5].map(scale.word));
const CELL = SCHEMA.properties.table.properties.products.items.properties.cells.items.properties;
const UNKNOWN_WORDS = CELL.word.enum.filter((word) => !LEVEL_WORDS.includes(word));

/** The scale that fits more cells. So one wrong cell is named, and not all the others. */
function scaleOf(cells) {
  const wrong = (scale) =>
    cells.filter((c) => c.level !== null && (c.word !== scale.word(c.level) || c.bar !== scale.bar(c.level))).length;
  return wrong(THREE_STEPS) < wrong(SIX_STEPS) ? THREE_STEPS : SIX_STEPS;
}

const strengthOf = (tag) => (tag === "" ? "none" : tag === "2+" || tag === "1" ? "solid" : "weak");

/** The bar as text. A weak bar has its own sign, so that it never shows as a solid one. */
function glyphsOf(bar, strength) {
  if (bar === null) return "·".repeat(12) + "│" + "·".repeat(8);
  const cells = (strength === "solid" ? "█" : "▒").repeat(bar) + "░".repeat(20 - bar);
  return cells.slice(0, 12) + "│" + cells.slice(12);
}

/**
 * What stands in "behind" after "<product>, <feature>: <text>.", or null if it does not begin with that. In a sentence
 * the feature stands as the agent wrote it: either exactly like the name, or so that featureTitle makes the name of it.
 */
function restOfLine(behind, product, feature, text) {
  if (!behind.startsWith(product + ", ")) return null;
  const line = behind.slice(product.length + 2);
  const end = ": " + text + ".";
  // featureTitle never makes a name that it would change again. So such a name can only stand there exactly.
  if (featureTitle(feature) !== feature) return line.startsWith(feature + end) ? line.slice(feature.length + end.length) : null;
  // The name can hold the text of "end" itself, so the first place is not always the right one. It can be a little
  // longer than its form with a large letter, because that letter can join with the marks behind it.
  for (let at = line.indexOf(end); at >= 0 && at <= feature.length + 4; at = line.indexOf(end, at + 1))
    if (featureTitle(line.slice(0, at)) === featureTitle(feature)) return line.slice(at + end.length);
  return null;
}

function testCell(cell, scale, product, path, out) {
  const fault = (field, message) => out.push(path + "." + field + ": " + message);
  const known = cell.level !== null;
  const level = known ? "level " + cell.level : "an answer that is not known";

  if (known ? cell.word !== scale.word(cell.level) : !UNKNOWN_WORDS.includes(cell.word))
    fault("word", show(cell.word) + " does not fit " + level);
  if ((cell.tag !== "") !== known) fault("tag", show(cell.tag) + " does not fit " + level);
  // Level 5 needs an independent page that was opened. Without one it shows as 4, on both scales.
  if (cell.level === 5 && strengthOf(cell.tag) === "weak")
    fault("level", "5 does not fit the tag " + show(cell.tag));
  if (cell.bar !== (known ? scale.bar(cell.level) : null)) fault("bar", cell.bar + " does not fit " + level);
  if (cell.strength !== (known ? strengthOf(cell.tag) : "none"))
    fault("strength", show(cell.strength) + " does not fit " + (known ? "the tag " + show(cell.tag) : level));
  const text = known ? cell.level + " " + cell.word + " [" + cell.tag + "]" : "? " + cell.word;
  if (cell.text !== text) fault("text", "must be " + show(text));
  if (cell.glyphs !== glyphsOf(cell.bar, cell.strength)) fault("glyphs", "is not the bar that bar and strength give");
  const rest = restOfLine(cell.behind, product, cell.feature, cell.text);
  if (rest === null) fault("behind", "must begin with product, feature and " + show(cell.text));
  else if (!known && rest !== "") fault("behind", "must end after an answer that is not known");
}

function testTable(table, labelOf, withheld, out) {
  const scale = scaleOf(table.products.flatMap((product) => product.cells));
  const seen = new Set();
  table.products.forEach((product, p) => {
    const path = "table.products[" + p + "]";
    const label = labelOf.get(product.key);
    if (seen.has(product.key)) out.push(path + ".key: " + product.key + " stands two times in the table");
    seen.add(product.key);
    if (!label) out.push(path + ".key: " + product.key + " does not stand in labels");
    else
      for (const field of ["product", "maker", "label"])
        if (product[field] !== label[field]) out.push(path + "." + field + ": is not the one that labels has for " + product.key);

    if (withheld && ["tied", "not recommended"].includes(product.label) && product.price !== "withheld")
      out.push(path + ".price: must be withheld for a product with the label " + product.label);

    if (product.cells.length !== table.features.length)
      out.push(path + ".cells: must have one cell for each of the " + table.features.length + " features");
    product.cells.forEach((cell, c) => {
      const at = path + ".cells[" + c + "]";
      if (c < table.features.length && cell.feature !== table.features[c].name) out.push(at + ".feature: is not the feature at this place");
      testCell(cell, scale, product.product, at, out);
    });
  });
  table.against.forEach((block, i) => {
    if (!labelOf.has(block.rival)) out.push("table.against[" + i + "].rival: " + block.rival + " does not stand in labels");
  });
  if ((table.more === "") !== (table.products.length <= 5))
    out.push("table.more: must be empty exactly if there are five products or fewer");
}

/** The states of a run in which price and shops always show, and those in which they never do. The rest is a switch. */
const SHOWN = ["pick", "tie"];
const ALWAYS_WITHHELD = ["failed", "insufficient", "unmatched", "none"];

/**
 * Faults of a features file, each one as "<place>: <what is wrong>". An empty list means that the file is
 * consistent in itself.
 */
export function featuresViolations(file) {
  const form = [];
  const out = [];
  testForm(file, SCHEMA, "", form, out);
  // The tests below read values that only the right form has.
  if (form.length) return [...form, ...out];

  // --- State and broken parts ---
  const { broken, version, rules } = file.check;
  const aboutPick = broken.some((part) => part.about === "pick");
  if ((file.state === "ok" || file.state === "old") && broken.length)
    out.push("state: " + file.state + " has a broken part");
  if (file.state === "record" && (!broken.length || aboutPick))
    out.push("state: record must have a broken part, and none about the pick");
  if (file.state === "warning" && !aboutPick) out.push("state: warning must have a broken part about the pick");
  // Version 0.2.0 had no check. So its runs have no revision mark and can never show as passed.
  if (file.state === "old" && version !== "0.2.0") out.push("check.version: an old run has 0.2.0");
  if ((version === "0.2.0") !== (rules === "")) out.push("check.rules: must be empty exactly for a run of 0.2.0");
  if (version === "0.2.0" && !["old", "warning"].includes(file.state))
    out.push("state: a run of 0.2.0 is old or warning");

  // --- Labels, pick and what is withheld ---
  const labelOf = new Map();
  const names = new Set();
  let picks = 0;
  file.labels.forEach((label, i) => {
    if (labelOf.has(label.key)) out.push("labels[" + i + "].key: " + label.key + " stands two times");
    else labelOf.set(label.key, label);
    if (names.has(label.product)) out.push("labels[" + i + "].product: two entries have the same name");
    names.add(label.product);
    // This also holds for each withheld run, because the policy "pick" is never withheld.
    if (label.label === "pick" && file.policy !== "pick")
      out.push("labels[" + i + "].label: no product is the pick in this run");
    if (label.label === "pick" && ++picks > 1) out.push("labels[" + i + "].label: a second product has the label pick");
  });
  if (file.policy !== "pick") {
    if (file.pick !== null) out.push("pick: must be null if policy is not pick");
  } else if (!file.labels.some((label) => label.label === "pick" && label.product === file.pick)) {
    out.push("pick: is not the product with the label pick");
  }
  if (file.withheld && file.price !== null) out.push("price: must be null if it is withheld");
  if (SHOWN.includes(file.policy) && file.withheld) out.push("withheld: must be false for " + file.policy);
  if (ALWAYS_WITHHELD.includes(file.policy) && !file.withheld) out.push("withheld: must be true for " + file.policy);

  if (file.table) testTable(file.table, labelOf, file.withheld, out);

  file.removed.forEach((removed, i) => {
    const named = file.labels.find((label) => label.product === removed.product);
    if (named && named.label !== "") out.push("removed[" + i + "].product: a removed product has no label");
    if (file.table?.products.some((product) => product.product === removed.product))
      out.push("removed[" + i + "].product: a removed product does not stand in the table");
  });
  return out;
}
