// The visual page: its content, its safety and the committed pages in evals/pages/.
// To write the pages again: node tools/tests/page.test.mjs --write
//
// viewer/htmltest reads the committed pages with a real HTML parser and compares the hostile ones with the harmless one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { cleanText } from "../clean.mjs";
import { featuresViolations } from "../features.mjs";
import { pageHtml, STYLE, verdictsOf } from "../page.mjs";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const load = (path) => JSON.parse(read(path));
const copy = (value) => JSON.parse(JSON.stringify(value));

const names = readdirSync(new URL("evals/features/", root)).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
const files = Object.fromEntries(names.map((name) => [name, load("evals/features/" + name + ".json")]));
const corpus = load("evals/hostile-text.json");

/** A copy of a file in which "change" gives each text. */
function withTexts(value, change) {
  if (typeof value === "string") return change(value);
  if (Array.isArray(value)) return value.map((item) => withTexts(item, change));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withTexts(v, change)]));
  return value;
}

/** The numbers of the hostile texts that stand as names in the page "verdict-text". viewer/htmltest names the same ones. */
const IN_VERDICTS = [27, 29, 31, 33];
const hostileNames = IN_VERDICTS.map((number) => corpus.bad[number - 1].clean);
const plainNames = ["Plain one", "Plain two", "Plain three", "Plain four"];
/** The file of a tie with other names for its two products and for the two features in its sentences. */
function verdictFile(texts) {
  const old = ["maple glow 3", "oak lumen", "small foot", "warm light"];
  return withTexts(files.tie, (text) => text.replace(new RegExp(old.join("|"), "gi"), (name) => texts[old.indexOf(name.toLowerCase())]));
}

/** The first hostile file with a harmless word in place of its text. The numbers behind the text stay. */
function plainFile() {
  const { clean, short_clean: short } = corpus.bad[0];
  return { ...withTexts(files["text-01"], (text) => text.replaceAll(clean, "Plain").replaceAll(short, "Plain")), id: files["text-01"].id };
}

/** The file behind each page. The last three stand only here. */
const fileOf = { ...files, "text-plain": plainFile(), "verdict-text": verdictFile(hostileNames), "verdict-plain": verdictFile(plainNames) };
const pages = Object.fromEntries(Object.entries(fileOf).map(([name, file]) => [name, pageHtml(file)]));

if (process.argv.includes("--write")) {
  mkdirSync(new URL("evals/pages/", root), { recursive: true });
  for (const [name, html] of Object.entries(pages)) writeFileSync(new URL("evals/pages/" + name + ".html", root), html);
  console.log(Object.keys(pages).length + " pages written to evals/pages/");
  process.exit(0);
}

