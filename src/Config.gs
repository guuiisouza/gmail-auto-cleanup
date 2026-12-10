/**
 * Configuration for the Gmail retention routine.
 *
 * Everything that may need tuning lives here, so the cleanup logic itself
 * never has to be edited.
 */
var CONFIG = {
  // Retention window, in Gmail search syntax: 30d, 6m, 1y.
  retention: '6m',

  // Conversations the owner took part in are never removed. Sent mail is a
  // record of what the owner said and claimed, and it is frequently the only
  // copy, so it is out of scope by default.
  keepSent: true,

  // Drafts are never removed: an unsent draft is work in progress.
  keepDrafts: true,

  // Starred conversations are always kept. Not configurable: a star is the
  // owner's explicit choice about a message.

  // Conversations Gmail marks as important are never removed. Configurable,
  // because "important" is Gmail's guess rather than the owner's choice.
  keepImportant: true,

  // Conversations carrying an attachment are never removed. Off by default,
  // because most attachments in a personal mailbox are newsletter images, but
  // worth enabling if the mailbox holds documents, receipts or payslips.
  keepWithAttachment: false,

  // Only conversations that reached the inbox are in scope. This excludes
  // sent mail, drafts and chats regardless of the flags above, and is the
  // narrowest setting. Off by default because it also excludes conversations
  // filtered straight into a label.
  inboxOnly: false,

  // Conversations carrying this label are never removed. Required: it cannot
  // be left empty, and a label that does not exist stops the run.
  keepLabel: 'Guardar',

  // How often the trigger runs: 'daily', 'weekly' or 'monthly'.
  //
  // This is the frequency of the run, not the retention window. The window is
  // 'retention' above. A daily run removes the handful of conversations that
  // crossed the window that day; a monthly run removes a month's worth at
  // once. Daily is preferred: the work per run stays small and nothing ever
  // sits past its window.
  schedule: 'daily',

  // Conversations handled per iteration, from 1 to 100: Gmail moves at most
  // 100 conversations to the trash per call.
  batchSize: 100,

  // Time budget of one run, in minutes. No new batch starts after it, and
  // whatever is left is handled by the next run. Apps Script stops an
  // execution at 6 minutes, so the budget leaves room for the last batch and
  // the summary row; 0 handles a single batch per run.
  maxRunMinutes: 4,

  // Most conversations one run may move to the trash. A safety catch against
  // a misconfiguration: whatever is left waits for the next run.
  maxRemovalsPerRun: 200,

  // Write one row per removed conversation to a spreadsheet in Drive.
  auditLog: true,

  // Name of the spreadsheet that holds the audit trail.
  auditLogName: 'Gmail Cleanup Audit Log',

  // Rows older than this are pruned from the audit log. 0 keeps everything.
  auditLogRetentionDays: 365
};
