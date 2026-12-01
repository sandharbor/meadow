/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { describe, it, expect } from 'vitest';
import { viewQuery, withViewQuery, setView, captureCalloutView, restoreCalloutView, calloutsView, booleanView, numberView } from './scenarioViewState.ts';

describe('shareable scenario views', () => {
  it.each(['https://example.test/reports/run/scenario?keep=1', 'https://example.test/nested/index.html#/run/scenario?keep=1'])('round trips view settings without losing the route or other parameters: %s', address => {
    const query = viewQuery(address); query.set('tick', '18'); query.set('tab', 'files'); query.set('logs', 'backend');
    const callouts = [{ element: '[data-view-id="logs-scroll"]', content: 'A message with & ? # Unicode → and <script> as plain text' }];
    query.set('callouts', calloutsView.format(callouts));
    const shared = withViewQuery(address, query), reopened = viewQuery(shared);
    expect(reopened.get('keep')).toBe('1'); expect(reopened.get('tick')).toBe('18'); expect(reopened.get('tab')).toBe('files');
    expect(calloutsView.parse(reopened.get('callouts')!)).toEqual(callouts);
    expect(new URL(shared).pathname).toBe(new URL(address).pathname);
    if (address.includes('#/')) expect(new URL(shared).search).toBe('');
  });
  it('restores each annotation view, clears defaults, and retains the annotation list without nesting it', () => {
    const address = 'https://example.test/nested/index.html#/run/scenario?tab=files&tick=9&file.tick=notes%2Fa%26b.txt&callouts=old&callout=1';
    const first = { element: '[data-file-path="notes/a&b.txt"]', content: 'Historical file', page: '/first-run/story', view: captureCalloutView(address) };
    expect(first.view).toBe('tab=files&tick=9&file.tick=notes%2Fa%26b.txt');
    const second = { element: 'body', content: 'Default view', view: '' };
    const current = new URLSearchParams({ tab: 'state', speed: '7', record: 'users/alice', callouts: calloutsView.format([first, second]), callout: '1' });
    restoreCalloutView(current, first);
    expect(current.get('tab')).toBe('files'); expect(current.get('tick')).toBe('9');
    expect(current.get('file.tick')).toBe('notes/a&b.txt'); expect(current.has('record')).toBe(false); expect(current.has('speed')).toBe(false);
    expect(calloutsView.parse(current.get('callouts')!)).toEqual([first, second]); expect(current.get('callout')).toBe('1');
    restoreCalloutView(current, second);
    expect([...current.keys()]).toEqual(['callouts', 'callout']);
    const legacy = { element: 'body', content: 'Earlier link' };
    restoreCalloutView(current, legacy); expect(current.has('callouts')).toBe(true);
    expect(calloutsView.parse('[{"element":"body","content":"bad","view":{}}]')).toBeUndefined();
  });
  it('accepts local report pages for cross-run tours and rejects external or ambiguous routes', () => {
    const entries = [{ element: 'body', content: 'Reports', page: '/', view: '' }, { element: 'body', content: 'Other run', page: '/other-run/scenario', view: 'tab=files' }];
    expect(calloutsView.parse(calloutsView.format(entries))).toEqual(entries);
    for (const page of ['https://other.test/', '//other.test/', '/run?tab=files', '/run#other']) {
      expect(calloutsView.parse(calloutsView.format([{ element: 'body', content: 'Invalid', page }]))).toBeUndefined();
    }
  });
  it('distinguishes all, none, and selected levels and rejects malformed input', () => {
    const levels = setView(['DEBUG', 'INFO', 'WARN', 'ERROR', 'LOG']);
    expect(levels.parse('all')?.size).toBe(5); expect(levels.parse('none')?.size).toBe(0);
    expect(levels.parse('ERROR,WARN')).toEqual(new Set(['ERROR', 'WARN']));
    expect(levels.format(new Set(['ERROR', 'WARN']))).toBe('WARN,ERROR');
    expect(levels.parse('made-up')).toBeUndefined(); expect(numberView.parse('NaN')).toBeUndefined();
    expect(booleanView.parse('false-ish')).toBeUndefined();
    expect(calloutsView.parse('[{"element": "body", "content": {"html": "bad"}}]')).toBeUndefined();
    expect(calloutsView.parse('not json')).toBeUndefined();
  });
});
