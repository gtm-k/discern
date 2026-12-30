# Discern — agent instructions (canonical · all runtimes)

This file is the **runtime-neutral** entry point for Discern. Many agents read AGENTS.md, or a file of their own (for example GEMINI.md) that points to it. If yours answers a buying question without the method, tell it: Read AGENTS.md and follow it.
The CLI-specific files (`CLAUDE.md`, `CODEX.md`, `GEMINI.md`, `OPENCODE.md`, `QWEN.md`, `GROK.md`) point to this one. **No runtime is privileged — Claude is just one of them.**

## What this repo is

Discern runs a disciplined human **buying method**: it finds the *genuinely best* product for a specific
person — not whatever ranks highest or pays the most commission. The method is `skills/discern/SKILL.md`.

## When to act (trigger)

When the user expresses **buying intent** — for example *"find the best `<thing>`"*, *"what `<X>` should I
buy"*, *"compare `<A>` vs `<B>`"*, *"help me pick a gift for `<person>`"* — run Discern. **Plain language is
enough; the user does not need to name the skill file or paste a long prompt.**

Read `skills/discern/SKILL.md` and follow it from top to bottom. It is the only place of the method. It says how to begin, also
if the buyer has no profile yet, how to do the research, and which commands test the result and print the report.

## What the buyer gets

The last command prints a report. Give the buyer that text as it is. Line 1 of each report is the Check line. It starts with
`Check:`, `WARNING` or `NOT CHECKED`, in bold type. A report whose first line starts with none of these words was not checked.

## Scope (v1)

Research & recommend **only**. Never purchase, enter payment details, or complete checkout.

## Updating

This repo's version is in `VERSION`. Profile-schema changes are logged in `profiles/MIGRATIONS.md`. After
pulling a new version, the agent tells the user at the next run if their profile is older.
