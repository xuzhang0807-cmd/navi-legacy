import { useEffect, useId, useLayoutEffect, useMemo, useState, type ChangeEvent } from "react";
import {
  Check, Database, Download, Eye, EyeOff, Globe, ImageOff, ImageUp, LogIn, LogOut,
  Monitor, Moon, Palette, Pencil, RotateCcw, Save, ShieldCheck, Sparkles, Sun, Trash2, Upload, User,
} from "lucide-react";
import { blogStartUrl } from "@/features/auth/api";
import { useSession } from "@/features/auth/SessionProvider";
import { exportNavigation, importNavigation, notifyNavigationChanged } from "@/features/navigation/api";
import { EngineLogo } from "@/features/search/EngineLogo";
import { SEARCH_ENGINES } from "@/features/search/engines";
import { useSearchEngine } from "@/features/search/useSearchEngine";
import { isUnauthorized, localizeError } from "@/shared/api/http";
import {
  BACKGROUND_PRESETS, backgroundPresetBySrc, resolveActiveBackground, useBackgroundPreference,
  type BackgroundPresetId,
} from "@/shared/config/backgrounds";
import { DEFAULT_FAVICON_URL, DEFAULT_SITE_CONFIG, SITE_CONFIG_LIMITS, type SiteConfig, type SiteConfigPatch } from "@/shared/config/site";
import { useSiteConfig } from "@/shared/config/SiteConfigProvider";
import { useI18n, type Locale, type MessageKey, type Translator } from "@/shared/i18n";
import { isImageIcon, normalizeIconInput, normalizeWebsiteUrl } from "@/shared/lib/site-icons";
import { useTheme, type ThemePreference } from "@/shared/theme/ThemeProvider";
import { Overlay } from "@/shared/ui/Overlay";
import { useToast } from "@/shared/ui/Toast";
import { loginReturnTo } from "@/features/auth/urls";
import { SessionCheck } from "@/features/auth/SessionCheck";
import { changedFields } from "@/shared/config/changed-fields";
import {
  BACKUP_IMPORT_BYTES, createBackupSelection,
  type BackupSelectionErrorCode, type PendingImport,
} from "./backup-selection";
import "./profile-settings.css";

type SettingsTab = "preferences" | "site" | "backup";

type Props = {
  initialTab?: SettingsTab;
  onClose: () => void;
};

type SiteDraft = {
  siteName: string;
  siteTitle: string;
  siteDescription: string;
  siteIcon: string;
  blogUrl: string;
  defaultTheme: ThemePreference;
  backgroundImage: string;
  backgroundOpacity: number;
};

type SettingsError =
  | { kind: "key"; key: MessageKey }
  | { kind: "max"; key: "settings.errSiteNameTooLong" | "settings.errSiteTitleTooLong" | "settings.errSiteDescTooLong"; max: number }
  | { kind: "reason"; reason: unknown; fallback: MessageKey };

const ICON_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/x-icon", "image/vnd.microsoft.icon"];
const ICON_MAX_BYTES = 256 * 1024;

const THEME_OPTIONS: ReadonlyArray<{
  value: ThemePreference;
  labelKey: "settings.themeSystemLabel" | "settings.themeLightLabel" | "settings.themeDarkLabel";
  hintKey: "settings.themeSystemHint" | "settings.themeLightHint" | "settings.themeDarkHint";
  icon: typeof Monitor;
}> = [
  { value: "system", labelKey: "settings.themeSystemLabel", hintKey: "settings.themeSystemHint", icon: Monitor },
  { value: "light", labelKey: "settings.themeLightLabel", hintKey: "settings.themeLightHint", icon: Sun },
  { value: "dark", labelKey: "settings.themeDarkLabel", hintKey: "settings.themeDarkHint", icon: Moon },
];

const BACKUP_ERROR_KEYS: Record<BackupSelectionErrorCode, MessageKey> = {
  "too-large": "backup.errTooLarge",
  "invalid-format": "backup.errInvalidFormat",
  "parse-failed": "backup.errParseFailed",
};

function presetLabel(t: Translator, id: BackgroundPresetId): string {
  return t(`settings.bgPreset.${id}.label`);
}

function presetCaption(t: Translator, id: BackgroundPresetId): string {
  return t(`settings.bgPreset.${id}.caption`);
}

export function userInitials(name: string, fallback = "用"): string {
  const letters = [...name.trim()];
  if (!letters.length) return fallback;
  return /^[a-z]/i.test(letters[0]) ? letters.slice(0, 2).join("").toUpperCase() : letters[0];
}

function toDraft(config: SiteConfig): SiteDraft {
  return {
    siteName: config.siteName,
    siteTitle: config.siteTitle,
    siteDescription: config.siteDescription,
    siteIcon: config.siteIcon ?? "",
    blogUrl: config.blogUrl ?? "",
    defaultTheme: config.defaultTheme,
    backgroundImage: config.backgroundImage ?? "",
    backgroundOpacity: config.backgroundOpacity,
  };
}

