import { useCallback, useEffect, useState } from "react";
import { ENGINE_STORAGE_KEY, resolveEngineId, type SearchEngineId } from "./engines";

const engineChanges = new EventTarget();

function readStoredEngine(): SearchEngineId {
  try {
    return resolveEngineId(localStorage.getItem(ENGINE_STORAGE_KEY));
  } catch {
    return resolveEngineId(null);
  }
}

/** 当前搜索引擎。只把引擎 ID 记在本机浏览器，并在当前页各组件间实时同步。 */
export function useSearchEngine(): [SearchEngineId, (id: SearchEngineId) => void] {
  const [engineId, setEngineId] = useState<SearchEngineId>(readStoredEngine);

  useEffect(() => {
    const onChange = () => setEngineId(readStoredEngine());
    engineChanges.addEventListener("change", onChange);
    return () => engineChanges.removeEventListener("change", onChange);
  }, []);

  const choose = useCallback((id: SearchEngineId) => {
    setEngineId(id);
    try { localStorage.setItem(ENGINE_STORAGE_KEY, id); } catch { /* 无法保存时仅本页生效 */ }
    engineChanges.dispatchEvent(new Event("change"));
  }, []);

  return [engineId, choose];
}
