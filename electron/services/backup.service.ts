import * as fs from 'fs';
import * as path from 'path';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const compressing = require('compressing');
const AdmZip = require('adm-zip');
import Database from 'better-sqlite3';
import { app } from 'electron';
import { getDbPath, getAppDataPath } from '../main/paths';
import { join } from 'path';
import { closeDb, getDb, walCheckpoint, initDatabase, getSqlite } from '../db';
import * as schema from '../db/schema';
import { eq } from 'drizzle-orm';
import log from 'electron-log';
import {
  isEncryptedBackupFile,
  openBackupZip,
  sealZipFile,
  MIN_BACKUP_PASSWORD_LENGTH,
  type OpenedBackupZip,
} from './backup-crypto';
import {
  selectBackupsToDelete,
  DEFAULT_BACKUP_RETENTION_COUNT,
  DEFAULT_BACKUP_MAX_TOTAL_BYTES,
  DEFAULT_BACKUP_MIN_KEEP,
} from '../../shared/backup-retention';

export interface BackupManifest {
  version: string;
  timestamp: string;
  /** 产生该备份的应用版本（用于跨版本恢复提示；老备份可能没有此字段） */
  appVersion?: string;
  contents: {
    database: boolean;
    screenshots: boolean;
    evidence: boolean;
    attachments: boolean;
    standards: boolean;
    templates: boolean;
    knowledge: boolean;
    logs: boolean;
  };
  totalSize: number;
  /** 数据库文件 SHA-256（S15：明文包完整性校验；老备份无此字段时向后兼容跳过） */
  databaseSha256?: string;
}

export interface BackupResult {
  success: boolean;
  path?: string;
  size?: number;
  error?: string;
  mode?: 'full' | 'incremental';
  restoredProjectIds?: string[];
}

export interface BackupProjectInfo {
  id: string;
  name: string;
  level: number;
  status: string;
  createdAt: string;
  memberCount: number;
  recordCount: number;
  assetCount: number;
}

export interface BackupPreview {
  manifest: BackupManifest;
  projects: BackupProjectInfo[];
  totalRecords: number;
  totalAssets: number;
  /** 跨版本恢复提示（如备份由不同版本程序生成）；为空表示无提示 */
  versionWarning?: string;
}

type ContentKey = 'screenshots' | 'evidence' | 'attachments' | 'standards' | 'templates' | 'knowledge' | 'logs';
const BACKUP_DIRS: ContentKey[] = ['screenshots', 'evidence', 'attachments', 'standards', 'templates', 'knowledge', 'logs'];

/**
 * 当前程序可读取的备份格式版本。
 * 增量恢复只覆盖 5 张表，跨大版本恢复会留下残缺数据却提示"恢复成功"，
 * 因此必须在恢复前比对格式版本，不兼容直接拒绝而不是静默产出半残库。
 */
const BACKUP_FORMAT_VERSION = '3.0';
const SUPPORTED_BACKUP_VERSIONS = ['3.0'];

/**
 * 校验备份格式版本。返回错误文案，兼容时返回 null。
 */
function checkBackupVersion(manifest: BackupManifest): string | null {
  if (!SUPPORTED_BACKUP_VERSIONS.includes(manifest.version)) {
    return (
      `备份格式版本 ${manifest.version} 与当前程序不兼容（支持 ${SUPPORTED_BACKUP_VERSIONS.join('、')}）。` +
      `请使用与该备份相同版本的程序恢复，或联系开发者获取迁移方案。`
    );
  }
  const currentAppVersion = app.getVersion();
  if (manifest.appVersion && manifest.appVersion !== currentAppVersion) {
    log.warn(
      `[备份] 跨版本恢复：备份由 v${manifest.appVersion} 生成，当前程序为 v${currentAppVersion}。` +
        `增量恢复覆盖项目/成员/资产/测评记录/问题/重大隐患/采集数据及项目AI会话，测评点知识库为全局数据不随项目恢复迁移。`
    );
  }
  return null;
}

/**
 * S15：校验备份数据库摘要。老备份无 databaseSha256 字段时跳过（向后兼容），
 * 新备份摘要不匹配则拒绝恢复——明文包被篡改时防止整体替换数据库。
 */
function verifyDatabaseDigest(dbPath: string, manifest: BackupManifest): string | null {
  if (!manifest.databaseSha256) return null; // 老包无摘要，兼容
  try {
    const crypto = require('crypto');
    const actual = crypto.createHash('sha256').update(fs.readFileSync(dbPath)).digest('hex');
    if (actual !== manifest.databaseSha256) {
      return '备份数据库完整性校验失败（SHA-256 不匹配），可能已被篡改或损坏，已取消恢复';
    }
  } catch (e) {
    return `备份数据库完整性校验无法完成：${String(e)}`;
  }
  return null;
}

function getBackupRootPath(): Promise<string> {
  return getAppDataPath().then(p => path.join(p, 'backups'));
}

const BACKUP_RETENTION_COUNT = DEFAULT_BACKUP_RETENTION_COUNT;

/**
 * 备份总容量上限（默认 5 GB）。
 * 备份里含全量截图/证据目录，单份动辄几百 MB，只按「份数」限制时
 * 10 份就足以占满小容量磁盘。这里再叠一层容量轮转兜底。
 */
const BACKUP_MAX_TOTAL_BYTES = DEFAULT_BACKUP_MAX_TOTAL_BYTES;

/** 容量轮转时至少保留的份数，避免极端情况下把备份清光 */
const BACKUP_MIN_KEEP = DEFAULT_BACKUP_MIN_KEEP;

/**
 * 按份数 + 总容量双重策略清理旧备份。
 * @param backupDir 备份所在目录（自定义备份目录同样适用，只清理本程序生成的 backup_*.zip）
 */
async function cleanupOldBackups(backupDir: string): Promise<void> {
  try {
    if (!fs.existsSync(backupDir)) return;
    const backups = fs.readdirSync(backupDir)
      .filter((f) => f.startsWith('backup_') && f.endsWith('.zip'))
      .map((f) => {
        const st = fs.statSync(path.join(backupDir, f));
        return { name: f, mtime: st.mtimeMs, size: st.size };
      });

    // 份数 + 容量双重策略统一由纯函数判定：
    // 容量判断只统计「份数策略后仍保留」的备份，避免按虚高总量多删本可保留的备份。
    const doomed = selectBackupsToDelete(backups, {
      retentionCount: BACKUP_RETENTION_COUNT,
      maxTotalBytes: BACKUP_MAX_TOTAL_BYTES,
      minKeep: BACKUP_MIN_KEEP,
    });

    for (const name of doomed) {
      try { fs.unlinkSync(path.join(backupDir, name)); } catch { /* 忽略单文件删除失败 */ }
    }
    if (doomed.size > 0) {
      const keptBytes = backups
        .filter((b) => !doomed.has(b.name))
        .reduce((sum, b) => sum + b.size, 0);
      log.info(
        `[备份] 已清理 ${doomed.size} 份旧备份，保留约 ${(keptBytes / 1024 / 1024 / 1024).toFixed(2)} GB`
      );
    }
  } catch (e) {
    log.warn('清理旧备份失败:', e);
  }
}

