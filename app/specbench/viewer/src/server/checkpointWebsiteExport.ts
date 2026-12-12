/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CHECKPOINT_REPO_DIRECTORY,
  checkpointCompatibility,
  extractCheckpointHomeForTarget,
  listCheckpoints, relocateCheckpointFiles, type CheckpointSummary,
} from '../../../../tooling/local_services/src/checkpoints.ts';
import { listGitFiles, readGitBlobs } from './gitWebsiteExport.ts';
import { renderConceptText, type ConceptText } from '../../../../concepts/types.js';
import type { BrowserAppCheckpointEntry } from '../staticExport.ts';

export const BROWSER_VIRTUAL_HOME = '/meadow-home';

export interface BrowserCheckpointPacket {
  schemaVersion: 1;
  id: string;
  runId: string;
  scenario: string;
  /** Readable scenario name, as SpecBench shows it. */
  scenarioName: string;
  index: number;
  message: string;
  home: string;
  initialPath: string;
  hasServiceState: boolean;
  parts: { id: string; displayName: string; hasState: boolean }[];
  /** Map of virtual filesystem path -> blob URL relative to this packet JSON. */
  files: Record<string, string>;
}

interface SnapshotGitRecord {
  git?: { commit?: string; tree?: string };
  files?: Record<string, { digest: string; size: number; objectId?: string }>;
}

/**
 * Compiles E2E checkpoint repositories into static, content-addressed browser
 * state packets so a static browser runtime can launch any checkpoint directly.
 */
export class CheckpointWebsiteExport {
  private blobs = new Set<string>();
  private blobsDirectory: string;
  private written: string[] = [];

  constructor(private exportRoot: string, private ready?: (files: string[]) => void) {
    this.blobsDirectory = path.join(exportRoot, 'checkpoints', 'blobs');
    mkdirSync(this.blobsDirectory, { recursive: true });
  }

  /** Export all compatible checkpoints for one scenario; returns entries keyed by `${runId}/${slug}/${index}`. */
  exportScenario(runId: string, slug: string, scenarioDirectory: string): Record<string, BrowserAppCheckpointEntry> {
    const repo = path.join(scenarioDirectory, CHECKPOINT_REPO_DIRECTORY);
    if (!existsSync(path.join(repo, 'HEAD'))) return {};

    const summaries = listCheckpoints(repo);
    const scenarioName = readScenarioName(scenarioDirectory, slug);
    const entries: Record<string, BrowserAppCheckpointEntry> = {};
    const scenarioPacketDir = path.join(this.exportRoot, 'checkpoints', runId, slug);
    mkdirSync(scenarioPacketDir, { recursive: true });

    for (const summary of summaries) {
      const compatibility = checkpointCompatibility(summary.metadata);
      if (!compatibility.openable) continue;

      const staging = mkdtempSync(path.join(os.tmpdir(), 'meadow-browser-packet-'));
      const extractDir = path.join(staging, 'home');
      try {
        const files: Record<string, string> = {};
        const prefix = '../../blobs';
        const captured = this.readHome(repo, summary, extractDir, files);
        if (!captured) {
          extractCheckpointHomeForTarget({
            repo, checkpoint: summary, extractDirectory: extractDir, targetHomeDirectory: BROWSER_VIRTUAL_HOME,
          });
        }
        this.collectDirectory(extractDir, BROWSER_VIRTUAL_HOME, prefix, files, omitHome);
        const ordered = Object.fromEntries(Object.keys(files).sort(directoryOrder).map(key => [key, files[key]]));
        this.materializeSourceHistory(extractDir, staging, prefix, ordered, captured);

        const hasServiceState = summary.metadata.parts.some(part => part.hasState);
        const packetId = `${runId}/${slug}/${summary.index}`;
        const packet: BrowserCheckpointPacket = {
          schemaVersion: 1,
          id: packetId,
          runId,
          scenario: slug,
          scenarioName,
          index: summary.index,
          message: summary.metadata.message,
          home: BROWSER_VIRTUAL_HOME,
          initialPath: summary.metadata.place || '/',
          hasServiceState,
          parts: summary.metadata.parts,
          files: ordered,
        };
        const packetRelPath = `checkpoints/${runId}/${slug}/${summary.index}.json`;
        writeFileSync(path.join(this.exportRoot, packetRelPath), JSON.stringify(packet));
        this.written.push(packetRelPath);
        this.ready?.(this.written.splice(0));
        entries[packetId] = {
          packet: packetRelPath,
          ...(summary.metadata.place ? { place: summary.metadata.place } : {}),
          message: summary.metadata.message,
          hasServiceState,
        };
      } finally {
        rmSync(staging, { recursive: true, force: true });
      }
    }
    return entries;
  }

