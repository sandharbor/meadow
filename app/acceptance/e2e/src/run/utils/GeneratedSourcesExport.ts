/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** Inspect the actual sources ZIP emitted for a generated bundle version. */
export class GeneratedSourcesExport {
  readonly archivePath: string;
  readonly downloadFilename: string;

  constructor(home: string, bundleSlug: string, versionId: string) {
    const directory = path.join(home, 'bundles', bundleSlug, 'html/generated_bundle_versions', versionId,
      '_mw_assets/cust/sources-export');
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'sources-export-manifest.json'), 'utf8')) as {
      zipFilename: string;
      downloadFilename: string;
    };
    this.archivePath = path.join(directory, manifest.zipFilename);
    this.downloadFilename = manifest.downloadFilename;
  }

  files(): string[] {
    return execFileSync('unzip', ['-Z1', this.archivePath], { encoding: 'utf8' })
      .split('\n').filter(entry => entry.length > 0 && !entry.endsWith('/')).sort();
  }

  text(archivePath: string): string {
    return execFileSync('unzip', ['-p', this.archivePath, archivePath], { encoding: 'utf8' });
  }
}