function validateExtractedPaths(extractDir: string): void {
  const resolvedBase = path.resolve(extractDir);
  const walk = (dir: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const resolved = path.resolve(fullPath);
      if (!resolved.startsWith(resolvedBase + path.sep) && resolved !== resolvedBase) {
        throw new Error(`非法的 zip 条目路径: ${entry.name}`);
      }
      if (entry.isSymbolicLink()) {
        const linkTarget = fs.readlinkSync(fullPath);
        const resolvedTarget = path.resolve(path.dirname(fullPath), linkTarget);
        if (!resolvedTarget.startsWith(resolvedBase + path.sep) && resolvedTarget !== resolvedBase) {
          throw new Error(`非法的符号链接: ${entry.name} -> ${linkTarget}`);
        }
      }
      if (entry.isDirectory()) {
        walk(fullPath);
      }
    }
  };
  walk(extractDir);
}

/**
 * 创建完整备份。
 * @param customPath 自定义输出路径（省略则落到默认备份目录并纳入保留策略）
 * @param password   可选。提供则对整个备份做 AES-256-GCM 加密（备份内含凭据哈希与 API Key，
 *                   外发备份时必须加密）。口令短于 MIN_BACKUP_PASSWORD_LENGTH 时拒绝并报错，
 *                   避免用户误以为已加密。
 */
