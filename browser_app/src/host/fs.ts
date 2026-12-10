import { fs, vol } from 'memfs';
export { vol };
export default fs;
// memfs has no operating-system descriptor limit requiring graceful-fs retries.
export const gracefulify = <T>(filesystem: T): T => filesystem;
export const {
  access, accessSync, appendFile, appendFileSync, chmod, chmodSync, close, closeSync,
  constants, copyFile, copyFileSync, cp, cpSync, createReadStream, createWriteStream,
  existsSync, fchmodSync, fdatasyncSync, fstat, fstatSync, fsync, fsyncSync,
  link, linkSync, lstat, lstatSync, mkdir, mkdirSync, mkdtemp, mkdtempSync, open, openSync,
  read, readSync, readdir, readdirSync, readFile, readFileSync, readlinkSync,
  realpath, realpathSync, rename, renameSync, rm, rmSync, rmdirSync, stat, statSync,
  symlinkSync, truncateSync, unlink, unlinkSync, utimesSync, watch, watchFile,
  write, writeSync, writeFile, writeFileSync, promises,
} = fs;
