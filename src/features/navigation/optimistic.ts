/*
 * 导航目录乐观更新账本：收藏与排序按独立作用域（单个站点收藏、单个分类内排序、分类排序）
 * 追踪基线值与进行中的请求。单次写入失败时只回滚该作用域，不覆盖期间成功的其他改动；
 * 静默重载返回服务端数据时，保留仍在途的其他乐观改动。
 * 纯函数模块，不依赖 React 或别名导入，tests/navigation-optimistic.test.js 直接用 node --test 测试。
 */
import type { NavSite, NavigationData } from "./types";

const byOrder = <T extends { order: number; id: number }>(a: T, b: T) => a.order - b.order || a.id - b.id;

export type FavoriteValue = {
  favorited: boolean;
  /** 取消收藏失败时用于恢复原收藏位置 */
  index: number;
};

type ScopeRecord<T> = {
  base: T;
  confirmedId: number;
  pending: ReadonlyArray<{ id: number; value: T }>;
};

type FavoriteScopeEntry = ScopeRecord<FavoriteValue> & {
  kind: "favorite";
  siteId: number;
};

type SiteOrderScopeEntry = ScopeRecord<number[]> & {
  kind: "site-order";
  groupId: number;
};

type GroupOrderScopeEntry = ScopeRecord<number[]> & {
  kind: "group-order";
};

type ScopeEntry = FavoriteScopeEntry | SiteOrderScopeEntry | GroupOrderScopeEntry;

export type OptimisticLedger = {
  identityKey: string;
  nextId: number;
  scopes: Readonly<Record<string, ScopeEntry>>;
};

export type OptimisticOp = {
  id: number;
  identityKey: string;
  scope: string;
};

export type NavigationPatch = (data: NavigationData) => NavigationData;

export function createOptimisticLedger(identityKey: string): OptimisticLedger {
  return { identityKey, nextId: 1, scopes: {} };
}

export function ensureLedgerIdentity(ledger: OptimisticLedger, identityKey: string): OptimisticLedger {
  return ledger.identityKey === identityKey ? ledger : createOptimisticLedger(identityKey);
}

function favoriteScope(siteId: number): string {
  return `favorite:${siteId}`;
}

function siteOrderScope(groupId: number): string {
  return `site-order:${groupId}`;
}

const GROUP_ORDER_SCOPE = "group-order";

function readFavoriteFromData(data: NavigationData, siteId: number): FavoriteValue {
  const index = data.favorites.indexOf(siteId);
  return { favorited: index >= 0, index: index >= 0 ? index : data.favorites.length };
}

function readSiteOrderFromData(data: NavigationData, groupId: number): number[] {
  const group = data.groups.find((item) => item.id === groupId);
  if (!group) return [];
  return [...group.sites].sort(byOrder).map((site) => site.id);
}

function readGroupOrderFromData(data: NavigationData): number[] {
  return [...data.groups].sort(byOrder).map((group) => group.id);
}

function applyFavoriteValue(data: NavigationData, siteId: number, value: FavoriteValue): NavigationData {
  const exists = data.favorites.includes(siteId);
  if (value.favorited) {
    if (exists) return data;
    const next = data.favorites.slice();
    const pos = Math.max(0, Math.min(value.index, next.length));
    next.splice(pos, 0, siteId);
    return { ...data, favorites: next };
  }
  if (!exists) return data;
  return { ...data, favorites: data.favorites.filter((id) => id !== siteId) };
}

function applySiteOrderValue(data: NavigationData, groupId: number, ids: number[]): NavigationData {
  return {
    ...data,
    groups: data.groups.map((group) => {
      if (group.id !== groupId) return group;
      const byId = new Map(group.sites.map((site) => [site.id, site]));
      const ordered = ids.map((id) => byId.get(id)).filter((site): site is NavSite => Boolean(site));
      const seen = new Set(ordered.map((site) => site.id));
      const rest = group.sites.filter((site) => !seen.has(site.id));
      return { ...group, sites: [...ordered, ...rest].map((site, index) => ({ ...site, order: index + 1 })) };
    }),
  };
}

function applyGroupOrderValue(data: NavigationData, ids: number[]): NavigationData {
  const order = new Map(ids.map((id, index) => [id, index + 1]));
  return {
    ...data,
    groups: data.groups.map((group) => ({ ...group, order: order.get(group.id) ?? group.order })),
  };
}

