/**
 * Loads the Apps Script sources into a sandboxed context with stubbed Google
 * services, so the routine's logic can be tested without a Gmail account,
 * without network access and without mocking HTTP.
 *
 * The same pattern the deployed script runs under: every file shares one
 * global scope.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

const DAY = 24 * 60 * 60 * 1000;

/** Returns a date `days` days before now. */
export function daysAgo(days) {
  return new Date(Date.now() - days * DAY);
}

/**
 * Minimal stand-in for a GmailThread.
 *
 * A thread holds messages, and each message carries its own flags, as in
 * Gmail: sent, draft, starred, important, attachment and inbox are properties
 * of a message, not of the conversation. Without `messages`, the thread holds
 * one received message dated `date` and sent by `from`.
 */
export function makeThread(overrides = {}) {
  const data = {
    id: 'thread-1',
    subject: 'Subject',
    from: 'sender@example.com',
    date: new Date('2020-01-01'),
    labels: [],
    ...overrides
  };

  const messages = (
    data.messages || [{ date: data.date, from: data.from, inbox: true }]
  ).map((m) => ({
    from: data.from,
    sent: false,
    draft: false,
    starred: false,
    important: false,
    attachment: false,
    inbox: false,
    ...m
  }));

  const lastDate = () =>
    new Date(Math.max(...messages.map((m) => m.date.getTime())));

  return {
    _messages: messages,
    _labels: data.labels,
    _trashed: false,
    getId: () => data.id,
    getFirstMessageSubject: () => data.subject,
    getLastMessageDate: lastDate,
    getMessageCount: () => messages.length,
    getLabels: () => data.labels.map((name) => ({ getName: () => name })),
    getMessages: () =>
      messages.map((m) => ({
        getFrom: () => m.from,
        getDate: () => m.date,
        isDraft: () => m.draft,
        isStarred: () => m.starred,
        getAttachments: () => (m.attachment ? [{}] : [])
      })),
    hasStarredMessages: () => messages.some((m) => m.starred),
    isImportant: () => messages.some((m) => m.important)
  };
}

/** How Gmail search spells a label name: lower case, spaces and "/" as "-". */
function searchLabelName(name) {
  return name.toLowerCase().replace(/[\s/]+/g, '-');
}

function olderThanMs(value) {
  const match = /^(\d+)([dmy])$/.exec(value);
  if (!match) {
    throw new Error('stub: unsupported older_than value ' + value);
  }
  const unit = { d: 1, m: 30, y: 365 }[match[2]];
  return Number(match[1]) * unit * DAY;
}

/** Midnight (UTC) of a YYYY/MM/DD search date, in milliseconds. */
function searchDay(value) {
  const match = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(value);
  if (!match) {
    throw new Error('stub: unsupported date value ' + value);
  }
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/** Whether one message satisfies one search term. */
function messageMatches(term, message, thread) {
  if (term.startsWith('-')) {
    return !messageMatches(term.slice(1), message, thread);
  }

  if (term.startsWith('{')) {
    const inner = term.slice(1, -1).trim().split(/\s+/);
    return inner.some((t) => messageMatches(t, message, thread));
  }

  const colon = term.indexOf(':');
  const key = term.slice(0, colon);
  const value = term.slice(colon + 1);

  switch (key + ':' + (key === 'in' || key === 'is' || key === 'has' ? value : '')) {
    case 'older_than:':
      return message.date.getTime() < Date.now() - olderThanMs(value);
    // Gmail matches nothing for a Unix timestamp here, so only YYYY/MM/DD is
    // accepted. after: includes the given day, before: excludes it.
    case 'after:':
      return message.date.getTime() >= searchDay(value);
    case 'before:':
      return message.date.getTime() < searchDay(value);
    case 'label:':
      return thread._labels.some((l) => searchLabelName(l) === value.toLowerCase());
    case 'in:trash':
      return thread._trashed;
    case 'in:spam':
      return false;
    case 'in:inbox':
      return message.inbox;
    case 'in:sent':
      return message.sent;
    case 'in:drafts':
      return message.draft;
    case 'is:starred':
      return message.starred;
    case 'is:important':
      return message.important;
    case 'has:attachment':
      return message.attachment;
    default:
      throw new Error('stub: unsupported search term ' + term);
  }
}

/**
 * Gmail's search semantics: every term is evaluated against individual
 * messages, and a conversation is returned when at least one of its messages
 * satisfies the whole query. Trashed conversations are left out unless the
 * query asks for the trash.
 */
export function gmailMatches(query, thread) {
  const terms = query.match(/-?\{[^}]*\}|\S+/g) || [];
  if (thread._trashed && !terms.includes('in:trash')) {
    return false;
  }
  return thread._messages.some((m) =>
    terms.every((t) => messageMatches(t, m, thread))
  );
}

