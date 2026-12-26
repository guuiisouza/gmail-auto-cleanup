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

// Version of the script, logged first by dryRun() and cleanupOldThreads() and
// recorded in the audit summary, to tell which code Apps Script actually ran.
// Keep it equal to the version in package.json.
var SCRIPT_VERSION = '1.2.0';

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

  parts.push('-is:starred');

  if (CONFIG.keepImportant) {
    parts.push('-is:important');
  }

  if (CONFIG.keepWithAttachment) {
    parts.push('-has:attachment');
  }

  if (exemptionLabelName()) {
    parts.push('-label:' + searchLabelName(exemptionLabelName()));
  }

  return parts.join(' ');
}

/**
 * Returns the configured exemption label, without stray whitespace.
 *
 * @return {string} The label name, or '' when the exemption is disabled.
 */
function exemptionLabelName() {
  return String(CONFIG.keepLabel || '').trim();
}

/**
 * Spells a label name the way Gmail search expects it: lower case, with
 * spaces and the "/" of nested labels written as hyphens.
 *
 * The search term is only a first filter. exemptionReason() also compares the
 * conversation's label names directly, so a name the search fails to match
 * still protects its conversations.
 *
 * @param {string} name Label name.
 * @return {string} The name as a search term value.
 */
function searchLabelName(name) {
  return name.toLowerCase().replace(/[\s/]+/g, '-');
}

/**
 * Finds a user label by name, ignoring case as Gmail does.
 *
 * @param {string} name Label name.
 * @return {GmailLabel} The label, or null.
 */
function findUserLabel(name) {
  var wanted = name.toLowerCase();
  var labels = GmailApp.getUserLabels();

  for (var i = 0; i < labels.length; i++) {
    if (labels[i].getName().toLowerCase() === wanted) {
      return labels[i];
    }
  }

  return null;
}

/**
 * Stops the run when the exemption label is not configured or does not
 * exist. A label that was emptied, renamed or never created would make the
 * exemption silently match nothing, which is the one failure this routine
 * must never have.
 */
function requireExemptionLabel() {
  var name = exemptionLabelName();

  if (!name) {
    throw new Error(
      'CONFIG.keepLabel is empty. The exemption label cannot be turned off. ' +
        'Nothing was removed.'
    );
  }

  if (!findUserLabel(name)) {
    throw new Error(
      'The exemption label "' +
        name +
        '" does not exist, so it cannot protect anything. Nothing was ' +
        'removed. Run setupExemptionLabel(), or set CONFIG.keepLabel to the ' +
        "label's current name."
    );
  }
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

  terms.push('is:starred');

  if (CONFIG.keepImportant) {
    terms.push('is:important');
  }

  if (CONFIG.keepWithAttachment) {
    terms.push('has:attachment');
  }

  if (exemptionLabelName()) {
    terms.push('label:' + searchLabelName(exemptionLabelName()));
  }

  return terms.length > 0 ? '{' + terms.join(' ') + '}' : '';
}

/**
 * Formats a date the way Gmail search expects it in after: and before:.
 *
 * @param {Date} date The date.
 * @return {string} The date as YYYY/MM/DD, in the script's time zone.
 */
