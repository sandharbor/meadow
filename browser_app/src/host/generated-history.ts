/** V1 retains generated working files; native Git saves/history are unavailable. */
import fs from './fs';
import { generatedBundleVersionDirectory } from '../../../app/runtime/service/src/shared/generated-bundle-versioning/generatedBundleVersionManifestService';
export function hasGitRepository() { return false; }
export function deriveSavedGenerationId() { return null; }
export function inspectGeneratedVersionGitState(bundleDirectory: string, versionId: string) {
  const root = generatedBundleVersionDirectory(bundleDirectory, versionId);
  const changes: { status: string; relativePath: string }[] = [];
  const visit = (directory: string, prefix: string) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const relativePath = `${prefix}${entry.name}`;
      if (entry.isDirectory()) visit(`${directory}/${entry.name}`, `${relativePath}/`);
      else changes.push({ status: '??', relativePath });
    }
  };
  if (fs.existsSync(root)) visit(root, '');
  return { savedGenerationId: null, isSaved: false, changes: changes.sort((a, b) => a.relativePath.localeCompare(b.relativePath)) };
}
export function restoreGeneratedVersionFromGit(): never { throw new Error('Git restore is unavailable in the browser prototype'); }
export function restoreGenerationRecordsFromHead(): never { throw new Error('Git restore is unavailable in the browser prototype'); }
export function resolveHeadCommit(): null { return null; }
export function readFileAtCommit(): null { return null; }
export function generatedTreeFilesAtCommit(): Map<string, string> { return new Map(); }
export function generatedTreeFiles(): Map<string, string> { return new Map(); }
export function readGitBlob(): null { return null; }
export async function readGitBlobs(): Promise<Map<string, Buffer>> { return new Map(); }
export async function compareGeneratedBundleVersionTrees(): Promise<never> { throw new Error('Saved Git version comparison is unavailable in the browser prototype'); }
