// Text that goes out.
//
// Every name, claim and address in a record can come from a web page. So nothing of it reaches a person, a
// terminal, a Markdown display or a browser before it went through one of these functions. There is one
// function for each place where a text can stand:
//
//   cleanText  every output: no control code, no direction override, one line, NFC
//   mdText     free text in the Markdown report
//   cellText   text inside the fenced chart of the report
//   fileText   text in the features file
//   quoted     a text of the record in quotation marks
//   htmlText   a text node of the visual page
//
// nameKey, hostKeys and holdsWords are for comparing only. A key is never shown.
import { domainToUnicode } from "node:url";

// A character above U+FFFF is two halves in a string of JavaScript, and a record can hold one half alone. Each such half
// becomes U+FFFD before any other step. Else two halves with a removed sign between them would join after that step, to a
// character that nobody removes any more. toWellFormed() does the same, but Node has it only from version 20 on.
const str = (value) => (value === null || value === undefined ? "" : String(value).replace(/\p{Surrogate}/gu, "\ufffd"));

// A line break of Windows is one break, so it gives one space.
const BREAKS = /\r\n|[\n\r\t\u2028\u2029]/g;
// Control codes, direction controls, three invisible characters that can hide inside an address (U+200B, U+2060,
// U+FEFF), the tag characters (U+E0000 to U+E007F) and the variation selectors U+FE00 to U+FE0D and U+E0100 to U+E01EF.
// Nobody sees a tag character or a selector, but a model can read a whole sentence in them. The cost: the flags of
// England, Scotland and Wales show as a plain flag, and a rare form of a Chinese letter as its usual form. U+FE0E and
// U+FE0F (text or emoji), U+200E, U+200F and the joiners are not here: normal text needs them.
const CONTROLS =
  /[\u0000-\u001f\u007f-\u009f\u061c\u200b\u202a-\u202e\u2060\u2066-\u2069\ufe00-\ufe0d\ufeff\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/gu;

/**
 * One clean line of text. NFC comes last, because a removed code can stand between a letter and its accent.
 * NFC also gives some look-alikes their plain sign (U+1FEF becomes a backtick, U+0387 a middle dot), so every
 * function below looks for signs only after this step.
 */
export function cleanText(text) {
  return str(text).replace(BREAKS, " ").replace(CONTROLS, "").normalize("NFC");
}

// The signs that draw a bar. A name that holds them could draw a false one. One middle dot is part of real
// names ("Cel·la Pro"); two in a row look like the bar of an answer that is not known.
const withoutBars = (text) => text.replace(/[█▒░│]/g, " ").replace(/·{2,}/g, " ");

/** Text for the features file. A backtick stays, because nothing reads that file as Markdown. */
export function fileText(text) {
  return withoutBars(cleanText(text));
}

const DEVICE = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$) *(?:[.:]|$)/i;

/**
 * Why a name cannot be a run id, or null. The rule is the same on every system, because a store can move to another one.
 * evals/id-cases.json holds the names that this program and the viewer test.
 */
export function idProblem(id) {
  const end = id.match(/\.(?:compare|features)$/i)?.[0].toLowerCase(); // Windows and macOS do not see capital letters
  if (end) return `it ends with ${end}`;
  if (DEVICE.test(id)) return "it is a device name of Windows";
  if (id.startsWith(".")) return "it begins with a point";
  if (!id || /[/\\]/.test(id)) return "it is not the name of one file";
  if (id.includes(":")) return "it holds a colon, and Windows reads that as a drive or a stream";
  return fileText(id) === id ? null : "it holds a character that Discern would change";
}