function searchDate(date) {
  return Utilities.formatDate(date, Session.getScriptTimeZone(), 'yyyy/MM/dd');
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

  // Stars and the exemption label are the owner's explicit choice about a
  // message, so no configuration turns them off.
  if (thread.hasStarredMessages()) {
    return 'starred';
  }

  if (CONFIG.keepImportant && thread.isImportant()) {
    return 'important';
  }

  var label = exemptionLabelName().toLowerCase();
  var labels = thread.getLabels();

  for (var m = 0; m < labels.length; m++) {
    if (labels[m].getName().trim().toLowerCase() === label) {
      return 'exemption label';
    }
  }

  var messages = thread.getMessages();

  for (var i = 0; i < messages.length; i++) {
    if (CONFIG.keepDrafts && messages[i].isDraft()) {
      return 'draft';
    }
    if (messages[i].isStarred()) {
      return 'starred';
    }
    if (CONFIG.keepWithAttachment && messages[i].getAttachments().length > 0) {
      return 'attachment';
    }
  }

  if (!exemptionQuery) {
    return '';
  }

  // GmailApp exposes no "sent" flag on a message, so Gmail itself is asked
  // whether this conversation holds any protected message. The search is
  // narrowed to the conversation's own dates, padded by a day either side.
  // Gmail matches nothing for after:/before: given as Unix seconds, so the
  // dates go in as YYYY/MM/DD. after: includes its day and before: excludes
  // its day, hence two days past the last message to keep a day of padding.
  var first = messages[0].getDate().getTime();
  var last = thread.getLastMessageDate().getTime();

  for (var j = 1; j < messages.length; j++) {
    first = Math.min(first, messages[j].getDate().getTime());
  }

  var day = 24 * 60 * 60 * 1000;
  var query =
    exemptionQuery +
    ' after:' +
    searchDate(new Date(first - day)) +
    ' before:' +
    searchDate(new Date(last + 2 * day));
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
 * Stops the run before any write when a run limit is out of range.
 */
function validateRunLimits() {
  var size = CONFIG.batchSize;

  if (typeof size !== 'number' || size % 1 !== 0 || size < 1 || size > 100) {
    throw new Error(
      'CONFIG.batchSize must be a whole number from 1 to 100, got: ' + size
    );
  }

  var minutes = CONFIG.maxRunMinutes;

  if (typeof minutes !== 'number' || !(minutes >= 0)) {
    throw new Error(
      'CONFIG.maxRunMinutes must be a number of minutes, 0 or more, got: ' +
        minutes
    );
  }

  var cap = CONFIG.maxRemovalsPerRun;

  if (typeof cap !== 'number' || cap % 1 !== 0 || cap < 1) {
    throw new Error(
      'CONFIG.maxRemovalsPerRun must be a whole number, 1 or more, got: ' + cap
    );
  }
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
 * @param {Object} [event] Apps Script event supplied by an installable trigger.
 * @return {number} Conversations removed.
 */
function cleanupOldThreads(event) {
  Logger.log('gmail-auto-cleanup ' + SCRIPT_VERSION);
  var triggered = Boolean(event && event.triggerUid);
  Logger.log('Cleanup started via ' + (triggered ? 'trigger' : 'manual call'));
  var runTimestamp = new Date();
  var cutoff = retentionCutoff(runTimestamp);
  validateRunLimits();
  requireExemptionLabel();
  var query = buildQuery();
  var exemptionQuery = buildExemptionQuery();
  var deadline = runTimestamp.getTime() + CONFIG.maxRunMinutes * 60 * 1000;
  var handled = {};
  var stoppedAt = '';
  var total = 0;
  var kept = 0;

  Logger.log('Query: ' + query);

  // Kept conversations still match the query, so the search pages past them;
  // removed ones drop out of the results on their own.
  var threads = GmailApp.search(query, kept, CONFIG.batchSize);

  while (threads.length > 0) {
    // Gmail can return a conversation again before it reflects the trash.
    // Each one is handled once per run, and a page holding nothing new ends
    // the run instead of looping.
    var fresh = [];

    for (var i = 0; i < threads.length; i++) {
      var id = threads[i].getId();
      if (!handled[id]) {
        handled[id] = true;
        fresh.push(threads[i]);
      }
    }

    if (fresh.length === 0) {
      Logger.log('The search returned only conversations already handled.');
      break;
    }

    var selection = selectThreads(fresh, cutoff, exemptionQuery);
    kept += selection.kept.length;

    // The cap is applied before the audit rows are written.
    var remove = selection.remove.slice(0, CONFIG.maxRemovalsPerRun - total);

    if (remove.length > 0) {
      Logger.log('Recording batch before trash');
      var written = recordThreads(remove, runTimestamp);
      Logger.log('Moving batch to trash');
      GmailApp.moveThreadsToTrash(remove);
      Logger.log('Updating batch status');
      markTrashed(written);
      total += remove.length;

      // Gmail needs a moment to reflect the change before the next search,
      // otherwise the same batch can be returned twice.
      Utilities.sleep(1000);
    }

    if (total >= CONFIG.maxRemovalsPerRun) {
      stoppedAt = 'removal limit';
      Logger.log('Removal limit reached; the rest is left for the next run.');
      break;
    }

    if (new Date().getTime() >= deadline) {
      stoppedAt = 'time budget';
      Logger.log('Time budget reached; the rest is left for the next run.');
      break;
    }

    threads = GmailApp.search(query, kept, CONFIG.batchSize);
  }

  Logger.log('Conversations kept after the per-conversation check: ' + kept);
  if (CONFIG.auditLog) {
    Logger.log('Writing audit summary');
  }
  recordRunSummary(runTimestamp, total, query, stoppedAt, triggered);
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
  Logger.log('gmail-auto-cleanup ' + SCRIPT_VERSION);
  var cutoff = retentionCutoff(new Date());
  requireExemptionLabel();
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
  var name = exemptionLabelName();

  if (!name) {
    Logger.log('No exemption label configured.');
    return;
  }

  if (findUserLabel(name)) {
    Logger.log('Label already exists: ' + name);
    return;
  }

  GmailApp.createLabel(name);
  Logger.log('Label created: ' + name);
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
