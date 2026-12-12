/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { createHash } from 'node:crypto';
import { createWriteStream, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { pipeline } from 'node:stream/promises';
import { exportResourceKey, type SpecRunExport, type StateValues } from '../staticExport.ts';
import type { GitWebsiteExport } from './gitWebsiteExport.ts';
import type { ScenarioTask } from './scenarioWorkers.ts';

type Resources = SpecRunExport['resources'];

export function captureResponses(staging: string, origin: string, resources: Resources, immutable = false) {
  // Only the writer that closes a complete shared file can submit it for upload.
  function store(file: string, bytes: string | Buffer) {
    try {
      writeFileSync(path.join(staging, file), bytes, { flag: 'wx' });
      pending.add(file);
    } catch (error) {
      if ((error as { code?: string }).code !== 'EEXIST') throw error;
    }
  }
  const pending = new Set<string>();
  const save = (url: string, body: unknown) => {
    const key = exportResourceKey(url);
    const bytes = JSON.stringify(body);
    const file = `data/${immutable ? 'content-' : ''}${createHash('sha256').update(immutable ? bytes : key).digest('hex')}.json`;
    if (immutable) store(file, bytes);
    else {
      writeFileSync(path.join(staging, file), bytes);
      pending.add(file);
    }
    resources[key] = { file, status: 200, contentType: 'application/json' };
  };
  const capture = async <T = unknown>(url: string, required = true): Promise<T | undefined> => {
    const key = exportResourceKey(url);
    if (!resources[key]) {
      const response = await fetch(origin + url);
      if (response.status >= 500 || (required && !response.ok)) throw new Error(`Cannot export ${url}: HTTP ${response.status} ${await response.text()}`);
      const contentType = response.headers.get('content-type') ?? 'application/octet-stream';
      const extension = contentType.includes('video/') ? 'webm' : contentType.includes('image/png') ? 'png' : 'json';
      if (immutable && extension === 'json') {
        const bytes = Buffer.from(await response.arrayBuffer());
        const file = `data/content-${createHash('sha256').update(bytes).digest('hex')}.json`;
        store(file, bytes);
        resources[key] = { file, status: response.status, contentType };
        return response.status === 200 && contentType.includes('application/json')
          ? JSON.parse(bytes.toString()) as T : undefined;
      }
      const file = `data/${createHash('sha256').update(key).digest('hex')}.${extension}`;
      if (response.body) await pipeline(Readable.fromWeb(response.body as NodeReadableStream), createWriteStream(path.join(staging, file)));
      else writeFileSync(path.join(staging, file), '');
      pending.add(file);
      resources[key] = { file, status: response.status, contentType };
    }
    const resource = resources[key];
    return resource.status === 200 && resource.contentType.includes('application/json')
      ? JSON.parse(readFileSync(path.join(staging, resource.file), 'utf8')) as T : undefined;
  };
  return { capture, save, pending };
}

export type ScenarioEvidence = Awaited<ReturnType<typeof captureScenario>>;

export async function captureScenario({ runId, slug, directory }: ScenarioTask, staging: string, origin: string, gitWebsite: GitWebsiteExport) {
  const resources: Resources = {};
  const gitFileTrees: Record<string, string> = {};
  const { capture, save, pending } = captureResponses(staging, origin, resources, true);
  const encode = encodeURIComponent;
  interface Commit { commitHash: string }
  interface BranchData { branches: string[]; revisions: { commitHash: string; parentHash?: string }[] }
  const api = `/api/${encode(runId)}/${encode(slug)}`;
  const manifest = await capture<{ keyFrames?: { filename: string }[] }>(`${api}/manifest`);
  await capture(`${api}/documentation`);
  const source = await capture<{ fixtures?: { name: string }[] }>(`${api}/test-source`);
  for (const fixture of source?.fixtures ?? []) await capture(`${api}/test-source-fixture/${encode(fixture.name)}`, false);
  await capture(`${api}/backend-telemetry`);
  await capture(`${api}/video.webm`, false);
  for (const frame of manifest?.keyFrames ?? []) await capture(`${api}/keyframe-file/${encode(frame.filename)}`);
  const commits = await capture<Commit[]>(`${api}/home-commits`);
  const branches = await capture<BranchData>(`${api}/git-branches`);
  const hashes = new Set(commits?.map(commit => commit.commitHash));
  for (const branch of branches?.branches ?? []) {
    const history = await capture<BranchData>(`${api}/git-branches?branch=${encode(branch)}`);
    for (const revision of history?.revisions ?? []) { hashes.add(revision.commitHash); if (revision.parentHash) hashes.add(revision.parentHash); }
  }
  for (const hash of hashes) {
    const tree = gitWebsite.exportRevision(path.join(directory, 'meadowHome-state-repo'), hash);
    save(`${api}/home-commit/${hash}`, tree.paths);
    gitFileTrees[`${api}/home-commit/${hash}`] = tree.file;
  }
  const saveState = (url: string, values: StateValues) => {
    save(url, values);
    if (Object.values(values).some(value => typeof value !== 'string')) resources[exportResourceKey(url)].gitValues = true;
  };
  const repos = await capture<{ name: string; pathPrefix?: string }[]>(`${api}/state-repos`);
  for (const repo of repos ?? []) {
    const revisions = await capture<Commit[]>(`${api}/state-commits/${encode(repo.name)}`);
    for (const revision of revisions ?? []) saveState(`${api}/state-commit/${encode(repo.name)}/${revision.commitHash}`,
      gitWebsite.revisionContents(path.join(directory, repo.name), revision.commitHash, repo.pathPrefix ?? '', true));
  }
  const minio = await capture<Commit[]>(`${api}/minio-commits`);
  for (const revision of minio ?? []) saveState(`${api}/minio-commit/${revision.commitHash}`,
    gitWebsite.revisionContents(path.join(directory, 'minio-state-repo'), revision.commitHash, 'objects/'));
  const uncommitted = await capture<{ path: string }[]>(`${api}/uncommitted`);
  for (const entry of uncommitted ?? []) await capture(`${api}/uncommitted-file/${encode(entry.path)}`, false);
  return { resources, gitFileTrees, files: [...pending, ...gitWebsite.written.splice(0)] };
}
