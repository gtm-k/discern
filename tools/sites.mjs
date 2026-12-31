// Lists and switches that more than one tool reads, and the site of a host. This file imports nothing.

/** Does a page that was paid for count as an independent source? */
export const PAID_PAGES_COUNT = false;

/** Are price and shops withheld if the pick is removed, or if a safety product is not proven? */
export const WITHHOLD_WHEN_UNSAFE = true;

/** Steps of the feature levels: 6 (0 to 5), or 3 (below, meets, above). */
export const LEVEL_STEPS = 6;

// Second level names that belong to the public ending, as in "co.uk". Only below a country code of two letters.
const SECOND_LEVEL = new Set(["com", "co", "net", "org", "gov", "edu", "ac", "or", "ne", "go", "gob", "nom"]);

/**
 * The site of a host: its last two labels, or the last three below an ending such as "co.uk". Its first label is the
 * name of the site. An ending outside this pattern joins sites that are different, and that only makes a count lower.
 */
export function siteOf(host) {
  const labels = host.split(".");
  const [second, last] = labels.slice(-2);
  const long = labels.length > 2 && last.length === 2 && SECOND_LEVEL.has(second);
  return labels.slice(long ? -3 : -2).join(".");
}

/**
 * Where a buyer can look for a recall, by the country code, or EU for its members: the end of the line that each report
 * has. Any other country gets a general text (tools/limits.mjs).
 */
export const RECALL_SITES = {
  US: {
    text: "www.cpsc.gov/Recalls (consumer products), www.fda.gov (food, medicine, medical devices), www.nhtsa.gov/recalls (cars, tires, child seats).",
  },
  CA: { text: "recalls-rappels.canada.ca." },
  GB: { text: "www.gov.uk/product-safety-alerts-reports-recalls." },
  EU: { text: "ec.europa.eu/safety-gate-alerts." },
  AU: { text: "www.productsafety.gov.au." },
};

/** Hosts of safety agencies, each with every name before it. A recall with another page gives only a note for the agent. */
export const AGENCY_HOSTS = [
  "cpsc.gov", "saferproducts.gov", "fda.gov", "nhtsa.gov", "recalls-rappels.canada.ca", "gov.uk", "ec.europa.eu", "productsafety.gov.au",
];
