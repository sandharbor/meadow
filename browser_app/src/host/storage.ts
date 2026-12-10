import fs from './fs';
import path from 'path';
type Session = { home: string; files: Record<string, string> };
const database = new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open('meadow-browser-lab-v1', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('state');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
export async function loadSession(key = 'session'): Promise<Session | undefined> {
  const db = await database;
  return await new Promise((resolve, reject) => {
    const request = db.transaction('state').objectStore('state').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export function materialize(files: Record<string, string>) {
  for (const [name, base64] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(name), { recursive: true });
    fs.writeFileSync(name, Buffer.from(base64, 'base64'));
  }
}
export function materializeBytes(files: Record<string, Uint8Array>) {
  for (const [name, bytes] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(name), { recursive: true });
    fs.writeFileSync(name, Buffer.from(bytes));
  }
}
export async function persistSession(home: string, key = 'session') {
  const files: Record<string, string> = {};
  const visit = (directory: string) => {
    if (!fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const name = `${directory}/${entry.name}`;
      if (entry.isDirectory()) visit(name);
      else files[name] = fs.readFileSync(name).toString('base64');
    }
  };
  visit(home);
  visit('/source-history');
  const db = await database;
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('state', 'readwrite');
    transaction.objectStore('state').put({ home, files } satisfies Session, key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}
