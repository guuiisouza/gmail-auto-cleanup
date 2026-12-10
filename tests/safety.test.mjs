/**
 * Guards on the properties that make the routine safe to run unattended.
 * These fail if a future change weakens them.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load, makeThread } from './harness.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

function sources() {
  return readdirSync(SRC)
    .filter((f) => f.endsWith('.gs'))
    .map((f) => readFileSync(join(SRC, f), 'utf8'))
    .join('\n');
}

test('nothing is deleted permanently: only the trash is used', () => {
  const code = sources();

  assert.match(code, /moveThreadsToTrash/);
  assert.doesNotMatch(code, /deletePermanently|Drive\.Files\.remove/);
});

test('the routine never sends mail', () => {
  assert.doesNotMatch(sources(), /sendEmail|createDraft|GmailApp\.send/);
});

test('the routine makes no external request', () => {
  assert.doesNotMatch(sources(), /UrlFetchApp/);
});

test('the dry run performs no write of any kind', () => {
  const { sandbox, state } = load({
    threads: Array.from({ length: 10 }, (_, i) => makeThread({ id: 'n' + i }))
  });

  sandbox.dryRun();

  assert.deepEqual(state.trashed, []);
  assert.deepEqual(state.appended, []);
  assert.deepEqual(state.createdSpreadsheets, []);
  assert.deepEqual(state.triggers, []);
});

test('the declared OAuth scopes stay minimal', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../appsscript.json', import.meta.url), 'utf8')
  );

  assert.deepEqual(manifest.oauthScopes.sort(), [
    'https://www.googleapis.com/auth/gmail.modify',
    'https://www.googleapis.com/auth/script.scriptapp',
    'https://www.googleapis.com/auth/spreadsheets'
  ]);
});

test('installing the trigger replaces the previous one instead of stacking', () => {
  const { sandbox, state } = load();

  sandbox.installTrigger();
  sandbox.installTrigger();

  assert.equal(state.triggers.length, 1);
  assert.equal(state.triggers[0].getHandlerFunction(), 'cleanupOldThreads');
});

test('the schedule decides the trigger clause', () => {
  for (const [schedule, clause] of [
    ['daily', 'everyDays:1'],
    ['weekly', 'onWeekDay:SUNDAY'],
    ['monthly', 'onMonthDay:1']
  ]) {
    const { sandbox, state } = load();

    sandbox.CONFIG.schedule = schedule;
    sandbox.installTrigger();

    assert.equal(state.triggers.length, 1);
    assert.ok(
      state.triggers[0].clauses.includes(clause),
      schedule + ' should use ' + clause
    );
  }
});

test('an unknown schedule fails loudly instead of installing nothing', () => {
  const { sandbox, state } = load();

  sandbox.CONFIG.schedule = 'every other tuesday';

  assert.throws(() => sandbox.installTrigger(), /daily, weekly or monthly/);
  assert.equal(state.triggers.length, 0);
});

test('removing the triggers stops the automation', () => {
  const { sandbox, state } = load();

  sandbox.installTrigger();
  assert.equal(sandbox.removeTriggers(), 1);
  assert.equal(state.triggers.length, 0);
  assert.equal(sandbox.removeTriggers(), 0);
});

test('the exemption label is created only when it is missing', () => {
  const missing = load({ labels: [] });
  missing.sandbox.setupExemptionLabel();
  assert.equal(missing.state.createdLabel, 'Guardar');

  const existing = load({ labels: ['Guardar'] });
  existing.sandbox.setupExemptionLabel();
  assert.equal(existing.state.createdLabel, undefined);
});

test('the default policy keeps the owner out of scope', () => {
  const { sandbox } = load();
  const query = sandbox.buildQuery();

  // Regression guard. Sent mail and drafts are often the only copy of what
  // the owner wrote, so no default change may bring them into scope.
  assert.match(query, /-in:sent/);
  assert.match(query, /-in:drafts/);
  assert.match(query, /-is:starred/);
  assert.match(query, /-is:important/);
});
