import fs from './fs';
import path from 'path';
const ensureDirSync = (dir: string) => fs.mkdirSync(dir, { recursive: true });
const removeSync = (file: string) => fs.rmSync(file, { recursive: true, force: true });
const copySync = (source: string, destination: string) => { ensureDirSync(path.dirname(destination)); fs.cpSync(source, destination, { recursive: true }); };
export default { ...fs, ensureDirSync, removeSync, copySync,
  ensureDir: async (dir: string) => ensureDirSync(dir),
  remove: async (file: string) => removeSync(file),
  copy: async (source: string, destination: string) => copySync(source, destination),
  pathExists: async (file: string) => fs.existsSync(file),
};
