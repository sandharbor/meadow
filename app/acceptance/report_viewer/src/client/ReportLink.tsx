/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { forwardRef } from 'react';
import { Link, useResolvedPath, type LinkProps } from 'react-router-dom';
import { useViewSearchParams } from './useScenarioViewState.ts';
import { calloutsEnabled } from './staticExport.ts';

/** Tours travel in real link URLs too, including links opened in another tab. */
export const ReportLink = forwardRef<HTMLAnchorElement, LinkProps>(function ReportLink({ to, ...props }, ref) {
  const resolved = useResolvedPath(to);
  const [current] = useViewSearchParams();
  const tour = current.get('callouts');
  const external = typeof to === 'string' && /^(?:[a-z]+:|\/\/)/i.test(to);
  const query = new URLSearchParams(resolved.search);
  if (!external && calloutsEnabled() && tour && !query.has('callouts')) {
    query.set('callouts', tour); query.set('callout', '-1');
  }
  return <Link {...props} ref={ref} to={!external && tour && calloutsEnabled() ? { ...resolved, search: query.toString() } : to} />;
});
