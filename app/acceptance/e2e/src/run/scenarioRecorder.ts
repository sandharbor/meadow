/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { spawn, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { BrowserContext, CDPSession, Page } from '@playwright/test';
import type { RecordingFormat } from '../artifacts/scenarioVideo.js';

interface PlaywrightRegistry {
  findExecutable(name: string): { executablePath(): string | undefined } | undefined;
}

/** Playwright installs the ffmpeg build its own recorder uses. */
function ffmpegPath(): string {
  const requireFromPlaywright = createRequire(createRequire(import.meta.url).resolve('@playwright/test'));
  const { registry } = requireFromPlaywright('playwright-core/lib/server') as { registry: PlaywrightRegistry };
  const executable = registry.findExecutable('ffmpeg')?.executablePath();
  if (!executable || !existsSync(executable)) throw new Error('Playwright ffmpeg is not installed; run `npx playwright install ffmpeg`.');
  return executable;
}

/**
 * Records one page from Chrome's screencast into a WebM file at a fixed frame
 * rate. Chrome encodes a frame only after the previous one is acknowledged, so
 * acknowledgements are paced to the frame rate: Chrome never encodes frames
 * the recording would drop.
 */
class PageRecording {
  private readonly frameIntervalMs: number;
  private readonly encoder: ChildProcess;
  private readonly encoderExit: Promise<string | null>;
  private session: CDPSession | null = null;
  private firstFrameTime = 0;
  private lastFrame: { buffer: Buffer; time: number; frameNumber: number } | null = null;
  private lastFrameArrival = 0;
  private lastAck = 0;
  private writes: Promise<void> = Promise.resolve();
  private stopping: Promise<void> | null = null;

  constructor(private readonly page: Page, private readonly outputFile: string, private readonly format: RecordingFormat) {
    this.frameIntervalMs = 1000 / format.framesPerSecond;
    const { width, height, framesPerSecond } = format;
    // The same encoding Playwright uses for its own recordings, at this frame
    // rate. Piped images are read as 25 per second unless the input rate is given.
    this.encoder = spawn(ffmpegPath(), [
      '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(framesPerSecond), '-avioflags', 'direct',
      '-fpsprobesize', '0', '-probesize', '32', '-analyzeduration', '0', '-c:v', 'mjpeg', '-i', 'pipe:0',
      '-y', '-an', '-r', String(framesPerSecond),
      '-c:v', 'vp8', '-qmin', '0', '-qmax', '50', '-crf', '8', '-deadline', 'realtime', '-speed', '8', '-b:v', '1M',
      '-threads', '1', '-vf', `pad=${width}:${height}:0:0:gray,crop=${width}:${height}:0:0`, outputFile,
    ], { stdio: ['pipe', 'ignore', 'pipe'] });
    this.encoder.stdin?.on('error', () => { /* the encoder exited; stop() reports why */ });
    let errorOutput = '';
    this.encoder.stderr?.on('data', chunk => { errorOutput += String(chunk); });
    // Resolves with the encoder's error output when it fails, so a lost
    // recording is reported instead of silently missing from the artifacts.
    this.encoderExit = new Promise(resolve => this.encoder.once('close', code => {
      resolve(code === 0 ? null : `ffmpeg exited with ${code}: ${errorOutput.trim()}`);
    }));
  }

  async start(): Promise<void> {
    const session = await this.page.context().newCDPSession(this.page);
    this.session = session;
    session.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      if (this.stopping) return;
      const now = Date.now();
      this.addFrame(Buffer.from(data, 'base64'), metadata.timestamp ?? now / 1000);
      this.lastFrameArrival = now;
      const wait = Math.max(0, this.lastAck + this.frameIntervalMs - now);
      setTimeout(() => {
        this.lastAck = Date.now();
        if (!this.stopping) session.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
      }, wait);
    });
    await session.send('Page.startScreencast', {
      format: 'jpeg', quality: 90, maxWidth: this.format.width, maxHeight: this.format.height,
    });
  }

  /** Hold each frame on screen until the next one arrives, as a fixed-rate video must. */
  private addFrame(buffer: Buffer, time: number): void {
    if (!this.firstFrameTime) this.firstFrameTime = time;
    const frameNumber = Math.floor((time - this.firstFrameTime) * this.format.framesPerSecond);
    const previous = this.lastFrame;
    if (previous) {
      const repeats = frameNumber - previous.frameNumber;
      if (repeats > 0) this.writes = this.writes.then(() => this.write(previous.buffer, repeats));
    }
    this.lastFrame = { buffer, time, frameNumber };
  }

  private async write(buffer: Buffer, count: number): Promise<void> {
    const stdin = this.encoder.stdin;
    for (let index = 0; index < count && stdin && !stdin.destroyed; index += 1) {
      await new Promise<void>(resolve => stdin.write(buffer, () => resolve()));
    }
  }

  stop(): Promise<void> {
    this.stopping ??= (async () => {
      await this.session?.send('Page.stopScreencast').catch(() => {});
      await this.session?.detach().catch(() => {});
      if (!this.lastFrame) {
        // A page that closed before it painted anything has no recording.
        // The encoder is still waiting for its first frame, where it ignores
        // SIGTERM, so it is killed outright.
        this.encoder.kill('SIGKILL');
        await this.encoderExit;
        rmSync(this.outputFile, { force: true });
        return;
      }
      // Show the last frame for as long as it was on screen, and at least a second.
      const held = Math.max((Date.now() - this.lastFrameArrival) / 1000, 1);
      this.addFrame(Buffer.alloc(0), this.lastFrame.time + held);
      await this.writes;
      this.encoder.stdin?.end();
      const failure = await this.encoderExit;
      if (failure) throw new Error(`Recording ${this.outputFile} failed. ${failure}`);
    })();
    return this.stopping;
  }
}

/** Records every page the context opens into `directory`, one WebM per page. */
export class ContextRecorder {
  private readonly recordings: PageRecording[] = [];
  private readonly starts: Promise<void>[] = [];
  private pageCount = 0;

  private readonly format: RecordingFormat;

  constructor(context: BrowserContext, private readonly directory: string, format: RecordingFormat) {
    // The VP8 encoder needs even dimensions.
    const even = (value: number) => Math.max(2, Math.floor(value / 2) * 2);
    this.format = { ...format, width: even(format.width), height: even(format.height) };
    mkdirSync(directory, { recursive: true });
    context.on('page', page => this.record(page));
  }

  private record(page: Page): void {
    this.pageCount += 1;
    const recording = new PageRecording(page, path.join(this.directory, `page-${this.pageCount}.webm`), this.format);
    this.recordings.push(recording);
    this.starts.push(recording.start().catch(() => { /* the page closed before recording began */ }));
    page.once('close', () => { recording.stop().catch(() => { /* ContextRecorder.stop() reports it */ }); });
  }

  /** Finish every recording; call before the context closes. */
  async stop(): Promise<void> {
    await Promise.all(this.starts);
    await Promise.all(this.recordings.map(recording => recording.stop()));
  }
}
