/**
 * A run must always end, inside the Apps Script execution limit, even when
 * Gmail keeps returning a conversation that was already handled.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, makeThread, gmailMatches } from './harness.mjs';

/**
 * A search that fails the test instead of letting a runaway loop hang it.
 * The limit counts every search, including the per-conversation exemption
 * check.
 */
function boundedSearch(threads, limit) {
  let calls = 0;
  return (query, start, max) => {
    calls += 1;
    if (calls > limit) {
      throw new Error('runaway loop: more than ' + limit + ' searches');
    }
    return threads.filter((t) => gmailMatches(query, t)).slice(start, start + max);
  };
}

test('a conversation Gmail keeps returning is handled once and the run ends', () => {
  const threads = [makeThread({ id: 'a' }), makeThread({ id: 'b' })];
  const trashCalls = [];
  const { sandbox, state } = load({
    threads,
    gmail: {
      search: boundedSearch(threads, 50),
      // Trash that Gmail has not reflected yet: the conversations stay in
      // the search results.
      moveThreadsToTrash: (batch) => {
        trashCalls.push(Array.from(batch, (t) => t.getId()));
      }
    }
  });

  const total = sandbox.cleanupOldThreads();

  assert.equal(total, 2);
  assert.deepEqual(trashCalls, [['a', 'b']]);
  assert.equal(state.appended.filter((r) => r[1] === 'a').length, 1);
});

test('the run stops at the time budget and leaves the rest for the next run', () => {
  const threads = Array.from({ length: 250 }, (_, i) =>
    makeThread({ id: 'thread-' + i })
  );
  const { sandbox, state } = load({
    threads,
    // One batch: a search for it, one exemption check per conversation, and
    // nothing more once the budget is spent.
    gmail: { search: boundedSearch(threads, 150) }
  });

  sandbox.CONFIG.batchSize = 100;
  sandbox.CONFIG.maxRunMinutes = 0;
  const total = sandbox.cleanupOldThreads();

  assert.equal(total, 100);
  assert.equal(state.trashed.length, 100);

  const summary = state.appended.find((r) => r[7] === 'Summary');
  assert.ok(summary, 'a run stopped by the budget still writes its summary');
  assert.match(summary[2], /time budget/);
});

test('a batch size the trash call cannot take stops the run before any write', () => {
  for (const batchSize of [0, 101, 500, 2.5, '100']) {
    const { sandbox, state } = load({ threads: [makeThread({ id: 'a' })] });

    sandbox.CONFIG.batchSize = batchSize;

    assert.throws(() => sandbox.cleanupOldThreads(), /batchSize/);
    assert.deepEqual(state.appended, [], 'batchSize ' + batchSize);
    assert.deepEqual(state.trashed, [], 'batchSize ' + batchSize);
  }
});

test('an invalid time budget stops the run before any write', () => {
  const { sandbox, state } = load({ threads: [makeThread({ id: 'a' })] });

  sandbox.CONFIG.maxRunMinutes = -1;

  assert.throws(() => sandbox.cleanupOldThreads(), /maxRunMinutes/);
  assert.deepEqual(state.trashed, []);
});

test('a run removes no more than the removal cap and writes no row past it', () => {
  const threads = Array.from({ length: 250 }, (_, i) =>
    makeThread({ id: 'thread-' + i })
  );
  const { sandbox, state } = load({ threads });

  sandbox.CONFIG.batchSize = 100;
  sandbox.CONFIG.maxRemovalsPerRun = 150;
  const total = sandbox.cleanupOldThreads();

  assert.equal(total, 150);
  assert.equal(state.trashed.length, 150);
  assert.equal(state.appended.filter((r) => r[7] === 'Moved to trash').length, 150);
  assert.equal(state.appended.filter((r) => r[7] === 'Pending trash').length, 0);

  const summary = state.appended.find((r) => r[7] === 'Summary');
  assert.match(summary[2], /removal limit/);
});

test('an invalid removal cap stops the run before any write', () => {
  for (const cap of [0, -1, 2.5, '200', undefined]) {
    const { sandbox, state } = load({ threads: [makeThread({ id: 'a' })] });

    sandbox.CONFIG.maxRemovalsPerRun = cap;

    assert.throws(() => sandbox.cleanupOldThreads(), /maxRemovalsPerRun/);
    assert.deepEqual(state.appended, [], 'cap ' + cap);
    assert.deepEqual(state.trashed, [], 'cap ' + cap);
  }
});
