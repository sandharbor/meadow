/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

/** Observable stages of acquiring a Meadow bundle into Meadow-managed storage. */
export type MeadowBundleImportStage = 'locating' | 'downloading' | 'reading' | 'preparing' | 'ready' | 'failed';

export interface MeadowBundleImportResult {
  importId: string;
  /** The managed folder that becomes the imported source's directory. */
  directory: string;
  /** The published bundle name from the source files manifest. */
  bundleFolderName: string;
  /** A valid source name derived from the published bundle name. */
  suggestedSourceName: string;
  fileCount: number;
  /** Top-level folders inside the bundle folder, or the original named sources below sources/. */
  topLevelFolders: string[];
}

export interface MeadowBundleImportStatus {
  importId: string;
  input: string;
  stage: MeadowBundleImportStage;
  /** Bytes read so far while downloading or reading source files. */
  receivedBytes: number;
  /** Total bytes needed from the publisher, excluding reused files. */
  totalBytes?: number;
  /** The stage that failed, with an explanation the user can act on. */
  failedStage?: Exclude<MeadowBundleImportStage, 'ready' | 'failed'>;
  error?: string;
  result?: MeadowBundleImportResult;
}

export interface BundleVersionOffer {
  input: string;
  newerInput: string;
}
