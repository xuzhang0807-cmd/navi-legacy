/*
 * 编辑弹窗的身份绑定、请求令牌匹配与草稿脏检查。
 * 纯函数模块，不依赖 React 或别名导入，tests/navigation-editor.test.js 直接用 node --test 测试。
 */
import type { NavGroup, NavSite } from "./types";

export type EditorIdentity = {
  identityKey: string;
  canManage: boolean;
};

export type EditorPayload =
  | { kind: "site"; site?: NavSite; groupId?: number }
  | { kind: "group"; group?: NavGroup };

export type EditorInstance = EditorPayload & {
  /** 每次打开编辑弹窗递增的唯一令牌，确保异步回调只能关闭发起请求的那一次实例 */
  token: number;
  /** 打开弹窗时绑定的身份标识 */
  identityKey: string;
};

export function canManageIdentity(identity: EditorIdentity): boolean {
  return identity.canManage && Boolean(identity.identityKey) && identity.identityKey !== "loading";
}

/** 仅在当前身份拥有管理权限时创建新编辑器实例，并分配新令牌。 */
export function openEditorInstance(
  payload: EditorPayload,
  identity: EditorIdentity,
  nextToken: number,
): EditorInstance | null {
  if (!canManageIdentity(identity)) return null;
  return { ...payload, token: nextToken, identityKey: identity.identityKey };
}

/** 判断编辑器在当前身份下是否仍允许挂载；身份变化或失去管理权限时返回 false。 */
export function isEditorBoundToIdentity(
  editor: EditorInstance | null,
  current: EditorIdentity,
): boolean {
  if (!editor || !canManageIdentity(current)) return false;
  return editor.identityKey === current.identityKey;
}

/** 同步解析当前应渲染的编辑器；不匹配当前身份时立即返回 null，防止屏幕残留旧草稿。 */
export function resolveActiveEditor(
  editor: EditorInstance | null,
  current: EditorIdentity,
): EditorInstance | null {
  return isEditorBoundToIdentity(editor, current) ? editor : null;
}

/** 仅当当前打开的编辑器令牌与回调令牌一致时才关闭；旧请求的回调不会误关新弹窗。 */
export function closeEditorByToken(
  current: EditorInstance | null,
  token: number,
): EditorInstance | null {
  if (!current || current.token !== token) return current;
  return null;
}

export type SiteDraft = {
  name: string;
  url: string;
  icon: string;
  description: string;
  notes: string;
  groupId: number;
  isPublic: boolean;
};

export function createInitialSiteDraft(
  site: NavSite | undefined,
  defaultGroupId: number | undefined,
  groups: ReadonlyArray<Pick<NavGroup, "id">>,
): SiteDraft {
  return {
    name: site?.name ?? "",
    url: site?.url ?? "",
    icon: site?.icon ?? "",
    description: site?.description ?? "",
    notes: site?.notes ?? "",
    groupId: site?.groupId ?? defaultGroupId ?? groups[0]?.id ?? 0,
    isPublic: site?.isPublic ?? true,
  };
}

export function isSiteDraftDirty(draft: SiteDraft, initial: SiteDraft): boolean {
  return draft.name !== initial.name
    || draft.url !== initial.url
    || draft.icon !== initial.icon
    || draft.description !== initial.description
    || draft.notes !== initial.notes
    || draft.groupId !== initial.groupId
    || draft.isPublic !== initial.isPublic;
}

export type GroupDraft = {
  name: string;
  isPublic: boolean;
};

export function createInitialGroupDraft(group: Pick<NavGroup, "name" | "isPublic"> | undefined): GroupDraft {
  return {
    name: group?.name ?? "",
    isPublic: group?.isPublic ?? true,
  };
}

export function isGroupDraftDirty(draft: GroupDraft, initial: GroupDraft): boolean {
  return draft.name !== initial.name || draft.isPublic !== initial.isPublic;
}