// --- A small strict reader for these pages ---------------------------------------------------------------------
// It knows only the form that page.mjs writes, and it throws at everything else. So a sign "<" that no tag explains
// fails here. How a browser reads the page is for the Go test.
const VOID = new Set(["meta"]);
const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&ensp;": "\u2002" };
const plain = (text) => text.replace(/&(?:amp|lt|gt|quot|#39|ensp);|&/g, (e) => {
  assert.ok(e in ENTITIES, "a sign & that is no entity of the page: " + text);
  return ENTITIES[e];
});
function parse(html) {
  assert.ok(html.startsWith("<!doctype html>\n"), "starts with the doctype");
  const top = { tag: "#", attrs: {}, kids: [] };
  let at = 16;
  let here = top;
  const token = /<(\/?)([a-z][a-z0-9]*)((?: [a-zA-Z-]+(?:="[^"<>]*")?)*)(\/?)>|([^<>]+)/y;
  while (at < html.length) {
    if (here.tag === "style") {
      const end = html.indexOf("</style>", at);
      here.kids.push({ text: html.slice(at, end), up: here });
      at = end;
    }
    token.lastIndex = at;
    const m = token.exec(html);
    assert.ok(m, "no tag and no text: " + html.slice(at, at + 60));
    at = token.lastIndex;
    if (m[5] !== undefined) here.kids.push({ text: plain(m[5]), up: here });
    else if (m[1]) {
      assert.equal(m[2], here.tag, "closes the open element");
      here = here.up;
    } else {
      const attrs = {};
      for (const [, name, value] of m[3].matchAll(/ ([a-zA-Z-]+)(?:="([^"]*)")?/g)) attrs[name] = plain(value ?? "");
      const node = { tag: m[2], attrs, kids: [], up: here };
      here.kids.push(node);
      if (!VOID.has(m[2]) && !m[4]) here = node;
    }
  }
  assert.equal(here, top, "every element is closed");
  return top;
}
const all = (node, test, out = []) => {
  for (const kid of node.kids ?? []) {
    if (test(kid)) out.push(kid);
    all(kid, test, out);
  }
  return out;
};
const has = (name) => (node) => (node.attrs?.class ?? "").split(" ").includes(name);
const is = (tag) => (node) => node.tag === tag;
const textOf = (node) => node.text ?? node.kids.map(textOf).join("");
const inside = (node, test) => {
  for (let up = node.up; up; up = up.up) if (test(up)) return true;
  return false;
};
const line = (node) => textOf(node).replace(/\s+/g, " ").trim();
const tree = (file) => parse(pageHtml(file));
const body = (dom) => all(dom, is("body"))[0];
/** The parts below the heading, as a person reads them. */
const below = (dom) => {
  const verdict = all(dom, has("verdict"))[0];
  return [...all(verdict, is("dt")).map((dt) => line(dt) + ": " + line(dt.up.kids.find(is("dd")))), ...all(verdict, has("price")).map(line)];
};
const group = (dom, name) => all(dom, has("f")).find((f) => line(all(f, is("h3"))[0].kids[0]) === name);
/** The look of the one bar inside a node, also of a drawn sample: solid, weak, none, zero or void. */
const sample = (node) => {
  const [track, ...more] = all(node, has("t"));
  const fill = all(track, is("i"));
  assert.ok(more.length === 0 && fill.length <= 1);
  return track.attrs.class.split(" ").slice(1).join(" ") || (has("weak")(fill[0]) ? "weak" : "solid");
};
/** Each row of a group as [name, width, look, value]. */
const rows = (g) => all(g, has("row")).map((row) =>
  [line(all(row, has("who"))[0].kids[0]), all(row, is("i"))[0]?.attrs.style ?? "", sample(row), line(all(row, has("say"))[0])]);
/** What a test of a withheld output means with the label "pick". */
const pickLabels = (dom) => [
  ...all(dom, (n) => /^h[1-6]$/.test(n.tag)).filter((h) => /^Pick\s*[:\u2014]/.test(line(h))),
  ...all(dom, has("tag")).filter((n) => line(n).toLowerCase() === "pick"),
  ...(line(body(dom)).includes("(pick)") ? ["(pick)"] : []),
];

const eachPage = (check) => {
  for (const [name, html] of Object.entries(pages)) {
    try {
      check(parse(html), fileOf[name], html, name);
    } catch (e) {
      e.message = name + ": " + e.message;
      throw e;
    }
  }
};

test("the committed pages are the ones that the program makes", () => {
  const folder = new URL("evals/pages/", root);
  assert.ok(existsSync(folder), "evals/pages is there");
  const wrong = Object.entries(pages)
    .filter(([name, html]) => !existsSync(new URL(name + ".html", folder)) || readFileSync(new URL(name + ".html", folder), "utf8") !== html)
    .map(([name]) => name);
  assert.deepEqual(wrong, [], "these pages differ. Run: node tools/tests/page.test.mjs --write");
  assert.deepEqual(readdirSync(folder).sort(), Object.keys(pages).map((name) => name + ".html").sort(), "one page for each file");
});

test("the files that stand only in this test are valid features files", () => {
  for (const name of ["text-plain", "verdict-text", "verdict-plain"]) assert.deepEqual(featuresViolations(fileOf[name]), [], name);
});

test("the two fonts are those of the site", () => {
  for (const weight of ["500", "700"])
    assert.ok(STYLE.includes(readFileSync(new URL("site/fonts/space-grotesk-" + weight + ".woff2", root)).toString("base64")), weight);
});

test("head: doctype, language, charset first, then the policy, and all before the style", () => {
  eachPage((dom, file, html) => {
    const [page] = dom.kids.filter((k) => k.tag);
    assert.deepEqual([page.tag, page.attrs], ["html", { lang: "en" }]);
    const head = page.kids.find(is("head")).kids.filter((k) => k.tag);
    assert.deepEqual(head[0].attrs, { charset: "utf-8" });
    assert.deepEqual(head[1].attrs, {
      "http-equiv": "Content-Security-Policy",
      content: "default-src 'none'; style-src 'unsafe-inline'; font-src data:",
    });
    assert.deepEqual(head.map((k) => k.tag), ["meta", "meta", "meta", "meta", "title", "style"]);
    assert.ok(html.endsWith("</html>\n") && !html.includes("\r"));
  });
});

test("no page has a script, a link, a form, a frame, an event or an address outside a text", () => {
  const TAGS = new Set(("html head meta title style body div header main section footer h1 h2 h3 p ul li dl dt dd table thead tbody tr th td "
    + "details summary span b strong small i bdi code svg path circle").split(" "));
  const ATTRS = new Set(("lang charset http-equiv content name class style role scope aria-hidden aria-label width height viewBox fill stroke stroke-width "
    + "stroke-linejoin stroke-dasharray d cx cy r").split(" "));
  eachPage((dom) => {
    for (const node of all(dom, (n) => n.tag)) {
      assert.ok(TAGS.has(node.tag), node.tag);
      for (const [name, value] of Object.entries(node.attrs)) {
        assert.ok(ATTRS.has(name), name);
        assert.ok(!/:\/\/|javascript:|url\(/i.test(value), value);
        if (name === "style") assert.match(value, /^width:(?:[1-9]?\d|100)%$/);
        if (name === "aria-label") assert.equal(value, "What the check found");
      }
    }
    const [style] = all(dom, is("style"));
    assert.deepEqual([...textOf(style).matchAll(/url\(([^,)]{0,40})/g)].map((m) => m[1]), Array(2).fill("data:font/woff2;base64"));
    assert.ok(!/@import|:\/\//.test(textOf(style)));
  });
});

test("the parts stand in the order of the specification", () => {
  const eight = copy(files["eight-products"]);
  eight.note = "A note below the chart.";
  const page = line(body(tree(eight)));
  let from = -1;
  for (const part of ["Discern", eight.need, eight.check.line, eight.heading, "Outcome", "Confidence", "Price of the pick: 64 USD at Shop A (verify at checkout).",
    eight.table.known, "Solid: opened independent pages", LEVELS, "Holds the head up in a train", "Keeps its shape for one year", "Also compared:",
    eight.note, eight.table.against[0].lines[0], "Hard limits and price seen", "Removed products", "Facts", "Key to the sources", "Behind each level",
    "Run " + eight.id + ", saved by Discern 0.3.0.", "The check does not prove that a claim is true."]) {
    const at = page.indexOf(part, from + 1);
    assert.ok(at > from, part);
    from = at;
  }
});

test("headings go down without a gap, and every bar is hidden from a screen reader", () => {
  eachPage((dom) => {
    let last = 0;
    const heads = all(dom, (n) => /^h[1-6]$/.test(n.tag)).map((h) => Number(h.tag[1]));
    assert.equal(heads.filter((n) => n === 1).length, 1);
    for (const n of heads) {
      assert.ok(n <= last + 1, "h" + n + " after h" + last);
      last = n;
    }
    for (const drawn of [...all(dom, has("t")), ...all(dom, is("svg")), ...all(dom, has("lim")), ...all(dom, has("base")), ...all(dom, has("dial")), ...all(dom, has("scale"))])
      assert.equal(drawn.attrs["aria-hidden"], "true");
    for (const g of all(dom, has("rows"))) {
      assert.equal(g.tag, "ul");
      for (const row of g.kids.filter((k) => k.tag)) {
        assert.equal(row.tag, "li");
        // The name, the number, the word and the tag are text beside the bar.
        assert.match(line(row), /\S+ (?:[0-5] [a-z]+ \[(?:2\+|1|paid|maker|search)\]|\? [a-z ]+)$/);
      }
    }
  });
});

const LEVELS = "Levels go from 0 to 5. 3 is enough.";
const NO_FIT = "Text that does not fit the bars:";
test("each text of the file stands in its own bdi, and only the title has none", () => {
  const FIXED = new Set(["Discern", "Outcome", "Confidence, from 0 to 1", "Price of the pick: ", ".", "Price and shops are withheld.",
    "Price of the pick: not established.", "How they compare", "Solid: opened independent pages", "Hatched: weaker evidence", "Dots: not known",
    "Empty: level 0", LEVELS, "0", "1", "2", "3 enough", "enough", "4", "5", "Must-have", "Added", "Enough:", "Pick", "Tied", "Runner-up", "Not recommended",
    " ", "\u2002", "[", "]", "Better", "Maybe better", "Worse", "Maybe worse", "Cannot say", "Hard limits and price seen", "Product", "Hard limits",
    NO_FIT, "Price", "by ", "Removed products", "Confirmed", "Not confirmed", "Facts", "Key to the sources", "Behind each level", "Run ",
    ", saved by Discern ", "The check does not prove that a claim is true."]);
  eachPage((dom) => {
    for (const node of all(body(dom), (n) => n.text !== undefined && n.text.trim() !== ""))
      if (!inside(node, is("bdi"))) assert.ok(FIXED.has(node.text), JSON.stringify(node.text));
    const [title] = all(dom, is("title"));
    assert.deepEqual(title.kids.map((k) => k.tag), title.kids.map(() => undefined));
  });
});

test("the title holds the heading, also one that would end the title", () => {
  assert.equal(textOf(all(parse(pages["text-27"]), is("title"))[0]), "Discern: </title><script>alert(1)</script> 1");
  assert.ok(pages["text-27"].includes("<title>Discern: &lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt; 1</title>"));
});

test("the text of each hostile and each good case is on the page letter for letter", () => {
  corpus.bad.forEach((_, i) => {
    const name = "text-" + String(i + 1).padStart(2, "0");
    const { labels, need, facts, removed } = files[name];
    const dom = parse(pages[name]);
    const bdis = new Set(all(body(dom), is("bdi")).map(textOf));
    for (const text of [need, labels[0].product, labels[1].product, facts[1], removed[0].text]) assert.ok(bdis.has(text), name + ": " + text);
  });
  const good = new Set(all(body(parse(pages["good-text"])), is("bdi")).map(textOf));
  for (const item of corpus.good) assert.ok(good.has(item.clean), item.clean);
});

// --- Every free text of the schema ---------------------------------------------------------------------------------
const freeText = [];
(function walk(part, path) {
  const types = [part.type].flat();
  if (types.includes("object")) for (const [name, inner] of Object.entries(part.properties)) walk(inner, path ? path + "." + name : name);
  if (types.includes("array")) walk(part.items, path + "[]");
  if (types.includes("string") && !["enum", "const", "pattern", "format"].some((word) => word in part)) freeText.push(path);
})(load("schemas/store-features.schema.json"), "");
// The id has a pattern, but that permits nearly every sign.
freeText.push("id");
/** Every place of the file that a path like "table.products[].price" names, as { set, at }. "set" takes a function. */
function places(value, path) {
  if (value === null) return [];
  const [first, ...rest] = path.split(/\.|(?=\[\])/);
  const go = (inner) => places(inner, rest.join("."));
  if (first === "[]") return value.flatMap((item, i) => (rest.length ? go(item) : [{ at: [i], set: (change) => { value[i] = change(value[i]); } }])
    .map((p) => (rest.length ? { ...p, at: [i, ...p.at] } : p)));
  return rest.length ? go(value[first]) : [{ at: [], set: (change) => { value[first] = change(value[first]); } }];
}

test("each free text stands on the page, but for the ones that the page leaves out", () => {
  assert.ok(freeText.length >= 26, "the schema has its free texts");
  const NEVER = new Set(["pick", "labels[].product", "labels[].maker", "table.products[].cells[].feature", "table.bar_key"]);
  const BAD = " <7> & co";
  // Many parts have two forms. So the files hold broken parts and none, a table and only a note, one price and those of
  // a tie. And the text stands there alone, before the old text, or before its last sign, so that the page still knows its form.
  const bases = [{ ...files["eight-products"], note: "A note." }, files["pick-four"], files.tie, files["light-run"]];
  const tested = Object.fromEntries(freeText.map((path) => [path, 0]));
  for (const base of bases)
    for (const path of freeText)
      for (let i = 0; i < places(copy(base), path).length; i++)
        for (const change of [() => "Zebra" + BAD, (old) => "Zebra" + BAD + (old ?? ""), (old) => (old ?? "").slice(0, -1) + BAD + (old ?? "").slice(-1)]) {
          const file = copy(base);
          const place = places(file, path)[i];
          place.set(change);
          const found = all(body(tree(file)), (n) => n.text?.includes(BAD));
          const sixth = path.startsWith("table.products[]") && place.at[0] > 4;
          assert.equal(found.length > 0, !NEVER.has(path) && !sixth, path + " " + place.at);
          for (const node of found) assert.ok(inside(node, is("bdi")), path + ": in a bdi");
          tested[path]++;
        }
  assert.deepEqual(freeText.filter((path) => !tested[path]), [], "each free text has a place in one of the files");
  assert.ok(Object.values(tested).reduce((sum, n) => sum + n) > 900);
});

test("names with signs of HTML stand as text in every place, also where the page takes a sentence apart", () => {
  for (const base of ["eight-products", "pick-four", "tie", "three-steps", "recalled-pick", "good-text"]) {
    const { labels, table } = files[base];
    // Without its first letter the name of a feature is the same in a sentence and by itself.
    const known = [...labels.map((label) => label.product), ...table.features.map((feature) => feature.name.slice(1))].sort((a, b) => b.length - a.length);
    const longer = new RegExp(known.map((name) => name.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")).join("|"), "gu");
    const change = (text) => text.replace(longer, (name) => name + " <7> & co");
    const file = withTexts(files[base], change);
    assert.deepEqual(featuresViolations(file), [], base);
    const [dom, before] = [tree(file), parse(pages[base])];
    assert.equal(textOf(body(dom)), change(textOf(body(before))), base);
    assert.deepEqual(against(dom), against(before).map(([verdict, items]) => [verdict, items.map(change)]), base);
    assert.deepEqual(asTyped(dom), [], base);
  }
});

test("the first broken part prints one time if the check line ends with it, and else in the list", () => {
  const recalled = files["recalled-pick"];
  const list = (file) => all(tree(file), has("alarm")).flatMap((ul) => all(ul, is("li"))).map(line);
  assert.deepEqual(list(recalled), [recalled.check.line, recalled.check.broken[1].text, recalled.check.broken[2].text]);
  const other = copy(recalled);
  other.check.line = "WARNING: something else.";
  assert.deepEqual(list(other), [other.check.line, ...other.check.broken.map((b) => b.text)]);
});

test("the first broken part prints again if the check line holds it at another place than its end", () => {
  const file = copy(files["recalled-pick"]);
  const texts = file.check.broken.map(({ text }) => text);
  const shown = () => all(tree(file), has("alarm")).flatMap((ul) => all(ul, is("li"))).map(textOf);
  for (const line of ["WARNING: " + texts[0] + " Look at the list.", texts[0] + " " + texts[1], "WARNING: " + texts[1]]) {
    file.check.line = line;
    assert.deepEqual(shown(), [line, ...texts]);
  }
});

test("the list of broken parts has a name for a screen reader", () => {
  eachPage((dom, { check }) => {
    const lists = all(dom, has("alarm"));
    assert.equal(lists.length, check.broken.length ? 1 : 0);
    for (const ul of lists) assert.deepEqual([ul.tag, ul.attrs["aria-label"]], ["ul", "What the check found"]);
  });
});

// --- Below the heading ------------------------------------------------------------------------------------------------
test("each policy has its parts below the heading, and no others", () => {
  const made = (from, change) => {
    const file = copy(files[from]);
    for (const p of [...file.labels, ...(file.table?.products ?? [])]) if (p.label === "pick") p.label = "";
    if (file.table) file.table.against = []; // no sentence compares a finalist in a withheld state
    return Object.assign(file, { pick: null, price: null, withheld: true, state: "warning", note: "" }, change);
  };
  const thin = { code: "INSUFFICIENT_EVIDENCE", words: "Not enough evidence (THIN_EVIDENCE)" };
  const cases = {
    insufficient: made("pick-four", { policy: "insufficient", heading: "No recommendation", confidence: 0.25, outcome: thin }),
    "insufficient, no candidate": made("pick-four", { policy: "insufficient", heading: "No recommendation", confidence: null, outcome: thin, labels: [], removed: [], sources: null, table: null, note: "There is no product to compare." }),
    unmatched: made("pick-four", { policy: "unmatched", heading: "Pick not matched: Alder Quiet 6 by Alder", outcome: { code: "RECOMMEND", words: "Pick not matched" } }),
    none: made("pick-four", { policy: "none", heading: "No single pick", outcome: { code: "RECOMMEND", words: "No single pick" } }),
  };
  const withheld = "Price and shops are withheld.";
  assert.deepEqual(below(tree(cases.insufficient)), ["Outcome: Not enough evidence (THIN_EVIDENCE)", "Confidence, from 0 to 1: 0.25"]);
  assert.deepEqual(below(tree(cases["insufficient, no candidate"])), ["Outcome: Not enough evidence (THIN_EVIDENCE)"]);
  assert.deepEqual(below(tree(cases.unmatched)), [withheld]);
  assert.deepEqual(below(tree(cases.none)), [withheld]);
  for (const [name, file] of Object.entries(cases)) assert.deepEqual(pickLabels(tree(file)), [], name);
  const none = line(body(tree(cases["insufficient, no candidate"])));
  assert.ok(none.includes("There is no product to compare.") && !/withheld|Removed products/.test(none));

  assert.deepEqual(below(parse(pages["pick-four"])),
    ["Outcome: Recommended with caveats", "Confidence, from 0 to 1: 0.70", "Price of the pick: 198 USD at Shop B (verify at checkout)."]);
  assert.deepEqual(below(parse(pages.tie)),
    ["Outcome: Recommended with caveats", "Confidence, from 0 to 1: 0.66", 'Prices: "Maple Glow 3" 48 USD at Shop A; "Oak Lumen" 48 USD at Shop D (verify at checkout).']);
  assert.deepEqual(below(parse(pages["recalled-pick"])), [withheld]);
  assert.deepEqual(below(parse(pages["tie-one-unproven"])), [withheld]);
  assert.deepEqual(below(parse(pages["untested-record"])), [withheld]);
  assert.deepEqual(below(parse(pages["removed-shown"])), ["Price of the pick: 29 USD at Shop A (verify at checkout)."]);
  assert.deepEqual(below(parse(pages["unproven-shown"])), ["Price of the pick: 28 USD at Shop A (verify at checkout)."]);
  assert.deepEqual(below(parse(pages["old-run"])),
    ["Outcome: " + files["old-run"].outcome.words, "Confidence, from 0 to 1: 0.79", "Price of the pick: not established."]);
  const quiet = copy(files["pick-four"]);
  quiet.confidence = null;
  assert.equal(below(tree(quiet)).some((part) => part.startsWith("Confidence")), false);
  quiet.confidence = 0.625;
  assert.ok(below(tree(quiet)).includes("Confidence, from 0 to 1: 0.63"), "an exact half goes up");
  // 0 is a confidence too. Only null leaves the part out.
  for (const [confidence, shown, on] of [[0, "0.00", 0], [1, "1.00", 10]]) {
    quiet.confidence = confidence;
    assert.ok(below(tree(quiet)).includes("Confidence, from 0 to 1: " + shown), shown);
    const [dial] = all(tree(quiet), has("dial"));
    assert.deepEqual([all(dial, has("on")).length, all(dial, is("i")).length], [on, 10]);
  }
});

test("only a price that starts with the words of a tie prints as it is", () => {
  const file = copy(files["pick-four"]);
  const shown = (price) => {
    file.price = price;
    return textOf(all(tree(file), has("price"))[0]);
  };
  assert.equal(shown("Prices: 48 USD at Shop A."), "Prices: 48 USD at Shop A.");
  // The name of a shop can hold these words, and a price can begin with a part of them.
  for (const price of ["20 USD at Prices: Outlet (verify at checkout)", "Price on request at Shop A", "Prices 20 USD", "Prices:20 USD", "prices: 20 USD", " Prices: 20 USD"])
    assert.equal(shown(price), "Price of the pick: " + price + ".");
});

test("a withheld page has no price of a finalist and no label pick, and the warning comes first after the need", () => {
  for (const [name, file] of Object.entries(files).filter(([, f]) => f.withheld)) {
    const dom = parse(pages[name]);
    assert.deepEqual(pickLabels(dom), [], name);
    assert.ok(!line(body(dom)).includes("Pick:"), name);
    const main = all(dom, is("main"))[0];
    assert.equal(line(all(dom, is("header"))[0]), "Discern " + file.need);
    assert.ok(line(main).startsWith(file.check.line), name);
  }
  const seat = parse(pages["tie-one-unproven"]);
  const table = all(seat, is("tbody"))[0].kids.filter(is("tr")).map((tr) => tr.kids.filter((k) => k.tag).map(line));
  assert.deepEqual(table.map((cells) => cells.at(-1)), files["tie-one-unproven"].table.products.map((p) => p.price));
  assert.equal(table.filter((cells) => cells.at(-1) === "withheld").length, 2);
  assert.equal(all(seat, has("tally")).length, 0);
});

// --- The chart ----------------------------------------------------------------------------------------------------------
/** Puts a level into a cell, with each value that follows from it, so that the file still holds together. */
function setLevel(product, i, level, word, tag, bar) {
  const strength = tag === "2+" || tag === "1" ? "solid" : "weak";
  const cells = (strength === "solid" ? "█" : "▒").repeat(bar) + "░".repeat(20 - bar);
  const text = level + " " + word + " [" + tag + "]";
  Object.assign(product.cells[i], { level, word, tag, text, bar, strength, glyphs: cells.slice(0, 12) + "│" + cells.slice(12) });
  product.cells[i].behind = product.product + ", " + product.cells[i].feature + ": " + text + ".";
}
/** Puts a value like "3 meets [1]" or "? not found" into a cell, with each value that follows from it. */
function setCell(product, i, value) {
  const [, level, word, tag] = value.match(/^(\d) ([a-z]+) \[(.+)\]$/) ?? [];
  if (level) return setLevel(product, i, Number(level), word, tag, { below: 6, above: 20 }[word] ?? level * 4);
  Object.assign(product.cells[i], { level: null, word: value.slice(2), tag: "", text: value, bar: null, strength: "none", glyphs: "·".repeat(12) + "│" + "·".repeat(8) });
  product.cells[i].behind = product.product + ", " + product.cells[i].feature + ": " + value + ".";
}
const validTree = (file) => {
  assert.deepEqual(featuresViolations(file), []);
  return tree(file);
};

test("bars: width from bar, look from strength, value beside it", () => {
  assert.deepEqual(rows(group(parse(pages["pick-four"]), "Noise cancelling")), [
    ["Alder Quiet 5", "width:100%", "solid", "5 great [2+]"],
    ["Birch Hush", "width:60%", "solid", "3 meets [1]"],
    ["Cedar Calm Pro", "width:40%", "solid", "2 weak [1]"],
    ["Dogwood Still 2", "width:20%", "weak", "1 poor [paid]"],
  ]);
  assert.deepEqual(rows(group(parse(pages["pick-four"]), "Folds small")), [
    ["Alder Quiet 5", "", "none", "? not looked up"],
    ["Birch Hush", "width:60%", "weak", "3 meets [maker]"],
    ["Cedar Calm Pro", "", "zero", "0 none [1]"],
    ["Dogwood Still 2", "", "none", "? page blocked"],
  ]);
  const file = copy(files["pick-four"]);
  const [cell] = file.table.products[0].cells;
  for (const strength of ["weak", "none", "", "Solid", null]) {
    cell.strength = strength;
    assert.equal(rows(group(tree(file), "Noise cancelling"))[0][2], "weak", "only the word solid makes a solid bar");
  }
});

test("level 0 is the empty track with each tag, and the legend names it", () => {
  for (const tag of ["2+", "1", "paid", "maker", "search"]) {
    const file = copy(files["smallest-table"]);
    setLevel(file.table.products[1], 0, 0, "none", tag, 0);
    const dom = validTree(file);
    assert.deepEqual(rows(group(dom, "Quiet at night"))[1], ["Zinnia Fan", "", "zero", "0 none [" + tag + "]"]);
    assert.deepEqual(all(all(dom, has("legend"))[0], is("li")).map(line), ["Solid: opened independent pages", "Empty: level 0"]);
  }
});

test("a bar that is not a whole number from 0 to 20 draws no filled part", () => {
  for (const bar of [21, -1, 2.5, "9", null, "20%;background:url(x)", undefined, true, [4]]) {
    const file = copy(files["pick-four"]);
    file.table.products[0].cells[0].bar = bar;
    const [name, width, look, value] = rows(group(tree(file), "Noise cancelling"))[0];
    assert.deepEqual([name, width, look, value], ["Alder Quiet 5", "", bar === null ? "none" : "void", "5 great [2+]"], String(bar));
  }
});

test("the page shows five products at most and names the others", () => {
  const dom = parse(pages["eight-products"]);
  assert.equal(all(dom, has("f")).length, 6);
  for (const g of all(dom, has("f"))) assert.deepEqual(rows(g).map((r) => r[0]), files["eight-products"].table.products.slice(0, 5).map((p) => p.product));
  assert.equal(line(all(dom, has("more"))[0]), files["eight-products"].table.more);
  assert.deepEqual(all(dom, is("details")).map((d) => all(d, is("li")).length), Array(6).fill(5));
});

test("labels: only the pick has the filled look, and a tie has two thick bars", () => {
  const look = (name) => all(all(parse(pages[name]), has("f"))[0], has("row")).map((row) => [has("fin")(row), all(row, has("tag")).map(line).join()]);
  assert.deepEqual(look("pick-four"), [[true, "Pick"], [false, ""], [false, ""], [false, ""]]);
  assert.deepEqual(look("tie"), [[true, "Tied"], [true, "Tied"], [false, ""]]);
  assert.deepEqual(look("tie-one-unproven"), [[true, "Tied"], [false, ""], [false, "Not recommended"]]);
  assert.deepEqual(look("recalled-pick"), [[false, ""], [false, ""]]);
  eachPage((dom, file) => {
    if (file.policy !== "pick") assert.equal(all(dom, (n) => has("tag")(n) && has("pick")(n)).length, 0);
  });
});

test("the legend names only the kinds of bars that the shown products have", () => {
  const legend = (dom) => all(dom, has("legend")).flatMap((ul) => all(ul, is("li"))).map((li) => sample(li) + " | " + line(li));
  const ALL = ["solid | Solid: opened independent pages", "weak | Hatched: weaker evidence", "none | Dots: not known", "zero | Empty: level 0"];
  assert.deepEqual(legend(parse(pages["pick-four"])), ALL);
  assert.deepEqual(legend(parse(pages.tie)), ALL.slice(0, 3));
  assert.deepEqual(legend(parse(pages["smallest-table"])), ALL.slice(0, 1));
  // Level 0 stands only at the seventh product, which the page does not draw.
  assert.deepEqual(legend(parse(pages["eight-products"])), ALL.slice(0, 3));
});

test("a scale with three steps has the word for enough and no numbers", () => {
  const dom = parse(pages["three-steps"]);
  assert.equal(line(all(dom, has("scale"))[0]), "enough");
  assert.equal(all(dom, has("three")).length, 1);
  assert.deepEqual(rows(group(dom, "Stays up in wind")), [
    ["Fern Arc", "width:100%", "solid", "5 above [2+]"],
    ["Ginkgo Dome 2", "width:100%", "weak", "4 above [search]"],
    ["Heath Fold", "width:30%", "solid", "0 below [1]"],
  ]);
  assert.match(STYLE, /\.three \.t::after\{display:none\}/);
  const six = parse(pages.tie);
  assert.equal(line(all(six, has("scale"))[0]), "0123 enough45");
  assert.equal(all(six, has("three")).length, 0);
});

test("the six levels stand also as a sentence that a screen reader reads, and three steps do not", () => {
  eachPage((dom, file, html, name) => {
    const six = all(dom, has("scale")).length === 1 && all(dom, has("three")).length === 0;
    const found = all(body(dom), (n) => n.text?.includes(LEVELS));
    assert.equal(found.length, six ? 1 : 0);
    for (const node of found) assert.ok(!inside(node, (up) => "aria-hidden" in (up.attrs ?? {})));
    if (name === "pick-four") assert.ok(six);
  });
});

test("one cell with below or above makes three steps, also in a product that the page does not draw", () => {
  const scaleWith = (change) => {
    const file = copy(files["eight-products"]);
    for (const product of file.table.products) product.cells.forEach((cell, i) => cell.level !== null && setLevel(product, i, 3, "meets", "1", 12));
    change(file.table.products);
    const dom = validTree(file);
    return [line(all(dom, has("scale"))[0]), all(dom, has("three")).length];
  };
  assert.deepEqual(scaleWith(() => {}), ["0123 enough45", 0]);
  for (const product of [0, 4, 7])
    for (const feature of [0, 5]) {
      assert.deepEqual(scaleWith((products) => setLevel(products[product], feature, 1, "below", "1", 6)), ["enough", 1], "below " + product);
      assert.deepEqual(scaleWith((products) => setLevel(products[product], feature, 4, "above", "1", 20)), ["enough", 1], "above " + product);
    }
});

test("the signs of the text chart stand nowhere on a page", () => {
  eachPage((dom) => assert.doesNotMatch(textOf(body(dom)), /[█▒░│]|··/));
  assert.ok(line(body(parse(pages["good-text"]))).includes("Cel·la Pro"));
});

test("the count line stands above the chart, for a tie with its sentence", () => {
  eachPage((dom, file) => {
    if (!file.table) return;
    const [compare] = all(dom, has("cmp"));
    const parts = all(compare, (n) => ["known", "legend", "scale", "f"].some((name) => has(name)(n))).map((n) => n.attrs.class);
    assert.deepEqual(parts.slice(0, 4), ["known", "legend", "scale", "f"]);
    assert.equal(textOf(all(compare, has("known"))[0]), file.table.known);
  });
  assert.ok(line(all(parse(pages.tie), has("known"))[0]).endsWith("These products are tied. Choose by the row that matters most to you."));
});

test("with no table the note stands in place of the chart, and with a table below it", () => {
  for (const name of ["light-run", "old-run", "untested-record", "removed-shown"]) {
    const dom = parse(pages[name]);
    const text = line(body(dom));
    assert.equal(line(all(dom, has("known"))[0]), files[name].note);
    assert.equal(all(dom, has("t")).length + all(dom, has("tally")).length + all(dom, is("table")).length + all(dom, is("details")).length, 0, name);
    assert.ok(!/Key to the sources|Behind each level|Hard limits and price/.test(text), name);
    assert.equal(text.includes("Facts"), files[name].facts.length > 0, name);
    assert.equal(text.includes("Removed products"), files[name].removed.length > 0, name);
  }
  const both = copy(files["pick-four"]);
  both.note = "Discern could not make a comparison file.";
  const dom = tree(both);
  assert.equal(all(dom, has("f")).length, 5);
  assert.ok(line(all(dom, has("cmp"))[0]).endsWith(both.note));
});

// --- Sentences ------------------------------------------------------------------------------------------------------------
const against = (dom) => all(dom, has("tally")).flatMap((dl) => dl.kids.filter((k) => k.tag))
  .map((row) => [line(row.kids[0]), all(row, is("li")).map((li) => li.kids.map(line).filter(Boolean).join(" | "))]);
/** The text of "against" that does not fit the bars. It stands in one section with a heading of its own, and no verdict stands beside it. */
const asTyped = (dom) => {
  const typed = all(dom, has("typed"));
  const parts = all(dom, is("section")).filter((part) => line(part).includes(NO_FIT));
  assert.equal(parts.length, typed.length ? 1 : 0);
  if (typed.length) {
    assert.deepEqual(all(parts[0], is("h2")).map(textOf), [NO_FIT]);
    assert.deepEqual([all(parts[0], has("typed")).length, against(dom)], [typed.length, []]);
  }
  return typed.map((p) => textOf(p));
};
const allLines = (file) => file.table.against.flatMap(({ lines }) => lines);

test("against: each feature of a line is found by its name, in the order of the file", () => {
  assert.deepEqual(against(parse(pages["pick-four"])), [
    ["Better", ["Noise cancelling", "iPhone controls"]],
    ["Maybe worse", ["Battery life | the pick has only a search result"]],
    ["Cannot say", ["Comfort", "Folds small"]],
  ]);
  // The small form of "Islak" is not the one that a program makes from the large one.
  assert.deepEqual(against(parse(pages["three-steps"])).at(-1), ["Cannot say", ["Islak ağırlık"]]);
  assert.deepEqual(against(parse(pages["good-text"])), [["Better", ["静音耳机 五号"]]]);
  eachPage((dom, file, html, name) => {
    if (!name.startsWith("text-")) assert.deepEqual(asTyped(dom), []);
  });
});

/** The heading of the sentences. */
const headOf = ([first, rival]) => first.product + (first.label && " (" + first.label + ")") + " against " + rival.product;
/** The file with another name for its second product, which is the rival of the sentences. */
function withRival(from, product) {
  const file = copy(files[from]);
  for (const entry of [file.labels.find((label) => label.key === file.table.products[1].key), file.table.products[1]]) entry.product = product;
  file.table.against[0].lines[0] = headOf(file.table.products);
  return file;
}

/**
 * A file whose first product stands against its rival with these features, each one as
 * [name, value of the first product, value of the rival]. The lines are those of the sentences.
 */
function comparing(from, features, lines, rival = files[from].table.products[1].product) {
  const file = withRival(from, rival);
  file.table.features = features.map(([name]) => ({ name, mark: "", enough: "not recorded" }));
  file.table.products.forEach((product, p) => {
    product.cells = features.map(([feature]) => ({ feature }));
    features.forEach(([, ...values], i) => setCell(product, i, values[p] ?? "? not found"));
  });
  file.table.against[0].lines = [file.table.against[0].lines[0], ...lines];
  return file;
}

test("two cells give one verdict and its reason", () => {
  const products = (first, rival, label = "pick") => {
    const { table } = comparing("pick-four", [["Comfort", first, rival]], []);
    table.products[0].label = label;
    return table.products;
  };
  const said = (...values) => {
    const [first, rival] = products(...values);
    const [found] = verdictsOf(first, rival);
    return found && [found.verdict, found.reason].filter(Boolean).join(" | ");
  };
  assert.equal(said("4 good [1]", "3 meets [2+]"), "Better");
  assert.equal(said("0 none [2+]", "1 poor [1]"), "Worse");
  assert.equal(said("3 meets [1]", "3 meets [search]"), null);
  for (const value of ["4 good [1]", "4 good [maker]", "? not found"]) {
    assert.equal(said("? page blocked", value), "Cannot say");
    assert.equal(said(value, "? no source"), "Cannot say");
  }
  const WEAK = { search: "has only a search result", paid: "has only a paid page", maker: "has only a page of the maker" };
  for (const [tag, words] of Object.entries(WEAK)) {
    assert.equal(said("4 good [" + tag + "]", "3 meets [1]"), "Maybe better | the pick " + words);
    assert.equal(said("2 weak [2+]", "3 meets [" + tag + "]"), "Maybe worse | Birch Hush " + words);
    for (const [other, more] of Object.entries(WEAK))
      assert.equal(said("2 weak [" + tag + "]", "3 meets [" + other + "]"), "Maybe worse | the pick " + words + "; Birch Hush " + more);
  }
  // Only a product with the label "pick" is called the pick.
  for (const label of ["tied", "runner-up", ""]) assert.equal(said("4 good [paid]", "3 meets [1]", label), "Maybe better | Alder Quiet 5 has only a paid page");
  // Another product can have a name that reads as "the pick". Its place tells it from the pick. A very long name is not
  // compared at all, so it counts as such a name. Its length is the number of its characters: an emoji is one.
  const named = (name, label, product, ...cells) => {
    const both = products(...cells, label);
    both[product].product = name;
    return verdictsOf(...both)[0].reason;
  };
  for (const name of ["the pick", "The Pick", "THE  PICK", "the pick\u2122", "Q".repeat(101), "\u{1f600}".repeat(101), "the" + "\u200e".repeat(100) + " pick"]) {
    assert.equal(named(name, "pick", 1, "2 weak [1]", "3 meets [maker]"), 'the second product named "' + name + '" has only a page of the maker');
    assert.equal(named(name, "pick", 1, "2 weak [search]", "3 meets [paid]"), 'the pick has only a search result; the second product named "' + name + '" has only a paid page');
    assert.equal(named(name, "tied", 0, "4 good [paid]", "3 meets [1]"), 'the first product named "' + name + '" has only a paid page');
    assert.equal(named(name, "tied", 1, "4 good [paid]", "3 meets [search]"), 'Alder Quiet 5 has only a paid page; the second product named "' + name + '" has only a search result');
    assert.equal(named(name, "pick", 0, "4 good [paid]", "3 meets [1]"), "the pick has only a paid page", "it is the pick");
  }
  for (const name of ["Q".repeat(100), "\u{1f600}".repeat(100), "the pick 2", "the" + "\u200e".repeat(92) + " pic"])
    assert.equal(named(name, "tied", 1, "4 good [1]", "3 meets [search]"), name + " has only a search result");
  // With three steps the levels 0 to 2 are one step, and so are 4 and 5.
  assert.equal(said("5 above [2+]", "4 above [search]"), null);
  assert.equal(said("0 below [1]", "2 below [1]"), null);
  assert.equal(said("3 meets [1]", "2 below [1]"), "Better");
});

test("against: the lines of each good file are exactly those that its cells give", () => {
  const VERDICTS = ["Better", "Maybe better", "Worse", "Maybe worse", "Cannot say"];
  let tested = 0;
  for (const name of names.filter((one) => !one.startsWith("text-"))) {
    for (const { rival, lines } of files[name].table?.against ?? []) {
      const { products, features } = files[name].table;
      const said = verdictsOf(products[0], products.find((one) => one.key === rival)).map((one, i) => ({ ...one, name: features[i].name }));
      const made = VERDICTS.map((verdict) => [verdict, said.filter((one) => one.verdict === verdict)]).filter(([, items]) => items.length)
        .map(([verdict, items]) => ("  " + verdict + ":").padEnd(14) + " " + items.map((one) => one.name + (one.reason && " (" + one.reason + ")")).join(", "));
      // The name of a feature can stand there with a small letter.
      assert.deepEqual(made.map((one) => one.toUpperCase()), lines.slice(1).map((one) => one.toUpperCase().normalize("NFC")), name);
      tested += made.length;
    }
  }
  assert.ok(tested >= 14, String(tested));
});

test("against: a name with a comma or brackets stays whole, and so does a reason with brackets", () => {
  const dom = validTree(comparing("pick-four", [
    ["Noise cancelling", "2 weak [1]", "3 meets [1]"],
    ["Battery life", "2 weak [maker]", "3 meets [paid]"],
    ["Fits a bag, folded (small)", "3 meets [1]", "2 weak [paid]"],
    ["Fits a bag", "1 poor [1]", "2 weak [1]"],
    ["iPhone controls", "3 meets [1]", "3 meets [2+]"],
  ], [
    "  Maybe better: fits a bag, folded (small) (Birch (2025), black has only a paid page)",
    "  Worse:       noise cancelling, fits a bag",
    "  Maybe worse: battery life (the pick has only a page of the maker; Birch (2025), black has only a paid page)",
  ], "Birch (2025), black"));
  assert.deepEqual(against(dom), [
    ["Maybe better", ["Fits a bag, folded (small) | Birch (2025), black has only a paid page"]],
    ["Worse", ["Noise cancelling", "Fits a bag"]],
    ["Maybe worse", ["Battery life | the pick has only a page of the maker; Birch (2025), black has only a paid page"]],
  ]);
  assert.deepEqual(asTyped(dom), []);
});

test("against: a name that holds two others with a comma is told from them by the cells", () => {
  const [better, worse] = [["3 meets [1]", "2 weak [1]"], ["2 weak [1]", "3 meets [1]"]];
  const read = (whole, parts) => {
    const verdicts = [["Better", better], ["Worse", worse]].map(([word, cells]) => [word, [...(whole === cells ? ["Comfort, folds small"] : []), ...(parts === cells ? ["Comfort", "Folds small"] : [])]]);
    const dom = validTree(comparing("pick-four", [["Comfort, folds small", ...whole], ["Comfort", ...parts], ["Folds small", ...parts]],
      verdicts.filter(([, items]) => items.length).map(([word, items]) => ("  " + word + ":").padEnd(15) + items.map((name) => name.toLowerCase()).join(", "))));
    assert.deepEqual(asTyped(dom), []);
    return against(dom);
  };
  assert.deepEqual(read(better, worse), [["Better", ["Comfort, folds small"]], ["Worse", ["Comfort", "Folds small"]]]);
  assert.deepEqual(read(worse, better), [["Better", ["Comfort", "Folds small"]], ["Worse", ["Comfort, folds small"]]]);
  assert.deepEqual(read(better, better), [["Better", ["Comfort, folds small", "Comfort", "Folds small"]]]);
});

// The name of a product comes from the page of a shop. It must not end the reason and go on with a feature.
test("against: the name of a product cannot put a feature into a verdict", () => {
  const read = (from, name, features, lines) => {
    const dom = validTree(comparing(from, features, lines, name));
    assert.deepEqual(asTyped(dom), []);
    return against(dom);
  };
  for (const [name, first, rival, reason] of [
    ["Birch Hush), comfort (Birch", "1", "paid", "Birch Hush), comfort (Birch has only a paid page"],
    ["Quiet 5), comfort, folds small (new", "2+", "search", "Quiet 5), comfort, folds small (new has only a search result"],
    ["the pick has only a paid page), comfort (the pick", "1", "maker", "the pick has only a paid page), comfort (the pick has only a page of the maker"],
    ["Birch has only a paid page), comfort (Birch", "search", "paid", "the pick has only a search result; Birch has only a paid page), comfort (Birch has only a paid page"],
    ["B; the pick has only a paid page), comfort (B", "paid", "search", "the pick has only a paid page; B; the pick has only a paid page), comfort (B has only a search result"],
  ])
    assert.deepEqual(
      read("pick-four", name,
        [["Battery life", "2 weak [" + first + "]", "3 meets [" + rival + "]"], ["Comfort", "3 meets [1]", "3 meets [1]"], ["Folds small", "2 weak [search]", "3 meets [1]"]],
        ["  Maybe worse: battery life (" + reason + "), folds small (the pick has only a search result)"]),
      [["Maybe worse", ["Battery life | " + reason, "Folds small | the pick has only a search result"]]]);

  // In a tie both products stand with their names. Here one name holds a whole reason about the other product.
  const file = withRival("tie", "Maple Glow 3 has only a paid page), small foot (Maple Glow 3");
  const reason = file.table.products[1].product + " has only a search result";
  file.table.against[0].lines[2] = "  Maybe worse: warm light (" + reason + ")";
  assert.deepEqual(against(tree(file)), [["Better", ["Small foot"]], ["Maybe worse", ["Warm light | " + reason]]]);
});

test("against: the name of a product cannot take a feature out of a verdict", () => {
  const line = "  Maybe worse: battery life (the pick has only a search result), comfort (the pick has only a paid page)";
  const file = comparing("pick-four", [["Battery life", "2 weak [search]", "3 meets [1]"], ["Comfort", "2 weak [paid]", "3 meets [1]"]], [line],
    "the pick has only a search result), comfort (the pick");
  assert.deepEqual(against(validTree(file)), [["Maybe worse", ["Battery life | the pick has only a search result", "Comfort | the pick has only a paid page"]]]);
});

test("against: a rival that is called the pick gets no reason that speaks of the pick", () => {
  const cells = [["Battery life", "3 meets [1]", "4 good [maker]"]];
  const why = "has only a page of the maker";
  const read = (name, reason) => against(validTree(comparing("pick-four", cells, ["  Maybe worse: battery life (" + reason + " " + why + ")"], name)));
  const byPlace = (name, place = "second") => "the " + place + ' product named "' + name + '"';
  const other = { "the pick": "The pick", "The pick": "the pick" };
  for (const name of ["the pick", "The pick", "the" + "\u200e".repeat(100) + " pick", "Q".repeat(101)]) {
    assert.deepEqual(read(name, byPlace(name)), [["Maybe worse", ["Battery life | " + byPlace(name) + " " + why]]]);
    for (const wrong of [name, "the pick", byPlace(name, "first"), byPlace(name) + " ", byPlace(other[name] ?? "the pick")]) assert.deepEqual(read(name, wrong), [], wrong);
  }
  const short = "Q".repeat(100);
  assert.deepEqual(read(short, short), [["Maybe worse", ["Battery life | " + short + " " + why]]]);
  assert.deepEqual(read(short, byPlace(short)), []);
});

test("against: hostile names stand in the verdicts as text", () => {
  for (const [page, [first, rival, foot, light]] of [["verdict-text", hostileNames], ["verdict-plain", plainNames]]) {
    const dom = parse(pages[page]);
    assert.deepEqual(against(dom), [["Better", [foot]], ["Maybe worse", [light + " | " + rival + " has only a search result"]]]);
    assert.ok(all(dom, is("h2")).some((head) => textOf(head) === first + " (tied) against " + rival));
  }
});

test("against: each reason that Discern writes is read, and no other text is taken for one", () => {
  const WEAK = { search: " has only a search result", paid: " has only a paid page", maker: " has only a page of the maker" };
  const read = (from, tags, reason) => {
    const features = [["Quiet", "3 meets [1]", "3 meets [1]"], ["Battery life", "4 good [" + tags[0] + "]", "3 meets [" + tags[1] + "]"]];
    return against(validTree(comparing(from, features, ["  Maybe better: Battery life (" + reason + ")"])));
  };
  for (const [from, first, rival] of [["pick-four", "the pick", "Birch Hush"], ["tie", "Maple Glow 3", "Oak Lumen"], ["recalled-pick", "Iris Kettle One", "Juniper Pour"]]) {
    const reasons = Object.entries(WEAK).flatMap(([tag, words]) => [
      [[tag, "1"], first + words],
      [["2+", tag], rival + words],
      ...Object.entries(WEAK).map(([other, more]) => [[tag, other], first + words + "; " + rival + more]),
    ]);
    for (const [tags, reason] of reasons) {
      assert.deepEqual(read(from, tags, reason), [["Maybe better", ["Battery life | " + reason]]]);
      for (const wrong of ["Elm One has only a paid page", first + " has no page", rival + WEAK.search + "; " + first + WEAK.paid, "", first,
        ...reasons.map(([, other]) => other).filter((other) => other !== reason)])
        assert.deepEqual(read(from, tags, wrong), [], wrong);
    }
  }
});

test("against: verdicts stand on the page only if the whole block is the one that the bars give", () => {
  const right = files["pick-four"].table.against[0];
  const [head, better, worse, unknown] = right.lines;
  const read = (blocks, from = "pick-four", change = () => {}) => {
    const file = copy(files[from]);
    change(file);
    file.table.against = blocks;
    const dom = validTree(file);
    const typed = asTyped(dom);
    if (typed.length) assert.deepEqual(typed, allLines(file), "all text, in its order");
    return against(dom).length;
  };
  const block = (...lines) => [{ rival: "p2", lines }];
  assert.equal(read([right]), 3);
  // Two texts that contradict the bars, or that leave out something, show no verdict.
  for (const other of ["Birch Hush (pick) against Alder Quiet 5", "Birch Hush is better than Alder Quiet 5 in each point", "Alder Quiet 5 (pick) against Cedar Calm Pro",
    "Alder Quiet 5 against Birch Hush", "Alder Quiet 5 (tied) against Birch Hush", head + " ", head.toLowerCase(), ""])
    assert.equal(read(block(other, better, worse, unknown)), 0, other);
  for (const lines of [[better, worse, unknown], [head, better, unknown], [head, worse, unknown], [head, better, worse], [head], // something is missing
    [head, unknown, worse, better], [head, worse, better, unknown], [better, head, worse, unknown], // another order
    [head, better, better, worse, unknown], [head, better, worse, unknown, unknown], [head, head, better, worse, unknown], // something is double
    [head, better, worse, unknown, "  Better: comfort, battery life"], [head, better, worse, "", unknown], [head, better, "  Nicer: comfort", worse, unknown], // something more
    [head, "  Better:      weight", worse, unknown], [head, "  Better: noise cancelling, iPhone controls", worse, unknown], [head, better.trim(), worse, unknown]]) // another line
    assert.equal(read(block(...lines)), 0, lines.join("\n"));
  assert.equal(read([right, right]), 0);
  assert.equal(read([right, { rival: "p4", lines: [] }]), 0);
  assert.equal(read([{ ...right, rival: "p4" }]), 0, "the key of another product");
  assert.equal(read([{ ...right, rival: "p3" }]), 0, "the key of a removed product");

  // These lines are right for the third product, but only the second one is compared.
  const third = ["Alder Quiet 5 (pick) against Cedar Calm Pro", "  Better:      noise cancelling", "  Maybe better: comfort (Cedar Calm Pro has only a paid page)", "  Cannot say:  battery life, folds small, iPhone controls"];
  const swap = ({ table: { products } }) => products.splice(1, 2, products[2], products[1]);
  assert.equal(read([{ rival: "p4", lines: third }], "pick-four", swap), 3);
  assert.equal(read([{ rival: "p4", lines: third }]), 0);
  assert.equal(read([right, { rival: "p4", lines: third }]), 0);

  // With no difference there is no block, so a heading alone does not fit either.
  const equal = comparing("pick-four", [["Comfort", "3 meets [1]", "3 meets [paid]"]], []);
  assert.deepEqual(asTyped(validTree(equal)), [head]);
});

test("against: the page adds nothing where the file has no sentence", () => {
  for (const blocks of [[], [{ rival: "p2", lines: [] }], [{ rival: "p2", lines: [] }, { rival: "p4", lines: [] }]]) {
    const file = copy(files["pick-four"]);
    file.table.against = blocks;
    const dom = validTree(file);
    assert.deepEqual([against(dom), asTyped(dom)], [[], []]);
    assert.deepEqual(all(dom, is("h2")).map(line).slice(0, 2), ["How they compare", "Hard limits and price seen"]);
  }
});

/** Gives a product of the table another label, also in the list of labels. */
function setLabel(file, place, label) {
  const product = file.table.products[place];
  for (const entry of [product, file.labels.find(({ key }) => key === product.key)]) entry.label = label;
}

test("against: no verdict compares a finalist whose price is withheld", () => {
  const read = (from, lines, change = () => {}) => {
    const file = copy(files[from]);
    change(file.table.products, file);
    file.table.against = lines.length ? [{ rival: file.table.products[1].key, lines: [headOf(file.table.products), ...lines] }] : [];
    const dom = validTree(file);
    assert.deepEqual(asTyped(dom), against(dom).length ? [] : allLines(file));
    return against(dom).map(([verdict]) => verdict);
  };
  // The first product is a finalist, and in the second case the other one is.
  const seat = ["  Better:      belt lock", "  Cannot say:  easy to mount"];
  assert.deepEqual(read("tie-one-unproven", seat), []);
  assert.deepEqual(read("tie-one-unproven", ["  Worse:       belt lock", "  Cannot say:  easy to mount"], (products) => products.splice(0, 2, products[1], products[0])), []);
  // A finalist that nobody can recommend comes last. With one runner-up beside it, it is the second product.
  assert.deepEqual(read("tie-one-unproven", ["  Maybe worse: belt lock (Rowan Seat One has only a search result)", "  Cannot say:  easy to mount"], (products) => products.splice(0, 1)), []);
  // A finalist can also stand there with no label, and then its price tells it. A runner-up is no finalist, whatever its price says.
  const kettle = ["  Better:      heats fast", "  Cannot say:  quiet"];
  const verdicts = ["Better", "Cannot say"];
  assert.deepEqual(read("recalled-pick", kettle), verdicts);
  for (const place of [0, 1])
    for (const [label, price, shown] of [["", "withheld", []], ["not recommended", "withheld", []], ["runner-up", "withheld", verdicts],
      ["", "52 USD", verdicts], ["", "52 USD, withheld by Shop A", verdicts]])
      assert.deepEqual(read("recalled-pick", kettle, (products, file) => {
        setLabel(file, place, label);
        products[place].price = price;
      }), shown, [place, label, price].join());
  const four = files["pick-four"].table.against[0].lines.slice(1);
  assert.deepEqual(read("pick-four", four, (products) => { products[1].price = "withheld"; }), ["Better", "Maybe worse", "Cannot say"]);
  assert.deepEqual(read("pick-four", four, (products) => { products[0].price = "withheld"; }), []);
  assert.deepEqual(read("unproven-shown", ["  Maybe better: easy to adjust (Lotus Shell has only a search result)", "  Maybe worse: cool in summer (Lotus Shell has only a page of the maker)"]),
    ["Maybe better", "Maybe worse"]);

  // With too little evidence no price shows at all. Then two runners-up can be compared, and a finalist cannot.
  const thin = (first, second) => (products, file) => {
    Object.assign(file, { policy: "insufficient", heading: "No recommendation", pick: null, price: null, withheld: true });
    file.outcome = { code: "INSUFFICIENT_EVIDENCE", words: "Not enough evidence (THIN_EVIDENCE)" };
    products.forEach((product, i) => {
      setLabel(file, i, [first, second][i] ?? "runner-up");
      product.price = "withheld";
    });
  };
  const lines = four.map((one) => one.replace("the pick", "Alder Quiet 5"));
  assert.deepEqual(read("pick-four", lines, thin("runner-up", "runner-up")), ["Better", "Maybe worse", "Cannot say"]);
  for (const labels of [["", "runner-up"], ["runner-up", ""], ["", ""]]) {
    assert.deepEqual(read("pick-four", [], thin(...labels)), []);
    assert.deepEqual(read("pick-four", lines, thin(...labels)), []);
  }
});

test("against: the heading has no brackets for a product with no label", () => {
  const file = copy(files["recalled-pick"]);
  for (const entry of [file.labels.find(({ key }) => key === "p2"), file.table.products[0]]) entry.label = "";
  file.table.against[0].lines[0] = "Iris Kettle One against Juniper Pour";
  assert.equal(against(validTree(file)).length, 2);
  for (const head of ["Iris Kettle One () against Juniper Pour", "Iris Kettle One (runner-up) against Juniper Pour"]) {
    file.table.against[0].lines[0] = head;
    assert.deepEqual(asTyped(validTree(file)), allLines(file));
  }
});

test("against: a line that does not say what the cells say prints as it is, with all lines beside it", () => {
  const FEATURES = [["Noise cancelling", "4 good [1]", "3 meets [1]"], ["Battery life", "2 weak [search]", "3 meets [1]"], ["Comfort", "5 great [1]", "3 meets [1]"],
    ["Folds small", "? not found", "3 meets [1]"], ["Weight", "3 meets [1]", "3 meets [1]"]];
  const RIGHT = ["  Better:      noise cancelling, comfort", "  Maybe worse: battery life (the pick has only a search result)", "  Cannot say:  folds small"];
  const read = (lines) => {
    const dom = validTree(comparing("pick-four", FEATURES, lines));
    return [against(dom), asTyped(dom).slice(1)];
  };
  assert.deepEqual(read(RIGHT), [[["Better", ["Noise cancelling", "Comfort"]], ["Maybe worse", ["Battery life | the pick has only a search result"]], ["Cannot say", ["Folds small"]]], []]);
  for (const wrong of [
    "  Better:      noise cancelling", "  Better:      comfort", // one is missing
    "  Better:      noise cancelling, noise cancelling, comfort", "  Better:      noise cancelling, comfort, comfort", // one is double
    "  Better:      comfort, noise cancelling", // another order
    "  Better:      noise cancelling, comfort, weight", "  Better:      noise cancelling, comfort, folds small", // one more
    "  Better:      noise cancelling, comfort,", "  Better:      noise cancelling, comfort, ", "  Better:      noise cancelling comfort", "  Better:",
    "  Better:      noise cancelling, comfurt", "  Maybe worse: battery lift (the pick has only a search result)", // another name
    "  Worse:       noise cancelling, comfort", "  Worse:       battery life", "  Maybe better: comfort", "  Cannot say:  weight", // another verdict
    "  Better:      noise cancelling (the pick has only a search result), comfort", // a reason too much
    "  Maybe worse: battery life", // and one too few
    "  Maybe worse: battery life (Birch Hush has only a search result)", // the reason of the other product
    "  Maybe worse: battery life (the pick has only a paid page)", "  Maybe worse: battery life (the pick has only a search result))",
  ])
    for (const place of [0, 1, 2]) {
      const lines = RIGHT.with(place, wrong);
      assert.deepEqual(read(lines), [[], lines]);
    }

  // Each character counts, also in the heading. Only the first letter of a feature can be large or small.
  const file = comparing("pick-four", FEATURES, RIGHT);
  const [block] = file.table.against;
  const right = block.lines;
  const starts = right.flatMap((line, place) => FEATURES.map(([name]) => place + " " + line.indexOf(name.toLowerCase())));
  let same = 0;
  right.forEach((line, place) => [...line].forEach((sign, at) => {
    for (const other of ["", "x", sign + sign, sign.toUpperCase(), sign.toLowerCase()].filter((one) => one !== sign)) {
      block.lines = right.with(place, line.slice(0, at) + other + line.slice(at + 1));
      const isSame = starts.includes(place + " " + at) && other === sign.toUpperCase();
      assert.equal(pageHtml(file).includes('class="tally"'), isSame, block.lines[place]);
      same += isSame;
    }
  }));
  assert.equal(same, 4, "one for each feature in the lines");
});

test("against: a feature is read also if its first letter joins with the marks behind it", () => {
  // The agent wrote "\u0131" with two marks. With a large letter the three are one character.
  const file = comparing("pick-four", [["\u1e2ex", "3 meets [1]", "2 weak [1]"]], ["  Better:      \u0131\u0308\u0301x"]);
  assert.deepEqual(against(validTree(file)), [["Better", ["\u1e2ex"]]]);
});

/** The time of the processor and not of the clock, because other programs can run at the same time. The shortest of three tries. */
const seconds = (work) => Math.min(...[1, 2, 3].map(() => {
  const start = process.cpuUsage();
  work();
  const { user, system } = process.cpuUsage(start);
  return (user + system) / 1e6;
}));

test("against: a very long line does not make the page slow", () => {
  const file = copy(files["pick-four"]);
  file.table.features[0].name = "A";
  file.table.features[1].name = "A, a";
  file.table.against[0].lines[1] = "  Better: " + "a, ".repeat(3000) + "x";
  file.table.against[0].lines[2] = "  Better: a (" + "), ".repeat(3000) + "x";
  file.facts[0] = "https://a.example/" + ")".repeat(50000) + "(".repeat(50000);
  assert.ok(seconds(() => pageHtml(file)) < 1);
  assert.deepEqual(asTyped(tree(file)), allLines(file));

  const wrong = comparing("pick-four", [["Comfort", "3 meets [1]", "2 weak [1]"]], ["  Better: " + "comfort, ".repeat(5000) + "x"]);
  assert.deepEqual(featuresViolations(wrong), []);
  assert.ok(seconds(() => pageHtml(wrong)) < 1);
  assert.deepEqual(asTyped(tree(wrong)), allLines(wrong));
});

test("against: a heading that nearly holds the name of a product again and again does not make the page slow", () => {
  for (const [name, head] of [["x; ".repeat(40000) + "y", "x; ".repeat(40000) + " against " + "x; ".repeat(40000) + "z"], ["; ".repeat(40000) + "y", "; ".repeat(80000) + "z"]]) {
    const file = copy(files["pick-four"]);
    for (const entry of [file.labels.find(({ key }) => key === "p4"), file.table.products[2]]) entry.product = name;
    for (const cell of file.table.products[2].cells) cell.behind = name + cell.behind.slice("Cedar Calm Pro".length);
    file.table.against[0].lines[0] = head;
    assert.deepEqual(asTyped(validTree(file)), allLines(file));
    assert.ok(seconds(() => pageHtml(file)) < 1);
  }
});

test("against: one line with 5,000 features is read, and with another last character it prints as it is, both in little time", () => {
  const features = Array.from({ length: 5000 }, (_, i) => ["Feature " + i, "3 meets [1]", "2 weak [paid]"]);
  const reason = "Zinnia Fan has only a paid page";
  const line = "  Maybe better: " + features.map(([name]) => name + " (" + reason + ")").join(", ");
  const file = comparing("smallest-table", features, [line]);
  assert.deepEqual(featuresViolations(file), []);
  assert.ok(seconds(() => pageHtml(file)) < 3);
  assert.deepEqual(against(tree(file)), [["Maybe better", features.map(([name]) => name + " | " + reason)]]);

  file.table.against[0].lines[1] = line.slice(0, -1) + "x";
  assert.ok(seconds(() => pageHtml(file)) < 3);
  assert.deepEqual(asTyped(tree(file)), allLines(file));
});

test("against: the time for a very long name grows with its length and not with its square", () => {
  // Both groups are in order. Without the joiner between them they are one group, and to put that in order takes very long.
  const [small, large] = [8000, 32000].map((marks) => {
    const name = "R" + "\u0315".repeat(marks) + "\u200d" + "\u0300".repeat(marks);
    const reason = 'the second product named "' + name + '" has only a paid page';
    const file = comparing("smallest-table", [["Quiet at night", "3 meets [1]", "2 weak [paid]"]], ["  Maybe better: quiet at night (" + reason + ")"], name);
    const [[, [found]]] = against(tree(file));
    assert.ok(found === "Quiet at night | " + reason, "the verdict stands there with the whole name");
    return seconds(() => pageHtml(file));
  });
  // Four times the length takes four times as long, and the square takes 16 times. The clock of the processor has steps of up to 0.016 seconds.
  assert.ok(large < 8 * Math.max(small, 0.05), small + " and " + large + " seconds");
});

// --- Addresses and names in another direction -------------------------------------------------------------------------------
const codes = (fact) => {
  const file = copy(files["pick-four"]);
  file.facts = [fact];
  const li = all(all(tree(file), has("facts"))[0], is("li"))[0];
  assert.equal(textOf(li), cleanText(fact));
  return all(li, is("code")).map(textOf);
};

test("a text with very many quotation marks does not make the page slow", () => {
  const file = copy(files["pick-four"]);
  file.facts = ['"'.repeat(60001), '"https://a.example/x" '.repeat(30000)];
  const pairs = () => pageHtml(file).split("<bdi>&quot;").length - 1;
  assert.ok(seconds(pairs) < 2);
  const all = pairs();
  file.facts = [];
  assert.equal(all - pairs(), 60000);
});

test("an address stands in code, and its sign & is written as an entity", () => {
  const file = copy(files["pick-four"]);
  file.facts = ["Page: https://shop.example/?a=1&copy=2."];
  assert.ok(pageHtml(file).includes("Page: <code>https://shop.example/?a=1&amp;copy=2</code>.</bdi>"));
  assert.deepEqual(codes("Page: https://shop.example/?a=1&copy=2."), ["https://shop.example/?a=1&copy=2"]);
});

test("the end of an address", () => {
  assert.deepEqual(codes("(see https://a.example/x), http://b.example/y; and https://c.example/z_(1)."),
    ["https://a.example/x", "http://b.example/y", "https://c.example/z_(1)"]);
  assert.deepEqual(codes("[https://a.example/x].,:; https://a.example/x_(y)) {https://a.example/x}"),
    ["https://a.example/x", "https://a.example/x_(y)", "https://a.example/x"]);
  assert.deepEqual(codes('"https://a.example/x" <a href=https://b.example>5</a>'), ["https://a.example/x", "https://b.example"]);
  assert.deepEqual(codes("https://a.example/\u00a0b www.cpsc.gov/Recalls"), ["https://a.example/\u00a0b"]);
  assert.deepEqual(codes("https://\ufeffa.example/x https://a.example/what?"), ["https://a.example/x", "https://a.example/what?"]);
  for (const sign of " <>\"") assert.deepEqual(codes("https://a.example/x" + sign + "b"), ["https://a.example/x"], sign);
  for (const sign of ".,:;") assert.deepEqual(codes("https://a.example/x" + sign.repeat(2)), ["https://a.example/x"], sign);
  // A bracket of any writing closes the sentence if it did not open in the address.
  for (const [open, close] of ["()", "[]", "{}", "（）", "［］", "｛｝", "「」", "『』", "【】", "〈〉", "《》", "〔〕", "｢｣"])
    assert.deepEqual(codes(open + "https://a.example/x" + close + ". https://b.example/y_" + open + "1" + close + close),
      ["https://a.example/x", "https://b.example/y_" + open + "1" + close], open + close);
});

test("a name in Arabic does not hold the number beside it", () => {
  const good = parse(pages["good-text"]);
  const name = "سماعات هادئة 5";
  const row = all(good, is("tr")).find((tr) => line(tr).startsWith(name));
  assert.deepEqual(all(row, is("bdi")).map(textOf), [name, "Café 2", "1 of 1 met", "117 USD"]);

  const tie = copy(files.tie);
  tie.price = 'Prices: "' + name + '" 48 USD at Shop A; "Oak Lumen" 48 USD at Shop D (verify at checkout).';
  const [price] = all(tree(tie), has("price"));
  assert.equal(textOf(price), tie.price);
  const quoted = all(price, (n) => n.tag === "bdi" && inside(n, is("bdi")));
  assert.deepEqual(quoted.map(textOf), ['"' + name + '"', '"Oak Lumen"']);

  // One sign alone opens nothing, and three make one pair.
  const file = copy(files.tie);
  file.facts = ['A 15" case', 'x "y" 5" z'];
  const facts = all(all(tree(file), has("facts"))[0], is("li"));
  assert.deepEqual(facts.map((li) => all(li, is("bdi")).map(textOf)), [['A 15" case'], ['x "y" 5" z', '"y"']]);
});

test("a name without quotation marks in a sentence has its own bdi, so the number behind it stays in its place", () => {
  const nested = (node) => all(node, (n) => n.tag === "bdi" && inside(n, is("bdi"))).map(textOf);
  const good = parse(pages["good-text"]);
  const behind = all(all(good, is("details"))[1], is("li"));
  assert.equal(textOf(behind[4]), files["good-text"].table.products[4].cells[1].behind);
  assert.deepEqual(behind.map(nested).slice(0, 4), [
    ["Café 2", "אוזניות 5\u200f שקטות", '"سماعات هادئة 5"'],
    ["Café Überzug, señal", "אוזניות 5\u200f שקטות", '"静音耳机 五号"'],
    ["静音耳机 五号", "אוזניות 5\u200f שקטות", '"אוזניות 5\u200f שקטות"'],
    ["سماعات هادئة 5", "אוזניות 5\u200f שקטות"],
  ]);
  // The sign for inch in the name of a feature does not take part in the pairs of the sentence.
  assert.deepEqual(nested(all(all(good, is("details"))[2], is("li"))[0]), ["Café 2", '15.6" 40 < 50 dB & dry', '"אוזניות 5\u200f שקטות"']);

  const file = copy(files["pick-four"]);
  const name = "سماعات هادئة 5";
  for (const entry of [file.labels[1], file.table.products[1]]) entry.product = name;
  setCell(file.table.products[1], 1, "4 good [paid]");
  file.table.against[0].lines = ["Alder Quiet 5 (pick) against " + name, "  Better:      noise cancelling, iPhone controls",
    "  Maybe worse: battery life (the pick has only a search result; " + name + " has only a paid page)", "  Cannot say:  comfort, folds small"];
  const [title] = all(tree(file), is("h2")).filter((h) => line(h).includes("against"));
  assert.deepEqual([textOf(title), nested(title)], ["Alder Quiet 5 (pick) against " + name, ["Alder Quiet 5", name]]);
  const [reason] = all(all(tree(file), has("tally"))[0], is("small"));
  assert.deepEqual([textOf(reason), nested(reason)], ["the pick has only a search result; " + name + " has only a paid page", [name]]);
});

test("a name that holds the text of a level stays whole in the lines behind the levels", () => {
  for (const [product, feature] of [["Birch: 3 meets [1].", "Comfort"], ["Birch Hush", "Weight: 3 meets [1]. Light"], ["Birch: 3 meets [1].", "Weight: 3 meets [1]."], ["Birch Hush", "\u1e2ex: 3 meets [1]."]]) {
    const file = comparing("pick-four", [[feature, "3 meets [1]", "3 meets [1]"]], [], product);
    file.table.against = [];
    const cell = file.table.products[1].cells[0];
    // The line has the name of the feature as the agent wrote it.
    cell.behind = cell.behind.replace("\u1e2e", "\u0131\u0308\u0301");
    const item = all(all(validTree(file), is("details"))[0], is("li"))[1];
    assert.equal(textOf(item), cell.behind);
    assert.deepEqual(all(item, (n) => n.tag === "bdi" && inside(n, is("bdi"))).map(textOf), [product, feature.replace("\u1e2e", "\u0131\u0308\u0301")]);
  }
});

test("removed products: a page of a recall is not called confirmed", () => {
  const out = (name) => all(all(parse(pages[name]), has("out"))[0], is("li")).map(line);
  assert.deepEqual(out("pick-four"), ["Elm One Removed for a recall. Page: https://www.cpsc.gov/Recalls/2026/Elm-One-sample"]);
  // The text of the second one says "Not confirmed." itself.
  assert.deepEqual(out("eight-products"), [
    'Rattan Rest Breaks the must-have "weighs less than 400 g". Page: https://rattan.example/rest Confirmed',
    'Sorrel Wedge Breaks the profile limit "no wool". No page named. Not confirmed.',
  ]);
  const file = copy(files["eight-products"]);
  file.removed[1].text = "Breaks a limit.";
  assert.equal(line(all(all(tree(file), has("out"))[0], is("li"))[1]), "Sorrel Wedge Breaks a limit. Not confirmed");
});

test("the key has a drawn sample for each tag, and a key of another form prints as it is", () => {
  const rowsOf = (dom) => all(dom, has("key")).flatMap((dl) => dl.kids.filter((k) => k.tag)).map((row) => sample(row) + " | " + line(row).replace(/(\]|\?)(?=\S)/, "$1 "));
  assert.deepEqual(rowsOf(parse(pages["recalled-pick"])), ["solid | [2+] two or more independent sources, page opened.", "solid | [1] one such source.",
    "weak | [maker] a page of the maker, no independent page opened.", "none | ? Discern does not know."]);
  assert.deepEqual(rowsOf(parse(pages["pick-four"])).map((row) => row.split(/[\]?]/, 1)[0]), ["solid | [2+", "solid | [1", "weak | [paid", "weak | [maker", "weak | [search", "none | "]);
  const file = copy(files.tie);
  file.table.key = "[9] nine sources. [1] one such source.";
  assert.ok(line(body(tree(file))).includes("Key to the sources [9] nine sources. [1] one such source."));
  for (const other of ["[1] one such source. and more", "so [1] one such source.", "[1] one such source.  [2+] two.", "[1] ", "?"]) {
    file.table.key = other;
    assert.deepEqual(rowsOf(tree(file)), [], other);
    assert.ok(textOf(body(tree(file))).includes(other), other);
  }
});

test("a key that never closes its brackets does not make the page slow", () => {
  const file = copy(files.tie);
  for (const key of ["[".repeat(30000), "[".repeat(100000), "[1] one such source. " + "[".repeat(30000), "? ".repeat(15000), "[1] " + "a".repeat(30000)]) {
    file.table.key = key;
    assert.deepEqual(featuresViolations(file), []);
    assert.ok(seconds(() => pageHtml(file)) < 1, key.slice(0, 30));
    assert.ok(textOf(body(tree(file))).includes(key));
  }
});

test("the sign and the look beside a word fit the word", () => {
  const drawn = (node) => all(node, is("svg")).flatMap((icon) => all(icon, (n) => n.attrs)).map((n) => n.attrs);
  const file = comparing("pick-four",
    [["A", "3 meets [1]", "2 weak [1]"], ["B", "3 meets [paid]", "2 weak [1]"], ["C", "2 weak [1]", "3 meets [1]"], ["D", "2 weak [1]", "3 meets [maker]"], ["E", "? not found", "2 weak [1]"]],
    ["  Better:      a", "  Maybe better: b (the pick has only a paid page)", "  Worse:       c", "  Maybe worse: d (Birch Hush has only a page of the maker)", "  Cannot say:  e"]);
  const verdicts = all(all(tree(file), has("tally"))[0], is("dt")).map((dt) => {
    const [{ d, fill, r }] = drawn(dt);
    const [, tip, foot] = d?.match(/^M8 (\d+) \d+ (\d+)/) ?? [];
    return [line(dt), dt.up.attrs.class, r ? "ring" : (Number(tip) < Number(foot) ? "up" : "down") + (fill ? ", filled" : "")];
  });
  assert.deepEqual(verdicts, [["Better", "up", "up, filled"], ["Maybe better", "mb", "up"], ["Worse", "dn", "down, filled"], ["Maybe worse", "mb", "down"], ["Cannot say", "q", "ring"]]);

  // A sign for something that is not known, or not checked, has a broken line.
  const limits = all(parse(pages["pick-four"]), has("met")).map((cell) => [line(cell), drawn(cell).some((part) => "stroke-dasharray" in part)]);
  assert.deepEqual(limits, [["2 of 2 met", false], ["2 of 2 met", false], ["1 not known", true], ["2 of 2 met", false]]);
  const PLATES = { ok: ["plate ok", "circle"], old: ["plate old", "circle, broken"], record: ["plate rec", "triangle"], warning: ["plate bad", "triangle"] };
  const removed = ["pick-four", "eight-products"].flatMap((name) => all(all(parse(pages[name]), has("out"))[0], is("li")))
    .map((item) => [line(item).split(" ", 1)[0], drawn(item).some((part) => "stroke-dasharray" in part)]);
  assert.deepEqual(removed, [["Elm", false], ["Rattan", false], ["Sorrel", true]], "only the page of the last one was not confirmed");
  eachPage((dom, { state }) => {
    const [plate] = all(dom, has("plate"));
    const [first] = drawn(plate);
    assert.deepEqual([plate.attrs.class, (first.r ? "circle" : "triangle") + ("stroke-dasharray" in first ? ", broken" : "")], PLATES[state]);
  });
});

// --- The style ----------------------------------------------------------------------------------------------------------------------
/**
 * The rules of a style in order, one for each selector. "around" names the @ rules that it stands in. "all" holds each
 * property with its value, and "set" the last value of each property.
 */
function rulesOf(style) {
  const rules = [];
  const open = [];
  for (const [, words, sign] of style.matchAll(/([^{}]*)([{}])/g)) {
    if (sign === "{") {
      assert.ok(!words.includes(";"), "a rule inside a rule, or an @ rule with no block: " + words.slice(0, 80));
      open.push(words.trim());
      continue;
    }
    const head = open.pop();
    if (head.startsWith("@")) continue;
    const all = words.split(";").map((one) => one.trim().replace(/^background-color:/, "background:")).filter(Boolean)
      .map((one) => one.split(/:(.*)/s).slice(0, 2).map((part) => part.trim()));
    // The old form ":after" is the same as "::after".
    for (const selector of head.split(","))
      rules.push({ around: open.join(" "), selector: selector.trim().replace(/(?<!:):(?=(?:before|after|first-letter|first-line)\b)/g, "::"), all, set: Object.fromEntries(all) });
  }
  return rules;
}
const nameOf = ({ around, selector }) => (around + " " + selector).trim();

/** The selector of the element that has a drawn part: ".t" for ".t::after". */
const baseOf = (selector) => selector.replace(/::.*$/, "").replace(/(^|[ >+~])$/, "$1*");

/**
 * If a selector fits an element. A state like ":first-child" counts as given, so that no rule is overlooked. A selector
 * for a drawn part ("::before") fits no element.
 */
function fits(selector, node) {
  const known = answers.get(node) ?? answers.set(node, new Map()).get(node);
  if (!known.has(selector)) known.set(selector, isFor(selector, node));
  return known.get(selector);
}
const answers = new WeakMap(); // for each element, because the tests ask the same again and again
function isFor(selector, node) {
  if (selector.includes("::")) return false;
  const [, before, step, own] = selector.match(/^(?:(.+)([ >+~]))?([^ >+~]+)$/);
  const found = own.match(/^(\*|[a-z][a-z0-9]*)?((?:\.[\w-]+)*)(\[[a-z-]+\])?((?::[a-z-]+)*)$/);
  assert.ok(found, "a selector that this test cannot read: " + selector);
  const [, tag, classes, attribute, state] = found;
  if ((tag && tag !== "*" && tag !== node.tag) || (state === ":root" && node.tag !== "html")) return false;
  if (!classes.split(".").slice(1).every((name) => has(name)(node)) || (attribute && !(attribute.slice(1, -1) in node.attrs))) return false;
  if (!before) return true;
  if (step === " ") return inside(node, (up) => fits(before, up));
  if (step === ">") return fits(before, node.up);
  const elder = node.up.kids.filter((kid) => kid.tag);
  return elder.slice(0, elder.indexOf(node)).slice(step === "+" ? -1 : 0).some((kid) => fits(before, kid));
}

/** The @ rule of each look. The light one has none. */
const BLOCK = { light: null, dark: "prefers-color-scheme:dark", print: "@media print", forced: "forced-colors" };
/** One width of a window, in rem, for each group of the rules for a width. */
const WIDTHS = [30, 50, 80];
/** The rules that hold in a look and at a width. */
const rulesIn = (rules, look, width) => rules.filter(({ around }) => {
  const [, side, rem] = around.match(/^@media \((min|max)-width:([\d.]+)rem\)$/) ?? [];
  if (side) return side === "min" ? width >= Number(rem) : width <= Number(rem);
  return around === "" || (BLOCK[look] && around.includes(BLOCK[look]));
});
/** The rule that gives an element its value for a property: the most exact one, and of two equal ones the last. */
function ruleFor(rules, node, property) {
  const exact = ({ selector }) => (selector.match(/[.[:]/g) ?? []).length * 100 + (selector.match(/(?:^|[ >+~])[a-z]/g) ?? []).length;
  return rules.filter((rule) => property in rule.set && fits(rule.selector, node)).reduce((best, rule) => (best && exact(best) > exact(rule) ? best : rule), undefined);
}

/** If the element keeps its own colors where the browser puts in those of the system. The value goes down to all parts inside. */
const keepsColors = (rules, node) => {
  for (let up = node; up.up; up = up.up) if (ruleFor(rules, up, "forced-color-adjust")?.set["forced-color-adjust"] === "none") return true;
  return false;
};

/** The pages of the good files, and one with a text that does not fit its bars. Together they show each part of the page. */
const goodPages = [...names.filter((name) => !name.startsWith("text-")).map((name) => parse(pages[name])), tree(withTexts(files.tie, (text) => text.replace("Better:", "Nicer:")))];
const goodNodes = goodPages.flatMap((dom) => all(dom, (node) => node.tag));

/** The blocks of the style. The tests below look into these, so a rule in another one is a fault. */
const BLOCKS = ["", "@media (min-width:44rem)", "@media (max-width:60rem)", "@media (max-width:43.99rem)", "@media screen and (prefers-color-scheme:dark)",
  "@media print", "@media print @supports selector(::details-content)", "@media (forced-colors:active)"];
/** Forms that a browser can read in another way than these tests do. So the style has none of them. */
function unclear(style) {
  const faults = [...style.matchAll(/\/\*|\\|@(?!media |supports |page\{margin:12mm\}|font-face\{font-family:"Space Grotesk";font-weight:[57]00;unicode-range:U\+0-21,U\+23-FFFF;src:url\([^)]*\) format\("woff2"\)\})[a-z-]*/g)].map(([sign]) => "the sign " + sign);
  for (const rule of rulesOf(style)) {
    const fault = (words) => faults.push(nameOf(rule) + ": " + words);
    if (!BLOCKS.includes(rule.around)) fault("another block");
    rule.all.forEach(([property, value], i) => {
      if (!/^(?:--|-webkit-)?[a-z][a-z0-9-]*$/.test(property) || !value || value.includes("!")) fault("another form of " + property);
      if (rule.all.findIndex(([other]) => other === property) < i) fault(property + " two times");
      // The test of the contrast reads the colors from the root blocks.
      if (property.startsWith("--") && rule.selector !== ":root") fault(property + " outside a root block");
    });
  }
  return faults;
}

test("the style has no form that the tests below read in another way than a browser", () => {
  assert.deepEqual(unclear(STYLE), []);
  for (const [more, ...faults] of [
    [".bad .alarm{--onwarn:var(--warn)}", ".bad .alarm: --onwarn outside a root block"],
    ["html{--onwarn:var(--warn)}", "html: --onwarn outside a root block"],
    [".alarm{display:none!important;display:block}", ".alarm: another form of display", ".alarm: display two times"],
    [".alarm{background-color:var(--ink);background:none}", ".alarm: background two times"],
    [".alarm{DISPLAY:none}", ".alarm: another form of DISPLAY"],
    ["@media screen{.alarm{margin:0}}", "@media screen .alarm: another block"],
    ["@media (max-width:30rem){.alarm{margin:0}}", "@media (max-width:30rem) .alarm: another block"],
    [".alarm{p{margin:0}}", ".alarm p: another block"],
    ["@layer a{.alarm{margin:0}}", "the sign @layer", "@layer a .alarm: another block"],
    ["@media print{@page{margin:12in}}", "the sign @page"],
    ['@font-face{font-family:"Space Grotesk";font-weight:500;src:local("Arial");size-adjust:0%}', "the sign @font-face"],
    [".al\\61rm{margin:0}", "the sign \\"],
    ["/* */.alarm{margin:0}", "the sign /*"],
  ])
    assert.deepEqual(unclear(STYLE + more), faults, more);
  for (const more of ["@media print;.alarm{display:none}", ".alarm{margin:0;&{display:none}}"]) assert.throws(() => rulesOf(STYLE + more), /a rule inside a rule/);

  // The tests below look at the parts of the good pages. So they do not see a rule for a part that none of these has.
  const unseen = (style) => rulesOf(style).filter(({ selector }) => !goodNodes.some((node) => fits(baseOf(selector), node))).map(nameOf);
  // No file has a bar of this kind, and only a person opens a folded part.
  assert.deepEqual(unseen(STYLE), [".t.void", ".t.void::after", "[open]>summary::before"]);
  assert.deepEqual(unseen(".alarm li+li+li{color:red}.alarm li+li+li+li+li+li+li{display:none}"), [".alarm li+li+li+li+li+li+li"]);
});

/** What only gives a color. The tests of the contrast measure these. */
const COLOR = /^(?:--[a-z]+:(?:#[0-9a-f]{3,6}|Canvas(?:Text)?|Highlight)|(?:border-)?color:.*|background:(?:var\(--[a-z]+\)|none))$/;
/** Each property of the rules with its value and the name of its rule. The colors are left out, but not those of a drawn part. */
const setIn = (rules) => rules.flatMap((rule) => rule.all.map((one) => one.join(":"))
  .filter((one) => rule.selector.includes("::") || !COLOR.test(one)).map((one) => nameOf(rule) + " " + one));

/**
 * The layout of the check part and of the sentence about the levels, word for word: each rule for one of them, for
 * something in it, for a parent of it, and for what stands before the check part. No property is safe by itself. A grid
 * or a wide border on a parent leaves no room for a warning, and so do small margins on many parts together. If you
 * change one of these rules, look at a page with a warning in a narrow and in a wide window, and then change this list.
 */
const LAYOUT = setIn(rulesOf(`
:root{color-scheme:light dark;--c1:15rem;--c3:9.25rem;--gap:1.25rem;--head:"Space Grotesk","Segoe UI",system-ui,sans-serif;
--body:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;font:400 1rem/1.5 var(--body);overflow-wrap:anywhere;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{max-width:68rem;margin:0 auto;padding:1.25rem 1.5rem 3rem}
p,ul{margin:0;padding:0}
ul{list-style:none}
svg{display:block;flex:none}
.top{display:flex;flex-wrap:wrap;align-items:center;gap:.25rem 1.25rem;padding-bottom:.9rem;font:500 1.0625rem/1.35 var(--head)}
.brand{display:flex;align-items:center;gap:.5rem;font-weight:700}
.b-line{stroke:var(--edge)}
.b-pin{stroke:var(--mark);fill:var(--mark)}
.plate{border:2px solid var(--ink)}
.check{display:flex;gap:.7rem;align-items:center;padding:.65rem 1.25rem;border-bottom:1px solid var(--rule);font:500 1.0625rem/1.4 var(--head)}
.alarm{padding:.95rem 1.25rem .85rem;border-bottom:2px solid var(--ink)}
.alarm li{display:grid;grid-template-columns:2rem minmax(0,1fr);column-gap:.75rem;align-items:center;padding:.45rem 0}
.alarm li+li{border-top:1px solid var(--rule)}
.alarm svg{width:.875rem;height:.875rem;justify-self:center}
.alarm .first{padding-top:0;font:700 1.375rem/1.3 var(--head)}
.alarm .first svg{width:2rem;height:2rem}
.bad .alarm{border:0}
.sec{border-top:1px solid var(--rule);margin-top:2rem;padding-top:1.25rem}
.cmp{border:0;margin-top:1rem;padding-top:.75rem}
.levels{margin-top:.35rem;font-size:.875rem;line-height:1.4}
:focus-visible{outline:3px solid var(--mark);outline-offset:3px}
@media (min-width:44rem){
.sec{display:grid;grid-template-columns:var(--c1) minmax(0,1fr);column-gap:var(--gap)}
.sec>div{min-width:0}
}
@media (max-width:60rem){
:root{--c1:11.5rem;--c3:8.5rem;--gap:1rem}
}
@media (max-width:43.99rem){
.page{padding:1rem 1rem 2.5rem}
.check{padding-left:.9rem;padding-right:.9rem}
.alarm{padding:.85rem .9rem .7rem}
.alarm .first{font-size:1.25rem}
.alarm li{column-gap:.6rem}
}
@media print{
:root{color-scheme:light;--c1:15rem;--c3:9rem;--gap:1rem}
html{font-size:11.5px}
.page{padding:0 4px;max-width:none}
.bad{border:4px solid #000}
.bad .alarm{border-bottom:4px solid #000}
.sec{margin-top:1.4rem;padding-top:.9rem}
.plate,li{break-inside:avoid}
}
@media (forced-colors:active){
.bad{border-width:4px}
.bad .alarm{border-bottom:4px solid CanvasText}
}`));

test("the style cannot hide a warning, and not the sentence about the levels", () => {
  const nodes = goodPages.flatMap((dom) => {
    const inBody = all(body(dom), (node) => node.tag);
    const checks = inBody.filter((node) => has("check")(node) || has("alarm")(node));
    assert.equal(checks.length, 1);
    const parents = [];
    for (let up = checks[0].up; up.up; up = up.up) parents.unshift(up.tag + (up.attrs.class ? "." + up.attrs.class : ""));
    // So a rule for another part of the page, like the one for ".sec", is no rule for a parent of the check part.
    assert.match(parents.join(" "), /^html body div\.page main div\.plate (?:ok|old|rec|bad)$/);
    const parts = [checks[0], ...all(dom, has("levels"))];
    return [...inBody.slice(0, inBody.indexOf(checks[0])), ...all(dom, (node) => node.tag && parts.some((part) => part === node || inside(node, (up) => up === part) || inside(part, (up) => up === node)))];
  });
  const layout = (style) => setIn(rulesOf(style).filter(({ selector }) => nodes.some((node) => fits(baseOf(selector), node))));
  assert.deepEqual(layout(STYLE), LAYOUT);
  /** Each property of a new rule would stand in that list. */
  const isSeen = (more) => {
    const added = setIn(rulesOf(more));
    assert.ok(added.length, more);
    assert.deepEqual(layout(more), added);
  };
  for (const block of ["@media print", "@media (forced-colors:active)", "@media (max-width:43.99rem)", "@media screen and (prefers-color-scheme:dark)"])
    for (const rule of [".alarm{display:none}", ".check{visibility:hidden}", ".plate{opacity:0}", "main{height:0}", ".alarm li+li{max-height:0px}", ".alarm p{font:500 0/1 serif}",
      ".bad .alarm{clip-path:inset(50%)}", ".alarm>.first{display:none!important}", "body{visibility:collapse}", ".alarm bdi{font-size:0}",
      ".alarm{position:absolute;left:-9999px}", ".alarm{height:1px;overflow:hidden}", ".alarm p{font-size:.1px}", ".alarm li{filter:opacity(0)}", ".plate{max-height:1px;overflow:hidden}",
      "main{margin-left:-200vw}", ".alarm{padding:0 0 0 2000px}", ".alarm{margin:-50rem 0 0}", ".alarm li{grid-template-columns:2rem 0}", ".alarm li{grid-template-columns:minmax(0,1fr) 0}", ":root{--gap:90rem}", ":root{--onwarn:var(--warn)}", ".alarm{background:linear-gradient(#fff,#fff)}",
      ".alarm{display:none!important;display:block}", ".alarm p::first-line{color:var(--warn)}", ".alarm::after{content:\"\"}", "main::before{content:\"\"}", "*::after{content:\"\"}",
      // These leave no room for the text, or push it out of the window. A part before the check part can do that too.
      "main{display:flex}", "main{display:grid;grid-template-columns:2rem minmax(0,1fr)}", ".plate{border-width:0 0 0 300vw}", "main,.plate,.alarm li{padding:0 4.9rem}", ".alarm p{border-left:4rem solid}",
      ".top{padding-bottom:300rem}", "header{break-after:page}", ".brand svg{height:90rem}", ".need{border-top:90rem solid}",
      ".levels{display:none}", ".levels{position:absolute;left:-9999px}", ".cmp>div{height:0}", ".cmp{display:flex}"])
      isSeen(block + "{" + rule + "}");
  isSeen(".alarm{display:none}");
  // A rule that goes away is a fault too: without this one a long address runs out of the window.
  assert.notDeepEqual(layout(STYLE.replace("overflow-wrap:anywhere", "")), LAYOUT);
  // With forced colors the ground has the color Canvas. So only a ground may have it, or a text on a filled part.
  const canvas = (style) => rulesOf(style).flatMap(({ all }) => all).filter(([, value]) => /\bCanvas\b/i.test(value)).map(([property]) => property);
  assert.deepEqual(canvas(STYLE), ["--paper", "--track", "--onpick"]);
  assert.deepEqual(canvas(STYLE + "@media (forced-colors:active){.alarm p{color:Canvas}}").at(-1), "color");
});

/** What keeps a part in its own place. There are many ways to lay a part over another one, so each other value stands in the list below. */
const IN_PLACE = [
  /^(?:align-(?:items|self)|background(?:-repeat|-size)?|border(?:-(?:bottom|collapse|left|left-width|top|width))?|break-(?:after|inside)|(?:column-|row-)?gap|content-visibility|cursor|flex(?:-direction|-wrap)?):/,
  /^(?:font-(?:family|weight)|forced-color-adjust|grid-(?:area|column|row|template-columns)|justify-(?:content|self)|(?:max-|min-)?width|padding(?:-[a-z]+)?|pointer-events|text-(?:align|transform|wrap)|white-space):/,
  /^margin(?:-[a-z]+)?:(?:(?:0|auto|\d*\.?\d+(?:rem|em|px|mm)|calc\(var\(--c1\) \+ var\(--gap\)\))(?: |$))+$/,
  /^(?:font|font-size|line-height):(?:[457]00 )?(?:(?:\.[89]\d*|1(?:\.\d+)?)r?em|1\.\d+|clamp\(1\.625rem,1\.15rem \+ 2vw,2\.5rem\))(?:\/1(?:\.\d+)?)?(?: var\(--(?:head|body)\))?$/,
  /^(?:content:""|display:(?:block|flex|grid|inline-block|none)|letter-spacing:(?:0|-\.0\d+em)|list-style:none|vertical-align:(?:\.05em|top))$/,
];
/** The only rules that move a part or draw outside of it: the scale, which stays in sight, and the lines of the chart. */
const MOVED = [
  ".scale position:sticky", ".scale top:0", ".scale z-index:3", ".scale box-shadow:0 1px var(--rule)", ".scale .e::after margin-bottom:-1px",
  ".base margin-left:-2px", ".lim margin:calc(-.95rem - 1px) 0 -1.05rem 60%", ".lim translate:-2px 0", ".lim box-shadow:3px 0 var(--paper)", ".lim z-index:1",
  ".t position:relative", ".t::after position:absolute", ".t::after inset:0",
  "@media print .scale position:static", "@media print .scale box-shadow:none", "@media print .lim margin-top:calc(-.5rem - 1px)", "@media print .lim margin-bottom:-.55rem",
];

test("only a few known rules can lay a part over another one", () => {
  /** What the rules of "more" move, if they stand behind those of the style. */
  const moved = (more, style = "") => {
    const rules = rulesOf(style + more);
    const hasLines = (node) => !/flex|grid/.test(ruleFor(rules, node, "display")?.set.display);
    /** If the rule is for something that stands in a line of text. Its border and its padding lie over the lines above it. */
    const inLine = ({ selector }) => goodNodes.some((node) => fits(baseOf(selector), node)
      && (selector.includes("::") ? hasLines(node) : /^(?:b|bdi|code|i|small|span|strong)$/.test(node.tag) && !ruleFor(rules, node, "display") && hasLines(node.up)));
    return rulesOf(more).flatMap((rule) => setIn([{ ...rule, all: rule.all.filter(([property, value]) => {
      // A text goes out of a part that is too low for it. A drawn part has no text.
      if (property === "height") return value !== "auto" && !rule.selector.includes("::") && goodNodes.some((node) => fits(rule.selector, node) && textOf(node).trim());
      return !IN_PLACE.some((safe) => safe.test(property + ":" + value)) || (/^(?:border|padding)/.test(property) && inLine(rule));
    }) }])).filter((one) => !LAYOUT.includes(one));
  };
  assert.deepEqual(moved(STYLE), MOVED);
  for (const rule of [".plate::after position:absolute", ".verdict margin-top:-20rem", ".verdict margin:-9rem 0 0", ".verdict h1 position:relative", ".sum z-index:9", ".sec transform:translateY(-90rem)",
    ".known::before inset:0", ".price top:-20rem", ".cmp translate:0 -50rem", ".scale position:fixed", ".top height:0", ".top height:1px", ".verdict box-shadow:0 -9rem 0 9rem #000", ".verdict outline:20rem solid #000",
    ".verdict h1 line-height:0", ".price font:500 0/0 var(--head)", ".end margin-top:calc(0rem - 90rem)", ".need letter-spacing:-9em", ".price vertical-align:50rem", ".f float:left", ".known opacity:0",
    ".verdict border-image:linear-gradient(#fff,#fff) 1 fill/1/50rem", ".verdict h1 display:inline", ".verdict h1 font-size:clamp(1.625rem,99vw,99rem)",
    ".verdict bdi padding-top:50rem", ".verdict bdi border-top:50rem solid var(--paper)", ".verdict h1::before padding:50rem 9rem 0"]) {
    const [, selector, set] = rule.match(/^(.*) (\S+:.*)$/);
    for (const block of ["", "@media print", "@media (max-width:43.99rem)"])
      assert.deepEqual(moved((block ? block + "{" : "") + selector + "{" + set + "}" + (block && "}"), STYLE), [(block + " " + rule).trim()]);
  }
});

test("with forced colors each sign that is drawn with a ground stays, also the one of a folded part", () => {
  /** The rules that draw with a ground, each one with true if the browser then takes this ground away. */
  const grounds = (style) => {
    const rules = rulesOf(style).filter(({ around }) => around === "" || around.includes("-width:") || around.includes(BLOCK.forced));
    const drawn = (selector) => rules.some((rule) => rule.selector === selector && rule.set["forced-color-adjust"] === "none");
    return new Map(rules.filter(({ set }) => !["none", "var(--paper)"].includes(set.background ?? "none")).map(({ selector }) => {
      const nodes = goodNodes.filter((node) => fits(baseOf(selector), node));
      assert.ok(nodes.length, "no page has " + selector);
      return [selector, !(selector.includes("::") && drawn(selector)) && !nodes.every((node) => keepsColors(rules, node))];
    }));
  };
  const lost = (style) => [...grounds(style)].filter(([, gone]) => gone).map(([selector]) => selector);
  assert.ok(grounds(STYLE).has("summary::before"));
  // These two have a border too, and their words say what they are.
  assert.deepEqual(lost(STYLE), [".bad .alarm", ".tally .dn li"]);
  assert.deepEqual(lost(STYLE + ".price{background:var(--pick)}.f h3::before{background:linear-gradient(red,red)}"), [".bad .alarm", ".tally .dn li", ".price", ".f h3::before"]);
});

test("where the red ground of the warning is not drawn, the list of broken parts has a border", () => {
  const [alarm] = all(parse(pages["recalled-pick"]), has("alarm"));
  for (const [look, width] of ["print", "forced"].flatMap((one) => WIDTHS.map((rem) => [one, rem]))) {
    const rule = ruleFor(rulesIn(rulesOf(STYLE), look, width), alarm, "border-bottom");
    assert.ok(rule.around.includes(BLOCK[look]) && rule.selector === ".bad .alarm", look);
    assert.match(rule.set["border-bottom"], /^4px solid (?:#000|CanvasText)$/);
  }
});

test("a name from right to left starts at the left edge of its heading and of its folded part, and keeps its direction", () => {
  const rules = rulesOf(STYLE);
  const headings = goodPages.flatMap((dom) => [...all(dom, has("f")).map((f) => all(f, is("h3"))[0]), ...all(dom, is("summary"))]).map((node) => node.kids[0]);
  assert.equal(headings.filter((bdi) => textOf(bdi).startsWith("אוזניות")).length, 2);
  for (const bdi of headings) {
    assert.equal(ruleFor(rules, bdi, "text-align")?.set["text-align"], "left");
    assert.deepEqual([bdi.attrs, ruleFor(rules, bdi, "direction"), ruleFor(rules, bdi, "unicode-bidi")], [{}, undefined, undefined]);
  }
});

test("a print hides the sign of a folded part only where it opens the part", () => {
  const rules = rulesOf(STYLE).filter(({ around }) => around.includes("@media print"));
  const [sign, ...more] = rules.filter(({ selector }) => selector === "summary::before");
  const [opens] = rules.filter(({ selector }) => selector === "details::details-content");
  assert.deepEqual([sign.set, more], [{ display: "none" }, []]);
  assert.equal(opens.set["content-visibility"], "visible");
  for (const rule of [sign, opens]) assert.equal(rule.around, "@media print @supports selector(::details-content)");
});

/** With forced colors each color of the style is one of these two, or Highlight, which nobody can measure. */
const SYSTEM = { Canvas: "#fff", CanvasText: "#000" };
/** Gives the color behind a value like "var(--ink)" in a look and at a width, as the root blocks set it there. */
function colorsIn(rules, look, width) {
  // With forced colors only the names of that block fit together.
  const roots = rulesIn(rules, look, width).filter(({ around, selector }) => selector === ":root" && (look !== "forced" || around.includes(BLOCK.forced)));
  const set = Object.assign({}, ...roots.map((rule) => rule.set));
  const colorOf = (value) => {
    const [, name] = value?.match(/^var\((--[a-z0-9]+)\)$/) ?? [];
    return name ? colorOf(set[name]) : SYSTEM[value] ?? value;
  };
  return colorOf;
}
/** The contrast of two colors, each one written as in the style: "#fff" or "#8c1d18". Any other value has none. */
const ratio = (a, b) => {
  if (![a, b].every((color) => /^#(?:[0-9a-f]{3}){1,2}$/.test(color))) return NaN;
  const channel = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const luminance = (hex) => {
    const full = hex.length === 4 ? hex.replace(/[0-9a-f]/g, "$&$&") : hex;
    const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(full.slice(i, i + 2), 16) / 255));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

test("contrast: 4.5 to 1 for text, 3 to 1 for bars and lines, in light, dark and print", () => {
  assert.equal(ratio("#000", "#ffffff").toFixed(1), "21.0");
  const TEXT = [["ink", "paper"], ["soft", "paper"], ["markink", "paper"], ["onpick", "pick"], ["onworse", "worse"]];
  const DRAWN = [["pick", "paper"], ["pick", "track"], ["other", "paper"], ["other", "track"], ["edge", "paper"], ["mark", "paper"], ["mark", "track"], ["worse", "paper"], ["warnline", "paper"]];
  for (const [look, width] of ["light", "dark", "print"].flatMap((one) => WIDTHS.map((rem) => [one, rem]))) {
    const colorOf = colorsIn(rulesOf(STYLE), look, width);
    // In print the warning is black on white, so it has no band.
    const text = look === "print" ? TEXT : [...TEXT, ["onwarn", "warn"]];
    for (const [pairs, least] of [[text, 4.5], [DRAWN, 3]])
      for (const [a, b] of pairs) {
        const got = ratio(colorOf("var(--" + a + ")"), colorOf("var(--" + b + ")"));
        if (process.argv.includes("--contrast")) console.log([look, width, a, b, got.toFixed(2), least].join("\t"));
        assert.ok(got >= least, [look, width, a, "on", b, got.toFixed(2)].join(" "));
      }
  }
});

/** Faults of the colors of a style: each text of the good pages is measured in each look and at each width on the ground behind it. */
function textFaults(style) {
  const rules = rulesOf(style);
  const faults = new Set();
  const measured = new Set();
  for (const [look, width] of Object.keys(BLOCK).flatMap((one) => WIDTHS.map((rem) => [one, rem]))) {
    const here = rulesIn(rules, look, width);
    const colorOf = colorsIn(rules, look, width);
    /** The rule that gives the element a color for this property, or else the one of its nearest parent that has one. */
    const nearest = (node, property) => {
      const rule = ruleFor(here, node, property);
      // "none" and a drawn pattern are no ground. Then the one of the parent shows.
      return rule && (property === "color" || !/^none|gradient\(/.test(rule.set.background)) ? rule : nearest(node.up, property);
    };
    const seen = new Set();
    for (const words of goodPages.flatMap((dom) => all(body(dom), (node) => node.text?.trim()))) {
      let path = "";
      for (let up = words.up; up; up = up.up) path += up.tag + "." + up.attrs.class + " ";
      if (seen.has(path)) continue;
      seen.add(path);
      // The browser draws a text in the colors of the system, but not where the style forbids it.
      if (look === "forced" && !keepsColors(here, words.up)) continue;
      const color = nearest(words.up, "color");
      const ground = nearest(words.up, "background");
      measured.add(color);
      const got = ratio(colorOf(color.set.color), colorOf(ground.set.background));
      if (!(got >= 4.5)) faults.add([look, color.selector, "on", ground.selector, got.toFixed(2)].join(" "));
    }
  }
  // A text of the forced look is measured only where the style keeps its own colors.
  for (const rule of rules)
    if ("color" in rule.set && !rule.around.includes(BLOCK.forced) && !measured.has(rule)) faults.add("no page shows the color of " + rule.selector);
  return [...faults];
}

test("contrast: the color of each rule is measured on the ground behind its text", () => {
  assert.deepEqual(textFaults(STYLE), []);
  // The color of a border is too light for a text, and a color for paper is too dark for a colored ground.
  assert.ok(textFaults(STYLE + ".say{color:var(--edge)}").includes("light .say on body 3.91"));
  assert.ok(textFaults(STYLE + ".bad .alarm p{color:var(--soft)}").some((fault) => fault.startsWith("light .bad .alarm p on .bad .alarm ")));
  assert.ok(textFaults(STYLE + ".tally .up small,.tally .up bdi{color:var(--ink)}").some((fault) => fault.startsWith("light .tally .up bdi on .tally .up li ")));
  assert.ok(textFaults(STYLE + "@media print{.price{color:#999}}").includes("print .price on body 2.85"));
  assert.ok(textFaults(STYLE + ".who{background-color:var(--pick)}").some((fault) => fault.startsWith("light body on .who ")));
  assert.deepEqual(textFaults(STYLE + ".new{color:var(--ink)}"), ["no page shows the color of .new"]);
  // The value of a color name counts in each root block, so also in one for a width and in the one for forced colors.
  for (const width of ["max-width:43.99rem", "max-width:60rem", "min-width:44rem"])
    assert.ok(textFaults(STYLE + "@media (" + width + "){:root{--onwarn:var(--warn)}}").some((fault) => fault.startsWith("light .bad .alarm on .bad .alarm 1.00")), width);
  assert.ok(textFaults(STYLE + ":root{--soft:currentColor}").some((fault) => fault.endsWith("NaN")));
  assert.ok(textFaults(STYLE + "@media (max-width:43.99rem){.price{background:var(--ink)}}").some((fault) => fault.startsWith("light body on .price ")));
  assert.ok(textFaults(STYLE + "@media (forced-colors:active){:root{--onpick:CanvasText}}").includes("forced .tag.pick on .tag.pick 1.00"));
});