/** Text inside a fenced block, where a row of backticks would end the block. */
export function cellText(text) {
  return withoutBars(cleanText(text)).replace(/`/g, "'");
}

const HTML_ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Text for a text node of the visual page. It never goes into an attribute, a style or a comment. */
export function htmlText(text) {
  return cleanText(text).replace(/[&<>"']/g, (sign) => HTML_ENTITIES[sign]);
}

// An address in free text: with a scheme, with "www." in front, or a mail address, with letters of all alphabets.
// Markdown displays make a live link of each of them. The end is a list of signs and not \s: a Markdown program goes on
// over U+00A0 and other wide spaces. Of a mail address this finds the part from "@" on, and mailStart the name. So a
// very long word cannot make this slow.
const ADDRESS =
  /(?:[a-z][a-z0-9+.-]{0,20}:\/\/|www\.)[^ <>"]+|@[\p{L}\p{M}\p{N}_-]+(?:\.[\p{L}\p{M}\p{N}_-]+)+/giu;
// A Markdown program takes each of these signs as a part of the name of a mail address, also a backtick. So the code span
// must begin before them: "a/`b@shop.example`" would still become a link.
const NAME_OF_MAIL = /[\p{L}\p{M}\p{N}.!#$%&'*+/=?^_`{|}~:-]/u;

/** The place where the name of a mail address begins that goes on at "end". It is not before "first". */
function mailStart(text, end, first) {
  let start = end;
  while (start > first) {
    const size = start - 2 >= first && /^[\u{10000}-\u{10ffff}]$/u.test(text.slice(start - 2, start)) ? 2 : 1;
    if (!NAME_OF_MAIL.test(text.slice(start - size, start))) break;
    start -= size;
  }
  return start;
}

// What closes a sentence and not an address: point, comma, colon and semicolon, with their Chinese, Japanese and Arabic
// forms, and a bracket that opened before the address. Every other sign at the end ("_", "~", "?", "=", "/") can be a
// part of the address, so it stays in the code span.
const SENTENCE_END = ".,:;。、，．：；｡､،؛۔";
const OPENING = new Map(
  ["()", "[]", "{}", "（）", "［］", "｛｝", "「」", "『』", "【】", "〈〉", "《》", "〔〕", "｢｣"].map(([open, close]) => [close, open]),
);

/** Splits "https://a.example/x)." into the address and the signs of the sentence around it. */
function splitAddress(found) {
  const count = (sign) => found.split(sign).length - 1;
  // For each kind of bracket: how many close and were not opened in the address.
  const alone = new Map();
  let end = found.length;
  for (; end > 0; end--) {
    const sign = found[end - 1];
    if (OPENING.has(sign)) {
      if (!alone.has(sign)) alone.set(sign, count(sign) - count(OPENING.get(sign)));
      if (alone.get(sign) <= 0) break;
      alone.set(sign, alone.get(sign) - 1);
    } else if (!SENTENCE_END.includes(sign)) break;
  }
  return [found.slice(0, end), found.slice(end)];
}

/** Without the normal spaces at both ends. trim() would also take a no-break space, which is part of an address. */
function withoutEndSpaces(text) {
  let start = 0;
  let end = text.length;
  while (start < end && text[start] === " ") start++;
  while (end > start && text[end - 1] === " ") end--;
  return text.slice(start, end);
}

// "&" is escaped also where no entity follows: the caller can set a ";" behind the text.
const escapeSigns = (text) => text.replace(/[\\`*_[\]<>&|~#]/g, "\\$&");

/**
 * Free text for a Markdown report, on one line. A text with paragraphs is split by the caller, and each paragraph
 * goes through this function.
 *
 * An address becomes a code span, so that no display makes a link of it. A backslash does not escape inside a code
 * span. So a backtick is removed there, and a bar is written as %7C, because it would end a table cell.
 */
export function mdText(text) {
  const clean = withoutEndSpaces(cleanText(text));
  let out = "";
  let last = 0;
  const search = new RegExp(ADDRESS);
  for (let match; (match = search.exec(clean)); ) {
    // "www.b@shop.example" is a mail address too.
    const isMail = match[0].includes("@") && !match[0].includes("://");
    const start = isMail ? mailStart(clean, match.index, last) : match.index;
    if (match[0].startsWith("@") && start === match.index) {
      // No name, so it is no mail address. But an address can stand behind the sign.
      search.lastIndex = match.index + 1;
      continue;
    }
    const end = match.index + match[0].length;
    const [address, rest] = splitAddress(clean.slice(start, end).replace(/`/g, ""));
    out += escapeSigns(clean.slice(last, start));
    if (address) out += "`" + address.replace(/\|/g, "%7C") + "`";
    out += escapeSigns(rest);
    last = end;
  }
  out += escapeSigns(clean.slice(last));
  // These signs make a list or a heading only at the start of a line.
  return out.replace(/^[-+=]/, "\\$&").replace(/^(\d{1,9})([.)])(?=\s|$)/, "$1\\$2");
}

// Characters that do not show: control codes, joiners, soft hyphens, variation signs and so on.
const HIDDEN = /[™®©\u0000-\u001f\u007f-\u009f\p{Default_Ignorable_Code_Point}]/gu;
// The minus sign is not in the group of dashes, but people and pages type it as one.
const DASHES = /[\p{Dash_Punctuation}\u2212]/gu;

