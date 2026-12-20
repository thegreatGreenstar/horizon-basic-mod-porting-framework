# Roadmap and issue guide

The roadmap is tracked as a tree of GitHub issues. The root is the roadmap
issue. Sector issues are its children, subsector issues are children of
sectors and leaf issues are children of subsectors. Every issue that has no
children must be sized for one agent session. Issue size follows the rule in
`AGENTS.md` under Issue size: combine fragments, split what is too big, and
stop when a session outgrows its issue. The machine-readable source of truth
is `docs/roadmap.json`.

This repository contains only the toolkit, skills, docs and synthetic tests.
Ported mods and their `.hmod` outputs, assets and port crates are always
created in an external workspace and are never committed here. Pilot and
conversion issues must name that workspace location as a caller-supplied
option, not a repository path.

## What an issue must contain

An issue is a self-contained brief. The session that implements it should not
have to redo the research or guess at the environment, so the issue carries
everything needed to implement and prove the work. It does not carry the
implementation itself.

Before an issue is opened, gather and check:

- **References.** The exact upstream files, API docs, versions or commits the
  work depends on, as links, with a key in `docs/refs.md` for each outside
  fact. Say which part of each source matters, so the implementer can read the
  reference outright instead of searching for it.
- **Research.** What earlier probes, issues or sessions already found, with
  the commands and output that support it. An open question is labelled as one,
  with the sources to read to answer it.
- **On-device data, only when the work needs it.** The useful paths, versions,
  build ids, launch options and commands observed on the machine, redacted so
  no personal identifying information remains (no account or user names,
  hostnames, tokens or absolute home paths), passed as options or environment
  variables and never hardcoded.
- **The plan.** The order of steps, and for each step what to build and where
  it lives in the tree.
- **How to prove it.** Acceptance checks with the command or observation that
  shows each one passes, plus the checks in `docs/testing.md` that apply.
- **Source checks.** Double-check the plan against Horizon mod best practice in
  `docs/horizon.md` and the Horizon SDK, against the upstream Java behaviour in
  `docs/upstream.md`, and against any other source the work touches. Record
  what each check changed in the plan.
- **Gaps and open questions.** This is a best-effort contract. If something is
  unobtainable, unavailable on the host, or not fully includable, list it as an
  explicit gap in the issue and in `docs/research-notes.md` instead of omitting
  the requirement. An open question names the source needed to answer it.

When an issue closes, update this page and the roadmap issue status. If a
leaf turns out larger than one session, split it and add a subsector instead of
stretching the leaf.

## Pull request sign-off

Every pull request body keeps the checklist from
`.github/PULL_REQUEST_TEMPLATE.md`. Each item is either checked or left
unchecked with a concrete reason written as `N/A: <reason>`. A bare `N/A`, an
empty reason and a placeholder such as `N/A: none` fail the check, and so does
dropping an item.

`.github/workflows/pr-signoff.yml` enforces this. It runs on `pull_request`
with read-only permissions, checks out the pull request's base commit and
passes the body to `scripts/check-pr-signoff.mjs` through the `PR_BODY`
environment variable. The checker and the template come from the base commit,
so a pull request cannot edit the validator that judges it, and the workflow
never checks out or runs code from the pull request head. `pull_request_target`
is blocked by default in public repositories [GH-PR-TARGET], so the workflow
uses the read-only `pull_request` token. Under that event the workflow file
itself comes from the pull request head, so the required status check and
review are the security boundary, not the workflow file.

The check runs locally too:

```sh
PR_BODY="$(gh pr view --json body -q .body)" node scripts/check-pr-signoff.mjs
```

Maintainers should add the `PR sign-off / signoff` status check to the required
checks in the `main` branch protection rule, next to the `Tests` workflow.

## Labels and hierarchy

Issues use labels for kind and area. The sync script in
`scripts/sync-issues.mjs` creates issues from `docs/roadmap.json` and links
parent and child issues with GitHub sub-issues when the API supports it. Each
child body also names its parent and sibling checklist as a fallback.

- `kind:roadmap` is the single root issue.
- `kind:sector` groups a major work area under the roadmap.
- `kind:subsector` groups the leaves under a sector.
- `kind:leaf` is one session of work with acceptance evidence.
- Area labels such as `area:core`, `area:parity`, `area:agents` help filtering.

## Issue tree

The roadmap root issue is
https://github.com/thegreatGreenstar/horizon-basic-mod-porting-framework/issues/1
and the generated issue index is in `docs/roadmap-links.json`. Run
`node scripts/sync-issues.mjs --dry-run` to validate and preview the issue
bodies without calling GitHub. The sectors are:

1. Core inspection and content extraction
2. Classification and Java-to-Horizon API mapping
3. Registry search and environment probe
4. Parity planning, evidence and comparison
5. CLI and MCP interfaces
6. Agent setup, skills and issue operations
7. Documentation, research and licensing
8. Fixtures, CI and release quality
9. Build verification and pilot ports

Each sector has subsector issues with leaf tasks. A leaf names its files,
references, probe data where needed, ordered plan, proof commands and the
source checks that changed the plan.

Future epics and Phase 5 work that add fallbacks or replace external
dependencies with in-project versions follow `docs/phase-5-dependencies.md`.

## Keeping the issue tree in sync

`scripts/sync-issues.mjs` is the only thing that creates or updates the roadmap
issues and `docs/roadmap-links.json`. It matches issues by exact title, so a
second run updates the issues it found instead of creating duplicates. Do not
rename an issue by hand: change the title in `docs/roadmap.json` and run the
sync, or the next run creates a second issue for the new title.

Preview first, and read the output before touching GitHub:

```sh
node scripts/sync-issues.mjs --dry-run
```

The dry run validates `docs/roadmap.json`, renders every issue body in tree
order and calls no network. Two dry runs of the same tree must print the same
text.

A real run costs GitHub API calls, roughly one per issue for the create or
update, plus one per label that has to be created and one per parent-child
sub-issue link. The script already tolerates the common idempotent failures
(a label that exists, a sub-issue that is already linked), but it is not a
loop: run it once per roadmap change, not after every edit. If a run is rate
limited, wait for the limit to reset rather than retrying in a loop.

When a leaf closes:

1. Tick the box in its parent's `## Children` list, which the next sync also
   regenerates from the tree.
2. Update this page and the roadmap notes if the leaf changed the plan.
3. Remove or update stale entries in `docs/roadmap-links.json` by rerunning
   the sync, never by hand.

When a leaf turns out larger than one session, split it in `docs/roadmap.json`
into a subsector with children, keep the parent brief with the shared
references, run the dry run, and then sync. The old leaf issue is closed as
superseded and the new issues carry the work.

