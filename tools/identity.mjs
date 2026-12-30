// Which product a name means, which page an address means, and which pages are one source.
//
// The record names a product in five places (candidates, shortlist, pick, runners_up, offers), and an agent types each
// of them. Here is the one answer to "is this the same product", so that a price or a recall never goes to another one.
//
// The rules for makers and pages can join too much and can lower a count. They never raise one.
import { domainToUnicode } from "node:url";
import { fileText, holdsWords, hostKeys, JOINED, nameKey, plural, quoted } from "./clean.mjs";
import { siteOf } from "./sites.mjs";

// --- Reading a record that can have any form --------------------------------------------------------------------------

/** A plain object, not null and not a list. */
export const isRecord = (value) => !!value && typeof value === "object" && !Array.isArray(value);
export const listOf = (value) => (Array.isArray(value) ? value : []);
/** The text as it was typed. A number is readable too, for example a product number without quotation marks. */
export const typedText = (value) => (typeof value === "string" ? value : Number.isFinite(value) ? String(value) : "");
export const textOrNull = (value) => typedText(value) || null;

/** The words that the schema allows in a field. The view has one of them or null, so no other text goes on from there. */
export const WORDS = {
  beneficiary: ["self", "recipient"],
  outcome: ["RECOMMEND", "RECOMMEND_WITH_CAVEATS", "INSUFFICIENT_EVIDENCE"],
  reason_code: ["NONE", "INSUFFICIENT_ACCESS", "NO_CONSENSUS", "UNSAFE_BRAND_PROXY", "THIN_EVIDENCE"],
  pick_basis: ["value", "price", "preference", "availability", "gift_returns"],
  from: ["must_have", "nice_to_have", "profile", "category"],
  limit: ["recall", "must_have", "dealbreaker", "profile_filter"],
  result: ["ok", "breaks", "unknown"],
  counterevidence: ["recall", "defect", "dissent", "reliability", "dealbreaker", "other"],
  unknown_reason: ["not_found", "blocked", "conflict", "not_checked"],
  access_tier: ["search", "fetch", "browser", "api"],
  source_class: [
    "professional_review", "editorial_roundup", "video_review", "community_forum", "retailer_user_review",
    "independent_teardown", "manufacturer_spec", "spec_teardown_manufacturer",
  ],
};
export const wordOf = (value, words) => (words.includes(value) ? value : null);

/** Puts items together of which "same" says that they are one, also over a third one. Each group is in the order of the list. */
function joined(items, same) {
  const root = items.map((_, i) => i);
  const find = (i) => {
    while (root[i] !== i) i = root[i];
    return i;
  };
  items.forEach((item, i) => {
    for (let j = 0; j < i; j++) {
      const [a, b] = [find(i), find(j)];
      if (a !== b && same(item, items[j])) root[Math.max(a, b)] = Math.min(a, b);
    }
  });
  const groups = new Map();
  items.forEach((item, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), item]));
  return [...groups.values()];
}

// --- Makers -------------------------------------------------------------------------------------------------------------

const shareOne = (one, other) => one.some((key) => other.includes(key));
/** Both lists come from makerKeysOf. An empty list is a missing maker, and two missing makers are equal. */
const sameMaker = (one, other) => (one.length === 0 && other.length === 0) || shareOne(one, other);

/** The name of a maker for each comparison: "&", and "+" between two words, are the word "and". Another "+" does not count. */
const makerText = (name) =>
  nameKey(name.replace(/[&＆﹠]/g, " & ")).replace(/(?<=[\p{L}\p{M}\p{N}]) ?\+ ?(?=[\p{L}\p{N}])/gu, " and ");
/**
 * The name with the word "and" and without it, so "Black Decker" is "Black & Decker". The word goes only between two
 * others: "And Co" is not "Co".
 */
const formsOfMaker = (name) => {
  const text = makerText(name);
  return [...new Set([text, text.replace(/ and(?= )/g, "")])];
};

/** The same function, but it reads a name one time and then knows it, because each maker is compared with many others. */
function remembered(read) {
  const known = new Map();
  return (name) => {
    if (!known.has(name)) {
      if (known.size === 2000) known.clear();
      known.set(name, read(name));
    }
    return known.get(name);
  };
}
const makerKeysOf = remembered((name) => [...new Set(formsOfMaker(name).flatMap(hostKeys))]);
const keysOfPart = remembered(hostKeys);

/** The words of both forms with one space between them, in both web spellings: "Müller-Fans" is "muller fans" and "mueller fans". */
const spelled = remembered((name) => [...new Set(formsOfMaker(name).flatMap((text) => {
  const words = text.split(/[^\p{L}\p{M}\p{N}]+/u).map(keysOfPart).filter((forms) => forms.length);
  return [0, -1].map((form) => words.map((forms) => forms.at(form)).join(" "));
}))]);
const holdsOne = (texts, names) => texts.some((text) => names.some((name) => holdsWords(text, name)));

/** Do two makers fit loosely: equal, one name holds the other as whole words, or one is missing. */
export function makersFit(one, other) {
  const [a, b] = [makerKeysOf(one), makerKeysOf(other)];
  if (!a.length || !b.length || shareOne(a, b)) return true;
  const [first, second] = [spelled(one), spelled(other)];
  return holdsOne(first, second) || holdsOne(second, first);
}

/**
 * The words of a maker's name, and the same words without "and". A word ends at a space. "least" is the number of words
 * that a shortened name needs. The sign "&" at the start is no name by itself, so and.example does not belong to "& Other
 * Stories". One letter is none either, because "m." is the start of many mobile addresses and not of pages of "M Audio".
 */
function namesOfMaker(maker) {
  const typed = makerText(maker).split(" ").filter((word) => /[\p{L}\p{N}]/u.test(word));
  const startsWithAnd = /^[^\p{L}\p{N}]*[&＆﹠]/u.test(maker);
  return [typed, typed.filter((word) => word !== "and")].map((words) => {
    const isShort = words.length > 1 && words[0].match(/[\p{L}\p{N}]/gu).length === 1;
    return { words, least: isShort || (startsWithAnd && words === typed) ? 2 : 1 };
  });
}

