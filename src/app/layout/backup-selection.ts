export const BACKUP_IMPORT_BYTES = 32 * 1024 * 1024;
export const BACKUP_TOO_LARGE = "文件超过 32 MiB，无法在网页恢复。请在源站制作 SQLite 快照并按迁移步骤恢复。";

type PendingImport = {
  fileName: string;
  payload: unknown;
  groups: number;
  sites: number;
  favorites: number;
};

export function createBackupSelection(update: (pending: PendingImport | null, error: string) => void) {
  let sequence = 0;
  return async (file?: File) => {
    const id = ++sequence;
    update(null, "");
    if (!file) return;
    if (file.size > BACKUP_IMPORT_BYTES) {
      update(null, BACKUP_TOO_LARGE);
      return;
    }
    try {
      const data = JSON.parse(await file.text());
      if (id !== sequence) return;
      const legacy = data?.version === "1" || data?.version === "1.0";
      if ((!legacy && (data?.version !== 2 || !Array.isArray(data.favorites)))
        || !Array.isArray(data.groups) || !Array.isArray(data.sites)) {
        update(null, "备份文件格式无效，请选择 Navi 导出的 JSON 文件。");
        return;
      }
      // 发送时会重新序列化 JSON，指数形式的数字等可能占用更多字节。
      if (new Blob([JSON.stringify(data)]).size > BACKUP_IMPORT_BYTES) {
        update(null, BACKUP_TOO_LARGE);
        return;
      }
      update({ fileName: file.name, payload: data, groups: data.groups.length,
        sites: data.sites.length, favorites: legacy ? 0 : data.favorites.length }, "");
    } catch {
      if (id === sequence) update(null, "无法读取或解析该 JSON 文件，请确认文件内容完整。");
    }
  };
}

export type { PendingImport };
