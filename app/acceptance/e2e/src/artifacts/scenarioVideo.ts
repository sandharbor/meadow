/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { constants, copyFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

/** How a scenario's pages are recorded. */
export interface RecordingFormat {
  /** Size of the recorded frames; the page is scaled down to fit. */
  width: number;
  height: number;
  framesPerSecond: number;
}

/**
 * Scenario recordings show the 1200×675 viewport at three-quarter size and ten
 * frames a second: sharp enough to read the page and follow what happens, at a
 * fraction of the encoding cost of full size at 25 frames a second.
 */
export const SCENARIO_RECORDING_FORMAT: RecordingFormat = { width: 900, height: 506, framesPerSecond: 10 };

export const scenarioRecordingDirectory = (testDirectory: string): string => path.join(testDirectory, '.video-recordings');

/** Recordings are scoped to their scenario and run, rather than shared temporary test output. */
export function findScenarioRecording(testDirectory: string): string | null {
  const directory = scenarioRecordingDirectory(testDirectory);
  if (!existsSync(directory)) return null;
  return readdirSync(directory).filter(file => file.endsWith('.webm'))
    .map(file => path.join(directory, file)).sort((a, b) => statSync(b).size - statSync(a).size)[0] ?? null;
}

/** A saved recording belongs to its run, even after Playwright cleans its temporary output. */
export function assembleScenarioVideo(testDirectory: string, recording: string | null): number | undefined {
  const destination = path.join(testDirectory, 'video.webm');
  if (recording) {
    try {
      copyFileSync(recording, destination, constants.COPYFILE_FICLONE);
    } catch {
      copyFileSync(recording, destination);
    }
  }
  return existsSync(destination) ? statSync(destination).size : undefined;
}
