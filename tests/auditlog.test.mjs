import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, makeThread } from './harness.mjs';

test('the audit spreadsheet is created once and reused afterwards', () => {
  const { sandbox, state } = load({ threads: [makeThread({ id: 'a' })] });

  sandbox.getAuditSheet();
  sandbox.getAuditSheet();

  assert.equal(state.createdSpreadsheets.length, 1);
  assert.equal(state.properties.AUDIT_LOG_ID, 'sheet-id');
});

test('an existing spreadsheet id is reused instead of creating a new one', () => {
  const { sandbox, state } = load({ properties: { AUDIT_LOG_ID: 'sheet-id' } });

  sandbox.getAuditSheet();

  assert.deepEqual(state.createdSpreadsheets, []);
});

test('a deleted spreadsheet is replaced instead of breaking the run', () => {
  const { sandbox, state } = load({ properties: { AUDIT_LOG_ID: 'gone' } });

  sandbox.getAuditSheet();

  assert.equal(state.createdSpreadsheets.length, 1);
  assert.equal(state.properties.AUDIT_LOG_ID, 'sheet-id');
});

test('the header row is written on first use', () => {
  const { sandbox, state } = load();

  sandbox.getAuditSheet();

  assert.deepEqual(state.appended[0], sandbox.LOG_HEADERS);
});

test('rows are written before the trash call, marked as pending', () => {
  let actionsAtTrashTime = null;
  const { sandbox, state } = load({
    threads: [makeThread({ id: 'a' }), makeThread({ id: 'b' })],
    gmail: {
      moveThreadsToTrash: (batch) => {
        actionsAtTrashTime = state.appended.slice(1).map((r) => [r[1], r[7]]);
        batch.forEach((t) => {
          t._trashed = true;
        });
      }
    }
  });

  sandbox.cleanupOldThreads();

  assert.deepEqual(actionsAtTrashTime, [
    ['a', 'Pending trash'],
    ['b', 'Pending trash']
  ]);
});

test('a failed trash call leaves the rows pending instead of claiming removal', () => {
  const { sandbox, state } = load({
    threads: [makeThread({ id: 'a' })],
    gmail: {
      moveThreadsToTrash: () => {
        throw new Error('Service invoked too many times');
      }
    }
  });

  assert.throws(() => sandbox.cleanupOldThreads(), /too many times/);
  assert.equal(state.logs.at(-1), 'Moving batch to trash');
  assert.equal(state.appended.some((row) => row[7] === 'Summary'), false);

  const row = state.appended.find((r) => r[1] === 'a');
  assert.equal(row[7], 'Pending trash');
});

test('rows are marked as moved once the trash call succeeds', () => {
  const { sandbox, state } = load({
    threads: [makeThread({ id: 'a' }), makeThread({ id: 'b' })]
  });

  sandbox.cleanupOldThreads();

  const actions = state.appended
    .filter((r) => r[1] === 'a' || r[1] === 'b')
    .map((r) => r[7]);
  assert.deepEqual(actions, ['Moved to trash', 'Moved to trash']);
});

test('pruning removes expired rows and keeps every row still in retention', () => {
  const { sandbox, state, sandboxDate } = load();
  const old = sandboxDate(Date.now() - 400 * 24 * 60 * 60 * 1000);
  const recent = sandboxDate(Date.now());

  sandbox.getAuditSheet();
  state.appended.push([old, 'x'], [old, 'y'], [recent, 'z'], [old, 'w']);
  sandbox.CONFIG.auditLogRetentionDays = 365;
  sandbox.pruneAuditLog();

  assert.deepEqual(
    state.appended.slice(1).map((r) => r[1]),
    ['z', 'w']
  );
});
