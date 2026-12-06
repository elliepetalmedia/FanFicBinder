/** A request/transaction test double. Native IndexedDB scheduling is covered separately in Edge. */
export function createBinderDatabase(raw?: unknown) {
  const records = new Map<string, unknown>();
  if (raw !== undefined) records.set("current", raw);
  let version = raw === undefined ? 0 : 1;
  let tail = Promise.resolve();
  const controls: {
    failRead: boolean;
    failWrite: boolean;
    failWriteAfter?: number;
    throwReadKey?: string;
    reads: number;
    readBytes: number;
    writes: number;
    writtenBytes: number;
    writeGate?: Promise<void>;
  } = { failRead: false, failWrite: false, reads: 0, readBytes: 0, writes: 0, writtenBytes: 0 };
  const result = () => records.get("current");
  const setRecord = (value: unknown) => {
    records.clear();
    records.set("current", value);
  };
  const entry = (key: string) => records.get(key);
  const keys = () => Array.from(records.keys());
  const setVersion = (value: number) => { version = value; };
  const deleted = Symbol("deleted");

  function storedBytes(value: unknown): number {
    if (typeof value === "string") return new TextEncoder().encode(value).byteLength;
    if (value instanceof ArrayBuffer) return value.byteLength;
    if (ArrayBuffer.isView(value)) return value.byteLength;
    if (Array.isArray(value)) return value.reduce((total, item) => total + storedBytes(item), 0);
    if (value && typeof value === "object") {
      return Object.entries(value).reduce((total, [key, item]) => total + storedBytes(key) + storedBytes(item), 0);
    }
    return value == null ? 0 : 8;
  }

  function transaction() {
    let done: () => void;
    const open = tail;
    tail = new Promise((resolve) => { done = resolve; });
    const txn = { oncomplete: () => {}, onabort: () => {}, error: null as Error | null, objectStore: () => store };
    const changes = new Map<string, unknown | typeof deleted>();
    let writeCount = 0;
    let writtenBytes = 0;
    let pending = 0;
    function request(action: () => unknown) {
      const req = { result: undefined as unknown, error: null as Error | null, onsuccess: () => {}, onerror: () => {} };
      pending++;
      void open.then(async () => {
        try {
          req.result = await action();
          req.onsuccess();
        } catch (cause) {
          req.error = cause as Error;
          txn.error = req.error;
          req.onerror();
        } finally {
          if (--pending === 0) {
            if (txn.error) txn.onabort();
            else {
              for (const [key, value] of changes) {
                if (value === deleted) records.delete(key);
                else records.set(key, value);
              }
              controls.writes += writeCount;
              controls.writtenBytes += writtenBytes;
              txn.oncomplete();
            }
            done();
          }
        }
      });
      return req;
    }
    const store = {
      get: (key = "current") => {
        if (controls.throwReadKey === key) throw new Error("Test read scheduling failed");
        return request(() => {
          if (controls.failRead) throw new Error("Test read failed");
          const value = changes.has(key) ? changes.get(key) : records.get(key);
          const result = value === deleted ? undefined : value;
          controls.reads++;
          controls.readBytes += storedBytes(result);
          return structuredClone(result);
        });
      },
      put: (value: unknown, key = "current") => request(async () => {
        await controls.writeGate;
        if (controls.failWrite) throw new Error("Test write failed");
        if (controls.failWriteAfter !== undefined && writeCount >= controls.failWriteAfter) {
          throw new Error("Test write failed after staged writes");
        }
        const copy = structuredClone(value);
        changes.set(key, copy);
        writeCount++;
        writtenBytes += storedBytes(copy);
      }),
      delete: (key: string) => request(() => {
        changes.set(key, deleted);
      }),
    };
    return txn;
  }

  const db = {
    transaction,
    close() {},
    objectStoreNames: { contains: () => version > 0 },
    createObjectStore() {},
  };
  const api = {
    open: (_name: string, requested: number) => {
      const req = { result: db, error: null as Error | null, onupgradeneeded: () => {}, onsuccess: () => {}, onerror: () => {} };
      queueMicrotask(() => {
        if (requested < version) {
          req.error = new DOMException("Test database is newer", "VersionError");
          req.onerror();
          return;
        }
        if (requested > version) req.onupgradeneeded();
        version = requested;
        req.onsuccess();
      });
      return req;
    },
  };
  return { api, controls, result, entry, keys, setRecord, setVersion };
}
