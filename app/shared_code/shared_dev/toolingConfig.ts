/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

/** Where a source publishes. previousPrefixes name earlier prefixes in the same bucket whose publications remain deletable. */
export interface ReportDestination { bucket: string; prefix: string; publicBaseUrl: string; awsProfile: string; previousPrefixes?: string[] }
export interface ArtifactSource { id: string; label: string; artifactsRoot: string; allowExtensions: boolean; stateDirectory?: string; publication?: ReportDestination }
export interface ToolingConfig extends ArtifactSource { version: 1; stateDirectory: string; lockDirectory: string; sources: ArtifactSource[]; controlUrl?: string; defaultPublicationSourceId?: string; e2eWorkers?: number }
export const toolingProjectRoot = path.resolve(import.meta.dirname, '../../..');
const absolute = (value: string, base: string) => path.resolve(base, value.startsWith('~/') ? path.join(os.homedir(), value.slice(2)) : value);

/** One configuration file serves launchers, SpecBench capture, and report tools. */
export function loadToolingConfig(environment = process.env, ancestors: readonly string[] = []): ToolingConfig {
  if (environment.MEADOW_TOOLING_CONFIG && !path.isAbsolute(environment.MEADOW_TOOLING_CONFIG)) throw new Error('MEADOW_TOOLING_CONFIG must name an absolute configuration file path.');
  const discovered = path.join(toolingProjectRoot, '.meadow-tooling.json');
  const selected = environment.MEADOW_TOOLING_CONFIG || (existsSync(discovered) ? discovered : undefined);
  const file = selected ? realpathSync(selected) : undefined;
  if (file && ancestors.includes(file)) throw new Error('Cyclic tooling configuration source reference.');
  const configuredPath = (value: string) => absolute(value, file ? path.dirname(file) : toolingProjectRoot);
  const supplied = file ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const localFile = file ? file.replace(/\.json$/, '') + '.local.json' : undefined;
  const local = localFile && existsSync(localFile) ? JSON.parse(readFileSync(localFile, 'utf8')) : {};
  const input = { ...supplied, ...local, ...((supplied.publication || local.publication) && { publication: { ...supplied.publication, ...local.publication } }) };
  const root = environment.MEADOW_SPECBENCH_ARTIFACTS_ROOT || input.artifactsRoot || '~/meadow-specbench-artifacts/meadow';
  const stateDirectory = configuredPath(input.stateDirectory || '~/.local/share/meadow/report-tooling');
  if (input.sources !== undefined && !Array.isArray(input.sources)) throw new Error('Artifact sources must be an array.');
  const sources: ArtifactSource[] = (input.sources || []).map((source: ArtifactSource & { configurationFile?: string }) => {
    if (!source.configurationFile) return source;
    const referenced = loadToolingConfig({ MEADOW_TOOLING_CONFIG: configuredPath(source.configurationFile) }, file ? [...ancestors, file] : ancestors);
    if (referenced.sources.length) throw new Error('A referenced artifact source must describe a single source.');
    return { id: referenced.id, label: referenced.label, artifactsRoot: referenced.artifactsRoot, allowExtensions: referenced.allowExtensions, stateDirectory: referenced.stateDirectory, publication: referenced.publication };
  });
  const config: ToolingConfig = { version: 1, id: 'meadow', label: 'Meadow', allowExtensions: false, ...input,
    artifactsRoot: configuredPath(root), stateDirectory, lockDirectory: configuredPath(input.lockDirectory || path.join(stateDirectory, 'operation-lock')),
    sources };
  if (input.version !== undefined && input.version !== 1) throw new Error('Unsupported tooling configuration version.');
  for (const source of [config, ...config.sources]) {
    if (!/^[a-z][a-z0-9-]*$/.test(source.id) || !source.label || typeof source.allowExtensions !== 'boolean') throw new Error('Artifact sources require an id, label, and allowExtensions setting.');
    source.artifactsRoot = configuredPath(source.artifactsRoot);
    if (source.stateDirectory) source.stateDirectory = configuredPath(source.stateDirectory);
    const destination = source.publication;
    if (destination) {
      if (!destination.awsProfile || typeof destination.awsProfile !== 'string' || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(destination.bucket) || !destination.prefix || destination.prefix.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('Publication requires an explicit AWS profile, bucket, and nonempty relative path prefix.');
      const validPrefix = (prefix: unknown) => typeof prefix === 'string' && prefix !== '' && prefix.split('/').every(part => part && part !== '.' && part !== '..');
      if (destination.previousPrefixes !== undefined && (!Array.isArray(destination.previousPrefixes) || !destination.previousPrefixes.every(validPrefix) || destination.previousPrefixes.includes(destination.prefix))) throw new Error('Previous publication prefixes must be distinct nonempty relative paths.');
      const url = new globalThis.URL(destination.publicBaseUrl);
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('The publication base URL must be an HTTPS directory URL.');
      destination.publicBaseUrl = url.href.replace(/\/?$/, '/');
    }
  }
  if (config.e2eWorkers !== undefined && (!Number.isInteger(config.e2eWorkers) || config.e2eWorkers < 1)) throw new Error('e2eWorkers must be a positive integer.');
  const allSources = [config, ...config.sources];
  if (config.defaultPublicationSourceId && !allSources.some(source => source.id === config.defaultPublicationSourceId)) throw new Error('The default publication source must be a configured artifact source.');
  if (new Set(allSources.map(source => source.id)).size !== allSources.length) throw new Error('Artifact source IDs must be distinct.');
  if (new Set(allSources.map(source => existsSync(source.artifactsRoot) ? realpathSync(source.artifactsRoot) : source.artifactsRoot)).size !== allSources.length) throw new Error('Artifact roots must be distinct.');
  for (const left of allSources) for (const right of allSources) {
    if (left === right || !left.publication || !right.publication) continue;
    const a = left.publication, b = right.publication;
    if ((a.bucket === b.bucket && (a.prefix === b.prefix || a.prefix.startsWith(b.prefix + '/'))) || a.publicBaseUrl.startsWith(b.publicBaseUrl)) throw new Error('Publication destinations must not overlap.');
  }
  return config;
}

export function currentArtifactsDirectory(): string { return path.join(loadToolingConfig().artifactsRoot, 'current'); }
export function toolingConfigurationKey(config = loadToolingConfig()): string { return createHash('sha256').update(JSON.stringify(config)).digest('hex'); }
/** Child tools resolve their own launchers; package-view flags belong to this process. */
export function toolingChildEnvironment(base = process.env): typeof process.env {
  return { ...base,
    PATH: [path.dirname(process.execPath), path.join(base.CARGO_HOME || path.join(os.homedir(), '.cargo'), 'bin'), '/opt/homebrew/bin', '/usr/local/bin', base.PATH || '/usr/bin:/bin:/usr/sbin:/sbin'].join(path.delimiter),
    NODE_OPTIONS: (base.NODE_OPTIONS || '').replace(/(?:^|\s)--preserve-symlinks(?:-main)?(?=\s|$)/g, ' ').trim(),
  };
}
export function configuredArtifactSources(config = loadToolingConfig()): ArtifactSource[] { return [config, ...config.sources]; }
export function resolveArtifactRun(runId: string, config = loadToolingConfig()): { source: ArtifactSource; runId: string; directory: string } | null {
  if (!/^[A-Za-z0-9_-]+$/.test(runId)) return null;
  const candidates = configuredArtifactSources(config).flatMap((source, index) => {
    const prefix = `${source.id}--`;
    if (index && !runId.startsWith(prefix)) return [];
    const id = index ? runId.slice(prefix.length) : runId;
    const directory = path.join(source.artifactsRoot, 'current', id);
    return existsSync(directory) ? [{ source, runId: id, directory }] : [];
  });
  if (candidates.length > 1) throw new Error(`Ambiguous run ID: ${runId}`);
  return candidates[0] || null;
}

/** Record actual mounted contributions, independently of the requested profile. */
export function mountedToolingExtensions(root = toolingProjectRoot): string[] {
  const mounts = ['app/concepts/meadow-extension', 'app/specbench/specs/src/run/meadow-extension', 'app/specbench/specs/tests/meadow-extension', 'tools/meadow-extension'];
  const providers = path.join(root, 'app/publishing_providers');
  if (existsSync(providers)) for (const entry of readdirSync(providers, { withFileTypes: true })) {
    if (!entry.name.startsWith('.') && entry.name !== '_module' && entry.name !== 'S3PublishingProvider' && (entry.isDirectory() || entry.isSymbolicLink())) mounts.push(`app/publishing_providers/${entry.name}`);
  }
  return mounts.filter(mount => existsSync(path.join(root, mount)));
}
