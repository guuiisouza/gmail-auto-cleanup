/**
 * Audit trail for the retention routine.
 *
 * Every conversation the cleanup removes is recorded in a spreadsheet before
 * it is moved to the trash, so the outcome of each run can be reviewed and
 * reconciled after the fact. The spreadsheet id is kept in script properties,
 * which means the same sheet is reused across runs.
 */

var LOG_HEADERS = [
  'Run timestamp',
  'Thread id',
  'Subject',
  'From',
  'Last message date',
  'Messages',
  'Labels',
  'Action'
];

// A row is written as pending before the trash call and switched to moved
// once that call returns, so the log never claims a removal that did not
// happen. A row left pending means the run stopped in between: check the
// conversation in Gmail, and the next run will pick it up again if needed.
var ACTION_PENDING = 'Pending trash';
var ACTION_TRASHED = 'Moved to trash';

/**
 * Returns the audit sheet, creating the spreadsheet on first use.
 *
 * @return {Sheet} The sheet holding the audit trail.
 */
function getAuditSheet() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('AUDIT_LOG_ID');
  var spreadsheet = null;

  if (id) {
    try {
      spreadsheet = SpreadsheetApp.openById(id);
    } catch {
      // The sheet was deleted or moved out of reach; start a new one.
      Logger.log('Audit log unavailable, creating a new one. Check the audit destination.');
      spreadsheet = null;
    }
  }

  if (!spreadsheet) {
    spreadsheet = SpreadsheetApp.create(CONFIG.auditLogName);
    props.setProperty('AUDIT_LOG_ID', spreadsheet.getId());
  }

  var sheet = spreadsheet.getSheets()[0];

  if (sheet.getLastRow() === 0) {
    sheet.appendRow(LOG_HEADERS);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, LOG_HEADERS.length).setFontWeight('bold');
  }

  return sheet;
}

/**
 * Appends one row per conversation to the audit trail, marked as pending.
 *
 * @param {GmailThread[]} threads Conversations about to be removed.
 * @param {Date} runTimestamp Start time of the current run.
 * @return {Object} Where the rows were written, for markTrashed(), or null
 *     when nothing was written.
 */
function recordThreads(threads, runTimestamp) {
  if (!CONFIG.auditLog || threads.length === 0) {
    return null;
  }

  var sheet = getAuditSheet();
  var rows = [];

  for (var i = 0; i < threads.length; i++) {
    var thread = threads[i];
    var messages = thread.getMessages();
    var sender = messages.length > 0 ? messages[0].getFrom() : '';
    var labels = thread.getLabels().map(function (label) {
      return label.getName();
    });

    rows.push([
      runTimestamp,
      thread.getId(),
      thread.getFirstMessageSubject() || '(no subject)',
      sender,
      thread.getLastMessageDate(),
      thread.getMessageCount(),
      labels.join(', '),
      ACTION_PENDING
    ]);
  }

  var firstRow = sheet.getLastRow() + 1;

  sheet
    .getRange(firstRow, 1, rows.length, LOG_HEADERS.length)
    .setValues(rows);

  return { sheet: sheet, firstRow: firstRow, count: rows.length };
}

/**
 * Marks the rows written by recordThreads() as moved to the trash. Call it
 * only after the trash call has returned.
 *
 * @param {Object} written Result of recordThreads().
 */
function markTrashed(written) {
  if (!written) {
    return;
  }

  var actions = [];

  for (var i = 0; i < written.count; i++) {
    actions.push([ACTION_TRASHED]);
  }

  written.sheet
    .getRange(written.firstRow, LOG_HEADERS.length, written.count, 1)
    .setValues(actions);
}

/**
 * Appends a summary row describing the outcome of a run.
 *
 * @param {Date} runTimestamp Start time of the run.
 * @param {number} total Conversations removed.
 * @param {string} query Search query used.
 * @param {string} stoppedAt The run limit that ended the run, such as
 *     'time budget', or '' when the run finished.
 * @param {boolean} triggered Whether an installable trigger supplied the event.
 */
function recordRunSummary(runTimestamp, total, query, stoppedAt, triggered) {
  if (!CONFIG.auditLog) {
    return;
  }

  var outcome = stoppedAt
    ? 'Run stopped at its ' + stoppedAt + ', rest left for the next run: '
    : 'Run finished: ';

  getAuditSheet().appendRow([
    runTimestamp,
    '',
    outcome +
      total +
      ' conversation(s) removed, script version ' +
      SCRIPT_VERSION +
      (triggered ? ' via trigger' : ' via manual call'),
    '',
    new Date(),
    '',
    query,
    'Summary'
  ]);
}

/**
 * Removes audit rows older than the configured retention, so the sheet does
 * not grow without bound.
 */
function pruneAuditLog() {
  if (!CONFIG.auditLog || CONFIG.auditLogRetentionDays <= 0) {
    return;
  }

  var sheet = getAuditSheet();
  var lastRow = sheet.getLastRow();

  if (lastRow < 2) {
    return;
  }

  var cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - CONFIG.auditLogRetentionDays);

  var timestamps = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  var stale = 0;

  // Rows are appended chronologically, so the expired ones sit at the top.
  for (var i = 0; i < timestamps.length; i++) {
    var value = timestamps[i][0];
    if (value instanceof Date && value < cutoff) {
      stale++;
    } else {
      break;
    }
  }

  if (stale > 0) {
    sheet.deleteRows(2, stale);
    Logger.log('Audit log: pruned ' + stale + ' expired row(s).');
  }
}

/**
 * Logs the audit spreadsheet url, for convenience after the first run.
 */
function showAuditLogUrl() {
  var id = PropertiesService.getScriptProperties().getProperty('AUDIT_LOG_ID');

  if (!id) {
    Logger.log('No audit log has been created yet. Run the cleanup first.');
    return;
  }

  Logger.log(SpreadsheetApp.openById(id).getUrl());
}