/** Key to compare two names. Accents stay: "Café 2" and "Cafe 2" are different names. */
export function nameKey(text) {
  return str(text)
    .replace(BREAKS, " ")
    .replace(HIDDEN, "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(DASHES, "-")
    .replace(/\s+/g, " ")
    .trim();
}

const ONE_WEB_SPELLING = { "ø": "o", "ł": "l", "æ": "ae", "ß": "ss" };
const UMLAUTS = { "ä": "ae", "ö": "oe", "ü": "ue" };

/**
 * Letters and digits only, without accents. The four letters with one usual web spelling get it here. A mark is an
 * accent only on a Latin, Greek or Cyrillic letter. In Japanese and in the scripts of India it makes another letter,
 * so it stays there: without it two different names would be one.
 */
const plainLetters = (text) =>
  text
    .normalize("NFD")
    .replace(/([\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])\p{M}+/gu, "$1")
    .replace(/[øłæß]/g, (letter) => ONE_WEB_SPELLING[letter])
    // A mark that stands on no letter goes with its sign.
    .replace(/[^\p{L}\p{M}\p{N}]\p{M}*|^\p{M}+/gu, "")
    .normalize("NFC");

/**
 * Keys to compare a maker or an owner with the name of a site: one or two forms ("muller", "mueller"). Two names
 * match if one form is equal. The list is empty for a name with no letter and no digit: that name is missing.
 */
export function hostKeys(text) {
  const typed = str(text).trim();
  const host = /(?:^|\.)xn--/i.test(typed) ? domainToUnicode(typed) || typed : typed;
  const key = nameKey(host);
  const forms = [plainLetters(key), plainLetters(key.replace(/[äöü]/g, (letter) => UMLAUTS[letter]))];
  return [...new Set(forms)].filter(Boolean);
}

// These scripts write words without spaces or join endings to a word, so a letter beside a term says nothing.
export const JOINED = ["Han", "Hiragana", "Katakana", "Hangul", "Thai", "Lao", "Khmer", "Myanmar"].map((s) => `\\p{Script_Extensions=${s}}`).join("");
const STARTS_JOINED = new RegExp(`^[${JOINED}]`, "u");
const ENDS_JOINED = new RegExp(`[${JOINED}]$`, "u");
// Each other letter with its marks, and each digit. A variation selector is a mark too, but it belongs to an emoji.
export const OTHER = `(?![${JOINED}\\p{Variation_Selector}])[\\p{L}\\p{Mn}\\p{Mc}\\p{N}]`;
const STARTS_OTHER = new RegExp(`^${OTHER}`, "u");
const ENDS_OTHER = new RegExp(`${OTHER}$`, "u");

const ifOneLetter = (form, letter) => ([...form].length === 1 ? form : letter);
// Over the large form, because "ς" and "σ" have one. "ı" has the large form of "i", but it is another letter.
const foldLetter = (letter) =>
  letter === "ı" ? letter : ifOneLetter(ifOneLetter(letter.toUpperCase(), letter).toLowerCase(), letter);
/** One form for large and small letters, letter by letter, so no letter moves to another place. */
export const foldCase = (text) => text.replace(/[A-Z\u0080-\u{10ffff}]/gu, foldLetter);

/**
 * True if "words" stands in the text as whole words, in every alphabet: no letter and no digit directly beside it. The
 * regular expression sign for the edge of a word knows only a to z, so with it "übergröße" would never match. To compare
 * two names, give it the nameKey of each. No regular expression is made from "words": a very long name would break it.
 */
export function holdsWords(text, words) {
  const term = foldCase(str(words).normalize("NFC").trim());
  if (!term) return false;
  const whole = foldCase(str(text).normalize("NFC"));
  const [startsFree, endsFree] = [STARTS_JOINED.test(term), ENDS_JOINED.test(term)];
  for (let start = whole.indexOf(term); start !== -1; start = whole.indexOf(term, start + 1)) {
    const end = start + term.length;
    // Two places hold one letter of every alphabet.
    const alone = (startsFree || !ENDS_OTHER.test(whole.slice(Math.max(0, start - 2), start))) &&
      (endsFree || !STARTS_OTHER.test(whole.slice(end, end + 2)));
    if (alone) return true;
  }
  return false;
}

// First and last code point of each run of letters that take two columns (East Asian Width W and F). Emoji are not
// in this list: the property Emoji_Presentation covers them.
const WIDE = [
  0x1100, 0x115f, 0x2329, 0x232a, 0x2630, 0x2637, 0x268a, 0x268f, 0x2e80, 0x2e99, 0x2e9b, 0x2ef3, 0x2f00, 0x2fd5,
  0x2ff0, 0x303e, 0x3041, 0x3096, 0x3099, 0x30ff, 0x3105, 0x312f, 0x3131, 0x318e, 0x3190, 0x31e5, 0x31ef, 0x321e,
  0x3220, 0x3247, 0x3250, 0xa48c, 0xa490, 0xa4c6, 0xa960, 0xa97c, 0xac00, 0xd7a3, 0xf900, 0xfaff, 0xfe10, 0xfe19,
  0xfe30, 0xfe52, 0xfe54, 0xfe66, 0xfe68, 0xfe6b, 0xff01, 0xff60, 0xffe0, 0xffe6, 0x16fe0, 0x16fe4, 0x16ff0, 0x16ff6,
  0x17000, 0x18cd5, 0x18cff, 0x18d1e, 0x18d80, 0x18df2, 0x1aff0, 0x1b2fb, 0x1d300, 0x1d356, 0x1d360, 0x1d376,
  0x1f200, 0x1f202, 0x1f210, 0x1f23b, 0x1f240, 0x1f248, 0x1f250, 0x1f251, 0x1f260, 0x1f265, 0x20000, 0x2fffd,
  0x30000, 0x3fffd,
];
const isWide = (code) => {
  for (let i = 0; i < WIDE.length; i += 2) if (code >= WIDE[i] && code <= WIDE[i + 1]) return true;
  return false;
};

const CHARACTERS = new Intl.Segmenter("en", { granularity: "grapheme" });
const QUOTES = /["“”„‟«»＂]/g;

/**
 * A text of the record between quotation marks, for a rule, a note, a fact or a command. No sign of the text can end the
 * quotation. A longer text is cut to "limit" characters as a person sees them; with Infinity it is never cut.
 */
export function quoted(text, limit = 120) {
  let inner = fileText(text).trim().replace(QUOTES, "'");
  if (inner.length > limit) {
    const characters = Array.from(CHARACTERS.segment(inner), ({ segment }) => segment);
    if (characters.length > limit) inner = characters.slice(0, limit - 1).join("") + "…";
  }
  return '"' + inner + '"';
}

/**
 * The name of a feature where it stands by itself: "noise cancelling" becomes "Noise cancelling". If the first word has
 * a large letter already, the name stays as it is ("iPhone controls", "pH value"). Every output uses this function,
 * and nobody goes the other way: the small form of "Islak" is "islak" or, in Turkish, "ıslak".
 */
export function featureTitle(name) {
  const word = name.split(/\s/, 1)[0];
  if (word !== word.toLowerCase()) return name;
  const title = name.replace(/^\p{L}/u, (letter) => {
    const large = letter.toUpperCase();
    // A few letters have a large form of two letters ("ß"). They stay small.
    return large.length === letter.length ? large : letter;
  });
  // The large letter can join with a mark behind it: the "i" of "i\u0307nce" becomes "\u0130".
  return title.normalize("NFC");
}

const NO_COLUMN = /^[\p{Cc}\p{Cf}\p{Mn}\p{Me}]$/u;

/** Columns of one character as a person sees it. Its first visible part decides; marks and joiners take none. */
function characterWidth(character) {
  for (const part of character) {
    if (NO_COLUMN.test(part)) continue;
    if (/\p{Emoji_Presentation}/u.test(part) || isWide(part.codePointAt(0))) return 2;
    return character.includes("\ufe0f") && /\p{Emoji}/u.test(part) ? 2 : 1;
  }
  return 0;
}

/** Columns that a text takes in a terminal and in a fixed-width font. */
export function displayWidth(text) {
  const value = str(text);
  if (/^[\x20-\x7e]*$/.test(value)) return value.length;
  let width = 0;
  for (const { segment } of CHARACTERS.segment(value)) width += characterWidth(segment);
  return width;
}

const PLURAL = new Intl.PluralRules("en");

/** The form for one or the form for more: plural(2, "rule is", "rules are"). It gives the words, not the number. */
export function plural(count, one, more) {
  return PLURAL.select(count) === "one" ? one : more;
}

// Letters with their accents (also as a second character), the digits 0 to 9, spaces, and / \ : . _ - ( ) ~
const HARMLESS_PATH = /^(?:\p{L}\p{M}*|[0-9 /\\:._()~-])+$/u;

/**
 * The lines for a command that a person copies. Some signs, for example "$(", run something in a shell also between
 * quotation marks. So the folder stands in the command only if every shell reads each sign of it as plain text. Else it
 * stands in a second line, and no copied command holds it. Without a folder the command is for the default store.
 */
export function commandLines(command, folder) {
  if (folder === undefined) return [`Run: ${command}`];
  // Not cleaned: the form of an accent is part of the name of the folder. But a sign that cleanText removes is not
  // harmless, and a variation selector is a mark like an accent.
  const isClean = cleanText(folder) === folder.normalize("NFC");
  if (isClean && HARMLESS_PATH.test(folder) && !folder.endsWith("\\")) return [`Run: ${command} --store "${folder}"`];
  return [`Run: ${command} --store <folder>`, `The folder is: ${cleanText(folder)}`];
}
