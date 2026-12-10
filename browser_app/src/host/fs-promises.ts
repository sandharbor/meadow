import fs from './fs';
export default fs.promises;
export const { access, appendFile, chmod, copyFile, cp, lstat, mkdir, mkdtemp, open, readdir, readFile, realpath, rename, rm, rmdir, stat, unlink, writeFile } = fs.promises;
