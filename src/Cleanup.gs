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
 *
 * Gmail evaluates a search against individual messages and returns the whole
 * conversation as soon as one message matches, while moveThreadsToTrash
 * removes every message of it. The search query therefore only proposes
 * candidates: each one is checked again as a whole conversation before it is
 * removed, and any doubt keeps it.
 */

// Largest result page GmailApp.search returns. A limit of the API, not a
// policy parameter.
var GMAIL_SEARCH_MAX = 500;

/**
 * Builds the Gmail search query from the current configuration.
 *
 * The query selects candidates only. See exemptionReason() for the check
 * that decides whether a candidate is removed.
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
 * Returns the moment the retention window starts: a conversation whose last
 * message is older than this is in scope.
 *
 * @param {Date} now Reference time.
 * @return {Date} The cutoff.
 */
function retentionCutoff(now) {
  var match = /^([1-9]\d*)([dmy])$/.exec(String(CONFIG.retention));

  if (!match) {
    throw new Error(
      'CONFIG.retention must be a number followed by d, m or y, such as ' +
        '30d, 6m or 1y, got: ' +
        CONFIG.retention
    );
  }

  var amount = Number(match[1]);
  var cutoff = new Date(now.getTime());

  if (match[2] === 'd') {
    cutoff.setDate(cutoff.getDate() - amount);
  } else if (match[2] === 'm') {
    cutoff.setMonth(cutoff.getMonth() - amount);
  } else {
    cutoff.setFullYear(cutoff.getFullYear() - amount);
  }

  return cutoff;
}

/**
 * Builds a query that matches any message the policy protects, as one OR
 * group. Unlike the negated terms of buildQuery(), a positive match on a
 * single message is exactly what an exemption means.
 *
 * @return {string} The OR group, or an empty string when nothing is exempt.
 */
function buildExemptionQuery() {
  var terms = [];

  if (CONFIG.keepSent) {
    terms.push('in:sent');
  }

  if (CONFIG.keepDrafts) {
    terms.push('in:drafts');
  }

  if (CONFIG.keepStarred) {
    terms.push('is:starred');
  }

  if (CONFIG.keepImportant) {
    terms.push('is:important');
  }

  if (CONFIG.keepWithAttachment) {
    terms.push('has:attachment');
  }

  if (CONFIG.keepLabel) {
    terms.push('label:' + CONFIG.keepLabel.toLowerCase().replace(/\s+/g, '-'));
  }

  return terms.length > 0 ? '{' + terms.join(' ') + '}' : '';
}

/**
 * Decides whether a candidate conversation must be kept, looking at the
 * conversation as a whole rather than at the message that matched the search.
 *
 * @param {GmailThread} thread Candidate returned by the retention query.
 * @param {Date} cutoff Start of the retention window.
 * @param {string} exemptionQuery Result of buildExemptionQuery().
 * @return {string} Why the conversation is kept, or '' if it may be removed.
 */
function exemptionReason(thread, cutoff, exemptionQuery) {
  if (thread.getLastMessageDate() >= cutoff) {
    return 'recent message';
  }

  if (CONFIG.keepStarred && thread.hasStarredMessages()) {
    return 'starred';
  }

  if (CONFIG.keepImportant && thread.isImportant()) {
    return 'important';
  }

  var messages = thread.getMessages();

  for (var i = 0; i < messages.length; i++) {
    if (CONFIG.keepDrafts && messages[i].isDraft()) {
      return 'draft';
    }
    if (CONFIG.keepStarred && messages[i].isStarred()) {
      return 'starred';
    }
  }

  if (!exemptionQuery) {
    return '';
  }

  // GmailApp exposes no "sent" flag on a message, so Gmail itself is asked
  // whether this conversation holds any protected message. The search is
  // narrowed to the conversation's own dates, padded by a day either side.
  var first = messages[0].getDate().getTime();
  var last = thread.getLastMessageDate().getTime();

  for (var j = 1; j < messages.length; j++) {
    first = Math.min(first, messages[j].getDate().getTime());
  }

  var day = 24 * 60 * 60;
  var query =
    exemptionQuery +
    ' after:' +
    (Math.floor(first / 1000) - day) +
    ' before:' +
    (Math.ceil(last / 1000) + day);
  var matches = GmailApp.search(query, 0, GMAIL_SEARCH_MAX);
  var id = thread.getId();

  for (var k = 0; k < matches.length; k++) {
    if (matches[k].getId() === id) {
      return 'protected message';
    }
  }

  // A full page means the answer may sit beyond it. Keep rather than guess.
  if (matches.length === GMAIL_SEARCH_MAX) {
    return 'exemption check inconclusive';
  }

  return '';
}

