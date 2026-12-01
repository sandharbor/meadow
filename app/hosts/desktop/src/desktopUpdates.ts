/*
Copyright 2026 Sand Harbor Software, LLC

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import type { AppUpdater } from 'electron-updater';
import type { SoftwareUpdatePhase, SoftwareUpdateState } from '../../../contracts/types/shared/app-shell/desktopBridge';
import type { UpdaterDiagnostic } from './updaterDiagnostics';

/** The part of electron-updater's AppUpdater this controller drives. Tests pass a fake. */
export type DesktopUpdater = Pick<AppUpdater,
  | 'on'
  | 'checkForUpdates'
  | 'downloadUpdate'
  | 'quitAndInstall'
  | 'autoDownload'
  | 'autoInstallOnAppQuit'
  | 'allowDowngrade'
  | 'allowPrerelease'
  | 'disableDifferentialDownload'>;

export interface DesktopUpdatesOptions {
  updater: DesktopUpdater;
  initial: SoftwareUpdateState;
  changed(state: SoftwareUpdateState): void;
  diagnostic: UpdaterDiagnostic;
}

interface UpdateInfoLike {
  version?: string;
  path?: string;
  files?: Array<{ url: string; sha512?: string; size?: number }>;
}

type Activity = 'check' | 'download' | 'install';
type Trigger = 'manual' | 'background';

export const UPDATE_POLL_INTERVAL_MS = 60_000;

export const UPDATE_FAILURE_MESSAGES: Record<Activity, string> = {
  check: 'Meadow could not check for updates. Check your internet connection and try again.',
  download: 'The update could not be downloaded. Meadow is unchanged; try again.',
  install: 'The update could not be installed. Meadow is unchanged; try again.',
};

/** Phases in which a check would interrupt or contradict the person's update. */
const CHECK_BLOCKING_PHASES: readonly SoftwareUpdatePhase[] = ['disabled', 'downloading', 'ready', 'installing'];
/** Phases in which the timer refreshes the feed. */
const POLLING_PHASES: readonly SoftwareUpdatePhase[] = ['idle', 'error', 'available'];

/**
 * One serialized Software Update flow shared by the application menu, the
 * title-bar indicator, the dialog and the one-minute background check.
 *
 * The app only fetches metadata on its own. Downloading and restarting each
 * need the person's approval. Background checks never replace what the person
 * sees with "checking" or a transient failure, so an available update stays
 * visible while it is refreshed.
 */
export class DesktopUpdates {
  state: SoftwareUpdateState;
  private operation: Promise<void> | null = null;
  private activity: Activity | null = null;
  private trigger: Trigger | null = null;
  private operationFailed = false;
  private timer?: ReturnType<typeof setInterval>;
  private checkId = 0;
  private artifactUrl = '';
  private releaseIdentity = '';
  private progressBucket = -1;

  constructor(private readonly options: DesktopUpdatesOptions) {
    this.state = options.initial;
    const updater = options.updater;
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowDowngrade = false;
    updater.allowPrerelease = false;
    // Releases publish a complete ZIP and no blockmaps.
    updater.disableDifferentialDownload = true;

    updater.on('update-available', info => {
      this.result(info, 'update-available');
      this.set({ phase: 'available', version: info.version, error: undefined, percent: undefined, failedOperation: undefined });
    });
    updater.on('update-not-available', info => {
      this.result(info, 'no-update');
      this.set({ phase: 'idle', version: undefined, error: undefined, percent: undefined, failedOperation: undefined });
    });
    updater.on('download-progress', progress => {
      if (this.state.phase !== 'downloading') return;
      const percent = Math.max(0, Math.min(100, Math.round(progress.percent)));
      const bucket = Math.floor(percent / 10);
      if (bucket !== this.progressBucket) {
        this.progressBucket = bucket;
        this.options.diagnostic('updater.download.progress', {
          percent,
          targetVersion: this.state.version ?? '',
          transferred: progress.transferred ?? 0,
          total: progress.total ?? 0,
          bytesPerSecond: progress.bytesPerSecond ?? 0,
        });
      }
      if (percent !== this.state.percent) this.set({ percent });
    });
    updater.on('update-downloaded', info => {
      this.options.diagnostic('updater.download.completed', {
        targetVersion: info.version,
        artifactUrl: this.artifactUrl,
      });
      this.set({ phase: 'ready', version: info.version, percent: 100, error: undefined });
    });
    updater.on('error', error => this.failure(error));
  }

  /** Checks the feed. Background checks keep the visible state until there is a result. */
  check(background = false): Promise<void> {
    if (this.state.phase === 'error' && this.state.failedOperation === 'install') return Promise.resolve();
    if (CHECK_BLOCKING_PHASES.includes(this.state.phase)) return this.operation ?? Promise.resolve();
    if (this.operation) {
      // A person asking during a background refresh joins it and sees its outcome.
      if (!background && this.activity === 'check' && this.trigger === 'background') {
        this.trigger = 'manual';
        if (this.state.phase !== 'available') this.set({ phase: 'checking', error: undefined, percent: undefined });
      }
      return this.operation;
    }
    return this.run('check', background ? 'background' : 'manual', async () => {
      if (!background && this.state.phase !== 'available') {
        this.set({ phase: 'checking', error: undefined, percent: undefined });
      }
      this.checkId += 1;
      this.options.diagnostic('updater.check.started', {
        checkId: this.checkId,
        currentVersion: this.state.currentVersion,
        trigger: background ? 'background' : 'manual',
        overridePresent: String(this.state.overridden ?? false),
        feedUrl: this.state.feedUrl ?? '',
        metadataUrl: this.state.feedUrl ? new URL('latest-mac.yml', this.state.feedUrl).href : '',
      });
      await this.options.updater.checkForUpdates();
      // An inactive updater resolves without reporting a result.
      if (this.state.phase === 'checking') this.set({ phase: 'idle' });
    });
  }

