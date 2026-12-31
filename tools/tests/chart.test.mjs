// The chart of the comparison: the table for the features file, the lines inside the code block, and the lines below it.
// The good fixtures in evals/features/ are the expected tables. Each result here is made by hand, with the levels of levelsOf.
import { readFileSync } from "node:fs";
import { chartOf } from "../chart.mjs";
import { cellText, displayWidth, featureTitle, fileText } from "../clean.mjs";
import { derive } from "../derive.mjs";
import { featuresViolations } from "../features.mjs";
import { levelsOf } from "../levels.mjs";

const load = (path) => JSON.parse(readFileSync(new URL("../../" + path, import.meta.url), "utf8"));
const failures = [];
let checks = 0;
const equal = (name, got, want) => {
  checks++;
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)];
  if (a !== b) failures.push(name + ": expected " + b + ", got " + a);
};
const copy = (value) => JSON.parse(JSON.stringify(value));

// --- A result made by hand ------------------------------------------------------------------------------------------------

const REASON = { "? not found": "not_found", "? page blocked": "blocked", "? sources differ": "conflict", "? not looked up": "not_checked" };
const SITES = ["site-a.example", "site-b.example", "site-c.example", "site-d.example", "site-e.example"];
const NOTHING = derive({}, { version: "0.3.0" });

/**
 * The result of a run. A cell is its text ("4 good [1]"), or { text, stated, finding, pages }. Each page is { site, date,
 * opened, kind, shop, url }. Without pages the cell gets the ones that its tag needs.
 */
function resultOf({ policy = "pick", withheld = false, steps = 6, depth = "standard", old = false, features, products, limits = 0 }) {
  const list = features.map((one) => ({ name: one, from: null, enough_means: "it works", ...(typeof one === "string" ? {} : one) }));
  const made = products.map((product, p) => {
    const evidence = [];
    const entries = (product.cells ?? []).map((cell, c) => {
      const { text, stated, finding = "It works.", pages } = typeof cell === "string" ? { text: cell } : cell;
      const [, level, tag] = text.match(/^(\d) \w+ \[(.+)\]$/) ?? [];
      const kind = tag === "paid" || tag === "maker" ? tag : "independent";
      const needed = SITES.slice(0, tag === undefined ? 0 : tag === "2+" ? 2 : 1).map((site) => ({ site, date: "2026-08-02" }));
      for (const page of pages ?? needed) {
        const state = (page.opened ?? tag !== "search") ? "opened" : "search";
        const site = page.site ?? "shop-q.example";
        evidence.push({
          candidate: p, n: evidence.length + 1, claim: "TEXT OF A CLAIM", page: state, counts: true, kind: page.kind ?? kind,
          url: page.url ?? "https://" + site + "/" + state, site, date: page.date ?? null, features: [list[c].name], shop: page.shop ?? !page.site,
        });
      }
      // Each site is one group.
      const groups = [...new Set(evidence.map((one) => one.site))];
      for (const one of evidence) one.group = 1 + groups.indexOf(one.site);
      return {
        feature: list[c].name, level: stated ?? (level === undefined ? (text === "? no source" ? 3 : null) : Number(level)),
        unknown_reason: REASON[text] ?? null, finding,
      };
    });
    const [met, all] = [product.met ?? limits, limits];
    return {
      key: product.key ?? "p" + (p + 1), shown: product.name, maker: product.maker ?? "Maker " + (p + 1), label: product.label ?? "",
      removed: product.removed ?? false, eligible: !product.removed, evidence, feature_entries: entries, shortlist: [p],
      limits: Array.from({ length: all }, (_, i) => ({ kind: "must_have", rule: "rule " + i, result: i < met ? "met" : i % 2 ? "not known" : "not recorded" })),
      price: product.price ? { amount: 1, currency: "USD", text: product.price, shop: "ShopQ", verify: true } : null,
      finalist: product.finalist ?? ["pick", "tied", "not recommended"].includes(product.label),
    };
  });
  const keys = (test) => made.filter(test).map((one) => one.key);
  const view = {
    ...NOTHING, old, switches: { ...NOTHING.switches, LEVEL_STEPS: steps }, features: list,
    depth: { ...NOTHING.depth, typed: depth }, limits: Array.from({ length: limits }, (_, i) => ({ kind: "must_have", rule: "rule " + i })),
    finalists: keys((one) => one.finalist), order: keys((one) => one.eligible),
    references: { ...NOTHING.references, runners_up: keys((one) => one.label === "runner-up").map((key) => ({ key })) },
    products: made.map(({ label, finalist, ...product }) => product),
  };
  return { view: { ...view, levels: levelsOf(view) }, policy, withheld, labels: made.map(({ key, label }) => ({ key, label })) };
}

const lineOf = (block, start) => block.find((line) => line.startsWith(start));
const BAR = /[█▒░·]{12}│[█▒░·]{8}/;

