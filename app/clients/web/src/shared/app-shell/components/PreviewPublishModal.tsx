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

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { AppShellComponentGenerationProgress as GenerationProgress } from '../../../areas/bundle/generation/exported.js';
import { AppShellComponentSaveLocallyTab as SaveLocallyTab } from '../../../areas/bundle/sharing/exported.js';
import { AppShellComponentAdvancedTab as AdvancedTab } from '../../../areas/bundle/sharing/exported.js';
import { useAppShellStatePublishingTab } from '../../../areas/bundle/sharing/exported.js';
import { AppShellComponentCustomizeSidebar as CustomizeSidebar } from '../../../areas/bundle/generation/exported.js';
import { AppShellComponentUntrackedPagesButton as UntrackedPagesButton } from '../../../areas/bundle/review/exported.js';
import { AppShellComponentPreviewChangesTab as PreviewChangesTab } from '../../../areas/bundle/review/exported.js';
import { AppShellComponentVersionsTab as VersionsTab } from '../../../areas/bundle/review/exported.js';
import { appShellQueryCasualVersionName as casualVersionName, appShellQueryVersionCreatedDate as versionCreatedDate } from '../../../areas/bundle/review/exported.js';
import type { ComparedFileReference, ConfigFileExplorerApi, FileContentResponse, FileNodeComparison, OriginalContentResponse } from '../../../../shared_components/ConfigFileExplorer/index';
import { encodePathForUrl } from '../../../../../../shared_code/utils/urlUtils';
import { apiRequest, AuthenticatedEventSource } from '../../utils/apiClient';
import { logger } from '../../utils/logger';
import { openExternal } from '../../utils/openExternal';
import { DisabledTooltip } from '../../components/DisabledTooltip';
import Modal from '../../components/Modal';
import { ModalTab } from '../../components/ModalTab.js';
import type { AppShellTypeOpenKnowledgeFormatSettings as OpenKnowledgeFormatSettings } from '../../../areas/bundle/generation/exported.js';
import { useLinkedSurface } from '../../places/placeContext.js';

type OverrideSetting = 'inherit' | 'enabled' | 'disabled';
type TopLevelTab = 'review' | 'share';
type PreviewSubTab = 'bundlePreview' | 'changes' | 'versions';
type ShareSubTab = 'localExport' | 'publish' | 'advanced';
export type PreviewModalTab = PreviewSubTab | ShareSubTab;

interface PreviewNavigation {
  entries: string[];
  index: number;
  frameUrl: string | null;
  pendingUrl: string | null;
}

function previewPageKey(href: string): string {
  const url = new URL(href);
  url.searchParams.delete('_t');
  url.searchParams.delete('meadowPreviewToken');
  return url.toString();
}

function replacePreviewPage(navigation: PreviewNavigation, href: string): PreviewNavigation {
  const entries = [...navigation.entries];
  const index = navigation.index < 0 ? 0 : navigation.index;
  entries[index] = href;
  return { entries, index, frameUrl: href, pendingUrl: href };
}

interface OpenKnowledgeFormatRename {
  sourcePath: string;
  originalOutputPath: string;
  finalOutputPath: string;
  reason: 'reserved-filename';
}

interface ShareVersionOption {
  versionId: string;
  createdAt: string;
  localFilesState: 'present' | 'deleted';
  displayState: string;
  savedGenerationId: string | null;
}

interface ShareVersionSelectorProps {
  intent: 'publish' | 'export';
  versions: ShareVersionOption[];
  selectedVersionId: string | null;
  onChange: (versionId: string | null) => void;
}

const ShareVersionSelector: React.FC<ShareVersionSelectorProps> = ({
  intent,
  versions,
  selectedVersionId,
  onChange,
}) => {
  if (versions.length <= 1) return null;

  const selectedIndex = versions.findIndex(version => version.versionId === selectedVersionId);
  const selected = selectedIndex >= 0 ? versions[selectedIndex] : null;
  const currentIndex = versions.length - 1;
  const currentName = casualVersionName(currentIndex);
  const selectedName = selectedIndex >= 0 ? casualVersionName(selectedIndex) : null;
  const actionLabel = intent === 'publish' ? 'publish' : 'export';
  const actionPresentParticiple = intent === 'publish' ? 'Publishing' : 'Exporting';

  return (
    <div className="mb-3 rounded border border-neutral-200 bg-neutral-50 px-3 py-2">
      <div className="flex items-center gap-3">
        <label htmlFor="share-version-selector" className="text-sm font-medium text-neutral-700">
          Version to {actionLabel}
        </label>
        <select
          id="share-version-selector"
          value={selectedVersionId ?? ''}
          onChange={event => onChange(event.target.value || null)}
          className="rounded border border-neutral-300 bg-white px-2 py-1 text-sm"
        >
          {versions
            .map((version, manifestIndex) => ({ version, manifestIndex }))
            .reverse()
            .map(({ version, manifestIndex }) => (
              <option key={version.versionId} value={version.versionId} disabled={version.localFilesState === 'deleted'}>
                {casualVersionName(manifestIndex)} — {versionCreatedDate(version.createdAt)}{version === versions.at(-1) ? ' — current' : ''}{version.localFilesState === 'deleted' ? ' — locally deleted' : ''}
              </option>
            ))}
        </select>
        {!selected && <span className="text-xs text-danger-700">Generate and save a version before sharing.</span>}
        {selected?.localFilesState === 'deleted' && <span className="text-xs text-danger-700">This version is no longer available locally.</span>}
        {selected && selected.localFilesState !== 'deleted' && !selected.savedGenerationId && <span className="text-xs text-danger-700">Save this generated version before sharing it.</span>}
      </div>
      {selected?.localFilesState === 'present' && selected.savedGenerationId && selectedIndex < currentIndex && (
        <p className="mt-2 text-xs font-medium text-warning-800" role="status">
          {actionPresentParticiple} will use {selectedName}, an older generated version. The current generated version is {currentName}.
        </p>
      )}
    </div>
  );
};

interface PreviewPublishModalProps {
  onClose: () => void;
  slug: string;

  // Optional initial context (for "Preview from page")
  startPage?: { title: string; sourceGraphSubdirectory?: string; sourceId?: string };

  // Publish options (parent manages these across app)
  globalGenerationOptions: {
    breadcrumbsEnabled: boolean;
    backlinksEnabled: boolean;
    tagsEnabled: boolean;
    searchEnabled: boolean;
    hoverPreviewEnabled: boolean;
    folderNavigationEnabled: boolean;
    sourcesExportEnabled: boolean;
    sourceFilesEnabled: boolean;
    openKnowledgeFormatEnabled: boolean;
    spacedRepetitionEnabled: boolean;
  };
  bundleGenerationOptions: {
    breadcrumbsSetting: OverrideSetting;
    backlinksSetting: OverrideSetting;
    tagsSetting: OverrideSetting;
    searchSetting: OverrideSetting;
    hoverPreviewSetting: OverrideSetting;
    folderNavigationSetting: OverrideSetting;
    sourcesExportSetting: OverrideSetting;
    sourceFilesSetting: OverrideSetting;
    openKnowledgeFormatSetting: OverrideSetting;
    spacedRepetitionSetting: OverrideSetting;
  };
  globalSrsTags: string[];
  bundleSrsTagsOverride: string[] | null;
  onGlobalGenerationOptionChange: (option: 'breadcrumbs' | 'backlinks' | 'tags' | 'search' | 'hoverPreview' | 'folderNavigation' | 'sourcesExport' | 'sourceFiles' | 'openKnowledgeFormat' | 'spacedRepetition', enabled: boolean) => Promise<void>;
  onBundleGenerationOptionChange: (option: 'breadcrumbs' | 'backlinks' | 'tags' | 'search' | 'hoverPreview' | 'folderNavigation' | 'sourcesExport' | 'sourceFiles' | 'openKnowledgeFormat' | 'spacedRepetition', setting: OverrideSetting) => Promise<void>;
  onGlobalSrsTagsChange: (tags: string[]) => Promise<void>;
  onBundleSrsTagsChange: (tags: string[] | null) => Promise<void>;
  onBundleOkfLogSettingsChange: (settings: OpenKnowledgeFormatSettings) => Promise<void>;
  onBundleOkfEnable: (setting: OverrideSetting, settings: OpenKnowledgeFormatSettings) => Promise<void>;

  // Callbacks for coordination
  onBusyChange: (busy: boolean) => void;
  onAuthError: () => void;
  onPublishSuccess?: () => void;

