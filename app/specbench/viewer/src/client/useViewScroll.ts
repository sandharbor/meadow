/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { jsonView, viewQuery } from './scenarioViewState.ts';
import { updateViewQuery } from './useScenarioViewState.ts';
import { elementReference, findViewElement } from './viewElements.ts';
type Positions = Record<string, [number, number]>;
const codec = jsonView<Positions>(value => Boolean(value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every(p =>
  Array.isArray(p) && p.length === 2 && p.every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0))));

/** Restore lazily mounted menus/content after their data arrives; never write hydration scrolls back. */
export function useViewScroll(): void {
  const location = useLocation();
  const state = useRef<Positions>({});
  useEffect(() => {
    let pending: Positions = {}, applying = false, frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const restore = () => {
      if (!Object.keys(pending).length) return;
      applying = true;
      for (const [reference, [left, top]] of Object.entries(pending)) {
        const node = findViewElement(reference);
        if (!node || node.getClientRects().length === 0) continue;
        node.scrollLeft = left; node.scrollTop = top;
        if (Math.abs(node.scrollLeft - left) < 2 && Math.abs(node.scrollTop - top) < 2) delete pending[reference];
      }
      cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { applying = false; });
    };
    const read = () => {
      clearTimeout(timer);
      const reset = Object.fromEntries(Object.keys(state.current).map(key => [key, [0, 0] as [number, number]]));
      const raw = viewQuery(window.location.href).get('scroll');
      state.current = raw ? codec.parse(raw) ?? {} : {};
      pending = { ...reset, ...state.current }; restore();
    };
    const flush = () => {
      clearTimeout(timer); const encoded = codec.format(state.current);
      updateViewQuery(query => { if (Object.keys(state.current).length) query.set('scroll', encoded); else query.delete('scroll'); });
    };
    const scroll = (event: Event) => {
      if (!(event.target instanceof HTMLElement) || applying) return;
      const node = event.target;
      if (!node.closest('[data-report-view], [data-concept-view]')) return;
      const reference = elementReference(node);
      if (pending[reference]) return;
      const position: [number, number] = [Math.round(node.scrollLeft), Math.round(node.scrollTop)];
      if (position[0] || position[1]) state.current[reference] = position; else delete state.current[reference];
      clearTimeout(timer); timer = setTimeout(flush, 100);
    };
    const userScroll = (event: Event) => {
      if (!(event.target instanceof Element)) return;
      for (const reference of Object.keys(pending)) {
        const node = findViewElement(reference);
        if (node?.contains(event.target)) delete pending[reference];
      }
    };
    read();
    const observer = new MutationObserver(restore);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'hidden'] });
    document.addEventListener('scroll', scroll, true); document.addEventListener('wheel', userScroll, true); document.addEventListener('touchmove', userScroll, true);
    window.addEventListener('report-restore-view', read); window.addEventListener('popstate', read); window.addEventListener('hashchange', read); window.addEventListener('report-flush-view', flush);
    return () => { clearTimeout(timer); cancelAnimationFrame(frame); observer.disconnect(); document.removeEventListener('scroll', scroll, true); document.removeEventListener('wheel', userScroll, true); document.removeEventListener('touchmove', userScroll, true); window.removeEventListener('report-restore-view', read); window.removeEventListener('popstate', read); window.removeEventListener('hashchange', read); window.removeEventListener('report-flush-view', flush); };
  }, [location.pathname]);
}
