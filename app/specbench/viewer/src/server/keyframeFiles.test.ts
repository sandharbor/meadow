/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
// @vitest-environment node
import { expect, test } from 'vitest';
import { keyframeFilePath } from './keyframeFiles.ts';

test('area-named keyframes resolve inside the artifact without accepting traversal paths', () => {
  expect(keyframeFilePath('/tmp/scenario', 'keyframe-bundle/curation.png')).toBe('/tmp/scenario/keyframe-bundle/curation.png');
  expect(keyframeFilePath('/tmp/scenario', 'keyframe-pdf-2.png')).toBe('/tmp/scenario/keyframe-pdf-2.png');
  for (const filename of ['keyframe-../outside.png', 'keyframe-area/../outside.png', 'keyframe-area//image.png', '/outside.png', 'keyframe-area\\outside.png', 'keyframe-area/not-an-image.txt']) expect(keyframeFilePath('/tmp/scenario', filename)).toBeNull();
});
