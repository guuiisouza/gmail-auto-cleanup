# Gmail Auto Cleanup

Retention policy for a Gmail mailbox: moves conversations older than a
configured window to the trash, keeps declared exemptions, and records every
removal in an audit trail.

![Google Apps Script](https://img.shields.io/badge/Google%20Apps%20Script-V8-blue)
![License: Proprietary](https://img.shields.io/badge/License-Proprietary-red)
[![CI](https://github.com/guuiisouza/gmail-auto-cleanup/actions/workflows/ci.yml/badge.svg)](https://github.com/guuiisouza/gmail-auto-cleanup/actions/workflows/ci.yml)

**Disclaimer.** Gmail Auto Cleanup is a personal automation and portfolio
project. It is not a certified retention, archival or compliance product. It
runs inside the owner's own Google account, under the owner's own
authorisation, and it is not designed for mailboxes under a legal hold or any
other retention obligation.

## Problem

Personal mailboxes accumulate thousands of messages that will never be read
again but keep consuming the account's storage quota. Manual cleanup does not
scale and Gmail offers no native expiry by age.

The risk of automating that task is deleting something that mattered. This
project treats that risk as the requirement rather than a detail.

## Key design decision

**The routine never deletes anything permanently, and it never removes a
conversation it has not recorded first.**

```
Config -> query -> batch of threads -> audit log -> trash
```

The policy is one search query, built from the configuration. With the
defaults it reads:

```
older_than:6m -in:trash -in:spam -in:sent -in:drafts
              -is:starred -is:important -label:guardar
```

- **Trash, not delete.** Conversations are moved to the trash, where Gmail
  keeps them for 30 days. Every run has a 30-day recovery window, so a
  misconfigured retention window is recoverable instead of final.
- **Record before removing.** Each batch is written to the audit spreadsheet
  before `moveThreadsToTrash` is called. If the run fails halfway, what was
  removed is already known.
- **The owner's own mail is out of scope.** Sent mail and drafts are excluded
  by default. They are a record of what the owner said and claimed, and
  frequently the only copy of it, so an age-based policy has no business
  touching them.
- **Exemptions are declared, not inferred.** Starred conversations,
  conversations Gmail marks as important, and conversations carrying the
  exemption label are excluded in the search query itself, so an exempt
  conversation is never fetched as a candidate.
- **A dry run comes first.** `dryRun()` reports what would be removed and
  performs no write of any kind.

Why it matters: an unattended daily job that deletes mail is only acceptable
if its blast radius is bounded and its actions are reviewable. Both properties
are enforced by tests rather than left to the reader's trust.

## Architecture

Google Apps Script loads every file into one shared global scope. The
responsibilities are still separated by file:

```
src/
  Config.gs     Retention policy parameters, and nothing else
  Cleanup.gs    Query building, batch processing, dry run, trigger install
  AuditLog.gs   Audit spreadsheet: creation, rows, summary, pruning
```

`Cleanup.gs` holds no literal value that a user would want to change, and
`Config.gs` holds no logic. Tuning the policy never means editing the routine.

## Tech stack

| Area | Tools |
|---|---|
| Runtime | Google Apps Script (V8) |
| Google services | GmailApp, SpreadsheetApp, PropertiesService, ScriptApp |
| Tests | Node.js test runner (`node:test`), `node:vm` sandbox with stubbed Google services |
| Code quality | ESLint 9 (flat config), `eslint-plugin-googleappsscript` |
| CI | GitHub Actions (read-only token, no secrets) |

No runtime dependency, no build step and no external service: the deployed
script is the three `.gs` files plus the manifest.

## Tests without a Gmail account

The checks run against stubbed Google services, never against a real mailbox:

```
Stubbed GmailApp / SpreadsheetApp -> same .gs sources -> assertions
```

`tests/harness.mjs` loads the real `src/*.gs` files into a `node:vm` context
whose globals are stand-ins for the Google services. The code under test is
the code that gets deployed; only the platform underneath it is replaced.

This means the suite needs no Google account, no credentials, no network and
no HTTP mocking, so it is fast and deterministic. It also means the safety
properties above can be asserted: that the dry run writes nothing, that the
trigger install replaces instead of stacking, that the sources contain no
`UrlFetchApp` and no mail-sending call, and that the declared OAuth scopes
have not grown.

```bash
npm ci
npm run lint
npm test          # 33 tests
npm run check     # lint and tests, as CI runs them
```

## Getting started

Prerequisites for deploying: a Google account. Node.js 22 or newer is needed
only to run the lint and the tests locally.

1. Open [script.google.com](https://script.google.com) and create a project.
2. Create one script file per `.gs` in `src/` and paste the matching contents.
3. In project settings, enable **Show "appsscript.json" manifest file in
   editor** and replace its contents with the `appsscript.json` from this
   repository. This declares the OAuth scopes explicitly instead of letting
   the editor infer them.
4. Run `setupExemptionLabel()` to create the exemption label, then label the
   conversations that must never be removed.
5. Run `dryRun()`. Nothing is modified: the log shows the query used, how many
   conversations match and a sample of them.
6. When the number looks right, run `cleanupOldThreads()` once and grant the
   requested scopes.
7. Run `installTrigger()` once. From then on the routine runs unattended at
   the frequency set by `schedule`, and the mailbox needs no further manual
   action. `removeTriggers()` stops it again.

`showAuditLogUrl()` logs the address of the audit spreadsheet.

## Configuration

All parameters live in `src/Config.gs`.

`retention` and `schedule` are independent and easy to confuse: `retention` is
how old a conversation must be to be in scope, and `schedule` is how often the
routine looks. The default pairing — a six-month window checked daily — keeps
each run small and means nothing ever sits past its window.

| Parameter | Default | Description |
|---|---|---|
| `retention` | `6m` | Retention window, in Gmail search syntax (`30d`, `6m`, `1y`) |
| `keepStarred` | `true` | Never remove starred conversations |
| `keepSent` | `true` | Never remove sent mail |
| `keepDrafts` | `true` | Never remove drafts |
| `keepImportant` | `true` | Never remove conversations Gmail marks as important |
| `keepWithAttachment` | `false` | Never remove conversations carrying an attachment |
| `inboxOnly` | `false` | Restrict the scope to conversations that reached the inbox |
| `keepLabel` | `Guardar` | Label that exempts a conversation; empty disables the exemption |
| `schedule` | `daily` | Trigger frequency: `daily`, `weekly` or `monthly` |
| `batchSize` | `100` | Conversations handled per iteration |
| `auditLog` | `true` | Write the audit trail to a spreadsheet |
| `auditLogName` | `Gmail Cleanup Audit Log` | Name of the audit spreadsheet |
| `auditLogRetentionDays` | `365` | Retention of the audit rows themselves; `0` keeps everything |

## Functions

| Function | Description |
|---|---|
| `cleanupOldThreads()` | Main routine; this is what the trigger calls |
| `dryRun()` | Read-only simulation; run it before any real execution |
| `setupExemptionLabel()` | Creates the exemption label if it does not exist |
| `installTrigger()` | Installs the trigger at the configured frequency, replacing a previous one |
| `removeTriggers()` | Removes the triggers this script installed, stopping the automation |
| `showAuditLogUrl()` | Logs the address of the audit spreadsheet |
| `buildQuery()` | Builds the search query from the configuration |
| `pruneAuditLog()` | Drops audit rows past their own retention |

## Audit trail

One row per removed conversation, written before the removal:

| Column | Content |
|---|---|
| Run timestamp | Start time of the run, shared by every row of that run |
| Thread id | Gmail conversation id |
| Subject | First message subject, or `(no subject)` |
| From | Sender of the first message |
| Last message date | Date the retention window was measured against |
| Messages | Number of messages in the conversation |
| Labels | Labels the conversation carried |
| Action | `Moved to trash`, or `Summary` for the closing row |

Each run ends with a summary row carrying the total removed and the exact
query used, so a run can be reproduced from its own log. The spreadsheet id is
kept in script properties, so the same sheet is reused across runs; if it is
deleted, the next run creates a new one instead of failing.

## Project status

Complete and in use. The routine, the exemptions, the dry run, the audit trail
and the CI pipeline are implemented.

Implemented:

- Retention policy driven entirely by configuration, with no literal values in
  the routine
- Sent mail, drafts, starred, important and label-based exemptions, all applied
  in the search query rather than filtered afterwards
- Batch processing, which keeps a run inside the Apps Script execution quota on
  large mailboxes
- Audit spreadsheet with per-conversation rows, a run summary, reuse across
  runs, recovery from a deleted sheet, and pruning of its own old rows
- Read-only dry run, asserted to perform no write
- Trigger installation by code at a configurable frequency, which replaces a
  previous trigger instead of stacking duplicates and rejects an unknown
  frequency instead of silently installing nothing
- 33 automated tests against stubbed Google services, plus lint
- CI on every push and pull request to `main`

## Roadmap

| Item | Status |
|---|---|
| Retention routine with batch processing | Done |
| Starred, important and label exemptions | Done |
| Sent mail and drafts excluded from scope | Done |
| Read-only dry run | Done |
| Audit trail in a spreadsheet | Done |
| Trigger installation by code, with configurable frequency | Done |
| Test suite against stubbed Google services | Done |
| CI pipeline (GitHub Actions) | Done |
| Per-sender and per-label retention rules | Planned |
| Email summary after each run | Planned |
| `clasp` deployment from the repository | Planned |

## Continuous integration

`.github/workflows/ci.yml` runs on every push and pull request to `main`:

| Job | What it proves |
|---|---|
| `quality` | `npm run lint` (ESLint 9, flat config) and `npm test` (33 tests against stubbed Google services), on Node.js 22 |
| `manifest` | `appsscript.json` is valid JSON, and no credential file (`.clasp.json`, `.clasprc.json`, `.env`) is tracked by git |

The pipeline uses no secret, the `GITHUB_TOKEN` is limited to
`contents: read`, and the checkout does not keep the token on disk.

## Security

- The script runs entirely inside the owner's Google account. There is no
  server, no external service and no credential to store.
- Sent mail and drafts are outside the policy by default, and a regression
  test fails if a future change brings them back into scope.
- Only three OAuth scopes are declared — `gmail.modify` to list and trash
  conversations, `script.scriptapp` to install the trigger, and `spreadsheets`
  to write the audit trail. A test fails if that list grows.
- `UrlFetchApp` is absent from the sources, so the routine cannot send data
  anywhere. A test asserts it.
- No mail-sending call is present, so the routine cannot act as the owner
  towards third parties. A test asserts it.
- Nothing is deleted permanently: removal means the trash, with Gmail's own
  30-day recovery window.
- Message bodies and attachments are never read. The audit trail records
  metadata only: id, subject, sender, date, labels and message count.
- `.clasp.json`, `.clasprc.json` and `.env` are git-ignored, and CI fails if
  one of them is ever committed.

## Limitations

- Retention is measured per conversation, by its last message: a thread kept
  alive by a recent reply is not removed even if it started years ago.
- A received conversation the owner replied to is normally in Sent as well, so
  `keepSent` leaves it out of scope. An age-based policy cannot distinguish a
  reply worth keeping from a reply worth dropping, and the project errs towards
  keeping.
- Conversations in the trash and in spam are left to Gmail's own expiry.
- The exemption label is matched by the normalised label name, so renaming the
  label in Gmail requires updating `Config.gs`.
- The audit trail is append-only and lives in the same Google account as the
  mailbox it describes; it is not tamper-evident.
- There is no undo command: recovery is done through Gmail's trash, within its
  30-day window.

## License

Proprietary, all rights reserved. Viewing and running the code to evaluate the
author's work is permitted; reuse is not. See [LICENSE](LICENSE). Third-party
development tooling keeps its own license: see [NOTICE.md](NOTICE.md).

## Working on this project

`PROMPT.md` holds the brief used when a coding assistant works on this
repository: the authorship rules, the Apps Script constraints and the review
priorities, starting with the destructive behaviour.

## Author

Guilherme Lemos de Souza
