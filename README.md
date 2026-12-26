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
Config -> query -> candidates -> per-conversation check -> audit log -> trash
```

The search query, built from the configuration, proposes candidates. With
the defaults it reads:

```
older_than:6m -in:trash -in:spam -in:sent -in:drafts
              -is:starred -is:important -label:guardar
```

Gmail evaluates that query against individual messages and returns the whole
conversation when any one message matches, while moving a conversation to the
trash removes every message in it. On its own, the query would let an old
received message drag the owner's reply, a starred message or yesterday's
answer into the trash. Each candidate is therefore checked again as a whole
conversation before anything happens to it.

- **Trash, not delete.** Conversations are moved to the trash, where Gmail
  keeps them for 30 days. Every run has a 30-day recovery window, so a
  misconfigured retention window is recoverable instead of final.
- **Record before removing.** Each batch is written to the audit spreadsheet
  as `Pending trash` before `moveThreadsToTrash` is called, and marked
  `Moved to trash` once the call returns. If the run stops in between, the log
  shows exactly which conversations were about to go and never claims a
  removal that did not happen.
- **The owner's own mail is out of scope.** Sent mail and drafts are excluded
  by default. They are a record of what the owner said and claimed, and
  frequently the only copy of it, so an age-based policy has no business
  touching them.
- **One protected message protects the conversation.** A candidate is kept
  if its last message is inside the retention window, or if any of its
  messages is sent by the owner, a draft, starred, important, carries the
  exemption label or (when configured) an attachment. The check combines the
  conversation's own flags with a positive Gmail search narrowed to its
  dates, and an inconclusive answer keeps the conversation.
- **Stars and the exemption label always protect.** They are the owner's
  explicit choice about a message, so no setting turns them off. Starred
  conversations need no parameter, and `keepLabel` cannot be empty.
- **Fail closed.** A retention window, batch size, time budget or removal cap out of range,
  or an exemption label that is empty or does not exist, stops the run before
  anything is written or removed.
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

The stubbed search reproduces Gmail's semantics: each term is evaluated
against individual messages, and a conversation is returned when any one of
its messages matches. That is what lets the suite reproduce a conversation
being dragged into the trash by one old message.

This means the suite needs no Google account, no credentials, no network and
no HTTP mocking, so it is fast and deterministic. It also means the safety
properties above can be asserted: that the dry run writes nothing, that the
trigger install replaces instead of stacking, that the sources contain no
`UrlFetchApp` and no mail-sending call, and that the declared OAuth scopes
have not grown.

```bash
npm ci
npm run lint
npm test          # run the offline suite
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
   candidates were examined (at most 500), which were kept and why, and a
   sample of what would be removed.
6. Review the exemptions and backlog below before enabling live changes.
7. When ready for scheduled trash moves, run `installTrigger()` once.
   Verify the next scheduled run. `removeTriggers()` stops the automation.

`showAuditLogUrl()` logs the address of the audit spreadsheet.

## Configuration

All parameters live in `src/Config.gs`.

`retention` and `schedule` are independent and easy to confuse: `retention` is
how old a conversation must be to be in scope, and `schedule` is how often the
routine looks. Daily checks can leave a backlog when limits are reached.