  private readonly history = new Map<string, Record<string, string>>();
  private readonly digests = new Map<string, string>();

  /**
   * Version 2 stores the home and the source repository in the same Git object store.
   * Only relocate files whose contents depend on the destination. Leave the rest in
   * Git until first use, and never expose the repository's other objects.
   */
  private readHome(repo: string, checkpoint: CheckpointSummary, directory: string, files: Record<string, string>) {
    if (checkpoint.metadata.version !== 2) return;
    const tree = listGitFiles(repo, checkpoint.commit, 'home', 'home.git-objects');
    // Let Git apply archive attributes and handle unusual entries on the original path.
    if (tree.some(entry => !entry.mode.startsWith('100') || entry.file.endsWith('/.gitattributes'))) return;
    const listing = tree.find(entry => entry.file === 'home.git-objects');
    if (!listing) return; // Missing repositories and older layouts use the full restore.
    const relocatable = new Map<string, string[]>();
    const ordinary: typeof tree = [];
    for (const entry of tree) {
      if (!entry.file.startsWith('home/')) continue;
      const name = entry.file.slice(5);
      if (omitHome(name)) continue;
      if (/^bundles\/[^/]+\/(config\/(?:bundle_config|(?:draft_)?bundle_node_config)\.yaml|raw\/sourcing\/(?:proposal\.json|snapshots\/[^/]+\/snapshot\.json))$/.test(name)
        || name === 'cache/editor-view/checkpoint.json') {
        const target = path.resolve(directory, name);
        if (!target.startsWith(directory + path.sep)) throw new Error('Invalid checkpoint path');
        const paths = relocatable.get(entry.oid) ?? [];
        paths.push(target);
        relocatable.set(entry.oid, paths);
      } else ordinary.push(entry);
    }
    let objects = new Set<string>();
    const inputs = tree.filter(entry => entry === listing || relocatable.has(entry.oid));
    readGitBlobs(repo, inputs, new Set(), (oid, bytes) => {
      if (oid === listing.oid) objects = new Set(bytes.toString().trim().split('\n'));
      for (const target of relocatable.get(oid) ?? []) {
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, bytes);
      }
    });
    relocateCheckpointFiles({ checkpoint, extractDirectory: directory, targetHomeDirectory: BROWSER_VIRTUAL_HOME });
    readGitBlobs(repo, ordinary, this.digests, (oid, bytes) => this.digests.set(oid, this.storeBlob(bytes)));
    for (const { file, oid } of ordinary) {
      const digest = this.digests.get(oid);
      if (!digest) throw new Error(`Missing checkpoint blob ${oid}`);
      files[`${BROWSER_VIRTUAL_HOME}/${file.slice('home/'.length)}`] = `../../blobs/${digest}`;
    }
    return { repo, objects };
  }

  private storeBlob(bytes: Buffer): string {
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (!this.blobs.has(digest)) {
      // Only the worker that finishes writing a shared blob announces it for upload.
      try {
        writeFileSync(path.join(this.blobsDirectory, digest), bytes, { flag: 'wx' });
        this.written.push(`checkpoints/blobs/${digest}`);
      } catch (error) {
        if ((error as { code?: string }).code !== 'EEXIST') throw error;
      }
      this.blobs.add(digest);
    }
    return digest;
  }

  private collectDirectory(
    sourceDirectory: string,
    virtualPrefix: string,
    relativeBlobPrefix: string,
    files: Record<string, string>,
    omit: (relativePath: string) => boolean = () => false,
    currentRelative = '',
  ): void {
    if (!existsSync(sourceDirectory)) return;
    for (const entry of readdirSync(sourceDirectory, { withFileTypes: true })) {
      const nextRelative = currentRelative ? `${currentRelative}/${entry.name}` : entry.name;
      if (omit(nextRelative)) continue;
      const diskPath = path.join(sourceDirectory, entry.name);
      const virtualPath = `${virtualPrefix}/${entry.name}`;
      if (entry.isDirectory()) {
        this.collectDirectory(diskPath, virtualPath, relativeBlobPrefix, files, omit, nextRelative);
      } else if (entry.isFile()) {
        const digest = this.storeBlob(readFileSync(diskPath));
        files[virtualPath] = `${relativeBlobPrefix}/${digest}`;
      }
    }
  }

  /**
   * Materialize Git-backed Sourcing snapshots from `<home>/.git` into the
   * browser runtime's `/source-history/<commit>/` directory structure so
   * browser sessions do not require a native Git binary.
   */
  private materializeSourceHistory(
    homeDirectory: string,
    staging: string,
    relativeBlobPrefix: string,
    files: Record<string, string>,
    captured?: { repo: string; objects: Set<string> },
  ): void {
    const homeGit = captured?.repo ?? path.join(homeDirectory, '.git');
    const bundlesDir = path.join(homeDirectory, 'bundles');
    if (!existsSync(homeGit) || !existsSync(bundlesDir)) return;

    const materialized = new Set<string>();
    for (const bundle of readdirSync(bundlesDir)) {
      const snapshotsDir = path.join(bundlesDir, bundle, 'raw', 'sourcing', 'snapshots');
      if (!existsSync(snapshotsDir)) continue;
      for (const snapshotId of readdirSync(snapshotsDir)) {
        const snapshotPath = path.join(snapshotsDir, snapshotId, 'snapshot.json');
        if (!existsSync(snapshotPath)) continue;
        const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8')) as SnapshotGitRecord;
        const commit = snapshot.git?.commit;
        if (!commit || !/^[a-f0-9]{40,64}$/.test(commit) || materialized.has(commit)) continue;
        materialized.add(commit);

        if (captured && !captured.objects.has(commit)) continue;
        if (!captured) {
          try {
            execFileSync('git', ['--git-dir', homeGit, 'rev-parse', '--verify', '--quiet', `${commit}^{commit}`], { stdio: 'ignore' });
          } catch {
            continue;
          }
        }
        const existing = this.history.get(commit);
        if (existing) Object.assign(files, existing);
        else {
          const sources: Record<string, string> = {};
          const treeExtract = path.join(staging, 'source-history', commit);
          mkdirSync(treeExtract, { recursive: true });
          const archive = path.join(staging, `${commit}.tar`);
          execFileSync('git', ['--git-dir', homeGit, 'archive', '--format=tar', '--output', archive, commit]);
          execFileSync('tar', ['-xf', archive, '-C', treeExtract]);
          rmSync(archive, { force: true });

          this.collectDirectory(treeExtract, `/source-history/${commit}/source`, relativeBlobPrefix, sources);
          this.history.set(commit, sources);
          Object.assign(files, sources);
        }
        const manifest = Buffer.from(JSON.stringify({
          commit,
          tree: snapshot.git?.tree ?? commit,
          files: snapshot.files ?? {},
        }));
        const manifestDigest = this.storeBlob(manifest);
        files[`/source-history/${commit}/manifest.json`] = `${relativeBlobPrefix}/${manifestDigest}`;
      }
    }
  }
}

function omitHome(name: string) {
  return /^(?:\.git|logs|cache\/source-index)(?:\/|$)/.test(name);
}

// Match the traversal order of the fully extracted directory.
function directoryOrder(a: string, b: string) {
  const left = a.split('/'), right = b.split('/');
  for (let i = 0; i < left.length && i < right.length; i++) {
    if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
  }
  return left.length - right.length;
}

/** SpecBench's readable scenario name: the linked name text, else the recorded test name. */
function readScenarioName(scenarioDirectory: string, slug: string): string {
  try {
    const nameText = JSON.parse(readFileSync(path.join(scenarioDirectory, 'name-text.json'), 'utf8')) as ConceptText;
    const name = renderConceptText(nameText);
    if (name) return name;
  } catch { /* fall through */ }
  try {
    const meta = JSON.parse(readFileSync(path.join(scenarioDirectory, 'report-meta.json'), 'utf8')) as { scenarioInfo?: { testName?: string } };
    if (meta.scenarioInfo?.testName) return meta.scenarioInfo.testName;
  } catch { /* fall through */ }
  return slug;
}
