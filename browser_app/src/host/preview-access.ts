/** Generated files are served from this origin's private browser storage.
 * There is no native HTTP service or launch capability to authorize. */
export const authorizePreviewUrl = (url: URL) => {
  const scope = (globalThis as { registration?: { scope?: string } }).registration?.scope;
  if (scope && url.pathname.startsWith('/api/')) {
    return new URL(url.pathname.slice(1) + url.search + url.hash, scope).toString();
  }
  return url.toString();
};
