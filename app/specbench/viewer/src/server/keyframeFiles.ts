/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import path from 'node:path';

/** Concept identities can contain area paths, e.g. keyframe-bundle/curation.png. */
export function keyframeFilePath(directory: string, filename: string): string | null {
  return /^keyframe-[\w-]+(?:\/[\w-]+)*\.png$/.test(filename) ? path.join(directory, filename) : null;
}