class ImageReadError extends Error {
  readonly code: "ICON_FORMAT_INVALID" | "IMAGE_READ_FAILED";
  constructor(code: "ICON_FORMAT_INVALID" | "IMAGE_READ_FAILED") {
    super(code);
    this.code = code;
  }
}

function readImageDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!ICON_TYPES.includes(file.type) || file.size > ICON_MAX_BYTES) {
      reject(new ImageReadError("ICON_FORMAT_INVALID"));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new ImageReadError("IMAGE_READ_FAILED"));
    };
    reader.onerror = () => reject(new ImageReadError("IMAGE_READ_FAILED"));
    reader.readAsDataURL(file);
  });
}

function sameDraft(a: SiteDraft, b: SiteDraft): boolean {
  return a.siteName === b.siteName
    && a.siteTitle === b.siteTitle
    && a.siteDescription === b.siteDescription
    && a.siteIcon === b.siteIcon
    && a.blogUrl === b.blogUrl
    && a.defaultTheme === b.defaultTheme
    && a.backgroundImage === b.backgroundImage
    && Math.round(a.backgroundOpacity * 100) === Math.round(b.backgroundOpacity * 100);
}

function renderSettingsError(error: SettingsError | null, locale: Locale, t: Translator): string {
  if (!error) return "";
  if (error.kind === "key") return t(error.key as never);
  if (error.kind === "max") return t(error.key, error.max);
  return localizeError(locale, error.reason, error.fallback);
}