/**
 * Splits a batch of candidates into conversations to remove and conversations
 * to keep.
 *
 * @param {GmailThread[]} threads Candidates.
 * @param {Date} cutoff Start of the retention window.
 * @param {string} exemptionQuery Result of buildExemptionQuery().
 * @return {{remove: GmailThread[], kept: Object[]}} The split.
 */
function selectThreads(threads, cutoff, exemptionQuery) {
  var remove = [];
  var kept = [];

  for (var i = 0; i < threads.length; i++) {
    var reason = exemptionReason(threads[i], cutoff, exemptionQuery);
    if (reason) {
      kept.push({ thread: threads[i], reason: reason });
    } else {
      remove.push(threads[i]);
    }
  }

  return { remove: remove, kept: kept };
}

/**
 * Moves every conversation matching the retention policy to the trash,
 * recording each one in the audit log beforehand.
 *
 * @return {number} Conversations removed.
 */
function cleanupOldThreads() {
  var runTimestamp = new Date();
  var cutoff = retentionCutoff(runTimestamp);
  var query = buildQuery();
  var exemptionQuery = buildExemptionQuery();
  var total = 0;
  var kept = 0;

  Logger.log('Query: ' + query);

  // Kept conversations still match the query, so the search pages past them;
  // removed ones drop out of the results on their own.
  var threads = GmailApp.search(query, kept, CONFIG.batchSize);

  while (threads.length > 0) {
    var selection = selectThreads(threads, cutoff, exemptionQuery);
    kept += selection.kept.length;

    if (selection.remove.length > 0) {
      recordThreads(selection.remove, runTimestamp);
      GmailApp.moveThreadsToTrash(selection.remove);
      total += selection.remove.length;

      // Gmail needs a moment to reflect the change before the next search,
      // otherwise the same batch can be returned twice.
      Utilities.sleep(1000);
    }

    threads = GmailApp.search(query, kept, CONFIG.batchSize);
  }

  Logger.log('Conversations kept after the per-conversation check: ' + kept);
  recordRunSummary(runTimestamp, total, query);
  pruneAuditLog();

  Logger.log('Conversations moved to trash: ' + total);
  return total;
}

/**
 * Read-only simulation. Reports what the cleanup would remove without
 * touching the mailbox or the audit log.
 *
 * Only the first page of candidates is examined, so on a large mailbox the
 * figure is a lower bound.
 *
 * @return {number} Conversations the cleanup would remove, among those examined.
 */
function dryRun() {
  var cutoff = retentionCutoff(new Date());
  var query = buildQuery();
  var candidates = GmailApp.search(query, 0, GMAIL_SEARCH_MAX);
  var selection = selectThreads(candidates, cutoff, buildExemptionQuery());
  var threads = selection.remove;

  Logger.log('Query: ' + query);
  Logger.log(
    'Candidates examined (at most ' + GMAIL_SEARCH_MAX + '): ' + candidates.length
  );
  Logger.log('Kept by the per-conversation check: ' + selection.kept.length);

  for (var k = 0; k < Math.min(selection.kept.length, 15); k++) {
    Logger.log(
      '  kept (' +
        selection.kept[k].reason +
        '): ' +
        (selection.kept[k].thread.getFirstMessageSubject() || '(no subject)')
    );
  }

  Logger.log('Would be removed: ' + threads.length);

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
