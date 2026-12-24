import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "@/shared/api/http";
import { fetchNavigation } from "./api";
import type { NavigationData } from "./types";

export type NavigationState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: NavigationData };

type Entry = { key: string; state: NavigationState };

type UseNavigationOptions = {
  /** 服务端数据返回后合并仍在途的本地乐观改动 */
  rebase?: (data: NavigationData, key: string) => NavigationData;
};

const LOADING: NavigationState = { status: "loading" };

/**
 * 最近一次就绪的数据，只在内存里留一份。首页和导航页互相切换时先显示它、再静默刷新，不闪骨架屏。
 * 同样绑定身份：identityKey 一变就清掉，不会留到下一个身份。
 */
let lastReady: Entry | null = null;

/**
 * 读取导航数据。数据和加载它时的身份（identityKey）绑在一起：
 * 登录、退出或升级权限后，渲染时立刻按「加载中」处理，不会在新身份下画出上一个身份的卡片。
 */
export function useNavigation(identityKey: string, options?: UseNavigationOptions) {
  const [entry, setEntry] = useState<Entry>(() => (lastReady?.key === identityKey ? lastReady : { key: "", state: LOADING }));
  const keyRef = useRef(identityKey);
  const rebaseRef = useRef(options?.rebase);
  rebaseRef.current = options?.rebase;
  const seq = useRef(0);

  const load = useCallback(async (options: { silent?: boolean } = {}) => {
    const key = keyRef.current;
    if (key === "loading") return;
    const id = ++seq.current;
    if (!options.silent) setEntry({ key, state: LOADING });
    try {
      const data = await fetchNavigation();
      if (id === seq.current) {
        const nextData = rebaseRef.current ? rebaseRef.current(data, key) : data;
        setEntry({ key, state: { status: "ready", data: nextData } });
      }
    } catch (reason) {
      if (id !== seq.current) return;
      const message = errorMessage(reason, "导航暂时无法加载。");
      setEntry((current) => (options.silent && current.key === key && current.state.status === "ready" ? current : { key, state: { status: "error", message } }));
      if (options.silent) throw reason;
    }
  }, []);

  useEffect(() => {
    keyRef.current = identityKey;
    if (lastReady?.key !== identityKey) lastReady = null;
    if (identityKey === "loading") return;
    // 有缓存时静默刷新；刷新失败就继续显示缓存
    void load({ silent: lastReady !== null }).catch(() => undefined);
  }, [identityKey, load]);

  useEffect(() => {
    if (entry.state.status === "ready" && entry.key === identityKey) lastReady = entry;
  }, [entry, identityKey]);

  /** 乐观更新：先改本地数据（仅允许更新匹配当前身份的数据），失败时由调用方回滚并重新同步 */
  const update = useCallback((change: (data: NavigationData) => NavigationData, expectedKey?: string) => {
    setEntry((current) => {
      const targetKey = expectedKey ?? keyRef.current;
      if (current.key !== targetKey || current.state.status !== "ready") return current;
      return { ...current, state: { status: "ready", data: change(current.state.data) } };
    });
  }, []);

  const state = entry.key === identityKey ? entry.state : LOADING;
  return { state, reload: load, update };
}
