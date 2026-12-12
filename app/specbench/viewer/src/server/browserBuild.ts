/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync } from 'node:fs';
import path from 'node:path';
import { toolingChildEnvironment } from '../../../../shared_code/shared_dev/toolingConfig.ts';
import { withRunSource } from '../../../specs/src/artifacts/sourceSnapshot.ts';

export function buildBrowserApp(commit: string, destination: string): void {
  withRunSource(commit, directory => {
    const env = toolingChildEnvironment();
    delete env.CARGO_TARGET_DIR;
    delete env.LINKRANGE_SOURCE_PATH;
    const adapter = 'app/runtime/native/working_graph';
    if (!existsSync(path.join(directory, adapter, 'working_graph_code/linkrange-source'))) {
      execFileSync(process.execPath, [path.join(directory, adapter, 'prepare-linkrange.mjs'), '--pinned'], { cwd: directory, env, stdio: 'inherit' });
    }
    const npm = (project: string, ...args: string[]) => execFileSync('npm', args, { cwd: path.join(directory, project), env, stdio: 'inherit' });
    for (const project of ['app/shared_code', 'app/runtime/service', 'app/clients/web/shared_components', 'app/clients/web', 'browser_app']) {
      npm(project, 'ci', '--prefer-offline', '--no-audit', '--no-fund');
    }
    npm('browser_app', 'run', 'build');
    const dist = path.join(directory, 'browser_app/dist');
    for (const file of ['index.html', 'sw.js']) {
      if (!existsSync(path.join(dist, file))) throw new Error(`Browser build did not produce ${file}.`);
    }
    cpSync(dist, destination, { recursive: true });
  });
}