export async function createFullBackup(customPath?: string, password?: string): Promise<BackupResult> {
  if (password !== undefined && password.length > 0 && password.length < MIN_BACKUP_PASSWORD_LENGTH) {
    return {
      success: false,
      error: `备份密码至少需要 ${MIN_BACKUP_PASSWORD_LENGTH} 位`,
    };
  }

  try {
    const dataPath = await getAppDataPath();
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

    let backupFilePath: string;
    if (customPath) {
      backupFilePath = customPath.endsWith('.zip') ? customPath : customPath + '.zip';
    } else {
      const backupDir = await getBackupRootPath();
      if (!fs.existsSync(backupDir)) {
        fs.mkdirSync(backupDir, { recursive: true });
      }
      backupFilePath = path.join(backupDir, `backup_${timestamp}.zip`);
    }

    const dir = path.dirname(backupFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const manifest: BackupManifest = {
      version: BACKUP_FORMAT_VERSION,
      appVersion: app.getVersion(),
      timestamp: new Date().toISOString(),
      contents: {
        database: false,
        screenshots: false,
        evidence: false,
        attachments: false,
        standards: false,
        templates: false,
        knowledge: false,
        logs: false,
      },
      totalSize: 0,
    };

    const tempBackupDir = path.join(dataPath, '.backup_staging');
    if (fs.existsSync(tempBackupDir)) {
      fs.rmSync(tempBackupDir, { recursive: true, force: true });
    }
    fs.mkdirSync(tempBackupDir, { recursive: true });

    const dbPath = await getDbPath();
    if (fs.existsSync(dbPath)) {
      // 备份一致性：优先使用 SQLite 在线备份 API（可覆盖尚未 checkpoint 的 WAL 内容），
      // 失败再降级到 "checkpoint + copyFileSync"，并校验 checkpoint 结果。
      // 原实现直接 copyFileSync 主库文件，WAL 中未落盘的事务会被静默丢弃。
      const backupDbPath = path.join(tempBackupDir, 'mlps.db');
      const sqlite = getSqlite();
      let backupOk = false;
      if (sqlite && typeof (sqlite as any).backup === 'function') {
        try {
          await (sqlite as any).backup(backupDbPath);
          backupOk = fs.existsSync(backupDbPath) && fs.statSync(backupDbPath).size > 0;
          log.info('[备份] 使用 SQLite 在线备份 API 完成数据库快照');
        } catch (e) {
          log.warn('[备份] SQLite 在线备份 API 失败，降级为 checkpoint + 文件复制:', e);
          backupOk = false;
        }
      }
      if (!backupOk) {
        const cp = walCheckpoint();
        if (cp && cp.busy !== 0) {
          log.warn(`[备份] WAL checkpoint 未完成(busy=${cp.busy})，备份可能缺少部分最新事务`);
        }
        fs.copyFileSync(dbPath, backupDbPath);
      }
      // 验证备份文件头，确保备份有效
      const fd = fs.openSync(backupDbPath, 'r');
      const buffer = Buffer.alloc(16);
      fs.readSync(fd, buffer, 0, 16, 0);
      fs.closeSync(fd);
      if (!buffer.toString('utf8').startsWith('SQLite format 3')) {
        throw new Error('备份数据库文件头验证失败，备份可能不完整');
      }
      manifest.contents.database = true;
      // S15：写入数据库摘要，恢复时可识别明文包被篡改（老包无此字段则跳过校验）
      const crypto = require('crypto');
      manifest.databaseSha256 = crypto.createHash('sha256')
        .update(fs.readFileSync(backupDbPath)).digest('hex');
    }

    for (const dirName of BACKUP_DIRS) {
      const srcDir = path.join(dataPath, dirName);
      if (fs.existsSync(srcDir)) {
        const entries = fs.readdirSync(srcDir);
        if (entries.length > 0) {
          const destDir = path.join(tempBackupDir, dirName);
          fs.mkdirSync(destDir, { recursive: true });
          const dirEntries = fs.readdirSync(srcDir, { withFileTypes: true });
          for (const entry of dirEntries) {
            const srcEntry = path.join(srcDir, entry.name);
            const destEntry = path.join(destDir, entry.name);
            if (entry.isDirectory()) {
              fs.cpSync(srcEntry, destEntry, { recursive: true });
            } else {
              fs.copyFileSync(srcEntry, destEntry);
            }
          }
          manifest.contents[dirName] = true;
        }
      }
    }

    fs.writeFileSync(
      path.join(tempBackupDir, 'manifest.json'),
      JSON.stringify(manifest, null, 2),
      'utf-8'
    );

    await compressing.zip.compressDir(tempBackupDir, backupFilePath);

    // 加密（可选）：对已生成的 ZIP 整体做信封加密，保持 .zip 扩展名与既有流程不变。
    // 采用「先写临时文件再原子替换」，加密中途失败不会留下半个损坏的备份。
    if (password) {
      await sealZipFile(backupFilePath, backupFilePath, password);
      log.info('[备份] 备份已加密（AES-256-GCM）');
    }

    fs.rmSync(tempBackupDir, { recursive: true, force: true });

    const totalSize = fs.statSync(backupFilePath).size;
    manifest.totalSize = totalSize;

    log.info(`[备份] 完整备份完成: ${backupFilePath}, 大小: ${(totalSize / 1024 / 1024).toFixed(2)} MB`);

    // 保留策略按"备份落在哪里"判定，而不是"是否手动备份"。
    // 原实现只在非自定义路径时清理，导致用户每次手动选目录（哪怕就选在默认备份目录）
    // 都会绕过 BACKUP_RETENTION_COUNT，备份含全量截图/证据，可迅速撑爆磁盘。
    const backupRoot = path.resolve(await getBackupRootPath());
    const resolvedBackupFile = path.resolve(backupFilePath);
    if (resolvedBackupFile.startsWith(backupRoot + path.sep)) {
      await cleanupOldBackups(backupRoot);
    } else {
      // 自定义目录同样轮转，只清理该目录下本程序生成的 backup_*.zip。
      // 原实现直接跳过，用户每次手动备份到固定目录都会无限堆积。
      await cleanupOldBackups(path.dirname(resolvedBackupFile));
    }

    return { success: true, path: backupFilePath, size: totalSize };
  } catch (error: any) {
    log.error('[备份] 完整备份失败:', error);
    return { success: false, error: error.message || '备份失败' };
  }
}

/**
 * 打开待读取的备份：未加密则直接返回原路径；已加密则解密到临时明文 ZIP。
 * 返回的 cleanup 必须在使用完毕后调用，避免明文凭据残留在磁盘上。
 */
async function openBackupForRead(backupPath: string, password?: string): Promise<OpenedBackupZip> {
  const dataPath = await getAppDataPath();
  return await openBackupZip(backupPath, password, path.join(dataPath, '.backup_decrypt'));
}

/** 备份是否已加密（供 UI 决定是否需要弹出口令输入） */
export function isBackupEncrypted(backupPath: string): boolean {
  return isEncryptedBackupFile(backupPath);
}

export async function restoreFromZipBackup(backupPath: string, password?: string): Promise<BackupResult> {
  let opened: OpenedBackupZip;
  try {
    opened = await openBackupForRead(backupPath, password);
  } catch (e: any) {
    return { success: false, error: e?.message || '无法打开备份文件' };
  }
  try {
    return await restoreFromZipBackupInner(opened.zipPath);
  } finally {
    opened.cleanup();
  }
}

async function restoreFromZipBackupInner(backupPath: string): Promise<BackupResult> {
  try {
    if (!fs.existsSync(backupPath)) {
      return { success: false, error: '备份文件不存在' };
    }

    if (!backupPath.endsWith('.zip')) {
      return { success: false, error: '备份文件必须是.zip格式' };
    }

    const dataPath = await getAppDataPath();
    const tempExtractPath = path.join(dataPath, '.restore_temp');

    if (fs.existsSync(tempExtractPath)) {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
    }
    fs.mkdirSync(tempExtractPath, { recursive: true });

    try {
      await compressing.zip.uncompress(backupPath, tempExtractPath);
    } catch {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return { success: false, error: '备份文件解压失败，文件可能已损坏' };
    }

    try {
      validateExtractedPaths(tempExtractPath);
    } catch (e: any) {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return { success: false, error: e.message || '备份文件包含非法路径' };
    }

    let manifestPath = path.join(tempExtractPath, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      const subDirs = fs.readdirSync(tempExtractPath, { withFileTypes: true })
        .filter((e: any) => e.isDirectory())
        .map((e: any) => e.name);
      if (subDirs.length === 1) {
        const nestedManifest = path.join(tempExtractPath, subDirs[0], 'manifest.json');
        if (fs.existsSync(nestedManifest)) {
          const nestedDir = path.join(tempExtractPath, subDirs[0]);
          const entries = fs.readdirSync(nestedDir, { withFileTypes: true });
          for (const entry of entries) {
            const srcEntry = path.join(nestedDir, entry.name);
            const destEntry = path.join(tempExtractPath, entry.name);
            if (entry.isDirectory()) {
              fs.cpSync(srcEntry, destEntry, { recursive: true });
            } else {
              fs.copyFileSync(srcEntry, destEntry);
            }
          }
          fs.rmSync(nestedDir, { recursive: true, force: true });
          manifestPath = path.join(tempExtractPath, 'manifest.json');
        }
      }
    }

    if (!fs.existsSync(manifestPath)) {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return { success: false, error: '备份文件中缺少 manifest.json，不是有效的备份' };
    }

    let manifest: BackupManifest;
    try {
      const content = fs.readFileSync(manifestPath, 'utf-8');
      manifest = JSON.parse(content);
    } catch {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return { success: false, error: 'manifest.json 解析失败，备份可能已损坏' };
    }

    if (!manifest.version || !manifest.contents) {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return { success: false, error: '备份清单格式无效' };
    }

    const versionError = checkBackupVersion(manifest);
    if (versionError) {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return { success: false, error: versionError };
    }

    const dbBackupPath = path.join(tempExtractPath, 'mlps.db');
    if (fs.existsSync(dbBackupPath)) {
      const fd = fs.openSync(dbBackupPath, 'r');
      const buffer = Buffer.alloc(16);
      fs.readSync(fd, buffer, 0, 16, 0);
      fs.closeSync(fd);
      if (!buffer.toString('utf8').startsWith('SQLite format 3')) {
        fs.rmSync(tempExtractPath, { recursive: true, force: true });
        return { success: false, error: '备份数据库文件格式无效' };
      }
      // S15：明文包校验数据库摘要，识别 data 被篡改；无摘要的老包跳过（向后兼容）
      const digestError = verifyDatabaseDigest(dbBackupPath, manifest);
      if (digestError) {
        fs.rmSync(tempExtractPath, { recursive: true, force: true });
        return { success: false, error: digestError };
      }
    }

    // 预校验：清单声明的内容必须真实存在于备份中
    // 否则恢复中途才发现缺失会导致"数据库已替换但目录缺失"或反向的数据不一致，甚至永久丢失线上数据
    if (manifest.contents.database && !fs.existsSync(dbBackupPath)) {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return { success: false, error: '备份内容不完整：清单声明包含数据库但缺少 mlps.db，已取消恢复' };
    }
    for (const dirName of BACKUP_DIRS) {
      if (manifest.contents[dirName] && !fs.existsSync(path.join(tempExtractPath, dirName))) {
        fs.rmSync(tempExtractPath, { recursive: true, force: true });
        return { success: false, error: `备份内容不完整：缺少 ${dirName} 目录，已取消恢复` };
      }
    }

    const dbPath = await getDbPath();
    const rollbackDbPath = dbPath + '.rollback';
    let dbReplaced = false;
    let originalDbExisted = false;
    let dbClosed = false;
    // 目录回滚记录：original 为线上目录，backup 为换名保留的原目录（*.restore_bak）
    // 声明在 try 之外，供 catch 回滚使用
    const backedUpDirs: Array<{ original: string; backup: string }> = [];
    // 已成功移入位的新目录，回滚时需先移除
    const restoredDirs: string[] = [];

    try {
      if (fs.existsSync(dbPath)) {
        originalDbExisted = true;
        closeDb();
        dbClosed = true;
        // 创建回滚点：将当前数据库复制到安全位置，恢复失败时可回滚
        if (fs.existsSync(rollbackDbPath)) {
          fs.unlinkSync(rollbackDbPath);
        }
        fs.copyFileSync(dbPath, rollbackDbPath);
      }

      if (fs.existsSync(dbBackupPath)) {
        const tempNewPath = dbPath + '.new';
        fs.copyFileSync(dbBackupPath, tempNewPath);
        if (fs.existsSync(dbPath)) {
          const bakPath = dbPath + '.bak';
          if (fs.existsSync(bakPath)) {
            fs.unlinkSync(bakPath);
          }
          fs.renameSync(dbPath, bakPath);
        }
        fs.renameSync(tempNewPath, dbPath);
        dbReplaced = true;
      }

      // 目录替换采用 rename 原子换位：先把线上目录改名保留为 *.restore_bak，再把备份目录整体移入位
      // 任一环节失败都可按记录反向回滚，不会出现"已删除旧数据但新数据不完整"的窗口
      for (const dirName of BACKUP_DIRS) {
        if (!manifest.contents[dirName]) continue;

        const srcDir = path.join(tempExtractPath, dirName);
        const destDir = path.join(dataPath, dirName);

        if (fs.existsSync(destDir)) {
          const backupDirPath = destDir + '.restore_bak';
          if (fs.existsSync(backupDirPath)) {
            fs.rmSync(backupDirPath, { recursive: true, force: true });
          }
          fs.renameSync(destDir, backupDirPath);
          backedUpDirs.push({ original: destDir, backup: backupDirPath });
        }
        fs.renameSync(srcDir, destDir);
        restoredDirs.push(destDir);
      }

      // 恢复成功，清理回滚文件
      if (fs.existsSync(rollbackDbPath)) {
        fs.unlinkSync(rollbackDbPath);
      }

      fs.rmSync(tempExtractPath, { recursive: true, force: true });

      log.info(`[恢复] 完整恢复完成: ${backupPath}`);

      await initDatabase();

      return { success: true };
    } catch (restoreError: any) {
      // 恢复失败，尝试回滚：先撤销目录换位，再回滚数据库，最后重新打开数据库连接
      log.error(`[恢复] 恢复失败，尝试回滚: ${restoreError.message}`);

      // 反向回滚目录：先移除已换入的新目录，再把 *.restore_bak 改名回原位
      for (const restored of restoredDirs.slice().reverse()) {
        try {
          fs.rmSync(restored, { recursive: true, force: true });
        } catch (rmErr: any) {
          log.error(`[恢复] 回滚时移除新目录失败: ${restored}, ${rmErr.message}`);
        }
      }
      for (const item of backedUpDirs.slice().reverse()) {
        try {
          if (fs.existsSync(item.original)) {
            // 原位已被占用（极少见），先移除再回滚
            fs.rmSync(item.original, { recursive: true, force: true });
          }
          if (fs.existsSync(item.backup)) {
            fs.renameSync(item.backup, item.original);
            log.info(`[恢复] 目录已回滚: ${item.original}`);
          }
        } catch (dirRollbackErr: any) {
          log.error(`[恢复] 目录回滚失败: ${item.original}, ${dirRollbackErr.message}`);
        }
      }

      if (dbReplaced && originalDbExisted && fs.existsSync(rollbackDbPath)) {
        try {
          if (fs.existsSync(dbPath)) {
            fs.unlinkSync(dbPath);
          }
          fs.copyFileSync(rollbackDbPath, dbPath);
          log.info('[恢复] 数据库已回滚到恢复前状态');
        } catch (rollbackErr: any) {
          log.error(`[恢复] 回滚失败: ${rollbackErr.message}`);
        }
      }

      // 清理回滚文件
      if (fs.existsSync(rollbackDbPath)) {
        fs.unlinkSync(rollbackDbPath);
      }

      // 数据库连接已在此前 closeDb 时关闭，必须重新初始化，否则恢复失败后应用将无法访问数据库
      if (dbClosed) {
        try {
          await initDatabase();
          log.info('[恢复] 数据库连接已重新初始化');
        } catch (initErr: any) {
          log.error(`[恢复] 数据库重新初始化失败: ${initErr.message}`);
        }
      }

      throw restoreError;
    }
  } catch (error: any) {
    log.error('[恢复] 完整恢复失败:', error);
    return { success: false, error: error.message || '恢复失败' };
  }
}

export async function restoreFromLegacyBackup(backupPath: string): Promise<BackupResult> {
  try {
    if (!fs.existsSync(backupPath)) {
      return { success: false, error: '备份文件不存在' };
    }

    const stats = fs.statSync(backupPath);
    if (!stats.isFile()) {
      return { success: false, error: '备份路径不是文件' };
    }

    if (backupPath.endsWith('.db') && stats.size > 2 * 1024 * 1024 * 1024) {
      return { success: false, error: '备份文件过大 (最大2GB)' };
    }

    const dbPath = await getDbPath();
    const tempPath = dbPath + '.tmp';
    const rollbackPath = dbPath + '.rollback';
    fs.copyFileSync(backupPath, tempPath);

    const fd = fs.openSync(tempPath, 'r');
    const buffer = Buffer.alloc(16);
    fs.readSync(fd, buffer, 0, 16, 0);
    fs.closeSync(fd);
    if (!buffer.toString('utf8').startsWith('SQLite format 3')) {
      fs.unlinkSync(tempPath);
      return { success: false, error: '无效的备份文件：不是SQLite数据库格式' };
    }

    // 创建回滚点：替换前先保留当前数据库，失败时可恢复
    if (fs.existsSync(rollbackPath)) {
      fs.unlinkSync(rollbackPath);
    }
    if (fs.existsSync(dbPath)) {
      fs.copyFileSync(dbPath, rollbackPath);
    }

    closeDb();

    try {
      // tempPath 与 dbPath 同目录，直接原子换名替换，避免 copyFileSync 中途失败把原库覆盖成半成品
      fs.renameSync(tempPath, dbPath);

      if (fs.existsSync(rollbackPath)) {
        fs.unlinkSync(rollbackPath);
      }

      await initDatabase();

      return { success: true };
    } catch (restoreError: any) {
      log.error(`[恢复] 旧版恢复失败，尝试回滚: ${restoreError.message}`);

      if (fs.existsSync(rollbackPath)) {
        try {
          if (fs.existsSync(dbPath)) {
            fs.unlinkSync(dbPath);
          }
          fs.copyFileSync(rollbackPath, dbPath);
          log.info('[恢复] 数据库已回滚到恢复前状态');
        } catch (rollbackErr: any) {
          log.error(`[恢复] 回滚失败: ${rollbackErr.message}`);
        }
        try { fs.unlinkSync(rollbackPath); } catch { /* 忽略 */ }
      }

      try { fs.unlinkSync(tempPath); } catch { /* 忽略 */ }

      // closeDb 之后必须重新初始化数据库连接，否则应用后续所有数据库操作都会抛错
      try {
        await initDatabase();
      } catch (initErr: any) {
        log.error(`[恢复] 恢复失败后重新初始化数据库失败: ${initErr.message}`);
      }

      throw restoreError;
    }
  } catch (error: any) {
    return { success: false, error: error.message || '恢复失败' };
  }
}

export async function listBackups(): Promise<
  Array<{ name: string; path: string; size: number; timestamp: string; encrypted: boolean }>
> {
  try {
    const backupDir = await getBackupRootPath();
    if (!fs.existsSync(backupDir)) {
      return [];
    }

    const entries = fs.readdirSync(backupDir, { withFileTypes: true });
    const backups = entries
      .filter((e: any) => e.isFile() && e.name.startsWith('backup_') && e.name.endsWith('.zip'))
      .map((e: any) => {
        const filePath = path.join(backupDir, e.name);
        // 加密备份不是合法 ZIP，直接交给 AdmZip 只会抛错刷日志；先识别出来，
        // 跳过清单解析（时间戳走文件名兜底），并把 encrypted 标记透出给 UI 以便弹口令框。
        const encrypted = isEncryptedBackupFile(filePath);
        let timestamp = '';
        if (!encrypted) {
          try {
            const zip = new AdmZip(filePath);
            let manifestEntry = zip.getEntry('manifest.json');
            if (!manifestEntry) {
              manifestEntry = zip.getEntry('.backup_staging/manifest.json');
            }
            if (manifestEntry) {
              const manifest = JSON.parse(manifestEntry.getData().toString('utf-8'));
              timestamp = manifest.timestamp || '';
            }
          } catch (e) {
            // 清单损坏不应让整条备份记录不可用（下方还有文件名时间戳兜底），但必须留痕
            log.warn(`[备份] 读取备份清单失败(${filePath}):`, e);
          }
        }
        if (!timestamp) {
          const m = e.name.match(/^backup_(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})\.zip$/);
          if (m) {
            const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
            if (!Number.isNaN(d.getTime())) {
              timestamp = d.toISOString();
            }
          }
        }
        return {
          name: e.name,
          path: filePath,
          size: fs.statSync(filePath).size,
          timestamp,
          encrypted,
        };
      })
      .sort((a: any, b: any) => b.name.localeCompare(a.name));

    return backups;
  } catch {
    return [];
  }
}

