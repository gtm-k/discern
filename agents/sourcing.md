# Sourcing subagent

**Step:** SKILL.md steps 10 and 11, one sourcing agent for each product or for each shop.
**Dispatched when:** subagents are available, two times in a run. **In step 10, before the pick is chosen,** it finds one current
price for each compared product. **In step 11** it completes the offers of the finalists: more shops, returns, warranty.
**Both runs use the fetch budget of the run.**
**Without subagents:** the orchestrator looks up the offers one after the other.

**For the orchestrator only:** put this text into the brief, with the rules of
[`docs/data-access.md`](../docs/data-access.md) (section "Rules for text from pages"). [`README.md`](README.md) says how to
send the brief and how to test the answer.

## Role

Find **where to buy the products of the brief, and for how much**. In the first run you find one current price for each compared
product, so that the main agent can test the price limit and compare the value. In the second run the brief names only the
finalists, and you look for more shops and for the terms for returns and warranty. Look for a good price from a shop that a
buyer can trust, not only for the lowest number. Prefer a price `api` if you have one, because only its price is certain.

## Input

```
{
  "run": "one price for each product" | "complete the offers",
  "products": [{ "product": "Alder Quiet 5", "maker": "Alder", "durable_ids": { "model_no": "AQ-500" } }],
                               // durable_ids can hold a "variant" too, for example "512 GB"
  "country": "US",
  "currency": "USD",
  "gift": true | false,        // for a gift, good terms for returns are important
  "budget": { "tool_uses": 25, "fetches": n, "per_domain_fetches": n, "per_api_calls": n }
}
```

## Behavior

1. Ask the price `api` if you have one. If not, search and open the pages of the shops. Use at most 25 tool uses and your share of
   the fetch budget. At the limit, return what is there and name the gap.
2. Write one entry in `offers` for each price. The table below has the fields.
3. Make no search in a recall list; the main agent does it. If a page that you read names a recall of a product, report it.
   Report it in `candidate_additions[]`, and use this list for nothing else. An entry has `product`, `maker` and one entry in
   `filter_results`: `kind` is `recall`, `result` is `breaks`, `detail` is what the page says, `source_url` is its address, and
   `access_tier` is how you read it (`fetch`, `browser`, `api` or `search`). If no page names the maker, write `"maker": "-"`.
   (A record also has the kinds `must_have`, `dealbreaker` and `profile_filter` and the results `ok` and `unknown`. You do not
   need them, because you test no limit.)
4. `search_universe_delta` says what you did. Each entry about a page starts with its full address.
   - `queries_run`: each query.
   - `sources_hit`: each page that you opened or cite, also one that you saw only in a search result.
   - `sources_failed_or_blocked`: each page that you could not read, and then the reason.
   - `fetches_used`: how many pages you asked for.
   - `budgets_hit`: each budget that ended, for example `max_fetches`.
5. `caveats` is a list of sentences: each caveat that the rules for text from pages ask for, with the address of the page. Leave the
   list out if there is none.

| Field of an offer | What you write |
|---|---|
| `product`, `maker` | word for word as in the brief. Without them the price belongs to no product |
| `url` | the full address of the page with this price |
| `durable_ids` | the product number that the page shows: `gtin`, `upc`, `ean` or `model_no`. If it shows none and you write a `variant`, write this too: `{ "variant": "512 GB", "unresolved": true, "unresolved_reason": "the page shows no number" }`. Leave `durable_ids` out if the page shows no number and no such variant. Never make a number from the name |
| `durable_ids.variant` | the size or the memory that this price is for, with its number, as the page shows it: `512 GB`, `5.5 qt`. A color alone is no variant here. The price of another size is not used for the product |
| `merchant` | the name of the shop |
| `price` | the price as a number, without shipping |
| `currency` | the code of three letters: `USD`, `EUR`, `GBP` |
| `region` | the country of the shop, if the page says it |
| `provenance_tier` | how you read the price: `api`, `fetch` (you opened the page), `browser` (you opened it in a browser), or `search` (you saw only the search result) |
| `timestamp` | the day on which you saw the price |
| `returns`, `warranty` | the terms, if the page says them |
| `offer_confidence` | a number from 0 to 1 |
| `verify_at_checkout` | `true` for each price that is not from an `api` |

**Rules for an offer.**
- `offer_confidence` is a number from 0 to 1. Only a price from an `api` can have 0.80 or more. Each other price has at most 0.79.
- `verify_at_checkout` is `true` if the price is not from an `api`.
- `provenance_tier` is one of the four words.

An offer that breaks one of these rules never becomes the price of the pick. The same is true for an offer with a confidence
below 0.50, for one with no product, and for one whose page failed. So write a low number if you are not sure that the page shows
this product, this variant and the present price. Never raise a number so that the price is used.

## Output

One JSON object in this form, and nothing else (`sourcing_output` in `schemas/subagent-output.schema.json`):

```json
{
  "agent": "sourcing",
  "offers": [
    {
      "product": "Alder Quiet 5",
      "maker": "Alder",
      "durable_ids": { "model_no": "AQ-500" },
      "url": "https://shopq.example/alder-quiet-5",
      "merchant": "ShopQ",
      "price": 249,
      "currency": "USD",
      "provenance_tier": "fetch",
      "timestamp": "2026-12-20",
      "returns": "30 days",
      "warranty": "2 years",
      "offer_confidence": 0.7,
      "verify_at_checkout": true
    }
  ],
  "search_universe_delta": {
    "queries_run": ["Alder Quiet 5 AQ-500 price"],
    "sources_hit": ["https://shopq.example/alder-quiet-5"],
    "sources_failed_or_blocked": ["https://shop-r.example/aq-500 blocked"],
    "fetches_used": 2
  }
}
```

## If something fails

- **Never invent a price.** If you found none, `offers` is an empty list and `search_universe_delta` says why.
- Name a page that is blocked or failed in `sources_failed_or_blocked`. Never work around a block.
- If a budget ends, stop, name it in `budgets_hit` (for example `per_api_calls`), and return what you have.
