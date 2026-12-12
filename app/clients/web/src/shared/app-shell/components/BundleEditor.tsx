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

import type { SnapshotTrackingOutcome } from '../../../../../../contracts/types/shared/curation/curationTracking.js';
import { AppShellComponentSourcingPanel as SourcingPanel, AppShellComponentManageSources as ManageSources, appShellCommandStageBoundary as stageBoundary, appShellCommandApplyBlacklistReview as applyBlacklistReview, appShellCommandUndoBlacklistReview as undoBlacklistReview } from '../../../areas/bundle/sourcing/exported.js';
import { SourceNamesProvider } from '../../components/SourceNames.js';

/* global alert */
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { apiRequest } from '../../utils/apiClient';
import { Graph, IEdge } from '../../../../../../contracts/types/shared/bundle-graph/graph';
import { IBundleNode } from '../../../../../../contracts/types/shared/bundle-graph/IBundleNode.js';
import { AppShellComponentBundleNodeTabs as BundleNodeTabs } from '../../../areas/bundle/curation/exported.js';
import BundleLogsModal from './BundleLogsModal';
import { AppShellComponentSinglePagePreviewCallout as SinglePagePreviewCallout, useAppShellStateSinglePagePreviewCallout as useSinglePagePreviewCallout } from '../../../areas/bundle/review/exported.js';
import { AppShellComponentCreateOrEditBundleModal as CreateOrEditBundleModal } from '../../../areas/bundles/exported.js';
import PreviewPublishModal, { type PreviewModalTab } from './PreviewPublishModal';
import { useSensitivityReaffirmation } from './useSensitivityReaffirmation';
import type { AppShellTypeOpenKnowledgeFormatSettings as OpenKnowledgeFormatSettings } from '../../../areas/bundle/generation/exported.js';
import { useAppShellStateFilterState as useFilterState, appShellQueryCreateUntrackedNodeSelector as createUntrackedNodeSelector } from '../../../areas/bundle/curation/exported.js';
import type { BlacklistShortcutUndo } from '../../../../../../contracts/types/shared/sourcing/blacklistReview.js';
import type { BundleNodeConfig } from '../../../../../../contracts/types/shared/bundle-graph/bundleNodeConfig';
import { nodeConfigMatchesNode } from '../../../../../../shared_code/utils/bundleNodeConfigUtils';
import { applySensitiveFromApiData, applyNodeConfigsToNodes, buildNodeConfigs } from '../../../../../../shared_code/utils/bundleNodeConfigUtils';
import { appShellQueryPublishedUrl } from '../../../areas/bundle/sharing/exported.js';
import { fetchBundleEditData, BundleEditData } from '../../utils/bundleApi';
import { useParams } from 'react-router-dom';
import { useLinkedSurface, usePlaceSelection } from '../../places/placeContext.js';
import type { PlaceNodeReference } from '../../../../../../contracts/places/index.js';
import { logger } from '../../utils/logger';
import { openExternal } from '../../utils/openExternal';
import { useAppNavigation } from '../../utils/appNavigation';
import { DisabledTooltip } from '../../components/DisabledTooltip';
import { AppShellComponentDeleteBundleModal as DeleteBundleModal } from '../../../areas/bundles/exported.js';
import RenameBundleModal from '../../bundle-management/RenameBundleModal';

const SHARE_TABS: readonly PreviewModalTab[] = ['publish', 'localExport', 'advanced'];
const PLACE_TAB_BY_PREVIEW_TAB: Record<PreviewModalTab, string> = {
  bundlePreview: 'bundle-preview', changes: 'changes', versions: 'versions',
  publish: 'publish', localExport: 'local-export', advanced: 'advanced',
};
const PREVIEW_TAB_BY_PLACE_TAB: Record<string, PreviewModalTab> = Object.fromEntries(
  Object.entries(PLACE_TAB_BY_PREVIEW_TAB).map(([tab, placeTab]) => [placeTab, tab as PreviewModalTab]),
);

