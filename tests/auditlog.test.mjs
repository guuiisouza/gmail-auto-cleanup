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
