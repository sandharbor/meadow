import type { ParticipatesIn, scenarioViewLink } from '../../../../concepts/index.js';
/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react';
import { useLocation } from 'react-router-dom';
import { viewQuery, withViewQuery, type ViewCodec } from './scenarioViewState.ts';

const changed = 'meadow-report-view-state';
const snapshot = () => window.location.href;
const subscribe = (listener: () => void) => {
  window.addEventListener(changed, listener); window.addEventListener('popstate', listener); window.addEventListener('hashchange', listener);
  return () => { window.removeEventListener(changed, listener); window.removeEventListener('popstate', listener); window.removeEventListener('hashchange', listener); };
};
export function updateViewQuery(update: (query: URLSearchParams) => void): void {
  const query = viewQuery(window.location.href); update(query);
  const next = withViewQuery(window.location.href, query);
  if (next === window.location.href) return;
  // Keep router history metadata and avoid a navigation/render/fetch for each video tick.
  window.history.replaceState(window.history.state, '', next);
  window.dispatchEvent(new Event(changed));
}
export function useScenarioSetting<T>(key: string, initial: T | (() => T), codec: ViewCodec<T>): [T, Dispatch<SetStateAction<T>>] {
  const fallback = useRef<{ value: T }>();
  if (!fallback.current) fallback.current = { value: typeof initial === 'function' ? (initial as () => T)() : initial };
  const location = useLocation();
  const address = useSyncExternalStore(subscribe, snapshot);
  useEffect(() => { window.dispatchEvent(new Event(changed)); }, [location.key]);
  const schema = useRef(codec); schema.current = codec;
  const raw = viewQuery(address).get(key);
  // Unchanged query fields retain object identity across video tick updates.
  const value = useMemo(() => raw === null ? fallback.current!.value : schema.current.parse(raw) ?? fallback.current!.value, [raw]);
  const setValue = useCallback<Dispatch<SetStateAction<T>>>(next => {
    updateViewQuery(query => {
      const raw = query.get(key), previous = raw === null ? fallback.current!.value : schema.current.parse(raw) ?? fallback.current!.value;
      const value = typeof next === 'function' ? (next as (previous: T) => T)(previous) : next;
      const encoded = schema.current.format(value);
      if (encoded === schema.current.format(fallback.current!.value)) query.delete(key); else query.set(key, encoded);
    });
  }, [key]);
  return [value, setValue];
}

export type ScenarioViewLinkMeadowConceptParticipations = [
  ParticipatesIn<typeof scenarioViewLink, 'query-state', typeof useScenarioSetting>,
];
