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
import { errorMessage, isUnauthorized } from "@/shared/api/http";
import {
  BACKGROUND_PRESETS, backgroundPresetBySrc, resolveActiveBackground, useBackgroundPreference,
} from "@/shared/config/backgrounds";
import { DEFAULT_FAVICON_URL, DEFAULT_SITE_CONFIG, SITE_CONFIG_LIMITS, type SiteConfig, type SiteConfigPatch } from "@/shared/config/site";
import { useSiteConfig } from "@/shared/config/SiteConfigProvider";
import { isImageIcon, normalizeIconInput, normalizeWebsiteUrl } from "@/shared/lib/site-icons";
import { useTheme, type ThemePreference } from "@/shared/theme/ThemeProvider";
import { Overlay } from "@/shared/ui/Overlay";
import { useToast } from "@/shared/ui/Toast";
import { loginReturnTo } from "@/features/auth/urls";
import { SessionCheck } from "@/features/auth/SessionCheck";
import { changedFields } from "@/shared/config/changed-fields";
import { BACKUP_IMPORT_BYTES, BACKUP_TOO_LARGE, createBackupSelection, type PendingImport } from "./backup-selection";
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

const ICON_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/x-icon", "image/vnd.microsoft.icon"];
const ICON_MAX_BYTES = 256 * 1024;

const THEME_OPTIONS: ReadonlyArray<{ value: ThemePreference; label: string; hint: string; icon: typeof Monitor }> = [
  { value: "system", label: "跟随系统", hint: "随设备或站点默认", icon: Monitor },
  { value: "light", label: "浅色模式", hint: "明亮纸感界面", icon: Sun },
  { value: "dark", label: "深色模式", hint: "低眩光夜间护眼", icon: Moon },
];

export function userInitials(name: string): string {
  const letters = [...name.trim()];
  if (!letters.length) return "用";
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

function readImageDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!ICON_TYPES.includes(file.type) || file.size > ICON_MAX_BYTES) {
      reject(new Error("请选择 PNG、JPEG、GIF、WebP、AVIF 或 ICO 图片，最大 256 KB。"));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("图片读取失败，请重试。"));
    };
    reader.onerror = () => reject(new Error("图片读取失败，请重试。"));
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

