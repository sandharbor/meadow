/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { expect, test } from 'vitest';
import { stepCheckStatus, stepCheckStatusCounts } from './workflowStepStatus';

const check = { stepId: 'flow/step', line: 12 };

test('only recorded passes count as passed; declarations alone are never evidence', () => {
  expect(stepCheckStatus(check, { status: 'passed', workflowStepEvidence: [{ stepId: 'flow/step', line: 12, status: 'passed' }] })).toBe('passed');
  expect(stepCheckStatus(check, { status: 'passed', workflowStepEvidence: [] })).toBe('not-reached');
  expect(stepCheckStatus(check, { status: 'failed', workflowStepEvidence: [{ stepId: 'flow/step', line: 12, status: 'failed' }] })).toBe('failed');
  // A check in a loop that passes once and fails once is failed.
  expect(stepCheckStatus(check, { status: 'failed', workflowStepEvidence: [
    { stepId: 'flow/step', line: 12, status: 'passed' }, { stepId: 'flow/step', line: 12, status: 'failed' }] })).toBe('failed');
  // Evidence for another line or step says nothing about this check.
  expect(stepCheckStatus(check, { status: 'passed', workflowStepEvidence: [{ stepId: 'flow/step', line: 13, status: 'passed' },
    { stepId: 'flow/other', line: 12, status: 'passed' }] })).toBe('not-reached');
  expect(stepCheckStatus(check, { status: 'skipped' })).toBe('scenario-skipped');
  expect(stepCheckStatus(check, { status: 'passed' })).toBe('no-evidence');
});

test('status counts keep a stable order and omit absent statuses', () => {
  expect(stepCheckStatusCounts(['not-reached', 'passed', 'passed', 'not-run'])).toEqual([['passed', 2], ['not-reached', 1], ['not-run', 1]]);
});
