/**
 * 备份保留策略的纯函数口径。
 *
 * 背景：容量轮转 originally 用「所有备份的总字节数」判断，但其中一部分已由份数策略
 * 判定淘汰、马上会被删除。旧实现跳过这些文件不再从 total 里扣除，导致容量轮转
 * 按虚高总量继续删，把本可保留的备份一起清掉，极端情况下逼近最少保留份数。
 *
 * 本模块把「哪些备份要删」收口为可单测的纯函数：先按份数淘汰，再只以仍保留的
 * 备份为基数判断容量。备份服务与单测共用同一口径。
 */

export interface BackupRetentionEntry {
  name: string;
  mtime: number;
  size: number;
}

export interface BackupRetentionOptions {
  /** 份数上限，默认 10 */
  retentionCount?: number;
  /** 总容量上限（字节），默认 5 GB */
  maxTotalBytes?: number;
  /** 容量轮转时至少保留份数，默认 3 */
  minKeep?: number;
}

/** 与 electron/services/backup.service.ts 中的常量保持一致 */
export const DEFAULT_BACKUP_RETENTION_COUNT = 10;
export const DEFAULT_BACKUP_MAX_TOTAL_BYTES = 5 * 1024 * 1024 * 1024;
export const DEFAULT_BACKUP_MIN_KEEP = 3;

/**
 * 计算应删除的备份文件名集合。
 * 排序：mtime 倒序（新在前）；mtime 相同按文件名排序，保证结果稳定可测。
 */
export function selectBackupsToDelete(
  entries: BackupRetentionEntry[],
  options: BackupRetentionOptions = {},
): Set<string> {
  const retentionCount = options.retentionCount ?? DEFAULT_BACKUP_RETENTION_COUNT;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_BACKUP_MAX_TOTAL_BYTES;
  const minKeep = Math.max(1, options.minKeep ?? DEFAULT_BACKUP_MIN_KEEP);

  const sorted = [...entries].sort((a, b) => b.mtime - a.mtime || a.name.localeCompare(b.name));
  const doomed = new Set<string>();

  // ① 份数上限：超出部分的旧备份直接淘汰
  for (const item of sorted.slice(retentionCount)) doomed.add(item.name);

  // ② 容量上限：只统计「份数策略后仍保留」的备份；已被淘汰的文件马上会被删，
  //    继续计入总量会误触发超额清理。
  let keptBytes = sorted.reduce((sum, item) => doomed.has(item.name) ? sum : sum + item.size, 0);
  if (keptBytes > maxTotalBytes) {
    for (let i = sorted.length - 1; i >= minKeep; i--) {
      if (keptBytes <= maxTotalBytes) break;
      const item = sorted[i];
      if (doomed.has(item.name)) continue;
      doomed.add(item.name);
      keptBytes -= item.size;
    }
  }

  return doomed;
}
