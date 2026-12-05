/** A request/transaction test double. Native IndexedDB scheduling is covered separately in Edge. */
export function createBinderDatabase(raw?: unknown) {
  let record = raw;
  let version = raw === undefined ? 0 : 1;
  let tail = Promise.resolve();
  const controls: { failRead: boolean; failWrite: boolean; writes: number; writeGate?: Promise<void> } =
    { failRead: false, failWrite: false, writes: 0 };
  const result = () => record;
  const setRecord = (value: unknown) => { record = value; };
  const setVersion = (value: number) => { version = value; };

  function transaction() {
    let done: () => void;
    const open = tail;
    tail = new Promise((resolve) => { done = resolve; });
    const txn = { oncomplete: () => {}, onabort: () => {}, error: null as Error | null, objectStore: () => store };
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
            else txn.oncomplete();
            done();
          }
        }
      });
      return req;
    }
    const store = {
      get: () => request(() => {
        if (controls.failRead) throw new Error("Test read failed");
        return structuredClone(record);
      }),
      put: (value: unknown) => request(async () => {
        await controls.writeGate;
        if (controls.failWrite) throw new Error("Test write failed");
        record = structuredClone(value);
        controls.writes++;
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
  return { api, controls, result, setRecord, setVersion };
}
