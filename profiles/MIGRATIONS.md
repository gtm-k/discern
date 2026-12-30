# Profile schema — versions & migrations

Your profile carries a `schema_version`. At the start of a run the agent compares it with the **current** version below
(`skills/discern/SKILL.md`, "Setup"). So a new version of Discern never changes the meaning of your profile without a word.

**Current profile schema version: `0.1.1`**

## How migration works

If `profiles/self.md` (or the profile of a recipient) shows an older `schema_version` than the current one, the agent gives
you the text of each newer version below. Your values stay. The agent shows you each change of the file first and writes it
only after your yes. Then it writes the current version into `schema_version`, so you see the text one time.

## Changelog

### 0.1.1 — limits are enforced

No field changed, and a file with version 0.1.0 is still valid. Discern 0.3 tests each hard limit of the profile: a product
that breaks one is removed. Before, the limits were only text for the agent.

The agent says the text that fits. `<list>` holds each `rule` in `hard_filters`, and `<name>` is the name of the person. It
writes the answers into the same file.

A profile with limits:

`Discern 0.3 now enforces the limits in your profile. They are: <list>. If you copied the example file, the clothing materials rule and the handmade preference are not your choice. Keep or remove each one? Also run "npm install", rebuild the viewer, then run "node tools/store.mjs reindex".`

A profile with no limits:

`Discern 0.3 now enforces the limits in your profile. It has none. Also run "npm install", rebuild the viewer, then run "node tools/store.mjs reindex".`

The profile of a recipient, with limits and with none:

`Discern 0.3 now enforces the limits in the profile of <name>. They are: <list>. Keep or remove each one? Also run "npm install", rebuild the viewer, then run "node tools/store.mjs reindex".`

`Discern 0.3 now enforces the limits in the profile of <name>. It has none. Also run "npm install", rebuild the viewer, then run "node tools/store.mjs reindex".`

### 0.1.0 — baseline
Initial profile schema (`schemas/profile.schema.json`): `value_framework` (principles,
`prefers_handmade_local`, `markup_tolerance`), `hard_filters`, `preferences`, `category_budgets`,
`brand_trust`, and — for `kind: recipient` — `name`, `occasion_history`, and `sizes`. No migrations needed.
