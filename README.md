<div align="center">

# 🛒 Discern

### Find the *genuinely best* product for a specific person — not whatever ranks highest or pays the most commission.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node: ESM](https://img.shields.io/badge/node-ESM-339933.svg?logo=node.js&logoColor=white)](package.json)
[![Go: 1.26](https://img.shields.io/badge/go-1.26-00ADD8.svg?logo=go&logoColor=white)](viewer/go.mod)
[![CI](https://github.com/gtm-k/discern/actions/workflows/ci.yml/badge.svg)](https://github.com/gtm-k/discern/actions/workflows/ci.yml)
[![Release: v0.2.0](https://img.shields.io/badge/release-v0.3.0-blue.svg)](#status--roadmap)
[![Status: v2 · store + viewer](https://img.shields.io/badge/status-v2%20store%20%2B%20viewer-success.svg)](#status--roadmap)

**🌐 [Live site — gtm-k.github.io/discern](https://gtm-k.github.io/discern/)**

</div>

---

Discern is a cross-platform **agentic-commerce skill** that runs a disciplined human buying method. It harvests
many sources, collapses affiliate/SEO echo into a **single** signal, tears down the fundamentals, applies *your*
preferences and a value-over-price gate, and emits a structured **Recommendation Object** carrying provenance,
per-claim confidence, counterevidence, and an explicit outcome:

> `RECOMMEND` · `RECOMMEND_WITH_CAVEATS` · `INSUFFICIENT_EVIDENCE`

It would rather say *"not enough evidence"* than launder a guess. The method, schemas, and a sequential
web-search/fetch path are a **portable core** that runs in any AI runtime; parallel subagents, browser
automation, and retailer APIs are optional boosters that widen breadth and speed where available — never hard
dependencies.

## The method

```mermaid
flowchart LR
  A["1 · Frame<br/>need + beneficiary"] --> B["2 · Triage<br/>research depth"]
  B --> C["3 · Harvest<br/>many sources"]
  C --> D["4 · Cluster<br/>echo = one signal"]
  D --> E["5 · Teardown<br/>fundamentals"]
  E --> F["6 · Value &<br/>preference filter"]
  F --> G["7 · Price/value<br/>gate (last)"]
  G --> H["8 · Source<br/>best offer"]
  H --> R{{"Recommendation<br/>Object"}}
  R --> S[("Durable store")]
  S --> V["Go TUI viewer"]
```

## Architecture

One **portable Node core** runs the whole method and emits the schema-validated **Recommendation Object** — the
stable contract every later stage consumes. Optional **capability tiers** only *widen* breadth: the run completes on
the baseline tier alone (the *portable-core guarantee*), and any tier it can't positively confirm is treated as absent
(fail-closed). A separate **Go TUI viewer** only *displays* what the core already rendered — no decision logic is
duplicated across the two-toolchain seam.

```mermaid
flowchart TB
  subgraph tiers["Capability tiers · gated boosters, fail-closed"]
    direction LR
    T0["baseline<br/>web search + fetch"]
    T1["subagents"]:::opt
    T2["browser"]:::opt
    T3["retailer API"]:::opt
  end

  subgraph core["Portable Node core · completes on baseline alone"]
    direction LR
    H["harvest"] --> CL["cluster<br/>independence"] --> GR["grid<br/>fundamentals"] --> DC["decide<br/>value → price gate"] --> CP["compare<br/>4 axes"]
  end

  tiers -. "widen breadth, never a crutch" .-> H
  core ==> RO{{"Recommendation Object<br/>schema-validated contract"}}
  RO ==> ST[("Durable store<br/>json · md · compare · index")]
  ST ==> V["Go TUI viewer<br/>lists · reads md · plots sidecar"]
  RO -. "next phases" .-> P2["checkout-prep · agentic purchase"]

  classDef opt stroke-dasharray:4 3;
  class T1,T2,T3 opt;
  classDef future stroke-dasharray:2 2,color:#868e96;
  class P2 future;
```

## Why it's different

Most shopping tools rank by price or star rating and have no taste. Discern encodes a real method:

- **Independence over volume.** Syndicated/affiliate listicles that copy each other count as **one** signal, not
  many — visibility can't masquerade as quality (union-find independence clustering). A paid page does not count as an
  independent source. It shows beside the number.
- **Substance over marketing.** A teardown step weighs chips, materials, and genuine value propositions, not spin.
- **Value ≠ price ≠ markup.** Handmade or local work counts as value if your profile says so; "good enough" can beat "best." The price gate is applied
  **last**, on value-per-dollar.
- **Hard filters bite, structurally.** A dealbreaker (e.g. *"natural materials only"*, *"must have LDAC"*) removes a product.
  A product that breaks a hard limit is removed. The report lists it under "Removed products" with the reason.
- **Explicit, calibrated outcomes.** Every recommendation states an outcome, per-claim/per-offer confidence on a
  0..1 scale, counterevidence, and a failed-source log. Scraped prices are flagged *verify-at-checkout*.
- **You + a gift switch.** A persistent preference profile, with a beneficiary switch (self vs. recipient) that
  swaps the active filters and value framework.

### How that compares

|  | Affiliate listicles | Marketplace star-sort | Generic LLM answer | **Discern** |
|---|---|---|---|---|
| **Ranks by** | commission / SEO | count of ratings | plausible recall | fundamentals, then independent recurrence |
| **Duplicate sources** | counted many times | — | blended silently | collapsed to **one** signal |
| **Dealbreakers** | ignored | filtered, then forgotten | soft-honored | removed, with the reason shown |
| **Price** | often the whole point | a sort knob | ad hoc | value-per-dollar gate, applied **last** |
| **"Not enough evidence"** | never | never | rarely | a first-class outcome |
| **Shows its work** | no | partial | no | provenance · confidence · counterevidence · failed-source log |

## Quickstart

```bash
# 1) Get it, open the folder in your AI agent (Claude Code, Cursor, Codex, Gemini CLI, ...), and ask in plain language:
#    "Find me the best noise-cancelling headphones under $300."
git clone https://github.com/gtm-k/discern.git && cd discern

# 2) To save runs and check the data format
npm install

# 3) Optional: the viewer for the terminal (needs Go)
cd viewer && go build -o discern-view . && cd ..
#    (Windows PowerShell/cmd: use `-o discern-view.exe`)
viewer/discern-view --store store/example
```

Your first run starts without questions and uses neutral settings. For a gift your agent asks one question, about things that the person cannot use. After the result it can ask you a few questions and keep the answers in profiles/self.md on your computer.

Many agents read AGENTS.md, or a file of their own (for example GEMINI.md) that points to it. If yours answers a buying question without the method, tell it: Read AGENTS.md and follow it.

The files of a run are saved on your computer. Your request goes to the AI service that runs your agent, and search words go
to the sites that it searches.

## Example output

Sample data, rendered. The products, sources and prices are invented.

```text
We know 8 of 9 answers.

Alder Quiet 5 (pick) against Birch Hush
  Better:      noise cancelling, battery life
  Worse:       comfort

Noise cancelling (must). Enough: blocks steady engine noise
  Alder Quiet 5 (pick)        ████████████│████████  5 great [1]
  Birch Hush (runner-up)      ████████████│████░░░░  4 good [1]
  Elm Drift (runner-up)       ████████░░░░│░░░░░░░░  2 weak [1]
Battery life. Enough: 20 hours or more between charges
  Alder Quiet 5 (pick)        ████████████│████░░░░  4 good [1]
  Birch Hush (runner-up)      ████████████│░░░░░░░░  3 meets [1]
  Elm Drift (runner-up)       ████████████│████████  5 great [1]
Comfort. Enough: no pressure after two hours
  Alder Quiet 5 (pick)        ████████████│░░░░░░░░  3 meets [1]
  Birch Hush (runner-up)      ████████████│████░░░░  4 good [1]
  Elm Drift (runner-up)       ············│········  ? not looked up

Hard limits and price seen
  Alder Quiet 5 (pick)        1 of 1 met  298 USD
  Birch Hush (runner-up)      1 of 1 met  199 USD
  Elm Drift (runner-up)       1 of 1 met  149 USD

█ rests on independent pages that were opened  · Discern does not know
│ from here on it is enough
[1] one independent source, page opened. ? Discern does not know.
```

The same run as a visual page: [`store/example/runs/20261230T100000Z-sample-data-quiet-headphones-for-the-tra.html`](store/example/runs/20261230T100000Z-sample-data-quiet-headphones-for-the-tra.html).
The page is one file. It needs no network and holds no script. Open it in a browser.

### How to read the first line of a report

- Line 1 of each report is the Check line.
- "Check:" means that no rule was broken.
- "WARNING" means that a rule was broken, and the line names the most important one. "WARNING (record only)" means that no rule about the pick was broken.
- "NOT CHECKED" means that the present rules did not test this result. The line says why.
- A report whose first line starts with none of these words was not checked.
- If the line names an id that has no file runs/<id>.json in your store, it proves nothing. A line with "Not saved" names no run, so you cannot look it up.
- In the list of runs, "!" means that a rule about the pick is broken or could not be tested, "*" means that only rules about the record are broken, and "?" means not checked. No sign is no proof of a pass.
- The check compares what the agent wrote with other things that the agent wrote. It does not prove that a claim is true, and it does not check for recalls.
- Reports are in English.

## The Recommendation Object

The stable contract across every phase (`schemas/recommendation-object.schema.json`). One run object carries:
framed requirements + beneficiary, candidates with per-evidence **provenance** and source-independence clusters,
a fundamentals shortlist, per-claim/per-offer **confidence**, **counterevidence** (incl. typed `recall` /
`dealbreaker`), durable product IDs, a failed-source log, the chosen **pick** + outcome + `reason_code`, and a
`search_universe` (queries, tiers, budgets, **angles swept**). Later phases consume the *same* object to prep
checkout and, eventually, to buy via agentic-commerce rails.

## Durable run store + TUI viewer

Discern saves each finished run in `store/`:

| File | What it is |
|---|---|
| `runs/<id>.json` | the run itself, the only source |
| `runs/<id>.md` | the report |
| `runs/<id>.html` | the visual page |
| `runs/<id>.compare.json` and `runs/<id>.features.compare.json` | the data of the comparisons |
| `runs/checks/<id>.json` | what you got at the save, and what changed before it |

A run has only the files that its version of Discern made. To delete a run: delete its files (up to five in runs/, one in runs/checks/), then run reindex.

The **viewer** (`viewer/`, Go + [Bubble Tea](https://github.com/charmbracelet/bubbletea)) lists, filters and reads runs in the
terminal, with the same bars as the report. It treats a shared store as untrusted. [`docs/viewer.md`](docs/viewer.md) has its keys.

```bash
node tools/store.mjs record evals/sample-run.json   # save a record   ·   node tools/store.mjs reindex makes all outputs again
viewer/discern-view --store store                   # look at your runs
```

See [`docs/store.md`](docs/store.md) for the layout, id scheme, and index contract.

## Repository layout

| Path | What |
|------|------|
| `AGENTS.md` (+ `CLAUDE.md`·`CODEX.md`·`GEMINI.md`·`OPENCODE.md`·`QWEN.md`·`GROK.md`) | Entry point for agents; the other files point to `AGENTS.md` |
| `skills/discern/SKILL.md` | The buying method — the portable skill (mirrored to `.claude/`·`.agents/`·`.qwen/`·`.grok/` `skills/` for native discovery) |
| `schemas/` | Recommendation Object · Preference Profile · subagent-output · store-index JSON Schemas (the contracts) |
| `docs/` | `checks`, `triage`, `definitions`, `data-access`, `render`, `category-widening`, `live-smoke`, `store`, `viewer` — the normative specs |
| `tools/` | Node ESM: `discern` (check, save and print a result), `rules`, `chart`, `page`, `render`, `store` and their parts |
| `agents/` | Capability-gated research subagents (harvester / teardown / sourcing) + their contract |
| `profiles/` | `*.example.md` reference profiles (real profiles git-ignored) + `MIGRATIONS.md` (profile schema-version log) |
| `evals/` | Offline golden fixtures + deliberately-invalid cases that the gate must reject |
| `store/example/` | A tracked seed run so the viewer works out of the box |
| `viewer/` | The Go TUI viewer (own module; single-binary build) |
| `site/` | The static landing page (self-contained; deployed to the `gh-pages` branch) |

## Develop

Two toolchains, two gates — both must be green:

```bash
npm test                                    # Node: schemas + fixtures + decision/render logic
cd viewer && go vet ./... && go test ./... && go build ./...   # Go: store parse, filter, model transitions
```

## Status & roadmap

> **Versioning:** semver stays pre-1.0 (`0.x`) until purchasing ships. The `v1` / `v2` milestones below are
> *feature* milestones, not release tags — `v0.3.0` is the current release.

- ✅ **v1 — research & recommend.** The full 8-step method, the Recommendation Object contract, independence
  clustering, the teardown decision engine, value/preference + gift switch, sourcing & rendering, and
  capability-gated orchestration. *No purchasing.*
- ✅ **v2 — durable store + Go TUI viewer + multi-angle harvest coverage.**
- ✅ **0.3 — a comparison for each feature you care about, as bars in the report, on a page and in the viewer; and a check
  that tests each result before you see it.**
- 🔜 **Phase 2 — checkout-prep** and **Phase 3 — agentic purchase**, both consuming the same Recommendation Object.

## Contributing

Issues and PRs welcome. Two rules keep the two-toolchain seam honest:

1. **Both gates green before a PR** — `npm test` and `cd viewer && go vet ./... && go test ./... && go build ./...`.
2. **Branch as `feat/<desc>` or `fix/<desc>`**, and keep decision logic single-sourced in the Node core — the Go
   viewer only *displays*, it never works out a score or a removal again.

Found a security issue? Please don't open a public issue — see [`SECURITY.md`](SECURITY.md).

## License

[MIT](LICENSE).
