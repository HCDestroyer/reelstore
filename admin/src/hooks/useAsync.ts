import { useCallback, useEffect, useRef, useState } from "react";
import { createSequencer, shouldPoll } from "../latest";

export interface AsyncState<T> {
  data: T | undefined;
  error: Error | undefined;
  loading: boolean;
  reload: () => Promise<void>;
}

/**
 * Loads data on mount and on demand; optional `intervalMs` keeps it fresh without flashing the spinner.
 * Only the newest answer is applied (a slow earlier one never overwrites it), polling pauses while the tab is hidden,
 * and the data is refreshed as soon as the tab is shown again.
 */
export function useAsync<T>(load: () => Promise<T>, intervalMs = 0): AsyncState<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<Error>();
  const [loading, setLoading] = useState(true);
  const loader = useRef(load);
  loader.current = load;
  const alive = useRef(true);
  const sequence = useRef(createSequencer());

  const reload = useCallback(async () => {
    const id = sequence.current.next();
    try {
      const result = await loader.current();
      if (alive.current && sequence.current.isLatest(id)) {
        setData(result);
        setError(undefined);
      }
    } catch (e) {
      if (alive.current && sequence.current.isLatest(id)) setError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      if (alive.current && sequence.current.isLatest(id)) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void reload();
    const timer = intervalMs > 0 ? setInterval(() => shouldPoll(document.hidden) && void reload(), intervalMs) : undefined;
    const onVisible = () => {
      if (intervalMs > 0 && shouldPoll(document.hidden)) void reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive.current = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [reload, intervalMs]);

  return { data, error, loading, reload };
}
