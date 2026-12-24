import { useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import { Globe, ImageUp, Lock, Save, Trash2, WandSparkles } from "lucide-react";
import { errorMessage, isUnauthorized } from "@/shared/api/http";
import { faviconUrl, normalizeIconInput, normalizeWebsiteUrl } from "@/shared/lib/site-icons";
import { Overlay } from "@/shared/ui/Overlay";
import { createSite, deleteSite, updateSite } from "./api";
import { createInitialSiteDraft, isSiteDraftDirty, type SiteDraft } from "./editor-state";
import { SiteIcon } from "./SiteIcon";
import { LIMITS, type NavGroup, type NavSite, type SiteInput } from "./types";
import "./editor.css";

type SiteEditorProps = {
  site?: NavSite;
  groups: NavGroup[];
  defaultGroupId?: number;
  onClose: () => void;
  onDone: (message: string) => void;
  onUnauthorized: () => void;
};

const ICON_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/x-icon", "image/vnd.microsoft.icon"];
const ICON_MAX_BYTES = 256 * 1024;

/** 网站设置弹窗：卡片齿轮、编辑模式点卡片、添加站点都用它。 */
export function SiteEditor({ site, groups, defaultGroupId, onClose, onDone, onUnauthorized }: SiteEditorProps) {
  const [initial] = useState<SiteDraft>(() => createInitialSiteDraft(site, defaultGroupId, groups));
  const [draft, setDraft] = useState<SiteDraft>(initial);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<null | "save" | "delete">(null);
  const busy = pending !== null;
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const iconId = useId();
  const visibilityName = useId();
  const group = groups.find((item) => item.id === draft.groupId);
  const dirty = isSiteDraftDirty(draft, initial);
  const set = <K extends keyof SiteDraft>(key: K, value: SiteDraft[K]) => { setDraft((current) => ({ ...current, [key]: value })); setError(""); };

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  let previewIcon: string | null = null;
  try { previewIcon = normalizeIconInput(draft.icon) || null; } catch { /* 图标有误时预览先用名称首字 */ }

  function fetchIcon() {
    if (busy) return;
    try { set("icon", faviconUrl(draft.url)); }
    catch (reason) { setError(errorMessage(reason, "请先填写有效的网站链接。")); }
  }

  function uploadIcon(event: ChangeEvent<HTMLInputElement>) {
    if (busy) return;
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    if (!ICON_TYPES.includes(file.type) || file.size > ICON_MAX_BYTES) {
      setError("请选择 PNG、JPEG、GIF、WebP、AVIF 或 ICO 图片，最大 256 KB。");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (!busyRef.current && mountedRef.current && typeof reader.result === "string") set("icon", reader.result);
    };
    reader.onerror = () => { if (mountedRef.current) setError("图片读取失败，请重试。"); };
    reader.readAsDataURL(file);
  }

  function validate(): SiteInput | null {
    const name = draft.name.trim();
    if (!name) { setError("请填写网站名称。"); return null; }
    if ([...name].length > LIMITS.siteName) { setError(`网站名称请控制在 ${LIMITS.siteName} 个字以内。`); return null; }
    if (!group) { setError("请先选择一个分类。"); return null; }
    let url: string;
    let icon: string;
    try { url = normalizeWebsiteUrl(draft.url); icon = normalizeIconInput(draft.icon); }
    catch (reason) { setError(errorMessage(reason)); return null; }
    if ([...draft.description.trim()].length > LIMITS.description) { setError(`网站描述请控制在 ${LIMITS.description} 个字以内。`); return null; }
    if ([...draft.notes.trim()].length > LIMITS.notes) { setError(`备注请控制在 ${LIMITS.notes} 个字以内。`); return null; }
    return { groupId: group.id, name, url, icon: icon || null, description: draft.description.trim(), notes: draft.notes.trim(), isPublic: draft.isPublic };
  }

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
    const input = validate();
    if (!input) return;
    void run("save", () => (site ? updateSite(site.id, input) : createSite(input)), site ? "已保存" : "已添加网站");
  }

  function remove() {
    if (!site || busyRef.current) return;
    if (!confirmDelete) { setConfirmDelete(true); return; }
    void run("delete", () => deleteSite(site.id), `已删除「${site.name}」`);
  }

  const footer = (requestClose: () => void) => (
    <>
      {site && (
        <button className="btn-danger editor-delete" type="button" disabled={busy} onClick={remove} onBlur={() => setConfirmDelete(false)}>
          <Trash2 />{pending === "delete" ? "正在删除…" : confirmDelete ? "确认删除" : "删除"}
        </button>
      )}
      <div className="overlay-foot-actions">
        <button className="btn" type="button" disabled={busy} onClick={requestClose}>取消</button>
        <button className="btn-primary" type="submit" disabled={busy}><Save />{pending === "save" ? "正在保存…" : "保存"}</button>
      </div>
    </>
  );

  return (
    <Overlay size="lg" title={site ? "网站设置" : "添加网站"} busy={busy} dirty={dirty} onClose={onClose} onSubmit={save} footer={footer}>
      <label className="field">
        <span className="field-label">网站名称<span className="field-required" aria-hidden="true">*</span></span>
        <input className="input" data-autofocus required disabled={busy} value={draft.name} maxLength={LIMITS.siteName} placeholder="例如：GitHub" onChange={(event) => set("name", event.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">网站链接<span className="field-required" aria-hidden="true">*</span> <span className="field-hint">可以省略 https://</span></span>
        <input className="input" required disabled={busy} value={draft.url} inputMode="url" autoComplete="off" placeholder="github.com" onChange={(event) => set("url", event.target.value)} />
      </label>
      <div className="field">
        <label className="field-label" htmlFor={iconId}>图标 <span className="field-hint">图片地址或 8 个字以内的文字，留空显示名称首字</span></label>
        <div className="editor-icon-row">
          <span className="editor-icon-preview" title="图标预览"><SiteIcon icon={previewIcon} name={draft.name.trim() || "?"} /></span>
          <div className="editor-icon-input">
            <input id={iconId} className="input" disabled={busy} value={draft.icon} autoComplete="off" placeholder="https://…/favicon.ico" onChange={(event) => set("icon", event.target.value)} />
            <button className="editor-icon-action editor-icon-fetch" type="button" disabled={busy} onClick={fetchIcon} aria-label="按网站链接获取图标" title="按网站链接自动获取图标"><WandSparkles /></button>
            <label className={`editor-icon-action editor-upload${busy ? " is-disabled" : ""}`} title="上传图标（最大 256 KB）">
              <ImageUp />
              <input type="file" accept={ICON_TYPES.join(",")} disabled={busy} aria-label="上传图标" onChange={uploadIcon} />
            </label>
          </div>
        </div>
      </div>
      <label className="field">
        <span className="field-label">网站描述 <span className="field-hint">公开，博客首页也会显示</span></span>
        <textarea className="textarea" rows={2} disabled={busy} value={draft.description} maxLength={LIMITS.description} placeholder="这是什么，为什么值得收藏" onChange={(event) => set("description", event.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">备注 <span className="field-hint is-private">仅站长可见，不会发给博客</span></span>
        <textarea className="textarea" rows={3} disabled={busy} value={draft.notes} maxLength={LIMITS.notes} placeholder="账号提示、到期时间之类" onChange={(event) => set("notes", event.target.value)} />
      </label>
      <div className="editor-row">
        <label className="field">
          <span className="field-label">分类</span>
          <select className="select" disabled={busy} value={draft.groupId} onChange={(event) => set("groupId", Number(event.target.value))}>
            {groups.map((item) => <option key={item.id} value={item.id}>{item.name}{item.isPublic ? "" : "（私密分类）"}</option>)}
          </select>
        </label>
        <div className="field">
          <span className="field-label" aria-hidden="true">可见范围</span>
          <fieldset className="editor-fieldset">
            <legend className="sr-only">可见范围</legend>
            <div className="site-editor-visibility">
              <label className="site-editor-option" title="访客和博客首页都能看到">
                <input
                  className="sr-only"
                  type="radio"
                  name={visibilityName}
                  value="public"
                  checked={draft.isPublic}
                  disabled={busy}
                  onChange={() => set("isPublic", true)}
                />
                <span className="site-editor-option-body"><Globe aria-hidden="true" />公开</span>
              </label>
              <label className="site-editor-option is-private" title="有 Navi 使用权限的用户登录后可见">
                <input
                  className="sr-only"
                  type="radio"
                  name={visibilityName}
                  value="private"
                  checked={!draft.isPublic}
                  disabled={busy}
                  onChange={() => set("isPublic", false)}
                />
                <span className="site-editor-option-body"><Lock aria-hidden="true" />私密</span>
              </label>
            </div>
          </fieldset>
        </div>
      </div>
      <p className={`editor-note${group && !group.isPublic && draft.isPublic ? " is-warn" : ""}`}>
        {group && !group.isPublic && draft.isPublic
          ? "所在分类是私密的，所以访客仍然看不到这个网站。"
          : draft.isPublic ? "访客和博客首页都能看到这个网站。" : "有 Navi 使用权限的用户登录后可以看到这个网站。"}
      </p>
      {error && <div className="form-error" role="alert">{error}</div>}
    </Overlay>
  );
}
