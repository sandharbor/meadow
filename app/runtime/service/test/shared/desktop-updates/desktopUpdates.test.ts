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

import { EventEmitter } from 'events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DesktopUpdates,
  UPDATE_FAILURE_MESSAGES,
  UPDATE_POLL_INTERVAL_MS,
  type DesktopUpdater,
} from '../../../../../hosts/desktop/src/desktopUpdates';
import type { SoftwareUpdateState } from '../../../../../contracts/types/shared/app-shell/desktopBridge';

afterEach(() => {
  vi.useRealTimers();
});

const FEED = 'http://127.0.0.1:8123/metadata/test/arm64/';
const offered = {
  version: '0.6.0',
  files: [{ url: '../../../dist/Meadow-0.6.0-arm64.zip', sha512: 'verified-hash', size: 1234 }],
};

function fixture(initial: Partial<SoftwareUpdateState> = {}) {
  const updater = Object.assign(new EventEmitter(), {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    allowDowngrade: true,
    allowPrerelease: true,
    disableDifferentialDownload: false,
    checkForUpdates: vi.fn(async () => {
      updater.emit('update-available', offered);
      return null;
    }),
    downloadUpdate: vi.fn(async () => {
      updater.emit('download-progress', { percent: 42.4, transferred: 518, total: 1234, bytesPerSecond: 100 });
      updater.emit('update-downloaded', { version: '0.6.0' });
      return [];
    }),
    quitAndInstall: vi.fn(),
  });
  const changed = vi.fn<(state: SoftwareUpdateState) => void>();
  const diagnostic = vi.fn();
  const updates = new DesktopUpdates({
    updater: updater as unknown as DesktopUpdater,
    initial: { phase: 'idle', currentVersion: '0.5.61', feedUrl: FEED, ...initial },
    changed,
    diagnostic,
  });
  const phases = () => changed.mock.calls.map(([state]) => state.phase);
  return { updater, updates, changed, diagnostic, phases };
}

