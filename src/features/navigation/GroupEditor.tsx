import { useEffect, useId, useRef, useState } from "react";
import { Globe, Lock, Trash2 } from "lucide-react";
import { errorMessage, isUnauthorized } from "@/shared/api/http";
import { Overlay } from "@/shared/ui/Overlay";
import { createGroup, deleteGroup, updateGroup } from "./api";
import { createInitialGroupDraft, isGroupDraftDirty, type GroupDraft } from "./editor-state";
import { LIMITS, type NavGroup } from "./types";
import "./editor.css";

type GroupEditorProps = {
  group?: NavGroup;
  onClose: () => void;
  onDone: (message: string) => void;
  onUnauthorized: () => void;
};

export function GroupEditor({ group, onClose, onDone, onUnauthorized }: GroupEditorProps) {
  const [initial] = useState<GroupDraft>(() => createInitialGroupDraft(group));
  const [name, setName] = useState(initial.name);
  const [isPublic, setIsPublic] = useState(initial.isPublic);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<null | "save" | "delete">(null);
  const busy = pending !== null;
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const visibilityName = useId();
  const siteCount = group?.sites.length ?? 0;
  const dirty = isGroupDraftDirty({ name, isPublic }, initial);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  async function run(kind: "save" | "delete", action: () => Promise<unknown>, message: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setPending(kind);
    try {
      await action();
      onDone(message);
    } catch (reason) {
      if (isUnauthorized(reason)) { onUnauthorized(); onClose(); return; }
      if (mountedRef.current) setError(errorMessage(reason, kind === "delete" ? "删除失败，请重试。" : "保存失败，请重试。"));
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setPending(null);
    }
  }

  function save() {
    if (busyRef.current) return;
    const value = name.trim();
    if (!value) { setError("请填写分类名称。"); return; }
    if ([...value].length > LIMITS.groupName) { setError(`分类名称请控制在 ${LIMITS.groupName} 个字以内。`); return; }
    void run("save", () => (group ? updateGroup(group.id, { name: value, isPublic }) : createGroup({ name: value, isPublic })), group ? "分类已保存" : "已新建分类");
  }

  function remove() {
    if (!group || busyRef.current) return;
    if (!confirmDelete) { setConfirmDelete(true); return; }
    void run("delete", () => deleteGroup(group.id), `已删除分类「${group.name}」`);
  }

  const footer = (requestClose: () => void) => (
    <>
      {group && (
        <button className={confirmDelete ? "btn-danger" : "btn"} type="button" disabled={busy} onClick={remove}>
          <Trash2 />{pending === "delete" ? "正在删除…" : confirmDelete ? (siteCount ? `确认删除，连同 ${siteCount} 个站点` : "再点一次，确认删除") : "删除分类"}
        </button>
      )}
      <div className="overlay-foot-actions">
        <button className="btn" type="button" disabled={busy} onClick={requestClose}>取消</button>
        <button className="btn-primary" type="submit" disabled={busy}>{pending === "save" ? "正在保存…" : "保存"}</button>
      </div>
    </>
  );

  return (
    <Overlay
      title={group ? "编辑分类" : "新建分类"}
      description="分类是导航的一级结构，可以整组设为私密。"
      busy={busy}
      dirty={dirty}
      onClose={onClose}
      onSubmit={save}
      footer={footer}
    >
      <label className="field">
        <span className="field-label">分类名称</span>
        <input className="input" data-autofocus disabled={busy} value={name} maxLength={LIMITS.groupName} placeholder="例如：自建服务" onChange={(event) => { setName(event.target.value); setError(""); }} />
      </label>
      <div className="field">
        <span className="field-label" aria-hidden="true">谁能看到</span>
        <fieldset className="editor-fieldset">
          <legend className="sr-only">谁能看到</legend>
          <div className="editor-visibility">
            <label className="editor-visibility-option">
              <input
                className="sr-only"
                type="radio"
                name={visibilityName}
                value="public"
                checked={isPublic}
                disabled={busy}
                onChange={() => { setIsPublic(true); setError(""); }}
              />
              <span className="editor-visibility-card">
                <Globe aria-hidden="true" /><strong>公开</strong><small>公开站点对访客可见</small>
              </span>
            </label>
            <label className="editor-visibility-option">
              <input
                className="sr-only"
                type="radio"
                name={visibilityName}
                value="private"
                checked={!isPublic}
                disabled={busy}
                onChange={() => { setIsPublic(false); setError(""); }}
              />
              <span className="editor-visibility-card">
                <Lock aria-hidden="true" /><strong>私密</strong><small>有 Navi 使用权限的用户登录后可见</small>
              </span>
            </label>
          </div>
        </fieldset>
      </div>
      {error && <div className="form-error" role="alert">{error}</div>}
    </Overlay>
  );
}
