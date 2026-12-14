import { accountFetch } from "./accountFetch";
import { backupInfo, type BackupRequestOptions } from "./backup";

export function transfer(owner: string, signal?: AbortSignal): BackupRequestOptions {
  return { signal, fetch: (path, init) => accountFetch(owner, String(path), init) };
}

// HEAD also carries the deletion watermark, so re-enabling a removed backup
// cannot reuse a revision previously issued on another device.
export async function inspectBackup(owner: string, id: string, signal?: AbortSignal) {
  let watermark = 0;
  let used = 0;
  const info = await backupInfo(id, {
    signal,
    fetch: async (path, init) => {
      const response = await accountFetch(owner, String(path), init);
      watermark = Number(response.headers.get("X-Backup-Revision"));
      used = Number(response.headers.get("X-Backup-Usage-Bytes"));
      return response;
    },
  });
  return {info, revision: info?.revision ?? watermark, used};
}
