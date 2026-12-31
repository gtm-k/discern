// The chart of the section "How they compare": bars that a buyer reads in one look.
//
// chartOf(result) takes the result of evaluate and gives { table, note, block, below }:
//   table   the table of the features file, or null if there is no chart
//   note    why there is no chart. Empty if there is one
//   block   the lines inside the code block of the report. No line is wider than 75 columns
//   below   one line for each cell of the products in the block, for the list below it. These lines are not wrapped
// All sentences are made here, so that the viewer and the visual page only print them.
import { cellText, displayWidth, featureTitle, fileText, nameKey, plural, quoted } from "./clean.mjs";

const WIDTH = 75;
const INDENT = "  ";
const NAME_WIDTH = 28; // a name with its label has one column less, so that a space stands before the bar
const SHOWN = 5; // products in the report and on the visual page

const NOT_RECOMMENDED = "not recommended";
const MARK = { must_have: "must", category: "added" };
const TIE = "These products are tied. Choose by the row that matters most to you.";

// Each tag with its words in the key, and what a reason says about the product that has it.
const TAGS = [
  ["2+", "two or more independent sources, page opened."],
  ["1", "one such source."],
  ["paid", "a paid page, no independent page opened.", "has only a paid page"],
  ["maker", "a page of the maker, no independent page opened.", "has only a page of the maker"],
  ["search", "seen only in a search result.", "has only a search result"],
];
const WEAK_SIDE = new Map(TAGS.map(([tag, , reason]) => [tag, reason]));

const BAR_SIGNS = ["█ rests on independent pages that were opened", "▒ rests on weaker evidence", "· Discern does not know", "│ from here on it is enough"];

// --- Lines of a limited width ------------------------------------------------------------------------------------------------

const CHARACTERS = new Intl.Segmenter("en", { granularity: "grapheme" });

/**
 * The text in lines of at most "width" columns, and "rest" columns from the second line on. A line ends at a space. A
 * word that is longer than a line is split between two characters as a person sees them. Nothing is cut.
 */
function wrap(text, width, rest = width) {
  const lines = [""];
  let left = width;
  const nextLine = () => {
    lines.push("");
    left = rest;
  };
  for (const word of text.trimEnd().split(" ")) {
    const gap = lines.at(-1) === "" ? "" : " ";
    const size = gap.length + displayWidth(word);
    if (size <= left) {
      lines[lines.length - 1] += gap + word;
      left -= size;
      continue;
    }
    if (gap) nextLine();
    for (const { segment } of CHARACTERS.segment(word)) {
      const columns = displayWidth(segment);
      if (columns > left) nextLine();
      // A space of any kind does not begin a line, so a long run of them takes no line of its own.
      if (lines.at(-1) === "" && !segment.trim()) continue;
      lines[lines.length - 1] += segment;
      left -= columns;
    }
  }
  return lines.map((line) => line.trimEnd()).filter((line, i) => line || i === 0);
}

/** A text behind "start". It goes on below "indent" columns. */
const paragraph = (text, start = "", indent = INDENT.length) =>
  wrap(cellText(text), WIDTH - start.length, WIDTH - indent).map((line, i) => (i ? " ".repeat(indent) : start) + line);

const pad = (text, width) => text + " ".repeat(Math.max(0, width - displayWidth(text)));

