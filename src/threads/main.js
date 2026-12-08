/**
 * {crystal} (build id `threads`) — entry point.
 *
 * Like {write} and {draft}, the threads variant ships its own shell (no
 * CodeMirror, no DSL registry): build.mjs points esbuild straight at this
 * module (DSL_META.threads.entry).
 */

/* global UNIFILE_MODE */

import { ThreadsApp } from './app.js';
import * as model from '../core/threads/model.js';
import * as markdown from '../core/threads/markdown.js';

async function main() {
  const app = new ThreadsApp();
  await app.init();
  // Automation hooks for tests / preview tooling (same shape as the others).
  globalThis.__uf = { threads: app, core: { ...model, ...markdown } };
  if (typeof UNIFILE_MODE !== 'undefined' && UNIFILE_MODE === 'quine') {
    window.__unifile = app;
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', main);
} else {
  main();
}
