/**
 * Gmail retention routine.
 *
 * Moves conversations older than the configured window to the trash, leaving
 * starred conversations and conversations carrying the exemption label
 * untouched. Trashing rather than deleting outright means Gmail keeps the
 * items for 30 days, which acts as a recovery window.
 *
 * Entry points:
 *   dryRun()            Read-only simulation. Run this first.
 *   cleanupOldThreads() Main routine. This is what the trigger calls.
 */

/**
 * Builds the Gmail search query from the current configuration.
 *
 * @return {string} The search query.
 */
function buildQuery() {
  var parts = [
    'older_than:' + CONFIG.retention,
    '-in:trash',
    '-in:spam'
  ];

  if (CONFIG.inboxOnly) {
    parts.push('in:inbox');
  }

  if (CONFIG.keepSent) {
    parts.push('-in:sent');
  }

  if (CONFIG.keepDrafts) {
    parts.push('-in:drafts');
  }

  if (CONFIG.keepStarred) {
    parts.push('-is:starred');
  }

  if (CONFIG.keepImportant) {
    parts.push('-is:important');
  }

  if (CONFIG.keepWithAttachment) {
    parts.push('-has:attachment');
  }

  if (CONFIG.keepLabel) {
    parts.push('-label:' + CONFIG.keepLabel.toLowerCase().replace(/\s+/g, '-'));
  }

  return parts.join(' ');
}

/**
 * Moves every conversation matching the retention query to the trash,
 * recording each one in the audit log beforehand.
 *
 * @return {number} Conversations removed.
 */
function cleanupOldThreads() {
  var query = buildQuery();
  var runTimestamp = new Date();
  var total = 0;

  Logger.log('Query: ' + query);

  var threads = GmailApp.search(query, 0, CONFIG.batchSize);

  while (threads.length > 0) {
    recordThreads(threads, runTimestamp);
    GmailApp.moveThreadsToTrash(threads);
    total += threads.length;

    // Gmail needs a moment to reflect the change before the next search,
    // otherwise the same batch can be returned twice.
    Utilities.sleep(1000);
    threads = GmailApp.search(query, 0, CONFIG.batchSize);
  }

  recordRunSummary(runTimestamp, total, query);
  pruneAuditLog();

  Logger.log('Conversations moved to trash: ' + total);
  return total;
}

/**
 * Read-only simulation. Reports what the cleanup would remove without
 * touching the mailbox or the audit log.
 *
 * @return {number} Conversations that match the retention query.
 */
function dryRun() {
  var query = buildQuery();
  var threads = GmailApp.search(query, 0, 500);

  Logger.log('Query: ' + query);
  Logger.log('Matching conversations (up to 500 shown): ' + threads.length);

  var sample = Math.min(threads.length, 15);

  for (var i = 0; i < sample; i++) {
    Logger.log(
      '- [' +
        Utilities.formatDate(
          threads[i].getLastMessageDate(),
          Session.getScriptTimeZone(),
          'yyyy-MM-dd'
        ) +
        '] ' +
        (threads[i].getFirstMessageSubject() || '(no subject)')
    );
  }

  if (threads.length > sample) {
    Logger.log('... and ' + (threads.length - sample) + ' more.');
  }

  return threads.length;
}

/**
 * Creates the exemption label if it does not exist yet, so conversations can
 * be shielded from the cleanup straight away.
 */
function setupExemptionLabel() {
  if (!CONFIG.keepLabel) {
    Logger.log('No exemption label configured.');
    return;
  }

  if (GmailApp.getUserLabelByName(CONFIG.keepLabel)) {
    Logger.log('Label already exists: ' + CONFIG.keepLabel);
    return;
  }

  GmailApp.createLabel(CONFIG.keepLabel);
  Logger.log('Label created: ' + CONFIG.keepLabel);
}

/**
 * Installs the trigger for the cleanup routine at the configured frequency,
 * replacing any trigger previously installed by this script.
 *
 * Run this once. From then on the routine runs unattended and the mailbox
 * needs no further manual action.
 */
function installTrigger() {
  removeTriggers();

  var builder = ScriptApp.newTrigger('cleanupOldThreads').timeBased();

  switch (CONFIG.schedule) {
    case 'monthly':
      // Apps Script has no "every month" clause; day 1 of each month is the
      // closest equivalent a time-based trigger can express.
      builder.onMonthDay(1).atHour(3);
      break;
    case 'weekly':
      builder.onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(3);
      break;
    case 'daily':
      builder.everyDays(1).atHour(3);
      break;
    default:
      throw new Error(
        'CONFIG.schedule must be daily, weekly or monthly, got: ' +
          CONFIG.schedule
      );
  }

  builder.create();
  Logger.log(
    'Trigger installed for cleanupOldThreads: ' +
      CONFIG.schedule +
      ', around 03:00.'
  );
}

/**
 * Removes every trigger this script installed, which stops the automation
 * without deleting the project.
 *
 * @return {number} Triggers removed.
 */
function removeTriggers() {
  var triggers = ScriptApp.getProjectTriggers();
  var removed = 0;

  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'cleanupOldThreads') {
      ScriptApp.deleteTrigger(triggers[i]);
      removed++;
    }
  }

  if (removed > 0) {
    Logger.log('Triggers removed: ' + removed);
  }

  return removed;
}
