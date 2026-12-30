// The levels of the products on each feature: tag, shown level, bar, compared products, better rival, notes for the agent.
// The cases stand in evals/feature-cases.json, so that a reader sees input and result beside each other.
import { readFileSync } from "node:fs";
import { quoted } from "../clean.mjs";
import { derive } from "../derive.mjs";
import { levelsOf } from "../levels.mjs";

const cases = JSON.parse(readFileSync(new URL("../../evals/feature-cases.json", import.meta.url), "utf8")).levels;
const failures = [];
let checks = 0;
const equal = (name, got, want) => {
  checks++;
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)];
  if (a !== b) failures.push(name + ": expected " + b + ", got " + a);
};

/** The record of a case. It has only what the levels need. */
function recordOf({ features, products, shortlist = products.map((one) => one.name), pick = products[0].name, runners_up = [] }) {
  const pages = products.flatMap((one) => one.claims);
  const inState = (...states) => pages.filter((page) => states.includes(page.state ?? "opened")).map((page) => page.page);
  return {
    framed_requirements: { need: "A test", features: features.map((name) => ({ name })) },
    triage: { depth: "standard" },
    candidates: products.map(({ name, claims }) => ({
      product: name, maker: "Maker of " + name, recurrence_over_clusters: 9,
      evidence: claims.map((claim) => ({
        claim: "A claim.", source_cluster_id: claim.cluster, affiliate_or_sponsored_flag: claim.paid ?? false, features: claim.about,
        provenance: {
          url: claim.page, owner: claim.owner, date: claim.date, source_class: claim.class ?? "professional_review",
          access_tier: claim.state === "search" ? "search" : "fetch",
        },
      })),
    })),
    shortlist: shortlist.map((name) => ({
      product: name,
      fundamentals_card: {
        fundamentals: products.find((one) => one.name === name).levels.map(({ feature, ...entry }) => ({ dimension: feature, finding: "It works.", ...entry })),
      },
    })),
    pick: pick === null ? null : { product: pick },
    runners_up: runners_up.map((product) => ({ product })),
    search_universe: { sources_hit: inState("opened", "search", "failed"), sources_failed_or_blocked: inState("failed") },
  };
}

/** The view of a case. The fields that say who is eligible, and in which order, come from the case. */
function viewOf(one) {
  const view = derive(recordOf(one), { version: "0.3.0", switches: { LEVEL_STEPS: one.steps } });
  const { removed = [], shortlist = one.products.map((product) => product.name), order = shortlist } = one;
  const keyOf = (name) => view.products.find((product) => product.shown === name).key;
  const pick = one.pick === undefined ? one.products[0].name : one.pick;
  return {
    ...view,
    order: order.map(keyOf),
    finalists: (one.finalists ?? (pick === null ? [] : [pick])).map(keyOf),
    products: view.products.map((product) => ({ ...product, removed: removed.includes(product.shown), eligible: order.includes(product.shown) })),
  };
}

// The bars as text, written by hand.
const BARS = {
  "null none": "············│········",
  "0 solid": "░░░░░░░░░░░░│░░░░░░░░",
  "4 solid": "████░░░░░░░░│░░░░░░░░",
  "6 solid": "██████░░░░░░│░░░░░░░░",
  "8 solid": "████████░░░░│░░░░░░░░",
  "12 solid": "████████████│░░░░░░░░",
  "16 solid": "████████████│████░░░░",
  "20 solid": "████████████│████████",
  "16 weak": "▒▒▒▒▒▒▒▒▒▒▒▒│▒▒▒▒░░░░",
  "20 weak": "▒▒▒▒▒▒▒▒▒▒▒▒│▒▒▒▒▒▒▒▒",
};
const STRENGTH = { "2+": "solid", 1: "solid", paid: "weak", maker: "weak", search: "weak", "": "none" };
const seen = { bars: new Set(), texts: new Set() };