/** Is the key the first words of the name, or all of them? It reads only as many words as the key is long, each one time. */
function startsName(key, { words, least, keys }, form) {
  let end = 0;
  for (let i = 0; i < words.length; i++) {
    const part = (keys[i] ??= hostKeys(words[i])).at(form) ?? "";
    if (!key.startsWith(part, end)) return false;
    end += part.length;
    if (end === key.length) return i + 1 >= least && (words[i] !== "and" || i === 0 || i + 1 === words.length);
  }
  return false;
}

/**
 * A function that says if an owner, a part of a host or a whole site has the name of one of these makers. The name can
 * also stand there without words at its end, and without "and". So "alder" belongs to "Alder Group", and "bowerswilkins"
 * to "Bowers & Wilkins".
 */
function makerTest(makers) {
  const names = makers.flatMap(namesOfMaker).map((name) => ({ ...name, keys: [] }));
  return (text) => makerKeysOf(text).some((key) => names.some((name) => startsName(key, name, 0) || startsName(key, name, -1)));
}

/** A function that says if an owner or the name of a site holds the whole name of one of these makers, in any spelling. */
function holdsMakerTest(makers) {
  const forms = makers.flatMap(namesOfMaker).map(({ words }) => words.join(" ")).flatMap((name) => [...spelled(name), ...hostKeys(name)]);
  const names = [...new Set(forms)];
  return (text) => holdsOne(spelled(text), names);
}

/** Every part of a host before its public ending: "shop" and "alder" of shop.alder.example. */
function labelsOf(host) {
  const labels = host.split(".");
  return labels.slice(0, labels.length - siteOf(host).split(".").length + 1);
}

/** Each part of the host counts, and also the whole site, because a maker can have the name "Alder.com". */
function standsOnSiteOf(address, isMakers) {
  const page = webPage(address);
  return !!page && [...labelsOf(page.host), siteOf(page.host)].some(isMakers);
}

/** Does the page stand on a site of one of these makers, whatever class was typed? */
export const isMakersPage = (address, makers) => standsOnSiteOf(address, makerTest(makers));

// --- Products -------------------------------------------------------------------------------------------------------------

const NUMBER_LENGTHS = new Set([8, 12, 13, 14]);

/**
 * GTIN, UPC and EAN are one kind of number: digits, with spaces and hyphens between them. Zeros at the start only fill it
 * up to a length. Any other text is a shop number or a sentence ("not found on 2 pages"). It names no product.
 */
function productNumber(id) {
  const key = nameKey(typedText(id));
  const digits = key.replace(/\D/g, "");
  return /^\d[\d -]*\d$/.test(key) && NUMBER_LENGTHS.has(digits.length) ? digits.replace(/^0+/, "") : "";
}

/**
 * A text without a digit, or a sentence, is no model number. All others that are no placeholder count for a reference, a
 * conflict and a removal.
 */
const isModelNumber = (key) => /\p{Nd}/u.test(key) && key.split(" ").length <= 3;

const lettersOf = (key) => key.replace(/[^\p{L}\p{Nd}]/gu, "");
/**
 * A year or two: "2025", "2024-2025", "2024-25". The second one is not before the first one, and in the short form it is
 * one of the next years. So "2050-15" is the number of a model.
 */
function isYear(key) {
  const [, first, century, second] = /^((?:19|20)\d\d)(?: ?- ?(19|20)?(\d\d))?$/.exec(key) ?? [];
  if (!second) return first !== undefined;
  return century ? century + second >= first : (second - first.slice(2) + 100) % 100 < 10;
}
/** Only one of these words with a number: "gen 2", "Mk2", "version-3", "2nd Gen", "2nd Gen (2022)", and also "MK270". */
const isWordAndNumber = (key) =>
  /^(?:(?:gen|generation|mk|mark|rev|ver|version|series)\p{Nd}+|\p{Nd}+(?:st|nd|rd|th)?(?:gen|generation|version|series)\p{Nd}*)$/u.test(lettersOf(key));
/** A generation has a short number or a year. "MK270" can be a model. In doubt it joins nothing, but no recall gets lost. */
const isEdition = (key) => isWordAndNumber(key) && key.match(/\p{Nd}+/gu).every((number) => /^\p{Nd}{1,2}$/u.test(number) || isYear(number));
const HOLDS_JOINED = new RegExp("(?=\\p{L})[" + JOINED + "]", "u");
/**
 * Is this model number a code: "AQ5", "WH-1000XM5" or "866724-0100"? No other one can join two candidates, because two
 * products of one maker can share a year, a voltage or a generation.
 */
function isCode(key) {
  if (key.includes(" ")) return false;
  const signs = lettersOf(key);
  if (/^[\p{Nd}-]+$/u.test(key)) return signs.length >= 5 && !isYear(key);
  return [...signs].length >= 3 && /^\p{L}+\p{Nd}/u.test(signs) && !HOLDS_JOINED.test(signs);
}

// Signs around the first word do not count: "(n/a)", "Unknown.", "- see the label". The word ends at a space, at each "_"
// that no digit follows ("not_checked", but not "NO_7") and at each "/", ":", "," or ";" ("unknown/none"), but not at "-"
// or ".": "NA-1000" and "No.7" are models. These four signs do not end it behind "no" and "na", because "NO/7" and
// "NA/EU" can be models too.
const NO_MODEL =
  /^[^\p{L}\p{Nd}]*(?:unknown|unspecified|n\/a|n \/ a|n\. ?a|none|not|null|tbd|various|see)[^\p{L}\p{M}\p{Nd} ]*(?:[ /:,;]|_(?!\p{Nd})|$)/u;