/** In-memory sheet that honours row and column positions. */
function makeSheet(rows) {
  const sheet = {
    getLastRow: () => rows.length,
    appendRow: (row) => {
      rows.push(row.slice());
    },
    setFrozenRows: () => {},
    getRange: (row, column, numRows = 1, numColumns = 1) => ({
      setValues: (values) => {
        values.forEach((v, i) => {
          const r = row - 1 + i;
          rows[r] = rows[r] || [];
          v.forEach((cell, j) => {
            rows[r][column - 1 + j] = cell;
          });
        });
      },
      getValues: () =>
        rows
          .slice(row - 1, row - 1 + numRows)
          .map((r) => r.slice(column - 1, column - 1 + numColumns)),
      setFontWeight: () => {}
    }),
    deleteRows: (row, count) => {
      rows.splice(row - 1, count);
    }
  };
  return sheet;
}

/**
 * Builds the sandbox.
 *
 * `labels` lists the user labels that exist in the mailbox; by default the
 * exemption label exists, as it does once setupExemptionLabel() has run.
 * `gmail` overrides individual GmailApp methods, for failure scenarios.
 */
export function load({
  threads = [],
  properties = {},
  labels = ['Guardar'],
  gmail = {}
} = {}) {
  const state = {
    trashed: [],
    appended: [],
    createdSpreadsheets: [],
    properties: { ...properties },
    logs: [],
    triggers: [],
    searches: [],
    userLabels: labels.slice()
  };

  const sheet = makeSheet(state.appended);

  const sandbox = {
    console,
    GmailApp: {
      search: (query, start, max) => {
        state.lastQuery = query;
        state.searches.push(query);
        return threads
          .filter((t) => gmailMatches(query, t))
          .slice(start, start + max);
      },
      moveThreadsToTrash: (batch) => {
        if (batch.length > 100) {
          throw new Error('Too many threads: ' + batch.length);
        }
        batch.forEach((t) => {
          t._trashed = true;
          state.trashed.push(t.getId());
        });
      },
      getUserLabelByName: (name) =>
        state.userLabels.includes(name) ? { getName: () => name } : null,
      getUserLabels: () =>
        state.userLabels.map((name) => ({ getName: () => name })),
      createLabel: (name) => {
        state.createdLabel = name;
        state.userLabels.push(name);
        return { getName: () => name };
      },
      ...gmail
    },
    SpreadsheetApp: {
      create: (name) => {
        state.createdSpreadsheets.push(name);
        return {
          getId: () => 'sheet-id',
          getUrl: () => 'https://example.invalid/sheet',
          getSheets: () => [sheet]
        };
      },
      openById: (id) => {
        if (id !== 'sheet-id') {
          throw new Error('not found');
        }
        return {
          getId: () => id,
          getUrl: () => 'https://example.invalid/sheet',
          getSheets: () => [sheet]
        };
      }
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => state.properties[k] ?? null,
        setProperty: (k, v) => {
          state.properties[k] = v;
        }
      })
    },
    ScriptApp: {
      WeekDay: { SUNDAY: 'SUNDAY', MONDAY: 'MONDAY' },
      getProjectTriggers: () => state.triggers,
      deleteTrigger: (t) => {
        state.triggers = state.triggers.filter((x) => x !== t);
      },
      newTrigger: (fn) => {
        const spec = { handler: fn, clauses: [] };
        const builder = {
          timeBased: () => builder,
          everyDays: (n) => {
            spec.clauses.push('everyDays:' + n);
            return builder;
          },
          onMonthDay: (d) => {
            spec.clauses.push('onMonthDay:' + d);
            return builder;
          },
          onWeekDay: (d) => {
            spec.clauses.push('onWeekDay:' + d);
            return builder;
          },
          atHour: (h) => {
            spec.clauses.push('atHour:' + h);
            return builder;
          },
          create: () =>
            state.triggers.push({
              getHandlerFunction: () => fn,
              clauses: spec.clauses
            })
        };
        return builder;
      }
    },
    Utilities: {
      sleep: () => {},
      // Honours the yyyy, MM and dd tokens, in UTC.
      formatDate: (date, timeZone, format) => {
        const [y, m, d] = date.toISOString().slice(0, 10).split('-');
        return format.replace('yyyy', y).replace('MM', m).replace('dd', d);
      }
    },
    Session: { getScriptTimeZone: () => 'America/Sao_Paulo' },
    Logger: {
      log: (msg) => state.logs.push(String(msg))
    }
  };

  const context = vm.createContext(sandbox);

  // Config first: the other files read CONFIG at call time.
  const files = readdirSync(SRC)
    .filter((f) => f.endsWith('.gs'))
    .sort((a, b) => (a === 'Config.gs' ? -1 : b === 'Config.gs' ? 1 : 0));

  for (const file of files) {
    vm.runInContext(readFileSync(join(SRC, file), 'utf8'), context, {
      filename: file
    });
  }

  // A Date built in this realm, so `instanceof Date` holds inside the sources.
  const sandboxDate = (ms) => vm.runInContext('new Date(' + ms + ')', context);

  return { sandbox, state, sandboxDate };
}
