/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { useEffect, useMemo, useState } from 'react';
import { scenarioDocumentMembership, type DocumentScenario } from '../../../../../concepts/scenarioMembership.js';
import { useScenarioSetting, updateViewQuery } from '../useScenarioViewState.ts';
import { nullableTextView } from '../scenarioViewState.ts';
import ConceptExplorer from './ConceptExplorer.tsx';

export type ScenarioConceptReference = { id: string; name: string };
type ScenarioReference = DocumentScenario;

/** Shared concept window for a scenario's chips and linked prose. */
export function useScenarioConceptDetails(runId: string | undefined, shareView = false) {
  const [conceptId, setConceptId] = useScenarioSetting<string | null>('concept', null, nullableTextView);
  const linked = useMemo(() => conceptId ? { id: conceptId, name: conceptId } : null, [conceptId]);
  const [local, setLocal] = useState<ScenarioConceptReference | null>(null);
  const selected = shareView ? linked : local;
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  useEffect(() => { setCounts(null); setLocal(null); }, [runId]);
  useEffect(() => {
    if (!selected || !runId) return;
    const controller = new window.AbortController();
    void Promise.all([
      fetch(`/api/runs/${encodeURIComponent(runId)}`, { signal: controller.signal }).then(response => response.ok ? response.json() as Promise<{ scenarios: ScenarioReference[] }> : Promise.reject(new Error('Could not load related scenarios'))),
      fetch(`/api/app-areas?run=${encodeURIComponent(runId)}`, { signal: controller.signal }).then(response => response.ok ? response.json() as Promise<{ id: string; parentId?: string }[]> : []),
    ]).then(([run, areas]) => {
        if (controller.signal.aborted) return;
        const next: Record<string, number> = {};
        run.scenarios.forEach(scenario => scenarioDocumentMembership(scenario, areas)
          .forEach(id => { next[id] = (next[id] ?? 0) + 1; }));
        setCounts(next);
      }).catch(() => {});
    return () => controller.abort();
  }, [runId, selected]);
  return {
    openConcept: (concept: ScenarioConceptReference) => { if (!shareView) { setLocal(concept); return; } updateViewQuery(query => { for (const key of ['conceptPage', 'conceptHistory']) query.delete(key); }); setConceptId(concept.id); },
    details: selected && runId ? <ConceptExplorer key={selected.id} concept={selected} selectedConceptIds={[]}
      scenario={{ runId, counts, shareView, onClose: () => shareView ? setConceptId(null) : setLocal(null) }} /> : null,
  };
}
