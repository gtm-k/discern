// The golden records may get new fields, but nothing that 0.2.0 said in them changes. A golden that breaks a rule is a
// reason to look at the rule or the record, and never a reason to change a claim, an owner or a flag.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { nameKey } from "../clean.mjs";
import { derive } from "../derive.mjs";

const root = new URL("../../", import.meta.url);
const json = (path) => JSON.parse(readFileSync(new URL(path, root), "utf8"));

// Fields that a golden may have now, if the copy of 0.2.0 has none at this place.
const ADDED = new Set([
  "framed_requirements.country", "framed_requirements.features", "framed_requirements.profile_filters", "triage.safety_relevant",
  "candidates[].filter_results", "candidates[].evidence[].features", "shortlist[].fundamentals_card.fundamentals[].level",
  "offers[].product", "offers[].maker",
]);
// Lists that may have more entries behind the old ones. In every other list the number stays.
const LONGER = new Set(["search_universe.queries_run", "search_universe.sources_hit"]);

const isObject = (value) => typeof value === "object" && value !== null;

/** Each place in which "now" says something else than "before", without the permitted additions. */
function changesOf(before, now, path = "") {
  if (!isObject(before) || !isObject(now) || Array.isArray(before) !== Array.isArray(now)) return Object.is(before, now) ? [] : [path];
  const place = path.replace(/\[\d+\]/g, "[]");
  if (Array.isArray(before)) {
    const countIsGood = now.length === before.length || (now.length > before.length && LONGER.has(place));
    return [...(countIsGood ? [] : [path + ".length"]), ...before.flatMap((one, i) => changesOf(one, now[i], path + "[" + i + "]"))];
  }
  return [...new Set([...Object.keys(before), ...Object.keys(now)])].flatMap((key) => {
    const [inside, field] = [path ? path + "." + key : key, place ? place + "." + key : key];
    if (!Object.hasOwn(before, key)) return ADDED.has(field) ? [] : [inside];
    return changesOf(before[key], now[key], inside);
  });
}

const goldens = readdirSync(new URL("evals/golden/", root)).filter((file) => file.endsWith(".json"));
const pair = (file) => [json("evals/compat/0.2.0/" + file), json("evals/golden/" + file)];

test("there are four goldens", () => assert.equal(goldens.length, 4));

for (const file of goldens) {
  test(file + " differs from 0.2.0 only in the permitted additions", () => assert.deepEqual(changesOf(...pair(file)), []));

  test(file + ": each added source is the address of a page that a claim cites", () => {
    const [before, now] = pair(file);
    const cited = now.candidates.flatMap((one) => one.evidence.map((claim) => claim.provenance.url));
    for (const url of now.search_universe.sources_hit.slice(before.search_universe.sources_hit.length)) assert.ok(cited.includes(url), url);
  });
}

// The wrap holds wool, and the buyer of the gift said "no wool". 0.2.0 said it only in free text.
test("gift-recipient.json: an entry with breaks removes the wrap", () => {
  const { removed } = derive(json("evals/golden/gift-recipient.json"), { version: "0.3.0" });
  assert.deepEqual(removed.map(({ shown, recall, limit, confirmed }) => ({ shown, recall, limit, confirmed })),
    [{ shown: "Cashmere-blend Wrap", recall: false, limit: { kind: "profile_filter", rule: "no wool" }, confirmed: true }]);
});

test("a listed feature with no entry shows as not looked up", () => {
  const words = goldens.flatMap((file) => {
    const record = json("evals/golden/" + file);
    const { products, levels } = derive(record, { version: "0.3.0" });
    return products.flatMap(({ key, feature_entries: entries }) => levels.features
      .flatMap(({ name }, i) => (entries.some((entry) => nameKey(entry.feature) === nameKey(name)) ? [] : [levels.cells[key][i].text])));
  });
  assert.deepEqual([...new Set(words)], ["? not looked up"]);
});

for (const [name, change, want] of [
  ["a changed claim", (rec) => { rec.candidates[0].evidence[0].claim += " and more"; }, ["candidates[0].evidence[0].claim"]],
  ["a changed paid flag", (rec) => { rec.candidates[1].evidence[0].affiliate_or_sponsored_flag = true; }, ["candidates[1].evidence[0].affiliate_or_sponsored_flag"]],
  ["a changed owner", (rec) => { rec.candidates[0].evidence[1].provenance.owner = "ForumB"; }, ["candidates[0].evidence[1].provenance.owner"]],
  ["a new claim", (rec) => { rec.candidates[1].evidence.push(rec.candidates[0].evidence[1]); }, ["candidates[1].evidence.length"]],
  ["a new product", (rec) => { rec.candidates.push(rec.candidates[0]); }, ["candidates.length"]],
  ["a new entry on a card", (rec) => { rec.shortlist[1].fundamentals_card.fundamentals.push({ dimension: "comfort", finding: "Soft." }); }, ["shortlist[1].fundamentals_card.fundamentals.length"]],
  ["counterevidence that is gone", (rec) => { rec.shortlist[0].counterevidence = []; }, ["shortlist[0].counterevidence.length", "shortlist[0].counterevidence[0]"]],
  ["counterevidence where there was none", (rec) => { rec.shortlist[1].counterevidence = []; }, ["shortlist[1].counterevidence"]],
  ["an added address before an old source", (rec) => { rec.search_universe.sources_hit.unshift("https://example.com/new"); }, [0, 1, 2].map((i) => "search_universe.sources_hit[" + i + "]")],
  ["an old query that is gone", (rec) => { rec.search_universe.queries_run.pop(); }, ["search_universe.queries_run.length", "search_universe.queries_run[2]"]],
  ["another answer to a question that 0.2.0 answered", (rec) => { rec.triage.safety_relevant = true; }, ["triage.safety_relevant"]],
  ["another pick", (rec) => { rec.pick = { product: "Bose QuietComfort Ultra", maker: "Bose" }; }, ["pick.product", "pick.maker"]],
  ["a reason for the choice", (rec) => { rec.pick_basis = { kind: "value" }; }, ["pick_basis"]],
]) test("the guard finds " + name, () => {
  const [before, now] = pair("electronics-headphones.json");
  change(now);
  assert.deepEqual(changesOf(before, now), want);
});
