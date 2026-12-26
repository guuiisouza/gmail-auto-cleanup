import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load, makeThread } from './harness.mjs';

test('a triggered run with no matches records its origin without the trigger ID', () => {
  const { sandbox, state } = load();
  sandbox.cleanupOldThreads({ triggerUid: 'private-trigger' });
  const summary = state.appended.find((row) => row[7] === 'Summary');
  assert.match(summary[2], /0 conversation.* via trigger$/);
  assert.doesNotMatch(JSON.stringify([state.logs, state.appended]), /private-trigger/);
});

test('a manual run cannot refresh the trigger summary marker', () => {
  const { sandbox, state } = load();
  sandbox.cleanupOldThreads();
  assert.match(state.appended.at(-1)[2], / via manual call$/);
});

test('a failed triggered search leaves a start log and no summary', () => {
  const { sandbox, state } = load({
    gmail: { search: () => { throw new Error('Search failed'); } }
  });
  assert.throws(() => sandbox.cleanupOldThreads({ triggerUid: 'test' }), /Search failed/);
  assert.ok(state.logs.includes('Cleanup started via trigger'));
  assert.deepEqual(state.appended, []);
  assert.deepEqual(state.trashed, []);
});

test('later runs catch up on old mail without bypassing the cap or exemptions', () => {
  const { sandbox, state } = load({ threads: [
    makeThread({ id: 'old-a' }),
    makeThread({ id: 'protected', labels: ['Guardar'] }),
    makeThread({ id: 'old-b' }),
    makeThread({ id: 'recent', date: new Date() })
  ] });
  sandbox.CONFIG.maxRemovalsPerRun = 1;
  assert.equal(sandbox.cleanupOldThreads(), 1);
  assert.equal(sandbox.cleanupOldThreads(), 1);
  assert.equal(sandbox.cleanupOldThreads(), 0);
  assert.deepEqual(state.trashed, ['old-a', 'old-b']);
});

test('every matching conversation is moved to the trash', () => {
  const threads = [
    makeThread({ id: 'a' }),
    makeThread({ id: 'b' }),
    makeThread({ id: 'c' })
  ];
  const { sandbox, state } = load({ threads });

  const total = sandbox.cleanupOldThreads();

  assert.equal(total, 3);
  assert.deepEqual(state.trashed, ['a', 'b', 'c']);
});

test('conversations are processed in batches until none are left', () => {
  const threads = Array.from({ length: 250 }, (_, i) =>
    makeThread({ id: 'thread-' + i })
  );
  const { sandbox, state } = load({ threads });

  sandbox.CONFIG.batchSize = 100;
  sandbox.CONFIG.maxRemovalsPerRun = 1000;
  const total = sandbox.cleanupOldThreads();

  assert.equal(total, 250);
  assert.equal(state.trashed.length, 250);
});

test('an empty mailbox is a no-op', () => {
  const { sandbox, state } = load({ threads: [] });

  assert.equal(sandbox.cleanupOldThreads(), 0);
  assert.deepEqual(state.trashed, []);
});

test('each removed conversation is recorded before it is trashed', () => {
  const threads = [
    makeThread({
      id: 'a',
      subject: 'Invoice',
      from: 'billing@example.com',
      labels: ['Finance']
    })
  ];
  const { sandbox, state } = load({ threads });

  sandbox.CONFIG.auditLog = true;
  sandbox.cleanupOldThreads();

  const row = state.appended.find((r) => r[1] === 'a');
  assert.ok(row, 'the conversation should appear in the audit log');
  assert.equal(row[2], 'Invoice');
  assert.equal(row[3], 'billing@example.com');
  assert.equal(row[6], 'Finance');
  assert.equal(row[7], 'Moved to trash');
});

test('a conversation with no subject is still recorded', () => {
  const threads = [makeThread({ id: 'a', subject: '' })];
  const { sandbox, state } = load({ threads });

  sandbox.cleanupOldThreads();

  const row = state.appended.find((r) => r[1] === 'a');
  assert.equal(row[2], '(no subject)');
});

test('the run summary reports the total and the query used', () => {
  const threads = [makeThread({ id: 'a' }), makeThread({ id: 'b' })];
  const { sandbox, state } = load({ threads });

  sandbox.cleanupOldThreads();

  const summary = state.appended.find((r) => r[7] === 'Summary');
  assert.ok(summary, 'a summary row should be written');
  assert.match(summary[2], /2 conversation\(s\) removed/);
  assert.match(summary[6], /older_than:/);
});

test('disabling the audit log writes nothing to the spreadsheet', () => {
  const threads = [makeThread({ id: 'a' })];
  const { sandbox, state } = load({ threads });

  sandbox.CONFIG.auditLog = false;
  sandbox.cleanupOldThreads();

  assert.deepEqual(state.appended, []);
  assert.deepEqual(state.createdSpreadsheets, []);
  assert.deepEqual(state.trashed, ['a']);
});

test('the dry run reports matches without touching the mailbox', () => {
  const threads = [makeThread({ id: 'a' }), makeThread({ id: 'b' })];
  const { sandbox, state } = load({ threads });

  const found = sandbox.dryRun();

  assert.equal(found, 2);
  assert.deepEqual(state.trashed, []);
  assert.deepEqual(state.appended, []);
});

test('the script version is logged first and recorded in the summary', () => {
  const { version } = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8')
  );

  const run = load({ threads: [makeThread({ id: 'a' })] });
  assert.equal(run.sandbox.SCRIPT_VERSION, version);
  run.sandbox.cleanupOldThreads();
  assert.equal(run.state.logs[0], 'gmail-auto-cleanup ' + version);
  const summary = run.state.appended.find((r) => r[7] === 'Summary');
  assert.ok(summary[2].includes('script version ' + version), summary[2]);

  const dry = load({ threads: [makeThread({ id: 'a' })] });
  dry.sandbox.dryRun();
  assert.equal(dry.state.logs[0], 'gmail-auto-cleanup ' + version);
});