| Parameter | Default | Description |
|---|---|---|
| `retention` | `6m` | Retention window, in Gmail search syntax (`30d`, `6m`, `1y`) |
| `keepSent` | `true` | Never remove sent mail |
| `keepDrafts` | `true` | Never remove drafts |
| `keepImportant` | `true` | Never remove conversations Gmail marks as important (Gmail's guess, so it can be turned off) |
| `keepWithAttachment` | `false` | Never remove conversations carrying an attachment |
| `inboxOnly` | `false` | Restrict the scope to conversations that reached the inbox |
| `keepLabel` | `Guardar` | Label that exempts a conversation; required, an empty value stops the run |
| `schedule` | `daily` | Trigger frequency: `daily`, `weekly` or `monthly` |
| `batchSize` | `100` | Conversations handled per iteration, from 1 to 100 |
| `maxRunMinutes` | `4` | Time budget of one run; no batch starts after it, and the rest waits for the next run |
| `maxRemovalsPerRun` | `200` | Most conversations one run may remove, a safety catch against a misconfiguration; the rest waits for the next run |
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
| Action | `Pending trash` until the trash call returns, then `Moved to trash`; `Summary` for the closing row |

With auditing enabled, even a run with zero removals writes a summary.
Column C includes the count, any stop limit, version and, since 1.2.0,
`via trigger` or `via manual call`. The script checks for the Apps Script
[event field](https://developers.google.com/apps-script/guides/triggers/events#time-driven)
`triggerUid` without storing its value. Column G holds the query.
A `Pending trash` row means the outcome needs checking in Gmail. The move
may have succeeded before the status update failed. The spreadsheet id is
kept in script properties, so the same sheet is reused across runs; if it is
deleted, the next run creates a new one instead of failing.

## Catching up after a gap

The default `older_than:6m` search covers the entire mailbox, including
archived mail, regardless of when the script was installed or last ran.
Each run searches again. There is no date cursor to reset. A recent reply
protects the whole conversation. Stars and the required `Guardar` label
remain protected. Defaults also protect sent mail, drafts and important
mail, and exclude spam and trash. Attachment protection is opt-in.

Review `dryRun()` first. It checks at most 500 candidates and leaves the
audit sheet untouched. Its count can exceed the live cap or miss later
pages. Scheduled runs work through eligible conversations in batches of
100, with a four-minute budget checked between batches and a 200-conversation
cap per run by default. Keep these limits and protections in place. Check
successive summaries for limits and declining counts. Investigate repeated
timeouts or a persistent backlog. The script only moves conversations to
Trash. Gmail handles expiry there after 30 days.

## Missing scheduled runs

1. In the trigger owner's Apps Script **Executions**, check the expected
   time window and project time zone. In **Triggers**, verify one time-driven
   `cleanupOldThreads` entry with the intended schedule (default 03:00–04:00
   in America/Sao_Paulo). A zero error rate can coexist with missing runs.
2. For a failed run, inspect the exception and last stage logged. Check Gmail
   access, the exemption label, quotas and the audit destination. An
   inaccessible spreadsheet can cause a replacement to be created. Use
   `showAuditLogUrl()` privately to locate it. Keep logs, subjects and IDs private.
3. If consent is required, the owner must review it interactively from
   `dryRun()` in the editor. **Granting access may let the existing trigger
   resume live moves at its next window.** Review the requested scopes first.
   [Authorization failures](https://developers.google.com/apps-script/guides/support/troubleshooting)
   can prevent any script log. A new prompt alone cannot establish why a
   previous run is missing. The script cannot renew consent automatically.
4. After the next window, match a **Completed** time-driven execution to
   its new `Summary` timestamp in the current sheet. A summary precedes
   audit pruning, so check both. A successful dry run verifies neither
   scheduled execution nor sheet writes. If still missing, review the owner,
   permissions and schedule before considering `installTrigger()`, which
   replaces the existing trigger.

### Optional visual warning for daily runs

[Trigger failure emails](https://developers.google.com/apps-script/guides/triggers/installable#errors)
cover reported failures. A silent gap needs a separate clock. With 1.2.0
deployed and auditing enabled, add a **second** tab after the audit tab.
In that tab, substitute the actual first tab name for `Audit` and adapt
separators to the spreadsheet locale.

```excel
=IF(NOW()-MAXIFS('Audit'!A:A,'Audit'!H:H,"Summary",'Audit'!C:C,"* via trigger")>30/24,"CHECK TRIGGER","RECENT SUMMARY")
```

Use [hourly recalculation](https://support.google.com/docs/answer/58515)
and the project's time zone. This flags no matching summary or one older
than 30 hours, allowing six hours of daily slack. Older versions lack the
marker. Adjust the threshold for other schedules. This visual check sends
no alerts. For push alerts, an independently authorized monitor would need
to check freshness outside this script's failure path.

## Project status

Complete and in use. The routine, the exemptions, the dry run, the audit trail
and the CI pipeline are implemented.

Implemented:

- Retention policy driven entirely by configuration, with no literal values in
  the routine
- Sent mail, drafts, starred, important and label-based exemptions, checked
  per conversation so that one protected message protects the whole thread
- Batch processing under a time budget, which ends each run before the Apps
  Script execution limit and leaves the rest for the next run
- Audit spreadsheet with per-conversation rows, a run summary, reuse across
  runs, recovery from a deleted sheet, and pruning of its own old rows
- Read-only dry run, asserted to perform no write
- Trigger installation by code at a configurable frequency, which replaces a
  previous trigger instead of stacking duplicates and rejects an unknown
  frequency instead of silently installing nothing
- 67 automated tests against stubbed Google services, plus lint (see [changelog](CHANGELOG.md))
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
| `quality` | `npm run lint` (ESLint 9, flat config) and `npm test` against stubbed Google services on Node.js 22 |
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
- A conversation the owner replied to is kept whole while `keepSent` is on. An
  age-based policy cannot distinguish a reply worth keeping from a reply worth
  dropping, and the project errs towards keeping.
- Each candidate costs one extra Gmail search, so a run handles fewer
  conversations per minute; a large backlog is spread over several runs.
- Conversations in the trash and in spam are left to Gmail's own expiry.
- The exemption label is matched by name, ignoring case. Renaming the label in
  Gmail stops the routine until `Config.gs` is updated, rather than leaving the
  conversations unprotected.
- The audit trail is append-only apart from the action of a pending row, and
  lives in the same Google account as the mailbox it describes; it is not
  tamper-evident.
- There is no undo command: recovery is done through Gmail's trash, within its
  30-day window.

## License

Proprietary, all rights reserved. Viewing and running the code to evaluate the
author's work is permitted; reuse is not. See [LICENSE](LICENSE). Third-party
development tooling keeps its own license: see [NOTICE.md](NOTICE.md).

## Author

Guilherme Lemos de Souza