const NO_OR_NA = /^[^\p{L}\p{Nd}]*(?:no|na)[^\p{L}\p{M}\p{Nd} ]*(?: |_(?!\p{Nd})|$)/u;
const NOT_THERE = /not[ _-]+(?:listed|found|stated|given|known|available)/;
/** Does the text in place of a model number say something about the model, and not only that nobody knows it? */
const saysModel = (key) =>
  /[\p{L}\p{Nd}]/u.test(key) && ![NO_MODEL, NO_OR_NA, NOT_THERE].some((placeholder) => placeholder.test(key));

/**
 * Does a model text mean the same thing on each product? Words without a digit and without a hyphen can be a placeholder
 * in any language, and so can letters that are written without spaces. Such a text counts only if a name holds it.
 */
const isClearText = (text) => /\p{Nd}|[\p{L}\p{M}]-\p{L}/u.test(text) && !HOLDS_JOINED.test(text);

const SPACES_AND_HYPHENS = /[ -]+/;

/**
 * What a recall compares in place of a model number: also a text that is no number, such as "QC-Ultra", but no year and no
 * generation. "HD 600" and "HD600" are one text. Behind the sign "/" stands a color or a region, so "AH1000XM5/B" counts
 * as "AH1000XM5" too. If a year or a generation stands before the sign, the text counts only with a code behind it: "Gen 2/B"
 * does not, and "Series 9/A2978" does. "inNames" says if the text is also looked for in the names of other products.
 */
function modelTextsOf(model) {
  const [start, ...rest] = model.split("/").map((part) => part.trim());
  const isShared = (key) => isYear(key) || isEdition(key);
  if (isShared(start) && !rest.some((part) => isNameCode(part) && !isShared(part))) return [];
  return [model, ...(start !== model && isNameCode(start) ? [start] : [])].filter((key) => key !== "" && !isShared(key))
    .map((key) => ({ text: joinedUp(key).text, isClear: isClearText(key), inNames: isNameCode(key) }));
}
/** A code, or up to three words that are one without their spaces: "HD 600". */
const isNameCode = (key) => isCode(key) || (/^\p{L}/u.test(key) && isModelNumber(key) && isCode(joinedUp(key).text));

/** What an entry says about its product, in the form that is compared. */
function mentionOf(entry) {
  const ids = isRecord(entry.durable_ids) ? entry.durable_ids : {};
  const typed = nameKey(typedText(ids.model_no));
  const model = saysModel(typed) ? typed : "";
  return {
    typedName: typedText(entry.product),
    typedMaker: typedText(entry.maker),
    name: nameKey(typedText(entry.product)),
    makerKeys: makerKeysOf(typedText(entry.maker)),
    numbers: [ids.gtin, ids.upc, ids.ean].map(productNumber).filter(Boolean),
    model: isModelNumber(model) ? model : "",
    code: isCode(model) && !isWordAndNumber(model) ? model : "",
    modelTexts: modelTextsOf(model), // only for a recall
    variant: nameKey(typedText(ids.variant)),
  };
}

const sameProduct = (a, b) =>
  shareOne(a.numbers, b.numbers) ||
  (sameMaker(a.makerKeys, b.makerKeys) &&
    ((a.code !== "" && a.code === b.code && a.variant === b.variant) || (a.name !== "" && a.name === b.name)));

/** One product with the names, makers and ids of all its copies. It shows the first name that a person can see. */
function productOf(copies) {
  const withMaker = copies.filter((copy) => copy.makerKeys.length);
  return {
    key: null,
    copies,
    typedName: (copies.find((copy) => visibleName(copy.typedName)) ?? copies[0]).typedName,
    typedMaker: (withMaker[0] ?? copies[0]).typedMaker,
    names: copies.map((copy) => copy.name).filter(Boolean),
    // A copy without a maker does not make the product fit every maker.
    makers: [...new Set(withMaker.map((copy) => copy.typedMaker))],
    makerKeys: withMaker.flatMap((copy) => copy.makerKeys),
    numbers: copies.flatMap((copy) => copy.numbers),
    models: copies.map((copy) => copy.model).filter(Boolean),
  };
}

const hasName = (product, mention) => mention.name !== "" && product.names.includes(mention.name);
const fitsMaker = (product, mention) =>
  !product.makers.length || product.makers.some((maker) => makersFit(maker, mention.typedMaker));
const sharesModel = (product, mention) => mention.model !== "" && product.models.includes(mention.model);
const canHaveModel = (product, mention) => sharesModel(product, mention) && fitsMaker(product, mention);
// A model number names a product only together with a maker, so a reference without a maker finds nothing by it.
const hasModel = (product, mention) => mention.makerKeys.length > 0 && canHaveModel(product, mention);
/** What an entry says, without a model number that is only a year or a generation. Many products share one, so it finds none alone. */
const yearless = (mention) => (mention.modelTexts.length ? mention : { ...mention, model: "" });
/** No recall goes to another product by its year or its generation. So such a number finds nothing for an entry with a recall. */
const withoutYear = (mention) => (removalsIn(mention.entry).some((one) => one.recall) ? yearless(mention) : mention);

/**
 * The product that a reference points to. Everything that the reference says must point to the same one, so the name of
 * one product with the number of another one is a conflict and never gives a price. The maker counts also if name and
 * number agree.
 */
function resolveMention(products, typed) {
  const named = products.filter((product) => hasName(product, typed));
  const mention = named.length ? withoutYear(typed) : yearless(typed);
  const notResolved = { state: "not resolved", product: null };
  const inConflict = { state: "in conflict", product: null };
  const sets = [
    ...mention.numbers.map((number) => products.filter((product) => product.numbers.includes(number))),
    products.filter((product) => hasModel(product, mention)),
    named,
  ].filter((set) => set.length);
  if (!sets.length) return notResolved;

  let left = products.filter((product) => sets.every((set) => set.includes(product)));
  if (!left.length) return inConflict;
  if (left.length > 1) {
    if (!mention.makerKeys.length) return notResolved;
    const equal = left.filter((product) => sameMaker(product.makerKeys, mention.makerKeys));
    left = equal.length ? equal : left.filter((product) => fitsMaker(product, mention));
    if (left.length > 1) return notResolved;
  }
  const [product] = left;
  // A model number without a maker finds nothing. But if only other products can have it, the reference means two of them.
  const withModel = products.filter((one) => canHaveModel(one, mention));
  const fits = !!product && fitsMaker(product, mention) && (!withModel.length || withModel.includes(product));
  return fits ? { state: "resolved", product } : inConflict;
}

