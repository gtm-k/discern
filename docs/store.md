# Durable run store

Every completed Discern run can be persisted to `store/` — a flat JSON store plus pre-rendered Markdown
reports. `tools/store.mjs` holds the only code that writes a run, and `finish` of `tools/discern.mjs` saves one with it.
The Go viewer (`viewer/`) reads and displays runs interactively.

## Store layout

```
store/
  runs/
    <id>.json           ← Recommendation Object (full structured data): the only source
    <id>.md             ← pre-rendered Markdown report (produced by tools/render.mjs)
    <id>.compare.json   ← comparison sidecar (produced by tools/compare.mjs), if one can be made
    <id>.features.compare.json ← features file (produced by tools/features.mjs): state of the check, facts, chart, hashes
    <id>.html           ← visual page (produced by tools/page.mjs): one file, no script, no network
    checks/<id>.json    ← what the buyer got at the save, and what changed before it
    drafts/<name>/      ← an unfinished request: draft, first record, helper returns
  index.json    ← flat array of index entries; one per run (see contract below)
  example/      ← tracked seed run; safe to commit
    runs/...
    index.json
```

- `store/runs/` — private, gitignored. The `.json` file is the run. Discern makes the other files from it
  and can make them again at any time, but not the checks file: only the save writes that one.
- `store/index.json` — private, gitignored. Navigation index; rebuilt from runs on demand.
- `store/example/` — tracked. Ships with the repo as a seed so the viewer can be exercised without a
  live run.

## The `id` scheme

Run IDs have the form `<YYYYMMDDTHHMMSSZ>-<slug>`:

- **Timestamp** — the current UTC time at record time, with separators stripped:
  `20260623T143000Z`.
- **Slug** — derived from `framed_requirements.need`; falls back to `candidates[0].category_taxonomy`,
  then `"run"`. The slug is lowercased, accents are taken off ("Überzug für Sofa" gives
  `uberzug-fur-sofa`), non-alphanumeric runs are replaced by `-`, leading/trailing dashes stripped, and the
  result is truncated to 40 characters. A need with no Latin letter or digit gives `run`.
- **Collision suffix** — if a file of `<id>` already exists, or an open request has this id, the id becomes `<base>-2`, `<base>-3`, etc.

Example: `20260623T100000Z-over-ear-noise-cancelling-headphones-for`

IDs are deterministic given the same input and timestamp. A new id is also different from each row of the list, and small and
capital letters count as equal. A save puts its row at the end of the list. `reindex` sorts the list by the time of the run,
oldest first, and then by the suffix (`-2` before `-10`).

## The stamp `recorded`

The save writes `recorded` into the run: `at` is the time, `discern_version` is the text of the file
`VERSION`, and `rules` is the mark of the rules. The mark is the first 8 characters of a SHA-256 over `tools/rules.mjs` and
every file that it imports, so two builds with the same version text can be told apart. A value that somebody typed there is replaced. `reindex` keeps the stamp. A run without a stamp
was saved by version 0.2.0 or earlier.

## Index-entry contract

The index is a JSON array conforming to [`schemas/store-index.schema.json`](../schemas/store-index.schema.json).
Each entry has the following fields:

| Field | Required | Description |
|---|---|---|
| `id` | yes | Run ID (the `<ts>-<slug>` string) |
| `timestamp` | yes | ISO 8601 UTC timestamp of the run: `recorded.at`, else the time or date in the file name, else `unknown` |
| `need` | yes | The need, with the sign of the run before it (see "Signs") |
| `category_taxonomy` | no | Leaf category from the first candidate |
| `beneficiary_type` | yes | `"self"` or `"recipient"` |
| `outcome` | yes | `RECOMMEND`, `RECOMMEND_WITH_CAVEATS`, or `INSUFFICIENT_EVIDENCE` |
| `reason_code` | no | Populated when `outcome` is not `RECOMMEND` |
| `pick` | no | The name of the pick as the report shows it, or `null` if the run shows no pick, for example because it was removed |
| `confidence_overall` | no | The confidence that the report shows (0..1), or `null`. It is not the typed value |
| `json` | yes | Relative path to the run JSON (`runs/<id>.json`) |
| `md` | yes | Relative path to the pre-rendered report (`runs/<id>.md`) |
| `compare` | no | Relative path to the comparison sidecar (`runs/<id>.compare.json`); absent if the run has no comparison, or if the file on the disk is not the comparison of the run as it is now |

