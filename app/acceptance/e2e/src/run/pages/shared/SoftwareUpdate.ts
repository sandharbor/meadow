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

import type { Expect, Page } from "@playwright/test";
import type { SoftwareUpdateState } from "../../../../../../contracts/types/shared/app-shell/desktopBridge.js";

export type { SoftwareUpdateState };
export type SoftwareUpdateRequest = "status" | "check" | "download" | "install";

interface HostWindow {
  electronAPI?: Record<string, unknown>;
  __meadowDesktopUpdateHost?: {
    requests: SoftwareUpdateRequest[];
    report(state: SoftwareUpdateState): void;
    openFromMenu(): void;
  };
}

/**
 * A scripted desktop host for the browser-based suite. It installs the desktop
 * bridge before the app loads; the scenario then plays the main process,
 * reporting Software Update states and observing which approvals the renderer
 * sends. Nothing advances on its own.
 */
export class DesktopUpdateHost {
  constructor(
    private page: Page,
    private expect: Expect,
  ) {}

  /** Install the bridge. Call before the first navigation. */
  async install(backendConnection: { baseUrl: string; capability: string }, initial: SoftwareUpdateState) {
    await this.page.addInitScript(({ connection, initialState }) => {
      const target = window as unknown as HostWindow;
      let state = initialState;
      const stateListeners = new Set<(next: SoftwareUpdateState) => void>();
      const openListeners = new Set<() => void>();
      const requests: SoftwareUpdateRequest[] = [];
      const answer = (request: SoftwareUpdateRequest) => async () => {
        requests.push(request);
        return state;
      };
      target.__meadowDesktopUpdateHost = {
        requests,
        report(next) {
          state = next;
          stateListeners.forEach(listener => listener(next));
        },
        openFromMenu() {
          openListeners.forEach(listener => listener());
        },
      };
      target.electronAPI = {
        getBackendConnection: async () => connection,
        getTargetPageInfo: async () => null,
        onOpenFindInBundles: () => undefined,
        offOpenFindInBundles: () => undefined,
        showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
        showSaveDialog: async () => ({ canceled: true }),
        openExternal: async () => undefined,
        getAppVersion: async () => state.currentVersion,
        getUpdateState: answer("status"),
        checkForUpdate: answer("check"),
        downloadUpdate: answer("download"),
        installUpdate: answer("install"),
        onUpdateState: (listener: (next: SoftwareUpdateState) => void) => {
          stateListeners.add(listener);
          return () => stateListeners.delete(listener);
        },
        onOpenSoftwareUpdate: (listener: () => void) => {
          openListeners.add(listener);
          return () => openListeners.delete(listener);
        },
      };
    }, { connection: backendConnection, initialState: initial });
  }

  /** The main process pushes a new Software Update state. */
  async report(state: SoftwareUpdateState) {
    await this.page.evaluate((next) => {
      (window as unknown as HostWindow).__meadowDesktopUpdateHost?.report(next);
    }, state);
  }

  /** Choose Meadow > Check for Updates... in the application menu. */
  async chooseCheckForUpdatesMenuItem() {
    await this.page.evaluate(() => {
      (window as unknown as HostWindow).__meadowDesktopUpdateHost?.openFromMenu();
    });
  }

  private requests() {
    return this.page.evaluate(() => [...((window as unknown as HostWindow).__meadowDesktopUpdateHost?.requests ?? [])]);
  }

  /** The renderer has asked the host for exactly these approvals, in order (status reads excluded). */
  async expectApprovals(expected: SoftwareUpdateRequest[]) {
    await this.expect.poll(async () => (await this.requests()).filter(request => request !== "status")).toEqual(expected);
  }

  /** The renderer read the host's state once it subscribed. */
  async expectStateSubscribed() {
    await this.expect.poll(async () => (await this.requests()).includes("status")).toBe(true);
  }
}

/** The update indicator at the right end of Meadow's title bar. */
export class SoftwareUpdateIndicator {
  constructor(
    private page: Page,
    private expect: Expect,
  ) {}

  private get titleBar() {
    return this.page.getByRole("banner").filter({ hasText: "Meadow" });
  }

  private get button() {
    return this.titleBar.getByRole("button");
  }

  async expectLabel(label: string) {
    await this.expect(this.button).toHaveText(label);
  }

  async expectHidden() {
    await this.expect(this.titleBar).toBeVisible();
    await this.expect(this.button).toHaveCount(0);
  }

  /** The indicator is a control inside the window's drag region, so it must not drag the window. */
  async expectClickableInsideDragRegion() {
    await this.expect.poll(() => this.button.evaluate(element => getComputedStyle(element).getPropertyValue("-webkit-app-region"))).toBe("no-drag");
  }

  async open() {
    await this.button.click();
  }
}

/** The Software Update dialog. */
export class SoftwareUpdateDialog {
  constructor(
    private page: Page,
    private expect: Expect,
  ) {}

  private get dialog() {
    return this.page.getByRole("dialog", { name: "Software Update" });
  }

  async expectVisible() {
    await this.expect(this.dialog).toBeVisible();
  }

  async expectText(text: string | RegExp) {
    await this.expect(this.dialog.getByText(text)).toBeVisible();
  }

  async expectAction(name: "Download" | "Restart to Update" | "Try Again") {
    await this.expect(this.dialog.getByRole("button", { name, exact: true })).toBeEnabled();
  }

  async expectNoAction(name: "Download" | "Restart to Update" | "Try Again") {
    await this.expect(this.dialog.getByRole("button", { name, exact: true })).toHaveCount(0);
  }

  async choose(name: "Download" | "Restart to Update" | "Try Again") {
    await this.dialog.getByRole("button", { name, exact: true }).click();
  }

  async expectDownloadProgress(percent: number) {
    await this.expect(this.dialog.getByRole("progressbar", { name: "Download progress" })).toHaveAttribute("aria-valuenow", String(percent));
    await this.expect(this.dialog.getByText(`${percent}%`, { exact: true })).toBeVisible();
  }
}