/**
 * The products that a removal is about, if its entry points to no single one: each that it can mean. A model number counts
 * here without a maker too, because no recall may get lost. The report asks the same about an offer: in doubt it means the
 * removed product, because nobody may buy that by mistake.
 */
function meantBy(products, typed) {
  const mention = withoutYear(typed);
  return products.filter((product) => shareOne(product.numbers, mention.numbers) ||
    ((hasName(product, mention) || sharesModel(product, mention)) && fitsMaker(product, mention)));
}

// --- How far a recall goes ---------------------------------------------------------------------------------------------------

/** A name without spaces and hyphens, and the places where one of them stood. */
const joinedUp = remembered((name) => {
  const edges = new Set([0]);
  let text = "";
  for (const part of name.split(SPACES_AND_HYPHENS)) edges.add((text += part).length);
  return { text, edges };
});

/** Does the name hold the model text as whole words? Spaces and hyphens do not count, so "AH 1000XM5" holds "AH-1000XM5". */
function holdsModel(name, modelText) {
  const { text, edges } = joinedUp(name);
  for (let start = text.indexOf(modelText); start !== -1; start = text.indexOf(modelText, start + 1)) {
    const end = start + modelText.length;
    // Two places hold one letter of every alphabet.
    const before = edges.has(start) ? "" : text.slice(Math.max(0, start - 2), start);
    const after = edges.has(end) ? "" : text.slice(end, end + 2);
    if (holdsWords(before + modelText + after, modelText)) return true;
  }
  return false;
}

/** Is a model number of one product a code that stands in a name of the other one? */
const nameHoldsCode = (one, other) =>
  one.copies.some(({ modelTexts }) => modelTexts.some(({ text, inNames }) => inNames && other.names.some((name) => holdsModel(name, text))));

const textsOf = (product) => product.copies.flatMap((copy) => copy.modelTexts);
const shareModelText = (one, other) => textsOf(one).some(({ text, isClear }) => textsOf(other).some((same) => text === same.text &&
  (isClear || same.isClear || [...one.names, ...other.names].some((name) => holdsModel(name, text)))));

// Many makers begin with one of these words or with one letter, so the next word counts: "The Alder Company", "L'Alder".
const COMMON_FIRST = new Set(["and", "the", "dr", "de", "la", "le", "les", "los", "el", "il", "der", "die", "das"]);
const firstWords = (maker) => spelled(maker).map((name) =>
  name.split(" ").find((word) => [...word].length > 1 && !COMMON_FIRST.has(word)) ?? name);
/**
 * Can one of these makers be one of the others? "Alder Electronics Inc." and "Alder Corporation" can. An empty list is a
 * missing maker.
 */
const canBeOneMaker = (makers, others) => !makers.length || !others.length ||
  makers.some((one) => others.some((other) => makersFit(one, other) || shareOne(firstWords(one), firstWords(other))));

/**
 * Does a recall go on from one product to the other one? "holders" are the makers of all that hold the recall. The variant
 * does not count.
 */
const goesOn = (one, other, holders) => shareOne(one.numbers, other.numbers) ||
  ((shareOne(one.names, other.names) || shareModelText(one, other) || nameHoldsCode(one, other) || nameHoldsCode(other, one)) &&
    canBeOneMaker(one.makers, other.makers) && canBeOneMaker(holders, other.makers));

/**
 * Do both have a GTIN, or both a clear model text, and is none of them equal? Then the same name can stand for two products.
 * Model numbers are compared as for a recall: "MR500/B" is no other number than "MR-500", and "BL 660" is another one than
 * "BL 610".
 */
function hasOtherNumber(product, mention) {
  const one = productOf([mention]), hasClearText = (each) => textsOf(each).some((text) => text.isClear);
  return !shareOne(product.numbers, one.numbers) && !shareModelText(product, one) &&
    ((product.numbers.length > 0 && one.numbers.length > 0) || (hasClearText(product) && hasClearText(one)));
}

/** The entries of the shortlist that point to no candidate. Those of one product are together. */
export const notCandidates = (shortlist) => joined(shortlist.filter((one) => !one.product), sameProduct);

/**
 * The other products that a recall removes. Two listings of one product can stay two products, for example because one
 * names a color or writes the maker in another way. They keep their own names, claims and offers, but a recall of one is a
 * recall of both, and it goes on from product to product. This is for a recall only: a broken limit stays with its product.
 *
 * The first argument is the result of identify. "recalled" is a product of its "products" or "others", or the entry of
 * its "shortlist" that holds the recall. An entry stands for itself, with its copies in the shortlist, and for each
 * product that it can mean (its "about"). Gives { also, goesTo }:
 *   also              the products that it reaches, in the order of the candidates and then those of "others". It does not
 *                     hold what "recalled" stands for
 *   goesTo(mention)   the products from which the recall goes on to a reference, as if this were a candidate too
 */
export function reachOf({ products, others, shortlist }, recalled) {
  const itself = () => productOf(notCandidates(shortlist).find((copies) => copies.includes(recalled)) ?? [recalled]);
  const known = recalled.copies ? [recalled] : [recalled.other ?? itself(), ...recalled.about];
  const holders = known.flatMap((product) => product.makers);
  const all = [...products, ...others];
  const reached = [...known];
  // The list grows inside of the loop, so each product that is found is looked at too.
  for (const one of reached) reached.push(...all.filter((product) => !reached.includes(product) && goesOn(one, product, holders)));
  return {
    also: all.filter((product) => reached.includes(product) && !known.includes(product)),
    goesTo: (mention) => {
      const one = productOf([mention]);
      return reached.filter((product) => goesOn(product, one, holders)).flatMap((product) => (all.includes(product) ? [product] : recalled.about));
    },
  };
}

