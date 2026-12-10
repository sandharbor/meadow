/** Requests are serialized by the browser host, including streamed generation.
 * Nested sourcing operations therefore share one active asynchronous context. */
export class AsyncLocalStorage<T> {
  private value: T | undefined;
  getStore() { return this.value; }
  async run<R>(value: T, action: () => Promise<R>): Promise<R> {
    const previous = this.value;
    this.value = value;
    try { return await action(); } finally { this.value = previous; }
  }
}