/** 个人与站点配置弹窗：身份登录/切换、本机外观偏好、站点品牌与图标、数据备份。 */
export function ProfileSettingsDialog({ initialTab = "preferences", onClose }: Props) {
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
  const [error, setError] = useState("");
  const [logoutFailed, setLogoutFailed] = useState(false);
  const [exportNotice, setExportNotice] = useState("");
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const selectBackup = useMemo(() => createBackupSelection((pending, message) => {
    setPendingImport(pending);
    setError(message);
  }), []);

  useEffect(() => {
    if (!isOwner) {
      void selectBackup();
      setExportNotice("");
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
  const accountName = session?.user?.name || (isOwner ? "站长" : "成员");
  const roleLabel = isOwner ? "站长" : "成员";
  const loginMethodLabel = session?.user?.method === "blog" ? "通过 Xublog 账号登录" : "通过站长密码登录";

  const updateField = <K extends keyof SiteDraft>(key: K, value: SiteDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setError("");
  };

  let previewIcon: string | null = null;
  try {
    previewIcon = normalizeIconInput(draft.siteIcon) || null;
  } catch {
    previewIcon = null;
  }
  const previewIsImage = previewIcon ? isImageIcon(previewIcon) : false;

  async function handleBlogLogin() {
    setError("");
    setAuthBusy(true);
    try {
      await startBlogAuth();
    } catch (reason) {
      setError(errorMessage(reason, "登录失败，请重试。"));
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleEnableEdit() {
    setError("");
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
      setError(errorMessage(reason));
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
      setError(errorMessage(reason));
    }
  }

  function validateSiteDraft(): SiteConfigPatch | null {
    const siteName = draft.siteName.trim();
    if (!siteName) { setError("请填写站点名称。"); return null; }
    if ([...siteName].length > SITE_CONFIG_LIMITS.siteName) {
      setError(`站点名称请控制在 ${SITE_CONFIG_LIMITS.siteName} 个字符以内。`);
      return null;
    }
    const siteTitle = draft.siteTitle.trim();
    if (!siteTitle) { setError("请填写导航页标题。"); return null; }
    if ([...siteTitle].length > SITE_CONFIG_LIMITS.siteTitle) {
      setError(`导航页标题请控制在 ${SITE_CONFIG_LIMITS.siteTitle} 个字符以内。`);
      return null;
    }
    const siteDescription = draft.siteDescription.trim();
    if ([...siteDescription].length > SITE_CONFIG_LIMITS.siteDescription) {
      setError(`站点简介请控制在 ${SITE_CONFIG_LIMITS.siteDescription} 个字符以内。`);
      return null;
    }
    let siteIcon: string | null = null;
    try {
      siteIcon = normalizeIconInput(draft.siteIcon) || null;
    } catch (reason) {
      setError(errorMessage(reason));
      return null;
    }
    let blogUrl: string | null = null;
    if (draft.blogUrl.trim()) {
      try {
        blogUrl = normalizeWebsiteUrl(draft.blogUrl);
      } catch (reason) {
        setError(errorMessage(reason));
        return null;
      }
    }
    let backgroundImage: string | null = null;
    if (draft.backgroundImage.trim()) {
      try {
        const normalized = normalizeIconInput(draft.backgroundImage);
        if (!normalized || !isImageIcon(normalized)) {
          setError("背景图片请填写 http(s):// 图片地址、站内路径或上传图片。");
          return null;
        }
        backgroundImage = normalized;
      } catch (reason) {
        setError(errorMessage(reason).replace(/^图标/, "背景图片"));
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
    setError("");
    try {
      const edits = changedFields(draft, savedDraft);
      await saveSiteConfig(Object.fromEntries(Object.entries(patch).filter(([key]) => Object.hasOwn(edits, key))));
      toast("站点配置已保存");
    } catch (reason) {
      if (isUnauthorized(reason)) {
        handleUnauthorized();
        onClose();
        return;
      }
      setError(errorMessage(reason, "保存站点配置失败，请重试。"));
    } finally {
      setSaveBusy(false);
    }
  }

  function resetSiteDraftToDefault() {
    setDraft(toDraft(DEFAULT_SITE_CONFIG));
    setError("");
  }

  async function handleExportBackup() {
    setBackupBusy(true);
    setError("");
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
      setExportNotice(blob.size > BACKUP_IMPORT_BYTES ? `已导出完整备份。${BACKUP_TOO_LARGE}` : "已导出完整备份，可在网页恢复。");
    } catch (reason) {
      if (isUnauthorized(reason)) { handleUnauthorized(); onClose(); return; }
      setError(errorMessage(reason, "导出备份失败，请重试。"));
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
    setError("");
    try {
      const result = await importNavigation(pendingImport.payload);
      setPendingImport(null);
      notifyNavigationChanged();
      toast(`已导入 ${result.groups} 个分类、${result.sites} 个站点`);
    } catch (reason) {
      if (isUnauthorized(reason)) { handleUnauthorized(); onClose(); return; }
      setError(errorMessage(reason, "导入备份失败，请检查文件格式。"));
    } finally {
      setBackupBusy(false);
    }
  }

  const footer = (requestClose: () => void) => tab === "site" && isOwner && loaded ? (
    <>
      <button className="btn" type="button" disabled={saveBusy} onClick={resetSiteDraftToDefault}>
        <RotateCcw />恢复默认
      </button>
      <div className="overlay-foot-actions">
        <button className="btn" type="button" onClick={requestClose}>关闭</button>
        <button className="btn-primary" type="submit" form={siteFormId} disabled={!isDirty || saveBusy}>
          <Save />{saveBusy ? "正在保存…" : "保存配置"}
        </button>
      </div>
    </>
  ) : (
    <>
      <span className="settings-foot-hint">
        {tab === "preferences" ? "主题、场景背景与搜索引擎偏好自动保存在当前浏览器" : tab === "site" ? "站长登录后可修改并持久化站点配置" : "备份涵盖公开与私密分类、站点及备注"}
      </span>
      <div className="overlay-foot-actions">
        <button className="btn-primary" type="button" onClick={requestClose}>完成</button>
      </div>
    </>
  );

  return (
    <Overlay
      size="lg"
      title="个人与站点配置"
      description="管理登录身份、本机外观偏好、站点名称与图标等全局设置"
      onClose={onClose}
      footer={footer}
      dirty={isOwner && loaded && isDirty}
      busy={authBusy || saveBusy || backupBusy}
    >
      {/* 顶部账号状态条 */}
      <section className="settings-account-card" aria-label="账号状态">
        {isAuthenticated ? (
          <>
            <div className="settings-account-info">
              <span className="account-avatar is-lg" aria-hidden="true">{userInitials(accountName)}</span>
              <div className="settings-account-meta">
                <div className="settings-account-heading">
                  <strong>{accountName}</strong>
                  <span className={`settings-role-chip${isOwner ? " is-owner" : ""}`}>
                    {isOwner && <ShieldCheck aria-hidden="true" />}
                    {roleLabel}
                  </span>
                </div>
                <small>{loginMethodLabel}{canEnableEdit && "。编辑需要管理权限。"}</small>
              </div>
            </div>
            <div className="settings-account-actions">
              {canEnableEdit && (
                <button className="btn-primary is-compact" type="button" disabled={authBusy} onClick={() => void handleEnableEdit()}>
                  <Pencil />启用编辑
                </button>
              )}
              <button
                className="btn is-compact"
                type="button"
                aria-pressed={previewAsGuest}
                onClick={() => setPreviewAsGuest(!previewAsGuest)}
              >
                {previewAsGuest ? <EyeOff /> : <Eye />}
                {previewAsGuest ? "退出预览" : "访客预览"}
              </button>
              <button className="btn is-compact" type="button" disabled={authBusy} onClick={() => void handleLogout()}>
                <LogOut />{logoutFailed ? "重试退出" : "退出"}
              </button>
            </div>
          </>
        ) : status !== "ready" ? <SessionCheck status={status} retry={refresh} /> : (
          <>
            <div className="settings-account-info">
              <span className="settings-guest-avatar" aria-hidden="true"><User /></span>
              <div className="settings-account-meta">
                <strong>访客模式</strong>
                <small>{session?.loginMethods.blog ? "登录可查看私密导航，编辑需要管理权限。博客打不开时可返回继续浏览公开导航。" : "服务器尚未配置 Xublog 登录"}</small>
              </div>
            </div>
            {session?.loginMethods.blog && (
              <div className="settings-account-actions">
                <button className="btn-primary is-compact" type="button" disabled={authBusy} onClick={() => void handleBlogLogin()}>
                  <LogIn />{authBusy ? "跳转中…" : "使用 Xublog 登录"}
                </button>
                <a
                  className="settings-register-link"
                  href={startHref}
                  onClick={(event) => {
                    event.preventDefault();
                    if (!authBusy) void handleBlogLogin();
                  }}
                >
                  邀请码注册
                </a>
              </div>
            )}
          </>
        )}
        {logoutFailed && <div role="alert" className="form-error">
          退出请求失败，请重试。
          {!isAuthenticated && <button className="btn" disabled={authBusy} onClick={() => void handleLogout()}>重试退出</button>}
        </div>}
      </section>

      {/* 顶部选项切换 */}
      <div className="settings-tabs" role="tablist" aria-label="配置分类" onKeyDown={(event) => {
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
          onClick={() => { setTab("preferences"); setError(""); }}
        >
          <Palette />外观与偏好
        </button>
        <button
          type="button"
          role="tab"
          id={`${siteFormId}-tab-site`}
          aria-controls={`${siteFormId}-panel-site`}
          tabIndex={tab === "site" ? 0 : -1}
          aria-selected={tab === "site"}
          className={`settings-tab${tab === "site" ? " is-active" : ""}`}
          onClick={() => { setTab("site"); setError(""); }}
        >
          <Globe />站点配置
          {isDirty && isOwner && (
            <>
              <span className="settings-tab-dot" aria-hidden="true" />
              <span className="sr-only">（有未保存改动）</span>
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
            onClick={() => { setTab("backup"); setError(""); }}
          >
            <Database />数据备份
          </button>
        )}
      </div>

      {/* Tab 1: 外观与偏好 */}
      <div role="tabpanel" id={`${siteFormId}-panel-preferences`} aria-labelledby={`${siteFormId}-tab-preferences`} hidden={tab !== "preferences"}>
      {tab === "preferences" && (
        <div className="settings-panel">
          <div className="field">
            <span className="field-label">
              界面主题
              <span className="field-hint">
                {preference === "system" ? `当前生效：${theme === "dark" ? "深色" : "浅色"}` : "仅在当前浏览器生效"}
              </span>
            </span>
            <div className="settings-theme-grid" role="radiogroup" aria-label="界面主题">
              {THEME_OPTIONS.map((option) => {
                const Icon = option.icon;
                const active = preference === option.value;
                return (
                  <label key={option.value} className={`settings-choice-card${active ? " is-active" : ""}`}>
                    <input type="radio" className="sr-only" name={`${siteFormId}-theme`} checked={active} onChange={() => setPreference(option.value)} />
                    <Icon aria-hidden="true" />
                    <strong>{option.label}</strong>
                    <small>{option.hint}</small>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="field">
            <span className="field-label">
              场景背景
              <span className="field-hint">
                {localBgMode === "site"
                  ? `当前跟随站点默认（${siteBgPreset ? siteBgPreset.label : siteConfig.backgroundImage ? "自定义图片" : "纯色氛围"}）`
                  : localBgMode === "none" ? "纯色柔光氛围（仅当前浏览器）" : "仅当前浏览器生效，实时切换"}
              </span>
            </span>
            <div className="settings-bg-gallery" role="radiogroup" aria-label="场景背景">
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
                      <strong>{preset.label}</strong>
                      <small>{preset.caption}</small>
                    </span>
                  </label>
                );
              })}
            </div>
            <div className="settings-bg-quick-modes" role="group" aria-label="其他背景选项">
              <button
                type="button"
                className={`settings-pill-btn${localBgMode === "site" ? " is-active" : ""}`}
                aria-pressed={localBgMode === "site"}
                onClick={() => { setLocalBgMode("site"); setLocalBgOpacity(null); }}
              >
                <Sparkles aria-hidden="true" />跟随站点默认
              </button>
              <button
                type="button"
                className={`settings-pill-btn${localBgMode === "none" ? " is-active" : ""}`}
                aria-pressed={localBgMode === "none"}
                onClick={() => setLocalBgMode("none")}
              >
                <ImageOff aria-hidden="true" />纯色氛围（无图）
              </button>
            </div>
            {activeBg.src && (
              <div className="settings-opacity-row">
                <label htmlFor={localBgOpacityId}>背景亮度</label>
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
              默认搜索引擎
              <span className="field-hint">首页搜索框同步生效</span>
            </span>
            <div className="settings-segmented" role="radiogroup" aria-label="默认搜索引擎">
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
          {loadFailed ? <>站点配置读取失败。 <button type="button" className="btn" onClick={() => void refreshSiteConfig()}>重新读取</button></> : "正在读取站点配置…"}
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
                  ? "登录站长账号后即可修改站点名称、图标、简介和背景等全站配置。"
                  : canEnableEdit
                    ? "当前为只读成员会话，启用编辑权限后即可修改站点配置。"
                    : "仅拥有管理权限的站长可修改全站配置，以下为当前只读预览。"}
              </span>
              {!isAuthenticated && session?.loginMethods.blog && (
                <button className="btn is-compact" type="button" disabled={authBusy} onClick={() => void handleBlogLogin()}>
                  <LogIn />去登录
                </button>
              )}
              {canEnableEdit && (
                <button className="btn is-compact" type="button" disabled={authBusy} onClick={() => void handleEnableEdit()}>
                  <Pencil />启用编辑
                </button>
              )}
            </div>
          )}

          <div className="settings-grid-2">
            <label className="field">
              <span className="field-label">站点名称<span className="field-required" aria-hidden="true">*</span></span>
              <input
                className="input"
                required
                disabled={!isOwner || saveBusy}
                maxLength={SITE_CONFIG_LIMITS.siteName}
                value={draft.siteName}
                placeholder="例如：KazeRush"
                onChange={(event) => updateField("siteName", event.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">导航页标题<span className="field-required" aria-hidden="true">*</span></span>
              <input
                className="input"
                required
                disabled={!isOwner || saveBusy}
                maxLength={SITE_CONFIG_LIMITS.siteTitle}
                value={draft.siteTitle}
                placeholder="例如：导航"
                onChange={(event) => updateField("siteTitle", event.target.value)}
              />
            </label>
          </div>

          <div className="field">
            <label className="field-label" htmlFor={iconInputId}>
              站点图标
              <span className="field-hint">支持图片地址、上传（≤256 KB）或短文字，留空回退默认图标</span>
            </label>
            <div className="settings-icon-row">
              <span className="settings-icon-preview" title="站点图标预览">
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
                  placeholder="https://…/icon.png 或点击右侧上传"
                  onChange={(event) => updateField("siteIcon", event.target.value)}
                />
                {isOwner && (
                  <>
                    <label className="settings-input-btn settings-upload-btn" title="上传站点图标（最大 256 KB）">
                      <ImageUp />
                      <input type="file" accept={ICON_TYPES.join(",")} disabled={saveBusy} aria-label="上传站点图标" onChange={(event) => void handleIconUpload(event)} />
                    </label>
                    {draft.siteIcon && (
                      <button
                        className="settings-input-btn settings-clear-btn"
                        type="button"
                        disabled={saveBusy}
                        aria-label="恢复默认站点图标"
                        title="恢复默认图标"
                        onClick={() => updateField("siteIcon", "")}
                      >
                        <RotateCcw />
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          <label className="field">
            <span className="field-label">
              站点简介
              <span className="field-hint">用于页面摘要（meta description）与分享展示</span>
            </span>
            <textarea
              className="textarea"
              rows={2}
              disabled={!isOwner || saveBusy}
              maxLength={SITE_CONFIG_LIMITS.siteDescription}
              value={draft.siteDescription}
              placeholder="常用工具、自建服务和社区入口。"
              onChange={(event) => updateField("siteDescription", event.target.value)}
            />
          </label>

          <div className="settings-grid-2">
            <label className="field">
              <span className="field-label">
                关联博客地址
                <span className="field-hint">留空隐藏页头外链</span>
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
                全站默认主题
                <span className="field-hint">新访客默认使用</span>
              </span>
              <div className="settings-segmented is-compact" role="radiogroup" aria-label="全站默认主题">
                {(["system", "light", "dark"] as const).map((mode) => (
                  <label key={mode}>
                    <input type="radio" className="sr-only" name={`${siteFormId}-default-theme`} checked={draft.defaultTheme === mode} disabled={!isOwner || saveBusy} onChange={() => updateField("defaultTheme", mode)} />
                    {mode === "system" ? "系统" : mode === "light" ? "浅色" : "深色"}
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor={bgInputId}>
              默认背景图片
              <span className="field-hint">可选内置场景、图片地址或上传（≤256 KB）</span>
            </label>
            <div className="settings-bg-presets-inline" role="group" aria-label="内置站点背景预设">
              <button
                type="button"
                disabled={!isOwner || saveBusy}
                className={`settings-pill-btn${!draft.backgroundImage.trim() ? " is-active" : ""}`}
                onClick={() => updateField("backgroundImage", "")}
              >
                无图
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
                  {preset.label}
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
                placeholder="https://…/wallpaper.jpg（留空关闭）"
                onChange={(event) => updateField("backgroundImage", event.target.value)}
              />
              {isOwner && (
                <>
                  <label className="settings-input-btn settings-upload-btn" title="上传背景图片（最大 256 KB）">
                    <ImageUp />
                    <input type="file" accept={ICON_TYPES.join(",")} disabled={saveBusy} aria-label="上传背景图片" onChange={(event) => void handleBackgroundUpload(event)} />
                  </label>
                  {draft.backgroundImage && (
                    <button
                      className="settings-input-btn settings-clear-btn"
                      type="button"
                      disabled={saveBusy}
                      aria-label="清除背景图片"
                      title="清除背景图片"
                      onClick={() => updateField("backgroundImage", "")}
                    >
                      <Trash2 />
                    </button>
                  )}
                </>
              )}
            </div>
            {draft.backgroundImage.trim() && (
              <div className="settings-opacity-row">
                <label htmlFor={opacityInputId}>默认背景亮度</label>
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
              <strong>导出导航备份</strong>
              <p>下载包含全部分类、公开与私密站点、站长备注与收藏的完整 JSON 文件。网页恢复上限为 32 MiB。</p>
            </div>
            <button className="btn" type="button" disabled={backupBusy} onClick={() => void handleExportBackup()}>
              <Download />导出 JSON
            </button>
          </div>

          {exportNotice && <p role="status">{exportNotice}</p>}
          <div className="settings-backup-card is-stack">
            <div className="settings-backup-head">
              <div>
                <strong>从备份恢复</strong>
                <p>选择先前导出的 JSON 备份文件，将在事务内完整替换当前导航数据。</p>
              </div>
              <label className={`btn settings-file-btn${backupBusy ? " is-disabled" : ""}`}>
                <Upload />选择文件
                <input type="file" accept="application/json,.json" disabled={backupBusy} onChange={(event) => void handleSelectImportFile(event)} />
              </label>
            </div>

            {pendingImport && (
              <div className="settings-import-confirm">
                <p>
                  已解析 <strong>{pendingImport.fileName}</strong>：{pendingImport.groups} 个分类、{pendingImport.sites} 个站点、{pendingImport.favorites} 条收藏。可在网页恢复，导入将覆盖现有导航数据。
                </p>
                <div className="settings-import-actions">
                  <button className="btn is-compact" type="button" disabled={backupBusy} onClick={() => setPendingImport(null)}>取消</button>
                  <button className="btn-danger is-compact" type="button" disabled={backupBusy} onClick={() => void confirmImportBackup()}>
                    {backupBusy ? "正在导入…" : "确认覆盖导入"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      </div>
      )}

      {error && <div className="form-error" role="alert">{error}</div>}
    </Overlay>
  );
}
