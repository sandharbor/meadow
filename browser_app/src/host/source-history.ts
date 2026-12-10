/** Immutable source-tree storage for the browser host. The production Sourcing
 * code still owns discovery, snapshot metadata, candidates, and acceptance. */
import fs from './fs';
import path from 'path';
import { createHash } from './crypto';
type Tree = { commit: string; tree: string; branch: string };
const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
export class SourceCaptureChangedError extends Error {}
const location = (commit: string) => {
  if (!/^[a-f0-9]{40,64}$/.test(commit)) throw new Error('Invalid browser source tree');
  return `/source-history/${commit}`;
};
export async function storeSourceTree(source: string, expected: Record<string, { digest: string; size: number }>, identity: string, parent?: string) {
  const contents: Record<string, string> = {};
  const files: Record<string, { digest: string; size: number; objectId: string }> = {};
  for (const name of Object.keys(expected).sort()) {
    if (path.isAbsolute(name) || name.split('/').includes('..')) throw new Error('Invalid source tree path');
    const bytes = fs.readFileSync(path.join(source, name));
    const digest = hash(bytes);
    if (digest !== expected[name].digest || bytes.length !== expected[name].size) throw new SourceCaptureChangedError('Source files changed during capture');
    contents[name] = bytes.toString('base64');
    files[name] = { ...expected[name], objectId: digest };
  }
  const tree = hash(JSON.stringify(contents));
  const commit = hash(JSON.stringify({ tree, identity, parent }));
  const directory = location(commit);
  if (!fs.existsSync(directory)) {
    fs.mkdirSync(`${directory}/source`, { recursive: true });
    for (const [name, base64] of Object.entries(contents)) {
      const target = path.join(directory, 'source', name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, Buffer.from(base64, 'base64'));
    }
    fs.writeFileSync(`${directory}/manifest.json`, JSON.stringify({ commit, tree, files }));
  }
  return { commit, tree, files, branch: `refs/heads/meadow-sources/${hash(identity).slice(0, 24)}` };
}
function retain(snapshot: Tree, candidate: boolean) {
  if (!fs.existsSync(`${location(snapshot.commit)}/manifest.json`)) throw new Error('Source tree is missing');
  const reference = `/source-history/references/${hash(snapshot.branch)}${candidate ? '-candidate' : ''}`;
  fs.mkdirSync(path.dirname(reference), { recursive: true });
  fs.writeFileSync(reference, snapshot.commit);
}
export const retainAcceptedSourceTree = (snapshot: Tree) => retain(snapshot, false);
export const retainCandidateSourceTree = (snapshot: Tree) => retain(snapshot, true);
export async function withPinnedSourceTree<T>(_snapshot: Tree | undefined, action: () => Promise<T>) { return await action(); }
// The prototype retains its small immutable trees for the whole session.
export function pruneMaterializedSourceTrees() {}
export function materializedSourceTree(snapshot: Tree) { return `${location(snapshot.commit)}/source`; }
export function readSourceBlob(snapshot: Tree, filename: string) {
  if (path.isAbsolute(filename) || filename.split('/').includes('..')) throw new Error('Invalid source blob path');
  return fs.readFileSync(path.join(materializedSourceTree(snapshot), filename));
}
export function readSourceBlobs(snapshot: Tree, filenames: string[]): Array<Buffer | undefined> {
  return filenames.map(filename => {
    try { return readSourceBlob(snapshot, filename); } catch { return undefined; }
  });
}
