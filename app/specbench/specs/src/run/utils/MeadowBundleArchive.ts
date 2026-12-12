/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CANONICAL_ARCHIVE = path.resolve(import.meta.dirname, '../../../../../shared_data/meadow_bundles/multi-source-mixed-sources.zip');

export class MeadowBundleArchive {
  private constructor(readonly bytes: Buffer, readonly label: string) {}

  /** The checked-in export of the multi-source mixed-starts bundle; see shared_data/meadow_bundles/README.md. */
  static canonical(): MeadowBundleArchive {
    return new MeadowBundleArchive(fs.readFileSync(CANONICAL_ARCHIVE), 'canonical');
  }

  static fromFile(archivePath: string): MeadowBundleArchive {
    return new MeadowBundleArchive(fs.readFileSync(archivePath), path.basename(archivePath));
  }

  /** Byte-for-byte equality, including entry order, timestamps, and compression. */
  matches(other: MeadowBundleArchive): boolean {
    return this.bytes.equals(other.bytes);
  }

  private withTemporaryCopy<T>(action: (archivePath: string) => T): T {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'meadow-bundle-archive-'));
    try {
      const archivePath = path.join(directory, 'archive.zip');
      fs.writeFileSync(archivePath, this.bytes);
      return action(archivePath);
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  }

  /** Every archived file path, including the enclosing bundle folder. */
  files(): string[] {
    return this.withTemporaryCopy(archivePath => execFileSync('unzip', ['-Z1', archivePath], { encoding: 'utf8' })
      .split('\n').filter(entry => entry.length > 0 && !entry.endsWith('/')).sort());
  }

  /** Writes the archive where a local ZIP path can name it. */
  writeTo(directory: string, filename: string): string {
    fs.mkdirSync(directory, { recursive: true });
    const archivePath = path.join(directory, filename);
    fs.writeFileSync(archivePath, this.bytes);
    return archivePath;
  }
}
