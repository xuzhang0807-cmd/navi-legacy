export const BACKUP_IMPORT_BYTES = 32 * 1024 * 1024;
export const BACKUP_TOO_LARGE = "文件超过 32 MiB，无法在网页恢复。请在源站制作 SQLite 快照并按迁移步骤恢复。";

export type BackupSelectionErrorCode = "too-large" | "invalid-format" | "parse-failed";

export type BackupSelectionMessages = Record<BackupSelectionErrorCode, string>;

const DEFAULT_MESSAGES: BackupSelectionMessages = {
  "too-large": BACKUP_TOO_LARGE,
  "invalid-format": "备份文件格式无效，请选择 Navi 导出的 JSON 文件。",
  "parse-failed": "无法读取或解析该 JSON 文件，请确认文件内容完整。",
};

type PendingImport = {
  fileName: string;
  payload: unknown;
  groups: number;
  sites: number;
  favorites: number;
  exportDate?: string;
};

export function createBackupSelection(
  update: (pending: PendingImport | null, error: string, errorCode?: BackupSelectionErrorCode) => void,
  messages: BackupSelectionMessages = DEFAULT_MESSAGES,
) {
  let sequence = 0;
  return async (file?: File) => {
    const id = ++sequence;
    update(null, "", undefined);
    if (!file) return;
    if (file.size > BACKUP_IMPORT_BYTES) {
      update(null, messages["too-large"], "too-large");
      return;
    }
    try {
      const data = JSON.parse(await file.text());
      if (id !== sequence) return;
      const legacy = data?.version === "1" || data?.version === "1.0";
      if ((!legacy && (data?.version !== 2 || !Array.isArray(data.favorites)))
        || !Array.isArray(data.groups) || !Array.isArray(data.sites)) {
        update(null, messages["invalid-format"], "invalid-format");
        return;
      }
      // 发送时会重新序列化 JSON，指数形式的数字等可能占用更多字节。
      if (new Blob([JSON.stringify(data)]).size > BACKUP_IMPORT_BYTES) {
        update(null, messages["too-large"], "too-large");
        return;
      }
      const exportDate = typeof data.exportDate === "string" && !Number.isNaN(Date.parse(data.exportDate))
        ? data.exportDate
        : undefined;
      update({
        fileName: file.name,
        payload: data,
        groups: data.groups.length,
        sites: data.sites.length,
        favorites: legacy ? 0 : data.favorites.length,
        exportDate,
      }, "", undefined);
    } catch {
      if (id === sequence) update(null, messages["parse-failed"], "parse-failed");
    }
  };
}

export type { PendingImport };
