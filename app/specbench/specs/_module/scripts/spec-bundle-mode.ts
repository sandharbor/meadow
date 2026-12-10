/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { BUNDLE_MODES } from '../../src/run/bundleMode.js';

type Mode = (typeof BUNDLE_MODES)[number];

/** One standalone declaration names a starting shape, or an explicit list of several. */
export function auditBundleMode(source: string): { issues: string[]; mode?: Mode; modes?: Mode[] } {
  const declaration = /\btest\.use\(\{\s*bundleMode:\s*(?:["']([^"']+)["']|\[([^\]]*)\](?:\s+as\s+const)?)\s*\}\);/g;
  const declarations = [...source.matchAll(declaration)];
  if (declarations.length !== 1) return { issues: [`expected exactly one standalone test.use({ bundleMode: "..." }) declaration, found ${declarations.length}`] };
  const [single, list] = [declarations[0][1], declarations[0][2]];
  const modes = single !== undefined ? [single] : [...(list ?? '').matchAll(/["']([^"']+)["']/g)].map(match => match[1]);
  if (!modes.length) return { issues: ['a bundle mode list must name at least one starting shape'] };
  const unsupported = modes.find(mode => !BUNDLE_MODES.includes(mode as Mode));
  if (unsupported) return { issues: [`unsupported bundle mode "${unsupported}"`] };
  if (new Set(modes).size !== modes.length) return { issues: ['a bundle mode list must not repeat a starting shape'] };
  return { issues: [], mode: modes[0] as Mode, modes: modes as Mode[] };
}
