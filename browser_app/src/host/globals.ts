// Node stream libraries use this scheduling primitive. Keep it off the UI
// thread by installing it only in the service worker's host environment.
Object.assign(globalThis, {
  setImmediate: (callback: (...args: unknown[]) => void, ...args: unknown[]) =>
    globalThis.setTimeout(() => callback(...args), 0),
  clearImmediate: (id: number) => globalThis.clearTimeout(id),
});