/**
 * The products of "removed" that a reference can mean if it fits no candidate. "reaches" holds what reachOf gave for each
 * recall. A recall goes on to the reference as it goes to a candidate, so the same listing has the same answer in each list.
 * A broken limit stays with its product: there the reference must have its GTIN, or its name or model number and a maker
 * that fits.
 */
export function canMean(mention, removed, reaches) {
  const found = new Set([...reaches.flatMap((reach) => reach.goesTo(mention)), ...meantBy(removed, yearless(mention))]);
  return removed.filter((product) => found.has(product) || product.copies.includes(mention));
}

// --- Names that people see --------------------------------------------------------------------------------------------------

const NOTHING_VISIBLE = /^[\s\p{Cc}\p{Default_Ignorable_Code_Point}\u2800]*$/u;
/** The clean name, or an empty text if a person would see nothing. */
function visibleName(typed) {
  const name = fileText(typed).trim();
  return NOTHING_VISIBLE.test(name) ? "" : name;
}

/** The names of one product by itself. */
function namesOf(typedName, typedMaker) {
  const name = visibleName(typedName);
  const maker = fileText(typedMaker).trim();
  const by = hostKeys(typedMaker).length ? " by " + maker : "";
  const shown = name || "no name";
  return { name, maker, by, shown, full: shown + by, cited: quoted(shown) + by };
}

/**
 * The names of all products of a run. Two products never show the same text: they get their maker, and then a number.
 * If the maker stands in "shown" for this reason, it does not stand a second time in "full" and "cited".
 */
export function nameProducts(products) {
  const names = products.map(({ typedName, typedMaker }) => namesOf(typedName, typedMaker));
  // The text, with a number behind it if another product has it already.
  const alone = (used, base) => {
    let text = base;
    for (let number = 2; used.has(keyOf(text)); number++) text = base + " (" + number + ")";
    used.add(keyOf(text));
    return text;
  };
  // A name such as "™" has no key. It is still the same text as another "™".
  const keyOf = (shown) => nameKey(shown) || shown;
  const count = new Map();
  for (const { shown } of names) count.set(keyOf(shown), (count.get(keyOf(shown)) ?? 0) + 1);
  const [usedShown, usedCited] = [new Set(), new Set()];
  return names.map((one) => {
    const withMaker = count.get(keyOf(one.shown)) > 1 && one.by !== "";
    const base = withMaker ? one.shown + one.by : one.shown;
    const shown = alone(usedShown, base);
    const by = withMaker ? "" : one.by;
    // The maker and the number stand behind the quotation marks if the text would be cut there.
    const isCut = quoted(shown) !== quoted(shown, Infinity);
    const cited = isCut ? quoted(one.shown) + shown.slice(one.shown.length) : quoted(shown);
    return { name: one.name, maker: one.maker, shown, full: shown + by, cited: alone(usedCited, cited + by) };
  });
}

// --- All names of a record ---------------------------------------------------------------------------------------------------

/**
 * Is a limit entry about a recall? Each one of kind "recall" is. An entry that removes the product is too if its words
 * speak of a recall, whatever its kind says, because the buyer must see that.
 */
export const isRecall = ({ kind, rule, result, detail }) =>
  kind === "recall" || (result === "breaks" && [rule, detail].some((text) => nameKey(typedText(text)).includes("recall")));

const REMOVES = new Set(["recall", "dealbreaker"]);
/** The recalls and the broken limits in an entry of the shortlist. */
export const removalsIn = (entry) => listOf(entry.counterevidence).filter((one) => isRecord(one) && REMOVES.has(one.kind))
  .map(({ kind, detail, source }) => ({ recall: isRecall({ kind, detail, result: "breaks" }), detail, source }));
const holdsRemoval = (entry) => removalsIn(entry).length > 0;

/**
 * Every product of a record, and what each reference points to.
 *
 * products: in the order of the first copy, with key, names and the entries of all copies.
 * others: products that stand only in the shortlist, if one of their entries has a recall or a broken limit. They have
 * no key.
 * pick (or null), runners_up, shortlist, offers: the references, each with "product" (or null) and its state. An entry of
 * the shortlist has "about": the products that a removal in it is about. If it is empty, the removal is about "other".
 */
export function identify(rec) {
  const mentions = (list) =>
    listOf(rec[list]).flatMap((entry, index) =>
      isRecord(entry) ? [{ ...mentionOf(entry), entry, index, place: list + "[" + index + "]" }] : []);
  const products = joined(mentions("candidates"), sameProduct).map(productOf);
  products.forEach((product, i) => { product.key = "p" + (i + 1); });
  const resolved = (list) => list.map((mention) => ({ ...mention, other: null, ...resolveMention(products, mention) }));

  const shortlist = resolved(mentions("shortlist"));
  for (const one of shortlist) one.about = one.product ? [one.product] : meantBy(products, holdsRemoval(one.entry) ? one : yearless(one));
  // A copy without a removal belongs to the product too: it can hold a second name or a model text. The entries with a
  // removal come first, because the product is shown with the name of the first one.
  const removedOthers = () => joined(shortlist.filter((one) => !one.about.length), sameProduct)
    .map((copies) => copies.sort((a, b) => holdsRemoval(b.entry) - holdsRemoval(a.entry)))
    .filter(([first]) => holdsRemoval(first.entry)).map(productOf);
  // The same words mean the same product everywhere. So a reference with a name of a removed product that is no candidate
  // points to no candidate, also if its GTIN is the one of a candidate. Only a number that the removed product has too, and
  // that is another one, says that the reference means something else.
  let others = removedOthers();
  const meansNoCandidate = (mention) => !products.some((product) => hasName(product, mention)) && others.some((other) =>
    hasName(other, mention) && canBeOneMaker(other.makers, [mention.typedMaker]) && !hasOtherNumber(other, mention));
  const references = (list) => resolved(list).map((one) => (meansNoCandidate(one) ? { ...one, state: "not resolved", product: null } : one));
  // An entry that joins a removed product brings its names and numbers, so look again until no other one joins.
  const joinsNow = () => shortlist.filter((one) => one.about.length && !holdsRemoval(one.entry) && meansNoCandidate(one));
  for (let more = joinsNow(); more.length; more = joinsNow()) {
    for (const one of more) Object.assign(one, { state: "not resolved", product: null, about: [] });
    others = removedOthers();
  }
  for (const other of others) for (const copy of other.copies) if (holdsRemoval(copy.entry)) copy.other = other;

  const all = [...products, ...others];
  nameProducts(all).forEach((names, i) => Object.assign(all[i], names));
  const [pick] = references(isRecord(rec.pick) ? [{ ...mentionOf(rec.pick), entry: rec.pick, index: null, place: "pick" }] : []);
  return {
    products, others, pick: pick ?? null, shortlist,
    runners_up: references(mentions("runners_up")),
    offers: references(mentions("offers")),
  };
}