function settleSuccess<T>(entry: ScopeRecord<T>, opId: number): ScopeRecord<T> | null {
  const matched = entry.pending.find((item) => item.id === opId);
  const remaining = entry.pending.filter((item) => item.id !== opId);
  if (remaining.length === 0) return null;
  if (matched && opId > entry.confirmedId) {
    return { base: matched.value, confirmedId: opId, pending: remaining };
  }
  return { base: entry.base, confirmedId: entry.confirmedId, pending: remaining };
}

function settleFailure<T>(
  entry: ScopeRecord<T>,
  opId: number,
): { remaining: ReadonlyArray<{ id: number; value: T }>; rollbackValue: T | null } {
  const remaining = entry.pending.filter((item) => item.id !== opId);
  const hasNewerPending = remaining.some((item) => item.id > opId);
  const hasNewerConfirmed = entry.confirmedId > opId;
  if (hasNewerPending || hasNewerConfirmed) {
    return { remaining, rollbackValue: null };
  }
  const rollbackValue = remaining.length > 0 ? remaining[remaining.length - 1].value : entry.base;
  return { remaining, rollbackValue };
}

export function readEffectiveFavorite(data: NavigationData, ledger: OptimisticLedger, siteId: number): boolean {
  const entry = ledger.scopes[favoriteScope(siteId)];
  if (entry && entry.kind === "favorite" && entry.pending.length > 0) {
    return entry.pending[entry.pending.length - 1].value.favorited;
  }
  return data.favorites.includes(siteId);
}

export function readEffectiveGroupOrder(data: NavigationData, ledger: OptimisticLedger): number[] {
  const entry = ledger.scopes[GROUP_ORDER_SCOPE];
  if (entry && entry.kind === "group-order" && entry.pending.length > 0) {
    return entry.pending[entry.pending.length - 1].value;
  }
  return readGroupOrderFromData(data);
}

export function beginFavoriteOp(
  ledger: OptimisticLedger,
  data: NavigationData,
  siteId: number,
  nextFavorited: boolean,
): { ledger: OptimisticLedger; op: OptimisticOp; patch: NavigationPatch } {
  const scope = favoriteScope(siteId);
  const id = ledger.nextId;
  const existing = ledger.scopes[scope];
  const currentFromData = readFavoriteFromData(data, siteId);
  const value: FavoriteValue = nextFavorited
    ? { favorited: true, index: Number.MAX_SAFE_INTEGER }
    : { favorited: false, index: currentFromData.index };
  const nextEntry: FavoriteScopeEntry = existing && existing.kind === "favorite"
    ? { ...existing, pending: [...existing.pending, { id, value }] }
    : { kind: "favorite", siteId, base: currentFromData, confirmedId: 0, pending: [{ id, value }] };
  return {
    ledger: { ...ledger, nextId: id + 1, scopes: { ...ledger.scopes, [scope]: nextEntry } },
    op: { id, identityKey: ledger.identityKey, scope },
    patch: (current) => applyFavoriteValue(current, siteId, value),
  };
}

export function beginSiteOrderOp(
  ledger: OptimisticLedger,
  data: NavigationData,
  groupId: number,
  ids: number[],
): { ledger: OptimisticLedger; op: OptimisticOp; patch: NavigationPatch } {
  const scope = siteOrderScope(groupId);
  const id = ledger.nextId;
  const existing = ledger.scopes[scope];
  const value = ids.slice();
  const nextEntry: SiteOrderScopeEntry = existing && existing.kind === "site-order"
    ? { ...existing, pending: [...existing.pending, { id, value }] }
    : { kind: "site-order", groupId, base: readSiteOrderFromData(data, groupId), confirmedId: 0, pending: [{ id, value }] };
  return {
    ledger: { ...ledger, nextId: id + 1, scopes: { ...ledger.scopes, [scope]: nextEntry } },
    op: { id, identityKey: ledger.identityKey, scope },
    patch: (current) => applySiteOrderValue(current, groupId, value),
  };
}

export function beginGroupOrderOp(
  ledger: OptimisticLedger,
  data: NavigationData,
  ids: number[],
): { ledger: OptimisticLedger; op: OptimisticOp; patch: NavigationPatch } {
  const scope = GROUP_ORDER_SCOPE;
  const id = ledger.nextId;
  const existing = ledger.scopes[scope];
  const value = ids.slice();
  const nextEntry: GroupOrderScopeEntry = existing && existing.kind === "group-order"
    ? { ...existing, pending: [...existing.pending, { id, value }] }
    : { kind: "group-order", base: readGroupOrderFromData(data), confirmedId: 0, pending: [{ id, value }] };
  return {
    ledger: { ...ledger, nextId: id + 1, scopes: { ...ledger.scopes, [scope]: nextEntry } },
    op: { id, identityKey: ledger.identityKey, scope },
    patch: (current) => applyGroupOrderValue(current, value),
  };
}