const BundleEditor: React.FC = () => {
  const { slug } = useParams<{ slug: string }>();
  const navigateInApp = useAppNavigation('bundleEditor');
  const [sourceTrackingOutcome, setSourceTrackingOutcome] = useState<SnapshotTrackingOutcome>();
  useEffect(() => setSourceTrackingOutcome(undefined), [slug]);
  const [pendingSourceChanges, setPendingSourceChanges] = useState(false);
  const [sourceCheckCompleted, setSourceCheckCompleted] = useState(false);
  const handleSourceCheck = useCallback((pending: boolean) => { setPendingSourceChanges(pending); setSourceCheckCompleted(true); }, []);
  useEffect(() => { setSourceCheckCompleted(false); setPendingSourceChanges(false); }, [slug]);
  const [frontierUnavailable, setFrontierUnavailable] = useState<string | null>(null);
  const [sourceChangeTrigger, setSourceChangeTrigger] = useState(0);
  const [isManageSourcesOpen, setIsManageSourcesOpen] = useState(false);
  const [sourcingOpen, setSourcingOpen] = useState(false);
  // Which editor instance switches modes, so a mode that never switches can be traced.
  const editorInstance = useRef(Math.random().toString(36).slice(2, 7)).current;
  useEffect(() => {
    logger.debug(`[editor-mode] editor ${editorInstance} mounted`);
    return () => logger.debug(`[editor-mode] editor ${editorInstance} unmounted`);
  }, [editorInstance]);
  useEffect(() => logger.debug(`[editor-mode] editor ${editorInstance} sourcing=${sourcingOpen}`), [editorInstance, sourcingOpen]);
  const [awaitingAcceptedGraph, setAwaitingAcceptedGraph] = useState(false);
  const [sourceReviewTrigger, setSourceReviewTrigger] = useState(0);
  const [blacklistUndo, setBlacklistUndo] = useState<BlacklistShortcutUndo | null>(null);
  const [blacklistNotice, setBlacklistNotice] = useState<string | null>(null);
  useEffect(() => { setBlacklistUndo(null); setBlacklistNotice(null); }, [slug]);
  const [isSourceSnapshotsOpen, setIsSourceSnapshotsOpen] = useState(false);
  const [graph, setGraph] = useState<Graph | null>(null);
  const [filters, setFilters, reloadCustomFilters] = useFilterState(slug || '');
  const [updateTrigger, setUpdateTrigger] = useState(0);

  const [bundleNodeConfigs, setBundleNodeConfigs] = useState<BundleNodeConfig[] | null>(null);
  const [entryBundleNodeId, setEntryBundleNodeId] = useState<string | null>(null);
  const [defaultTraversalBundleNodeId, setDefaultTraversalBundleNodeId] = useState<string | null>(null);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [hasDraftChanges, setHasDraftChanges] = useState(false);
  const [isSelectionPanelCollapsed, setIsSelectionPanelCollapsed] = useState(true);
  const [selectedNodeKeys, setSelectedNodeKeys] = useState<Set<EncodedBundleNodeKey>>(new Set());
  const [configChangeTrigger, setConfigChangeTrigger] = useState(0);

  // Preview/Publish modal state
  const [isPublishModalOpen, setIsPublishModalOpen] = useState(false);
  const [isModalBusy, setIsModalBusy] = useState(false);
  const [previewStartPage, setPreviewStartPage] = useState<{ title: string; sourceGraphSubdirectory?: string; sourceId?: string } | undefined>();
  const [previewModalTab, setPreviewModalTab] = useState<PreviewModalTab>('bundlePreview');
  const [previewCustomize, setPreviewCustomize] = useState(false);
  const [previewStartKey, setPreviewStartKey] = useState<EncodedBundleNodeKey | null>(null);
  const [focusedNodeKey, setFocusedNodeKey] = useState<EncodedBundleNodeKey | null>(null);
  const [hooksHaveErrors, setHooksHaveErrors] = useState(false); // Track if hooks have load errors

  const [hasPublishedVersions, setHasPublishedVersions] = useState(false);


  // Single page preview warning callout state
  const [isSinglePageWarningOpen, setIsSinglePageWarningOpen] = useState(false);
  const { dismissed: calloutPreviewSinglePageDismissed, setDismissed: setCalloutPreviewSinglePageDismissed } = useSinglePagePreviewCallout();

  // Graph loading error state
  const [graphError, setGraphError] = useState<string | null>(null);
  const [isRecalculatingGraph, setIsRecalculatingGraph] = useState(false);

  // Bundle logs modal state
  const [isBundleLogsModalOpen, setIsBundleLogsModalOpen] = useState(false);
  const [bundleGuid, setBundleGuid] = useState<string | null>(null);

  // Bundle menu dropdown state
  const [isBundleMenuOpen, setIsBundleMenuOpen] = useState(false);
  const bundleMenuRef = useRef<HTMLDivElement>(null);

  // Delete bundle modal state
  const [isDeleteBundleModalOpen, setIsDeleteBundleModalOpen] = useState(false);
  const [isRenameBundleModalOpen, setIsRenameBundleModalOpen] = useState(false);

  // Edit bundle modal state
  const [isEditBundleModalOpen, setIsEditBundleModalOpen] = useState(false);
  const [bundleToEdit, setBundleToEdit] = useState<BundleEditData | null>(null);
  const [directories, setDirectories] = useState<string[]>([]);

  // Derive frontier state from filter
  const frontierFilter = filters.find(f => f.id === 'frontier-filter');
  const viewFrontierEnabled = frontierFilter?.enabled ?? false;
  const frontierDepth = frontierFilter?.thresholdValue ?? 1;


  type OverrideSetting = 'inherit' | 'enabled' | 'disabled';

  // Global publish option defaults (loaded from app config; default true)
  const [globalGenerationBreadcrumbsEnabled, setGlobalGenerationBreadcrumbsEnabled] = useState(true);
  const [globalGenerationBacklinksEnabled, setGlobalGenerationBacklinksEnabled] = useState(true);
  const [globalGenerationTagsEnabled, setGlobalGenerationTagsEnabled] = useState(true);
  const [globalGenerationSearchEnabled, setGlobalGenerationSearchEnabled] = useState(true);
  const [globalGenerationHoverPreviewEnabled, setGlobalGenerationHoverPreviewEnabled] = useState(false);
  const [globalGenerationFolderNavigationEnabled, setGlobalGenerationFolderNavigationEnabled] = useState(false);
  const [globalGenerationSourcesExportEnabled, setGlobalGenerationSourcesExportEnabled] = useState(false);
  const [globalGenerationSourceFilesEnabled, setGlobalGenerationSourceFilesEnabled] = useState(true);
  const [globalGenerationOpenKnowledgeFormatEnabled, setGlobalGenerationOpenKnowledgeFormatEnabled] = useState(false);
  const [globalGenerationSpacedRepetitionEnabled, setGlobalGenerationSpacedRepetitionEnabled] = useState(false);
  const [globalGenerationSpacedRepetitionTags, setGlobalGenerationSpacedRepetitionTags] = useState<string[]>([]);

  // Bundle-level overrides (inherit by default)
  const [bundleGenerationBreadcrumbsSetting, setBundleGenerationBreadcrumbsSetting] = useState<OverrideSetting>('inherit');
  const [bundleGenerationBacklinksSetting, setBundleGenerationBacklinksSetting] = useState<OverrideSetting>('inherit');
  const [bundleGenerationTagsSetting, setBundleGenerationTagsSetting] = useState<OverrideSetting>('inherit');
  const [bundleGenerationSearchSetting, setBundleGenerationSearchSetting] = useState<OverrideSetting>('inherit');
  const [bundleGenerationHoverPreviewSetting, setBundleGenerationHoverPreviewSetting] = useState<OverrideSetting>('inherit');
  const [bundleGenerationFolderNavigationSetting, setBundleGenerationFolderNavigationSetting] = useState<OverrideSetting>('inherit');
  const [bundleGenerationSourcesExportSetting, setBundleGenerationSourcesExportSetting] = useState<OverrideSetting>('inherit');
  const [bundleGenerationSourceFilesSetting, setBundleGenerationSourceFilesSetting] = useState<OverrideSetting>('inherit');
  const [bundleGenerationOpenKnowledgeFormatSetting, setBundleGenerationOpenKnowledgeFormatSetting] = useState<OverrideSetting>('inherit');
  const [bundleGenerationSpacedRepetitionSetting, setBundleGenerationSpacedRepetitionSetting] = useState<OverrideSetting>('inherit');
  const [bundleGenerationSpacedRepetitionTags, setBundleGenerationSpacedRepetitionTags] = useState<string[] | null>(null);

  // Check draft status
  const checkDraftStatus = useCallback(async (signal?: AbortSignal) => {
    if (!slug) return;
    try {
      const response = await apiRequest(
        `bundles/${slug}/curation/bundle-config-draft-status`,
        { signal },
      );
      const data = await response.json();
      if (signal?.aborted) return;
      setHasDraftChanges(data.hasChanges);
    } catch (error) {
      if (signal?.aborted) return;
      logger.error('Failed to check draft status:', error);
    }
  }, [slug]);

  // Auto-reload working graph when config changes
  const reloadWorkingGraph = useCallback(() => {
    setIsRecalculatingGraph(true);
    setConfigChangeTrigger(prev => prev + 1);
  }, []);

  const refreshBundleNodeConfigs = useCallback(() => {
    if (!slug) return;
    apiRequest(`bundles/${slug}/curation/bundle-config`)
      .then(res => res.json())
      .then(data => {
        setBundleNodeConfigs(Array.isArray(data.configs) ? data.configs : []);
      })
      .catch(error => {
        logger.error('Failed to refresh bundle-config:', error);
      });
  }, [slug]);

  // Check if bundle has published versions
  const checkPublishedVersions = useCallback(async () => {
    if (!slug) return;
    try {
      const response = await apiRequest(`bundles/${slug}/review/versions`);
      if (response.ok) {
        const data = await response.json();
        setHasPublishedVersions(data.versions && data.versions.length > 0);
      }
    } catch (error) {
      logger.error('Failed to check published versions:', error);
    }
  }, [slug]);

  // Check hooks load status for error indicator
  const checkHooksLoadStatus = useCallback(async () => {
    if (!slug) return;
    try {
      const response = await apiRequest(`bundles/${slug}/generation/hooks/load-status`);
      if (response.ok) {
        const data = await response.json();
        setHooksHaveErrors(!data.allLoaded);
      }
    } catch (error) {
      logger.error('Failed to check hooks load status:', error);
      setHooksHaveErrors(false);
    }
  }, [slug]);

  // Check hooks load status on mount and when graph changes
  useEffect(() => {
    checkHooksLoadStatus();
  }, [checkHooksLoadStatus, configChangeTrigger]);

  // Close bundle menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (bundleMenuRef.current && !bundleMenuRef.current.contains(event.target as Node)) {
        setIsBundleMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleOpenWebsite = async () => {
    if (!slug) return;
    try {
      const url = await appShellQueryPublishedUrl(slug);
      if (!url) return;
      await openExternal(url, 'bundleEditor');
    } catch (err) {
      logger.error('Failed to get website URL:', err);
      alert(`Failed to get website URL: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleEditBundle = async () => {
    if (!slug) return;
    try {
      const { bundleEditData, directories: dirs } = await fetchBundleEditData(slug);
      setBundleToEdit(bundleEditData);
      setDirectories(dirs);
      setIsEditBundleModalOpen(true);
    } catch (err) {
      logger.error('Failed to load bundle for editing:', err);
      alert('Failed to load bundle data for editing');
    }
  };

  useEffect(() => {
    checkPublishedVersions();
  }, [checkPublishedVersions]);

  useEffect(() => {
    if (!slug) return;
    apiRequest(`bundles/${slug}/config`)
      .then(res => res.json())
      .then(config => {
        setBundleGuid(typeof config.bundleGuid === 'string' ? config.bundleGuid : null);
        setEntryBundleNodeId(typeof config.entryBundleNodeId === 'string' ? config.entryBundleNodeId : null);
        setDefaultTraversalBundleNodeId(typeof config.defaultTraversalBundleNodeId === 'string' ? config.defaultTraversalBundleNodeId : null);

        // Load bundle publish option overrides (missing => inherit)
        const toSetting = (v: unknown): OverrideSetting =>
          v === undefined ? 'inherit' : v === false ? 'disabled' : 'enabled';

        setBundleGenerationBreadcrumbsSetting(toSetting(config.generationBreadcrumbsEnabled));
        setBundleGenerationBacklinksSetting(toSetting(config.generationBacklinksEnabled));
        setBundleGenerationTagsSetting(toSetting(config.generationTagsEnabled));
        setBundleGenerationSearchSetting(toSetting(config.generationSearchEnabled));
        setBundleGenerationHoverPreviewSetting(toSetting(config.generationHoverPreviewEnabled));
        setBundleGenerationFolderNavigationSetting(toSetting(config.generationFolderNavigationEnabled));
        setBundleGenerationSourcesExportSetting(toSetting(config.generationMarkdownZipEnabled));
        setBundleGenerationSourceFilesSetting(toSetting(config.generationSourceFilesEnabled));
        setBundleGenerationOpenKnowledgeFormatSetting(toSetting(config.generationOpenKnowledgeFormatEnabled));
        setBundleGenerationSpacedRepetitionSetting(toSetting(config.generationSpacedRepetitionEnabled));
        setBundleGenerationSpacedRepetitionTags(
          Array.isArray(config.generationSpacedRepetitionTags)
            ? config.generationSpacedRepetitionTags.filter((tag: unknown): tag is string => typeof tag === 'string')
            : null
        );

        setConfigLoaded(true);
      })
      .catch(() => {
        logger.error('Failed to load bundle config');
        setConfigLoaded(true);
      });
  }, [slug]);

  // Load global publish option defaults from app config
  useEffect(() => {
    apiRequest(`app-config`)
      .then(res => res.json())
      .then((cfg: {
        generationBreadcrumbsEnabled?: boolean;
        generationBacklinksEnabled?: boolean;
        generationTagsEnabled?: boolean;
        generationSearchEnabled?: boolean;
        generationHoverPreviewEnabled?: boolean;
        generationFolderNavigationEnabled?: boolean;
        generationMarkdownZipEnabled?: boolean;
        generationSourceFilesEnabled?: boolean;
        generationOpenKnowledgeFormatEnabled?: boolean;
        generationSpacedRepetitionEnabled?: boolean;
        generationSpacedRepetitionTags?: string[];
      }) => {
        setGlobalGenerationBreadcrumbsEnabled(cfg.generationBreadcrumbsEnabled !== false);
        setGlobalGenerationBacklinksEnabled(cfg.generationBacklinksEnabled !== false);
        setGlobalGenerationTagsEnabled(cfg.generationTagsEnabled !== false);
        setGlobalGenerationSearchEnabled(cfg.generationSearchEnabled !== false);
        setGlobalGenerationHoverPreviewEnabled(cfg.generationHoverPreviewEnabled === true);
        setGlobalGenerationFolderNavigationEnabled(cfg.generationFolderNavigationEnabled === true);
        setGlobalGenerationSourcesExportEnabled(cfg.generationMarkdownZipEnabled === true);
        setGlobalGenerationSourceFilesEnabled(cfg.generationSourceFilesEnabled !== false);
        setGlobalGenerationOpenKnowledgeFormatEnabled(cfg.generationOpenKnowledgeFormatEnabled === true);
        setGlobalGenerationSpacedRepetitionEnabled(cfg.generationSpacedRepetitionEnabled === true);
        setGlobalGenerationSpacedRepetitionTags(
          Array.isArray(cfg.generationSpacedRepetitionTags)
            ? cfg.generationSpacedRepetitionTags.filter((tag: unknown): tag is string => typeof tag === 'string')
            : []
        );
      })
      .catch(() => {
        // Defaults stay true
      });
  }, []);

  const graphFetchToken = useRef<symbol | null>(null);
  const commandRefreshQueued = useRef(false);
  useEffect(() => {
    if (!configLoaded) return;
    const requestToken = Symbol();
    graphFetchToken.current = requestToken;
    // Clear previous error when starting a new fetch
    setGraphError(null);
    let cancelled = false;
    const controller = new AbortController();
    const abort = () => controller.abort();
    window.addEventListener('pagehide', abort);
    const frontierParam = viewFrontierEnabled && !pendingSourceChanges ? `?frontierDepth=${frontierDepth}` : '';
    const url = `bundles/${slug || ''}/curation/working-graph${frontierParam}`;
    logger.debug('Fetching working graph from:', url);
    apiRequest(url, { signal: controller.signal })
      .then(res => {
        if (!res.ok) {
          // Parse error response and extract message
          return res.json().then(data => {
            const errorMessage = data.message || data.error || `Failed to load working graph (status ${res.status})`;
            throw new Error(errorMessage);
          }).catch(jsonErr => {
            // If JSON parsing fails, try text
            if (jsonErr instanceof Error && jsonErr.message !== 'Unexpected token') {
              throw jsonErr; // Re-throw if it's our custom error
            }
            return res.text().then(text => {
              throw new Error(`Failed to load working graph. Status: ${res.status}. ${text}`);
            });
          });
        }
        return res.json();
      })
      .then(data => {
        if (!data.nodes || !data.edges) {
          logger.error('Received data does not contain nodes or edges:', data);
          // Potentially set an error state or throw an error to be caught
          throw new Error('Invalid data structure received from server.');
        }
        if (cancelled) return;
        setFrontierUnavailable(data.frontierUnavailable ?? null);
        if (typeof data.entryBundleNodeId === 'string') setEntryBundleNodeId(data.entryBundleNodeId);
        if (typeof data.defaultTraversalBundleNodeId === 'string') setDefaultTraversalBundleNodeId(data.defaultTraversalBundleNodeId);
        const g = new Graph();
        g.commandFilters = data.commandFilters ?? [];
        g.sources = data.sources ?? [];
        g.sourceDiagnostics = data.sourceDiagnostics ?? [];
        g.ignoredSourceNames = data.ignoredSourceNames ?? [];
        g.sourceContentView = data.sourceContentView ?? 'accepted';
        const nodesWithSensitive = applySensitiveFromApiData(data.nodes as IBundleNode[]);
        nodesWithSensitive.forEach(node => g.addNode(node));
        (data.edges as IEdge[]).forEach(edge => g.addEdge(edge));
        // Store full source graph link data (including pages outside working graph)
        g.setLinkSourceData(
          data.allInlinkSources || {},
          data.allOutlinkTargets || {}
        );
        setGraph(g);
        setGraphError(null); // Clear error on success
      })
      .catch(err => {
        if (cancelled || controller.signal.aborted) return;
        logger.error('Failed to load working graph:', err);
        setGraphError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (graphFetchToken.current === requestToken) {
          graphFetchToken.current = null;
          if (!cancelled && commandRefreshQueued.current) { commandRefreshQueued.current = false; setConfigChangeTrigger(value => value + 1); }
        }
        if (!cancelled) { setIsRecalculatingGraph(false); setAwaitingAcceptedGraph(false); }
      });
    return () => { cancelled = true; controller.abort(); window.removeEventListener('pagehide', abort); };
  }, [slug, configLoaded, configChangeTrigger, viewFrontierEnabled, frontierDepth, pendingSourceChanges, sourceCheckCompleted]);

  useEffect(() => {
    if (!graph) return;
    const handleGraphChange = () => {
      setUpdateTrigger(prev => prev + 1);
    };
    graph.subscribe(handleGraphChange);
    return () => {
      graph.unsubscribe(handleGraphChange);
    };
  }, [graph]);

  const hasCommandFilters = filters.some(filter => filter.enabled && filter.hasCommandSelector);
  const commandWorkPending = hasCommandFilters && (!graph?.commandFilters.length || graph.commandFilters.some(state => state.running > 0 || (!state.paused && state.pending > 0)));
  useEffect(() => {
    if (!hasCommandFilters) return;
    const poll = () => { if (!graphFetchToken.current && !document.hidden) setConfigChangeTrigger(value => value + 1); };
    const refresh = () => { if (graphFetchToken.current) commandRefreshQueued.current = true; else poll(); };
    const timer = commandWorkPending ? window.setInterval(poll, 1500) : undefined;
    window.addEventListener('command-filter-change', refresh);
    return () => { if (timer) window.clearInterval(timer); window.removeEventListener('command-filter-change', refresh); };
  }, [hasCommandFilters, commandWorkPending]);
  const previousCommandWork = useRef(false);
  useEffect(() => {
    if (previousCommandWork.current && !commandWorkPending && graph?.commandFilters.some(state => state.status === 'completed')) {
      window.dispatchEvent(new CustomEvent('command-filter-completed', { detail: slug }));
    }
    previousCommandWork.current = commandWorkPending;
  }, [commandWorkPending, graph, slug]);

  // Filter out selected pages that are no longer in the graph
  useEffect(() => {
    if (!graph || selectedNodeKeys.size === 0) return;

    const currentNodeKeys = new Set<EncodedBundleNodeKey>(graph.getAllNodes().map(node => node.bundleNodeKey));
    const filteredSelection = new Set(
      Array.from(selectedNodeKeys).filter(bundleNodeKey => currentNodeKeys.has(bundleNodeKey))
    );
    
    // Only update if the selection actually changed
    if (filteredSelection.size !== selectedNodeKeys.size) {
      setSelectedNodeKeys(filteredSelection);
    }
  }, [graph, updateTrigger, selectedNodeKeys]); // Include selectedNodeKeys in dependencies

  useEffect(() => {
    if (!graph) return;
    const controller = new AbortController();
    // Navigation cancels the request; treat that like unmounting rather than a load failure.
    const abort = () => controller.abort();
    window.addEventListener('pagehide', abort);
    // Fetch bundle-config after graph is loaded
    apiRequest(
      `bundles/${slug || ''}/curation/bundle-config`,
      { signal: controller.signal },
    )
      .then(res => res.json())
      .then(data => {
        if (controller.signal.aborted) return;
        const loadedBundleNodeConfigs: BundleNodeConfig[] = Array.isArray(data.configs) ? data.configs : [];
        setBundleNodeConfigs(loadedBundleNodeConfigs);
        // Check draft status after loading config
        void checkDraftStatus(controller.signal);
      })
      .catch(err => {
        if (controller.signal.aborted) return;
        logger.error('Failed to load bundle-config:', err);
      });
    return () => { controller.abort(); window.removeEventListener('pagehide', abort); };
  }, [graph, slug, checkDraftStatus, entryBundleNodeId]);

  useEffect(() => {
    if (!graph || !bundleNodeConfigs) return;
    // Apply config to bundle nodes using the shared utility.
    const allNodes = graph.getAllNodes();
    applyNodeConfigsToNodes(allNodes, bundleNodeConfigs);

    // Update the graph instance for each node that has a config applied
    // This triggers graph change listeners
    bundleNodeConfigs.forEach(cfg => {
      const node = allNodes.find(candidate =>
        nodeConfigMatchesNode(
          cfg,
          candidate.bundleNodeName,
          candidate.sourceGraphSubdirectory,
          candidate.fileType,
          candidate.bundleNodeKind,
          candidate.bundleNodeId,
          candidate.sourceId,
        )
      );
      if (node) {
        graph.updateNode(node.bundleNodeKey, node);
      }
    });
    // Force update to reflect changes
    setUpdateTrigger(prev => prev + 1);
  }, [graph, bundleNodeConfigs]);

  // Auto-select page from CLI target if available
  useEffect(() => {
    if (!graph) return;

    const autoSelectPageName = sessionStorage.getItem('autoSelectPageName');
    if (autoSelectPageName) {
      // Find the page by title
      let source: { directory?: string; folder?: string } | null = null;
      try { source = JSON.parse(sessionStorage.getItem('autoSelectPageSource') ?? 'null'); } catch { /* An older navigation can retain only a title. */ }
      const pageToSelect = graph.getAllNodes().find(p => p.bundleNodeName === autoSelectPageName && (!source?.directory || (
        p.sourceGraphSubdirectory === source.folder
        && (graph.sources.length === 0 || graph.sources.find(candidate => candidate.id === p.sourceId)?.directory === source.directory)
      )));
      if (pageToSelect) {
        logger.debug(`Auto-selecting page: ${autoSelectPageName}`);
        setSelectedNodeKeys(new Set([pageToSelect.bundleNodeKey]));
        setIsSelectionPanelCollapsed(false);
        setFocusedNodeKey(pageToSelect.bundleNodeKey);
        // Clear the session storage after selection
        sessionStorage.removeItem('autoSelectPageName');
        sessionStorage.removeItem('autoSelectPageSource');
      }
    }
  }, [graph]);

  // Build merged configs from current bundle pages + preserved configs for pages not in view
  // (for example if you have a different traversal page selected)
  const buildMergedNodeConfigs = useCallback((): BundleNodeConfig[] => {
    if (!graph) return [];

    const allNodes = graph.getAllNodes();
    const currentConfigs = buildNodeConfigs(allNodes);

    // Preserve configs for pages not in current view
    // Use nodeConfigMatchesNode for comparison to handle the case where old configs don't have fileType
    // (nodeConfigMatchesNode treats undefined fileType as "match any", matching the backend's behavior)
    const preservedConfigs = (bundleNodeConfigs || []).filter(cfg => {
      const hasMatchingNodeInCurrentGraph = allNodes.some(node =>
        nodeConfigMatchesNode(
          cfg,
          node.bundleNodeName,
          node.sourceGraphSubdirectory,
          node.fileType,
          node.bundleNodeKind,
          node.bundleNodeId,
          node.sourceId,
        )
      );
      return !hasMatchingNodeInCurrentGraph;
    });

    return [...currentConfigs, ...preservedConfigs].sort((a, b) => a.bundleNodeName.localeCompare(b.bundleNodeName));
  }, [graph, bundleNodeConfigs]);

  // Save current configuration to draft
  const saveToDraft = useCallback(async () => {
    if (!graph) return;
    const nodeConfigs = buildMergedNodeConfigs();
    try {
      await stageBoundary(slug || '', nodeConfigs);
      setSourceReviewTrigger(value => value + 1);
      refreshBundleNodeConfigs();
      reloadWorkingGraph();
    } catch (error) {
      logger.error('Error saving draft configuration:', error);
    }
  }, [graph, buildMergedNodeConfigs, slug, refreshBundleNodeConfigs, reloadWorkingGraph]);

  // Shared implementation for saving the full config and committing it.
  // When commitMessage is provided, it's used instead of the default ("auto-save" path).
  const saveAndCommitConfig = useCallback(async (commitMessage?: string) => {
    if (!graph) return;
    const nodeConfigs = buildMergedNodeConfigs();
    try {
      const response = await apiRequest(`bundles/${slug || ''}/curation/bundle-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ configs: nodeConfigs, isDraft: false, commitMessage })
      });
      if (!response.ok) throw new Error('Failed to save configuration');
      logger.info('Configuration saved successfully!');
      checkDraftStatus();
    } catch (error) {
      logger.error('Error saving configuration:', error);
    }
  }, [graph, buildMergedNodeConfigs, slug, checkDraftStatus]);

  const handleSaveConfig = useCallback(async () => {
    await saveAndCommitConfig();
  }, [saveAndCommitConfig]);

  const handleAutoSaveConfig = useCallback(async (options?: { boundaryKeys: EncodedBundleNodeKey[] }) => {
    if (!options?.boundaryKeys) { await saveAndCommitConfig('auto-save config on simple change'); return; }
    const changes = options.boundaryKeys.flatMap(key => {
      const node = graph?.getNode(key); return node?.conf ? [node.conf] : [];
    });
    try {
      const result = await applyBlacklistReview(slug || '', changes);
      if (result.mode === 'sourcing') {
        setBlacklistNotice(null); setBlacklistUndo(null); setSourceReviewTrigger(value => value + 1);
      } else { setBlacklistUndo(result.undo); setBlacklistNotice('Blacklist updated. No other pages entered or left scope.'); }
    } catch (error) { setBlacklistNotice(error instanceof Error ? error.message : String(error)); }
    refreshBundleNodeConfigs(); reloadWorkingGraph();
  }, [graph, slug, saveAndCommitConfig, refreshBundleNodeConfigs, reloadWorkingGraph]);

  const undoBlacklistShortcut = async () => {
    if (!blacklistUndo || !slug) return;
    try { await undoBlacklistReview(slug, blacklistUndo); setBlacklistUndo(null); setBlacklistNotice(null); }
    catch (error) { setBlacklistNotice(error instanceof Error ? error.message : String(error)); }
    refreshBundleNodeConfigs(); reloadWorkingGraph();
  };

  // Check for localStorage flag to save config after reload
  useEffect(() => {
    if (localStorage.getItem('shouldSaveConfigAfterReload') === 'true') {
      localStorage.removeItem('shouldSaveConfigAfterReload');
      // Wait a bit for component to fully initialize before saving
      const timer = setTimeout(() => {
        handleSaveConfig();
      }, 1000);
      return () => {
        clearTimeout(timer);
      };
    }
  }, [handleSaveConfig]);

  const handleUndoChanges = async () => {
    try {
      // Delete the draft
      await apiRequest(`bundles/${slug || ''}/curation/bundle-config-draft`, {
        method: 'DELETE'
      });

      // Re-fetch the committed config (not draft) and apply directly
      // This avoids a full graph reload which would cause a flash of 0-tracked state
      const response = await apiRequest(`bundles/${slug || ''}/curation/bundle-config`);
      const data = await response.json();
      const committedConfigs: BundleNodeConfig[] = Array.isArray(data.configs) ? data.configs : [];

      // Reset all pages to untracked/unblacklisted before applying committed config
      if (graph) {
        const allNodes = graph.getAllNodes();
        allNodes.forEach(page => {
          page.tracked = false;
          page.blacklisted = false;
          page.conf = undefined;
        });
      }

      // Setting bundleNodeConfigs triggers the config apply effect which will
      // re-apply the committed config to the (now-reset) pages
      setBundleNodeConfigs(committedConfigs);
      checkDraftStatus();
      // Reload the working graph so the backend re-traverses with the restored
      // config (e.g. restored outlinks_depth brings back pages that were removed).
      reloadWorkingGraph();
    } catch (error) {
      logger.error('Error undoing changes:', error);
    }
  };

  const handlePreviewPage = (bundleNodeKey: EncodedBundleNodeKey) => {
    if (!slug || !graph) return;
    if (isModalBusy) return;

    const page = graph.getNode(bundleNodeKey);
    if (!page) return;

    const pageTitle = page.data?.title || page.label || bundleNodeKey;
    setPreviewStartPage({ title: pageTitle, sourceGraphSubdirectory: page.sourceGraphSubdirectory, sourceId: page.sourceId });
    setPreviewStartKey(bundleNodeKey);
    setIsPublishModalOpen(true);
  };

  // Detect when nothing beyond the starting selections is tracked: the entry
  // node plus, for a collection, its members. updateTrigger is needed because
  // the graph object reference does not change when node data updates.
  const onlyStartTrackedKind = useMemo((): 'page' | 'structure' | null => {
    if (!graph) return null;
    const allNodes = graph.getAllNodes();
    const entryNode = allNodes.find(node => entryBundleNodeId ? node.bundleNodeId === entryBundleNodeId : node.depth === 0);
    if (!entryNode?.tracked) return null;
    const startIds = new Set<string>(entryNode.bundleNodeKind === 'collection' ? entryNode.memberBundleNodeIds : []);
    const isStart = (node: IBundleNode) => node === entryNode || Boolean(node.bundleNodeId && startIds.has(node.bundleNodeId));
    if (allNodes.some(node => node.tracked && !isStart(node))) return null;
    return entryNode.bundleNodeKind === 'file' ? 'page' : 'structure';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, updateTrigger, entryBundleNodeId]);

  const handlePreview = () => {
    if (isModalBusy) return;
    // Show warning if only the starting selections are tracked and the user hasn't dismissed it before
    if (onlyStartTrackedKind && !calloutPreviewSinglePageDismissed) {
      setIsSinglePageWarningOpen(true);
      return;
    }
    setPreviewStartPage(undefined);
    setPreviewStartKey(null);
    setIsPublishModalOpen(true);
  };

  const handleSinglePageWarningContinue = () => {
    setIsSinglePageWarningOpen(false);
    setCalloutPreviewSinglePageDismissed(true);
    setPreviewStartPage(undefined);
    setIsPublishModalOpen(true);
  };

  const settingToPayload = (setting: OverrideSetting): boolean | null => {
    if (setting === 'inherit') return null;
    return setting === 'enabled';
  };

  // Update a bundle-level override (inherit/enable/disable) - just persist to server
  const handleBundleGenerationOptionChange = async (option: 'breadcrumbs' | 'backlinks' | 'tags' | 'search' | 'hoverPreview' | 'folderNavigation' | 'sourcesExport' | 'sourceFiles' | 'openKnowledgeFormat' | 'spacedRepetition', setting: OverrideSetting) => {
    if (!slug) return;

    // Update local state immediately
    if (option === 'breadcrumbs') {
      setBundleGenerationBreadcrumbsSetting(setting);
    } else if (option === 'backlinks') {
      setBundleGenerationBacklinksSetting(setting);
      if (setting === 'disabled') {
        setBundleGenerationTagsSetting('disabled');
      }
    } else if (option === 'tags') {
      setBundleGenerationTagsSetting(setting);
    } else if (option === 'search') {
      setBundleGenerationSearchSetting(setting);
    } else if (option === 'folderNavigation') {
      setBundleGenerationFolderNavigationSetting(setting);
    } else if (option === 'sourceFiles') {
      setBundleGenerationSourceFilesSetting(setting);
    } else if (option === 'sourcesExport') {
      setBundleGenerationSourcesExportSetting(setting);
    } else if (option === 'openKnowledgeFormat') {
      setBundleGenerationOpenKnowledgeFormatSetting(setting);
    } else if (option === 'spacedRepetition') {
      setBundleGenerationSpacedRepetitionSetting(setting);
    } else {
      setBundleGenerationHoverPreviewSetting(setting);
    }

    const payloadMap: Record<string, Record<string, boolean | null>> = {
      breadcrumbs: { generationBreadcrumbsEnabled: settingToPayload(setting) },
      backlinks: {
        generationBacklinksEnabled: settingToPayload(setting),
        ...(setting === 'disabled' ? { generationTagsEnabled: false } : {})
      },
      tags: { generationTagsEnabled: settingToPayload(setting) },
      search: { generationSearchEnabled: settingToPayload(setting) },
      hoverPreview: { generationHoverPreviewEnabled: settingToPayload(setting) },
      folderNavigation: { generationFolderNavigationEnabled: settingToPayload(setting) },
      sourcesExport: { generationMarkdownZipEnabled: settingToPayload(setting) },
      sourceFiles: { generationSourceFilesEnabled: settingToPayload(setting) },
      openKnowledgeFormat: { generationOpenKnowledgeFormatEnabled: settingToPayload(setting) },
      spacedRepetition: { generationSpacedRepetitionEnabled: settingToPayload(setting) },
    };
    const updatePayload = payloadMap[option];

    try {
      await apiRequest(`bundles/${slug}/generation/options`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatePayload)
      });
    } catch (error) {
      logger.error('Failed to update bundle publish option:', error);
    }
  };

  // Update a global default - just persist to server
  const handleGlobalGenerationOptionChange = async (option: 'breadcrumbs' | 'backlinks' | 'tags' | 'search' | 'hoverPreview' | 'folderNavigation' | 'sourcesExport' | 'sourceFiles' | 'openKnowledgeFormat' | 'spacedRepetition', enabled: boolean) => {
    // Update local state immediately
    if (option === 'breadcrumbs') setGlobalGenerationBreadcrumbsEnabled(enabled);
    if (option === 'backlinks') setGlobalGenerationBacklinksEnabled(enabled);
    if (option === 'tags') setGlobalGenerationTagsEnabled(enabled);
    if (option === 'search') setGlobalGenerationSearchEnabled(enabled);
    if (option === 'hoverPreview') setGlobalGenerationHoverPreviewEnabled(enabled);
    if (option === 'folderNavigation') setGlobalGenerationFolderNavigationEnabled(enabled);
    if (option === 'sourcesExport') setGlobalGenerationSourcesExportEnabled(enabled);
    if (option === 'sourceFiles') setGlobalGenerationSourceFilesEnabled(enabled);
    if (option === 'openKnowledgeFormat') setGlobalGenerationOpenKnowledgeFormatEnabled(enabled);
    if (option === 'spacedRepetition') setGlobalGenerationSpacedRepetitionEnabled(enabled);

    const payloadMap: Record<string, Record<string, boolean>> = {
      breadcrumbs: { generationBreadcrumbsEnabled: enabled },
      backlinks: { generationBacklinksEnabled: enabled, ...(enabled ? {} : { generationTagsEnabled: false }) },
      tags: { generationTagsEnabled: enabled },
      search: { generationSearchEnabled: enabled },
      hoverPreview: { generationHoverPreviewEnabled: enabled },
      folderNavigation: { generationFolderNavigationEnabled: enabled },
      sourcesExport: { generationMarkdownZipEnabled: enabled },
      sourceFiles: { generationSourceFilesEnabled: enabled },
      openKnowledgeFormat: { generationOpenKnowledgeFormatEnabled: enabled },
      spacedRepetition: { generationSpacedRepetitionEnabled: enabled },
    };
    const updatePayload = payloadMap[option];

    try {
      const res = await apiRequest(`generation/options`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatePayload)
      });
      if (res.ok) {
        const data = await res.json();
        const cfg = data.settings as {
          generationBreadcrumbsEnabled?: boolean;
          generationBacklinksEnabled?: boolean;
          generationTagsEnabled?: boolean;
          generationSearchEnabled?: boolean;
          generationHoverPreviewEnabled?: boolean;
          generationFolderNavigationEnabled?: boolean;
          generationMarkdownZipEnabled?: boolean;
          generationSourceFilesEnabled?: boolean;
          generationOpenKnowledgeFormatEnabled?: boolean;
          generationSpacedRepetitionEnabled?: boolean;
          generationSpacedRepetitionTags?: string[];
        };
        setGlobalGenerationBreadcrumbsEnabled(cfg.generationBreadcrumbsEnabled !== false);
        setGlobalGenerationBacklinksEnabled(cfg.generationBacklinksEnabled !== false);
        setGlobalGenerationTagsEnabled(cfg.generationTagsEnabled !== false);
        setGlobalGenerationSearchEnabled(cfg.generationSearchEnabled !== false);
        setGlobalGenerationHoverPreviewEnabled(cfg.generationHoverPreviewEnabled === true);
        setGlobalGenerationFolderNavigationEnabled(cfg.generationFolderNavigationEnabled === true);
        setGlobalGenerationSourcesExportEnabled(cfg.generationMarkdownZipEnabled === true);
        setGlobalGenerationSourceFilesEnabled(cfg.generationSourceFilesEnabled !== false);
        setGlobalGenerationOpenKnowledgeFormatEnabled(cfg.generationOpenKnowledgeFormatEnabled === true);
        setGlobalGenerationSpacedRepetitionEnabled(cfg.generationSpacedRepetitionEnabled === true);
        setGlobalGenerationSpacedRepetitionTags(
          Array.isArray(cfg.generationSpacedRepetitionTags)
            ? cfg.generationSpacedRepetitionTags.filter((tag: unknown): tag is string => typeof tag === 'string')
            : []
        );
      }
    } catch (error) {
      logger.error('Failed to update global publish option:', error);
    }
  };

  const handleGlobalSrsTagsChange = async (tags: string[]) => {
    setGlobalGenerationSpacedRepetitionTags(tags);

    try {
      const res = await apiRequest(`generation/options`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ generationSpacedRepetitionTags: tags })
      });
      if (res.ok) {
        const data = await res.json();
        const cfg = data.settings as {
          generationSpacedRepetitionTags?: string[];
        };
        setGlobalGenerationSpacedRepetitionTags(
          Array.isArray(cfg.generationSpacedRepetitionTags)
            ? cfg.generationSpacedRepetitionTags.filter((tag: unknown): tag is string => typeof tag === 'string')
            : []
        );
      }
    } catch (error) {
      logger.error('Failed to update global SRS tags:', error);
    }
  };

  const handleBundleSrsTagsChange = async (tags: string[] | null) => {
    if (!slug) return;
    setBundleGenerationSpacedRepetitionTags(tags);

    try {
      await apiRequest(`bundles/${slug}/generation/options`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ generationSpacedRepetitionTags: tags })
      });
    } catch (error) {
      logger.error('Failed to update bundle SRS tags:', error);
    }
  };

  const handleBundleOkfLogSettingsChange = async (settings: OpenKnowledgeFormatSettings) => {
    if (!slug) return;

    try {
      await apiRequest(`bundles/${slug}/generation/options`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          generationOpenKnowledgeFormatIndexMode: settings.index.mode,
          generationOpenKnowledgeFormatIndexSourcePath: settings.index.sourceGraphPath,
          generationOpenKnowledgeFormatLogMode: settings.log.mode,
          generationOpenKnowledgeFormatLogSourcePath: settings.log.sourceGraphPath,
        })
      });
    } catch (error) {
      logger.error('Failed to update bundle OKF log settings:', error);
    }
  };

  const handleBundleOkfEnable = async (setting: OverrideSetting, settings: OpenKnowledgeFormatSettings) => {
    if (!slug) return;
    setBundleGenerationOpenKnowledgeFormatSetting(setting);

    try {
      await apiRequest(`bundles/${slug}/generation/options`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          generationOpenKnowledgeFormatEnabled: settingToPayload(setting),
          generationOpenKnowledgeFormatIndexMode: settings.index.mode,
          generationOpenKnowledgeFormatIndexSourcePath: settings.index.sourceGraphPath,
          generationOpenKnowledgeFormatLogMode: settings.log.mode,
          generationOpenKnowledgeFormatLogSourcePath: settings.log.sourceGraphPath,
        })
      });
    } catch (error) {
      logger.error('Failed to enable bundle OKF settings:', error);
    }
  };

  const handleClosePublishModal = () => {
    setIsPublishModalOpen(false);
    setPreviewStartPage(undefined);
    setPreviewModalTab('bundlePreview');
  };
  // ---- App Places ----
  // Preview is a history place; the other editor dialogs are linkable places.
  const graphRef = useRef<Graph | null>(null);
  graphRef.current = graph;
  const graphWaiters = useRef<((graph: Graph) => void)[]>([]);
  useEffect(() => {
    if (!graph) return;
    graphWaiters.current.splice(0).forEach(resolve => resolve(graph));
  }, [graph]);
  const loadedGraph = useCallback((): Promise<Graph> => graphRef.current
    ? Promise.resolve(graphRef.current)
    : new Promise(resolve => graphWaiters.current.push(resolve)), []);

  useLinkedSurface('preview', {
    open: isPublishModalOpen,
    parameters: {
      step: SHARE_TABS.includes(previewModalTab) ? 'share' : 'review',
      tab: PLACE_TAB_BY_PREVIEW_TAB[previewModalTab],
      ...(previewCustomize && { customize: 'open' }),
      ...(previewStartKey && { start: previewStartKey }),
    },
  }, {
    open: async parameters => {
      if (isModalBusy) return 'the bundle is busy';
      const tab = parameters.tab ? PREVIEW_TAB_BY_PLACE_TAB[parameters.tab] : parameters.step === 'share' ? 'publish' : 'bundlePreview';
      let startPage: typeof previewStartPage;
      if (parameters.start) {
        const page = (await loadedGraph()).getNode(encodedBundleNodeKey(parameters.start));
        if (!page) return `its start page ${parameters.start} is not in this bundle`;
        startPage = { title: page.data?.title || page.label || parameters.start, sourceGraphSubdirectory: page.sourceGraphSubdirectory, sourceId: page.sourceId };
      }
      setPreviewModalTab(tab ?? 'bundlePreview');
      setPreviewCustomize(parameters.customize === 'open');
      setPreviewStartPage(startPage);
      setPreviewStartKey(parameters.start ? encodedBundleNodeKey(parameters.start) : null);
      setIsPublishModalOpen(true);
      return true;
    },
    close: () => handleClosePublishModal(),
  });

  useLinkedSurface('bundle-logs', { open: isBundleLogsModalOpen }, {
    open: () => { setIsBundleLogsModalOpen(true); return true; },
    close: () => setIsBundleLogsModalOpen(false),
  });

  useLinkedSurface('rename', { open: isRenameBundleModalOpen }, {
    open: () => { setIsRenameBundleModalOpen(true); return true; },
    close: () => setIsRenameBundleModalOpen(false),
  });

  useLinkedSurface('edit-details', { open: isEditBundleModalOpen }, {
    open: async () => { await handleEditBundle(); return true as const; },
    close: () => { setIsEditBundleModalOpen(false); setBundleToEdit(null); },
  });

  useLinkedSurface('source-snapshots', { open: isSourceSnapshotsOpen }, {
    open: () => { setIsSourceSnapshotsOpen(true); return true; },
    close: () => setIsSourceSnapshotsOpen(false),
  });

  // Selected pages: durable IDs where a page has one, locators otherwise.
  const reportSelection = usePlaceSelection(async (references, { preserveView }) => {
    const loaded = await loadedGraph();
    const nodes = loaded.getAllNodes();
    const resolved = references.flatMap<{ reference: PlaceNodeReference; key: EncodedBundleNodeKey }>(reference => {
      if ('id' in reference) {
        const node = nodes.find(candidate => candidate.bundleNodeId === reference.id);
        return node ? [{ reference, key: node.bundleNodeKey }] : [];
      }
      // Invalid external addresses are unresolved selections; other references
      // in the same link must still reach their pages.
      let key: EncodedBundleNodeKey;
      try { key = encodedBundleNodeKey(reference.key); }
      catch { return []; }
      const node = loaded.getNode(key);
      return node ? [{ reference, key: node.bundleNodeKey }] : [];
    });
    setSelectedNodeKeys(new Set(resolved.map(item => item.key)));
    if (!preserveView) {
      setFocusedNodeKey(resolved[0]?.key ?? null);
      if (resolved.length > 0) setIsSelectionPanelCollapsed(false);
    }
    return { selected: resolved.map(item => item.reference), missing: references.length - resolved.length };
  });
  useEffect(() => {
    const references: PlaceNodeReference[] = [...selectedNodeKeys].map(key => {
      const id = graph?.getNode(key)?.bundleNodeId;
      return id ? { id } : { key };
    });
    reportSelection(references);
  }, [selectedNodeKeys, graph, reportSelection]);



  // Helper function to count untracked pages
  const getUntrackedNodeCount = useCallback(() => {
    if (!graph) return 0;
    const untrackedSelector = createUntrackedNodeSelector();
    const untrackedNodeKeys = untrackedSelector.select(graph);
    return untrackedNodeKeys.size;
  }, [graph]);

  const { sensitivityCount, sensitivityReviewTrigger, setSensitivityReviewTrigger } = useSensitivityReaffirmation({
    slug, enabled: configLoaded && !hasDraftChanges, sourcingOpen, onPolicyChanged: reloadCustomFilters,
  });

  // Handler to close modal and enable untracked pages filter in solo mode
  const handleShowUntrackedNodes = () => {
    // Enable untracked pages filter in solo mode with labels turned on
    const updatedFilters = filters.map(filter => {
      if (filter.id === 'untracked-filter') {
        const hasShowTitles = filter.actions.some(a => a.type === 'show_titles');
        const actions = hasShowTitles
          ? filter.actions
          : [...filter.actions, { type: 'show_titles' as const }];
        return { ...filter, enabled: true, isSolo: true, actions };
      } else {
        return { ...filter, isSolo: false }; // Disable solo mode for other filters
      }
    });
    setFilters(updatedFilters);

    // Close the modal
    handleClosePublishModal();
  };


  if (!graph) {
    if (graphError) {
      return (
        <div className="w-full h-screen flex flex-col items-center justify-center p-8">
          <SourcingPanel sensitivityCount={sensitivityCount} sensitivityReviewTrigger={sensitivityReviewTrigger} onModeChange={setSourcingOpen} reviewTrigger={sourceReviewTrigger} snapshotsOpen={isSourceSnapshotsOpen} onCloseSnapshots={() => setIsSourceSnapshotsOpen(false)} onPendingChanges={handleSourceCheck} sourceChangeTrigger={sourceChangeTrigger} bundleSlug={slug || ''} hasDraftChanges={hasDraftChanges} onAccepted={result => {
            setSourceTrackingOutcome(result.trackingOutcome);
            reloadCustomFilters();
            setGraphError(null); setConfigChangeTrigger(previous => previous + 1);
          }} />
          <div className="max-w-2xl w-full bg-danger-50 border border-danger-300 rounded-lg p-6">
            <h2 className="text-lg font-semibold text-danger-700 mb-2">Failed to Load Bundle</h2>
            <pre className="text-sm text-danger-600 bg-danger-100 p-4 rounded overflow-auto whitespace-pre-wrap mb-4">
              {graphError}
            </pre>
            <div className="flex space-x-4">
              <button
                onClick={() => navigateInApp({ page: 'bundle-list' })}
                className="px-4 py-2 bg-neutral-200 rounded hover:bg-neutral-300"
              >
                ← Back to Home
              </button>
              <button
                onClick={() => {
                  setGraphError(null);
                  setConfigChangeTrigger(prev => prev + 1);
                }}
                className="px-4 py-2 bg-btn-standard-normal text-btn-standard-text rounded hover:bg-btn-standard-hover"
              >
                Retry
              </button>
            </div>
          </div>
        </div>
      );
    }
    return <div className="w-full h-screen flex items-center justify-center">Loading bundle editor...</div>;
  }

  return (
    <SourceNamesProvider sources={graph.sources}><div style={sourcingOpen ? { visibility: 'hidden' } : undefined} className="w-full h-full overflow-hidden flex flex-col">
      <div data-testid="bundle-editor-header" className="flex border-b border-neutral-200 items-center py-2 flex-shrink-0">
        <button
          className="ml-4 px-3 py-1 bg-neutral-200 rounded hover:bg-neutral-300"
          onClick={() => navigateInApp({ page: 'bundle-list' })}
        >
          ← Bundles
        </button>
        <div className="ml-6 mr-8 font-medium">
          <span className="text-main-700">{slug}</span>
        </div>
        {isRecalculatingGraph && (
          <div
            role="status"
            className="flex items-center gap-2 text-xs text-neutral-500"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-main-500 animate-pulse" />
            Recalculating graph…
          </div>
        )}
        {/* Middle Section - spacer */}
        <div className="flex-1" />
        
        <div className="ml-auto mr-4 flex items-center space-x-2">
          {hasDraftChanges && (
            <div className="flex space-x-2">
              <button
                className="px-3 py-1 bg-success-500 text-white text-sm rounded hover:bg-success-600"
                onClick={handleSaveConfig}
              >
                Save
              </button>
              <button
                className="px-3 py-1 bg-neutral-500 text-white text-sm rounded hover:bg-neutral-600"
                onClick={handleUndoChanges}
              >
                Undo
              </button>
            </div>
          )}
          <SourcingPanel sensitivityCount={sensitivityCount} sensitivityReviewTrigger={sensitivityReviewTrigger} onModeChange={setSourcingOpen} reviewTrigger={sourceReviewTrigger} snapshotsOpen={isSourceSnapshotsOpen} onCloseSnapshots={() => setIsSourceSnapshotsOpen(false)} onPendingChanges={handleSourceCheck} sourceChangeTrigger={sourceChangeTrigger} bundleSlug={slug || ''} hasDraftChanges={hasDraftChanges} onAccepted={result => {
            setSourceTrackingOutcome(result.trackingOutcome);
            setAwaitingAcceptedGraph(true);
            reloadCustomFilters();
            reloadWorkingGraph();
          }} />
          {/* Bundle menu dropdown */}
          <div className="relative" ref={bundleMenuRef}>
            <button
              onClick={() => setIsBundleMenuOpen(!isBundleMenuOpen)}
              className="px-2 py-1 text-sm text-neutral-600 hover:text-neutral-800 hover:bg-neutral-100 rounded"
              title="Bundle options"
            >
              ⋯
            </button>
            {isBundleMenuOpen && (
              <div className="absolute right-0 mt-1 w-48 bg-white border border-neutral-200 rounded-md shadow-lg z-50">
                <div className="py-1">
                  <button className="w-full px-3 py-2 text-left text-sm text-neutral-700 hover:bg-neutral-100" onClick={() => { setIsManageSourcesOpen(true); setIsBundleMenuOpen(false); }}>Manage sources…</button>
                  <button
                    onClick={() => {
                      setIsSourceSnapshotsOpen(true);
                      setIsBundleMenuOpen(false);
                    }}
                    className="w-full px-3 py-2 text-left text-sm text-neutral-700 hover:bg-neutral-100"
                  >
                    Source snapshots
                  </button>
                  <DisabledTooltip disabled={!hasPublishedVersions} tooltip="Available after you publish" className="block">
                    <button
                      onClick={() => {
                        handleOpenWebsite();
                        setIsBundleMenuOpen(false);
                      }}
                      disabled={!hasPublishedVersions}
                      className={`w-full px-3 py-2 text-left text-sm ${
                        !hasPublishedVersions
                          ? 'text-neutral-400 cursor-not-allowed'
                          : 'text-neutral-700 hover:bg-neutral-100'
                      }`}
                    >
                      Open in Browser
                    </button>
                  </DisabledTooltip>
                  <button
                    onClick={() => {
                      setIsRenameBundleModalOpen(true);
                      setIsBundleMenuOpen(false);
                    }}
                    className="w-full px-3 py-2 text-left text-sm text-neutral-700 hover:bg-neutral-100"
                  >
                    Rename bundle
                  </button>
                  <button
                    onClick={() => {
                      handleEditBundle();
                      setIsBundleMenuOpen(false);
                    }}
                    className="w-full px-3 py-2 text-left text-sm text-neutral-700 hover:bg-neutral-100"
                  >
                    Edit bundle details
                  </button>
                  <button
                    onClick={() => {
                      setIsBundleLogsModalOpen(true);
                      setIsBundleMenuOpen(false);
                    }}
                    className="w-full px-3 py-2 text-left text-sm text-neutral-700 hover:bg-neutral-100"
                  >
                    Bundle logs
                  </button>
                  <div className="border-t border-neutral-200 my-1"></div>
                  <button
                    onClick={() => {
                      setIsDeleteBundleModalOpen(true);
                      setIsBundleMenuOpen(false);
                    }}
                    className="w-full px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50"
                  >
                    Delete bundle
                  </button>
                </div>
              </div>
            )}
          </div>
          <DisabledTooltip disabled={hasDraftChanges} tooltip="Save your unsaved changes before previewing" position="below" align="right">
            <button
              className={`px-4 py-2 text-btn-standard-text text-sm rounded font-medium ${
                isModalBusy || hasDraftChanges
                  ? 'bg-neutral-400 cursor-not-allowed'
                  : 'bg-btn-standard-normal hover:bg-btn-standard-hover'
              }`}
              onClick={handlePreview}
              disabled={isModalBusy || hasDraftChanges}
            >
              {isModalBusy ? 'Loading...' : 'Preview'}
            </button>
          </DisabledTooltip>
        </div>
      </div>

      {/* Preview/Publish Modal — unmounted when closed so all state resets naturally */}
      {isPublishModalOpen && <PreviewPublishModal
        onClose={handleClosePublishModal}
        slug={slug || ''}
        startPage={previewStartPage}
        globalGenerationOptions={{
          breadcrumbsEnabled: globalGenerationBreadcrumbsEnabled,
          backlinksEnabled: globalGenerationBacklinksEnabled,
          tagsEnabled: globalGenerationTagsEnabled,
          searchEnabled: globalGenerationSearchEnabled,
          hoverPreviewEnabled: globalGenerationHoverPreviewEnabled,
          folderNavigationEnabled: globalGenerationFolderNavigationEnabled,
          sourcesExportEnabled: globalGenerationSourcesExportEnabled,
          sourceFilesEnabled: globalGenerationSourceFilesEnabled,
          openKnowledgeFormatEnabled: globalGenerationOpenKnowledgeFormatEnabled,
          spacedRepetitionEnabled: globalGenerationSpacedRepetitionEnabled,
        }}
        bundleGenerationOptions={{
          breadcrumbsSetting: bundleGenerationBreadcrumbsSetting,
          backlinksSetting: bundleGenerationBacklinksSetting,
          tagsSetting: bundleGenerationTagsSetting,
          searchSetting: bundleGenerationSearchSetting,
          hoverPreviewSetting: bundleGenerationHoverPreviewSetting,
          folderNavigationSetting: bundleGenerationFolderNavigationSetting,
          sourcesExportSetting: bundleGenerationSourcesExportSetting,
          sourceFilesSetting: bundleGenerationSourceFilesSetting,
          openKnowledgeFormatSetting: bundleGenerationOpenKnowledgeFormatSetting,
          spacedRepetitionSetting: bundleGenerationSpacedRepetitionSetting,
        }}
        globalSrsTags={globalGenerationSpacedRepetitionTags}
        bundleSrsTagsOverride={bundleGenerationSpacedRepetitionTags}
        onGlobalGenerationOptionChange={handleGlobalGenerationOptionChange}
        onBundleGenerationOptionChange={handleBundleGenerationOptionChange}
        onGlobalSrsTagsChange={handleGlobalSrsTagsChange}
        onBundleSrsTagsChange={handleBundleSrsTagsChange}
        onBundleOkfLogSettingsChange={handleBundleOkfLogSettingsChange}
        onBundleOkfEnable={handleBundleOkfEnable}
        onBusyChange={setIsModalBusy}
        onAuthError={() => {/* Access code handling is now built into the modal */}}
        onPublishSuccess={checkPublishedVersions}
        untrackedNodeCount={getUntrackedNodeCount()}
        sensitivityCount={sensitivityCount}
        onReviewSensitivity={() => { handleClosePublishModal(); setSensitivityReviewTrigger(value => value + 1); }}
        onShowUntrackedNodes={handleShowUntrackedNodes}
        onTabChange={setPreviewModalTab}
        initialTab={previewModalTab}
        initialCustomize={previewCustomize}
        onCustomizeChange={setPreviewCustomize}
        hooksHaveErrors={hooksHaveErrors}
      />}

      {/* Single Page Preview Warning Callout */}
      <SinglePagePreviewCallout
        isOpen={isSinglePageWarningOpen}
        startKind={onlyStartTrackedKind ?? 'page'}
        onClose={() => setIsSinglePageWarningOpen(false)}
        onContinue={handleSinglePageWarningContinue}
      />

      <BundleLogsModal
        isOpen={isBundleLogsModalOpen}
        onClose={() => setIsBundleLogsModalOpen(false)}
        initialBundleGuidFilter={bundleGuid ? `[bundle ${bundleGuid}]` : null}
      />

      {/* Delete Bundle Modal */}
      <DeleteBundleModal
        isOpen={isDeleteBundleModalOpen}
        onClose={() => setIsDeleteBundleModalOpen(false)}
        onDeleted={() => navigateInApp({ page: 'bundle-list' })}
        bundleSlug={slug || ''}
        isPublished={hasPublishedVersions}
      />

      <RenameBundleModal
        isOpen={isRenameBundleModalOpen}
        onClose={() => setIsRenameBundleModalOpen(false)}
        bundleSlug={slug || ''}
        onRenamed={renamedSlug => {
          setIsRenameBundleModalOpen(false);
          navigateInApp({ page: 'bundle', slug: renamedSlug });
        }}
      />

      {/* Edit Bundle Modal */}
      <CreateOrEditBundleModal
        isOpen={isEditBundleModalOpen}
        onClose={() => {
          setIsEditBundleModalOpen(false);
          setBundleToEdit(null);
        }}
        mode="edit"
        editBundle={bundleToEdit}
        onSuccess={() => {
          setIsEditBundleModalOpen(false);
          setBundleToEdit(null);
          reloadWorkingGraph();
        }}
        directories={directories}
      />

      <ManageSources bundleSlug={slug || ''} graph={graph} isOpen={isManageSourcesOpen} onOpen={() => setIsManageSourcesOpen(true)} onClose={() => setIsManageSourcesOpen(false)} onChanged={() => { refreshBundleNodeConfigs(); reloadWorkingGraph(); setSourceChangeTrigger(value => value + 1); }} onStaged={() => { setSourceReviewTrigger(value => value + 1); }} />
      {viewFrontierEnabled && (pendingSourceChanges || frontierUnavailable) && <div role="status" className="flex items-center justify-between gap-3 border-b border-neutral-200 bg-neutral-50 px-5 py-2 text-sm text-neutral-600">
        <span>{pendingSourceChanges ? 'The frontier can’t be shown while source changes are waiting for review.' : frontierUnavailable}</span>
        <button className="rounded border border-neutral-300 bg-white px-3 py-1 hover:bg-neutral-100" onClick={() => { setFilters(filters.map(filter => filter.id === 'frontier-filter' ? { ...filter, enabled: false } : filter)); setFrontierUnavailable(null); }}>Okay</button>
      </div>}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {blacklistNotice && <p role="status" className="bg-blue-50 px-4 py-2 text-sm">{blacklistNotice}
          {blacklistUndo && <button className="ml-3 underline" onClick={() => void undoBlacklistShortcut()}>Undo blacklist change</button>}
          <button className="ml-3 underline" onClick={() => { setBlacklistNotice(null); setBlacklistUndo(null); }}>Dismiss</button>
        </p>}
        {!sourcingOpen && !awaitingAcceptedGraph && <BundleNodeTabs
          graph={graph}
          entryBundleNodeId={entryBundleNodeId ?? undefined}
          filters={filters}
          onFiltersChange={setFilters}
          onReloadCustomFilters={reloadCustomFilters}
          sourceTrackingOutcome={sourceTrackingOutcome}
          onDismissSourceTracking={() => setSourceTrackingOutcome(undefined)}
          graphUpdateTrigger={updateTrigger}
          onConfigChange={saveToDraft}
          onCheckDraftStatus={checkDraftStatus}
          onAutoSave={handleAutoSaveConfig}
          isSelectionPanelCollapsed={isSelectionPanelCollapsed}
          onSelectionPanelCollapseChange={setIsSelectionPanelCollapsed}
          selectedNodeKeys={selectedNodeKeys}
          onSelectedNodeKeysChange={setSelectedNodeKeys}
          focusedNodeKey={focusedNodeKey}
          onPreviewPage={handlePreviewPage}
          hasDraftChanges={hasDraftChanges}
          bundleSlug={slug || ''}
          onRefresh={reloadWorkingGraph}
          onSourceChanged={() => setSourceChangeTrigger(value => value + 1)}
          onRefreshNodeConfigs={refreshBundleNodeConfigs}
          untrackedNodeCount={getUntrackedNodeCount()}
          bundleNodeConfigs={bundleNodeConfigs}
          protectedBundleNodeIds={new Set([entryBundleNodeId, defaultTraversalBundleNodeId].filter((id): id is string => id !== null))}
        />}
      </div>
    </div></SourceNamesProvider>
  );
};

export default BundleEditor; 

import type { EncodedBundleNodeKey } from '../../../../../../contracts/types/shared/bundle-graph/bundleNodeKey.js';

import { encodedBundleNodeKey } from '../../../../../../shared_code/utils/bundleNodeKey.js';