for (const one of cases) {
  const view = viewOf(one);
  const before = JSON.stringify(view);
  const levels = levelsOf(view);
  const names = new Map(view.products.map((product) => [product.key, product.shown]));
  const named = (keys) => keys.map((key) => names.get(key));
  equal(one.name + ": the result has these parts", Object.keys(levels), ["features", "list", "cells", "compared", "better", "notes"]);
  equal(one.name + ": the view did not change", JSON.stringify(view), before);
  equal(one.name + ": each product has its cells", named(Object.keys(levels.cells)), [...names.values()]);

  const got = {
    cells: (name) => levels.cells[view.products.find((product) => product.shown === name).key],
    list: levels.list,
    compared: named(levels.compared),
    better: levels.better.map(({ key, features }) => [names.get(key), features]),
    notes: levels.notes.map((note) => [note.text, note.do]),
  };
  const { cells = {}, bars = {}, stated_5: stated = {}, ...rest } = one.want;
  for (const [name, want] of Object.entries(cells)) equal(one.name + ": " + name, got.cells(name).map((cell) => cell.text), want);
  for (const [name, want] of Object.entries(bars)) equal(one.name + ": bars of " + name, got.cells(name).map((cell) => cell.bar), want);
  for (const [name, want] of Object.entries(stated)) equal(one.name + ": a stated 5 of " + name, got.cells(name).map((cell) => cell.stated_5), want);
  for (const [part, want] of Object.entries(rest)) equal(one.name + ": " + part, got[part], want);
  equal(one.name + ": id of the notes", levels.notes.every((note) => note.id === "feature"), true);

  // What holds for each cell of each case.
  for (const cell of Object.values(levels.cells).flat()) {
    const where = one.name + ", " + cell.text;
    const [, level, word, tag] = cell.text.match(/^(\d) (\w+) \[(.+)\]$/) ?? [];
    equal(where + ": level, word and tag", [cell.level, cell.word, cell.tag], level === undefined ? [null, cell.text.slice(2), ""] : [Number(level), word, tag]);
    equal(where + ": strength", cell.strength, STRENGTH[cell.tag]);
    equal(where + ": glyphs", cell.glyphs, BARS[cell.bar + " " + cell.strength] ?? "a bar that this test has not");
    equal(where + ": not known has no bar, no pages and no finding", [cell.bar === null, cell.pages.length === 0, cell.finding === null], Array(3).fill(cell.level === null));
    seen.bars.add(cell.bar + " " + cell.strength);
    seen.texts.add(level === undefined ? cell.text : "[" + tag + "]");
  }
}
equal("each bar has a case", [...seen.bars].sort(), Object.keys(BARS).sort());
equal("each tag and each word for not known has a case", [...seen.texts].sort(),
  ["? no source", "? not found", "? not looked up", "? page blocked", "? sources differ", "[1]", "[2+]", "[maker]", "[paid]", "[search]"]);