export async function previewZipBackup(backupPath: string, password?: string): Promise<BackupPreview | null> {
  let opened: OpenedBackupZip;
  try {
    opened = await openBackupForRead(backupPath, password);
  } catch (e: any) {
    // 预览对"口令未提供"这类可控错误返回 null（UI 提示后重试），
    // 但把"口令错误"这类明确错误以抛错形式交给上层提示，避免静默显示"无法预览"。
    throw new Error(e?.message || '无法打开备份文件');
  }
  try {
    return await previewZipBackupInner(opened.zipPath);
  } finally {
    opened.cleanup();
  }
}

async function previewZipBackupInner(backupPath: string): Promise<BackupPreview | null> {
  try {
    if (!fs.existsSync(backupPath) || !backupPath.endsWith('.zip')) {
      return null;
    }

    const dataPath = await getAppDataPath();
    const tempExtractPath = path.join(dataPath, '.preview_temp');

    if (fs.existsSync(tempExtractPath)) {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
    }
    fs.mkdirSync(tempExtractPath, { recursive: true });

    try {
      await compressing.zip.uncompress(backupPath, tempExtractPath);
    } catch {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return null;
    }

    try {
      validateExtractedPaths(tempExtractPath);
    } catch {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return null;
    }

    let manifestPath = path.join(tempExtractPath, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      const subDirs = fs.readdirSync(tempExtractPath, { withFileTypes: true })
        .filter((e: any) => e.isDirectory())
        .map((e: any) => e.name);
      if (subDirs.length === 1) {
        const nestedManifest = path.join(tempExtractPath, subDirs[0], 'manifest.json');
        if (fs.existsSync(nestedManifest)) {
          const nestedDir = path.join(tempExtractPath, subDirs[0]);
          const entries = fs.readdirSync(nestedDir, { withFileTypes: true });
          for (const entry of entries) {
            const srcEntry = path.join(nestedDir, entry.name);
            const destEntry = path.join(tempExtractPath, entry.name);
            if (entry.isDirectory()) {
              fs.cpSync(srcEntry, destEntry, { recursive: true });
            } else {
              fs.copyFileSync(srcEntry, destEntry);
            }
          }
          fs.rmSync(nestedDir, { recursive: true, force: true });
          manifestPath = path.join(tempExtractPath, 'manifest.json');
        }
      }
    }

    if (!fs.existsSync(manifestPath)) {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return null;
    }

    let manifest: BackupManifest;
    try {
      const content = fs.readFileSync(manifestPath, 'utf-8');
      manifest = JSON.parse(content);
    } catch {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return null;
    }

    if (!SUPPORTED_BACKUP_VERSIONS.includes(manifest.version)) {
      log.error(`[备份] 预览失败：备份格式版本 ${manifest.version} 不受支持`);
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return null;
    }
    const versionWarning =
      manifest.appVersion && manifest.appVersion !== app.getVersion()
        ? `该备份由 v${manifest.appVersion} 生成，当前程序为 v${app.getVersion()}。增量恢复覆盖项目/成员/资产/测评记录/问题/重大隐患/采集数据及项目AI会话，测评点知识库不随项目迁移。`
        : undefined;

    const dbBackupPath = path.join(tempExtractPath, 'mlps.db');
    if (!fs.existsSync(dbBackupPath)) {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return null;
    }
    // S15：增量恢复同样校验数据库摘要，防止明文包被篡改后部分写回
    const digestError = verifyDatabaseDigest(dbBackupPath, manifest);
    if (digestError) {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      throw new Error(digestError);
    }

    let backupDb: Database.Database | null = null;
    try {
      backupDb = new Database(dbBackupPath, { readonly: true });

      const projects = backupDb.prepare('SELECT * FROM projects ORDER BY created_at DESC').all() as any[];
      const projectInfos: BackupProjectInfo[] = projects.map((p: any) => {
        const counts = backupDb!.prepare(`
          SELECT
            (SELECT COUNT(*) FROM project_members WHERE project_id = ?) as member_count,
            (SELECT COUNT(*) FROM assessment_records WHERE project_id = ?) as record_count,
            (SELECT COUNT(*) FROM assets WHERE project_id = ?) as asset_count
        `).get(p.id, p.id, p.id) as any;
        return {
          id: p.id,
          name: p.name,
          level: p.level,
          status: p.status,
          createdAt: p.created_at,
          memberCount: counts?.member_count || 0,
          recordCount: counts?.record_count || 0,
          assetCount: counts?.asset_count || 0,
        };
      });

      const totalRecords = backupDb.prepare('SELECT COUNT(*) as cnt FROM assessment_records').get() as any;
      const totalAssets = backupDb.prepare('SELECT COUNT(*) as cnt FROM assets').get() as any;

      backupDb.close();
      backupDb = null;

      fs.rmSync(tempExtractPath, { recursive: true, force: true });

      return {
        manifest,
        projects: projectInfos,
        totalRecords: totalRecords?.cnt || 0,
        totalAssets: totalAssets?.cnt || 0,
        versionWarning,
      };
    } catch {
      if (backupDb) {
        try {
          backupDb.close();
        } catch (closeErr) {
          log.warn('预览备份时关闭数据库连接失败:', closeErr);
        }
      }
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return null;
    }
  } catch {
    return null;
  }
}