/** 个人与站点配置弹窗：身份登录/切换、本机外观偏好、站点品牌与图标、数据备份。 */
export function ProfileSettingsDialog({ initialTab = "preferences", onClose }: Props) {
  const { locale, t } = useI18n();
  const toast = useToast();
  const {
    session, status, refresh, isAuthenticated, isOwner, canEnableEdit, previewAsGuest,
    setPreviewAsGuest, startBlogAuth, enableEdit, logout, handleUnauthorized,
  } = useSession();
  const { siteConfig, loaded, loadFailed, refreshSiteConfig, saveSiteConfig } = useSiteConfig();
  const { theme, preference, setPreference } = useTheme();
  const { mode: localBgMode, setMode: setLocalBgMode, opacity: localBgOpacity, setOpacity: setLocalBgOpacity } = useBackgroundPreference();
  const [engineId, setEngineId] = useSearchEngine();

  const activeBg = resolveActiveBackground(localBgMode, localBgOpacity, siteConfig.backgroundImage, siteConfig.backgroundOpacity);
  const siteBgPreset = backgroundPresetBySrc(siteConfig.backgroundImage);

  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [draft, setDraft] = useState<SiteDraft>(() => toDraft(siteConfig));
  const [iconBroken, setIconBroken] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [errorState, setErrorState] = useState<SettingsError | null>(null);
  const [logoutFailed, setLogoutFailed] = useState(false);
  const [exportNoticeKey, setExportNoticeKey] = useState<null | "backup.exportedReady" | "backup.exportedTooLarge">(null);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const selectBackup = useMemo(() => createBackupSelection((pending, _message, errorCode) => {
    setPendingImport(pending);
    setErrorState(errorCode ? { kind: "key", key: BACKUP_ERROR_KEYS[errorCode] } : null);
  }), []);

  useEffect(() => {
    if (!isOwner) {
      void selectBackup();
      setExportNoticeKey(null);
    }
  }, [isOwner, selectBackup]);

  const siteFormId = useId();
  const iconInputId = useId();
  const bgInputId = useId();
  const opacityInputId = useId();
  const localBgOpacityId = useId();

  useLayoutEffect(() => {
    setDraft(toDraft(siteConfig));
  }, [siteConfig]);

  useEffect(() => {
    setIconBroken(false);
  }, [draft.siteIcon]);

  useEffect(() => {
    if (!isOwner && tab === "backup") setTab("preferences");
  }, [isOwner, tab]);

  const savedDraft = useMemo(() => toDraft(siteConfig), [siteConfig]);
  const isDirty = useMemo(() => !sameDraft(draft, savedDraft), [draft, savedDraft]);

  const returnTo = loginReturnTo(new URL(window.location.href));
  const startHref = blogStartUrl(returnTo);
  const accountName = session?.user?.name || (isOwner ? t("role.owner") : t("role.member"));
  const roleLabel = isOwner ? t("role.owner") : t("role.member");
  const loginMethodLabel = session?.user?.method === "blog" ? t("settings.loginMethodBlog") : t("settings.loginMethodPassword");

  const updateField = <K extends keyof SiteDraft>(key: K, value: SiteDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setErrorState(null);
  };

  let previewIcon: string | null = null;
  try {
    previewIcon = normalizeIconInput(draft.siteIcon) || null;
  } catch {
    previewIcon = null;
  }
  const previewIsImage = previewIcon ? isImageIcon(previewIcon) : false;

  async function handleBlogLogin() {
    setErrorState(null);
    setAuthBusy(true);
    try {
      await startBlogAuth();
    } catch (reason) {
      setErrorState({ kind: "reason", reason, fallback: "auth.loginFailedFallback" });
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleEnableEdit() {
    setErrorState(null);
    setAuthBusy(true);
    try {
      await enableEdit();
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    setAuthBusy(true);
    try {
      if (await logout()) onClose();
      else setLogoutFailed(true);
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleIconUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    try {
      const dataUrl = await readImageDataUrl(file);
      updateField("siteIcon", dataUrl);
    } catch (reason) {
      if (reason instanceof ImageReadError && reason.code === "IMAGE_READ_FAILED") {
        setErrorState({ kind: "key", key: "settings.errImageReadFailed" });
      } else {
        setErrorState({ kind: "key", key: "settings.errImageUploadType" });
      }
    }
  }

  async function handleBackgroundUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    try {
      const dataUrl = await readImageDataUrl(file);
      updateField("backgroundImage", dataUrl);
    } catch (reason) {
      if (reason instanceof ImageReadError && reason.code === "IMAGE_READ_FAILED") {
        setErrorState({ kind: "key", key: "settings.errImageReadFailed" });
      } else {
        setErrorState({ kind: "key", key: "settings.errImageUploadType" });
      }
    }
  }

  function validateSiteDraft(): SiteConfigPatch | null {
    const siteName = draft.siteName.trim();
    if (!siteName) { setErrorState({ kind: "key", key: "settings.errSiteNameRequired" }); return null; }
    if ([...siteName].length > SITE_CONFIG_LIMITS.siteName) {
      setErrorState({ kind: "max", key: "settings.errSiteNameTooLong", max: SITE_CONFIG_LIMITS.siteName });
      return null;
    }
    const siteTitle = draft.siteTitle.trim();
    if (!siteTitle) { setErrorState({ kind: "key", key: "settings.errSiteTitleRequired" }); return null; }
    if ([...siteTitle].length > SITE_CONFIG_LIMITS.siteTitle) {
      setErrorState({ kind: "max", key: "settings.errSiteTitleTooLong", max: SITE_CONFIG_LIMITS.siteTitle });
      return null;
    }
    const siteDescription = draft.siteDescription.trim();
    if ([...siteDescription].length > SITE_CONFIG_LIMITS.siteDescription) {
      setErrorState({ kind: "max", key: "settings.errSiteDescTooLong", max: SITE_CONFIG_LIMITS.siteDescription });
      return null;
    }
    let siteIcon: string | null = null;
    try {
      siteIcon = normalizeIconInput(draft.siteIcon) || null;
    } catch (reason) {
      setErrorState({ kind: "reason", reason, fallback: "apiError.ICON_FORMAT_INVALID" });
      return null;
    }
    let blogUrl: string | null = null;
    if (draft.blogUrl.trim()) {
      try {
        blogUrl = normalizeWebsiteUrl(draft.blogUrl);
      } catch (reason) {
        setErrorState({ kind: "reason", reason, fallback: "apiError.URL_INVALID" });
        return null;
      }
    }
    let backgroundImage: string | null = null;
    if (draft.backgroundImage.trim()) {
      try {
        const normalized = normalizeIconInput(draft.backgroundImage);
        if (!normalized || !isImageIcon(normalized)) {
          setErrorState({ kind: "key", key: "settings.errSiteBgFormat" });
          return null;
        }
        backgroundImage = normalized;
      } catch (reason) {
        const code = reason && typeof reason === "object" && "code" in reason ? (reason as { code?: unknown }).code : null;
        setErrorState({
          kind: "key",
          key: code === "ICON_TOO_LARGE" ? "apiError.BACKGROUND_IMAGE_TOO_LARGE" : "apiError.BACKGROUND_IMAGE_INVALID",
        });
        return null;
      }
    }
    return {
      siteName,
      siteTitle,
      siteDescription,
      siteIcon,
      blogUrl,
      defaultTheme: draft.defaultTheme,
      backgroundImage,
      backgroundOpacity: Math.round(Math.min(1, Math.max(0, draft.backgroundOpacity)) * 100) / 100,
    };
  }

  async function saveSite() {
    if (!isOwner || !loaded || !isDirty) return;
    const patch = validateSiteDraft();
    if (!patch) return;
    setSaveBusy(true);
    setErrorState(null);
    try {
      const edits = changedFields(draft, savedDraft);
      await saveSiteConfig(Object.fromEntries(Object.entries(patch).filter(([key]) => Object.hasOwn(edits, key))));
      toast(t("settings.toastSiteSaved"));
    } catch (reason) {
      if (isUnauthorized(reason)) {
        handleUnauthorized();
        onClose();
        return;
      }
      setErrorState({ kind: "reason", reason, fallback: "settings.errSiteSaveFailed" });
    } finally {
      setSaveBusy(false);
    }
  }

  function resetSiteDraftToDefault() {
    setDraft(toDraft(DEFAULT_SITE_CONFIG));
    setErrorState(null);
  }

  async function handleExportBackup() {
    setBackupBusy(true);
    setErrorState(null);
    try {
      const data = await exportNavigation();
      const blob = new Blob([JSON.stringify(data)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `navi-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setExportNoticeKey(blob.size > BACKUP_IMPORT_BYTES ? "backup.exportedTooLarge" : "backup.exportedReady");
    } catch (reason) {
      if (isUnauthorized(reason)) { handleUnauthorized(); onClose(); return; }
      setErrorState({ kind: "reason", reason, fallback: "backup.exportFailed" });
    } finally {
      setBackupBusy(false);
    }
  }

  function handleSelectImportFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    void selectBackup(file);
  }

  async function confirmImportBackup() {
    if (!pendingImport) return;
    setBackupBusy(true);
    setErrorState(null);
    try {
      const result = await importNavigation(pendingImport.payload);
      setPendingImport(null);
      notifyNavigationChanged();
      toast(t("backup.importSuccess", result.groups, result.sites));
    } catch (reason) {
      if (isUnauthorized(reason)) { handleUnauthorized(); onClose(); return; }
      setErrorState({ kind: "reason", reason, fallback: "backup.importFailed" });
    } finally {
      setBackupBusy(false);
    }
  }

  const errorText = renderSettingsError(errorState, locale, t);
  const siteBgSummary = siteBgPreset
    ? presetLabel(t, siteBgPreset.id)
    : siteConfig.backgroundImage ? t("settings.bgCustomImage") : t("settings.bgAmbientOnly");

  const footer = (requestClose: () => void) => tab === "site" && isOwner && loaded ? (
    <>
      <button className="btn" type="button" disabled={saveBusy} onClick={resetSiteDraftToDefault}>
        <RotateCcw aria-hidden="true" />{t("settings.resetDefault")}
      </button>
      <div className="overlay-foot-actions">
        <button className="btn" type="button" onClick={requestClose}>{t("common.close")}</button>
        <button className="btn-primary" type="submit" form={siteFormId} disabled={!isDirty || saveBusy}>
          <Save aria-hidden="true" />{saveBusy ? t("common.saving") : t("settings.saveConfig")}
        </button>
      </div>
    </>
  ) : (
    <>
      <span className="settings-foot-hint">
        {tab === "preferences"
          ? t("settings.footHintPreferences")
          : tab === "site"
            ? t("settings.footHintSite")
            : t("settings.footHintBackup")}
      </span>
      <div className="overlay-foot-actions">
        <button className="btn-primary" type="button" onClick={requestClose}>{t("common.done")}</button>
      </div>
    </>
  );

  return (
    <Overlay
      size="lg"
      title={t("settings.title")}
      description={t("settings.description")}
      onClose={onClose}
      footer={footer}
      dirty={isOwner && loaded && isDirty}
      busy={authBusy || saveBusy || backupBusy}
    >
      {/* 顶部账号状态条 */}
      <section className="settings-account-card" aria-label={t("settings.accountStatusAria")}>
        {isAuthenticated ? (
          <>
            <div className="settings-account-info">
              <span className="account-avatar is-lg" aria-hidden="true">{userInitials(accountName, t("role.fallbackInitial"))}</span>
              <div className="settings-account-meta">
                <div className="settings-account-heading">
                  <strong>{accountName}</strong>
                  <span className={`settings-role-chip${isOwner ? " is-owner" : ""}`}>
                    {isOwner && <ShieldCheck aria-hidden="true" />}
                    {roleLabel}
                  </span>
                </div>
                <small>
                  {loginMethodLabel}
                  {canEnableEdit ? (locale === "zh" ? `。${t("settings.editNeedsManage")}` : `. ${t("settings.editNeedsManage")}`) : ""}
                </small>
              </div>
            </div>
            <div className="settings-account-actions">
              {canEnableEdit && (
                <button className="btn-primary is-compact" type="button" disabled={authBusy} onClick={() => void handleEnableEdit()}>
                  <Pencil aria-hidden="true" />{t("header.enableEditing")}
                </button>
              )}
              <button
                className="btn is-compact"
                type="button"
                aria-pressed={previewAsGuest}
                onClick={() => setPreviewAsGuest(!previewAsGuest)}
              >
                {previewAsGuest ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                {previewAsGuest ? t("settings.exitPreview") : t("settings.guestPreview")}
              </button>
              <button className="btn is-compact" type="button" disabled={authBusy} onClick={() => void handleLogout()}>
                <LogOut aria-hidden="true" />{logoutFailed ? t("settings.retrySignOut") : t("settings.signOut")}
              </button>
            </div>
          </>
        ) : status !== "ready" ? <SessionCheck status={status} retry={refresh} /> : (
          <>
            <div className="settings-account-info">
              <span className="settings-guest-avatar" aria-hidden="true"><User /></span>
              <div className="settings-account-meta">
                <strong>{t("settings.guestMode")}</strong>
                <small>{session?.loginMethods.blog ? t("settings.guestBlogHint") : t("settings.guestUnconfiguredHint")}</small>
              </div>
            </div>
            {session?.loginMethods.blog && (
              <div className="settings-account-actions">
                <button className="btn-primary is-compact" type="button" disabled={authBusy} onClick={() => void handleBlogLogin()}>
                  <LogIn aria-hidden="true" />{authBusy ? t("settings.redirecting") : t("settings.signInWithBlog")}
                </button>
                <a
                  className="settings-register-link"
                  href={startHref}
                  onClick={(event) => {
                    event.preventDefault();
                    if (!authBusy) void handleBlogLogin();
                  }}
                >
                  {t("settings.inviteRegister")}
                </a>
              </div>
            )}
          </>
        )}
        {logoutFailed && <div role="alert" className="form-error">
          {t("settings.logoutFailed")}
          {!isAuthenticated && <button className="btn" disabled={authBusy} onClick={() => void handleLogout()}>{t("settings.retrySignOut")}</button>}
        </div>}
      </section>

      {/* 顶部选项切换 */}
      <div className="settings-tabs" role="tablist" aria-label={t("settings.tabsAria")} onKeyDown={(event) => {
        const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
        const current = tabs.indexOf(event.target as HTMLButtonElement);
        let next;
        switch (event.key) {
          case "ArrowLeft": next = (current + tabs.length - 1) % tabs.length; break;
          case "ArrowRight": next = (current + 1) % tabs.length; break;
          case "Home": next = 0; break;
          case "End": next = tabs.length - 1; break;
          default: return;
        }
        event.preventDefault();
        tabs[next].focus();
        tabs[next].click();
      }}>
        <button
          type="button"
          role="tab"
          data-autofocus
          id={`${siteFormId}-tab-preferences`}
          aria-controls={`${siteFormId}-panel-preferences`}
          tabIndex={tab === "preferences" ? 0 : -1}
          aria-selected={tab === "preferences"}
          className={`settings-tab${tab === "preferences" ? " is-active" : ""}`}
          onClick={() => { setTab("preferences"); setErrorState(null); }}
        >
          <Palette aria-hidden="true" />{t("settings.tabPreferences")}
        </button>
        <button
          type="button"
          role="tab"
          id={`${siteFormId}-tab-site`}
          aria-controls={`${siteFormId}-panel-site`}
          tabIndex={tab === "site" ? 0 : -1}
          aria-selected={tab === "site"}
          className={`settings-tab${tab === "site" ? " is-active" : ""}`}
          onClick={() => { setTab("site"); setErrorState(null); }}
        >
          <Globe aria-hidden="true" />{t("settings.tabSite")}
          {isDirty && isOwner && (
            <>
              <span className="settings-tab-dot" aria-hidden="true" />
              <span className="sr-only">{t("settings.unsavedSrOnly")}</span>
            </>
          )}
        </button>
        {isOwner && (
          <button
            type="button"
            role="tab"
            id={`${siteFormId}-tab-backup`}
            aria-controls={`${siteFormId}-panel-backup`}
            tabIndex={tab === "backup" ? 0 : -1}
            aria-selected={tab === "backup"}
            className={`settings-tab${tab === "backup" ? " is-active" : ""}`}
            onClick={() => { setTab("backup"); setErrorState(null); }}
          >
            <Database aria-hidden="true" />{t("settings.tabBackup")}
          </button>
        )}
      </div>

      {/* Tab 1: 外观与偏好 */}
      <div role="tabpanel" id={`${siteFormId}-panel-preferences`} aria-labelledby={`${siteFormId}-tab-preferences`} hidden={tab !== "preferences"}>
        {tab === "preferences" && (
          <div className="settings-panel">
            <div className="field">
              <span className="field-label">
                {t("settings.themeLabel")}
                <span className="field-hint">
                  {preference === "system"
                    ? t("settings.themeActive", theme === "dark" ? t("settings.themeDarkShort") : t("settings.themeLightShort"))
                    : t("settings.themeLocalOnly")}
                </span>
              </span>
              <div className="settings-theme-grid" role="radiogroup" aria-label={t("settings.themeLabel")}>
                {THEME_OPTIONS.map((option) => {
                  const Icon = option.icon;
                  const active = preference === option.value;
                  return (
                    <label key={option.value} className={`settings-choice-card${active ? " is-active" : ""}`}>
                      <input type="radio" className="sr-only" name={`${siteFormId}-theme`} checked={active} onChange={() => setPreference(option.value)} />
                      <Icon aria-hidden="true" />
                      <strong>{t(option.labelKey)}</strong>
                      <small>{t(option.hintKey)}</small>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="field">
              <span className="field-label">
                {t("settings.bgLabel")}
                <span className="field-hint">
                  {localBgMode === "site"
                    ? t("settings.bgFollowSiteHint", siteBgSummary)
                    : localBgMode === "none" ? t("settings.bgAmbientLocalHint") : t("settings.bgLocalHint")}
                </span>
              </span>
              <div className="settings-bg-gallery" role="radiogroup" aria-label={t("settings.bgLabel")}>
                {BACKGROUND_PRESETS.map((preset) => {
                  const active = localBgMode === preset.id;
                  return (
                    <label key={preset.id} className={`settings-bg-card${active ? " is-active" : ""}`}>
                      <input type="radio" className="sr-only" name={`${siteFormId}-local-background`} checked={active} onChange={() => setLocalBgMode(preset.id)} />
                      <span className="settings-bg-thumb">
                        <img src={preset.src} alt="" loading="lazy" />
                        {active && <span className="settings-bg-check" aria-hidden="true"><Check /></span>}
                      </span>
                      <span className="settings-bg-meta">
                        <strong>{presetLabel(t, preset.id)}</strong>
                        <small>{presetCaption(t, preset.id)}</small>
                      </span>
                    </label>
                  );
                })}
              </div>
              <div className="settings-bg-quick-modes" role="group" aria-label={t("settings.bgOtherOptionsAria")}>
                <button
                  type="button"
                  className={`settings-pill-btn${localBgMode === "site" ? " is-active" : ""}`}
                  aria-pressed={localBgMode === "site"}
                  onClick={() => { setLocalBgMode("site"); setLocalBgOpacity(null); }}
                >
                  <Sparkles aria-hidden="true" />{t("settings.bgFollowSite")}
                </button>
                <button
                  type="button"
                  className={`settings-pill-btn${localBgMode === "none" ? " is-active" : ""}`}
                  aria-pressed={localBgMode === "none"}
                  onClick={() => setLocalBgMode("none")}
                >
                  <ImageOff aria-hidden="true" />{t("settings.bgNoneOption")}
                </button>
              </div>
              {activeBg.src && (
                <div className="settings-opacity-row">
                  <label htmlFor={localBgOpacityId}>{t("settings.bgBrightness")}</label>
                  <input
                    id={localBgOpacityId}
                    type="range"
                    min={20}
                    max={100}
                    step={2}
                    value={Math.round(activeBg.opacity * 100)}
                    onChange={(event) => setLocalBgOpacity(Number(event.target.value) / 100)}
                  />
                  <span className="count">{Math.round(activeBg.opacity * 100)}%</span>
                </div>
              )}
            </div>

            <div className="field">
              <span className="field-label">
                {t("settings.searchEngineLabel")}
                <span className="field-hint">{t("settings.searchEngineHint")}</span>
              </span>
              <div className="settings-segmented" role="radiogroup" aria-label={t("settings.searchEngineLabel")}>
                {SEARCH_ENGINES.map((engine) => (
                  <label key={engine.id}>
                    <input type="radio" className="sr-only" name={`${siteFormId}-search`} checked={engineId === engine.id} onChange={() => setEngineId(engine.id)} />
                    <EngineLogo id={engine.id} className="settings-engine-logo" />
                    <span>{engine.name}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Tab 2: 站点配置 */}
      <div role="tabpanel" id={`${siteFormId}-panel-site`} aria-labelledby={`${siteFormId}-tab-site`} hidden={tab !== "site"}>
        {tab === "site" && (
          !loaded ? <div role="status">
            {loadFailed
              ? <>{t("settings.siteLoadFailed")} <button type="button" className="btn" onClick={() => void refreshSiteConfig()}>{t("settings.siteReload")}</button></>
              : t("settings.siteLoading")}
          </div> : <form
            id={siteFormId}
            className="settings-panel"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (isOwner) void saveSite();
            }}
          >
            {!isOwner && (
              <div className="settings-notice">
                <span>
                  {!isAuthenticated
                    ? t("settings.siteNoticeGuest")
                    : canEnableEdit
                      ? t("settings.siteNoticeViewerUpgrade")
                      : t("settings.siteNoticeReadOnly")}
                </span>
                {!isAuthenticated && session?.loginMethods.blog && (
                  <button className="btn is-compact" type="button" disabled={authBusy} onClick={() => void handleBlogLogin()}>
                    <LogIn aria-hidden="true" />{t("settings.goSignIn")}
                  </button>
                )}
                {canEnableEdit && (
                  <button className="btn is-compact" type="button" disabled={authBusy} onClick={() => void handleEnableEdit()}>
                    <Pencil aria-hidden="true" />{t("header.enableEditing")}
                  </button>
                )}
              </div>
            )}

            <div className="settings-grid-2">
              <label className="field">
                <span className="field-label">{t("settings.siteNameLabel")}<span className="field-required" aria-hidden="true">*</span></span>
                <input
                  className="input"
                  required
                  disabled={!isOwner || saveBusy}
                  maxLength={SITE_CONFIG_LIMITS.siteName}
                  value={draft.siteName}
                  placeholder={t("settings.siteNamePlaceholder")}
                  onChange={(event) => updateField("siteName", event.target.value)}
                />
              </label>
              <label className="field">
                <span className="field-label">{t("settings.siteTitleLabel")}<span className="field-required" aria-hidden="true">*</span></span>
                <input
                  className="input"
                  required
                  disabled={!isOwner || saveBusy}
                  maxLength={SITE_CONFIG_LIMITS.siteTitle}
                  value={draft.siteTitle}
                  placeholder={t("settings.siteTitlePlaceholder")}
                  onChange={(event) => updateField("siteTitle", event.target.value)}
                />
              </label>
            </div>

            <div className="field">
              <label className="field-label" htmlFor={iconInputId}>
                {t("settings.siteIconLabel")}
                <span className="field-hint">{t("settings.siteIconHint")}</span>
              </label>
              <div className="settings-icon-row">
                <span className="settings-icon-preview" title={t("settings.siteIconPreviewTitle")}>
                  {previewIcon && !previewIsImage ? (
                    <span className="settings-icon-text">{previewIcon}</span>
                  ) : (
                    <img
                      src={previewIcon && previewIsImage && !iconBroken ? previewIcon : DEFAULT_FAVICON_URL}
                      alt=""
                      referrerPolicy="no-referrer"
                      onError={() => setIconBroken(true)}
                    />
                  )}
                </span>
                <div className="settings-icon-input">
                  <input
                    id={iconInputId}
                    className="input"
                    disabled={!isOwner || saveBusy}
                    value={draft.siteIcon}
                    autoComplete="off"
                    placeholder={t("settings.siteIconPlaceholder")}
                    onChange={(event) => updateField("siteIcon", event.target.value)}
                  />
                  {isOwner && (
                    <>
                      <label className="settings-input-btn settings-upload-btn" title={t("settings.siteIconUploadTitle")}>
                        <ImageUp aria-hidden="true" />
                        <input type="file" accept={ICON_TYPES.join(",")} disabled={saveBusy} aria-label={t("settings.siteIconUploadAria")} onChange={(event) => void handleIconUpload(event)} />
                      </label>
                      {draft.siteIcon && (
                        <button
                          className="settings-input-btn settings-clear-btn"
                          type="button"
                          disabled={saveBusy}
                          aria-label={t("settings.siteIconResetAria")}
                          title={t("settings.siteIconResetTitle")}
                          onClick={() => updateField("siteIcon", "")}
                        >
                          <RotateCcw aria-hidden="true" />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>

            <label className="field">
              <span className="field-label">
                {t("settings.siteDescLabel")}
                <span className="field-hint">{t("settings.siteDescHint")}</span>
              </span>
              <textarea
                className="textarea"
                rows={2}
                disabled={!isOwner || saveBusy}
                maxLength={SITE_CONFIG_LIMITS.siteDescription}
                value={draft.siteDescription}
                placeholder={t("settings.siteDescPlaceholder")}
                onChange={(event) => updateField("siteDescription", event.target.value)}
              />
            </label>

            <div className="settings-grid-2">
              <label className="field">
                <span className="field-label">
                  {t("settings.blogUrlLabel")}
                  <span className="field-hint">{t("settings.blogUrlHint")}</span>
                </span>
                <input
                  className="input"
                  type="url"
                  inputMode="url"
                  disabled={!isOwner || saveBusy}
                  value={draft.blogUrl}
                  placeholder="https://zxublog.com"
                  onChange={(event) => updateField("blogUrl", event.target.value)}
                />
              </label>

              <div className="field">
                <span className="field-label">
                  {t("settings.defaultThemeLabel")}
                  <span className="field-hint">{t("settings.defaultThemeHint")}</span>
                </span>
                <div className="settings-segmented is-compact" role="radiogroup" aria-label={t("settings.defaultThemeLabel")}>
                  {(["system", "light", "dark"] as const).map((mode) => (
                    <label key={mode}>
                      <input type="radio" className="sr-only" name={`${siteFormId}-default-theme`} checked={draft.defaultTheme === mode} disabled={!isOwner || saveBusy} onChange={() => updateField("defaultTheme", mode)} />
                      {mode === "system" ? t("settings.themeSystemShort") : mode === "light" ? t("settings.themeLightShort") : t("settings.themeDarkShort")}
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor={bgInputId}>
                {t("settings.defaultBgLabel")}
                <span className="field-hint">{t("settings.defaultBgHint")}</span>
              </label>
              <div className="settings-bg-presets-inline" role="group" aria-label={t("settings.defaultBgPresetsAria")}>
                <button
                  type="button"
                  disabled={!isOwner || saveBusy}
                  className={`settings-pill-btn${!draft.backgroundImage.trim() ? " is-active" : ""}`}
                  onClick={() => updateField("backgroundImage", "")}
                >
                  {t("settings.defaultBgNone")}
                </button>
                {BACKGROUND_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={!isOwner || saveBusy}
                    className={`settings-pill-btn${draft.backgroundImage.trim() === preset.src ? " is-active" : ""}`}
                    onClick={() => {
                      updateField("backgroundImage", preset.src);
                      if (draft.backgroundOpacity < 0.35) updateField("backgroundOpacity", preset.recommendedOpacity);
                    }}
                  >
                    {presetLabel(t, preset.id)}
                  </button>
                ))}
              </div>
              <div className="settings-icon-input">
                <input
                  id={bgInputId}
                  className="input"
                  disabled={!isOwner || saveBusy}
                  value={draft.backgroundImage}
                  autoComplete="off"
                  placeholder={t("settings.defaultBgPlaceholder")}
                  onChange={(event) => updateField("backgroundImage", event.target.value)}
                />
                {isOwner && (
                  <>
                    <label className="settings-input-btn settings-upload-btn" title={t("settings.defaultBgUploadTitle")}>
                      <ImageUp aria-hidden="true" />
                      <input type="file" accept={ICON_TYPES.join(",")} disabled={saveBusy} aria-label={t("settings.defaultBgUploadAria")} onChange={(event) => void handleBackgroundUpload(event)} />
                    </label>
                    {draft.backgroundImage && (
                      <button
                        className="settings-input-btn settings-clear-btn"
                        type="button"
                        disabled={saveBusy}
                        aria-label={t("settings.defaultBgClearAria")}
                        title={t("settings.defaultBgClearTitle")}
                        onClick={() => updateField("backgroundImage", "")}
                      >
                        <Trash2 aria-hidden="true" />
                      </button>
                    )}
                  </>
                )}
              </div>
              {draft.backgroundImage.trim() && (
                <div className="settings-opacity-row">
                  <label htmlFor={opacityInputId}>{t("settings.defaultBgBrightness")}</label>
                  <input
                    id={opacityInputId}
                    type="range"
                    min={20}
                    max={100}
                    step={2}
                    disabled={!isOwner || saveBusy}
                    value={Math.round(draft.backgroundOpacity * 100)}
                    onChange={(event) => updateField("backgroundOpacity", Number(event.target.value) / 100)}
                  />
                  <span className="count">{Math.round(draft.backgroundOpacity * 100)}%</span>
                </div>
              )}
            </div>
          </form>
        )}
      </div>

      {/* Tab 3: 数据备份 */}
      {isOwner && (
        <div role="tabpanel" id={`${siteFormId}-panel-backup`} aria-labelledby={`${siteFormId}-tab-backup`} hidden={tab !== "backup"}>
          {tab === "backup" && isOwner && (
            <div className="settings-panel">
              <div className="settings-backup-card">
                <div>
                  <strong>{t("backup.exportTitle")}</strong>
                  <p>{t("backup.exportDesc")}</p>
                </div>
                <button className="btn" type="button" disabled={backupBusy} onClick={() => void handleExportBackup()}>
                  <Download aria-hidden="true" />{t("backup.exportButton")}
                </button>
              </div>

              {exportNoticeKey && <p role="status">{t(exportNoticeKey)}</p>}
              <div className="settings-backup-card is-stack">
                <div className="settings-backup-head">
                  <div>
                    <strong>{t("backup.importTitle")}</strong>
                    <p>{t("backup.importDesc")}</p>
                  </div>
                  <label className={`btn settings-file-btn${backupBusy ? " is-disabled" : ""}`}>
                    <Upload aria-hidden="true" />{t("backup.chooseFile")}
                    <input type="file" accept="application/json,.json" disabled={backupBusy} onChange={(event) => void handleSelectImportFile(event)} />
                  </label>
                </div>

                {pendingImport && (
                  <div className="settings-import-confirm">
                    <p>
                      {t("backup.importConfirm", pendingImport.fileName, pendingImport.groups, pendingImport.sites, pendingImport.favorites, pendingImport.exportDate)}
                    </p>
                    <div className="settings-import-actions">
                      <button className="btn is-compact" type="button" disabled={backupBusy} onClick={() => setPendingImport(null)}>{t("common.cancel")}</button>
                      <button className="btn-danger is-compact" type="button" disabled={backupBusy} onClick={() => void confirmImportBackup()}>
                        {backupBusy ? t("backup.importing") : t("backup.confirmImport")}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {errorText && <div className="form-error" role="alert">{errorText}</div>}
    </Overlay>
  );
}
