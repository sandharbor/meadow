export const performance = globalThis.performance;
export const setTimeout = (ms = 0) => new Promise<void>(resolve => globalThis.setTimeout(resolve, ms));
export const setImmediate = () => setTimeout(0);
export const fileURLToPath = (url: string | URL) => decodeURIComponent(new URL(url).pathname);
export const pathToFileURL = (path: string) => new URL(`file://${path}`);
export function createRequire() {
  return Object.assign(() => { throw new Error('Dynamic native modules are unavailable in the browser lab'); }, {
    resolve: (name: string) => {
      if (name === 'highlight.js/styles/github.min.css') return '/assets/highlight.css';
      throw new Error(`Native module resolution is unavailable: ${name}`);
    },
  });
}
export function resolveNativeRustBinaryPath({ binaryName }: { binaryName: string }) { return `/bin/${binaryName}`; }
