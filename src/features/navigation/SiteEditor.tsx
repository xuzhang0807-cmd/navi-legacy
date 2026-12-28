import { useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import { Globe, ImageUp, Lock, Save, Trash2, WandSparkles } from "lucide-react";
import { isUnauthorized, localizeError } from "@/shared/api/http";
import { useI18n, type Locale, type MessageKey, type Translator } from "@/shared/i18n";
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

type SiteEditorError =
  | { kind: "key"; key: MessageKey }
  | { kind: "max"; key: "siteEditor.errNameTooLong" | "siteEditor.errDescriptionTooLong" | "siteEditor.errNotesTooLong"; max: number }
  | { kind: "reason"; reason: unknown; fallback: MessageKey };

const ICON_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/x-icon", "image/vnd.microsoft.icon"];
const ICON_MAX_BYTES = 256 * 1024;

function renderError(error: SiteEditorError | null, locale: Locale, t: Translator): string {
  if (!error) return "";
  if (error.kind === "key") return t(error.key as never);
  if (error.kind === "max") return t(error.key, error.max);
  return localizeError(locale, error.reason, error.fallback);
}

/** 网站设置弹窗：卡片齿轮、编辑模式点卡片、添加站点都用它。 */
export function SiteEditor({ site, groups, defaultGroupId, onClose, onDone, onUnauthorized }: SiteEditorProps) {
  const { locale, t } = useI18n();
  const [initial] = useState<SiteDraft>(() => createInitialSiteDraft(site, defaultGroupId, groups));
  const [draft, setDraft] = useState<SiteDraft>(initial);
  const [errorState, setErrorState] = useState<SiteEditorError | null>(null);
  const [pending, setPending] = useState<null | "save" | "delete">(null);
  const busy = pending !== null;
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const iconId = useId();
  const visibilityName = useId();
  const group = groups.find((item) => item.id === draft.groupId);
  const dirty = isSiteDraftDirty(draft, initial);
  const set = <K extends keyof SiteDraft>(key: K, value: SiteDraft[K]) => { setDraft((current) => ({ ...current, [key]: value })); setErrorState(null); };

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  let previewIcon: string | null = null;
  try { previewIcon = normalizeIconInput(draft.icon) || null; } catch { /* 图标有误时预览先用名称首字 */ }

  function fetchIcon() {
    if (busy) return;
    try { set("icon", faviconUrl(draft.url)); }
    catch (reason) { setErrorState({ kind: "reason", reason, fallback: "siteEditor.errUrlForIcon" }); }
  }

  function uploadIcon(event: ChangeEvent<HTMLInputElement>) {
    if (busy) return;
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    if (!ICON_TYPES.includes(file.type) || file.size > ICON_MAX_BYTES) {
      setErrorState({ kind: "key", key: "settings.errImageUploadType" });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (!busyRef.current && mountedRef.current && typeof reader.result === "string") set("icon", reader.result);
    };
    reader.onerror = () => { if (mountedRef.current) setErrorState({ kind: "key", key: "settings.errImageReadFailed" }); };
    reader.readAsDataURL(file);
  }

  function validate(): SiteInput | null {
    const name = draft.name.trim();
    if (!name) { setErrorState({ kind: "key", key: "siteEditor.errNameRequired" }); return null; }
    if ([...name].length > LIMITS.siteName) { setErrorState({ kind: "max", key: "siteEditor.errNameTooLong", max: LIMITS.siteName }); return null; }
    if (!group) { setErrorState({ kind: "key", key: "siteEditor.errGroupRequired" }); return null; }
    let url: string;
    let icon: string;
    try { url = normalizeWebsiteUrl(draft.url); icon = normalizeIconInput(draft.icon); }
    catch (reason) { setErrorState({ kind: "reason", reason, fallback: "error.http400" }); return null; }
    if ([...draft.description.trim()].length > LIMITS.description) { setErrorState({ kind: "max", key: "siteEditor.errDescriptionTooLong", max: LIMITS.description }); return null; }
    if ([...draft.notes.trim()].length > LIMITS.notes) { setErrorState({ kind: "max", key: "siteEditor.errNotesTooLong", max: LIMITS.notes }); return null; }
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
      if (mountedRef.current) {
        setErrorState({
          kind: "reason",
          reason,
          fallback: kind === "delete" ? "siteEditor.errDeleteFailed" : "siteEditor.errSaveFailed",
        });
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setPending(null);
    }
  }

  function save() {
    if (busyRef.current) return;
    const input = validate();
    if (!input) return;
    void run("save", () => (site ? updateSite(site.id, input) : createSite(input)), site ? t("siteEditor.toastSaved") : t("siteEditor.toastCreated"));
  }

  function remove() {
    if (!site || busyRef.current) return;
    if (!confirmDelete) { setConfirmDelete(true); return; }
    void run("delete", () => deleteSite(site.id), t("siteEditor.toastDeleted", site.name));
  }

  const errorText = renderError(errorState, locale, t);

  const footer = (requestClose: () => void) => (
    <>
      {site && (
        <button className="btn-danger editor-delete" type="button" disabled={busy} onClick={remove} onBlur={() => setConfirmDelete(false)}>
          <Trash2 aria-hidden="true" />{pending === "delete" ? t("common.deleting") : confirmDelete ? t("common.confirmDelete") : t("common.delete")}
        </button>
      )}
      <div className="overlay-foot-actions">
        <button className="btn" type="button" disabled={busy} onClick={requestClose}>{t("common.cancel")}</button>
        <button className="btn-primary" type="submit" disabled={busy}><Save aria-hidden="true" />{pending === "save" ? t("common.saving") : t("common.save")}</button>
      </div>
    </>
  );

  return (
    <Overlay size="lg" title={site ? t("siteEditor.titleEdit") : t("siteEditor.titleCreate")} busy={busy} dirty={dirty} onClose={onClose} onSubmit={save} footer={footer}>
      <label className="field">
        <span className="field-label">{t("siteEditor.nameLabel")}<span className="field-required" aria-hidden="true">*</span></span>
        <input className="input" data-autofocus required disabled={busy} value={draft.name} maxLength={LIMITS.siteName} placeholder={t("siteEditor.namePlaceholder")} onChange={(event) => set("name", event.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">{t("siteEditor.urlLabel")}<span className="field-required" aria-hidden="true">*</span> <span className="field-hint">{t("siteEditor.urlHint")}</span></span>
        <input className="input" required disabled={busy} value={draft.url} inputMode="url" autoComplete="off" placeholder={t("siteEditor.urlPlaceholder")} onChange={(event) => set("url", event.target.value)} />
      </label>
      <div className="field">
        <label className="field-label" htmlFor={iconId}>{t("siteEditor.iconLabel")} <span className="field-hint">{t("siteEditor.iconHint")}</span></label>
        <div className="editor-icon-row">
          <span className="editor-icon-preview" title={t("siteEditor.iconPreviewTitle")}><SiteIcon icon={previewIcon} name={draft.name.trim() || "?"} /></span>
          <div className="editor-icon-input">
            <input id={iconId} className="input" disabled={busy} value={draft.icon} autoComplete="off" placeholder={t("siteEditor.iconPlaceholder")} onChange={(event) => set("icon", event.target.value)} />
            <button className="editor-icon-action editor-icon-fetch" type="button" disabled={busy} onClick={fetchIcon} aria-label={t("siteEditor.fetchIconAria")} title={t("siteEditor.fetchIconTitle")}><WandSparkles aria-hidden="true" /></button>
            <label className={`editor-icon-action editor-upload${busy ? " is-disabled" : ""}`} title={t("siteEditor.uploadIconTitle")}>
              <ImageUp aria-hidden="true" />
              <input type="file" accept={ICON_TYPES.join(",")} disabled={busy} aria-label={t("siteEditor.uploadIconAria")} onChange={uploadIcon} />
            </label>
          </div>
        </div>
      </div>
      <label className="field">
        <span className="field-label">{t("siteEditor.descriptionLabel")} <span className="field-hint">{t("siteEditor.descriptionHint")}</span></span>
        <textarea className="textarea" rows={2} disabled={busy} value={draft.description} maxLength={LIMITS.description} placeholder={t("siteEditor.descriptionPlaceholder")} onChange={(event) => set("description", event.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">{t("siteEditor.notesLabel")} <span className="field-hint is-private">{t("siteEditor.notesHint")}</span></span>
        <textarea className="textarea" rows={3} disabled={busy} value={draft.notes} maxLength={LIMITS.notes} placeholder={t("siteEditor.notesPlaceholder")} onChange={(event) => set("notes", event.target.value)} />
      </label>
      <div className="editor-row">
        <label className="field">
          <span className="field-label">{t("siteEditor.groupLabel")}</span>
          <select className="select" disabled={busy} value={draft.groupId} onChange={(event) => set("groupId", Number(event.target.value))}>
            {groups.map((item) => <option key={item.id} value={item.id}>{item.isPublic ? item.name : t("siteEditor.privateGroupSuffix", item.name)}</option>)}
          </select>
        </label>
        <div className="field">
          <span className="field-label" aria-hidden="true">{t("siteEditor.visibilityLabel")}</span>
          <fieldset className="editor-fieldset">
            <legend className="sr-only">{t("siteEditor.visibilityLabel")}</legend>
            <div className="site-editor-visibility">
              <label className="site-editor-option" title={t("siteEditor.publicTitle")}>
                <input
                  className="sr-only"
                  type="radio"
                  name={visibilityName}
                  value="public"
                  checked={draft.isPublic}
                  disabled={busy}
                  onChange={() => set("isPublic", true)}
                />
                <span className="site-editor-option-body"><Globe aria-hidden="true" />{t("siteEditor.publicLabel")}</span>
              </label>
              <label className="site-editor-option is-private" title={t("siteEditor.privateTitle")}>
                <input
                  className="sr-only"
                  type="radio"
                  name={visibilityName}
                  value="private"
                  checked={!draft.isPublic}
                  disabled={busy}
                  onChange={() => set("isPublic", false)}
                />
                <span className="site-editor-option-body"><Lock aria-hidden="true" />{t("siteEditor.privateLabel")}</span>
              </label>
            </div>
          </fieldset>
        </div>
      </div>
      <p className={`editor-note${group && !group.isPublic && draft.isPublic ? " is-warn" : ""}`}>
        {group && !group.isPublic && draft.isPublic
          ? t("siteEditor.notePrivateGroupOverride")
          : draft.isPublic ? t("siteEditor.notePublic") : t("siteEditor.notePrivate")}
      </p>
      {errorText && <div className="form-error" role="alert">{errorText}</div>}
    </Overlay>
  );
}