// A letter of a script that runs from right to left or the sign U+200F, and the sign without a width that turns the direction back.
const RIGHT_TO_LEFT = /\u200f|(?=\p{L})[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
const TURN_BACK = "\u200e";

/**
 * The lines of a name with its label. Behind the last sign of the name on a line with a letter that runs from right to left
 * stands TURN_BACK. Without it a display moves the bar or the number behind it to the other side of the name.
 */
function nameLines(product, label) {
  const name = cellText(product);
  let left = [...name.replace(/\s/g, "")].length;
  return wrap(cellText(withLabel(product, label)), NAME_WIDTH - 1).map((line) => {
    const signs = [...line];
    let end = 0;
    while (end < signs.length && left > 0) if (/\S/.test(signs[end++])) left -= 1;
    const [ofName, rest] = [signs.slice(0, end).join(""), signs.slice(end).join("")];
    return RIGHT_TO_LEFT.test(ofName) ? ofName + TURN_BACK + rest : line;
  });
}

/** The rows of one product: its name with the label in the first column, and beside it the lines of the values. */
function rowsOf({ product, label }, values) {
  const names = nameLines(product, label);
  return Array.from({ length: Math.max(names.length, values.length) }, (_, i) =>
    (INDENT + pad(names[i] ?? "", NAME_WIDTH) + (values[i] ?? "")).trimEnd());
}

/** The parts of a key in lines. A line ends only between two parts. */
function keyLines(parts, gap) {
  const lines = [];
  for (const part of parts) {
    const longer = lines.length ? lines.at(-1) + gap + part : "";
    if (longer && displayWidth(longer) <= WIDTH) lines[lines.length - 1] = longer;
    else lines.push(part);
  }
  return lines;
}

const withLabel = (product, label) => product + (label && " (" + label + ")");

// --- Texts of the table ----------------------------------------------------------------------------------------------------------

/** Why there is no chart, or an empty text. The first reason that fits counts. */
function whyNoChart(view) {
  if (view === null) return "Discern could not test this record.";
  if (view.depth.typed === "light") return "Quick look: no product was torn down, so there is no comparison chart.";
  const { compared, features } = view.levels;
  if (compared.length === 0) return "There is no product to compare.";
  if (compared.length === 1) return "Only one product is left, so there is nothing to compare.";
  if (view.old) return "This run has no shared feature list.";
  return features.length ? "" : "The agent recorded no feature list, so there is no comparison chart.";
}

function countLine(cells) {
  const known = cells.filter((cell) => cell.level !== null).length;
  const searched = cells.filter((cell) => cell.tag === "search").length;
  return "We know " + known + " of " + cells.length + " answers." +
    (searched ? " " + searched + " of them " + plural(searched, "rests", "rest") + " on a search result only." : "");
}

/** The two keys as lists of parts. They name only what the table uses. */
function keysOf(cells) {
  const [glyphs, tags] = [cells.map((cell) => cell.glyphs).join(""), new Set(cells.map((cell) => cell.tag))];
  const sources = TAGS.filter(([tag]) => tags.has(tag)).map(([tag, words]) =>
    "[" + tag + "] " + (tag === "1" && !tags.has("2+") ? "one independent source, page opened." : words));
  return { bars: BAR_SIGNS.filter((part) => glyphs.includes(part[0])), sources: tags.has("") ? [...sources, "? Discern does not know."] : sources };
}

function limitsText({ limits }, count) {
  if (!count) return "none recorded";
  const met = limits.filter((limit) => limit.result === "met").length;
  return met === count ? met + " of " + count + " met" : count - met + " not known";
}

/**
 * The line that says what a level rests on. It can be read alone. If "hidden", the product is a finalist whose price and
 * shops are withheld: then no finding stands there, because it can hold an amount, and no page of a shop.
 */
function behindOf(product, feature, { level, text, stated_5: stated, finding, pages }, hidden) {
  const parts = [product + ", " + feature + ": " + text + "."];
  if (level === null) return parts[0];
  if (stated) parts.push("The agent stated 5; no independent page was opened.");
  if (finding && !hidden) parts.push(quoted(finding, Infinity));
  for (const { site, date, opened, shop } of pages)
    parts.push([hidden && shop ? null : site, date, opened ? "opened" : "seen only in a search result"].filter(Boolean).join(", ") + ".");
  if (finding && hidden) parts.push("The finding is in the record.");
  return parts.join(" ");
}

// --- The sentences -----------------------------------------------------------------------------------------------------------------

/**
 * A product in a reason. Only the pick is "the pick". Another product with such a name is told by its place. So is one
 * with a very long name, with no further test: the time of nameKey can grow with the square of the length.
 */
function calledIn({ product, label }, place) {
  if (label === "pick") return "the pick";
  const byPlace = [...product].length > 100 || nameKey(product) === "the pick";
  return byPlace ? "the " + place + ' product named "' + product + '"' : product;
}

/**
 * The first product against the second one: { rival, head, lines }, or null if no sentence stands there. Each line is
 * [start, text]. The bars are compared and not the levels, because with three steps two levels can be one step.
 */
function againstOf([first, second], features) {
  // No sentence compares a finalist whose price is withheld.
  if ([first, second].some(({ price, label }) => price === "withheld" && label !== "runner-up")) return null;
  const said = new Map(["Better", "Maybe better", "Worse", "Maybe worse", "Cannot say"].map((verdict) => [verdict, []]));
  const names = [calledIn(first, "first"), calledIn(second, "second")];
  features.forEach(({ name }, i) => {
    const sides = [first.cells[i], second.cells[i]];
    const [own, other] = sides.map((cell) => cell.bar);
    if (own === null || other === null) return said.get("Cannot say").push(name);
    if (own === other) return;
    const doubts = sides.flatMap(({ tag }, n) => (WEAK_SIDE.get(tag) ? [names[n] + " " + WEAK_SIDE.get(tag)] : []));
    const verdict = own > other ? "Better" : "Worse";
    if (doubts.length) said.get("Maybe " + verdict.toLowerCase()).push(name + " (" + doubts.join("; ") + ")");
    else said.get(verdict).push(name);
  });
  const lines = [...said].filter(([, items]) => items.length).map(([verdict, items]) => [(INDENT + verdict + ":").padEnd(14) + " ", items.join(", ")]);
  return lines.length ? { rival: second.key, head: withLabel(first.product, first.label) + " against " + second.product, lines } : null;
}

// --- The chart -----------------------------------------------------------------------------------------------------------------------

/** Chart, table and note for a result of evaluate. The head of this file says what they are. */
export function chartOf({ view, policy, withheld, labels }) {
  const note = whyNoChart(view);
  if (note) return { table: null, note, block: [], below: [] };

  const { features, cells, compared } = view.levels;
  const labelOf = new Map(labels.map(({ key, label }) => [key, label]));
  const byKey = new Map(view.products.map((product) => [product.key, product]));
  const isLast = (key) => labelOf.get(key) === NOT_RECOMMENDED;
  const titles = features.map(({ name }) => featureTitle(name));
  const products = [...compared.filter((key) => !isLast(key)), ...compared.filter(isLast)].map((key) => {
    const found = byKey.get(key);
    const hidden = withheld && view.finalists.includes(key);
    const product = fileText(found.shown);
    return {
      key, product, maker: fileText(found.maker), label: labelOf.get(key),
      cells: cells[key].map((cell, i) => {
        const { level, word, tag, text, bar, strength, glyphs } = cell;
        return { feature: titles[i], level, word, tag, text, bar, strength, glyphs, behind: behindOf(product, features[i].name, cell, hidden) };
      }),
      limits: limitsText(found, view.limits.length),
      // Without a recommendation no offer shows, also none of a rival.
      price: hidden || policy === "insufficient" ? "withheld" : (found.price?.text ?? "not found"),
    };
  });

  const all = products.flatMap((product) => product.cells);
  const count = [countLine(all), ...(policy === "tie" ? [TIE] : [])];
  const keys = keysOf(all);
  const against = againstOf(products, features);
  const [shown, others] = [products.slice(0, SHOWN), products.slice(SHOWN)];
  const table = {
    known: count.join(" "),
    bar_key: keys.bars.join("  "),
    key: keys.sources.join(" "),
    more: others.length ? "Also compared: " + others.map((one) => quoted(one.product)).join(", ") + ". The viewer shows them." : "",
    features: features.map(({ from, enough_means }, i) => ({ name: titles[i], mark: MARK[from] ?? "", enough: enough_means ?? "not recorded" })),
    products,
    against: against ? [{ rival: against.rival, lines: [against.head, ...against.lines.map(([start, text]) => start + text)] }] : [],
  };

  const priceAt = Math.max(...shown.map((one) => displayWidth(one.limits))) + 2;
  const priceWidth = WIDTH - INDENT.length - NAME_WIDTH - priceAt;
  const parts = [
    count.flatMap((line) => paragraph(line)),
    against ? [...paragraph(against.head), ...against.lines.flatMap(([start, text]) => paragraph(text, start, start.length))] : [],
    table.features.flatMap(({ name, mark, enough }, i) => [
      ...paragraph(withLabel(name, mark) + ". Enough: " + enough),
      ...shown.flatMap((one) => rowsOf(one, [one.cells[i].glyphs + "  " + one.cells[i].text])),
    ]),
    ["Hard limits and price seen", ...shown.flatMap((one) =>
      rowsOf(one, wrap(cellText(one.price), priceWidth).map((line, i) => pad(i ? "" : one.limits, priceAt) + line)))],
    table.more ? paragraph(table.more) : [],
    [...keyLines(keys.bars, "  "), ...keyLines(keys.sources, " ")],
  ].filter((lines) => lines.length);
  return {
    table, note,
    block: parts.flatMap((lines, i) => (i ? ["", ...lines] : lines)),
    below: shown.flatMap((one) => one.cells.map((cell) => cell.behind)),
  };
}