**Signs.** `need` starts with a sign in the list and in the comparison, so that every viewer shows it:

| Sign | The run |
|---|---|
| `! ` | A rule about the pick is broken, or Discern could not test the record |
| `* ` | Only a rule about the rest of the record is broken |
| `? ` | It was saved by 0.2.0 or earlier, and nobody checked it then |
| none | No rule is broken. A row of 0.2 has no sign either, so no sign is no proof |

A need that itself starts with one of these signs stands between two `"`.

The `.md` file is produced by `tools/render.mjs` at write time. The Go viewer reads and displays it as-is;
there is no rendering in Go. `tools/render.mjs` is the single renderer.

`json`, `md`, and `compare` are always `runs/<id>.{json,md,compare.json}` relative paths (enforced by the
schema's `pattern`). The viewer treats these as untrusted on a shared or hand-edited store: it rejects any
path that is absolute or escapes the store directory, so a tampered index cannot make the viewer read files
outside `store/`. `compare` is optional: an old store without it still validates. The viewer shows "no
comparison — run `reindex` to generate" for a run without it. If `reindex` then prints a reason, the run
cannot have a comparison (see below).

## Comparison sidecar — `runs/<id>.compare.json`

Alongside each run the writer persists a **comparison sidecar**, a derived view artifact governed by
[`schemas/store-compare.schema.json`](../schemas/store-compare.schema.json). It is computed by
`tools/compare.mjs` (`buildComparison(result)`, a pure function) and validated before it is written. `result` is what
`evaluate` in `tools/rules.mjs` gives for the run. The report and the features file take their values from the same result, so the
three files agree. The comparison has one row for each product: two candidates of the same model are one product.

**A run can have no comparison.** The viewer finds a row by the name of the product. If two products have the same name, a
product has no name, or the pick, a runner-up or a shortlist entry does not fit one product of the run, there is no safe way
to make the rows. The run is then saved without a comparison, and the command, the report and the features file give the reason.
Names are compared after cleaning: characters that nobody can see do not make two names different.

**A fault is something else.** If the comparison stops with an unexpected error, or if its result does not fit the
schema, the run is still saved, and the line names the class of the error or the place of the fault. `reindex` counts
this as a problem. The comparison of an earlier state of the run is removed, so an old pick never stands beside a new
report.

The sidecar drives the viewer's **comparison view** — a dense heatmap tableau (plus an optional radar) over
the full considered set. Its shape:

```json
{
  "id": "<run id>",
  "need": "…",
  "axes": ["fundamentals", "consensus", "evidence", "clean"],
  "dealbreaker_rules": ["… the run's hard-filter rules …"],
  "counts": { "considered": 4, "eligible": 3, "removed": 1 },
  "radar_default": { "series": ["<pick>", "<top rival>"] },
  "items": [ { "product": "…", "maker": "…", "status": "pick",
              "disqualified_reason": null, "dealbreaker_rule": null,
              "durable_unresolved": false,
              "scores": { "fundamentals": 0.82, "consensus_raw": 3,
                          "consensus_norm": 1.0, "evidence": 0.71, "clean": 0.9 } } ]
}
```

**The four axes** (all derived from today's data; no per-feature scores yet):

| Axis | Source | Honesty rule |
|---|---|---|
| **Fundamentals** | `shortlist[].fundamentals_card.fundamentals_score` | `null` (shown `—`) when not shortlisted — never `0` |
| **Consensus** | the number of independent sources that the report shows (raw count) | It is never more than `recurrence_over_clusters`. A paid claim, a page of the maker and a second page of one owner do not count. `consensus_norm` = raw ÷ max over the products that are **not removed**; `null` for removed items |
| **Evidence** | mean of the confidence of the claims, as the report shows it | `0` when the product has no evidence |
| **Clean** | `1 − Σ penalty(counterevidence)` clamped 0..1 | penalty ordering `recall > defect ≈ reliability > dissent > other`; a `dealbreaker` does **not** penalize — it removes the product; `null` when removed, not shortlisted, or when no counterevidence list was recorded. An empty list means "looked and found nothing" and gives `1` |

**Observability (normative):** every product is listed — in use *and* removed. A removed
item stays visible (struck-through, **scores intact**), tagged with the limit that it breaks (`dealbreaker_rule`, `null` for a
recall) and with the reason. The reason is the text about the removal that stands in the report. It never holds the typed detail,
which can name a price or a shop. The `dealbreaker_rules` legend and an `N considered · M eligible · K removed` completeness line
are always shown. In `counts`, `eligible` is the number of products that are not removed.

`status` is the first of these that fits:

| `status` | The product |
|---|---|
| `disqualified` | was removed: a recall, a broken limit or a dealbreaker. A pick that was removed stands here too |
| `pick` | is the pick, and the report shows it as the pick |
| `eligible` | is the pick of the agent or one of the products of a tie. So a tie has no `pick`, also if the report recommends its products |
| `runner_up` | is a runner-up |
| `eligible` | is in the shortlist |
| `not_shortlisted` | is none of these |

So a run with no confirmed pick has no `pick` here and `pick: null` in the list. `radar_default.series` is empty if there is no pick, or
if the pick has no fundamentals score, for example in a light run.

## Features file — `runs/<id>.features.compare.json`

It holds what a viewer needs to show the run without a rule of its own: the state of the check, line 1 and the broken rules, the facts, the
confidence, the sources, and the chart of the features. [`schemas/store-features.schema.json`](../schemas/store-features.schema.json)
gives its form. `featuresFile` in `tools/features.mjs` makes it from the same result as the report, and `featuresViolations` tests
it before it is written.

- **The hashes.** `files.report` and `files.compare` are the SHA-256 of the report and of the comparison that were written with it.
  `files.compare` is `null` if the run has no comparison, also if another file has that name. A different hash means that a file
  changed after the save. A hash that fits does not say who wrote the files.
- **No comparison or no chart.** The file is written all the same, and `note` gives the reason.
- **The limit.** A features file with more than 8,000,000 bytes is not written, and the line says so.
- **A fault of Discern.** If the report or the features file cannot be made, all outputs say `Discern could not test this record.` The
  recalls stay, there is no comparison, and one line on the error output names the class of the error or the field.

## Drafts folder — `runs/drafts/<name>/`

Each request has one folder until its run is saved. The agent chooses the name: ASCII letters, digits, hyphen and underscore, and no
device name such as `con`.

| File | Who writes it | Holds |
|---|---|---|
| `record.json` | the agent | the draft of the Recommendation Object |
| `returns/<agent>-<number>.json` | the agent | the return of one helper, for example `returns/teardown-1.json` |
| `session.json` | `check`, `return` and `finish` | what happened to this request |

`session.json` has the form `{ format: 1, id, started, checks, first, first_broken, returns }`:

- `id` is the id that the run will have. The first `check` chooses it, and it stays the same after each `finish` that fails.
- `started` is the time of the first check, and `checks` is the number of checks. A draft that cannot be used, for example because
  it is no valid JSON, is no check. `finish` is no check either.
- `first` is the record of the first check, and `first_broken` names the parts of the rules that were broken in it. Both never change.
- `returns` has at most two entries for each file name of a helper return: one for the last content that could be read, and one if it could not be read: `{ name, sha256, shape_ok, readable }`. `sha256` is `null` for a
  file that could not be read.

If only `return` ran, `id`, `started` and `first` are `null`. If the file is damaged or has another form, no command changes
anything, and the line is `The session file of this request cannot be read. Give the request a new name.`

If `session.json` cannot be written, `check` still tests the draft and prints `This check was not counted: …`. `finish` then saves
nothing, because the number of checks could be wrong.

## Checks file — `runs/checks/<id>.json`

The save writes it one time, from the session of the request. `reindex` reads it and never changes it. It holds the differences and
no second copy of the record. The report takes from it the lines about the checks, about what changed after the first one, about
earlier work and about what changed since the save. It never decides a sign. If it is missing, damaged or of another run, these
lines are left out.

| Field | Holds |
|---|---|
| `format`, `id` | `1`, and the id of the run |
| `started`, `checks` | the time of the first check, and the number of checks. Both are `null` if nobody counted them, as for `record` |
| `first_broken` | the parts of the rules that were broken at the first check |
| `changes` | each difference between the record of the first check and the saved one, the most important one first |
| `earlier` | other work of the last 24 hours with the same need: `{ kind, id, rules }`. `kind` is `session` or `run`, `id` is `null` for a session, and `rules` names the broken rules, or is `null` if they are not known |
| `returns` | the helper returns, as in `session.json` |
| `delivered` | what the buyer got: version, mark of the rules, state, broken rules, number of sources, confidence, price and result |

**A difference** is `{ path, before, after }`. Every field of the record counts but `recorded`. `path` is a list of steps: the name of a field
or, for an entry of a list, the values by which it is found again:

```json
{ "path": ["candidates", { "product": "Birch Hush", "maker": "Birch" }, "filter_results", { "kind": "recall" }],
  "before": { "kind": "recall", "result": "breaks", "detail": "Fire risk." } }
```

- `before` or `after` is left out if this side is missing. `null` means that the record held `null`.
- An entry that is found by its place has its number from 1 as its step. A text in a list has no step.
- If two entries of a list have the same values, each step also has `n`, its number among them.
- A new order counts for the products, the shortlist, the runners-up, the features and the offers, and also if two levels of one feature or two reasons for a
  removal change places. `before` and `after` then hold the steps in both orders.
- `gift: true` stands there if the first or the last record is for another person. Then no line shows the text of a limit.
- `shop: true` stands there if a page in the difference is on the site of a shop of the run. If the report withholds price and
  shops, its lines show no such page and no value of an offer. The checks file always keeps both sides.
- `named: true` stands there if the words of the buyer, of a limit or of a feature in it name a shop of the run, its page or the
  amount of an offer. A report that withholds price and shops leaves these words out.
- `person: true` stands there if a text or an address in it holds the name of the person who gets the product. No line shows
  this text or this address.

The report shows the first eight lines. A ninth line counts the rest and names this file.

## Privacy / gitignore

```
store/runs/        ← gitignored (private runs, drafts and temporary files)
store/index.json   ← gitignored (private index)
store/example/     ← tracked (seed, safe to commit)
viewer/discern-view         ← gitignored (built binary, Unix)
viewer/discern-view.exe     ← gitignored (built binary, Windows)
```

Live runs are private by default. Only `store/example/` ships with the repo. If you use another folder with
`--store`, and it is inside a git repository, both commands print one line. If the store is a link, the folders above the
link and above the real folder count. Check then that git ignores the
folder: Discern starts no other program, so it cannot test that. If the look for the repository fails, the line says so
and gives the error code.

### What is stored, and how to delete it

| File | Holds |
|---|---|
| `runs/<id>.json`, `.md`, `.html`, `.compare.json`, `.features.compare.json` | one saved run |
| `runs/checks/<id>.json` | what changed between the first check and the save, and which helper returns were read |
| `index.json` | one row for each run |
| `runs/drafts/<name>/` | an unfinished request: draft, first record, subagent returns. A successful `finish` deletes it. |
| `runs/.tmp-<12 signs>` | what a crash left |

A run has only the files that its version of Discern made.

**To delete a run:** delete its files (up to five in `runs/`, one in `runs/checks/`), then run `reindex`.

**To delete everything about a person:** also delete the folders in `runs/drafts/`, the `runs/.tmp-*` entries
(when no Discern command runs) and, for a gift, `profiles/recipients/<name>.md`.

`reindex` names what is left of a deleted run in `runs/`, each `.tmp-*` entry and each draft folder in which
nothing changed for more than 30 days. If it cannot read the age of a draft, it says that with the error code. An entry
of `runs/drafts/` that is a link or no folder is named too. It deletes no file of yours.

**Entries that begin with `.tmp-`.** Discern gives such a name to a file that it writes. The name has 12 signs after
`.tmp-`, each of them `0` to `9` or `a` to `f`. What `reindex` says about an entry depends on its name and on what it holds:

| Entry | Line |
|---|---|
| a name that Discern makes, and no whole run inside | `Left by a crash: runs/.tmp-0a1b2c3d4e5f. Delete it when no Discern command runs.` |
| a name that Discern makes, and a whole run inside, or a file that cannot be read | listed with the files that it skipped, so that you can give it a name |
| another name that ends with `.json`, and a whole run inside, or a file that cannot be read, for example `.tmp-holiday.json` | listed with the files that it skipped, because this name cannot be a run id |
| each other entry, a file or a folder, for example `.tmp-old` | `Discern did not make this entry: runs/.tmp-old` |

## Write pipeline

### With a request

`finish` saves the run. The agent writes the draft into `store/runs/drafts/<name>/record.json` and then calls:

```bash
node tools/discern.mjs ready [--store <dir>]                      # Can Node, the packages and the store be used? Writes nothing
node tools/discern.mjs return <name> <agent>-<number> [--store <dir>]  # reads one helper return and counts it
node tools/discern.mjs check <name> [--store <dir>]               # tests the draft and prints the broken rules
node tools/discern.mjs finish <name> [--store <dir>]              # tests it again, saves the run and prints the report
```

| Code | `ready` | `check` | `finish` | `return` |
|---|---|---|---|---|
| 0 | all can be used | no rule is broken | the run is saved | the return can be used |
| 1 | | at least one rule is broken | | |
| 2 | wrong call | the draft, the name or the session cannot be used | the same as for `check` | the return, the name or the session cannot be used |
| 3 | the packages are missing, or the store cannot be used | | the run is not saved, and the report says why | the packages are missing, so the form was not tested |
| 4 | a fault of Discern | a fault of Discern | a fault of Discern | a fault of Discern |

`finish` prints two lines with the places of the report and of the visual page, the report, and one line for each step that failed. If the run
cannot be saved, it prints the report all the same, with `Not saved: …` in its first line, and the draft stays. The next `finish`
then saves the run under the same id. If only the draft folder is left of a run that is saved already, the next `finish` prints the saved
report again and deletes the folder.

### Without a request

```bash
# Record a single run from a Recommendation Object JSON file:
node tools/store.mjs record <rec.json> [--store <dir>]

# Make the reports, the comparisons and index.json again from the run files:
node tools/store.mjs reindex [--store <dir>]
```

Without `--store`, both commands and the exported functions `recordRun` and `rebuildIndex` use the `store/`
folder of the Discern folder, from any working folder.

**`record`** validates the Recommendation Object against `schemas/recommendation-object.schema.json` and
refuses an invalid one. It also refuses a value that a JSON file cannot keep, such as the price `1e999`. Then it writes in this order:

1. the checks file
2. the report, the comparison, and then the features file, because it holds the hashes of the other two
3. the run file: from here on the run is saved
4. the list
5. the visual page, if this version makes pages
6. `finish` deletes the folder of the request. It gives it a `.tmp-` name first, so a request is there as a whole or not at all

| A fault in | The run | Line |
|---|---|---|
| step 1, 2 or 3 | is not saved. `reindex` names the files that are left | `Not saved: the folder cannot be written (EIO).` |
| step 4 | is saved | `Saved. The list of runs was not updated (EIO).` and the `reindex` command |
| step 5 | is saved | `Saved. The visual page could not be made (EIO).` and the `reindex` command |
| step 6 | is saved | `Saved. The draft folder could not be deleted: <path> (EBUSY).` |

After a fault in step 4 or 5 the later steps still run. `recordRun` has the option `id` for a request that is saved again. If there is no run
file with this id, the files that the first try left are replaced. If the same record is saved already, only its missing row is added. If
another record is there, nothing changes, and the line is `This run was already saved with other content. Give the request a new name.`

**A save changes only its own run.** It writes the files of its id and puts its row at the end of the list. It changes no file and
no row of another run, and it opens no file of another run.

- If there is no list, the save makes one with its own row.
- If the list cannot be read or written, or is damaged, it stays as it is. The line is, for example,
  `Saved. The list of runs was not updated (damaged).`, and behind it stands the `reindex` command.
- The save compares the names of the run files with the ids in the list. If a run file has no row, it prints for example
  `3 earlier runs are not in the list of runs. reindex adds them or names their faults.` with the command.

If the path of the store holds a sign that a shell can read as an instruction, for example `$` or a quotation mark, it
does not stand in that command. The line then ends with `--store <folder>`, and the next line gives the folder.

**`reindex`** makes the outputs and the list again from the run files and their checks files. It never writes one of these two, and it does not
use the old list. So a change of the rules, of the report or of the comparison reaches the old runs too. It skips a run that it cannot read or that does not fit the schema, names the file and the reason, and indexes
the others. If it named a bad file, a bad checks file, a fault or a file in the place of an output, it ends with exit code 1, else with 0.

It prints what is different, before it changes a file of the run:

- `<id>: changed since its files were last made: state ok → warning; broken none → price.max.` compares with the last features file.
- `<id>: When this run was saved, no rule was broken. The present rules find 1 (price).` compares with the checks file.
- `<id>: first evaluated by 0.3. Sources of the pick: 1 (0.2 showed 3).` stands there one time for a run of 0.2.
- `<id>: no checks file, so its report does not say what changed.` This is no fault.

The last line counts the signs, for example `Marks: 10 runs checked. 1 with a broken rule about a pick, 5 record only, 3 old. Most
frequent: citation (4).` Behind the name of the rule stands the number of runs in which it is broken.

**What a save may replace.** One rule holds for both commands. The report and the visual page of a run may be replaced. A comparison file is
replaced or removed only if it can be read, fits the schema of a comparison and holds the id of this run, and a features file only if it
has the fields `format`, `id` and `files` and holds this id. Everything else stays and is named: a run, a damaged file, a link. The line ends with `Move it out of runs/, then run reindex again.` For
example, if `sofa.compare.json` holds a run, the run `sofa` gets no comparison until you move that file.

**The order of a write.** `reindex` works on one run after the other:

1. It looks at the outputs that are there. If the system gives no answer about one of them, or does not let
   the comparison or the features file be read, it changes nothing of this run.
2. A file that is right already stays as it is, so it can be read-only. If an output must change, the old visual page is removed first,
   then the old comparison, then the old features file. A report that cannot be read is made again and named.
3. It writes the report, then the comparison, then the features file.

If a step fails, the work on this run ends there. The run is named with the file and the reason, and the next `reindex` completes
it. A run gets a row only if this `reindex` read or wrote the right report, and the row names the comparison by the same rule. The
list is written one time, after the last run, and then each visual page is made again. If a page cannot be made, the old one is removed. If the
list cannot be written, the line is, for example, `The list of runs was not made (EIO). Rows can
be older than their reports. Run reindex again.`

**What the list promises.** If only commands of Discern 0.3 or later change the store, one at a time, each row opens a report of the
same record, also if a command stops at any step. It is another thing if a person or another program changes the store:

After you or another program change, add, rename or delete a file in the store, run reindex before you trust the list of runs. If it stops or names a fault of the list, run it again.

If you change a file in the store by hand, keep it plain JSON in UTF-8, with each key one time. Discern can lose a part that it cannot read.

**No links inside the store.** The store folder itself may be a link. But if `runs/`, `runs/drafts/` or `runs/checks/`
is a link or a junction, both commands stop, because they would write to another place. A run file that is a link, or
that is no normal file, is skipped and named. A list that is a link is not changed by a save.

**No half-written files.** Each file is first written as `store/runs/.tmp-<12 signs>` and then renamed in one step.
A crash can leave a `.tmp-*` file, but never a damaged run, output or index.

### Add an old run file

Copy the file to `store/runs/` under its run id (`<YYYYMMDDTHHMMSSZ>-<slug>.json`) and run `reindex`. Do not use
`record` for this: it stamps the file as a new run of today.

These names cannot be a run id, in small or capital letters: a name that ends with `.compare` or `.features`, a device
name of Windows (such as `con`, `nul` or `com1`), a name that begins with a point, a name that holds a colon, and a name
with a character that Discern would change (one that does not show, an accent as a second character, or a sign that draws a
bar). The ending must be `.json` in small letters. `reindex` names such a file and goes on. `evals/id-cases.json` holds examples.

## Running the viewer

```bash
cd viewer
go build -o discern-view .
./discern-view --store ../store/example   # seed data
./discern-view --store ../store           # live store
```

The viewer is a single Go binary built from `viewer/`. The `--store` flag points at the store directory
(default: `./store`). If the store is empty, it prints a hint and exits cleanly instead of launching the
UI.

The keys of the viewer stand in [`docs/viewer.md`](viewer.md).