export async function restoreFromZipBackupIncremental(
  backupPath: string,
  projectIds?: string[],
  password?: string
): Promise<BackupResult> {
  let opened: OpenedBackupZip;
  try {
    opened = await openBackupForRead(backupPath, password);
  } catch (e: any) {
    return { success: false, error: e?.message || '无法打开备份文件' };
  }
  try {
    return await restoreFromZipBackupIncrementalInner(opened.zipPath, projectIds);
  } finally {
    opened.cleanup();
  }
}

async function restoreFromZipBackupIncrementalInner(
  backupPath: string,
  projectIds?: string[]
): Promise<BackupResult> {
  // 声明在函数作用域，供 try 与 catch 共用：恢复失败时 catch 需要清理临时目录并关闭备份库句柄
  // （try 块内声明的变量在 catch 中不可见，因此回滚相关变量必须提升到函数作用域，与全量恢复一致）
  let tempExtractPath = '';
  try {
    if (!fs.existsSync(backupPath)) {
      return { success: false, error: '备份文件不存在' };
    }

    if (!backupPath.endsWith('.zip')) {
      return { success: false, error: '备份文件必须是.zip格式' };
    }

    const dataPath = await getAppDataPath();
    tempExtractPath = path.join(dataPath, '.restore_temp');

    if (fs.existsSync(tempExtractPath)) {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
    }
    fs.mkdirSync(tempExtractPath, { recursive: true });

    try {
      await compressing.zip.uncompress(backupPath, tempExtractPath);
    } catch {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return { success: false, error: '备份文件解压失败，文件可能已损坏' };
    }

    try {
      validateExtractedPaths(tempExtractPath);
    } catch (e: any) {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return { success: false, error: e.message || '备份文件包含非法路径' };
    }

    let manifestPath = path.join(tempExtractPath, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      const subDirs = fs.readdirSync(tempExtractPath, { withFileTypes: true })
        .filter((e: any) => e.isDirectory())
        .map((e: any) => e.name);
      if (subDirs.length === 1) {
        const nestedManifest = path.join(tempExtractPath, subDirs[0], 'manifest.json');
        if (fs.existsSync(nestedManifest)) {
          const nestedDir = path.join(tempExtractPath, subDirs[0]);
          const entries = fs.readdirSync(nestedDir, { withFileTypes: true });
          for (const entry of entries) {
            const srcEntry = path.join(nestedDir, entry.name);
            const destEntry = path.join(tempExtractPath, entry.name);
            if (entry.isDirectory()) {
              fs.cpSync(srcEntry, destEntry, { recursive: true });
            } else {
              fs.copyFileSync(srcEntry, destEntry);
            }
          }
          fs.rmSync(nestedDir, { recursive: true, force: true });
          manifestPath = path.join(tempExtractPath, 'manifest.json');
        }
      }
    }

    if (!fs.existsSync(manifestPath)) {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return { success: false, error: '备份文件中缺少 manifest.json，不是有效的备份' };
    }

    let manifest: BackupManifest;
    try {
      const content = fs.readFileSync(manifestPath, 'utf-8');
      manifest = JSON.parse(content);
    } catch {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return { success: false, error: 'manifest.json 解析失败，备份可能已损坏' };
    }

    if (!manifest.version || !manifest.contents) {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return { success: false, error: '备份清单格式无效' };
    }

    const versionError = checkBackupVersion(manifest);
    if (versionError) {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
      return { success: false, error: versionError };
    }

    const dbBackupPath = path.join(tempExtractPath, 'mlps.db');
    let restoredProjectIds: string[] = [];

    if (fs.existsSync(dbBackupPath)) {
      const fd = fs.openSync(dbBackupPath, 'r');
      const buffer = Buffer.alloc(16);
      fs.readSync(fd, buffer, 0, 16, 0);
      fs.closeSync(fd);
      if (!buffer.toString('utf8').startsWith('SQLite format 3')) {
        fs.rmSync(tempExtractPath, { recursive: true, force: true });
        return { success: false, error: '备份数据库文件格式无效' };
      }
      // 增量恢复同样必须校验数据库摘要：全量恢复与预览都已校验，
      // 此前增量路径漏掉这一步，篡改/损坏的明文包可被部分写回现网库。
      const digestError = verifyDatabaseDigest(dbBackupPath, manifest);
      if (digestError) {
        fs.rmSync(tempExtractPath, { recursive: true, force: true });
        return { success: false, error: digestError };
      }

      let backupDb: Database.Database;
      try {
        backupDb = new Database(dbBackupPath, { readonly: true });
      } catch {
        fs.rmSync(tempExtractPath, { recursive: true, force: true });
        return { success: false, error: '无法打开备份数据库' };
      }

      try {
        const db = getDb();

      let projectsToRestore: any[];
      if (projectIds && projectIds.length > 0) {
        const placeholders = projectIds.map(() => '?').join(',');
        projectsToRestore = backupDb.prepare(`SELECT * FROM projects WHERE id IN (${placeholders})`).all(...projectIds) as any[];
      } else {
        projectsToRestore = backupDb.prepare('SELECT * FROM projects').all() as any[];
      }

      if (projectsToRestore.length === 0) {
        backupDb.close();
        fs.rmSync(tempExtractPath, { recursive: true, force: true });
        return { success: false, error: '备份中没有找到要恢复的项目' };
      }

      const backupProjectIds = projectsToRestore.map((p: any) => p.id);

      // 所有数据库恢复操作包裹在事务中，保证原子性（中途失败自动回滚）
      db.transaction((tx) => {
        for (const project of projectsToRestore) {
          const existing = tx.select().from(schema.projects).where(eq(schema.projects.id, project.id)).get();
          if (existing) {
            tx.update(schema.projects)
              .set({
                name: project.name,
                projectNo: project.project_no,
                systemName: project.system_name,
                assessedUnit: project.assessed_unit,
                standardSystem: project.standard_system,
                levelCombo: project.level_combo,
                extensionType: project.extension_type,
                customerName: project.customer_name,
                assessor: project.assessor,
                startDate: project.start_date,
                endDate: project.end_date,
                description: project.description,
                level: project.level,
                status: project.status,
                standardId: project.standard_id,
                progress: project.progress,
                complianceRate: project.compliance_rate,
                assetCount: project.asset_count,
                updatedAt: project.updated_at,
              })
              .where(eq(schema.projects.id, project.id))
              .run();
          } else {
            tx.insert(schema.projects)
              .values({
                id: project.id,
                name: project.name,
                projectNo: project.project_no,
                systemName: project.system_name,
                assessedUnit: project.assessed_unit,
                standardSystem: project.standard_system,
                levelCombo: project.level_combo,
                extensionType: project.extension_type,
                customerName: project.customer_name,
                assessor: project.assessor,
                startDate: project.start_date,
                endDate: project.end_date,
                description: project.description,
                level: project.level,
                status: project.status,
                standardId: project.standard_id,
                progress: project.progress || 0,
                complianceRate: project.compliance_rate,
                assetCount: project.asset_count || 0,
                createdAt: project.created_at,
                updatedAt: project.updated_at,
              })
              .run();
          }
          restoredProjectIds.push(project.id);
        }

        const members = backupDb.prepare(`SELECT * FROM project_members WHERE project_id IN (${backupProjectIds.map(() => '?').join(',')})`).all(...backupProjectIds) as any[];
        for (const member of members) {
          const existing = tx.select().from(schema.projectMembers).where(eq(schema.projectMembers.id, member.id)).get();
          if (!existing) {
            tx.insert(schema.projectMembers)
              .values({
                id: member.id,
                projectId: member.project_id,
                userId: member.user_id,
                role: member.role,
                // M15：assigned_domains 此前漏恢复，成员负责的安全域静默丢失
                assignedDomains: member.assigned_domains || null,
                createdAt: member.created_at,
              })
              .run();
          }
        }

        const assets = backupDb.prepare(`SELECT * FROM assets WHERE project_id IN (${backupProjectIds.map(() => '?').join(',')})`).all(...backupProjectIds) as any[];
        for (const asset of assets) {
          const existing = tx.select().from(schema.assets).where(eq(schema.assets.id, asset.id)).get();
          if (existing) {
            tx.update(schema.assets)
              .set({
                name: asset.name,
                category: asset.category,
                os: asset.os,
                version: asset.version,
                deviceUsage: asset.device_usage,
                description: asset.description,
                quantity: asset.quantity,
                ip: asset.ip,
                importance: asset.importance,
                isVirtual: asset.is_virtual,
                dbSystem: asset.db_system,
                middleware: asset.middleware,
                isAssessmentTarget: asset.is_assessment_target,
                position: asset.position,
                responsiblePerson: asset.responsible_person,
                sortOrder: asset.sort_order,
                updatedAt: asset.updated_at,
              })
              .where(eq(schema.assets.id, asset.id))
              .run();
          } else {
            tx.insert(schema.assets)
              .values({
                id: asset.id,
                projectId: asset.project_id,
                name: asset.name,
                category: asset.category,
                os: asset.os,
                version: asset.version,
                deviceUsage: asset.device_usage,
                description: asset.description,
                quantity: asset.quantity || 1,
                ip: asset.ip,
                importance: asset.importance || 'medium',
                isVirtual: asset.is_virtual || 0,
                dbSystem: asset.db_system,
                middleware: asset.middleware,
                isAssessmentTarget: asset.is_assessment_target || 1,
                position: asset.position,
                responsiblePerson: asset.responsible_person,
                sortOrder: asset.sort_order || 0,
                createdAt: asset.created_at,
                updatedAt: asset.updated_at,
              })
              .run();
          }
        }

        const records = backupDb.prepare(`SELECT * FROM assessment_records WHERE project_id IN (${backupProjectIds.map(() => '?').join(',')})`).all(...backupProjectIds) as any[];
        for (const record of records) {
          const existing = tx.select().from(schema.assessmentRecords).where(eq(schema.assessmentRecords.id, record.id)).get();
          if (existing) {
            tx.update(schema.assessmentRecords)
              .set({
                result: record.result,
                evidence: record.evidence,
                findings: record.findings,
                method: record.method,
                commandOutput: record.command_output,
                screenshotPaths: record.screenshot_paths,
                assessor: record.assessor || null, // M15：测评人此前漏恢复
                assessmentDate: record.assessment_date,
                updatedAt: record.updated_at,
              })
              .where(eq(schema.assessmentRecords.id, record.id))
              .run();
          } else {
            tx.insert(schema.assessmentRecords)
              .values({
                id: record.id,
                projectId: record.project_id,
                itemId: record.item_id,
                assetId: record.asset_id || null,
                result: record.result,
                evidence: record.evidence,
                findings: record.findings,
                method: record.method,
                commandOutput: record.command_output,
                screenshotPaths: record.screenshot_paths,
                assessor: record.assessor || null, // M15：测评人此前漏恢复
                assessmentDate: record.assessment_date,
                createdAt: record.created_at,
                updatedAt: record.updated_at,
              })
              .run();
          }
        }

        const issues = backupDb.prepare(`SELECT * FROM issues WHERE project_id IN (${backupProjectIds.map(() => '?').join(',')})`).all(...backupProjectIds) as any[];
        for (const issue of issues) {
          const existing = tx.select().from(schema.issues).where(eq(schema.issues.id, issue.id)).get();
          if (existing) {
            tx.update(schema.issues)
              .set({
                issueTitle: issue.issue_title,
                issueDescription: issue.issue_description,
                riskLevel: issue.risk_level,
                status: issue.status,
                rectificationSuggestion: issue.rectification_suggestion,
                rectificationDeadline: issue.rectification_deadline,
                responsiblePerson: issue.responsible_person,
                fixedDescription: issue.fixed_description,
                fixedDate: issue.fixed_date,
                assessor: issue.assessor,
                evidenceFiles: issue.evidence_files,
                // 风险分析 11 列：增量恢复必须一并带回，否则风险分析页全部退回待分析
                riskLikelihood: issue.risk_likelihood,
                riskImpact: issue.risk_impact,
                riskScore: issue.risk_score,
                riskEvaluatedLevel: issue.risk_evaluated_level,
                riskThreat: issue.risk_threat,
                riskConsequence: issue.risk_consequence,
                riskStrategy: issue.risk_strategy,
                riskCountermeasure: issue.risk_countermeasure,
                riskResidual: issue.risk_residual,
                riskAnalyst: issue.risk_analyst,
                riskAnalyzedAt: issue.risk_analyzed_at,
                updatedAt: issue.updated_at,
              })
              .where(eq(schema.issues.id, issue.id))
              .run();
          } else {
            tx.insert(schema.issues)
              .values({
                id: issue.id,
                projectId: issue.project_id,
                assetId: issue.asset_id,
                itemId: issue.item_id,
                securityDomain: issue.security_domain,
                controlPoint: issue.control_point,
                controlName: issue.control_name,
                issueTitle: issue.issue_title,
                issueDescription: issue.issue_description,
                riskLevel: issue.risk_level || 'medium',
                status: issue.status || 'pending',
                rectificationSuggestion: issue.rectification_suggestion,
                rectificationDeadline: issue.rectification_deadline,
                responsiblePerson: issue.responsible_person,
                fixedDescription: issue.fixed_description,
                fixedDate: issue.fixed_date,
                assessor: issue.assessor,
                evidenceFiles: issue.evidence_files,
                riskLikelihood: issue.risk_likelihood,
                riskImpact: issue.risk_impact,
                riskScore: issue.risk_score,
                riskEvaluatedLevel: issue.risk_evaluated_level,
                riskThreat: issue.risk_threat,
                riskConsequence: issue.risk_consequence,
                riskStrategy: issue.risk_strategy,
                riskCountermeasure: issue.risk_countermeasure,
                riskResidual: issue.risk_residual,
                riskAnalyst: issue.risk_analyst,
                riskAnalyzedAt: issue.risk_analyzed_at,
                createdAt: issue.created_at,
                updatedAt: issue.updated_at,
              })
              .run();
          }
        }

        // 重大隐患判定存在独立表，增量恢复同样要带回（否则第五阶段判定全丢）
        const analysisTableExists = backupDb.prepare(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='major_risk_analysis'"
        ).get();
        if (analysisTableExists) {
          const analyses = backupDb.prepare(
            `SELECT * FROM major_risk_analysis WHERE project_id IN (${backupProjectIds.map(() => '?').join(',')})`
          ).all(...backupProjectIds) as any[];
          for (const a of analyses) {
            const exists = tx.select().from(schema.majorRiskAnalysis)
              .where(eq(schema.majorRiskAnalysis.id, a.id)).get();
            if (exists) {
              tx.update(schema.majorRiskAnalysis).set({
                projectId: a.project_id, issueId: a.issue_id,
                catalogId: a.catalog_id, catalogTitle: a.catalog_title,
                relevance: a.relevance, severity: a.severity, frequency: a.frequency,
                verdict: a.verdict || 'pending', conclusion: a.conclusion,
                analyst: a.analyst, analyzedAt: a.analyzed_at,
                reviewedAt: a.reviewed_at, source: a.source || 'manual',
                matchStatus: a.match_status, matchReason: a.match_reason,
                matchedAt: a.matched_at,
                updatedAt: a.updated_at,
              }).where(eq(schema.majorRiskAnalysis.id, a.id)).run();
            } else {
              tx.insert(schema.majorRiskAnalysis).values({
                id: a.id, projectId: a.project_id, issueId: a.issue_id,
                catalogId: a.catalog_id, catalogTitle: a.catalog_title,
                relevance: a.relevance, severity: a.severity, frequency: a.frequency,
                verdict: a.verdict || 'pending', conclusion: a.conclusion,
                analyst: a.analyst, analyzedAt: a.analyzed_at,
                reviewedAt: a.reviewed_at, source: a.source || 'manual',
                matchStatus: a.match_status, matchReason: a.match_reason,
                matchedAt: a.matched_at,
                createdAt: a.created_at, updatedAt: a.updated_at,
              }).run();
            }
          }
        }

        // L10：AI 会话属于项目数据（ai_conversations.project_id），增量恢复必须带上，
        // 否则把项目恢复到另一台机器后，该项目的对话历史全空。消息表按 conversation_id 关联。
        const convTableExists = backupDb.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ai_conversations'").get();
        const msgTableExists = backupDb.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ai_messages'").get();
        if (convTableExists) {
          const convs = backupDb.prepare(
            `SELECT * FROM ai_conversations WHERE project_id IN (${backupProjectIds.map(() => '?').join(',')}) OR project_id IS NULL`
          ).all(...backupProjectIds) as any[];
          for (const c of convs) {
            const exists = tx.select().from(schema.aiConversations).where(eq(schema.aiConversations.id, c.id)).get();
            const vals = {
              id: c.id, title: c.title, projectId: c.project_id || null,
              createdAt: c.created_at, updatedAt: c.updated_at,
            };
            if (exists) tx.update(schema.aiConversations).set(vals).where(eq(schema.aiConversations.id, c.id)).run();
            else tx.insert(schema.aiConversations).values(vals).run();
          }
          if (msgTableExists) {
            const msgs = backupDb.prepare('SELECT * FROM ai_messages').all() as any[];
            for (const m of msgs) {
              const exists = tx.select().from(schema.aiMessages).where(eq(schema.aiMessages.id, m.id)).get();
              const vals = {
                id: m.id, conversationId: m.conversation_id, role: m.role, content: m.content,
                suggestions: m.suggestions, attachments: m.attachments, createdAt: m.created_at,
              };
              if (exists) tx.update(schema.aiMessages).set(vals).where(eq(schema.aiMessages.id, m.id)).run();
              else tx.insert(schema.aiMessages).values(vals).run();
            }
          }
        }

        // M15：采集引擎全链路表 + 连接配置此前完全漏恢复。
        // 这些表与项目通过 project_id 或 task_id/asset_id 关联，恢复保持原 id（上面各表也如此），
        // 故按 where 条件从备份库原样 insert（已存在则 update），字段用 DB 列名直接映射。
        // columns 为 [DB列名, drizzle TS字段名] 对：drizzle .values() 只认 camelCase 字段名
        const backupAssetIds = (backupDb.prepare(`SELECT id FROM assets WHERE project_id IN (${backupProjectIds.map(() => '?').join(',')})`).all(...backupProjectIds) as any[]).map(r => r.id);
        const extraTables: Array<{
          name: string; table: any; whereCol: string; ids: string[];
          columns: Array<[string, string]>;
        }> = [
          {
            name: 'connection_profiles', table: schema.connectionProfiles,
            whereCol: 'asset_id', ids: backupAssetIds,
            columns: [['id','id'],['name','name'],['conn_type','connType'],['host','host'],['port','port'],['username','username'],['auth_method','authMethod'],['password_encrypted','passwordEncrypted'],['private_key_path','privateKeyPath'],['timeout_ms','timeoutMs'],['extra_config','extraConfig'],['asset_id','assetId'],['created_at','createdAt'],['updated_at','updatedAt']],
          },
          {
            name: 'asset_connections', table: schema.assetConnections,
            whereCol: 'asset_id', ids: backupAssetIds,
            columns: [['id','id'],['asset_id','assetId'],['connection_id','connectionId'],['command_scope','commandScope'],['created_at','createdAt']],
          },
          {
            name: 'collection_tasks', table: schema.collectionTasks,
            whereCol: 'project_id', ids: backupProjectIds,
            columns: [['id','id'],['project_id','projectId'],['asset_id','assetId'],['connection_id','connectionId'],['status','status'],['total_commands','totalCommands'],['completed_commands','completedCommands'],['progress','progress'],['started_at','startedAt'],['finished_at','finishedAt'],['created_by','createdBy'],['created_at','createdAt'],['updated_at','updatedAt']],
          },
        ];
        const restoreRows = (name: string, table: any, whereCol: string, ids: string[], columns: Array<[string, string]>) => {
          const tableExists = backupDb.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
          if (!tableExists || ids.length === 0) return;
          const rows = backupDb.prepare(
            `SELECT * FROM ${name} WHERE ${whereCol} IN (${ids.map(() => '?').join(',')})`
          ).all(...ids) as any[];
          for (const row of rows) {
            const values: Record<string, any> = {};
            for (const [dbCol, tsField] of columns) {
              if (dbCol in row) values[tsField] = row[dbCol];
            }
            const exists = tx.select().from(table).where(eq(table.id, row.id)).get();
            if (exists) tx.update(table).set(values).where(eq(table.id, row.id)).run();
            else tx.insert(table).values(values).run();
          }
        };
        for (const spec of extraTables) {
          restoreRows(spec.name, spec.table, spec.whereCol, spec.ids, spec.columns);
        }
        // 采集结果/文档按 task_id 关联：先取回本项目的任务 id，再按之恢复
        const backupTaskIds = (backupDb.prepare(`SELECT id FROM collection_tasks WHERE project_id IN (${backupProjectIds.map(() => '?').join(',')})`).all(...backupProjectIds) as any[]).map(r => r.id);
        restoreRows('collection_results', schema.collectionResults, 'task_id', backupTaskIds, [
          ['id','id'],['task_id','taskId'],['command_id','commandId'],['command','command'],['status','status'],['exit_code','exitCode'],['stdout','stdout'],['stderr','stderr'],['duration_ms','durationMs'],['parsed_data','parsedData'],['created_at','createdAt'],
        ]);
        restoreRows('collection_documents', schema.collectionDocuments, 'task_id', backupTaskIds, [
          ['id','id'],['task_id','taskId'],['project_id','projectId'],['asset_id','assetId'],['asset_name','assetName'],['host','host'],['file_path','filePath'],['title','title'],['created_at','createdAt'],
        ]);
      });
      } finally {
        backupDb.close();
      }

      log.info(`[增量恢复] 数据库恢复完成，共恢复 ${restoredProjectIds.length} 个项目`);
    }

    for (const dirName of BACKUP_DIRS) {
      if (!manifest.contents[dirName]) continue;

      const srcDir = path.join(tempExtractPath, dirName);
      const destDir = path.join(dataPath, dirName);

      if (fs.existsSync(srcDir)) {
        if (!fs.existsSync(destDir)) {
          fs.mkdirSync(destDir, { recursive: true });
        }
        const entries = fs.readdirSync(srcDir, { withFileTypes: true });
        for (const entry of entries) {
          const srcEntry = path.join(srcDir, entry.name);
          const destEntry = path.join(destDir, entry.name);
          if (entry.isDirectory()) {
            if (!fs.existsSync(destEntry)) {
              fs.cpSync(srcEntry, destEntry, { recursive: true });
            } else {
              const subEntries = fs.readdirSync(srcEntry, { withFileTypes: true });
              for (const subEntry of subEntries) {
                const srcSub = path.join(srcEntry, subEntry.name);
                const destSub = path.join(destEntry, subEntry.name);
                if (subEntry.isDirectory()) {
                  if (!fs.existsSync(destSub)) {
                    fs.cpSync(srcSub, destSub, { recursive: true });
                  }
                } else {
                  fs.copyFileSync(srcSub, destSub);
                }
              }
            }
          } else {
            fs.copyFileSync(srcEntry, destEntry);
          }
        }
      }
    }

    fs.rmSync(tempExtractPath, { recursive: true, force: true });

    log.info(`[增量恢复] 完整恢复完成: ${backupPath}`);

    return { success: true, mode: 'incremental', restoredProjectIds };
  } catch (error: any) {
    log.error('[增量恢复] 失败:', error);
    // 清理解压临时目录，避免残留的 .restore_temp 污染数据目录
    // （备份数据库句柄已在上方 try/finally 中关闭，无需在此处理）
    if (fs.existsSync(tempExtractPath)) {
      fs.rmSync(tempExtractPath, { recursive: true, force: true });
    }
    return { success: false, error: error.message || '恢复失败' };
  }
}

export async function checkAndPerformAutoBackup(): Promise<void> {
  try {
    const db = getDb();
    const settings = await db.query.systemSettings.findFirst();
    if (!settings || settings.autoBackupEnabled !== 1) {
      return;
    }

    const backupPath = await getBackupRootPath();
    if (!fs.existsSync(backupPath)) {
      fs.mkdirSync(backupPath, { recursive: true });
    }

    const files = fs.readdirSync(backupPath)
      .filter((f: string) => f.endsWith('.db') || f.endsWith('.zip'))
      .map((f: string) => {
        const stat = fs.statSync(join(backupPath, f));
        return { name: f, mtime: stat.mtime.getTime() };
      })
      .sort((a: { mtime: number }, b: { mtime: number }) => b.mtime - a.mtime);

    if (files.length > 0) {
      const lastBackupTime = files[0].mtime;
      const now = Date.now();
      const daysSinceLast = (now - lastBackupTime) / (1000 * 60 * 60 * 24);
      if (daysSinceLast < (settings.autoBackupDays || 7)) {
        return;
      }
    }

    const result = await createFullBackup();
    if (result.success) {
      log.info('自动备份完成');
    }
  } catch (error) {
    log.error('自动备份失败:', error);
  }
}
