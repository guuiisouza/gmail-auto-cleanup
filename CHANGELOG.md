# Changelog

## 1.2.0 (unreleased)

- Distinguish installable trigger runs from manual calls in startup logs and
  audit summaries. Log batch stages without including trigger identifiers.
- Omit the underlying spreadsheet open error from the fallback log.
- Document manual reauthorization, scheduled recovery checks, an optional
  Sheets freshness warning and six-month backlog handling. See [#1](https://github.com/guuiisouza/gmail-auto-cleanup/issues/1).
- Expand the offline suite from 63 to 67 tests. OAuth scopes, retention
  safeguards and trigger installation are unchanged.

## 1.1.0

- Record the script version in execution logs and audit summaries.
- Baseline CI passed 63 tests. Earlier README references to 56 were stale.