export function commitOptimisticOp(ledger: OptimisticLedger, op: OptimisticOp): OptimisticLedger {
  if (ledger.identityKey !== op.identityKey) return ledger;
  const entry = ledger.scopes[op.scope];
  if (!entry) return ledger;

  const nextScopes = { ...ledger.scopes };
  if (entry.kind === "favorite") {
    const updated = settleSuccess(entry, op.id);
    if (updated) nextScopes[op.scope] = { kind: "favorite", siteId: entry.siteId, ...updated };
    else delete nextScopes[op.scope];
  } else if (entry.kind === "site-order") {
    const updated = settleSuccess(entry, op.id);
    if (updated) nextScopes[op.scope] = { kind: "site-order", groupId: entry.groupId, ...updated };
    else delete nextScopes[op.scope];
  } else {
    const updated = settleSuccess(entry, op.id);
    if (updated) nextScopes[op.scope] = { kind: "group-order", ...updated };
    else delete nextScopes[op.scope];
  }
  return { ...ledger, scopes: nextScopes };
}

export function failOptimisticOp(
  ledger: OptimisticLedger,
  op: OptimisticOp,
): { ledger: OptimisticLedger; rollback: NavigationPatch | null } {
  if (ledger.identityKey !== op.identityKey) return { ledger, rollback: null };
  const entry = ledger.scopes[op.scope];
  if (!entry) return { ledger, rollback: null };

  const nextScopes = { ...ledger.scopes };
  if (entry.kind === "favorite") {
    const { remaining, rollbackValue } = settleFailure(entry, op.id);
    if (remaining.length === 0) delete nextScopes[op.scope];
    else nextScopes[op.scope] = { ...entry, pending: remaining };
    return {
      ledger: { ...ledger, scopes: nextScopes },
      rollback: rollbackValue ? (current) => applyFavoriteValue(current, entry.siteId, rollbackValue) : null,
    };
  }
  if (entry.kind === "site-order") {
    const { remaining, rollbackValue } = settleFailure(entry, op.id);
    if (remaining.length === 0) delete nextScopes[op.scope];
    else nextScopes[op.scope] = { ...entry, pending: remaining };
    return {
      ledger: { ...ledger, scopes: nextScopes },
      rollback: rollbackValue ? (current) => applySiteOrderValue(current, entry.groupId, rollbackValue) : null,
    };
  }
  const { remaining, rollbackValue } = settleFailure(entry, op.id);
  if (remaining.length === 0) delete nextScopes[op.scope];
  else nextScopes[op.scope] = { ...entry, pending: remaining };
  return {
    ledger: { ...ledger, scopes: nextScopes },
    rollback: rollbackValue ? (current) => applyGroupOrderValue(current, rollbackValue) : null,
  };
}

/** 服务端刷新返回数据时，更新在途作用域的基线并保留尚未落盘的乐观改动。 */
export function rebaseOptimisticLedger(
  ledger: OptimisticLedger,
  serverData: NavigationData,
  identityKey: string,
): { ledger: OptimisticLedger; data: NavigationData } {
  if (ledger.identityKey !== identityKey) {
    return { ledger: createOptimisticLedger(identityKey), data: serverData };
  }
  const entries = Object.entries(ledger.scopes);
  if (entries.length === 0) return { ledger, data: serverData };

  let rebased = serverData;
  const nextScopes: Record<string, ScopeEntry> = {};
  for (const [scope, entry] of entries) {
    if (entry.pending.length === 0) continue;
    if (entry.kind === "favorite") {
      const latest = entry.pending[entry.pending.length - 1];
      const freshBase = readFavoriteFromData(serverData, entry.siteId);
      nextScopes[scope] = { ...entry, base: freshBase };
      rebased = applyFavoriteValue(rebased, entry.siteId, latest.value);
    } else if (entry.kind === "site-order") {
      const latest = entry.pending[entry.pending.length - 1];
      const freshBase = readSiteOrderFromData(serverData, entry.groupId);
      nextScopes[scope] = { ...entry, base: freshBase };
      rebased = applySiteOrderValue(rebased, entry.groupId, latest.value);
    } else {
      const latest = entry.pending[entry.pending.length - 1];
      const freshBase = readGroupOrderFromData(serverData);
      nextScopes[scope] = { ...entry, base: freshBase };
      rebased = applyGroupOrderValue(rebased, latest.value);
    }
  }
  return { ledger: { ...ledger, scopes: nextScopes }, data: rebased };
}