  // Trigger to retry publish after auth error is resolved (increment to trigger)
  retryPublishTrigger?: number;

  // Untracked pages integration
  untrackedNodeCount: number;
  sensitivityCount?: number;
  onReviewSensitivity?: () => void;
  onShowUntrackedNodes: () => void;

  // URL param syncing
  onTabChange?: (tab: PreviewModalTab) => void;
  initialTab?: PreviewModalTab;
  /** Open with the Customize panel showing, as a place link may ask. */
  initialCustomize?: boolean;
  onCustomizeChange?: (open: boolean) => void;

  // Hooks status
  hooksHaveErrors: boolean;
}

const PreviewPublishModal: React.FC<PreviewPublishModalProps> = ({
  onClose,
  slug,
  startPage,
  globalGenerationOptions,
  bundleGenerationOptions,
  globalSrsTags,
  bundleSrsTagsOverride,
  onGlobalGenerationOptionChange,
  onBundleGenerationOptionChange,
  onGlobalSrsTagsChange,
  onBundleSrsTagsChange,
  onBundleOkfLogSettingsChange,
  onBundleOkfEnable,
  onBusyChange,
  onAuthError,
  onPublishSuccess,
  retryPublishTrigger,
  untrackedNodeCount,
  onShowUntrackedNodes,
  sensitivityCount = 0,
  onReviewSensitivity,
  onTabChange,
  initialTab,
  initialCustomize,
  onCustomizeChange,
  hooksHaveErrors,
}) => {
  // Preview operations state
  const [isRegeneratingPreview, setIsRegeneratingPreview] = useState(false);
  const isRegeneratingPreviewRef = useRef(false);
  const pendingRegenerationRef = useRef(false);
  const [previewResult, setPreviewResult] = useState<{
    success: boolean;
    error?: string;
    traversalPageUrl?: string;
  } | null>(null);
  const [previewProgress, setPreviewProgress] = useState<{
    stage: string;
    message: string;
    progress?: { current: number; total: number; percent: number };
    result?: { success: boolean; traversalPageUrl?: string; error?: string };
  } | null>(null);

  // Busy flag that the provider tab bubbles up (publish/delete/sync in-flight).
  const [providerBusy, setProviderBusy] = useState(false);

  // UI state
  const [topLevelTab, setTopLevelTab] = useState<TopLevelTab>(() => {
    if (initialTab === 'localExport' || initialTab === 'publish' || initialTab === 'advanced') return 'share';
    return 'review';
  });
  const [previewSubTab, setPreviewSubTab] = useState<PreviewSubTab>(
    initialTab === 'bundlePreview' || initialTab === 'changes' || initialTab === 'versions'
      ? initialTab
      : 'bundlePreview'
  );
  const [shareSubTab, setShareSubTab] = useState<ShareSubTab>(
    initialTab === 'localExport' || initialTab === 'publish' || initialTab === 'advanced'
      ? (initialTab as ShareSubTab)
      : 'publish'
  );
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [_isIframeLoading, setIsIframeLoading] = useState(false);
  const [previewNavigation, setPreviewNavigation] = useState<PreviewNavigation>({
    entries: [], index: -1, frameUrl: null, pendingUrl: null,
  });
  const currentPreviewUrl = previewNavigation.entries[previewNavigation.index] ?? null;
  const canPreviewBack = previewNavigation.index > 0;
  const canPreviewForward = previewNavigation.index < previewNavigation.entries.length - 1;
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [isCustomizeSidebarOpen, setIsCustomizeSidebarOpen] = useState(initialCustomize === true);
  useEffect(() => { onCustomizeChange?.(isCustomizeSidebarOpen); }, [isCustomizeSidebarOpen, onCustomizeChange]);
  const [customizeSidebarAutoShownDismissed, setCustomizeSidebarAutoShownDismissed] = useState<boolean | null>(null);
  const [customizeSidebarWidth, setCustomizeSidebarWidth] = useState(380);
  const [changesInitialFile, setChangesInitialFile] = useState<string | undefined>(undefined);
  const [previewRootPath, setPreviewRootPath] = useState<string>('');
  const [changedFiles, setChangedFiles] = useState<Set<string>>(new Set());
  const [changedFilesReady, setChangedFilesReady] = useState(false);
  // Logical generated-file changes against the comparison baseline. A deletion
  // and an addition at one path are two changes; a move counts once.
  const [changeCount, setChangeCount] = useState(0);
  // Save state is independent of the comparison: a new version can have no
  // site differences from its predecessor and still be unsaved.
  const [currentVersionSaved, setCurrentVersionSaved] = useState<boolean | null>(null);
  const [impactedPages, setImpactedPages] = useState<string[]>([]);
  const [impactedPagesTotal, setImpactedPagesTotal] = useState(0);
  const changedFilesSnapshotRef = useRef<Set<string> | null>(null);
  const [openKnowledgeFormatRenames, setOpenKnowledgeFormatRenames] = useState<OpenKnowledgeFormatRename[]>([]);
  const [isOkfRenameModalOpen, setIsOkfRenameModalOpen] = useState(false);

  const needsSave = currentVersionSaved === null ? changedFiles.size > 0 : !currentVersionSaved;

  // Save changes state
  const [isSavingChanges, setIsSavingChanges] = useState(false);
  const [saveChangesMessage, setSaveChangesMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isCreateVersionOpen, setIsCreateVersionOpen] = useState(false);
  const [isCreatingVersion, setIsCreatingVersion] = useState(false);
  const [createVersionNote, setCreateVersionNote] = useState('');
  const [confirmNoGeneratedChanges, setConfirmNoGeneratedChanges] = useState(false);
  const [versionsRefreshKey, setVersionsRefreshKey] = useState(0);
  const [shareVersions, setShareVersions] = useState<ShareVersionOption[]>([]);
  const [selectedShareVersionId, setSelectedShareVersionId] = useState<string | null>(null);
  const generatedVersionLabels = useMemo(
    () => Object.fromEntries(shareVersions.map((version, index) => [version.versionId, casualVersionName(index)])),
    [shareVersions],
  );

  // "Done" animation state
  const [showPreviewDone, setShowPreviewDone] = useState(false);
  const [previewDoneIsFading, setPreviewDoneIsFading] = useState(false);
  const previewDoneTimeoutsRef = useRef<{ fade?: number; hide?: number }>({});

  // Refresh key for preview changes tab (increment to force tree refresh)
  const [changesTabRefreshKey, setChangesTabRefreshKey] = useState(0);
  const [previewPageRefreshKey, setPreviewPageRefreshKey] = useState(0);
  const selectedChangeFileRef = useRef<string | null>(null);
  const handleSelectedChangeFile = useCallback((filePath: string) => {
    selectedChangeFileRef.current = filePath;
  }, []);
  const [hasOpenedChanges, setHasOpenedChanges] = useState(false);
  useEffect(() => {
    if (previewSubTab === 'changes') setHasOpenedChanges(true);
  }, [previewSubTab]);

  const resetVersionChanges = useCallback(() => {
    // Cached file selections belong to the previous version's directory.
    // Reopen Changes from a fresh tree after creating, restoring, or canceling a version.
    setHasOpenedChanges(false);
    setChangesInitialFile(undefined);
    selectedChangeFileRef.current = null;
    setChangesTabRefreshKey(previous => previous + 1);
    setPreviewNavigation(current => {
      const href = current.entries[current.index];
      if (!href) return current;
      const url = new URL(href);
      url.searchParams.set('_t', Date.now().toString());
      return replacePreviewPage(current, url.toString());
    });
  }, []);

  // Notify parent of busy state changes
  useEffect(() => {
    onBusyChange(isRegeneratingPreview || providerBusy);
  }, [isRegeneratingPreview, providerBusy, onBusyChange]);

  // The preview iframe can become usable before generation has completely
  // finished. If the modal is closed during that window, make sure the busy
  // state it reported to the still-mounted editor does not remain latched.
  useEffect(() => () => onBusyChange(false), [onBusyChange]);

  // Notify parent of tab changes
  useEffect(() => {
    const combinedTab: PreviewModalTab = topLevelTab === 'share' ? shareSubTab : previewSubTab;
    onTabChange?.(combinedTab);
  }, [topLevelTab, previewSubTab, shareSubTab, onTabChange]);

  useEffect(() => {
    let cancelled = false;
    apiRequest(`bundles/${slug}/review/versions`)
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Failed to load shareable versions');
        if (cancelled) return;
        const loaded = (data.versions ?? []) as ShareVersionOption[];
        setShareVersions(loaded);
        setSelectedShareVersionId(loaded.at(-1)?.versionId ?? null);
      })
      .catch(error => logger.error('Failed to load versions for Share:', error));
    return () => { cancelled = true; };
  }, [slug, versionsRefreshKey, changesTabRefreshKey]);

  // Auto-open customize sidebar on first-ever bundle preview modal open
  useEffect(() => {
    const load = async () => {
      try {
        const res = await apiRequest(`app-config`);
        if (res.ok) {
          const cfg = await res.json();
          const dismissed = cfg.calloutDismissals?.customizeSidebarAutoShown === true;
          setCustomizeSidebarAutoShownDismissed(dismissed);
          if (!dismissed) {
            setIsCustomizeSidebarOpen(true);
          }
        }
      } catch {
        // If we can't load config, don't auto-open
      }
    };
    load();
  }, []);

  // Helper to collect all changed files from tree
  const collectChangedFiles = useCallback((nodes: { path: string; gitStatus?: string; children?: { path: string; gitStatus?: string; children?: unknown[] }[] }[]): string[] => {
    const changed: string[] = [];
    for (const node of nodes) {
      if (node.gitStatus && node.gitStatus !== 'has-changes') {
        changed.push(node.path);
      }
      if (node.children) {
        changed.push(...collectChangedFiles(node.children as { path: string; gitStatus?: string; children?: { path: string; gitStatus?: string; children?: unknown[] }[] }[]));
      }
    }
    return changed;
  }, []);

  // API adapter for preview file explorer (used in changes tab)
  const previewFileExplorerApi: ConfigFileExplorerApi = useMemo(() => ({
    fetchTree: async (options) => {
      const params = new URLSearchParams();
      if (options?.changedOnly) params.set('changedOnly', 'true');
      const url = `bundles/${slug}/review/preview-files/tree${params.toString() ? `?${params}` : ''}`;
      const res = await apiRequest(url);
      if (!res.ok) throw new Error('Failed to fetch preview file tree');
      const data = await res.json();
      // Capture root path and changed files for use in preview tab
      setPreviewRootPath(data.root || '');
      setChangedFiles(new Set(collectChangedFiles(data.tree || [])));
      if (options?.changedOnly) {
        setChangeCount(data.comparison?.counts?.total ?? collectChangedFiles(data.tree || []).length);
        setCurrentVersionSaved(typeof data.saveState?.saved === 'boolean' ? data.saveState.saved : null);
      }
      return data;
    },
    fetchContent: async (path: string) => {
      const res = await apiRequest(`bundles/${slug}/review/file-content?path=${encodeURIComponent(path)}`);
      if (!res.ok) throw new Error('Failed to fetch file content');
      return res.json();
    },
    fetchOriginal: async (path: string) => {
      const res = await apiRequest(`bundles/${slug}/review/file-original?path=${encodeURIComponent(path)}`);
      if (!res.ok) {
        return { content: null, path, isNew: true };
      }
      return res.json();
    },
    fetchDirLog: async (dirPath: string, limit = 50) => {
      const res = await apiRequest(
        `bundles/${slug}/review/git/dir-log?dir=${encodeURIComponent(dirPath)}&limit=${encodeURIComponent(String(limit))}`
      );
      if (!res.ok) throw new Error('Failed to fetch directory log');
      return res.json();
    },
    fetchCommitFiles: async (sha: string, contextDir: string) => {
      const res = await apiRequest(
        `bundles/${slug}/review/git/commit-files?sha=${encodeURIComponent(sha)}&contextDir=${encodeURIComponent(contextDir)}`
      );
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`Failed to fetch commit files (${res.status}): ${body || res.statusText}`);
      }
      return res.json();
    },
    fetchCommitFileContent: async (sha: string, pathStr: string, contextDir?: string) => {
      const params = new URLSearchParams({ sha, path: pathStr });
      if (contextDir) params.set('contextDir', contextDir);
      const res = await apiRequest(`bundles/${slug}/review/git/commit-file-content?${params.toString()}`);
      if (!res.ok) throw new Error('Failed to fetch commit file content');
      return res.json();
    },
    fetchCommitFileOriginal: async (sha: string, pathStr: string, parentSha?: string | null, contextDir?: string) => {
      const params = new URLSearchParams({ sha, path: pathStr });
      if (parentSha) params.set('parentSha', parentSha);
      if (contextDir) params.set('contextDir', contextDir);
      const res = await apiRequest(`bundles/${slug}/review/git/commit-file-original?${params.toString()}`);
      if (!res.ok) {
        return { content: null, path: pathStr, isNew: true };
      }
      return res.json();
    },
    fetchComparedContents: async (comparison: FileNodeComparison) => {
      const read = async (reference: ComparedFileReference) => {
        const params = new URLSearchParams({
          endpoint: reference.endpoint,
          path: reference.path,
          objectId: reference.objectId,
          versionId: reference.versionId ?? '',
        });
        const res = await apiRequest(`bundles/${slug}/review/generated-changes/file?${params.toString()}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to read compared file');
        if (data.stale) throw new Error('This generated file changed after the comparison was loaded. Refresh Changes to see the latest comparison.');
        return data as FileContentResponse;
      };
      const current = comparison.after ? await read(comparison.after) : null;
      const original: OriginalContentResponse = comparison.before
        ? { ...await read(comparison.before), isNew: false }
        : { content: null, path: comparison.after?.path ?? '', isNew: true, fileType: current?.fileType, mimeType: current?.mimeType };
      return { current, original };
    },
    fetchFileLog: async (pathStr: string, limit = 50) => {
      const res = await apiRequest(
        `bundles/${slug}/review/git/file-log?path=${encodeURIComponent(pathStr)}&limit=${encodeURIComponent(String(limit))}`
      );
      if (!res.ok) throw new Error('Failed to fetch file log');
      return res.json();
    },
    // Preview files are read-only
  }), [slug, collectChangedFiles]);

  // Fetch preview tree when modal opens to know about changed files
  useEffect(() => {
    if (previewResult?.success && !isRegeneratingPreview) {
      // Trigger a fetch of the preview tree to populate changedFiles.
      // Keep changedFilesReady false until the fetch completes so the
      // Share tab stays disabled during the async gap.
      setChangedFilesReady(false);
      previewFileExplorerApi.fetchTree({ changedOnly: true })
        .then(() => setChangedFilesReady(true))
        .catch((err) => {
          logger.error('Failed to fetch preview tree:', err);
          setChangedFilesReady(true);
        });
    }
  }, [previewResult?.success, isRegeneratingPreview, previewFileExplorerApi]);

  useEffect(() => {
    if (!slug || !previewResult?.success || isRegeneratingPreview) {
      setOpenKnowledgeFormatRenames([]);
      return;
    }

    let cancelled = false;
    apiRequest(`bundles/${slug}/generation/open-knowledge-format/manifest`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`Failed to fetch OKF manifest (${res.status})`);
        return res.json() as Promise<{ renames?: OpenKnowledgeFormatRename[] }>;
      })
      .then((data) => {
        if (cancelled) return;
        setOpenKnowledgeFormatRenames(Array.isArray(data.renames) ? data.renames : []);
      })
      .catch((err) => {
        if (cancelled) return;
        logger.error('Failed to fetch OKF generation manifest:', err);
        setOpenKnowledgeFormatRenames([]);
      });

    return () => {
      cancelled = true;
    };
  }, [slug, previewResult?.success, previewResult?.traversalPageUrl, isRegeneratingPreview]);

  // Cleanup "done!" fade timeouts on unmount
  useEffect(() => {
    const timeouts = previewDoneTimeoutsRef.current;
    return () => {
      if (timeouts.fade) window.clearTimeout(timeouts.fade);
      if (timeouts.hide) window.clearTimeout(timeouts.hide);
    };
  }, []);

  // Execute preview SSE operation
  const executePreview = useCallback(async () => {
    if (!slug) return;
    if (isRegeneratingPreviewRef.current) return;

    isRegeneratingPreviewRef.current = true;
    setIsRegeneratingPreview(true);
    setIsIframeLoading(true);
    setPreviewProgress({ stage: 'preparing', message: 'Preparing to render preview...' });

    try {
      await new Promise<void>((resolve) => {
        const params = new URLSearchParams();
        if (startPage) {
          params.set('startPageTitle', startPage.title);
          params.set('startPageDirectory', startPage.sourceGraphSubdirectory || '');
          if (startPage.sourceId) params.set('startPageSourceId', startPage.sourceId);
        }

        const url = startPage
          ? `bundles/${slug}/generation/preview-stream?${params.toString()}`
          : `bundles/${slug}/generation/preview-stream`;

        const eventSource = new AuthenticatedEventSource(url);
        let pageShown = false;

        eventSource.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data) as {
              stage: string;
              message: string;
              progress?: { current: number; total: number; percent: number };
              result?: { success: boolean; traversalPageUrl?: string; error?: string };
            };

            setPreviewProgress(data);

            // As soon as the server tells us the start page URL, show it.
            if (data.result?.traversalPageUrl && !pageShown) {
              pageShown = true;
              setPreviewResult({ success: true, traversalPageUrl: data.result.traversalPageUrl });
              setPreviewNavigation(replacePreviewPage({
                entries: [], index: -1, frameUrl: null, pendingUrl: null,
              }, data.result.traversalPageUrl));
            }

            if (data.stage === 'complete' || data.stage === 'error' || data.stage === 'cancelled') {
              eventSource.close();
              if (data.stage === 'complete') {
                // Reload after installation so the frame cannot retain a partial staging response.
                setPreviewNavigation(current => {
                  const href = current.entries[current.index];
                  if (!href) return current;
                  const url = new URL(href);
                  url.searchParams.set('_t', Date.now().toString());
                  return replacePreviewPage(current, url.toString());
                });
                setPreviewPageRefreshKey(previous => previous + 1);
              }
              if (data.stage === 'error') {
                setPreviewResult({ success: false, error: data.message || data.result?.error || 'Failed to generate preview' });
              }
              resolve();
            }
          } catch (err) {
            logger.error('Failed to parse preview progress event:', err);
          }
        };

        eventSource.onerror = () => {
          setPreviewProgress({
            stage: 'error',
            message: 'Lost connection while generating preview',
            result: { success: false, error: 'Lost connection while generating preview' }
          });
          eventSource.close();
          setPreviewResult({ success: false, error: 'Lost connection while generating preview' });
          resolve();
        };
      });
    } catch (error) {
      setPreviewResult({
        success: false,
        error: error instanceof Error ? error.message : 'Network error'
      });
    } finally {
      isRegeneratingPreviewRef.current = false;
      setIsRegeneratingPreview(false);
      setIsIframeLoading(false);
    }
  }, [slug, startPage]);

  // Get the current page's file path from the preview URL
  const getCurrentPreviewFilePath = useCallback((): string | null => {
    const currentUrl = currentPreviewUrl || previewResult?.traversalPageUrl;
    if (!currentUrl || !previewRootPath) return null;

    try {
      const url = new URL(currentUrl);
      const pathname = decodeURIComponent(url.pathname);
      const previewMatch = pathname.match(/\/(preview|published)\/(.+)$/);
      if (previewMatch) {
        const relativePath = previewMatch[2];
        return `${previewRootPath}/${relativePath}`;
      }
    } catch {
      // Invalid URL
    }
    return null;
  }, [currentPreviewUrl, previewResult?.traversalPageUrl, previewRootPath]);

  // Check if current preview page has changes
  const currentPreviewPageHasChanges = useMemo(() => {
    const filePath = getCurrentPreviewFilePath();
    return filePath ? changedFiles.has(filePath) : false;
  }, [getCurrentPreviewFilePath, changedFiles]);

  // Regenerate preview and reload (used when options change)
  const regeneratePreviewAndReload = useCallback(async () => {
    if (!slug) return;
    if (isRegeneratingPreviewRef.current) {
      // Queue a regeneration for when the current one finishes
      pendingRegenerationRef.current = true;
      return;
    }

    // Snapshot current changed files to detect impacted pages after regeneration
    changedFilesSnapshotRef.current = new Set(changedFiles);
    setImpactedPages([]);
    setImpactedPagesTotal(0);

    isRegeneratingPreviewRef.current = true;
    setIsRegeneratingPreview(true);
    setIsIframeLoading(true);
    setPreviewProgress({ stage: 'preparing', message: 'Preparing to render preview...' });

    let startPageShown = false;
    const completion = await new Promise<{ stage: 'complete' | 'error'; traversalPageUrl?: string }>((resolve) => {
      // Pass the current page path so the backend renders it first
      const currentFilePath = previewSubTab === 'changes'
        ? selectedChangeFileRef.current || getCurrentPreviewFilePath()
        : getCurrentPreviewFilePath();
      let streamUrl = `bundles/${slug}/generation/preview-stream`;
      if (currentFilePath && previewRootPath) {
        const relativePath = currentFilePath.startsWith(previewRootPath)
          ? currentFilePath.slice(previewRootPath.length + 1)
          : currentFilePath;
        if (relativePath) {
          streamUrl += `?startPagePath=${encodeURIComponent(relativePath)}`;
        }
      }
      const eventSource = new AuthenticatedEventSource(streamUrl);

      eventSource.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data) as {
            stage: string;
            message: string;
            progress?: { current: number; total: number; percent: number };
            result?: { success: boolean; traversalPageUrl?: string; error?: string };
          };

          setPreviewProgress(data);

          if (data.stage === 'generating' && data.result?.traversalPageUrl) {
            startPageShown = true;
            const traversalPageUrl = data.result.traversalPageUrl;
            setPreviewNavigation(current => replacePreviewPage(current, traversalPageUrl));
            setPreviewPageRefreshKey(previous => previous + 1);
          }

          if (data.stage === 'complete' || data.stage === 'error') {
            eventSource.close();
            resolve({
              stage: data.stage,
              traversalPageUrl: data.result?.traversalPageUrl
            });
          }
        } catch (err) {
          logger.error('Failed to parse preview progress event:', err);
        }
      };

      eventSource.onerror = () => {
        setPreviewProgress({
          stage: 'error',
          message: 'Lost connection while generating preview',
          result: { success: false, error: 'Lost connection while generating preview' }
        });
        eventSource.close();
        resolve({ stage: 'error' });
      };
    });

    // Reload the iframe if generation succeeded
    if (completion.stage === 'complete') {
      const newTraversalUrl = completion.traversalPageUrl;
      if (newTraversalUrl) {
        setPreviewResult({ success: true, traversalPageUrl: newTraversalUrl });
      }

      // Stay on the current page if possible; only fall back to the new traversal URL
      if (!startPageShown && newTraversalUrl) {
        const url = new URL(newTraversalUrl);
        url.searchParams.set('_t', Date.now().toString());
        setPreviewNavigation(current => replacePreviewPage(current, url.toString()));
      }

      if (startPageShown) {
        // The early page can load while its staging tree is being installed.
        setPreviewNavigation(current => {
          const href = current.entries[current.index];
          if (!href) return current;
          const url = new URL(href);
          url.searchParams.set('_t', Date.now().toString());
          return replacePreviewPage(current, url.toString());
        });
      }
      setPreviewPageRefreshKey(previous => previous + 1);

      // Show a quick "done!" that fades away
      setShowPreviewDone(true);
      setPreviewDoneIsFading(false);
      if (previewDoneTimeoutsRef.current.fade) window.clearTimeout(previewDoneTimeoutsRef.current.fade);
      if (previewDoneTimeoutsRef.current.hide) window.clearTimeout(previewDoneTimeoutsRef.current.hide);
      previewDoneTimeoutsRef.current.fade = window.setTimeout(() => setPreviewDoneIsFading(true), 700);
      previewDoneTimeoutsRef.current.hide = window.setTimeout(() => setShowPreviewDone(false), 1400);

      // Refresh the changed files count after regeneration, then compute impacted pages
      previewFileExplorerApi.fetchTree({ changedOnly: true })
        .then((data) => {
          const snapshot = changedFilesSnapshotRef.current;
          if (snapshot && data?.tree) {
            const newChangedFiles = new Set(collectChangedFiles(data.tree));
            const newlyChanged = [...newChangedFiles].filter(
              f => !snapshot.has(f) && f.endsWith('.html')
            );
            setImpactedPages(newlyChanged.slice(0, 5));
            setImpactedPagesTotal(newlyChanged.length);
          }
          changedFilesSnapshotRef.current = null;
        })
        .catch((err) => logger.error('Failed to refresh changed files:', err));
    } else if (startPageShown) {
      // The failed staging tree was discarded. Reload the installed page so
      // the visible preview and Changes also return to the last complete output.
      setPreviewNavigation(current => {
        const href = current.entries[current.index];
        if (!href) return current;
        const url = new URL(href);
        url.searchParams.set('_t', Date.now().toString());
        return replacePreviewPage(current, url.toString());
      });
      setPreviewPageRefreshKey(previous => previous + 1);
    }

    isRegeneratingPreviewRef.current = false;
    setIsRegeneratingPreview(false);
    setIsIframeLoading(false);
  }, [slug, previewSubTab, previewFileExplorerApi, getCurrentPreviewFilePath, previewRootPath, changedFiles, collectChangedFiles]);

  // Drain pending regeneration: if something requested a regeneration while
  // one was in progress, run it now that the previous one has finished.
  useEffect(() => {
    if (!isRegeneratingPreview && pendingRegenerationRef.current) {
      pendingRegenerationRef.current = false;
      void regeneratePreviewAndReload();
    }
  }, [isRegeneratingPreview, regeneratePreviewAndReload]);

  // Handle save changes (commit to git without publishing)
  const handleSaveChanges = useCallback(async () => {
    if (!slug) return;
    if (isSavingChanges || isRegeneratingPreviewRef.current) return;

    setIsSavingChanges(true);
    setSaveChangesMessage(null);

    try {
      const res = await apiRequest(`bundles/${slug}/review/save-changes`);
      const data = await res.json();

      if (!res.ok) {
        setSaveChangesMessage({ type: 'error', text: data.error || 'Failed to save changes' });
      } else if (data.skipped) {
        setSaveChangesMessage({ type: 'success', text: 'Git auto-management is disabled' });
      } else {
        setSaveChangesMessage({ type: 'success', text: data.noChanges ? 'No changes to save' : 'Changes saved' });
        // A successful save can reuse an existing commit. Refresh saved state
        // in either case so Share does not remain blocked by stale changes.
        await previewFileExplorerApi.fetchTree({ changedOnly: true }).catch((err) => logger.error('Failed to refresh changed files:', err));
        // Increment refresh key to force changes tab remount and refresh
        setChangesTabRefreshKey((prev) => prev + 1);
        // Automatically move to the Share step after saving
        setTopLevelTab('share');
      }

      // Clear message after 3 seconds
      setTimeout(() => setSaveChangesMessage(null), 3000);
    } catch (error) {
      setSaveChangesMessage({ type: 'error', text: error instanceof Error ? error.message : 'Network error' });
      setTimeout(() => setSaveChangesMessage(null), 3000);
    } finally {
      setIsSavingChanges(false);
    }
  }, [slug, isSavingChanges, previewFileExplorerApi]);

  const handleCreateVersion = useCallback(async () => {
    if (!slug || isCreatingVersion) return;
    setIsCreatingVersion(true);
    setSaveChangesMessage(null);
    try {
      const response = await apiRequest(`bundles/${slug}/generation/versions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          notes: createVersionNote,
          confirmedNoGeneratedChanges: changeCount > 0 || confirmNoGeneratedChanges,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to create version');
      setIsCreateVersionOpen(false);
      setCreateVersionNote('');
      setConfirmNoGeneratedChanges(false);
      resetVersionChanges();
      setVersionsRefreshKey(previous => previous + 1);
      await previewFileExplorerApi.fetchTree({ changedOnly: true });
      setPreviewSubTab('versions');
    } catch (caught) {
      setSaveChangesMessage({ type: 'error', text: caught instanceof Error ? caught.message : 'Failed to create version' });
    } finally {
      setIsCreatingVersion(false);
    }
  }, [slug, isCreatingVersion, createVersionNote, changeCount, confirmNoGeneratedChanges, previewFileExplorerApi, resetVersionChanges]);

  // Handle closing the modal — unmount resets all state automatically
  const handleClose = useCallback(() => {
    onClose();
  }, [onClose]);

  // Generated preview pages report navigation because the iframe is served
  // from the Runtime's origin, separate from the editor's origin.
  useEffect(() => {
    if (!previewResult?.traversalPageUrl) return;
    const previewRoot = new URL(previewResult.traversalPageUrl);
    const publishedPrefix = previewRoot.pathname.split('/generation/published/')[0] + '/generation/published/';
    const handlePreviewPageMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow || event.origin !== previewRoot.origin) return;
      if (event.data?.type !== 'meadow-preview-page-v1' || typeof event.data.href !== 'string') return;

      let href: string;
      try {
        const reported = new URL(event.data.href);
        if (reported.origin !== previewRoot.origin || !reported.pathname.startsWith(publishedPrefix)) return;
        href = reported.toString();
      } catch {
        return;
      }

      setPreviewNavigation(current => {
        if (current.pendingUrl && previewPageKey(href) !== previewPageKey(current.pendingUrl)) {
          return current;
        }
        const entries = [...current.entries];
        const active = entries[current.index];
        if (!active) return { entries: [href], index: 0, frameUrl: current.frameUrl, pendingUrl: null };
        if (previewPageKey(active) === previewPageKey(href)) {
          entries[current.index] = href;
          return { ...current, entries, pendingUrl: null };
        }
        return {
          entries: [...entries.slice(0, current.index + 1), href],
          index: current.index + 1,
          frameUrl: current.frameUrl,
          pendingUrl: null,
        };
      });
    };
    window.addEventListener('message', handlePreviewPageMessage);
    return () => window.removeEventListener('message', handlePreviewPageMessage);
  }, [previewResult?.traversalPageUrl]);

  // Handle iframe load
  const handleIframeLoad = useCallback(() => {
    setIsIframeLoading(false);
  }, []);

  // Navigate back in preview history
  const handlePreviewBack = useCallback(() => {
    setPreviewNavigation(current => {
      if (current.index <= 0) return current;
      const index = current.index - 1;
      const href = current.entries[index];
      return { ...current, index, frameUrl: href, pendingUrl: href };
    });
  }, []);

  const handlePreviewForward = useCallback(() => {
    setPreviewNavigation(current => {
      if (current.index >= current.entries.length - 1) return current;
      const index = current.index + 1;
      const href = current.entries[index];
      return { ...current, index, frameUrl: href, pendingUrl: href };
    });
  }, []);

  // Handle preview from changes tab
  const handlePreviewFromChanges = useCallback((filePath: string) => {
    if (!previewRootPath || !previewResult?.traversalPageUrl) return;

    const relativePath = filePath.startsWith(previewRootPath)
      ? filePath.slice(previewRootPath.length + 1)
      : filePath;

    const publishedIndex = previewResult.traversalPageUrl.indexOf('/published/');
    const baseUrl = publishedIndex !== -1
      ? previewResult.traversalPageUrl.substring(0, publishedIndex + '/published/'.length)
      : previewResult.traversalPageUrl.substring(0, previewResult.traversalPageUrl.lastIndexOf('/') + 1);
    const previewUrl = `${baseUrl}${encodePathForUrl(relativePath)}`;

    setPreviewNavigation(current => {
      const active = current.entries[current.index];
      if (!active) return replacePreviewPage(current, previewUrl);
      if (previewPageKey(active) === previewPageKey(previewUrl)) return replacePreviewPage(current, previewUrl);
      return {
        entries: [...current.entries.slice(0, current.index + 1), previewUrl],
        index: current.index + 1,
        frameUrl: previewUrl,
        pendingUrl: previewUrl,
      };
    });
    setPreviewSubTab('bundlePreview');
  }, [previewRootPath, previewResult?.traversalPageUrl]);

  // Handle view changes from preview tab
  const handleViewChangesFromPreview = useCallback((filePath: string) => {
    setChangesInitialFile(filePath);
    setPreviewSubTab('changes');
  }, []);

  // Handle opening preview in external browser
  const previewUrl = currentPreviewUrl || previewResult?.traversalPageUrl;

  const handleOpenPreviewExternal = useCallback(async () => {
    if (previewUrl) {
      await openExternal(previewUrl, 'bundlePreview');
    } else {
      logger.warn('[PreviewPublishModal] No preview URL available to open externally');
    }
  }, [previewUrl]);

  // Let the provider tab ask the outer modal to switch to the changes view.
  const handleViewChanges = useCallback(() => {
    setTopLevelTab('review');
    setPreviewSubTab('changes');
  }, []);

  // Wrappers for option changes that trigger regeneration
  const handleGlobalOptionChange = useCallback(async (option: 'breadcrumbs' | 'backlinks' | 'tags' | 'search' | 'hoverPreview' | 'folderNavigation' | 'sourcesExport' | 'sourceFiles' | 'openKnowledgeFormat' | 'spacedRepetition', enabled: boolean) => {
    await onGlobalGenerationOptionChange(option, enabled);
    await regeneratePreviewAndReload();
  }, [onGlobalGenerationOptionChange, regeneratePreviewAndReload]);

  const handleBundleOptionChange = useCallback(async (option: 'breadcrumbs' | 'backlinks' | 'tags' | 'search' | 'hoverPreview' | 'folderNavigation' | 'sourcesExport' | 'sourceFiles' | 'openKnowledgeFormat' | 'spacedRepetition', setting: OverrideSetting) => {
    await onBundleGenerationOptionChange(option, setting);
    await regeneratePreviewAndReload();
  }, [onBundleGenerationOptionChange, regeneratePreviewAndReload]);

  const handleGlobalSrsTagsChange = useCallback(async (tags: string[]) => {
    await onGlobalSrsTagsChange(tags);
    await regeneratePreviewAndReload();
  }, [onGlobalSrsTagsChange, regeneratePreviewAndReload]);

  const handleBundleSrsTagsChange = useCallback(async (tags: string[] | null) => {
    await onBundleSrsTagsChange(tags);
    await regeneratePreviewAndReload();
  }, [onBundleSrsTagsChange, regeneratePreviewAndReload]);

  const handleGlobalSrsEnable = useCallback(async (tags: string[]) => {
    await onGlobalGenerationOptionChange('spacedRepetition', true);
    await onGlobalSrsTagsChange(tags);
    await regeneratePreviewAndReload();
  }, [onGlobalGenerationOptionChange, onGlobalSrsTagsChange, regeneratePreviewAndReload]);

  const handleBundleSrsEnable = useCallback(async (setting: OverrideSetting, tags: string[]) => {
    await onBundleGenerationOptionChange('spacedRepetition', setting);
    await onBundleSrsTagsChange(tags);
    await regeneratePreviewAndReload();
  }, [onBundleGenerationOptionChange, onBundleSrsTagsChange, regeneratePreviewAndReload]);

  const handleBundleOkfLogSettingsChange = useCallback(async (settings: OpenKnowledgeFormatSettings) => {
    await onBundleOkfLogSettingsChange(settings);
    await regeneratePreviewAndReload();
  }, [onBundleOkfLogSettingsChange, regeneratePreviewAndReload]);

  const handleBundleOkfEnable = useCallback(async (setting: OverrideSetting, settings: OpenKnowledgeFormatSettings) => {
    await onBundleOkfEnable(setting, settings);
    await regeneratePreviewAndReload();
  }, [onBundleOkfEnable, regeneratePreviewAndReload]);

  // Handle refresh from external editor changes
  const handleCustomizeRefresh = useCallback(async () => {
    // Clear server-side hooks cache so regeneration picks up file changes from disk
    try {
      await apiRequest(`generation/hooks/clear-cache`, { method: 'POST' });
    } catch (err) {
      logger.error('Failed to clear hooks cache:', err);
    }
    // Regenerate preview (this also detects impacted pages)
    await regeneratePreviewAndReload();
  }, [regeneratePreviewAndReload]);

  // Handle sidebar resize drag
  const handleSidebarResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = customizeSidebarWidth;

    // Disable pointer events on iframe during drag
    if (iframeRef.current) {
      iframeRef.current.style.pointerEvents = 'none';
    }

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const delta = startX - moveEvent.clientX;
      const newWidth = Math.min(600, Math.max(340, startWidth + delta));
      setCustomizeSidebarWidth(newWidth);
    };

    const handleMouseUp = () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      if (iframeRef.current) {
        iframeRef.current.style.pointerEvents = '';
      }
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  }, [customizeSidebarWidth]);

  // Start preview on mount — ref prevents re-triggering when executePreview
  // reference changes due to dependency updates.
  const hasStartedPreview = useRef(false);
  useEffect(() => {
    if (!hasStartedPreview.current) {
      hasStartedPreview.current = true;
      executePreview();
    }
  }, [executePreview]);

  const ExternalLinkIcon = () => (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="inline"
    >
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <polyline points="15,3 21,3 21,9" />
      <line x1="10" y1="14" x2="21" y2="3" />
    </svg>
  );

  const { PublishTabComponent, publishTabLabel } = useAppShellStatePublishingTab();

  // The provider's publication history is a linkable place within Preview.
  const [publicationHistoryOpen, setPublicationHistoryOpen] = useState(false);
  useLinkedSurface('preview', { open: publicationHistoryOpen, parameters: publicationHistoryOpen ? { history: 'publications' } : undefined }, {
    open: () => {
      if (!PublishTabComponent) return 'the active publishing provider has no publication history';
      setTopLevelTab('share');
      setShareSubTab('publish');
      setPublicationHistoryOpen(true);
      return true;
    },
    close: () => setPublicationHistoryOpen(false),
  }, { parameters: ['history'] });
  const hasOkfRenameCollisions = openKnowledgeFormatRenames.some(
    rename => rename.originalOutputPath !== rename.finalOutputPath
  );

  return (
    <div
      className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50"
      onClick={handleClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Preview and publish"
        className="bg-white rounded-lg px-6 pt-8 pb-6 w-4/5 h-4/5 flex flex-col relative"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close button - top right */}
        <div className="absolute top-3 right-4">
          <button
            onClick={handleClose}
            className="text-neutral-500 hover:text-neutral-700 text-xl"
          >
            ×
          </button>
        </div>

        {/* Progress indicator - absolutely positioned, left-justified with fade */}
        {/* Only shows for preview regeneration - publishing progress is shown in the Publish tab */}
        <div
          className={`absolute left-6 top-9 transition-opacity duration-300 ${
            isRegeneratingPreview ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <GenerationProgress progress={previewProgress} />
        </div>
        {/* "Done" indicator - absolutely positioned with fade */}
        <div
          className={`absolute left-6 top-9 transition-opacity duration-700 ${
            !isRegeneratingPreview && showPreviewDone
              ? previewDoneIsFading ? 'opacity-0' : 'opacity-100'
              : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="text-sm text-success-700">
            done!
          </div>
        </div>

        {previewResult?.success && previewProgress?.stage === 'error' && (
          <div role="alert" className="mx-auto mb-3 max-h-32 max-w-3xl overflow-auto whitespace-pre-line break-words rounded border border-danger-300 bg-danger-50 px-3 py-2 text-sm text-danger-700">
            {previewProgress.message}
          </div>
        )}
        {previewResult?.success && sensitivityCount > 0 && <div role="status" data-testid="sensitivity-warning" className="mx-auto mb-3 flex max-w-3xl flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-center text-sm text-amber-900">
          <span>{sensitivityCount} tracked {sensitivityCount === 1 ? 'node is' : 'nodes are'} now marked sensitive. {sensitivityCount === 1 ? 'It remains' : 'They remain'} tracked in your bundle.</span>
          <button className="shrink-0 font-semibold underline" onClick={onReviewSensitivity}>Review pages</button>
        </div>}
        {/* Untracked Pages Alert - shown above the process steps */}
        {previewResult?.success && untrackedNodeCount > 0 && (
          <div className="flex justify-center mb-3">
            <UntrackedPagesButton
              untrackedCount={untrackedNodeCount}
              onClick={onShowUntrackedNodes}
              showActionLink
            />
          </div>
        )}

        {/* Process steps indicator (Review → Share) */}
        {previewResult?.success && (
          <div className="flex items-center justify-center gap-3 mb-6">
            {/* Step 1: Review */}
            <button
              onClick={() => {
                setTopLevelTab('review');
              }}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg transition-colors ${
                topLevelTab === 'review'
                  ? 'bg-main-100 text-main-700 font-medium'
                  : 'bg-neutral-100 text-neutral-500 hover:bg-neutral-200'
              }`}
            >
              <span className={`flex items-center justify-center w-6 h-6 rounded-full text-sm font-medium ${
                topLevelTab === 'review'
                  ? 'bg-main-600 text-white'
                  : 'bg-neutral-300 text-neutral-600'
              }`}>
                1
              </span>
              <span>Review</span>
            </button>

            {/* Arrow connector */}
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={needsSave || isRegeneratingPreview || !changedFilesReady ? 'text-neutral-200' : 'text-neutral-400'}>
              <path d="M5 12h14M12 5l7 7-7 7"/>
            </svg>

            {/* Step 2: Share */}
            <DisabledTooltip
              disabled={needsSave || isRegeneratingPreview || !changedFilesReady}
              tooltip={needsSave ? 'Save your changes before sharing' : isRegeneratingPreview || !changedFilesReady ? 'Wait for preview to finish generating' : undefined}
            >
              <button
                onClick={() => !needsSave && !isRegeneratingPreview && changedFilesReady && setTopLevelTab('share')}
                disabled={needsSave || isRegeneratingPreview || !changedFilesReady}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg transition-colors ${
                  needsSave || isRegeneratingPreview || !changedFilesReady
                    ? 'bg-neutral-50 text-neutral-300 cursor-not-allowed'
                    : topLevelTab === 'share'
                      ? 'bg-main-100 text-main-700 font-medium'
                      : 'bg-neutral-100 text-neutral-500 hover:bg-neutral-200'
                }`}
              >
                <span className={`flex items-center justify-center w-6 h-6 rounded-full text-sm font-medium ${
                  needsSave || isRegeneratingPreview || !changedFilesReady
                    ? 'bg-neutral-200 text-neutral-400'
                    : topLevelTab === 'share'
                      ? 'bg-main-600 text-white'
                      : 'bg-neutral-300 text-neutral-600'
                }`}>
                  2
                </span>
                <span>Share</span>
              </button>
            </DisabledTooltip>
          </div>
        )}

        {/* Review subtab navigation */}
        {topLevelTab === 'review' && previewResult?.success && (
          <div className="border-b mb-4">
            <nav className="flex justify-between items-center">
              <div className="flex space-x-4">
                <ModalTab selected={previewSubTab === 'bundlePreview'} onClick={() => {
                  setPreviewSubTab('bundlePreview');
                  setChangesInitialFile(undefined);
                }}>Bundle Preview</ModalTab>
                <ModalTab selected={previewSubTab === 'changes'} count={changeCount > 0 ? changeCount : undefined} loading={isRegeneratingPreview} onClick={() => {
                  logger.debug('[PreviewPublishModal] Changes tab clicked, switching to changes tab');
                  setPreviewSubTab('changes');
                }}>Changes</ModalTab>
                <ModalTab selected={previewSubTab === 'versions'} onClick={() => setPreviewSubTab('versions')}>Versions</ModalTab>
              </div>
              {previewSubTab !== 'versions' && <div className="flex items-center gap-2 pb-2">
                {saveChangesMessage && (
                  <span className={`text-sm ${saveChangesMessage.type === 'error' ? 'text-danger-600' : 'text-neutral-600'}`}>
                    {saveChangesMessage.text}
                  </span>
                )}
                <DisabledTooltip disabled={isRegeneratingPreview || !needsSave} tooltip={isRegeneratingPreview ? 'Wait for preview to finish generating' : 'No changes to save'}>
                  <button
                    onClick={handleSaveChanges}
                    disabled={isSavingChanges || isRegeneratingPreview || !needsSave}
                    className="px-3 py-1 bg-btn-standard-normal text-btn-standard-text text-sm rounded font-medium hover:bg-btn-standard-hover disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSavingChanges ? 'Saving...' : 'Save Changes'}
                  </button>
                </DisabledTooltip>
              </div>}
            </nav>
          </div>
        )}

        {/* Preview navigation and Open in Browser */}
        {topLevelTab === 'review' && previewSubTab === 'bundlePreview' && previewResult?.success && (
          <div className="flex items-center justify-between mb-3 px-1">
            <div className="flex items-center gap-2">
              <DisabledTooltip disabled={!canPreviewBack} tooltip="No earlier page" align="left">
                <button
                  onClick={handlePreviewBack}
                  disabled={!canPreviewBack}
                  aria-label="Go back"
                  className={`flex items-center justify-center w-8 h-8 rounded transition-colors ${
                    !canPreviewBack
                      ? 'bg-neutral-100 text-neutral-300 cursor-not-allowed'
                      : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200 hover:text-neutral-800'
                  }`}
                  title={canPreviewBack ? 'Go back' : undefined}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M19 12H5M12 19l-7-7 7-7"/>
                  </svg>
                </button>
              </DisabledTooltip>
              <DisabledTooltip disabled={!canPreviewForward} tooltip="No later page" align="left">
                <button
                  onClick={handlePreviewForward}
                  disabled={!canPreviewForward}
                  aria-label="Go forward"
                  className={`flex items-center justify-center w-8 h-8 rounded transition-colors ${
                    !canPreviewForward
                      ? 'bg-neutral-100 text-neutral-300 cursor-not-allowed'
                      : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200 hover:text-neutral-800'
                  }`}
                  title={canPreviewForward ? 'Go forward' : undefined}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 12h14m-7-7 7 7-7 7"/>
                  </svg>
                </button>
              </DisabledTooltip>

              {/* View changes button - appears when current page has uncommitted changes */}
              {currentPreviewPageHasChanges && (
                <button
                  onClick={() => {
                    const filePath = getCurrentPreviewFilePath();
                    if (filePath) {
                      handleViewChangesFromPreview(filePath);
                    }
                  }}
                  className="flex items-center gap-1.5 px-2 py-1 text-sm bg-neutral-100 text-neutral-600 border border-neutral-300 rounded hover:bg-neutral-200 transition-colors"
                  title="This page has uncommitted changes - click to view diff"
                >
                  <span className="text-neutral-500">M</span>
                  <span>View Changes</span>
                </button>
              )}
            </div>

            {/* Open in Browser button */}
            <button
              onClick={handleOpenPreviewExternal}
              className="flex items-center gap-1.5 px-2 py-1 text-sm text-neutral-600 hover:text-neutral-800 transition-colors"
              title="Open in browser"
            >
              <ExternalLinkIcon />
              <span>Open in Browser</span>
            </button>
          </div>
        )}

        <div className="flex-1 overflow-hidden">
          {previewResult?.success && previewResult.traversalPageUrl ? (
            topLevelTab === 'share' ? (
              // Share tab content with subtabs
              <div className="h-full flex flex-col">
                {/* Share subtab navigation */}
                <div className="border-b mb-4">
                  <nav className="flex space-x-4 items-center">
                    <ModalTab selected={shareSubTab === 'publish'} onClick={() => setShareSubTab('publish')}>{publishTabLabel}</ModalTab>
                    <ModalTab selected={shareSubTab === 'localExport'} onClick={() => setShareSubTab('localExport')}>Local Export</ModalTab>
                    <ModalTab selected={shareSubTab === 'advanced'} onClick={() => setShareSubTab('advanced')}>Advanced</ModalTab>
                  </nav>
                </div>

                {/* Share subtab content */}
                <div className="flex-1 overflow-hidden">
                  {shareSubTab === 'advanced' ? (
                    <AdvancedTab bundleSlug={slug || ''} />
                  ) : shareSubTab === 'localExport' ? (
                    <div className="flex h-full flex-col">
                      <ShareVersionSelector
                        intent="export"
                        versions={shareVersions}
                        selectedVersionId={selectedShareVersionId}
                        onChange={setSelectedShareVersionId}
                      />
                      <div className="min-h-0 flex-1">
                        <SaveLocallyTab bundleSlug={slug || ''} selectedVersionId={selectedShareVersionId} />
                      </div>
                    </div>
                  ) : shareSubTab === 'publish' && PublishTabComponent ? (
                    <div className="flex h-full flex-col">
                      <ShareVersionSelector
                        intent="publish"
                        versions={shareVersions}
                        selectedVersionId={selectedShareVersionId}
                        onChange={setSelectedShareVersionId}
                      />
                      <div className="min-h-0 flex-1 overflow-auto">
                        <PublishTabComponent
                          publicationHistory={{ open: publicationHistoryOpen, onOpenChange: setPublicationHistoryOpen }}
                          bundleSlug={slug || ''}
                          selectedVersionId={selectedShareVersionId}
                          generatedVersionLabels={generatedVersionLabels}
                          changedFilesCount={changeCount}
                          onBusyChange={setProviderBusy}
                          onAuthError={onAuthError}
                          onPublishSuccess={onPublishSuccess}
                          onViewChanges={handleViewChanges}
                          retryPublishTrigger={retryPublishTrigger}
                        />
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="h-full flex flex-row">
                {/* Main content area */}
                <div className="flex-1 min-w-0 h-full">
                  <div className={previewSubTab === 'bundlePreview' ? 'h-full' : 'hidden'}>
                    <iframe
                      key={previewPageRefreshKey}
                      ref={iframeRef}
                      src={previewNavigation.frameUrl || previewResult.traversalPageUrl}
                      className="w-full h-full border rounded"
                      title="Preview"
                      onLoad={handleIframeLoad}
                    />
                  </div>
                  {(hasOpenedChanges || previewSubTab === 'changes') && <div className={previewSubTab === 'changes' ? 'h-full' : 'hidden'}>
                    <PreviewChangesTab
                      slug={slug}
                      isActive={topLevelTab === 'review' && previewSubTab === 'changes'}
                      isRegeneratingPreview={isRegeneratingPreview}
                      publishSuccess={!!previewResult?.success}
                      baseApi={previewFileExplorerApi}
                      generatedVersionLabels={generatedVersionLabels}
                      initialFile={changesInitialFile}
                      onPreviewFile={handlePreviewFromChanges}
                      refreshKey={changesTabRefreshKey}
                      contentRefreshKey={previewPageRefreshKey}
                      onSelectedFileChange={handleSelectedChangeFile}
                    />
                  </div>}
                  {previewSubTab === 'versions' ? (
                    <VersionsTab
                      bundleSlug={slug}
                      refreshKey={versionsRefreshKey}
                      onCreateNewVersion={() => setIsCreateVersionOpen(true)}
                      createNewVersionDisabled={isCreatingVersion || isRegeneratingPreview || isSavingChanges}
                      onVersionChanged={() => {
                        setVersionsRefreshKey(previous => previous + 1);
                        resetVersionChanges();
                        void previewFileExplorerApi.fetchTree({ changedOnly: true });
                      }}
                    />
                  ) : null}
                </div>

                {/* Customize sidebar */}
                {previewSubTab !== 'versions' && <CustomizeSidebar
                  isOpen={isCustomizeSidebarOpen}
                  onToggle={() => {
                    setIsCustomizeSidebarOpen(prev => {
                      const willClose = prev;
                      // When closing for the first time, save dismissal so it won't auto-open again
                      if (willClose && customizeSidebarAutoShownDismissed === false) {
                        setCustomizeSidebarAutoShownDismissed(true);
                        apiRequest(`app-config/callout-dismissal/customizeSidebarAutoShown`, {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ dismissed: true }),
                        }).catch(err => logger.error('Failed to save customize sidebar dismissal:', err));
                      }
                      return !prev;
                    });
                  }}
                  width={customizeSidebarWidth}
                  bundleSlug={slug || ''}
                  hooksHaveErrors={hooksHaveErrors}
                  globalGenerationOptions={globalGenerationOptions}
                  bundleGenerationOptions={bundleGenerationOptions}
                  globalSrsTags={globalSrsTags}
                  bundleSrsTagsOverride={bundleSrsTagsOverride}
                  onGlobalOptionChange={handleGlobalOptionChange}
                  onBundleOptionChange={handleBundleOptionChange}
                  onGlobalSrsTagsChange={handleGlobalSrsTagsChange}
                  onBundleSrsTagsChange={handleBundleSrsTagsChange}
                  onGlobalSrsEnable={handleGlobalSrsEnable}
                  onBundleSrsEnable={handleBundleSrsEnable}
                  onBundleOkfLogSettingsChange={handleBundleOkfLogSettingsChange}
                  onBundleOkfEnable={handleBundleOkfEnable}
                  onFolderNavigationSettingsChanged={regeneratePreviewAndReload}
                  openKnowledgeFormatRenameCount={openKnowledgeFormatRenames.length}
                  onOpenKnowledgeFormatRenameDetails={() => setIsOkfRenameModalOpen(true)}
                  disabled={providerBusy || isRegeneratingPreview}
                  onPresetChanged={regeneratePreviewAndReload}
                  onCustomAssetsChanged={regeneratePreviewAndReload}
                  onHooksChanged={regeneratePreviewAndReload}
                  impactedPages={impactedPages}
                  impactedPagesTotal={impactedPagesTotal}
                  onNavigateToPage={handlePreviewFromChanges}
                  onRefresh={handleCustomizeRefresh}
                  isRefreshing={isRegeneratingPreview}
                  onResizeStart={handleSidebarResizeStart}
                />}
              </div>
            )
          ) : isRegeneratingPreview ? (
            <div className="flex items-center justify-center h-full">
              <div className="text-center">
                <div className="inline-block animate-spin rounded-full h-12 w-12 border-b-2 border-main-600 mb-4"></div>
                <p className="text-neutral-600">Generating preview...</p>
              </div>
            </div>
          ) : (
            <div className="text-danger-600">
              <p>Error: {previewResult?.error || 'Unknown error occurred'}</p>
            </div>
          )}
        </div>
        <Modal
          isOpen={isCreateVersionOpen}
          onClose={() => !isCreatingVersion && setIsCreateVersionOpen(false)}
          title="Create New Version"
          className="w-full max-w-lg"
        >
          <div className="space-y-4">
            <p className="text-sm text-neutral-700">
              This creates a new local version from the current source and configuration. It does not publish or perform network operations.
            </p>
            <div>
              <label className="mb-1 block text-sm font-medium text-neutral-700">Optional local note</label>
              <textarea
                value={createVersionNote}
                onChange={event => setCreateVersionNote(event.target.value)}
                rows={3}
                className="w-full rounded border border-neutral-300 px-3 py-2 text-sm"
                placeholder="What changes in this version?"
                disabled={isCreatingVersion}
              />
            </div>
            {changeCount === 0 && (
              <label className="flex items-start gap-3 rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={confirmNoGeneratedChanges}
                  onChange={event => setConfirmNoGeneratedChanges(event.target.checked)}
                  disabled={isCreatingVersion}
                />
                <span>There are no generated changes. Create a new version anyway.</span>
              </label>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setIsCreateVersionOpen(false)}
                disabled={isCreatingVersion}
                className="rounded border border-neutral-300 px-4 py-2 text-sm text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
              >Cancel</button>
              <button
                onClick={() => void handleCreateVersion()}
                disabled={isCreatingVersion || (changeCount === 0 && !confirmNoGeneratedChanges)}
                className="rounded bg-btn-confirm-normal px-4 py-2 text-sm font-medium text-btn-confirm-text hover:bg-btn-confirm-hover disabled:cursor-not-allowed disabled:opacity-50"
              >{isCreatingVersion ? 'Creating…' : 'Create New Version'}</button>
            </div>
          </div>
        </Modal>
        <Modal
          isOpen={isOkfRenameModalOpen}
          onClose={() => setIsOkfRenameModalOpen(false)}
          title="OKF Reserved Files Renamed"
          className="w-full max-w-3xl"
        >
          <div className="space-y-4">
            <p className="text-sm text-neutral-700">
              The Open Knowledge Format bundle reserves <code className="rounded bg-neutral-100 px-1 py-0.5">index.md</code> and <code className="rounded bg-neutral-100 px-1 py-0.5">log.md</code>. These tracked source files were renamed in the OKF export only; your source files were not changed.
            </p>
            <div className="overflow-x-auto rounded border border-neutral-200">
              <table className="w-full border-collapse text-sm">
                <thead className="bg-neutral-50 text-neutral-500">
                  <tr>
                    <th className="border-b border-neutral-200 px-3 py-2 text-left font-medium">Source file</th>
                    <th className="border-b border-neutral-200 px-3 py-2 text-left font-medium">Renamed to</th>
                  </tr>
                </thead>
                <tbody>
                  {openKnowledgeFormatRenames.map((rename) => (
                    <tr key={`${rename.sourcePath}->${rename.finalOutputPath}`} className="border-b border-neutral-100 last:border-b-0">
                      <td className="px-3 py-2 font-mono text-xs text-neutral-800">{rename.sourcePath}</td>
                      <td className="px-3 py-2">
                        <div className="font-mono text-xs text-neutral-800">{rename.finalOutputPath}</div>
                        {rename.originalOutputPath !== rename.finalOutputPath ? (
                          <div className="mt-1 text-xs text-neutral-500">
                            Preferred {rename.originalOutputPath} was already present.
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {hasOkfRenameCollisions ? (
              <p className="text-xs text-neutral-500">
                When a preferred rename is already present in the export, OKF uses the next available filename.
              </p>
            ) : null}
          </div>
        </Modal>
      </div>
    </div>
  );
};

export default PreviewPublishModal;
