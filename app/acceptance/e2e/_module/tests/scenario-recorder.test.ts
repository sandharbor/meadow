/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BrowserContext } from '@playwright/test';
import { ContextRecorder } from '../../src/run/scenarioRecorder.js';

/** A page whose screencast never delivers a frame, as when a popup closes before it paints. */
function unpaintedPage() {
  const session = new EventEmitter() as EventEmitter & { send: () => Promise<void>; detach: () => Promise<void> };
  session.send = async () => {};
  session.detach = async () => {};
  const page = new EventEmitter() as EventEmitter & { context: () => { newCDPSession: () => Promise<typeof session> } };
  page.context = () => ({ newCDPSession: async () => session });
  return page;
}

test('a page that closes before it paints leaves no recording and lets the recorder stop', async () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'scenario-recorder-'));
  try {
    const context = new EventEmitter();
    const recorder = new ContextRecorder(context as unknown as BrowserContext, directory, { width: 900, height: 506, framesPerSecond: 10 });
    const page = unpaintedPage();
    context.emit('page', page);
    // Let the encoder start waiting for its first frame before the page closes.
    await new Promise(resolve => setTimeout(resolve, 300));
    page.emit('close');

    let timer: NodeJS.Timeout | undefined;
    const outcome = await Promise.race([
      recorder.stop().then(() => 'stopped'),
      new Promise(resolve => { timer = setTimeout(() => resolve('still stopping after 5s'), 5000); }),
    ]);
    clearTimeout(timer);
    assert.equal(outcome, 'stopped');
    assert.deepEqual(readdirSync(directory), []);
  } finally {
    if (existsSync(directory)) rmSync(directory, { recursive: true, force: true });
  }
});
