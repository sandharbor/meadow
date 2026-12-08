#!/usr/bin/env node
/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { execFileSync } from 'node:child_process';
import { loadToolingConfig, toolingConfigurationKey } from '../../../app/shared_code/shared_dev/toolingConfig.ts';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
const root = realpathSync(path.resolve(import.meta.dirname, '../../..'));
const inside = value => value === root || value.startsWith(root + path.sep);
const output = (command, args) => { try { return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch { return ''; } };
if (process.argv[2] === '--verify-profile') {
  try {
    const actual = JSON.parse(readFileSync(0, 'utf8')); const expected = loadToolingConfig();
    process.exit(actual.projectRoot === root && actual.configurationKey === toolingConfigurationKey(expected) ? 0 : 1);
  } catch { process.exit(1); }
}
if (process.argv[2] === '--session') {
  const name = process.argv[3];
  const panes = output('tmux', ['list-panes', '-s', '-t', name, '-F', '#{pane_current_path}']).split('\n').filter(Boolean);
  if (panes.length) {
    if (!panes.every(inside)) throw new Error(`Session ${name} belongs to another checkout; it was left running.`);
    execFileSync('tmux', ['kill-session', '-t', name]);
  }
} else for (const value of process.argv.slice(2)) {
  const port = Number(value); if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid listener port');
  const pids = output('lsof', ['-tiTCP:' + port, '-sTCP:LISTEN']).split('\n').map(Number).filter(Boolean);
  const owns = pid => inside(output('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn']).split('\n').find(line => line.startsWith('n'))?.slice(1) || '');
  for (const pid of pids) {
    if (!owns(pid)) throw new Error(`Port ${port} belongs to another checkout; PID ${pid} was left running.`);
    try { process.kill(pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
  for (let attempt = 0; attempt < 30 && pids.some(owns); attempt++) await new Promise(resolve => setTimeout(resolve, 100));
  for (const pid of pids) if (owns(pid)) { try { process.kill(pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; } }
}