/** What holds for the lines of each chart. */
function testBlock(name, { table, block, below }) {
  const shown = table.products.slice(0, 5);
  equal(name + ": no line is wider than 75", block.filter((line) => displayWidth(line) > 75), []);
  equal(name + ": no spaces at the end of a line", block.filter((line) => line !== line.trimEnd()), []);
  // Only the parts of the chart have an empty line between them: count, sentences, features, limits, "more", keys.
  equal(name + ": no empty line inside a part", block.filter((line) => !line.trim()).length, 3 + table.against.length + (table.more ? 1 : 0));
  equal(name + ": no backtick", block.filter((line) => line.includes("`")), []);
  equal(name + ": no hint about a key of the viewer", block.some((line) => /\btab\b|\bEnter\b/.test(line)), false);
  // The keys are the last part, and only they hold a sign of a bar outside of a bar.
  const last = block.lastIndexOf("");
  const [body, keys] = [block.slice(0, last), block.slice(last + 1)];
  const bars = body.filter((line) => BAR.test(line));
  equal(name + ": one bar for each cell of the first five products", bars.length, shown.length * table.features.length);
  const before = bars.map((line) => line.slice(0, line.search(BAR)));
  equal(name + ": all bars start at one column", [...new Set(before.map(displayWidth))], [30]);
  equal(name + ": a space stands before each bar", before.every((text) => text.endsWith(" ")), true);
  equal(name + ": the bars are those of the table", bars.map((line) => line.match(BAR)[0]),
    table.features.flatMap((_, i) => shown.map((product) => product.cells[i].glyphs)));
  equal(name + ": the value stands behind each bar", bars.map((line) => line.slice(line.search(BAR) + 23)),
    table.features.flatMap((_, i) => shown.map((product) => product.cells[i].text)));
  equal(name + ": no other line holds the sign of a bar", body.filter((line) => /[█▒░│]|··/.test(line.replace(BAR, ""))), []);
  equal(name + ": the keys are whole and start at the first column", [keys.some((line) => line.startsWith(" ")), keys.join(" ").replaceAll("  ", " ")],
    [false, table.bar_key.replaceAll("  ", " ") + " " + table.key]);
  // The form for a person who hears the lines.
  equal(name + ": below stand the lines of the first five products", below, shown.flatMap((product) => product.cells.map((cell) => cell.behind)));
  for (const product of shown)
    for (const [i, { feature, text, behind }] of product.cells.entries()) {
      const middle = behind.slice(product.product.length + 2);
      const end = middle.indexOf(": " + text + ".", feature.length - 2);
      equal(name + ": product, feature and answer stand whole in " + behind,
        [behind.startsWith(product.product + ", "), featureTitle(middle.slice(0, end)), feature], [true, feature, table.features[i].name]);
    }
}

// --- The good fixtures -----------------------------------------------------------------------------------------------------

