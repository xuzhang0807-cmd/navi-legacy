import { useEffect, useId, useRef, useState } from "react";
import { Globe, Lock, Trash2 } from "lucide-react";
import { isUnauthorized, localizeError } from "@/shared/api/http";
import { useI18n, type Locale, type MessageKey, type Translator } from "@/shared/i18n";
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

type GroupEditorError =
  | { kind: "key"; key: MessageKey }
  | { kind: "max"; max: number }
  | { kind: "reason"; reason: unknown; fallback: MessageKey };

function renderError(error: GroupEditorError | null, locale: Locale, t: Translator): string {
  if (!error) return "";
  if (error.kind === "key") return t(error.key as never);
  if (error.kind === "max") return t("groupEditor.errNameTooLong", error.max);
  return localizeError(locale, error.reason, error.fallback);
}

export function GroupEditor({ group, onClose, onDone, onUnauthorized }: GroupEditorProps) {
  const { locale, t } = useI18n();
  const [initial] = useState<GroupDraft>(() => createInitialGroupDraft(group));
  const [name, setName] = useState(initial.name);
  const [isPublic, setIsPublic] = useState(initial.isPublic);
  const [errorState, setErrorState] = useState<GroupEditorError | null>(null);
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
    const value = name.trim();
    if (!value) { setErrorState({ kind: "key", key: "groupEditor.errNameRequired" }); return; }
    if ([...value].length > LIMITS.groupName) { setErrorState({ kind: "max", max: LIMITS.groupName }); return; }
    void run(
      "save",
      () => (group ? updateGroup(group.id, { name: value, isPublic }) : createGroup({ name: value, isPublic })),
      group ? t("groupEditor.toastSaved") : t("groupEditor.toastCreated"),
    );
  }

  function remove() {
    if (!group || busyRef.current) return;
    if (!confirmDelete) { setConfirmDelete(true); return; }
    void run("delete", () => deleteGroup(group.id), t("groupEditor.toastDeleted", group.name));
  }

  const errorText = renderError(errorState, locale, t);

  const footer = (requestClose: () => void) => (
    <>
      {group && (
        <button className={confirmDelete ? "btn-danger" : "btn"} type="button" disabled={busy} onClick={remove}>
          <Trash2 aria-hidden="true" />
          {pending === "delete"
            ? t("common.deleting")
            : confirmDelete
              ? (siteCount ? t("groupEditor.confirmDeleteWithSites", siteCount) : t("groupEditor.confirmDeleteEmpty"))
              : t("groupEditor.deleteButton")}
        </button>
      )}
      <div className="overlay-foot-actions">
        <button className="btn" type="button" disabled={busy} onClick={requestClose}>{t("common.cancel")}</button>
        <button className="btn-primary" type="submit" disabled={busy}>{pending === "save" ? t("common.saving") : t("common.save")}</button>
      </div>
    </>
  );

  return (
    <Overlay
      title={group ? t("groupEditor.titleEdit") : t("groupEditor.titleCreate")}
      description={t("groupEditor.description")}
      busy={busy}
      dirty={dirty}
      onClose={onClose}
      onSubmit={save}
      footer={footer}
    >
      <label className="field">
        <span className="field-label">{t("groupEditor.nameLabel")}</span>
        <input className="input" data-autofocus disabled={busy} value={name} maxLength={LIMITS.groupName} placeholder={t("groupEditor.namePlaceholder")} onChange={(event) => { setName(event.target.value); setErrorState(null); }} />
      </label>
      <div className="field">
        <span className="field-label" aria-hidden="true">{t("groupEditor.visibilityLabel")}</span>
        <fieldset className="editor-fieldset">
          <legend className="sr-only">{t("groupEditor.visibilityLabel")}</legend>
          <div className="editor-visibility">
            <label className="editor-visibility-option">
              <input
                className="sr-only"
                type="radio"
                name={visibilityName}
                value="public"
                checked={isPublic}
                disabled={busy}
                onChange={() => { setIsPublic(true); setErrorState(null); }}
              />
              <span className="editor-visibility-card">
                <Globe aria-hidden="true" /><strong>{t("siteEditor.publicLabel")}</strong><small>{t("groupEditor.publicHint")}</small>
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
                onChange={() => { setIsPublic(false); setErrorState(null); }}
              />
              <span className="editor-visibility-card">
                <Lock aria-hidden="true" /><strong>{t("siteEditor.privateLabel")}</strong><small>{t("groupEditor.privateHint")}</small>
              </span>
            </label>
          </div>
        </fieldset>
      </div>
      {errorText && <div className="form-error" role="alert">{errorText}</div>}
    </Overlay>
  );
}
