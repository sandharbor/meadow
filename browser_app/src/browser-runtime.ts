let connecting: Promise<void> | undefined;

/** Register from both entrypoints: an already-open shell may load a newer app
 * iframe on Reset while its previous service worker still controls the page. */
export function ensureBrowserRuntime(): Promise<void> {
  return connecting ??= connect().catch(error => { connecting = undefined; throw error; });
}

async function connect() {
  const registration = await navigator.serviceWorker.register('./sw.js', {
    type: 'module', scope: './', updateViaCache: 'none',
  });
  // An existing registration may have deferred its automatic update check.
  if (registration.active && !registration.installing && !registration.waiting) await registration.update();
  const worker = registration.installing ?? registration.waiting ?? registration.active;
  if (!worker) throw new Error('The browser runtime could not be registered');
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error('The browser runtime did not activate. Reload to try again.')), 30_000);
    function finish(error?: Error) {
      clearTimeout(timeout);
      worker!.removeEventListener('statechange', check);
      navigator.serviceWorker.removeEventListener('controllerchange', check);
      if (error) reject(error); else resolve();
    }
    function check() {
      if (worker!.state === 'redundant') finish(new Error('The browser runtime update failed. Reload to try again.'));
      else if (worker!.state === 'activated' && navigator.serviceWorker.controller === worker) finish();
    }
    worker.addEventListener('statechange', check);
    navigator.serviceWorker.addEventListener('controllerchange', check);
    check();
  });
}