// --- Pages, dates and texts of a cell -------------------------------------------------------------------------------------
{
  const [lab, blog] = ["https://lab.example/a", "https://blog.example/b"];
  const one = {
    features: ["sound", "battery"],
    products: [{
      name: "Alder Quiet 5",
      levels: [{ feature: "sound", level: 4, finding: "Clear\nspeech ██." }, { feature: "battery", level: 3, finding: " \u200b " }],
      claims: [
        { about: ["battery"], page: blog, owner: "Blog", date: "not a date" },
        { about: ["sound"], page: lab, owner: "Lab" },
        { about: ["sound"], page: lab + "#two", owner: "Lab", date: "2026-08-02" },
        { about: ["sound"], page: "https://shop.example/c", owner: "Shop", paid: true, date: "2026-01-01" },
        { about: ["sound"], page: "https://late.example/d", owner: "Late", state: "search", date: "2026-01-01" },
        { about: ["battery"], page: lab, owner: "Lab", date: "2026-09-09" },
      ],
    }],
  };
  const view = viewOf(one);
  view.products[0].evidence[0].shop = true;
  const [sound, battery] = levelsOf(view).cells.p1;
  equal("only the pages that give the tag, each one time, with its first date", sound.pages, [{ site: "lab.example", date: "2026-08-02", opened: true, shop: false }]);
  equal("a page has the same date for each feature, and keeps the mark of a shop", battery.pages,
    [{ site: "blog.example", date: null, opened: true, shop: true }, { site: "lab.example", date: "2026-08-02", opened: true, shop: false }]);
  equal("the finding is clean", sound.finding, "Clear speech   .");
  equal("a finding with nothing to see is no finding", battery.finding, null);
}
{
  // Each feature has more pages than the ones that give its tag. For a search result all pages count, but not one that failed.
  const [paid, maker, search, failed] = [{ paid: true }, { class: "manufacturer_spec" }, { state: "search" }, { state: "failed" }];
  const about = (feature, pages) => Object.entries(pages).map(([site, more]) => ({ about: [feature], page: "https://" + site + ".example/1", ...more }));
  const claims = [
    ...about("f1", { a: search, b: paid, c: maker, d: paid, e: { ...paid, ...search } }),
    ...about("f2", { a: search, f: maker, e: { ...paid, ...search }, g: maker, h: { ...maker, ...search } }),
    ...about("f3", { a: search, i: failed, e: { ...paid, ...search }, h: { ...maker, ...search } }),
  ];
  const features = ["f1", "f2", "f3"];
  const cells = levelsOf(viewOf({ features, products: [{ name: "Alder Quiet 5", levels: features.map((feature) => ({ feature, level: 4 })), claims }] })).cells.p1;
  equal("the pages behind a paid page, a page of the maker and a search result", cells.map(({ tag, pages }) => [tag, ...pages.map((page) => page.site[0] + (page.opened ? " opened" : " search"))]),
    [["paid", "b opened", "d opened"], ["maker", "f opened", "g opened"], ["search", "a search", "e search", "h search"]]);
}
{
  const view = viewOf({ features: ["sound"], products: [{ name: "Alder Quiet 5", levels: [], claims: [] }] });
  view.features = [
    { name: "noise│cancelling", from: "must_have", enough_means: "20 dB\nor more" }, { name: "weight", from: null, enough_means: " \u200b" },
    { name: "Noise│Cancelling", from: "category", enough_means: "x" }, { name: "size", from: null, enough_means: null },
  ];
  const { features, list } = levelsOf(view);
  equal("the texts of a feature are clean, and an empty one is missing", features, [
    { name: "noise cancelling", from: "must_have", enough_means: "20 dB or more" }, { name: "weight", from: null, enough_means: null },
    { name: "size", from: null, enough_means: null },
  ]);
  equal("the name in the list of equal names is clean", list, { count: 3, twice: ["noise cancelling"] });
  view.features = [" noise", "size\u00a0", "Noise "].map((name) => ({ name, from: null, enough_means: null }));
  const trimmed = levelsOf(view);
  equal("a feature name has no spaces at its ends", [trimmed.features.map((one) => one.name), trimmed.list.twice], [["noise", "size"], ["noise"]]);
}

// --- Text from a page in a note --------------------------------------------------------------------------------------------
for (const { name, text } of JSON.parse(readFileSync(new URL("../../evals/hostile-text.json", import.meta.url), "utf8")).bad) {
  // Each name is also too long for a note.
  const [product, claimed, typed] = [" P", " C", " E"].map((end) => text + end + ' "x" ' + "y".repeat(130));
  const { notes } = levelsOf(derive(recordOf({
    features: ["noise"],
    products: [{ name: product, levels: [{ feature: typed, level: 3, unknown_reason: "not_found" }, { feature: typed }], claims: [{ about: [claimed], page: "https://site-a.example/1" }] }],
  }), { version: "0.3.0" }));
  const [p, c, e] = [product, claimed, typed].map((one) => quoted(one));
  equal("page text in a note, " + name, notes.map((note) => note.text), [
    p + ", claim 1 names the feature " + c + ". It is not in the feature list.", p + " has a level for " + e + ". It is not in the feature list.",
    p + " has both a level and a reason for no level on " + e + ". The level counts.", p + " has the feature " + e + " more than one time. The first entry counts.",
  ]);
  equal("page text in a note, " + name + ": no text ends the quotation", notes.map((note) => note.text.split('"').length), [5, 5, 5, 5]);
}

if (failures.length) throw new Error("levels: " + failures.length + " of " + checks + " checks failed\n  - " + failures.slice(0, 60).join("\n  - "));
console.log("OK — levels: " + checks + " checks passed.");
