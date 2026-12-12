/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import type { ArtifactSource } from '../../../../shared_code/shared_dev/toolingConfig.ts';
export interface RunOrigin { version: 1; sourceId: string; label: string; extensions: string[]; codeRevision: string; sourceCommit?: string; state: 'running' | 'complete'; startedAt: string; completedAt?: string }
export function readRunOrigin(directory: string): RunOrigin | null {
  const file = path.join(directory, 'run-origin.json');
  if (!existsSync(file)) return null;
  const value = JSON.parse(readFileSync(file, 'utf8')) as RunOrigin;
  if (value.version !== 1 || typeof value.sourceId !== 'string' || !Array.isArray(value.extensions) || !value.extensions.every(item => typeof item === 'string') || !/^[a-f0-9]{40}$/.test(value.codeRevision) || (value.sourceCommit !== undefined && (typeof value.sourceCommit !== 'string' || !/^[a-f0-9]{40}$/.test(value.sourceCommit))) || !['running', 'complete'].includes(value.state)) throw new Error('Invalid run origin record.');
  return value;
}
export function publicationEligibility(directory: string, source: ArtifactSource): string | null {
  try {
    const origin = readRunOrigin(directory);
    if (!origin) return 'Run origin is unknown; capture a new run before sharing.';
    if (origin.sourceId !== source.id) return 'Run origin does not match this artifact source.';
    if (!source.allowExtensions && origin.extensions.length) return 'This destination accepts runs captured without extensions.';
    if (origin.state !== 'complete' || !origin.completedAt) return 'The run has not finished assembling.';
    const scenarios = readdirSync(directory).filter(name => !name.startsWith('__') && statSync(path.join(directory, name)).isDirectory());
    if (!existsSync(path.join(directory, 'documents.json'))) return 'The run has no captured document catalog.';
    if (!scenarios.length || scenarios.some(name => !existsSync(path.join(directory, name, 'manifest.json')))) return 'The run has incomplete assembled evidence.';
    return null;
  } catch { return 'Run origin or assembled evidence could not be verified.'; }
}
