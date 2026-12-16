import { useEffect, useState } from "react";
import api, { errorMessage } from "@/services/api";

// Only show results for the current URL and revision. A save invalidates both panels.
export default function useResource(url, revision = 0, refreshMs = 0) {
  const [attempt, setAttempt] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState(null);
  const key = `${url}:${revision}:${attempt}`;

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer;
    async function load() {
      try {
        const { data } = await api.get(url, { signal });
        if (!signal.aborted) setResult({ key, data });
      } catch (error) {
        if (!signal.aborted) setResult({ key, error: errorMessage(error) });
      }
      if (!signal.aborted && refreshMs) timer = setTimeout(load, refreshMs);
    }
    load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [url, key, refreshMs, refresh]);

  return {
    ...(result?.key === key ? result : { loading: Boolean(url) }),
    retry: () => setAttempt((value) => value + 1),
    // Restart polling without unmounting inputs or losing scroll position.
    reload: () => setRefresh((value) => value + 1),
  };
}