/** The result that belongs to a features file: its levels and pages are read from the lines behind each level. */
function resultFrom(file) {
  const { table } = file;
  const cellFrom = (product, { feature, text, behind }) => {
    const end = behind.indexOf(": " + text + ".", product.length + feature.length);
    const rest = behind.slice(end + text.length + 4);
    const pages = [...rest.replace(/^"[^]*" /, "").matchAll(/(?:([^\s,"]+), )?(?:(\d{4}-\d\d-\d\d), )?(opened|seen only in a search result)\./g)]
      .map(([, site, date, how]) => ({ site, date, opened: how === "opened" }));
    const finding = rest.match(/^"([^]*)" /)?.[1] ?? "Costs 99 USD at ShopQ.";
    return { name: behind.slice(product.length + 2, end), cell: { text, finding, ...(pages.length ? { pages } : {}) } };
  };
  const inTable = new Map(table.products.map((product) => [product.key, product]));
  const total = Math.max(...table.products.map(({ limits }) => Number(limits.match(/of (\d+) met/)?.[1] ?? 0)));
  const names = table.products[0].cells.map((cell) => cellFrom(table.products[0].product, cell).name);
  // The products of the table in their order, and then those that are not in it.
  const labels = [...table.products.map(({ key }) => file.labels.find((one) => one.key === key)), ...file.labels.filter((one) => !inTable.has(one.key))];
  return resultOf({
    policy: file.policy, withheld: file.withheld, limits: total, steps: table.products.some((one) => one.cells.some((cell) => /below|above/.test(cell.word))) ? 3 : 6,
    features: table.features.map(({ mark, enough }, i) => ({ name: names[i], from: { must: "must_have", added: "category", "": "profile" }[mark], enough_means: enough })),
    products: labels.map(({ key, product, maker, label }) => {
      const row = inTable.get(key);
      return {
        key, name: product, maker, label, removed: !row, cells: row?.cells.map((cell) => cellFrom(product, cell).cell),
        met: row && row.limits.includes("not known") ? total - Number(row.limits.match(/\d+/)[0]) : total,
        price: row?.price === "not found" ? null : row?.price === "withheld" ? "99 USD" : row?.price,
        finalist: ["pick", "tied", "not recommended"].includes(label) || (!row && file.policy === "removed"),
      };
    }),
  });
}

const fixtures = {};
for (const name of ["pick-four", "eight-products", "five-products", "good-text", "recalled-pick", "six-products", "smallest-table", "three-steps", "tie", "tie-one-unproven", "unproven-shown"]) {
  fixtures[name] = load("evals/features/" + name + ".json");
  const want = fixtures[name].table;
  const chart = chartOf(resultFrom(fixtures[name]));
  equal(name + ": note", chart.note, fixtures[name].note);
  for (const part of Object.keys(want).filter((key) => key !== "products")) equal(name + ": " + part, chart.table[part], want[part]);
  equal(name + ": products", chart.table.products.map(({ cells, ...rest }) => rest), want.products.map(({ cells, ...rest }) => rest));
  want.products.forEach((product, p) => product.cells.forEach((cell, c) =>
    equal(name + ": " + cell.behind, chart.table.products[p].cells[c], cell)));
  equal(name + ": the keys of the table have the order of the features file", Object.keys(chart.table), Object.keys(want));
  testBlock(name, chart);
}

// The whole block, column by column.
equal("pick-four: block", chartOf(resultFrom(fixtures["pick-four"])).block, `We know 15 of 20 answers. 1 of them rests on a search result only.

Alder Quiet 5 (pick) against Birch Hush
  Better:      noise cancelling, iPhone controls
  Maybe worse: battery life (the pick has only a search result)
  Cannot say:  comfort, folds small

Noise cancelling (must). Enough: 20 dB or more against steady engine noise
  Alder Quiet 5 (pick)        ████████████│████████  5 great [2+]
  Birch Hush (runner-up)      ████████████│░░░░░░░░  3 meets [1]
  Cedar Calm Pro (runner-up)  ████████░░░░│░░░░░░░░  2 weak [1]
  Dogwood Still 2             ▒▒▒▒░░░░░░░░│░░░░░░░░  1 poor [paid]
Battery life. Enough: 20 hours or more between charges
  Alder Quiet 5 (pick)        ▒▒▒▒▒▒▒▒▒▒▒▒│░░░░░░░░  3 meets [search]
  Birch Hush (runner-up)      ████████████│████░░░░  4 good [1]
  Cedar Calm Pro (runner-up)  ············│········  ? not found
  Dogwood Still 2             ▒▒▒▒▒▒▒▒░░░░│░░░░░░░░  2 weak [maker]
Comfort. Enough: 3 hours without pressure
  Alder Quiet 5 (pick)        ████████████│████░░░░  4 good [1]
  Birch Hush (runner-up)      ············│········  ? sources differ
  Cedar Calm Pro (runner-up)  ▒▒▒▒▒▒▒▒▒▒▒▒│░░░░░░░░  3 meets [paid]
  Dogwood Still 2             ████████████│████░░░░  4 good [1]
Folds small. Enough: 1 coat pocket holds it
  Alder Quiet 5 (pick)        ············│········  ? not looked up
  Birch Hush (runner-up)      ▒▒▒▒▒▒▒▒▒▒▒▒│░░░░░░░░  3 meets [maker]
  Cedar Calm Pro (runner-up)  ░░░░░░░░░░░░│░░░░░░░░  0 none [1]
  Dogwood Still 2             ············│········  ? page blocked
iPhone controls (added). Enough: 3 buttons that work with an iPhone
  Alder Quiet 5 (pick)        ████████████│░░░░░░░░  3 meets [2+]
  Birch Hush (runner-up)      ████████░░░░│░░░░░░░░  2 weak [1]
  Cedar Calm Pro (runner-up)  ············│········  ? no source
  Dogwood Still 2             ████████████│████████  5 great [1]

Hard limits and price seen
  Alder Quiet 5 (pick)        2 of 2 met   198 USD
  Birch Hush (runner-up)      2 of 2 met   159 USD
  Cedar Calm Pro (runner-up)  1 not known  not found
  Dogwood Still 2             2 of 2 met   210 USD

█ rests on independent pages that were opened  ▒ rests on weaker evidence
· Discern does not know  │ from here on it is enough
[2+] two or more independent sources, page opened. [1] one such source.
[paid] a paid page, no independent page opened.
[maker] a page of the maker, no independent page opened.
[search] seen only in a search result. ? Discern does not know.`.split("\n"));

{
  const { block } = chartOf(resultFrom(fixtures.tie));
  equal("tie: the line about the tie stands on its own line below the count line", block.slice(0, 4), [
    "We know 8 of 9 answers. 1 of them rests on a search result only.", "These products are tied. Choose by the row that matters most to you.", "",
    "Maple Glow 3 (tied) against Oak Lumen",
  ]);
}

// --- Sentences ---------------------------------------------------------------------------------------------------------------

for (const { name, features, first, second, want } of load("evals/feature-cases.json").against) {
  const { table, block } = chartOf(resultOf({ features, products: [first, second] }));
  equal("against, " + name, table.against, want === null ? [] : [{ rival: "p2", lines: want }]);
  equal("against, " + name + ": the lines stand in the block", want === null || block.join(" ").replace(/\s+/g, " ").includes(want.join(" ").replace(/\s+/g, " ")), true);
}
{
  // A very long name is told by its place, and nobody works out a key for it.
  const of = (length, letter = "é") => chartOf(resultOf({
    features: ["noise"], products: [{ name: letter.repeat(length), label: "runner-up", cells: ["4 good [search]"] }, { name: "Birch", cells: ["3 meets [1]"] }],
  })).table.against[0].lines[1];
  equal("a name of 100 characters", of(100), "  Maybe better: noise (" + "é".repeat(100) + " has only a search result)");
  equal("a name of 60 emoji, which are 120 units in a string", of(60, "😀"), "  Maybe better: noise (" + "😀".repeat(60) + " has only a search result)");
  equal("a name of 101 characters", of(101), '  Maybe better: noise (the first product named "' + "é".repeat(101) + '" has only a search result)');
}

// --- Lines behind each level ----------------------------------------------------------------------------------------------------

{
  const pages = [
    { site: "site-a.example", date: null, opened: true }, { site: "site-a.example", date: "2026-08-02", opened: true },
    { site: "site-b.example", date: "2026-07-01", opened: false }, { site: "site-c.example", date: "2026-07-02", opened: true, kind: "paid" },
    { site: "alder.example", date: "2026-07-03", opened: true, kind: "maker" },
  ];
  const cells = [
    { text: "3 meets [1]", finding: "Ran 31 hours.", pages }, { text: "4 good [1]", finding: " \n", pages: [{ site: "site-b.example" }] },
    { text: "4 good [search]", stated: 5, finding: "x".repeat(200) }, "? page blocked",
  ];
  const features = ["battery life", "comfort", "noise", "weight"];
  const rest = { name: "Birch Hush", label: "runner-up", cells: cells.slice(0, 1) };
  const behind = (more) => chartOf(resultOf({ features, products: [{ name: "Alder Quiet 5", label: "pick", cells }, rest], ...more })).below;
  equal("only the page that gives the tag, one time", behind()[0], 'Alder Quiet 5, battery life: 3 meets [1]. "Ran 31 hours." site-a.example, 2026-08-02, opened.');
  equal("no finding, and no date", behind()[1], "Alder Quiet 5, comfort: 4 good [1]. site-b.example, opened.");
  equal("a stated 5, and a finding is never cut", behind()[2],
    'Alder Quiet 5, noise: 4 good [search]. The agent stated 5; no independent page was opened. "' + "x".repeat(200) + '" site-a.example, 2026-08-02, seen only in a search result.');
  equal("a stated 5 with no finding", chartOf(resultOf({ features: ["noise"], products: ["Alder", "Birch"].map((name) => ({ name, cells: [{ text: "4 good [paid]", stated: 5, finding: null }] })) })).below[0],
    "Alder, noise: 4 good [paid]. The agent stated 5; no independent page was opened. site-a.example, 2026-08-02, opened.");
  equal("not known", behind()[3], "Alder Quiet 5, weight: ? page blocked.");
  equal("no line holds the text of a claim", behind().some((line) => line.includes("CLAIM")), false);

  // The same product in a withheld run. The third page is the page of a shop that sells it.
  cells[2].pages = [{ site: "shop-q.example", date: "2026-08-02", opened: false, shop: true }];
  const products = [{ name: "Alder Quiet 5", label: "not recommended", cells }, { name: "Birch Hush", label: "runner-up", cells }];
  const hidden = chartOf(resultOf({ features, products, policy: "unproven", withheld: true })).below;
  equal("withheld: a finalist has no finding and no page of a shop", hidden.slice(4), [
    "Alder Quiet 5, battery life: 3 meets [1]. site-a.example, 2026-08-02, opened. The finding is in the record.",
    "Alder Quiet 5, comfort: 4 good [1]. site-b.example, opened.",
    "Alder Quiet 5, noise: 4 good [search]. The agent stated 5; no independent page was opened. 2026-08-02, seen only in a search result. The finding is in the record.",
    "Alder Quiet 5, weight: ? page blocked.",
  ]);
  equal("withheld: a rival keeps its finding and its pages", hidden[2],
    'Birch Hush, noise: 4 good [search]. The agent stated 5; no independent page was opened. "' + "x".repeat(200) + '" shop-q.example, 2026-08-02, seen only in a search result.');
}

// --- Withheld states ----------------------------------------------------------------------------------------------------------------

{
  const cells = ["4 good [1]", "3 meets [search]"];
  const shop = { finding: "Costs 99 USD.", pages: [{ site: "shop-q.example", shop: true }] };
  const own = (label, more) => ({ name: "Alder Quiet 5", label, price: "99 USD", finalist: true, cells: cells.map((text) => ({ text, ...shop })), ...more });
  const birch = { name: "Birch Hush", label: "runner-up", price: "59 USD", cells: ["3 meets [1]", "3 meets [1]"] };
  const cedar = { name: "Cedar Calm", label: "runner-up", price: "49 USD", cells: ["3 meets [1]", "4 good [1]"] };
  const tied = own("tied", { name: "Dogwood Still" });
  const versus = ["Birch Hush (runner-up) against Cedar Calm", "  Worse:       battery"];
  for (const [name, policy, products, order, prices, lines] of [
    ["the rule check could not run", "failed", [own(""), birch, cedar], ["Alder Quiet 5()", "Birch Hush(runner-up)", "Cedar Calm(runner-up)"], ["withheld", "59 USD", "49 USD"], null],
    ["no recommendation, with a pick", "insufficient", [own(""), birch, cedar], ["Alder Quiet 5()", "Birch Hush(runner-up)", "Cedar Calm(runner-up)"], ["withheld", "withheld", "withheld"], null],
    ["no recommendation, without a pick", "insufficient", [birch, cedar], ["Birch Hush(runner-up)", "Cedar Calm(runner-up)"], ["withheld", "withheld"], versus],
    ["the pick is removed", "removed", [own("", { removed: true }), birch, cedar], ["Birch Hush(runner-up)", "Cedar Calm(runner-up)"], ["59 USD", "49 USD"], versus],
    ["the pick fits no product", "unmatched", [birch, cedar], ["Birch Hush(runner-up)", "Cedar Calm(runner-up)"], ["59 USD", "49 USD"], versus],
    ["the pick is not proven", "unproven", [own("not recommended"), birch, cedar], ["Birch Hush(runner-up)", "Cedar Calm(runner-up)", "Alder Quiet 5(not recommended)"], ["59 USD", "49 USD", "withheld"], versus],
    ["the pick is not proven, with one rival", "unproven", [own("not recommended"), birch], ["Birch Hush(runner-up)", "Alder Quiet 5(not recommended)"], ["59 USD", "withheld"], null],
    ["no price of the pick was found", "unproven", [own("not recommended", { price: null }), { ...birch, price: null }], ["Birch Hush(runner-up)", "Alder Quiet 5(not recommended)"], ["not found", "withheld"], null],
    ["no recommendation, and no price was found", "insufficient", [own("", { price: null }), { ...birch, price: null }], ["Alder Quiet 5()", "Birch Hush(runner-up)"], ["withheld", "withheld"], null],
    ["one of two tied products is not proven", "unproven", [own("not recommended"), tied, birch], ["Dogwood Still(tied)", "Birch Hush(runner-up)", "Alder Quiet 5(not recommended)"], ["withheld", "59 USD", "withheld"], null],
    ["no single pick", "none", [birch, cedar], ["Birch Hush(runner-up)", "Cedar Calm(runner-up)"], ["59 USD", "49 USD"], versus],
  ]) {
    const chart = chartOf(resultOf({ policy, withheld: true, features: ["noise", "battery"], products }));
    const text = JSON.stringify(chart);
    equal("withheld, " + name + ": products", chart.table.products.map((one) => one.product + "(" + one.label + ")"), order);
    equal("withheld, " + name + ": prices", chart.table.products.map((one) => one.price), prices);
    equal("withheld, " + name + ": sentences", chart.table.against.flatMap((one) => one.lines), lines ?? []);
    equal("withheld, " + name + ": no price, no shop, no finding and no pick", ["99 USD", "shop-q", "ShopQ", "Costs", "(pick)", '"pick"', "the pick"].filter((one) => text.includes(one)), []);
    equal("withheld, " + name + ": only a tie has the line about a tie", text.includes("These products are tied"), false);
    testBlock("withheld, " + name, chart);
  }
  equal("a tie has both labels, prices and the sentences",
    chartOf(resultOf({ policy: "tie", features: ["noise", "battery"], products: [own("tied"), tied, birch] })).table.products.map((one) => [one.label, one.price]),
    [["tied", "99 USD"], ["tied", "99 USD"], ["runner-up", "59 USD"]]);
}

// --- Width ------------------------------------------------------------------------------------------------------------------------------

{
  const text28 = (i) => ("feature " + i + " with a long name ").padEnd(28, "x");
  const all = ["5 great [2+]", "3 meets [search]", "? sources differ", "0 none [1]", "2 weak [maker]", "3 meets [paid]"];
  const turned = (i) => [...all.slice(i % 6), ...all.slice(0, i % 6)];
  const names = [
    "Larch Soft Travel Pillow Series 900", "abcdefghijabcdefghijabcdefghijabcdefghij", "静音耳机五号静音耳机五号静音耳机五号", "Cafe\u0301 ".repeat(8).trim(),
    "👨‍👩‍👧".repeat(16), "Nettle Firm Side Sleeper Cushion 22", "Olive Feather Free Travel Roll Plus", "Poplar Memory Foam Half Moon Mark 4",
  ];
  const result = resultOf({
    limits: 2, features: Array.from({ length: 6 }, (_, i) => ({ name: text28(i), from: i % 2 ? "category" : "must_have", enough_means: "a long text, ".repeat(9) + "end" })),
    products: names.map((name, i) => ({ name, label: i ? (i < 5 ? "runner-up" : "") : "pick", cells: turned(i), price: "1,099.50 EUR", met: i === 1 ? 1 : 2 })),
  });
  const chart = chartOf(result);
  const { table, block } = chart;
  testBlock("wide", chart);
  equal("wide: the features have 28 characters", table.features.map((one) => one.name.length), Array(6).fill(28));
  // The first column of each product, put together again, is its whole name with its label.
  const group = block.slice(block.findIndex((line) => line.startsWith("Hard limits")) + 1);
  const column = group.slice(0, group.indexOf("")).map((line) => {
    let text = "";
    for (const sign of new Intl.Segmenter("en").segment(line)) if (displayWidth(text + sign.segment) <= 29) text += sign.segment; else break;
    return text.trim();
  });
  equal("wide: each name is whole", column.join("").replace(/ /g, ""), names.slice(0, 5).map((name, i) => fileText(name) + (i ? "(runner-up)" : "(pick)")).join("").replace(/ /g, ""));
  equal("wide: a long word is split at 27 columns", block.filter((line) => line.startsWith("  abc")).at(-1), "  abcdefghijabcdefghijabcdefg 1 not known  1,099.50 EUR");
  equal("wide: joined emoji are split only between two whole ones", block.filter((line) => line.startsWith("  👨")).slice(-2),
    ["  " + "👨‍👩‍👧".repeat(13) + "  2 of 2 met   1,099.50 EUR", "  " + "👨‍👩‍👧".repeat(3) + " (runner-up)"]);
  equal("wide: wide letters", block.filter((line) => line.startsWith("  静")).at(-1), "  静音耳机五号静音耳机五号静  2 of 2 met   1,099.50 EUR");
  equal("wide: one block of sentences, against the second product", table.against.map((one) => one.rival), ["p2"]);
  equal("wide: the other three are named", table.more, 'Also compared: "' + names.slice(5).join('", "') + '". The viewer shows them.');
  const parts = block.join("\n").split("\n\n");
  equal("wide: order of the parts", parts.map((part) => part.split(/[ \n]/, 1)[0]), ["We", "Larch", "Feature", "Hard", "Also", "█"]);
  equal("wide: the count line covers all eight products", block[0], "We know 40 of 48 answers. 8 of them rest on a search result only.");
  equal("wide: lines of the sentences go on below their text", parts[1].split("\n"), [
    "Larch Soft Travel Pillow Series 900 (pick) against",
    "  abcdefghijabcdefghijabcdefghijabcdefghij",
    "  Maybe better: feature 0 with a long name x",
    "                (abcdefghijabcdefghijabcdefghijabcdefghij has only a search",
    "                result)",
    "  Maybe worse: feature 3 with a long name x",
    "               (abcdefghijabcdefghijabcdefghijabcdefghij has only a page of",
    "               the maker), feature 4 with a long name x (the pick has only",
    "               a page of the maker;",
    "               abcdefghijabcdefghijabcdefghijabcdefghij has only a paid",
    "               page), feature 5 with a long name x (the pick has only a",
    "               paid page)",
    "  Cannot say:  feature 1 with a long name x, feature 2 with a long name x",
  ]);
  equal("wide: the line of a feature goes on with an indent of 2", parts[2].split("\n").slice(0, 3), [
    "Feature 0 with a long name x (must). Enough: a long text, a long text, a",
    "  long text, a long text, a long text, a long text, a long text, a long",
    "  text, a long text, end",
  ]);
}
{
  // With the label the first name has 27 columns, the second one 28 and the third one 29.
  const products = [["pick", 20], ["runner-up", 16], ["runner-up", 17]].map(([label, length]) => ({ name: "n".repeat(length), label, cells: ["3 meets [1]"] }));
  const { block } = chartOf(resultOf({ features: ["noise"], products }));
  equal("a name of 27 columns fits, and a longer one goes on in the next line", block.filter((line) => line.startsWith("  n") || line.startsWith("  (")).slice(0, 5), [
    "  " + "n".repeat(20) + " (pick)", "  " + "n".repeat(16), "  (runner-up)", "  " + "n".repeat(17), "  (runner-up)",
  ].map((line, i) => (i === 2 || i === 4 ? line : line.padEnd(30) + "████████████│░░░░░░░░  3 meets [1]")));
}

// --- Names that are written from right to left ------------------------------------------------------------------------------------------

{
  // Behind such a name stands U+200E, so that no display moves the bar or the number to the other side of the name.
  const mark = "\u200e";
  const names = [["אלדר 5", "pick"], ["אוזניות שקטות מאוד לנסיעות Studio Wireless Edition", "runner-up"], ["سماعة الهدوء", ""], ["Birch Hush", ""], ["Cedar שקט Calm Travel Edition Two Plus Three", ""]];
  const { table, block } = chartOf(resultOf({ features: ["noise"], limits: 1, products: names.map(([name, label]) => ({ name, label, cells: ["3 meets [1]"], price: "9 USD" })) }));
  const rows = (value) => [
    "  אלדר 5" + mark + " (pick)               " + value,
    "  אוזניות שקטות מאוד לנסיעות" + mark + "  " + value, "  Studio Wireless Edition", "  (runner-up)",
    "  سماعة الهدوء" + mark + "                " + value,
    "  Birch Hush                  " + value,
    "  Cedar שקט Calm Travel" + mark + "       " + value, "  Edition Two Plus Three",
  ];
  const at = [block.indexOf("Noise. Enough: it works"), block.indexOf("Hard limits and price seen")];
  equal("from right to left: beside a bar", block.slice(at[0] + 1, at[1] - 1), rows("████████████│░░░░░░░░  3 meets [1]"));
  equal("from right to left: beside limits and price", block.slice(at[1] + 1, at[1] + 9), rows("1 of 1 met  9 USD"));
  equal("from right to left: the sign stands only in these lines", [block.filter((line) => line.includes(mark)).length, JSON.stringify(table).includes(mark)], [8, false]);
  // The sign U+200F in a name turns the direction too, also with no such letter. The viewer has the same rule.
  const turned = chartOf(resultOf({ features: ["noise"], products: ["Hush\u200f", "Birch"].map((name) => ({ name, cells: ["3 meets [1]"] })) })).block;
  equal("from right to left: a name with U+200F", turned.filter((line) => BAR.test(line)).map((line) => line.slice(0, 9)), ["  Hush\u200f" + mark + " ", "  Birch  "]);
  // A name with a sign of its own keeps it.
  const own = chartOf(resultOf({ features: ["noise"], products: ["ש" + mark + "5", "A" + mark + "5"].map((name) => ({ name, cells: ["3 meets [1]"] })) })).block;
  equal("from right to left: a sign that stands in the name", own.filter((line) => BAR.test(line)).map((line) => line.slice(0, 8)), ["  ש" + mark + "5" + mark + "  ", "  A" + mark + "5   "]);
}

// --- Limits and price ---------------------------------------------------------------------------------------------------------------------

{
  const cells = ["3 meets [1]"];
  const rows = (limits, mets) => {
    const { block, table } = chartOf(resultOf({ limits, features: ["noise"], products: mets.map((met, i) => ({ name: "N" + i, met, price: "9 USD", cells })) }));
    const start = block.indexOf("Hard limits and price seen") + 1;
    return [table.products.map((one) => one.limits), block.slice(start, start + mets.length).map((line) => line.slice(30))];
  };
  equal("limits: none recorded", rows(0, [0, 0]), [["none recorded", "none recorded"], ["none recorded  9 USD", "none recorded  9 USD"]]);
  equal("limits: the price starts two spaces behind the longest text", rows(3, [3, 3]), [["3 of 3 met", "3 of 3 met"], ["3 of 3 met  9 USD", "3 of 3 met  9 USD"]]);
  equal("limits: the number of the others, also those with no entry", rows(3, [3, 1]), [["3 of 3 met", "2 not known"], ["3 of 3 met   9 USD", "2 not known  9 USD"]]);
  const priceOf = (price) => {
    const { block } = chartOf(resultOf({ features: ["noise"], products: [{ name: "N0", price, cells }, { name: "N1", price: "9 USD", cells }] }));
    const start = block.indexOf("Hard limits and price seen") + 1;
    return block.slice(start, block.indexOf("", start));
  };
  const [first, last] = ["  N0                          none recorded  ", "  N1                          none recorded  9 USD"];
  // The column of the price has 30 places here.
  equal("limits: a price that fills its column", priceOf("9".repeat(26) + " USD"), [first + "9".repeat(26) + " USD", last]);
  equal("limits: a price that is longer than its column goes on below it", priceOf("9".repeat(27) + " USD"), [first + "9".repeat(27), " ".repeat(45) + "USD", last]);
  equal("limits: a price of one long word", priceOf("9".repeat(31)), [first + "9".repeat(30), " ".repeat(45) + "9", last]);
  equal("limits: only the products that show count for the column", rows(3, [3, 3, 3, 3, 3, 0])[1], Array(5).fill("3 of 3 met  9 USD").concat(""));
}

// --- What is enough -------------------------------------------------------------------------------------------------------------------------

{
  const enough = ["LDAC at 990 kbit/s", "blocks steady engine noise", null, " "];
  const { table, block } = chartOf(resultOf({
    features: enough.map((enough_means, i) => ({ name: "f" + i, enough_means })), products: ["A", "B"].map((name) => ({ name, cells: Array(4).fill("3 meets [1]") })),
  }));
  equal("enough keeps each letter, or says that nothing is recorded", table.features.map((one) => one.enough), ["LDAC at 990 kbit/s", "blocks steady engine noise", "not recorded", "not recorded"]);
  equal("enough in the block", lineOf(block, "F1"), "F1. Enough: blocks steady engine noise");
}

// --- The keys ------------------------------------------------------------------------------------------------------------------------------------

{
  // Only the sixth product, which is not drawn, has a search result, and only the seventh one has no answer. The level 0 has a source too.
  const cells = [...Array(5).fill("0 none [1]"), "3 meets [search]", "? not found"];
  const chart = chartOf(resultOf({ features: ["noise"], products: cells.map((cell, i) => ({ name: "N" + i, cells: [cell] })) }));
  testBlock("keys", chart);
  equal("both keys name what all products of the table use, and nothing else", [chart.table.bar_key, chart.table.key], [
    "▒ rests on weaker evidence  · Discern does not know  │ from here on it is enough",
    "[1] one independent source, page opened. [search] seen only in a search result. ? Discern does not know.",
  ]);
}

{
  // The parts of a key have fixed texts. The widest line that fits has 75 columns, and the next one would have 79.
  const keyOf = (...cells) => chartOf(resultOf({ features: ["noise"], products: cells.map((cell, i) => ({ name: "N" + i, cells: [cell] })) })).block;
  const two = "[2+] two or more independent sources, page opened. ? Discern does not know.";
  equal("a line of the key with 75 columns", [displayWidth(two), keyOf("3 meets [2+]", "? not found").at(-1)], [75, two]);
  const parts = ["[1] one independent source, page opened.", "[search] seen only in a search result."];
  equal("a line of the key that would have more than 75 columns", [displayWidth(parts.join(" ")), keyOf("3 meets [1]", "3 meets [search]").slice(-2)], [79, parts]);
  // The line of a feature can have each width.
  const lineWith = (count) => chartOf(resultOf({ features: [{ name: "noise", enough_means: "x".repeat(count - 17) + " y" }], products: [{ name: "A", cells: ["3 meets [1]"] }, { name: "B", cells: ["3 meets [1]"] }] })).block[2];
  equal("a line of a feature with 75 columns, and one with 76", [75, 76].map((count) => { const line = lineWith(count); return [displayWidth(line), line.endsWith(" y")]; }), [[75, true], [74, false]]);
}

// --- Spaces in a text -------------------------------------------------------------------------------------------------------------------------

{
  const { table, block, below } = chartOf(resultOf({ features: [" noise", "size\u00a0"], products: [["5 great [1]", "3 meets [1]"], ["3 meets [1]", "4 good [1]"]].map((cells, i) => ({ name: "N" + i, cells })) }));
  equal("a feature name with spaces at its ends", [table.features.map((one) => one.name), lineOf(block, "Noise"), lineOf(block, "Size"), table.against[0].lines.slice(1), below.slice(0, 2)], [
    ["Noise", "Size"], "Noise. Enough: it works", "Size. Enough: it works", ["  Better:      noise", "  Worse:       size"],
    ['N0, noise: 5 great [1]. "It works." site-a.example, 2026-08-02, opened.', 'N0, size: 3 meets [1]. "It works." site-a.example, 2026-08-02, opened.'],
  ]);
}

{
  // Spaces that do not break a line, and wide ones. A run of them that is longer than a line gives no empty line.
  const [fixed, wide] = ["\u00a0".repeat(60), "\u2003".repeat(140)];
  const products = [{ name: "A" + fixed + "B", label: "pick", cells: ["5 great [1]"], price: "9 USD" }, { name: "Birch 5\u00a0Pro", cells: ["3 meets [1]"] },
    { name: "c".repeat(27) + "  \u00a0 " + "d".repeat(27), cells: ["3 meets [1]"] }];
  const chart = chartOf(resultOf({ features: [{ name: "noise", enough_means: "20 dB" + wide + "or more" }], products }));
  testBlock("a long run of spaces", chart);
  const [head, group, limits] = chart.block.join("\n").split("\n\n").slice(1).map((part) => part.split("\n"));
  equal("a long run of spaces: sentences", head, ["A" + fixed + "B (pick)", "  against Birch 5\u00a0Pro", "  Better:      noise"]);
  equal("a long run of spaces: group", group, [
    "Noise. Enough: 20", "  dB", "  or more", "  A                           ████████████│████████  5 great [1]", "  B (pick)",
    "  Birch 5\u00a0Pro                 ████████████│░░░░░░░░  3 meets [1]", "  " + "c".repeat(27) + " ████████████│░░░░░░░░  3 meets [1]", "  " + "d".repeat(27),
  ]);
  equal("a long run of spaces: limits", limits.slice(0, 4), ["Hard limits and price seen", "  A                           none recorded  9 USD", "  B (pick)", "  Birch 5\u00a0Pro                 none recorded  not found"]);
}

// --- One name, two makers ---------------------------------------------------------------------------------------------------------------------

{
  const { products } = derive({ candidates: [{ product: "Quiet 5", maker: "Alder" }, { product: "Quiet 5", maker: "Birch" }] }, { version: "0.3.0" });
  const cells = [["4 good [1]", "3 meets [search]"], ["3 meets [1]", "3 meets [1]"]];
  const result = resultOf({ features: ["noise", "battery"], products: products.map((one, i) => ({ name: one.shown, maker: one.maker, label: i ? "runner-up" : "pick", cells: cells[i] })) });
  const { table, block, below } = chartOf(result);
  equal("two makers: keys, names and labels", table.products.map(({ key, product, maker, label }) => [key, product, maker, label]),
    [["p1", "Quiet 5 by Alder", "Alder", "pick"], ["p2", "Quiet 5 by Birch", "Birch", "runner-up"]]);
  equal("two makers: a bar for each in each group", ["  Quiet 5 by Alder (pick)     █", "  Quiet 5 by Alder (pick)     ▒", "  Quiet 5 by Birch            █", "  (runner-up)"].map((start) => block.filter((line) => line.startsWith(start)).length), [1, 1, 2, 3]);
  equal("two makers: each text names the maker", [...table.against[0].lines.slice(0, 1), ...below].every((line) => /Quiet 5 by (Alder|Birch)/.test(line)), true);
}

// --- Three steps ---------------------------------------------------------------------------------------------------------------------------------

{
  const chart = chartOf(resultOf({ steps: 3, features: ["f1", "f2", "f3"], products: [
    { name: "Alder", label: "pick", cells: ["5 above [1]", "3 meets [1]", "0 below [1]"] }, { name: "Birch", cells: ["4 above [1]", "2 below [1]", "1 below [1]"] },
  ] }));
  equal("three steps: words in the table", chart.table.products.map((one) => one.cells.map((cell) => cell.text)), [["5 above [1]", "3 meets [1]", "0 below [1]"], ["4 above [1]", "2 below [1]", "1 below [1]"]]);
  equal("three steps: lines of the chart", chart.block.filter((line) => BAR.test(line)).map((line) => line.slice(30)), [
    "████████████│████████  5 above [1]", "████████████│████████  4 above [1]", "████████████│░░░░░░░░  3 meets [1]", "██████░░░░░░│░░░░░░░░  2 below [1]",
    "██████░░░░░░│░░░░░░░░  0 below [1]", "██████░░░░░░│░░░░░░░░  1 below [1]",
  ]);
  equal("three steps: two levels of one step are equal", chart.table.against[0].lines.slice(1), ["  Better:      f2"]);
}

// --- No chart -------------------------------------------------------------------------------------------------------------------------------------

{
  const products = ["Alder", "Birch"].map((name) => ({ name, cells: ["3 meets [1]"] }));
  const removed = (one) => ({ ...one, removed: true });
  const LIGHT = "Quick look: no product was torn down, so there is no comparison chart.";
  const cases = [
    ["the record could not be tested", { view: null, policy: "failed", withheld: true, labels: [] }, "Discern could not test this record."],
    ["a light run", resultOf({ depth: "light", features: ["noise"], products }), LIGHT],
    ["a light run with no product and no list", resultOf({ depth: "light", features: [], products: [] }), LIGHT],
    ["no product", resultOf({ features: ["noise"], products: products.map(removed) }), "There is no product to compare."],
    ["one product", resultOf({ features: ["noise"], products: [removed(products[0]), products[1]] }), "Only one product is left, so there is nothing to compare."],
    ["one product in an old run", resultOf({ old: true, features: [], products: products.slice(1).map((one) => ({ ...one, cells: [] })) }), "Only one product is left, so there is nothing to compare."],
    ["an old run", resultOf({ old: true, features: [], products: products.map(({ name }) => ({ name })) }), "This run has no shared feature list."],
    ["a light and old run with one product", resultOf({ depth: "light", old: true, features: ["noise"], products: products.slice(1) }), LIGHT],
    ["no product in an old run", resultOf({ old: true, features: [], products: [] }), "There is no product to compare."],
    ["one product and no feature list", resultOf({ features: [], products: [{ name: "Alder" }] }), "Only one product is left, so there is nothing to compare."],
    ["an old run with a list and levels", resultOf({ old: true, features: ["noise"], products }), "This run has no shared feature list."],
    ["a standard run with no feature list", resultOf({ features: [], products: products.map(({ name }) => ({ name })) }), "The agent recorded no feature list, so there is no comparison chart."],
    ["a deep run with no feature list", resultOf({ depth: "deep", features: [], products: products.map(({ name }) => ({ name })) }), "The agent recorded no feature list, so there is no comparison chart."],
  ];
  for (const [name, result, note] of cases) equal("no chart, " + name, chartOf(result), { table: null, note, block: [], below: [] });
  equal("a chart has no note", chartOf(resultOf({ features: ["noise"], products })).note, "");
}

// --- Text from a page ------------------------------------------------------------------------------------------------------------------------------

const schema = load("schemas/store-features.schema.json").properties.table;
const freeFields = [];
(function walk(part, path) {
  for (const [name, inner] of Object.entries(part.properties ?? {})) walk(inner, path ? path + "." + name : name);
  if (part.items) walk(part.items, path + "[]");
  if ([part.type].flat().includes("string") && !["enum", "const", "pattern", "format"].some((word) => word in part)) freeFields.push(path);
})(schema, "");
// These hold only text of the program.
const OWN_TEXT = ["known", "bar_key", "key", "products[].limits", "products[].price"];
for (const path of OWN_TEXT) equal("the schema still has the field " + path, freeFields.includes(path), true);
const valuesAt = (value, path) => path.split(".").reduce((all, step) => all.flatMap((one) => (step.endsWith("[]") ? one[step.slice(0, -2)] : [one[step]])), [value]);

const CELLS = [["5 great [2+]", "3 meets [search]"], ["3 meets [1]", "4 good [paid]"], ["? not found", "4 good [maker]"]];
for (const { name, text, short } of load("evals/hostile-text.json").bad) {
  const raw = short ?? text;
  const cells = (row) => CELLS[row % 3].map((one, i) => ({ text: one, finding: raw + " G" + row + i, ...(one === "5 great [2+]" ? { pages: [{ site: raw + " S1", url: "https://lab.example/a" }, { site: raw + " S2", url: "https://lab.example/b" }] } : {}) }));
  const result = resultOf({
    features: [0, 1].map((i) => ({ name: raw + " F" + i, from: "must_have", enough_means: raw + " E" + i })),
    products: Array.from({ length: 6 }, (_, i) => ({ name: raw + " N" + (i + 1), maker: raw + " M" + i, label: i ? "runner-up" : "pick", cells: cells(i), price: "9 USD" })),
  });
  const chart = chartOf(result);
  testBlock("page text, " + name, chart);
  const plain = (one) => fileText(one).replace(/["“”„‟«»＂]/g, "'").toLowerCase();
  // Some of these texts are only signs that become spaces. So each text has an end of its own, which no other text holds.
  const whole = ["F0", "E0", "M0", "G00", "S1", "N1", "N6"].map((end) => plain(raw + " " + end).trim());
  for (const path of freeFields.filter((one) => !OWN_TEXT.includes(one)))
    equal("page text, " + name + ": reaches " + path, valuesAt(chart.table, path).some((one) => whole.some((text) => plain(one).includes(text))), true);
  const behind = chart.table.products[0].cells[0].behind;
  equal("page text, " + name + ": finding and both sites stand in the line", ["G00", "S1", "S2"].filter((one) => !behind.includes(one)), []);
  // The whole features file with this table has no fault.
  const file = copy(fixtures["pick-four"]);
  file.table = chart.table;
  file.labels = chart.table.products.map(({ key, product, maker, label }) => ({ key, product, maker, label }));
  Object.assign(file, { pick: chart.table.products[0].product, policy: result.policy, withheld: result.withheld, removed: [] });
  equal("page text, " + name + ": featuresViolations", featuresViolations(file), []);
}
{
  // Texts that could end the code block, move a column or draw a bar.
  const raw = "``` | ████│···· ";
  const chart = chartOf(resultOf({
    features: [{ name: raw + "f", enough_means: raw + "e" }],
    products: ["a", "b"].map((one, i) => ({ name: raw + one, label: i ? "" : "pick", cells: ["3 meets [1]"] })),
  }));
  testBlock("code block", chart);
  equal("code block: name and row", chart.block.slice(2, 4), [cellText(raw + "f") + ". Enough: " + cellText(raw + "e").trimEnd(), "  ''' |        a (pick)       ████████████│░░░░░░░░  3 meets [1]"]);
}

if (failures.length) throw new Error("chart: " + failures.length + " of " + checks + " checks failed\n  - " + failures.slice(0, 60).join("\n  - "));
console.log("OK — chart: " + checks + " checks passed.");
