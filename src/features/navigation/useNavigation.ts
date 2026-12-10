import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "@/shared/api/http";
import { fetchNavigation } from "./api";
import type { NavigationData } from "./types";

export type NavigationState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: NavigationData };

type Entry = { key: string; state: NavigationState };

const LOADING: NavigationState = { status: "loading" };

/**
 * 读取导航数据。数据和加载它时的身份（identityKey）绑在一起：
 * 登录、退出或升级权限后，渲染时立刻按「加载中」处理，不会在新身份下画出上一个身份的卡片。
 */
export function useNavigation(identityKey: string) {
  const [entry, setEntry] = useState<Entry>({ key: "", state: LOADING });
  const keyRef = useRef(identityKey);
  const seq = useRef(0);

  const load = useCallback(async (options: { silent?: boolean } = {}) => {
    const key = keyRef.current;
    const id = ++seq.current;
    if (!options.silent) setEntry({ key, state: LOADING });
    try {
      const data = await fetchNavigation();
      if (id === seq.current) setEntry({ key, state: { status: "ready", data } });
    } catch (reason) {
      if (id !== seq.current) return;
      const message = errorMessage(reason, "导航暂时无法加载。");
      setEntry((current) => (options.silent && current.key === key && current.state.status === "ready" ? current : { key, state: { status: "error", message } }));
      if (options.silent) throw reason;
    }
  }, []);

  useEffect(() => {
    keyRef.current = identityKey;
    if (identityKey === "loading") return;
    void load();
  }, [identityKey, load]);

  /** 乐观更新：先改本地数据，接口失败时由调用方重新加载 */
  const update = useCallback((change: (data: NavigationData) => NavigationData) => {
    setEntry((current) => (current.state.status === "ready" ? { ...current, state: { status: "ready", data: change(current.state.data) } } : current));
  }, []);

  const state = entry.key === identityKey ? entry.state : LOADING;
  return { state, reload: load, update };
}
