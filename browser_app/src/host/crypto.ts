import createHash from 'create-hash/browser.js';
import createHmac from 'create-hmac/browser.js';
import randomBytes from 'randombytes/browser.js';
export { createHash, createHmac, randomBytes };
export const randomUUID = () => globalThis.crypto.randomUUID();
export function timingSafeEqual(): never {
  throw new Error('Native control-plane authentication is unavailable in the browser lab');
}
export default { createHash, createHmac, randomBytes, randomUUID };
