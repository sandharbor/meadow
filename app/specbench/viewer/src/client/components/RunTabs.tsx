/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { useMatch } from 'react-router-dom';
import { ReportLink as Link } from '../ReportLink.tsx';
import { isStaticExport, packagedChangeSetIds } from '../staticExport.ts';

/** The current tab is the page heading; the others link to their pages. */
function SubTab({ to, label, count, alsoFor }: { to: string; label: string; count?: number; alsoFor?: string }) {
  const exact = useMatch(to), also = useMatch(alsoFor ?? to);
  const current = Boolean(exact || also);
  const badge = count != null && count > 0 && <span className="ml-1.5 text-sm font-medium text-neutral-400">{count}</span>;
  if (current) return <h2 aria-current="page" className="-mb-px border-b-2 border-brand-500 px-1 pb-2 text-lg font-bold text-neutral-900">{label}{badge}</h2>;
  return <Link to={to} className="-mb-px border-b-2 border-transparent px-1 pb-2 text-lg font-bold text-neutral-400 hover:text-neutral-700">{label}{badge}</Link>;
}

/** Heading for the E2E section: the run listing, saved Change Sets, and what has been shared from them. */
export function RunTabs({ sharedCount, changeSetCount }: { sharedCount?: number; changeSetCount?: number }) {
  const packaged = packagedChangeSetIds();
  // A published website exposes the runs and Change Sets it contains; sharing is local-only.
  if (isStaticExport()) return packaged.length
    ? <nav aria-label="SpecBench runs" className="flex gap-5"><SubTab to="/" label="Spec Runs" /><SubTab to="/change-sets" label="Change Sets" count={packaged.length} alsoFor="/change-sets/:changeSetId" /></nav>
    : <h2 className="pb-2 text-lg font-bold text-neutral-800">Spec Runs</h2>;
  return <nav aria-label="SpecBench runs" className="flex gap-5">
    <SubTab to="/" label="Spec Runs" />
    <SubTab to="/change-sets" label="Change Sets" count={changeSetCount} />
    <SubTab to="/shared" label="Shared" count={sharedCount} />
  </nav>;
}
