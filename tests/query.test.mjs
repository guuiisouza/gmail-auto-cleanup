import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './harness.mjs';

test('query applies the retention window and skips trash and spam', () => {
  const { sandbox } = load();
  const query = sandbox.buildQuery();

  assert.match(query, /older_than:6m/);
  assert.match(query, /-in:trash/);
  assert.match(query, /-in:spam/);
});

test('query always exempts starred conversations', () => {
  const { sandbox } = load();

  assert.match(sandbox.buildQuery(), /-is:starred/);
  assert.match(sandbox.buildExemptionQuery(), /is:starred/);
});

test('query exempts the configured label, normalised for search syntax', () => {
  const { sandbox } = load();

  sandbox.CONFIG.keepLabel = 'Guardar';
  assert.match(sandbox.buildQuery(), /-label:guardar/);

  sandbox.CONFIG.keepLabel = 'Nao Apagar';
  assert.match(sandbox.buildQuery(), /-label:nao-apagar/);

  sandbox.CONFIG.keepLabel = '';
  assert.doesNotMatch(sandbox.buildQuery(), /-label:/);
});

test('retention window is configurable', () => {
  const { sandbox } = load();

  sandbox.CONFIG.retention = '1y';
  assert.match(sandbox.buildQuery(), /older_than:1y/);
});

test('sent mail is out of scope by default', () => {
  const { sandbox } = load();

  assert.equal(sandbox.CONFIG.keepSent, true);
  assert.match(sandbox.buildQuery(), /-in:sent/);
});

test('drafts are out of scope by default', () => {
  const { sandbox } = load();

  assert.equal(sandbox.CONFIG.keepDrafts, true);
  assert.match(sandbox.buildQuery(), /-in:drafts/);
});

test('conversations marked important are out of scope by default', () => {
  const { sandbox } = load();

  assert.equal(sandbox.CONFIG.keepImportant, true);
  assert.match(sandbox.buildQuery(), /-is:important/);
});

test('attachments can be exempted, and are not by default', () => {
  const { sandbox } = load();

  assert.equal(sandbox.CONFIG.keepWithAttachment, false);
  assert.doesNotMatch(sandbox.buildQuery(), /-has:attachment/);

  sandbox.CONFIG.keepWithAttachment = true;
  assert.match(sandbox.buildQuery(), /-has:attachment/);
});

test('inbox-only mode narrows the scope to conversations that were received', () => {
  const { sandbox } = load();

  sandbox.CONFIG.inboxOnly = true;
  assert.match(sandbox.buildQuery(), /in:inbox/);
});

test('the optional exemptions can be turned off, leaving star and label', () => {
  const { sandbox } = load();

  Object.assign(sandbox.CONFIG, {
    keepSent: false,
    keepDrafts: false,
    keepImportant: false,
    keepWithAttachment: false,
    inboxOnly: false
  });

  assert.equal(
    sandbox.buildQuery(),
    'older_than:6m -in:trash -in:spam -is:starred -label:guardar'
  );
});
