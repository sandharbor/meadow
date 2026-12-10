import fs from './fs';

type Handler = (req: any, res: any, next: (error?: unknown) => void) => unknown;
type Route = { method: string; path: string; handlers: Handler[] };
export class Router {
  routes: Route[] = [];
  get(path: string, ...handlers: Handler[]) { this.routes.push({ method: 'GET', path, handlers }); return this; }
  post(path: string, ...handlers: Handler[]) { this.routes.push({ method: 'POST', path, handlers }); return this; }
  patch(path: string, ...handlers: Handler[]) { this.routes.push({ method: 'PATCH', path, handlers }); return this; }
  put(path: string, ...handlers: Handler[]) { this.routes.push({ method: 'PUT', path, handlers }); return this; }
  delete(path: string, ...handlers: Handler[]) { this.routes.push({ method: 'DELETE', path, handlers }); return this; }
  use(prefix: string | Router, router?: Router) {
    const source = typeof prefix === 'string' ? router : prefix;
    if (source instanceof Router) this.routes.push(...source.routes.map(route => ({ ...route, path: `${typeof prefix === 'string' ? prefix : ''}${route.path}` })));
    return this;
  }
}
function matcher(pattern: string, value: string): Record<string, string> | null {
  const names: string[] = [];
  const source = pattern.split('/').map(part => {
    if (part === '*') { names.push(String(names.filter(name => /^\d+$/.test(name)).length)); return '(.*)'; }
    if (part.startsWith(':')) { names.push(part.slice(1)); return '([^/]+)'; }
    return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('/');
  const match = value.match(new RegExp(`^${source}/?$`));
  return match ? Object.fromEntries(names.map((name, index) => [name, decodeURIComponent(match[index + 1])])) : null;
}
const types: Record<string, string> = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', woff: 'font/woff', woff2: 'font/woff2', zip: 'application/zip' };
export async function dispatch(router: Router, request: Request): Promise<Response> {
  const url = new URL(request.url);
  for (const route of router.routes) {
    if (route.method !== request.method) continue;
    const params = matcher(route.path, url.pathname);
    if (!params) continue;
    const raw = request.method === 'GET' ? '' : await request.text();
    const req = { params, query: Object.fromEntries(url.searchParams), body: raw ? JSON.parse(raw) : {},
      path: url.pathname, url: url.pathname + url.search, originalUrl: url.pathname + url.search,
      protocol: url.protocol.slice(0, -1), headers: Object.fromEntries(request.headers),
      get: (key: string) => key.toLowerCase() === 'host' ? url.host : request.headers.get(key),
      on: () => req,
    };
    return await new Promise<Response>((resolve, reject) => {
      let status = 200;
      const headers = new Headers();
      const chunks: Uint8Array[] = [];
      const encoder = new TextEncoder();
      const res: any = {
        writableEnded: false, headersSent: false,
        status(code: number) { status = code; return res; },
        setHeader(key: string, value: string) { headers.set(key, value); return res; },
        set(key: string, value: string) { headers.set(key, value); return res; },
        getHeader(key: string) { return headers.get(key); },
        type(value: string) { headers.set('Content-Type', types[value] ?? value); return res; },
        flushHeaders() {},
        write(value: string | Uint8Array) { chunks.push(typeof value === 'string' ? encoder.encode(value) : value); return true; },
        end(value?: string | Uint8Array) {
          if (res.writableEnded) return;
          if (value !== undefined) res.write(value);
          res.writableEnded = true;
          res.headersSent = true;
          const body = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
          let offset = 0;
          for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
          resolve(new Response(status === 204 ? null : body, { status, headers }));
        },
        json(value: unknown) { res.type('json'); res.end(JSON.stringify(value)); return res; },
        send(value: string | Uint8Array) { res.end(value); return res; },
        sendFile(filename: string, options?: unknown, callback?: (error?: unknown) => void) {
          try { res.type(filename.split('.').pop()!); res.end(fs.readFileSync(filename)); callback?.(); }
          catch (error) { if (callback) callback(error); else reject(error); }
          return res;
        },
        on() { return res; },
      };
      let index = 0;
      const next = (error?: unknown) => {
        if (error) { reject(error); return; }
        const handler = route.handlers[index++];
        if (!handler) { reject(new Error(`Route did not respond: ${request.method} ${url.pathname}`)); return; }
        try { Promise.resolve(handler(req, res, next)).catch(reject); } catch (error) { reject(error); }
      };
      next();
    });
  }
  return Response.json({ error: `This operation is not available in the browser prototype: ${request.method} ${url.pathname}` }, { status: 501 });
}
export default Object.assign(() => new Router(), { Router: () => new Router(), json: () => (_req: unknown, _res: unknown, next: () => void) => next() });
