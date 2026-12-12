/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { loadToolingConfig, toolingChildEnvironment } from '../../../../shared_code/shared_dev/toolingConfig.ts';
import { withRunSource } from '../../../specs/src/artifacts/sourceSnapshot.ts';

export async function buildBrowserApp(commit: string, destination: string, onAssets?: () => void): Promise<void> {
  await withRunSource(commit, async directory => {
    const env = toolingChildEnvironment();
    delete env.CARGO_TARGET_DIR;
    delete env.LINKRANGE_SOURCE_PATH;
    const cache = path.join(loadToolingConfig().stateDirectory, 'build-cache');
    const run = (cwd: string, command: string, ...args: string[]) => new Promise<void>((resolve, reject) => {
      const child = spawn(command, args, { cwd, env, stdio: 'inherit' });
      child.on('error', reject);
      child.on('close', code => code === 0 ? resolve() : reject(new Error(`${command} ${args[0]} failed in ${cwd} (${code})`)));
    });
    const adapter = 'app/runtime/native/working_graph';
    if (!existsSync(path.join(directory, adapter, 'working_graph_code/linkrange-source'))) {
      await run(directory, process.execPath, path.join(directory, adapter, 'prepare-linkrange.mjs'), '--pinned');
    }
    // Reuse dependency installs only. The checkout, generated assets and Vite output are fresh every time.
    const install = async (project: string) => {
      const cwd = path.join(directory, project);
      const key = createHash('sha256').update([project, process.version, process.platform, process.arch].join('/'));
      for (const name of ['package.json', 'package-lock.json', '.npmrc']) {
        const file = path.join(cwd, name);
        if (existsSync(file)) key.update(readFileSync(file));
      }
      const modules = path.join(cwd, 'node_modules');
      const cached = path.join(cache, 'npm', key.digest('hex'), 'node_modules');
      if (!existsSync(cached)) {
        await run(cwd, 'npm', 'ci', '--prefer-offline', '--no-audit', '--no-fund');
        mkdirSync(path.dirname(cached), { recursive: true });
        renameSync(modules, cached);
      }
      symlinkSync(cached, modules, 'junction');
    };
    await settleBuilds(['app/shared_code', 'app/runtime/service', 'app/clients/web/shared_components', 'app/clients/web', 'browser_app'].map(install));
    const browser = path.join(directory, 'browser_app');
    const dist = path.join(browser, 'dist');
    const { scripts } = JSON.parse(readFileSync(path.join(browser, 'package.json'), 'utf8'));
    if (scripts.build === 'npm run prepare:assets && vite build' && !scripts.prebuild && !scripts.postbuild) {
      // Cargo checks source freshness and reuses compiled dependencies across temporary checkouts.
      for (const name of ['working_graph', 'source_page_search_by_title']) {
        const crate = path.join(directory, 'app/runtime/native', name, name + '_code');
        const target = path.join(cache, 'cargo', name);
        mkdirSync(target, { recursive: true });
        symlinkSync(target, path.join(crate, 'target'), 'junction');
      }
      await settleBuilds([
        run(browser, 'npm', 'run', 'prepare:assets').then(() => {
          cpSync(path.join(browser, 'public'), destination, { recursive: true });
          onAssets?.();
        }),
        run(browser, process.execPath, '--max-semi-space-size=64', '--input-type=module', '-e', "import {build} from 'vite'; await build({esbuild:{sourcemap:false},build:{copyPublicDir:false,reportCompressedSize:false,commonjsOptions:{sourceMap:false}}})"),
      ]);
    } else {
      await run(browser, 'npm', 'run', 'build');
    }
    for (const file of ['index.html', 'sw.js']) {
      if (!existsSync(path.join(dist, file))) throw new Error(`Browser build did not produce ${file}.`);
    }
    cpSync(dist, destination, { recursive: true });
    onAssets?.();
  });
}

// A failed sibling must not remove the checkout while another build still uses it.
async function settleBuilds(tasks: Promise<void>[]) {
  const failed = (await Promise.allSettled(tasks)).find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
}
