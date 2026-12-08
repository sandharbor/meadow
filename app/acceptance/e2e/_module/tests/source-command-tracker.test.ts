/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SourceCommandTracker } from '../../src/run/SourceCommandTracker.js';
import { demonstrateStepAsCommand, WorkflowStepRecorder } from '../../src/artifacts/workflowStepChecks.js';

test('source commands retain their position, repeated execution identity, result, and completion status', async () => {
  const tracker = new SourceCommandTracker(import.meta.filename);
  const sourceCommand = tracker.run;
  for (let index = 0; index < 2; index++) {
    const result = await sourceCommand(async () => {
      assert.equal(tracker.current?.status, 'running');
      return 42;
    });
    assert.equal(result, 42);
    assert.equal(tracker.current?.id, index);
    assert.equal(tracker.current?.status, 'completed');
    assert.equal(tracker.current?.file, import.meta.filename);
    assert.equal(tracker.current?.line, 12);
    assert.match(tracker.current?.text ?? '', /return 42/);
  }
});

test('failed commands retain their source marker and propagate their original error', async () => {
  const tracker = new SourceCommandTracker(import.meta.filename);
  const sourceCommand = tracker.run;
  const failure = new Error('command failed');
  await assert.rejects(sourceCommand(() => { throw failure; }), error => error === failure);
  assert.equal(tracker.current?.status, 'failed');
});

test('workflow step checks are commands located at their demonstrateStep call', async () => {
  const tracker = new SourceCommandTracker(import.meta.filename);
  const recorder = new WorkflowStepRecorder(import.meta.filename, readFileSync(import.meta.filename, 'utf8'), () => undefined);
  const demonstrateStep = demonstrateStepAsCommand(recorder, tracker.run);
  const step = { id: 'flow/step', documentKind: 'workflow-step' };
  assert.equal(await demonstrateStep(step, async () => 7), 7);
  assert.equal(tracker.current?.line, 38);
  assert.equal(tracker.current?.status, 'completed');
  assert.equal(tracker.current?.text, '7');
  assert.deepEqual(recorder.evidence, [{ stepId: 'flow/step', line: 38, status: 'passed' }]);
});