describe('desktop updates', () => {
  it('configures electron-updater to wait for approval and never downgrade', () => {
    const { updater } = fixture();
    expect(updater).toMatchObject({
      autoDownload: false,
      autoInstallOnAppQuit: false,
      allowDowngrade: false,
      allowPrerelease: false,
      disableDifferentialDownload: true,
    });
  });

  it('finds an update without downloading it, then downloads and restarts only when asked', async () => {
    const { updater, updates, changed } = fixture();
    await updates.check();
    expect(updates.state).toMatchObject({ phase: 'available', version: '0.6.0' });
    expect(updater.downloadUpdate).not.toHaveBeenCalled();

    await updates.download();
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ phase: 'downloading', percent: 42 }));
    expect(updates.state).toMatchObject({ phase: 'ready', version: '0.6.0', percent: 100 });
    expect(updater.quitAndInstall).not.toHaveBeenCalled();

    await updates.install();
    expect(updates.state.phase).toBe('installing');
    expect(updater.quitAndInstall).toHaveBeenCalledOnce();
  });

  it('reports that Meadow is up to date', async () => {
    const { updater, updates, phases } = fixture();
    updater.checkForUpdates.mockImplementation(async () => {
      updater.emit('update-not-available', { version: '0.5.61' });
      return null;
    });
    await updates.check();
    expect(phases()).toEqual(['checking', 'idle']);
    expect(updates.state.version).toBeUndefined();
  });

  it('checks at launch and every 60 seconds, not at 59,999 ms, and stops on quit', async () => {
    vi.useFakeTimers();
    const { updater, updates } = fixture();
    updater.checkForUpdates.mockImplementation(async () => {
      updater.emit('update-not-available', {});
      return null;
    });
    updates.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(UPDATE_POLL_INTERVAL_MS - 1);
    expect(UPDATE_POLL_INTERVAL_MS - 1).toBe(59_999);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(6);
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
    updates.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(6);
  });

  it('does not let the polling timer keep Meadow running', () => {
    vi.useFakeTimers();
    const unref = vi.fn();
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval').mockReturnValue({ unref } as unknown as ReturnType<typeof setInterval>);
    const { updates } = fixture();
    updates.start();
    expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), 60_000);
    expect(unref).toHaveBeenCalledOnce();
    setIntervalSpy.mockRestore();
  });

  it('keeps an available update visible through background refreshes and never downloads it', async () => {
    vi.useFakeTimers();
    const { updater, updates, changed } = fixture();
    updates.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(updates.state.phase).toBe('available');
    changed.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
    expect(changed.mock.calls.every(([state]) => state.phase === 'available')).toBe(true);
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
    updates.stop();
  });

  it('does not show background checks or their transient failures', async () => {
    const { updater, updates, phases, diagnostic } = fixture();
    updater.checkForUpdates.mockImplementationOnce(async () => {
      updater.emit('error', new Error('offline'));
      throw new Error('offline');
    });
    await updates.check(true);
    expect(phases()).toEqual([]);
    expect(updates.state.phase).toBe('idle');
    expect(diagnostic).toHaveBeenCalledWith('updater.failed', expect.objectContaining({ message: 'offline', trigger: 'background' }));

    await updates.check(true);
    expect(phases()).toEqual(['available']);
    updater.checkForUpdates.mockRejectedValueOnce(new Error('offline'));
    await updates.check(true);
    expect(updates.state.phase).toBe('available');
  });

  it('pauses polling while downloading or ready, and resumes after a failure', async () => {
    vi.useFakeTimers();
    const { updater, updates } = fixture();
    let finish!: () => void;
    updater.downloadUpdate.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => {
        updater.emit('error', new Error('connection reset'));
        resolve([]);
      };
    }));
    updates.start();
    await vi.advanceTimersByTimeAsync(0);
    const download = updates.download();
    await vi.advanceTimersByTimeAsync(0);
    expect(updates.state.phase).toBe('downloading');
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    finish();
    await download;
    expect(updates.state).toMatchObject({ phase: 'error', version: '0.6.0', error: UPDATE_FAILURE_MESSAGES.download });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
    expect(updates.state.phase).toBe('available');
    updates.stop();
  });

  it('serializes concurrent checks into one feed request and allows a retry after a failure', async () => {
    const { updater, updates } = fixture();
    updater.checkForUpdates.mockRejectedValueOnce(new Error('offline'));
    await Promise.all([updates.check(), updates.check(), updates.check(true)]);
    expect(updater.checkForUpdates).toHaveBeenCalledOnce();
    expect(updates.state).toMatchObject({ phase: 'error', error: UPDATE_FAILURE_MESSAGES.check });
    await updates.check();
    expect(updates.state.phase).toBe('available');
  });

  it('reports a failure that electron-updater both emits and throws only once', async () => {
    const { updater, updates, diagnostic } = fixture();
    updater.checkForUpdates.mockImplementationOnce(async () => {
      updater.emit('error', new Error('bad metadata'));
      throw new Error('bad metadata');
    });
    await updates.check();
    expect(diagnostic.mock.calls.filter(([event]) => event === 'updater.failed')).toHaveLength(1);
  });

  it('shows the outcome to a person who asks during a background refresh', async () => {
    const { updater, updates, phases } = fixture();
    let fail!: () => void;
    updater.checkForUpdates.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      fail = () => reject(new Error('offline'));
    }));
    const background = updates.check(true);
    await Promise.resolve();
    const manual = updates.check();
    expect(updates.state.phase).toBe('checking');
    fail();
    await Promise.all([background, manual]);
    expect(updater.checkForUpdates).toHaveBeenCalledOnce();
    expect(phases()).toEqual(['checking', 'error']);
  });

  it('runs a download requested during a background refresh after that refresh', async () => {
    const { updater, updates } = fixture();
    await updates.check();
    let finish!: () => void;
    updater.checkForUpdates.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => {
        updater.emit('update-available', offered);
        resolve(null);
      };
    }));
    const refresh = updates.check(true);
    const download = updates.download();
    finish();
    await Promise.all([refresh, download]);
    expect(updater.downloadUpdate).toHaveBeenCalledOnce();
    expect(updates.state.phase).toBe('ready');
  });

  it('retries a failed download by checking the feed again first', async () => {
    const { updater, updates } = fixture();
    await updates.check();
    updater.downloadUpdate.mockRejectedValueOnce(new Error('sha512 checksum mismatch'));
    await updates.download();
    expect(updates.state).toMatchObject({ phase: 'error', version: '0.6.0', error: UPDATE_FAILURE_MESSAGES.download });
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    await updates.install();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();

    await updates.download();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(2);
    expect(updates.state.phase).toBe('ready');
  });

  it('a failed check after an offer retries only the check', async () => {
    const { updater, updates } = fixture();
    await updates.check();
    updater.checkForUpdates.mockRejectedValueOnce(new Error('offline'));
    await updates.check();
    expect(updates.state).toMatchObject({ phase: 'error', version: '0.6.0', failedOperation: 'check' });
    await updates.download();
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
    await updates.check();
    expect(updates.state.phase).toBe('available');
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
  });

  it.each(['version', 'digest', 'url'])('a download retry requires new approval when the %s changes', async change => {
    const { updater, updates } = fixture();
    await updates.check();
    updater.downloadUpdate.mockRejectedValueOnce(new Error('offline'));
    await updates.download();
    updater.checkForUpdates.mockImplementationOnce(async () => {
      updater.emit('update-available', {
        ...offered,
        version: change === 'version' ? '0.6.1' : offered.version,
        files: [{ ...offered.files[0], ...(change === 'digest' ? { sha512: 'different-bytes' } : change === 'url' ? { url: '../../../dist/other.zip' } : {}) }],
      });
      return null;
    });
    await updates.download();
    expect(updates.state.phase).toBe('available');
    expect(updater.downloadUpdate).toHaveBeenCalledOnce();
    await updates.download();
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(2);
  });

  it('keeps the downloaded update and Meadow running when installation fails', async () => {
    const { updater, updates } = fixture();
    await updates.check();
    await updates.download();
    updater.quitAndInstall.mockImplementationOnce(() => {
      throw new Error('code signature does not satisfy the designated requirement');
    });
    await updates.install();
    expect(updates.state).toMatchObject({ phase: 'error', version: '0.6.0', error: UPDATE_FAILURE_MESSAGES.install });
    expect(updates.state.failedOperation).toBe('install');
    await updates.check(true);
    expect(updater.checkForUpdates).toHaveBeenCalledOnce();
    await updates.download();
    expect(updater.downloadUpdate).toHaveBeenCalledOnce();
    await updates.install();
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(2);
    // Squirrel.Mac reports some failures after quitAndInstall returns.
    const late = fixture();
    await late.updates.check();
    await late.updates.download();
    await late.updates.install();
    late.updater.emit('error', new Error('native update failed'));
    expect(late.updates.state).toMatchObject({ phase: 'error', error: UPDATE_FAILURE_MESSAGES.install });
    late.updater.emit('error', new Error('native helper reported the same failure again'));
    expect(late.updates.state).toMatchObject({ phase: 'error', failedOperation: 'install' });
  });

  it('honors a restart click received before the download promise settles', async () => {
    const { updates, updater } = fixture();
    await updates.check();
    let finish!: () => void;
    updater.downloadUpdate.mockImplementationOnce(async () => {
      updater.emit('update-downloaded', { version: '0.6.0' });
      await new Promise<void>(resolve => { finish = resolve; });
      return [];
    });
    const download = updates.download();
    await Promise.resolve();
    expect(updates.state.phase).toBe('ready');
    const installation = updates.install();
    finish();
    await Promise.all([download, installation]);
    expect(updater.quitAndInstall).toHaveBeenCalledOnce();
  });

  it('ignores approvals that do not match the current phase', async () => {
    const { updater, updates } = fixture();
    await updates.download();
    await updates.install();
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    const disabled = fixture({ phase: 'disabled', reason: 'This build has no update feed.' });
    disabled.updates.start();
    await disabled.updates.check();
    expect(disabled.updater.checkForUpdates).not.toHaveBeenCalled();
  });

  it('records a correlated updater trace with the resolved artifact URL', async () => {
    const { updates, diagnostic } = fixture({ overridden: true });
    await updates.check(true);
    await updates.download();
    await updates.install();
    expect(diagnostic).toHaveBeenCalledWith('updater.check.started', expect.objectContaining({
      checkId: 1,
      trigger: 'background',
      overridePresent: 'true',
      metadataUrl: 'http://127.0.0.1:8123/metadata/test/arm64/latest-mac.yml',
    }));
    expect(diagnostic).toHaveBeenCalledWith('updater.check.result', expect.objectContaining({
      checkId: 1,
      currentVersion: '0.5.61',
      latestVersion: '0.6.0',
      decision: 'update-available',
      artifactUrl: 'http://127.0.0.1:8123/dist/Meadow-0.6.0-arm64.zip',
      sha512: 'verified-hash',
      size: 1234,
    }));
    expect(diagnostic).toHaveBeenCalledWith('updater.download.progress', expect.objectContaining({ percent: 42, targetVersion: '0.6.0' }));
    expect(diagnostic).toHaveBeenCalledWith('updater.restarting', {
      currentVersion: '0.5.61',
      targetVersion: '0.6.0',
      artifactUrl: 'http://127.0.0.1:8123/dist/Meadow-0.6.0-arm64.zip',
    });
    const events = diagnostic.mock.calls.map(([event]) => event as string);
    expect(events.every(event => event.startsWith('updater.'))).toBe(true);
    expect(events.indexOf('updater.download.started')).toBeLessThan(events.indexOf('updater.download.progress'));
    expect(events.indexOf('updater.download.completed')).toBeLessThan(events.indexOf('updater.restarting'));
  });
});