/** A reference in the form of the view. One that points to no product has the names that were typed. */
export function referenceView(reference) {
  const { shown, full, cited } = reference.product ?? reference.other ?? namesOf(reference.typedName, reference.typedMaker);
  return {
    place: reference.place, index: reference.index, state: reference.state, key: reference.product?.key ?? null,
    shown, full, cited, named: visibleName(reference.typedName) !== "",
    has_id: reference.numbers.length > 0 || reference.model !== "",
  };
}

/** The products that stand more than one time in the candidates or in the shortlist. One that is no candidate has no key. */
export function copiesOf({ products, shortlist }) {
  const more = (list, key, entries) =>
    entries.length > 1 ? [{ key, list, places: entries.map((entry) => entry.place) }] : [];
  return [
    ...products.flatMap((product) => more("candidates", product.key, product.copies)),
    ...products.flatMap((product) => more("shortlist", product.key, shortlist.filter((one) => one.product === product))),
    ...notCandidates(shortlist).flatMap((entries) => more("shortlist", null, entries)),
  ];
}

// --- What a removed product does to other names -------------------------------------------------------------------------------

/**
 * The removed product that a pick or a runner-up stands for, or null. A reference that points to one product is removed
 * only with that product. One that is not resolved or in conflict is removed if it has the name of a removed product.
 * "removed" is a list of products of identify, with those of "others".
 */
export function removedProductOf(reference, removed) {
  if (reference.product) return removed.includes(reference.product) ? reference.product : null;
  const named = removed.filter((product) => hasName(product, reference));
  return named.find((product) => fitsMaker(product, reference)) ?? named[0] ?? null;
}

/**
 * One line for the buyer and one note for the agent for each removed product with a name like the pick: one name holds the
 * other one, and the makers can be the same. It is no rule, because "Quiet 5" and "Quiet 5 Pro" can be two products.
 * "removed" is a list of { product, recall }, with the products of identify.
 */
export function similarNames(pick, removed) {
  if (!pick) return [];
  const [names, makers] = pick.product ? [pick.product.names, pick.product.makers] : [[pick.name], [pick.typedMaker]];
  const own = removedProductOf(pick, removed.map((one) => one.product));
  const pickName = quoted(referenceView(pick).shown);
  return removed
    .filter(({ product }) => product !== own && product !== pick.product &&
      names.some((name) => product.names.some((other) => holdsWords(name, other) || holdsWords(other, name))) &&
      (!makers.length || !product.makers.length || makers.some((one) => product.makers.some((other) => makersFit(one, other)))))
    .map(({ product, recall }) => {
      const name = quoted(product.shown) + (recall ? " (recall)." : " (a limit).");
      return {
        line: "A product with a similar name was removed: " + name + " Compare the model numbers.",
        note: {
          id: "similar-name",
          text: pickName + ": A product with a similar name was removed, " + name,
          do: "Compare the model numbers.",
        },
      };
    });
}

// --- Pages -----------------------------------------------------------------------------------------------------------------------

