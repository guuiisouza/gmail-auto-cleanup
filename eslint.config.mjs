import js from '@eslint/js';
import globals from 'globals';
import gasPlugin from 'eslint-plugin-googleappsscript';

export default [
  js.configs.recommended,
  {
    files: ['src/**/*.gs'],
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: 'script',
      globals: {
        ...gasPlugin.environments.googleappsscript.globals,
        CONFIG: 'readonly',
        LOG_HEADERS: 'readonly',
        SCRIPT_VERSION: 'readonly',
        buildQuery: 'readonly',
        getAuditSheet: 'readonly',
        recordThreads: 'readonly',
        markTrashed: 'readonly',
        recordRunSummary: 'readonly',
        pruneAuditLog: 'readonly',
        removeTriggers: 'readonly'
      }
    },
    rules: {
      // Apps Script loads every file into one shared global scope, so a
      // function defined in one file and called from another is correct here,
      // not a redeclaration.
      'no-redeclare': 'off',
      'no-unused-vars': ['error', { vars: 'local', args: 'after-used' }],
      eqeqeq: ['error', 'always'],
      curly: 'error',
      'no-var': 'off',
      'prefer-const': 'off'
    }
  },
  {
    files: ['tests/**/*.mjs', 'eslint.config.mjs'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: globals.node
    }
  },
  {
    ignores: ['node_modules/']
  }
];
