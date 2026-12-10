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

/** Minimal stand-in for a GmailThread. */
export function makeThread(overrides = {}) {
  const data = {
    id: 'thread-1',
    subject: 'Subject',
    from: 'sender@example.com',
    date: new Date('2020-01-01'),
    messageCount: 1,
    labels: [],
    ...overrides
  };

  return {
    getId: () => data.id,
    getFirstMessageSubject: () => data.subject,
    getLastMessageDate: () => data.date,
    getMessageCount: () => data.messageCount,
    getLabels: () => data.labels.map((name) => ({ getName: () => name })),
    getMessages: () => [{ getFrom: () => data.from }]
  };
}

/**
 * Builds the sandbox. `gmail.threads` is consumed batch by batch, mirroring
 * how Gmail stops returning a conversation once it has been trashed.
 */
export function load({ threads = [], properties = {} } = {}) {
  const state = {
    trashed: [],
    appended: [],
    createdSpreadsheets: [],
    properties: { ...properties },
    logs: [],
    triggers: []
  };

  let pending = threads.slice();

  const sheet = {
    lastRow: 0,
    getLastRow: () => sheet.lastRow,
    appendRow: (row) => {
      state.appended.push(row);
      sheet.lastRow += 1;
    },
    setFrozenRows: () => {},
    getRange: () => ({
      setValues: (values) => {
        values.forEach((v) => state.appended.push(v));
        sheet.lastRow += values.length;
      },
      getValues: () => [],
      setFontWeight: () => {}
    }),
    deleteRows: () => {}
  };

  const sandbox = {
    console,
    GmailApp: {
      search: (query, start, max) => {
        state.lastQuery = query;
        const batch = pending.slice(0, max);
        pending = pending.slice(max);
        return batch;
      },
      moveThreadsToTrash: (batch) => {
        batch.forEach((t) => state.trashed.push(t.getId()));
      },
      getUserLabelByName: () => null,
      createLabel: (name) => {
        state.createdLabel = name;
        return { getName: () => name };
      }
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
      formatDate: (date) => date.toISOString().slice(0, 10)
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

  return { sandbox, state };
}