/** The parts of an http or https address, or null. The host has no "www." and no point at its end. */
function webPage(address) {
  let url;
  try { url = new URL(typedText(address)); } catch { return null; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname.replace(/\.$/, "").replace(/^www\.(?=[^.]+\.)/, "");
  return host ? { url, host } : null;
}

/**
 * Key to compare two addresses, or "" for one that is missing or not http or https. What does not change the page goes
 * away: http or https, "www.", the fragment, the parameters that only count visitors, and a slash at the end.
 */
export function pageKey(address) {
  const page = webPage(address);
  if (!page) return "";
  const { url, host } = page;
  const query = url.search.slice(1).split("&").filter((part) => part !== "" && !/^utm_/i.test(part)).join("&");
  const key = host + (url.port && ":" + url.port) + url.pathname.replace(/\/$/, "") + (query && "?" + query);
  // "%c3%a9" and "%C3%A9" are the same letter.
  return key.replace(/%[0-9a-f]{2}/gi, (code) => code.toUpperCase());
}

/** The site of an address, or null. */
export const siteOfPage = (address) => {
  const page = webPage(address);
  return page && siteOf(page.host);
};

const WIDE_SIGN = /[、。，．：；（）「」『』【】]/;

/** The keys of an address with signs behind it: without each of the last eight signs one by one, and without all of them. */
function keysOfWord(word) {
  let end = word.length;
  while (end > 0 && ",;:.)".includes(word[end - 1])) end--;
  const ends = [end];
  for (let at = word.length; at > end && at >= word.length - 8; at--) ends.push(at);
  return ends.map((at) => pageKey(word.slice(0, at))).filter(Boolean);
}
/** The first word of an entry in a list of pages. Other words can stand behind the address. */
const addressIn = (entry) => typedText(entry).trim().split(/\s/, 1)[0];

const OPENING = { ")": "(", "]": "[", "}": "{" };
/** An address without the signs behind it that close a sentence. A closing bracket stays if its opening one is there. */
export function withoutEndSigns(address) {
  const open = { "(": 0, "[": 0, "{": 0 };
  let end = 0;
  for (let i = 0; i < address.length; i++) {
    const [sign, opening] = [address[i], OPENING[address[i]]];
    if (sign in open) open[sign]++;
    if (opening ? open[opening] === 0 : ".,;:!?'\"’”»".includes(sign)) continue;
    if (opening) open[opening]--;
    end = i + 1;
  }
  return address.slice(0, end);
}

const claimsOf = (candidate) => listOf(candidate.evidence).filter(isRecord);
const sourceOf = (claim) => (isRecord(claim.provenance) ? claim.provenance : {});
const pagesOfClaims = (claims) => claims.map((one) => pageKey(sourceOf(one).url)).filter(Boolean);

/**
 * The keys of the pages that a claim of the record calls paid. The flag describes the page and not the claim, so it holds
 * also for the other claims that cite the page, about each product.
 */
export function paidPagesOf(rec) {
  const claims = listOf(rec.candidates).filter(isRecord).flatMap(claimsOf);
  return new Set(pagesOfClaims(claims.filter((one) => one.affiliate_or_sponsored_flag === true)));
}

const MAKER_CLASSES = new Set(["manufacturer_spec", "spec_teardown_manufacturer"]);

/** A function that says if a claim comes from one of these makers: by its class, its owner or its address. */
function makersClaimTest(makers) {
  const isMakers = makerTest(makers);
  return (claim) => {
    const { source_class, owner, url } = sourceOf(claim);
    return MAKER_CLASSES.has(source_class) || isMakers(typedText(owner)) || standsOnSiteOf(url, isMakers);
  };
}

/**
 * What the claims of a record say about the makers of all its products. The page of a maker is no independent page about a
 * product of another one.
 *
 * named: a function that gives the makers whose whole name is the owner, the name of the site or the whole site of a
 * claim. The first words are not enough here: nature.com is no page of a rival "Nature Made".
 * pages: the makers of each page that a claim gives to one. Like the paid mark, this holds for each product.
 */
export function makersPagesOf(products) {
  const typed = products.flatMap((product) => product.makers);
  const known = new Map(typed.flatMap((maker) => makerKeysOf(maker).map((key) => [key, maker])));
  const named = (claim) => {
    const { owner, url } = sourceOf(claim);
    const site = siteOfPage(url);
    return [typedText(owner), ...(site ? [site.split(".")[0], site] : [])].flatMap(makerKeysOf).flatMap((key) => known.get(key) ?? []);
  };
  const pages = new Map();
  for (const product of products) {
    const isOwn = makersClaimTest(product.makers);
    for (const claim of product.copies.flatMap(({ entry }) => claimsOf(entry))) {
      const key = pageKey(sourceOf(claim).url);
      const [mine, makers] = [isOwn(claim), named(claim)];
      if (key && (mine || makers.length)) pages.set(key, new Set([...(pages.get(key) ?? []), ...makers, ...(mine ? product.makers : [])]));
    }
  }
  return { named, pages };
}

const READ = new Set(["fetch", "browser", "api"]);

/**
 * A function that gives the state of a page: failed, opened, search or unlisted. The state belongs to the page and not
 * to the entry that cites it: one claim, limit entry or offer that read the page is enough for "opened".
 *
 * A run of 0.2.0 has pages that are in no list. Such a page has the state "search" if an entry saw it in a search and none
 * read it. The second argument is the access tier of the entry that asks: without an address there is no page to compare,
 * and a removal can ask for its address without the signs behind it.
 */
export function pagesOf(rec, old = false) {
  const universe = isRecord(rec.search_universe) ? rec.search_universe : {};
  const listed = new Set(listOf(universe.sources_hit).map(addressIn).flatMap(keysOfWord));
  // Only here a wide sign ends the address: a page that failed must not count, but no page is listed by a guess.
  const failed = new Set(listOf(universe.sources_failed_or_blocked).map(addressIn)
    .flatMap((word) => [...keysOfWord(word), ...keysOfWord(word.split(WIDE_SIGN, 1)[0])]));
  const candidates = listOf(rec.candidates).filter(isRecord);
  const entries = [
    ...candidates.flatMap(claimsOf).map(sourceOf).map((one) => [one.url, one.access_tier]),
    ...candidates.flatMap((one) => listOf(one.filter_results)).filter(isRecord).map((one) => [one.source_url, one.access_tier]),
    ...listOf(rec.offers).filter(isRecord).map((one) => [one.url, one.provenance_tier]),
  ].map(([address, tier]) => [pageKey(address), tier]);
  const read = new Set(entries.filter(([, tier]) => READ.has(tier)).map(([key]) => key));
  const found = new Set(entries.filter(([, tier]) => tier === "search").map(([key]) => key));
  return (address, tier) => {
    const key = pageKey(address);
    if (failed.has(key)) return "failed";
    if (listed.has(key)) return read.has(key) || READ.has(tier) ? "opened" : "search";
    const isFound = key ? found.has(key) && !read.has(key) : tier === "search";
    return old && isFound ? "search" : "unlisted";
  };
}

const MONTH = "(?:0[1-9]|1[0-2])";
const DAY = "(?:0[1-9]|[12]\\d|3[01])";
const DATE = new RegExp("^\\d{4}(?:-" + MONTH + "(?:-" + DAY + ")?)?$");
const DATE_AND_TIME = new RegExp("^\\d{4}-" + MONTH + "-" + DAY + "(?=[T ])");

/** The date of a page as "2026", "2026-08" or "2026-08-02", or null. No other text is a date. */
export function dateOf(text) {
  const typed = typedText(text);
  return DATE.test(typed) ? typed : (typed.match(DATE_AND_TIME)?.[0] ?? null);
}

/** The latest date. As text, a month comes before each of its days, so a missing part counts as the first one. */
const latest = (dates) => dates.filter(Boolean).sort().at(-1) ?? null;

// --- Sources of a product --------------------------------------------------------------------------------------------------------

// One platform holds many authors, so two pages of it are not one source.
const PLATFORM_CLASSES = new Set(["video_review", "community_forum"]);

const sameSource = (a, b) =>
  (a.pageKey !== "" && a.pageKey === b.pageKey) ||
  (a.cluster !== "" && a.cluster === b.cluster) ||
  (a.owner !== "" && a.owner === b.owner) ||
  (a.view.site !== null && a.view.site === b.view.site && !a.isPlatform && !b.isPlatform);

const boolOrNull = (value) => (typeof value === "boolean" ? value : null);

/**
 * Each claim about a product, with what the grouping needs. Its kind is worked out before anybody asks if it counts. A
 * page has one kind: if one claim says that it is the maker's or that it is paid, no other claim makes it independent.
 */
function readClaims(product, { pageState, paidPages, makersPages, old }) {
  const isOwnClaim = makersClaimTest(product.makers);
  return product.copies.flatMap(({ entry, index }) => listOf(entry.evidence).flatMap((claim, i) => {
    if (!isRecord(claim)) return [];
    const source = sourceOf(claim);
    const [url, owner] = [textOrNull(source.url), typedText(source.owner)];
    const [page, key] = [pageState(url, source.access_tier), pageKey(url)];
    const isPaid = claim.affiliate_or_sponsored_flag === true || paidPages.has(key);
    const ofPage = makersPages.pages.get(key);
    const makers = [...(ofPage ?? []), ...makersPages.named(claim)];
    // "Alder, Inc." of another product is the maker "Alder" of this one.
    const isOwn = isOwnClaim(claim) || makers.some((one) => product.makers.some((mine) => makersFit(one, mine)));
    const isMakers = isOwn || !!ofPage || makers.length > 0;
    return [{
      kind: isMakers ? "maker" : isPaid ? "paid" : "independent", isOwn,
      pageKey: key, owner: hostKeys(owner).length ? nameKey(owner) : "", cluster: typedText(claim.source_cluster_id).trim(),
      isPlatform: PLATFORM_CLASSES.has(source.source_class),
      view: {
        candidate: index, n: i + 1, claim: textOrNull(claim.claim),
        page, counts: page === "opened" || page === "search" || (old && page === "unlisted"), kind: null, group: null,
        url, site: siteOfPage(url), date: dateOf(source.date),
        source_class: wordOf(source.source_class, WORDS.source_class), access_tier: wordOf(source.access_tier, WORDS.access_tier),
        independence_flag: boolOrNull(claim.independence_flag),
        affiliate_or_sponsored_flag: isPaid || boolOrNull(claim.affiliate_or_sponsored_flag),
        features: listOf(claim.features).filter((name) => typeof name === "string"),
      },
    }];
  }));
}

/** The sites that the text about sources names: groups with an opened page first, each site one time. */
function sitesOf(groups, shown) {
  const named = groups.map((group) => {
    const own = group.items.filter((item) => item.kind === group.kind && item.view.site !== null);
    const opened = own.find((item) => item.view.page === "opened");
    return { opened: !!opened, site: (opened ?? own[0])?.view.site };
  });
  const inOrder = [...named.filter((one) => one.opened), ...named.filter((one) => !one.opened)];
  return [...new Set(inOrder.map((one) => one.site).filter(Boolean))].slice(0, shown).map((site) => ({ site }));
}

/**
 * The claims about a product and the number of its sources. Only claims whose page counts take part: a failed page
 * gives no source and joins nothing. A page that is not listed counts only in an old run.
 *
 * Gives { evidence, sources, newest_page, notes } for the view. The notes are for the agent.
 */
export function sourcesOf(product, { pageState, paidPages, makersPages, old, paidPagesCount }) {
  const claims = readClaims(product, { pageState, paidPages, makersPages, old });
  const groups = joined(claims.filter((claim) => claim.view.counts), sameSource).map((items) => ({
    items, kind: ["independent", "paid", "maker"].find((kind) => items.some((item) => item.kind === kind)),
  }));
  groups.forEach((group, i) => {
    for (const item of group.items) Object.assign(item.view, { kind: item.kind, group: i + 1 });
  });

  const ofKind = (kind) => groups.filter((group) => group.kind === kind);
  const ofMakers = ofKind("maker");
  // Pages of the makers of other products only. No page, owner or class says that this product's own maker is in the group.
  const ofOthers = ofMakers.filter((group) => !group.items.some((item) => item.isOwn));
  const counted = paidPagesCount ? groups.filter((group) => group.kind !== "maker") : ofKind("independent");
  const typed = product.copies[0].entry.recurrence_over_clusters;
  const stated = Number.isInteger(typed) && typed >= 0 ? typed : 0;
  const shown = Math.min(counted.length, stated);
  const isOpened = (item) => item.kind === "independent" && item.view.page === "opened";
  const opened = Math.min(shown, groups.filter((group) => group.items.some(isOpened)).length);

  const name = quoted(product.shown);
  const notes = [];
  if (stated < counted.length)
    notes.push({
      id: "sources",
      text: name + ": You stated " + stated + " " + plural(stated, "source", "sources") + " and the record holds " + counted.length + ".",
      do: "Correct the number if you agree.",
    });
  const holdsMaker = holdsMakerTest(product.makers);
  for (const { kind, owner, view } of claims) {
    const label = view.site === null ? "" : view.site.split(".")[0];
    if (kind !== "maker" && (holdsMaker(owner) || holdsMaker(domainToUnicode(label) || label)))
      notes.push({
        id: "maker-name",
        text: name + ", claim " + view.n + ": The owner or the site has the maker's name in it.",
        do: "If the page belongs to the maker, correct its source class.",
      });
  }
  return {
    evidence: claims.map((claim) => claim.view),
    sources: {
      shown, opened, stated, paid: ofKind("paid").length, maker: ofMakers.length - ofOthers.length, other_maker: ofOthers.length,
      sites: sitesOf(counted, shown),
    },
    newest_page: latest(claims.filter((claim) => claim.view.counts).map((claim) => claim.view.date)),
    notes,
  };
}
