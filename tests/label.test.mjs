/**
 * The exemption label must fail closed: a label the search cannot match, or a
 * label that no longer exists, has to stop the run rather than leave every
 * labelled conversation unprotected.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, makeThread } from './harness.mjs';

test('a label name with stray whitespace still protects its conversations', () => {
  const threads = [makeThread({ id: 'a', labels: ['Guardar'] })];
  const { sandbox, state } = load({ threads, labels: ['Guardar'] });

  sandbox.CONFIG.keepLabel = 'Guardar ';
  sandbox.cleanupOldThreads();

  assert.deepEqual(state.trashed, []);
});

test('a nested label protects its conversations', () => {
  const threads = [makeThread({ id: 'a', labels: ['Arquivo/Contratos'] })];
  const { sandbox, state } = load({ threads, labels: ['Arquivo/Contratos'] });

  sandbox.CONFIG.keepLabel = 'Arquivo/Contratos';
  sandbox.cleanupOldThreads();

  assert.deepEqual(state.trashed, []);
});

test('the label is matched regardless of case', () => {
  const threads = [makeThread({ id: 'a', labels: ['Guardar'] })];
  const { sandbox, state } = load({ threads, labels: ['Guardar'] });

  sandbox.CONFIG.keepLabel = 'GUARDAR';
  sandbox.cleanupOldThreads();

  assert.deepEqual(state.trashed, []);
});

test('a missing or renamed exemption label stops the run before anything is removed', () => {
  const threads = [
    makeThread({ id: 'a', labels: ['Keep'] }),
    makeThread({ id: 'b' })
  ];
  const { sandbox, state } = load({ threads, labels: ['Keep'] });

  assert.throws(() => sandbox.cleanupOldThreads(), /Guardar/);
  assert.deepEqual(state.trashed, []);
  assert.deepEqual(state.appended, []);
});

test('the dry run refuses a missing exemption label too', () => {
  const { sandbox } = load({ threads: [makeThread({ id: 'a' })], labels: [] });

  assert.throws(() => sandbox.dryRun(), /Guardar/);
});

test('an empty exemption label stops the run before anything is removed', () => {
  const { sandbox, state } = load({ threads: [makeThread({ id: 'a' })] });

  sandbox.CONFIG.keepLabel = ' ';

  assert.throws(() => sandbox.cleanupOldThreads(), /keepLabel/);
  assert.throws(() => sandbox.dryRun(), /keepLabel/);
  assert.deepEqual(state.trashed, []);
  assert.deepEqual(state.appended, []);
});
