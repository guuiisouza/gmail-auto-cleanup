/**
 * Gmail evaluates a search against individual messages and returns the whole
 * conversation when any one message matches, while moveThreadsToTrash removes
 * every message of it. These tests pin down that an exemption held by a single
 * message protects the whole conversation.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, makeThread, daysAgo } from './harness.mjs';

const OLD = daysAgo(400);

function received(date = OLD) {
  return { date, inbox: true };
}

test('a conversation with a recent reply is kept', () => {
  const thread = makeThread({
    id: 'a',
    messages: [received(), { date: daysAgo(2), inbox: true }]
  });
  const { sandbox, state } = load({ threads: [thread] });

  sandbox.cleanupOldThreads();

  assert.deepEqual(state.trashed, []);
});

test('a conversation the owner replied to is kept, with the reply', () => {
  const thread = makeThread({
    id: 'a',
    messages: [received(), { date: daysAgo(390), sent: true }]
  });
  const { sandbox, state } = load({ threads: [thread] });

  sandbox.cleanupOldThreads();

  assert.deepEqual(state.trashed, []);
});

test('an old conversation holding a sent message is a candidate kept as protected', () => {
  const thread = makeThread({
    id: 'a',
    messages: [received(), { date: daysAgo(390), sent: true }]
  });
  const { sandbox } = load({ threads: [thread] });

  const candidates = sandbox.GmailApp.search(sandbox.buildQuery(), 0, 500);
  assert.deepEqual(candidates.map((t) => t.getId()), ['a']);

  const reason = sandbox.exemptionReason(
    thread,
    sandbox.retentionCutoff(new Date()),
    sandbox.buildExemptionQuery()
  );
  assert.equal(reason, 'protected message');
});

test('a sent message at either end of the conversation is found by the date range', () => {
  for (const messages of [
    [{ date: new Date('2024-03-10T00:00:00Z'), sent: true }, received(new Date('2024-03-12T12:00:00Z'))],
    [received(new Date('2024-03-10T00:00:00Z')), { date: new Date('2024-03-12T23:59:59Z'), sent: true }]
  ]) {
    const thread = makeThread({ id: 'a', messages });
    const { sandbox } = load({ threads: [thread] });

    const reason = sandbox.exemptionReason(
      thread,
      sandbox.retentionCutoff(new Date()),
      sandbox.buildExemptionQuery()
    );
    assert.equal(reason, 'protected message');
  }
});

test('one starred message protects the whole conversation', () => {
  const thread = makeThread({
    id: 'a',
    messages: [received(), { date: daysAgo(390), starred: true }]
  });
  const { sandbox, state } = load({ threads: [thread] });

  sandbox.cleanupOldThreads();

  assert.deepEqual(state.trashed, []);
});

test('a starred conversation is kept even with keepStarred set to false', () => {
  const thread = makeThread({
    id: 'a',
    messages: [received(), { date: daysAgo(390), starred: true }]
  });
  const { sandbox, state } = load({ threads: [thread] });

  // A leftover setting from an older Config.gs must not turn the star off.
  sandbox.CONFIG.keepStarred = false;
  sandbox.cleanupOldThreads();

  assert.deepEqual(state.trashed, []);
});

test('one important message protects the whole conversation', () => {
  const thread = makeThread({
    id: 'a',
    messages: [received(), { date: daysAgo(390), important: true }]
  });
  const { sandbox, state } = load({ threads: [thread] });

  sandbox.cleanupOldThreads();

  assert.deepEqual(state.trashed, []);
});

test('a draft inside an old conversation protects it', () => {
  const thread = makeThread({
    id: 'a',
    messages: [received(), { date: daysAgo(390), draft: true }]
  });
  const { sandbox, state } = load({ threads: [thread] });

  sandbox.cleanupOldThreads();

  assert.deepEqual(state.trashed, []);
});

test('one message with an attachment protects the conversation when configured', () => {
  const thread = makeThread({
    id: 'a',
    messages: [received(), { date: daysAgo(390), attachment: true }]
  });
  const { sandbox, state } = load({ threads: [thread] });

  sandbox.CONFIG.keepWithAttachment = true;
  sandbox.cleanupOldThreads();

  assert.deepEqual(state.trashed, []);
});

test('an attachment is checked on the conversation itself, not through the search', () => {
  const thread = makeThread({
    id: 'a',
    messages: [received(), { date: daysAgo(390), attachment: true }]
  });
  const { sandbox } = load({ threads: [thread] });

  sandbox.CONFIG.keepWithAttachment = true;

  // No exemption query: only the direct check can see the attachment.
  assert.equal(
    sandbox.exemptionReason(thread, sandbox.retentionCutoff(new Date()), ''),
    'attachment'
  );
});

test('exempt conversations are skipped and the rest is still removed', () => {
  const threads = [
    makeThread({ id: 'keep', messages: [received(), { date: daysAgo(390), sent: true }] }),
    makeThread({ id: 'drop-1' }),
    makeThread({ id: 'drop-2' })
  ];
  const { sandbox, state } = load({ threads });

  const total = sandbox.cleanupOldThreads();

  assert.equal(total, 2);
  assert.deepEqual(state.trashed.sort(), ['drop-1', 'drop-2']);
});

test('the dry run applies the same per-conversation checks', () => {
  const threads = [
    makeThread({ id: 'keep', messages: [received(), { date: daysAgo(1), inbox: true }] }),
    makeThread({ id: 'drop' })
  ];
  const { sandbox, state } = load({ threads });

  assert.equal(sandbox.dryRun(), 1);
  assert.deepEqual(state.trashed, []);
});

test('an invalid retention window stops the run before anything is removed', () => {
  const { sandbox, state } = load({ threads: [makeThread({ id: 'a' })] });

  sandbox.CONFIG.retention = '6 months';

  assert.throws(() => sandbox.cleanupOldThreads(), /retention/);
  assert.deepEqual(state.trashed, []);
});
