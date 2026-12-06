/**
 * 备份保留策略门禁：份数淘汰后，容量轮转只能以「仍保留」的备份为基数。
 *
 * 历史缺陷：旧实现把已被份数策略淘汰、马上要删除的备份也算进 total，
 * 容量轮转因此按虚高总量继续删，连带清掉本可保留的备份（极端时逼近最少保留份数）。
 */
import { describe, it, expect } from 'vitest';
import {
  selectBackupsToDelete,
  DEFAULT_BACKUP_RETENTION_COUNT,
  DEFAULT_BACKUP_MIN_KEEP,
} from '../../shared/backup-retention';

const MB = 1024 * 1024;

describe('备份保留策略', () => {
  it('份数策略已淘汰的备份不计入容量基数（不多删）', () => {
    // 15 份备份：最新 10 份各 0.2MB，旧 5 份各 1MB。
    // 份数上限 10 → 旧 5 份已淘汰；剩余总量 2MB，远低于 5GB，不应再删任何一份。
    const entries = Array.from({ length: 15 }, (_, i) => ({
      name: `backup_${String(i).padStart(2, '0')}.zip`,
      mtime: i,
      size: i < 10 ? 0.2 * MB : 1 * MB,
    }));
    const doomed = selectBackupsToDelete(entries, {
      retentionCount: DEFAULT_BACKUP_RETENTION_COUNT,
      maxTotalBytes: 5 * 1024 * MB,
      minKeep: DEFAULT_BACKUP_MIN_KEEP,
    });
    expect(doomed.size).toBe(5);
    // 只删最旧的 5 份，10 份较新的全部保留
    for (let i = 0; i < 5; i++) expect(doomed.has(`backup_${String(i).padStart(2, '0')}.zip`)).toBe(true);
    for (let i = 5; i < 15; i++) expect(doomed.has(`backup_${String(i).padStart(2, '0')}.zip`)).toBe(false);
  });

  it('保留集合自身超容量时仍按从旧到新轮转，且至少保留 minKeep 份', () => {
    const entries = Array.from({ length: 6 }, (_, i) => ({
      name: `backup_${i}.zip`,
      mtime: i,
      size: 1 * MB,
    }));
    // 容量上限 2MB → 保留最新 2 份；minKeep=3 时只能删到剩 3 份
    const doomed = selectBackupsToDelete(entries, {
      retentionCount: 10,
      maxTotalBytes: 2 * MB,
      minKeep: 3,
    });
    expect(doomed.size).toBe(3);
    // 从最旧开始淘汰：0/1/2 删除，保留最新的 3/4/5
    expect(doomed.has('backup_0.zip')).toBe(true);
    expect(doomed.has('backup_1.zip')).toBe(true);
    expect(doomed.has('backup_2.zip')).toBe(true);
    expect(doomed.has('backup_3.zip')).toBe(false);
    expect(doomed.has('backup_4.zip')).toBe(false);
    expect(doomed.has('backup_5.zip')).toBe(false);
  });

  it('未超容量且未超份数时不删除任何备份', () => {
    const entries = [
      { name: 'backup_a.zip', mtime: 2, size: 1 * MB },
      { name: 'backup_b.zip', mtime: 1, size: 1 * MB },
    ];
    expect(selectBackupsToDelete(entries, { retentionCount: 10, maxTotalBytes: 5 * 1024 * MB }).size).toBe(0);
  });
});
