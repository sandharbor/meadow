/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { describe, expect, it } from 'vitest'
import { scenarioBundleModes } from './bundleModes.ts'

describe('scenario starting shapes', () => {
  it('reads every explicit Starts with association in declaration order', () => {
    expect(scenarioBundleModes({ bundleMode: 'meadow-bundle', bundleModes: ['meadow-bundle', 'mixed-starts'] })).toEqual(['meadow-bundle', 'mixed-starts'])
  })

  it('keeps reports captured with a single bundle mode readable', () => {
    expect(scenarioBundleModes({ bundleMode: 'single-folder' })).toEqual(['single-folder'])
    expect(scenarioBundleModes({ bundleMode: null })).toEqual([])
  })

  it('ignores values a newer or corrupt report may contain', () => {
    expect(scenarioBundleModes({ bundleModes: ['meadow-bundle', 'not-a-mode'] })).toEqual(['meadow-bundle'])
  })
})
