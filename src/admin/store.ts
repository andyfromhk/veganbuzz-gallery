// A tiny shared state with subscribers, for things several screens watch
// (the upload queue, the watermark job).

import { useEffect, useState } from "preact/hooks";

export class Store {
  private listeners = new Set<() => void>();
  version = 0;
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  protected changed() {
    this.version++;
    for (const l of this.listeners) l();
  }
}

/** Re-renders the component when the store changes. */
export function useStore<S extends Store>(store: S): S {
  const [, setVersion] = useState(0);
  useEffect(() => store.subscribe(() => setVersion(store.version)) as () => void, [store]);
  return store;
}
