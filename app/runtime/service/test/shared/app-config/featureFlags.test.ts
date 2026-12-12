/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveFeatureFlags } from '../../../../../contracts/types/shared/app-shell/featureFlags.js';
import { loadFeatureFlags } from '../../../../../shared_code/utils/featureFlags.js';

describe('Meadow Home feature flags', () => {
  let home: string;
  let file: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'meadow-flags-'));
    file = path.join(home, 'feature_flags.yaml');
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it('keeps each declared default unless the Home explicitly overrides it', () => {
    const definitions = {
      first: { label: 'First', defaultEnabled: true },
      second: { label: 'Second', defaultEnabled: false },
    };
    expect(resolveFeatureFlags(definitions)).toEqual({ first: true, second: false });
    expect(resolveFeatureFlags(definitions, { first: false })).toEqual({ first: false, second: false });
    expect(resolveFeatureFlags(definitions, { second: true })).toEqual({ first: true, second: true });
  });

  it('enables known flags only in the selected Home and observes edits', () => {
    expect(loadFeatureFlags(home)).toEqual({ meadowBundleImport: false });
    expect(fs.existsSync(file)).toBe(false);
    fs.writeFileSync(file, 'meadowBundleImport: true\nunknown: true\n');
    expect(loadFeatureFlags(home)).toEqual({ meadowBundleImport: true });
    expect(loadFeatureFlags(path.join(home, 'another-home'))).toEqual({ meadowBundleImport: false });
    fs.writeFileSync(file, 'meadowBundleImport: false\n');
    expect(loadFeatureFlags(home)).toEqual({ meadowBundleImport: false });
  });

  it.each(['', '[]', 'meadowBundleImport: "true"', 'meadowBundleImport: 1', 'meadowBundleImport: ['])(
    'uses defaults and preserves invalid input %j', source => {
      fs.writeFileSync(file, source);
      expect(loadFeatureFlags(home)).toEqual({ meadowBundleImport: false });
      expect(fs.readFileSync(file, 'utf8')).toBe(source);
    },
  );
});