  /** Downloads the available release. After a failure, checks again first. */
  async download(): Promise<void> {
    const approvedIdentity = this.releaseIdentity;
    if (this.state.phase !== 'available' && !(this.state.phase === 'error' && this.state.failedOperation === 'download')) return;
    if (this.operation) await this.operation;
    if (this.state.phase === 'error') await this.check();
    // A refresh may have offered different bytes, even at the same version.
    // Show that offer and wait for a new Download approval.
    if (this.state.phase !== 'available' || this.operation || this.releaseIdentity !== approvedIdentity) return;
    await this.run('download', 'manual', async () => {
      this.set({ phase: 'downloading', error: undefined, percent: 0, failedOperation: undefined });
      this.progressBucket = -1;
      this.options.diagnostic('updater.download.started', {
        targetVersion: this.state.version ?? '',
        artifactUrl: this.artifactUrl,
      });
      await this.options.updater.downloadUpdate();
    });
  }

  /** Quits Meadow and installs the downloaded release. */
  async install(): Promise<void> {
    // update-downloaded can reach the renderer before downloadUpdate settles.
    if (this.operation) await this.operation;
    if ((this.state.phase !== 'ready' && !(this.state.phase === 'error' && this.state.failedOperation === 'install')) || this.operation) return;
    await this.run('install', 'manual', async () => {
      this.set({ phase: 'installing', error: undefined, failedOperation: undefined });
      this.options.diagnostic('updater.restarting', {
        currentVersion: this.state.currentVersion,
        targetVersion: this.state.version ?? '',
        artifactUrl: this.artifactUrl,
      });
      this.options.updater.quitAndInstall();
    });
  }

  /** Checks at launch and then every minute while nothing is in progress. */
  start(): void {
    if (this.state.phase === 'disabled' || this.timer) return;
    this.options.diagnostic('updater.polling.started', {
      intervalMs: UPDATE_POLL_INTERVAL_MS,
      autoDownload: 'false',
      autoInstallOnAppQuit: 'false',
    });
    void this.check(true);
    this.timer = setInterval(() => {
      if (POLLING_PHASES.includes(this.state.phase)) void this.check(true);
    }, UPDATE_POLL_INTERVAL_MS);
    this.timer.unref?.();
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = undefined;
    this.options.diagnostic('updater.polling.stopped', { phase: this.state.phase });
  }

  private run(activity: Activity, trigger: Trigger, work: () => Promise<void>): Promise<void> {
    this.activity = activity;
    this.trigger = trigger;
    this.operationFailed = false;
    const operation = (async () => {
      try {
        await work();
      } catch (error) {
        // electron-updater both emits 'error' and rejects; report the failure once.
        if (!this.operationFailed) this.failure(error);
      } finally {
        this.activity = null;
        this.trigger = null;
        this.operation = null;
      }
    })();
    this.operation = operation;
    return operation;
  }

  private result(info: UpdateInfoLike | undefined, decision: string): void {
    this.releaseIdentity = JSON.stringify([info?.version, info?.path, info?.files]);
    const file = info?.files?.find(candidate => /\.zip(?:$|\?)/.test(candidate.url)) ?? info?.files?.[0];
    const artifactPath = file?.url ?? info?.path;
    try {
      this.artifactUrl = artifactPath && this.state.feedUrl ? new URL(artifactPath, this.state.feedUrl).href : artifactPath ?? '';
    } catch {
      this.artifactUrl = artifactPath ?? '';
    }
    this.options.diagnostic('updater.check.result', {
      checkId: this.checkId,
      currentVersion: this.state.currentVersion,
      latestVersion: info?.version ?? 'unknown',
      decision,
      artifactUrl: this.artifactUrl,
      sha512: file?.sha512 ?? '',
      size: file?.size ?? 0,
    });
  }

  private set(change: Partial<SoftwareUpdateState>): void {
    if (change.phase && change.phase !== this.state.phase) {
      this.options.diagnostic('updater.state.changed', {
        previousPhase: this.state.phase,
        phase: change.phase,
        targetVersion: (('version' in change ? change.version : this.state.version) ?? ''),
      });
    }
    this.state = { ...this.state, ...change };
    this.options.changed(this.state);
  }

  private failure(error: unknown): void {
    if (this.activity) this.operationFailed = true;
    const message = error instanceof Error ? error.message : String(error);
    this.options.diagnostic('updater.failed', {
      message,
      phase: this.state.phase,
      activity: this.activity ?? 'none',
      trigger: this.trigger ?? 'none',
      targetVersion: this.state.version ?? '',
      checkId: this.checkId,
    });
    // A failed background refresh is evidence, not news: keep what the person sees.
    if (this.activity === 'check' && this.trigger === 'background') return;
    const activity: Activity = this.activity ?? this.state.failedOperation
      ?? (this.state.phase === 'installing' || this.state.phase === 'ready' ? 'install'
        : this.state.phase === 'downloading' ? 'download' : 'check');
    this.set({ phase: 'error', error: UPDATE_FAILURE_MESSAGES[activity], failedOperation: activity, percent: undefined });
  }
}
