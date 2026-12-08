import Database from 'better-sqlite3';
import { drizzle, BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { join, dirname } from 'path';
import * as fs from 'fs';
import log from 'electron-log';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';
import * as schema from './schema';
import { runMigrations } from './migrator';
import { getDbPath, getAppDataPath, getAppDataPathSync } from '../main/paths';
import { eq, count, is, inArray, Table, getTableName, getTableColumns } from 'drizzle-orm';

let db: BetterSQLite3Database<typeof schema> | null = null;
let sqliteInstance: Database.Database | null = null;

export function getDb(): BetterSQLite3Database<typeof schema> {
  if (!db) {
    throw new Error('Database not initialized');
  }
  return db;
}


export function closeDb(): void {
  if (sqliteInstance) {
    try {
      walCheckpoint();
      sqliteInstance.close();
      log.info('数据库已关闭');
    } catch (e) {
      log.error('关闭数据库失败:', e);
    } finally {
      sqliteInstance = null;
      db = null;
    }
  }
}

export interface WalCheckpointResult {
  busy: number;
  log: number;
  checkpointed: number;
}

/**
 * 将 WAL 内容写回主库文件并截断。
 * 返回 checkpoint 结果供调用方判断：`busy !== 0` 表示有并发连接占用，
 * checkpoint 未完全完成，此时直接 copyFileSync 主库文件会漏掉仍在 WAL 里的事务。
 */
export function walCheckpoint(): WalCheckpointResult | null {
  if (!sqliteInstance) return null;
  try {
    const rows = sqliteInstance.pragma('wal_checkpoint(TRUNCATE)') as Array<{
      busy: number;
      log: number;
      checkpointed: number;
    }>;
    const result = rows && rows[0] ? rows[0] : { busy: 0, log: 0, checkpointed: 0 };
    if (result.busy !== 0) {
      log.warn(`WAL checkpoint 未完全完成(busy=${result.busy}, log=${result.log})，可能存在并发写入`);
    } else {
      log.info('WAL checkpoint 完成');
    }
    return result;
  } catch (e) {
    log.error('WAL checkpoint 失败:', e);
    return null;
  }
}

/**
 * 暴露底层 better-sqlite3 实例。
 * 备份需要用它自带的 `backup()` API —— 该 API 走 SQLite 在线备份协议，
 * 即使 WAL 中仍有未 checkpoint 的事务也能产出一致快照，比 copyFileSync 主库文件可靠。
 */
export function getSqlite(): Database.Database | null {
  return sqliteInstance;
}

const MIGRATION_RECOVERY_THRESHOLD = 3;

export async function initDatabase(): Promise<void> {
  try {
    await getAppDataPath();
    const dbPath = getDbPath();
    log.info('初始化数据库:', dbPath);

    // 兜底：确保数据库文件所在目录存在，避免 better-sqlite3 因父目录缺失而报 "directory does not exist"
    const dbDir = dirname(dbPath);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }

    const sqlite = new Database(dbPath);
    sqliteInstance = sqlite;

    sqlite.pragma('journal_mode = WAL');
    sqlite.pragma('synchronous = NORMAL');
    sqlite.pragma('cache_size = -20000');
    sqlite.pragma('temp_store = MEMORY');
    sqlite.pragma('foreign_keys = ON');
    sqlite.pragma('busy_timeout = 5000');

    db = drizzle(sqlite, { schema });

    const bundledMigrationsPath = join(__dirname, 'migrations');
    // dev 下产物目录可能没有静态 SQL（复制插件只在 build 阶段执行），回退到源码目录；
    // 打包后源码目录不存在，自然以产物目录为准。
    const sourceMigrationsPath = join(process.cwd(), 'electron', 'db', 'migrations');
    const migrationsPath = fs.existsSync(join(bundledMigrationsPath, 'meta', '_journal.json'))
      ? bundledMigrationsPath
      : (fs.existsSync(join(sourceMigrationsPath, 'meta', '_journal.json'))
        ? sourceMigrationsPath
        : bundledMigrationsPath);
    const metaJournalPath = join(migrationsPath, 'meta', '_journal.json');

    // M2 修复：先跑迁移，再跑 autoCreateTables 兜底。
    // 旧顺序先 autoCreateTables 建出 projects，导致 migrator 的 hasExistingSchema()
    // 把全新库误判成存量库、把所有迁移 baseline 登记为"已应用"却不执行任何 SQL
    // ——迁移文件形同虚设，以后只写 SQL 迁移不带 JS 兜底就会静默不生效。
    // 新顺序下：全新库真正执行建表 SQL；存量库仍走 baseline（不重放历史 DDL）；
    // autoCreateTables 随后用 CREATE IF NOT EXISTS + 判存补列兜底，保证幂等。
    if (fs.existsSync(metaJournalPath)) {
      try {
        log.info('执行数据库迁移:', migrationsPath);
        runMigrations(sqlite, migrationsPath);
        log.info('数据库迁移完成');
      } catch (migrateError) {
        log.error('数据库迁移失败，尝试恢复:', migrateError);
        await recoverFromMigrationError(sqlite, migrationsPath, migrateError);
      }
    } else {
      log.info('未找到迁移文件，仅使用自动建表');
    }

    // 权威兜底建表路径：无条件执行，覆盖迁移未涉及的补列逻辑（幂等）。
    await autoCreateTables(sqlite);

    // 兼容旧库补列：必须无条件执行（详见 ensureCompatColumns 注释）
    ensureCompatColumns(sqlite);
    migrateAiConfigsTable(sqlite);
    ensureCollectionTables(sqlite);
    ensureExternalLinkTables(sqlite);
    ensureProjectGroupTables(sqlite);
    createIndexes(sqlite);
    detectSchemaDrift(sqlite);
    // 孤儿检测放在迁移/补列之后，避免把"表刚建好还没灌数据"误判为孤儿
    if (orphanCheckDue()) {
      detectOrphanData(sqlite);
    }
    await initDefaultData();
    await initStandardLibrary();
    await initKnowledgeBase();
    await initCommandLibrary();
    await initMajorRiskCatalog();
    await initCheckpointSeeds();
    await initDengbaoKnowledge();

    log.info('数据库初始化成功');
  } catch (error) {
    log.error('数据库初始化失败:', error);
    throw error;
  }
}

/**
 * 迁移失败后的恢复：重试若干次（应对并发锁等瞬时错误），仍失败则降级为兼容建表。
 *
 * 关键修正（P1-11）：降级前必须把**原始异常**落到日志。
 * 原实现只留一行"自动恢复失败"，真正的根因（哪条 SQL、哪个列冲突）被完全吞掉，
 * 应用却照常启动 —— 数据库卡在半迁移状态，排障时无从下手。
 * 现在原始错误与最后一次恢复错误都以 error 级输出，并由 detectSchemaDrift 二次校验兜底。
 */
async function recoverFromMigrationError(
  sqlite: Database.Database,
  migrationsPath: string,
  originalError?: unknown
): Promise<void> {
  let lastError: unknown = originalError;
  for (let attempt = 1; attempt <= MIGRATION_RECOVERY_THRESHOLD; attempt++) {
    try {
      log.info(`迁移恢复尝试 ${attempt}/${MIGRATION_RECOVERY_THRESHOLD}`);
      runMigrations(sqlite, migrationsPath);
      log.info('迁移恢复成功');
      return;
    } catch (err) {
      lastError = err;
      log.warn(`恢复尝试 ${attempt} 失败:`, err);
    }
  }
  log.error(
    '数据库迁移未能完成，已降级为兼容模式建表：结构可能不完整，请检查后续的结构漂移告警。' +
      '原始迁移错误:',
    originalError
  );
  if (lastError && lastError !== originalError) {
    log.error('最后一次恢复尝试的错误:', lastError);
  }
  await autoCreateTables(sqlite);
}

async function autoCreateTables(sqlite: Database.Database): Promise<void> {
  log.info('执行自动建表（兼容模式）...');

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      real_name TEXT NOT NULL,
      email TEXT,
      phone TEXT,
      role TEXT NOT NULL DEFAULT 'assessor',
      is_active INTEGER NOT NULL DEFAULT 1,
      must_change_password INTEGER NOT NULL DEFAULT 1,
      last_login_at TEXT,
      -- 统一使用 ISO-8601（UTC）格式，与业务代码写入的 new Date().toISOString() 一致。
      -- 此前混用 datetime('now','localtime')（输出 "YYYY-MM-DD HH:MM:SS"），
      -- 而空格(0x20) < 'T'(0x54)，TEXT 比较会导致 ORDER BY created_at 结果错误。
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      project_no TEXT,
      system_name TEXT NOT NULL,
      assessed_unit TEXT,
      standard_system TEXT,
      level_combo TEXT,
      extension_type TEXT,
      level INTEGER NOT NULL,
      standard_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      customer_name TEXT,
      assessor TEXT,
      start_date TEXT,
      end_date TEXT,
      description TEXT,
      asset_count INTEGER NOT NULL DEFAULT 0,
      compliance_rate REAL,
      progress INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_members (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'assessor',
      assigned_domains TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assets (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      category TEXT NOT NULL,
      name TEXT NOT NULL,
      os TEXT,
      version TEXT,
      device_usage TEXT,
      description TEXT,
      quantity INTEGER NOT NULL DEFAULT 1,
      ip TEXT,
      importance TEXT NOT NULL DEFAULT 'medium',
      is_virtual INTEGER NOT NULL DEFAULT 0,
      db_system TEXT,
      middleware TEXT,
      is_assessment_target INTEGER NOT NULL DEFAULT 1,
      position TEXT,
      responsible_person TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS standards (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      code TEXT UNIQUE NOT NULL,
      version TEXT NOT NULL,
      description TEXT,
      grade INTEGER NOT NULL DEFAULT 3,
      domain_count INTEGER NOT NULL DEFAULT 0,
      item_count INTEGER NOT NULL DEFAULT 0,
      is_default INTEGER NOT NULL DEFAULT 0,
      standard_type TEXT NOT NULL DEFAULT 'national',
      industry TEXT,
      level_combo TEXT,
      source TEXT NOT NULL DEFAULT 'builtin',
      preset_template TEXT,
      domains_meta TEXT,
      preset_method TEXT DEFAULT 'check',
      column_map TEXT,
      -- 同上：统一 ISO-8601，避免与业务代码写入的时间戳格式不一致导致排序错误
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );

    CREATE TABLE IF NOT EXISTS assessment_items (
      id TEXT PRIMARY KEY,
      standard_id TEXT NOT NULL,
      domain TEXT NOT NULL,
      control_point TEXT NOT NULL,
      control_name TEXT NOT NULL,
      requirement TEXT NOT NULL,
      min_level INTEGER NOT NULL DEFAULT 2,
      max_level INTEGER NOT NULL DEFAULT 4,
      extension_type TEXT NOT NULL DEFAULT 'general',
      is_high_risk INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      parent_id TEXT
    );

    CREATE TABLE IF NOT EXISTS assessment_records (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      asset_id TEXT,
      result TEXT NOT NULL DEFAULT 'untested',
      method TEXT NOT NULL DEFAULT 'check',
      command_output TEXT,
      evidence TEXT,
      findings TEXT,
      assessor TEXT,
      assessment_date TEXT,
      screenshot_paths TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS issues (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      asset_id TEXT,
      item_id TEXT,
      security_domain TEXT NOT NULL,
      control_point TEXT NOT NULL,
      control_name TEXT NOT NULL,
      issue_title TEXT NOT NULL,
      issue_description TEXT NOT NULL,
      risk_level TEXT NOT NULL DEFAULT 'medium',
      status TEXT NOT NULL DEFAULT 'pending',
      rectification_suggestion TEXT,
      rectification_deadline TEXT,
      responsible_person TEXT,
      fixed_description TEXT,
      fixed_date TEXT,
      assessor TEXT,
      evidence_files TEXT,
      risk_likelihood TEXT,
      risk_impact TEXT,
      risk_score INTEGER,
      risk_evaluated_level TEXT,
      risk_threat TEXT,
      risk_consequence TEXT,
      risk_strategy TEXT,
      risk_countermeasure TEXT,
      risk_residual TEXT,
      risk_analyst TEXT,
      risk_analyzed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS major_risk_catalog (
      id TEXT PRIMARY KEY,
      code TEXT,
      title TEXT NOT NULL,
      category TEXT,
      criteria TEXT,
      keywords TEXT,
      source TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS major_risk_catalog_enabled_idx ON major_risk_catalog (enabled);

    CREATE TABLE IF NOT EXISTS major_risk_analysis (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      issue_id TEXT NOT NULL,
      catalog_id TEXT,
      catalog_title TEXT,
      relevance TEXT,
      severity TEXT,
      frequency TEXT,
      verdict TEXT NOT NULL DEFAULT 'pending',
      conclusion TEXT,
      analyst TEXT,
      analyzed_at TEXT,
      reviewed_at TEXT,
      source TEXT NOT NULL DEFAULT 'manual',
      match_status TEXT,
      match_reason TEXT,
      matched_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS major_risk_analysis_project_idx ON major_risk_analysis (project_id);
    CREATE UNIQUE INDEX IF NOT EXISTS major_risk_analysis_issue_unique ON major_risk_analysis (issue_id);

    CREATE TABLE IF NOT EXISTS knowledge_categories (
      id TEXT PRIMARY KEY,
      parent_id TEXT,
      name TEXT NOT NULL,
      icon TEXT,
      icon_color TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      document_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS knowledge_documents (
      id TEXT PRIMARY KEY,
      category_id TEXT NOT NULL,
      title TEXT NOT NULL,
      type TEXT NOT NULL,
      file_path TEXT,
      content TEXT,
      description TEXT,
      version TEXT DEFAULT '1.0',
      tags TEXT,
      reference_count INTEGER NOT NULL DEFAULT 0,
      upload_date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS knowledge_commands (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      target TEXT NOT NULL,
      command TEXT NOT NULL,
      description TEXT NOT NULL,
      os TEXT NOT NULL,
      brand TEXT NOT NULL DEFAULT '',
      device_type TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '',
      sub_category TEXT NOT NULL DEFAULT '',
      is_favorite INTEGER NOT NULL DEFAULT 0,
      reference_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS report_templates (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT,
      description TEXT,
      content TEXT NOT NULL,
      variables TEXT,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_configs (
      id TEXT PRIMARY KEY DEFAULT 'default',
      provider TEXT DEFAULT 'openai',
      api_key TEXT,
      api_base TEXT,
      model TEXT DEFAULT 'gpt-4o-mini',
      -- P2-15：默认值曾为 0.3，与 schema.ts 声明的 0.7 不一致。
      -- 本 CREATE TABLE 走「迁移缺失/降级」路径，与迁移 SQL 建出的库默认值不同会导致
      -- 同一份代码在两种路径下 AI 生成温度不同，且排查时极难察觉。统一为 0.7。
      temperature REAL NOT NULL DEFAULT 0.7,
      ocr_provider TEXT DEFAULT 'tesseract',
      ocr_api_key TEXT,
      enable_ai INTEGER NOT NULL DEFAULT 0,
      privacy_mode INTEGER NOT NULL DEFAULT 0,
      sensitive_words TEXT,
      mode TEXT DEFAULT 'cloud',
      ollama_model TEXT,
      ollama_url TEXT DEFAULT 'http://localhost:11434',
      local_engine TEXT DEFAULT 'ollama',
      herdsman_url TEXT DEFAULT 'http://localhost:8080',
      herdsman_model TEXT,
      ocr_preprocess INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      id TEXT PRIMARY KEY DEFAULT 'default',
      db_version INTEGER NOT NULL DEFAULT 1,
      theme TEXT DEFAULT 'light',
      language TEXT DEFAULT 'zh-CN',
      auto_backup_enabled INTEGER NOT NULL DEFAULT 1,
      auto_backup_days INTEGER NOT NULL DEFAULT 7,
      data_path TEXT,
      -- P2-15：原默认 'gb-t-22239-2019-l3' 在种子标准库中并不存在，
      -- 新建库会得到一个指向空标准的默认值。与 schema.ts 对齐为空串，由业务侧动态解析。
      default_standard TEXT DEFAULT '',
      standard_data_version INTEGER NOT NULL DEFAULT 1,
      major_risk_seed_version INTEGER NOT NULL DEFAULT 0,
      checkpoint_seed_version INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS operation_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      username TEXT,
      action TEXT NOT NULL,
      module TEXT NOT NULL,
      target_id TEXT,
      target_name TEXT,
      description TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS external_links (
      id TEXT PRIMARY KEY,
      link_key TEXT,
      title TEXT NOT NULL,
      url TEXT NOT NULL,
      group_name TEXT NOT NULL DEFAULT '自定义',
      description TEXT NOT NULL DEFAULT '',
      icon_text TEXT,
      network_zone TEXT NOT NULL DEFAULT 'internet',
      is_builtin INTEGER NOT NULL DEFAULT 0,
      is_hidden INTEGER NOT NULL DEFAULT 0,
      is_favorite INTEGER NOT NULL DEFAULT 0,
      is_stale INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      scope TEXT NOT NULL DEFAULT 'global',
      owner_id TEXT,
      last_opened_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_conversations (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      project_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      suggestions TEXT,
      attachments TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assessment_checkpoints (
      id TEXT PRIMARY KEY,
      semantic_key TEXT NOT NULL,
      device_key TEXT NOT NULL DEFAULT '',
      domain TEXT,
      control_point TEXT,
      requirement TEXT NOT NULL,
      checkpoints TEXT NOT NULL DEFAULT '[]',
      judgment_criteria TEXT,
      standard_type TEXT,
      min_level INTEGER NOT NULL DEFAULT 2,
      max_level INTEGER NOT NULL DEFAULT 4,
      source TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS assessment_checkpoints_semantic_idx
      ON assessment_checkpoints(semantic_key);
    CREATE INDEX IF NOT EXISTS assessment_checkpoints_control_point_idx
      ON assessment_checkpoints(control_point);

    CREATE INDEX IF NOT EXISTS ai_conversations_updated_idx ON ai_conversations(updated_at);
    CREATE INDEX IF NOT EXISTS ai_conversations_project_idx ON ai_conversations(project_id);
    CREATE INDEX IF NOT EXISTS ai_messages_conversation_idx ON ai_messages(conversation_id, created_at);

  `);

  // 兼容旧库：standards 表已存在但缺新字段时补齐（CREATE TABLE IF NOT EXISTS 不更新已存在表）
  try {
    const stdCols = sqlite.prepare("PRAGMA table_info(standards)").all() as Array<{ name: string }>;
    const stdColNames = stdCols.map(c => c.name);
    const newStdCols: Array<{ name: string; ddl: string }> = [
      { name: 'standard_type', ddl: "ALTER TABLE standards ADD COLUMN standard_type TEXT NOT NULL DEFAULT 'national'" },
      { name: 'industry', ddl: 'ALTER TABLE standards ADD COLUMN industry TEXT' },
      { name: 'source', ddl: "ALTER TABLE standards ADD COLUMN source TEXT NOT NULL DEFAULT 'builtin'" },
      { name: 'preset_template', ddl: 'ALTER TABLE standards ADD COLUMN preset_template TEXT' },
      { name: 'domains_meta', ddl: 'ALTER TABLE standards ADD COLUMN domains_meta TEXT' },
      { name: 'preset_method', ddl: "ALTER TABLE standards ADD COLUMN preset_method TEXT DEFAULT 'check'" },
      { name: 'column_map', ddl: 'ALTER TABLE standards ADD COLUMN column_map TEXT' },
    ];
    for (const col of newStdCols) {
      if (!stdColNames.includes(col.name)) {
        sqlite.exec(col.ddl);
        log.info(`已添加 ${col.name} 列到 standards 表`);
      }
    }
  } catch (err) {
    log.warn('standards 表字段迁移失败:', err);
  }

  // 兼容旧库：assessment_checkpoints 已存在但缺「判断标准/标准类型」时补齐
  // （CREATE TABLE IF NOT EXISTS 不会更新已存在的表；迁移 0013 只对新库执行）
  try {
    const cpCols = sqlite.prepare("PRAGMA table_info(assessment_checkpoints)").all() as Array<{ name: string }>;
    const cpColNames = cpCols.map(c => c.name);
    for (const col of [
      { name: 'judgment_criteria', ddl: 'ALTER TABLE assessment_checkpoints ADD COLUMN judgment_criteria TEXT' },
      { name: 'standard_type', ddl: 'ALTER TABLE assessment_checkpoints ADD COLUMN standard_type TEXT' },
      { name: 'min_level', ddl: 'ALTER TABLE assessment_checkpoints ADD COLUMN min_level INTEGER NOT NULL DEFAULT 2' },
      { name: 'max_level', ddl: 'ALTER TABLE assessment_checkpoints ADD COLUMN max_level INTEGER NOT NULL DEFAULT 4' },
    ]) {
      if (!cpColNames.includes(col.name)) {
        sqlite.exec(col.ddl);
        log.info(`已添加 ${col.name} 列到 assessment_checkpoints 表`);
      }
    }
  } catch (err) {
    log.warn('assessment_checkpoints 表字段迁移失败:', err);
  }

  // 适用等级纳入唯一键：旧库的两列唯一键会让二级/三级同名条目互相覆盖。
  // 无条件重建（DROP + CREATE IF NOT EXISTS），存量行的 2~4 区间与原唯一键语义一致。
  try {
    sqlite.exec('DROP INDEX IF EXISTS assessment_checkpoints_semantic_device_unique');
    sqlite.exec(`CREATE UNIQUE INDEX IF NOT EXISTS assessment_checkpoints_semantic_level_unique
      ON assessment_checkpoints(semantic_key, device_key, min_level, max_level)`);
  } catch (err) {
    log.warn('assessment_checkpoints 唯一索引重建失败:', err);
  }

  log.info('自动建表完成');
}

/**
 * 外链模块建表兜底：无条件、幂等执行。
 *
 * 迁移账本（__drizzle_migrations）只在 SQL 文件 hash 变化时执行一次；若用户曾手动删表、
 * 或从旧备份恢复过一份不含外链表的库，账本却仍标记 0003 已完成，表不会自己回来，
 * 运行时会直接抛 "no such table: external_links"。这类结构必须像补列一样每次启动兜底。
 */
function ensureExternalLinkTables(sqlite: Database.Database): void {
  try {
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS external_links (
        id TEXT PRIMARY KEY,
        link_key TEXT,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        group_name TEXT NOT NULL DEFAULT '自定义',
        description TEXT NOT NULL DEFAULT '',
        icon_text TEXT,
        network_zone TEXT NOT NULL DEFAULT 'internet',
        is_builtin INTEGER NOT NULL DEFAULT 0,
        is_hidden INTEGER NOT NULL DEFAULT 0,
        is_favorite INTEGER NOT NULL DEFAULT 0,
        is_stale INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        scope TEXT NOT NULL DEFAULT 'global',
        owner_id TEXT,
        last_opened_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  } catch (err) {
    log.warn('外链模块建表兜底失败:', err);
  }
}

/**
 * 项目分组层：建表 / 补列 / 存量回填兜底（无条件、幂等执行）。
 *
 * 与 ensureExternalLinkTables 同理：迁移账本只在 0004 首次执行时建表，
 * 若用户从旧备份恢复了一份不含 project_groups 的库、或手动删过表/列，
 * 账本仍标记完成，结构不会自己回来。因此每次启动都兜底一次。
 *
 * 回填规则：group_id 为空的历史项目，各自生成一个同名项目分组，把项目级字段
 * 复制过去；系统行（projects）本身除 group_id 外一个字段都不改，
 * 资产 / 测评记录 / 问题 / 附件自然跟着原 project_id 留在原系统里。
 * 用事务包裹「建分组 + 回写 group_id」，避免中途失败留下半个未关联的项目。
 */
function ensureProjectGroupTables(sqlite: Database.Database): void {
  try {
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS project_groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        project_no TEXT,
        assessed_unit TEXT,
        customer_name TEXT,
        assessor TEXT,
        start_date TEXT,
        end_date TEXT,
        description TEXT,
        status TEXT NOT NULL DEFAULT 'draft',
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    const projectCols = sqlite.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>;
    if (!projectCols.some(c => c.name === 'group_id')) {
      sqlite.exec('ALTER TABLE projects ADD COLUMN group_id TEXT');
      log.info('已为 projects 添加 group_id 列');
    }
    // 系统拓扑图（迁移 0011 的启动兜底）：旧库缺列时补建，保证升级/新装都能用
    if (!projectCols.some(c => c.name === 'topology_attachments')) {
      sqlite.exec('ALTER TABLE projects ADD COLUMN topology_attachments TEXT');
      log.info('已为 projects 添加 topology_attachments 列');
    }
    if (!projectCols.some(c => c.name === 'topology_description')) {
      sqlite.exec('ALTER TABLE projects ADD COLUMN topology_description TEXT');
      log.info('已为 projects 添加 topology_description 列');
    }

    sqlite.exec(`
      CREATE INDEX IF NOT EXISTS project_group_status_idx ON project_groups(status);
      CREATE INDEX IF NOT EXISTS project_group_ref_idx ON projects(group_id);
    `);

    const legacy = sqlite.prepare(`
      SELECT id, name, project_no, assessed_unit, customer_name, assessor,
             start_date, end_date, description, status, created_at, updated_at
      FROM projects
      WHERE group_id IS NULL OR group_id = ''
    `).all() as Array<{
      id: string; name: string; project_no: string | null; assessed_unit: string | null;
      customer_name: string | null; assessor: string | null; start_date: string | null;
      end_date: string | null; description: string | null; status: string;
      created_at: string; updated_at: string;
    }>;

    if (legacy.length === 0) return;

    const insertGroup = sqlite.prepare(`
      INSERT INTO project_groups (
        id, name, project_no, assessed_unit, customer_name, assessor,
        start_date, end_date, description, status, sort_order, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `);
    const linkProject = sqlite.prepare("UPDATE projects SET group_id = ? WHERE id = ? AND (group_id IS NULL OR group_id = '')");

    const backfill = sqlite.transaction(() => {
      for (const p of legacy) {
        const groupId = randomUUID();
        insertGroup.run(
          groupId, p.name, p.project_no, p.assessed_unit, p.customer_name, p.assessor,
          p.start_date, p.end_date, p.description, p.status, p.created_at, p.updated_at,
        );
        linkProject.run(groupId, p.id);
      }
    });
    backfill();
    log.info(`[项目分组] 已为 ${legacy.length} 个历史项目建立同名分组（业务数据未改动）`);
  } catch (err) {
    log.warn('项目分组结构兜底失败:', err);
  }
}

/**
 * 兼容旧库的"补列"迁移。
 *
 * 这些 ALTER 原先写在 autoCreateTables() 内，而该函数历史上仅在 _journal.json
 * 不存在时才执行：一旦打包产物带上迁移目录（或 dev 回退到源码迁移目录），
 * 升级用户的库就不再走 autoCreateTables，这些列永远不会创建 —— 而 schema.ts 已声明
 * 它们、业务代码也会真实写入（如 operation_logs.detail_json），结果是运行时
 * "no such column"。因此这里必须无条件执行，且与 drizzle 迁移账本解耦。
 *
 * 注：现在 autoCreateTables() 已改为无条件执行，但本函数仍要保留 —— 迁移账本只记一次，
 * 用户从旧备份恢复一份缺列的库时账本仍标记完成，只有无条件兜底能自愈。
 *
 * 全部为幂等操作：先 PRAGMA table_info 判断列是否存在。
 */
function ensureCompatColumns(sqlite: Database.Database): void {
  const addColumnIfMissing = (
    table: string,
    column: string,
    ddl: string,
    label: string
  ): void => {
    try {
      const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
      if (cols.some(c => c.name === column)) return;
      sqlite.exec(ddl);
      log.info(`已添加 ${column} 列到 ${table} 表（${label}）`);
    } catch (err) {
      log.warn(`${table} 表 ${column} 迁移失败:`, err);
    }
  };

  // 操作日志审计详情（Phase 4 标准导入/导出审计）
  addColumnIfMissing('operation_logs', 'detail_json',
    'ALTER TABLE operation_logs ADD COLUMN detail_json TEXT', '兼容旧库');

  // 命令库行业维度
  addColumnIfMissing('knowledge_commands', 'industry',
    "ALTER TABLE knowledge_commands ADD COLUMN industry TEXT NOT NULL DEFAULT ''", '兼容旧库');

  // 风险分析（0005）：所有列可空，无需默认值，直接 ALTER 即可。
  // 必须无条件兜底：用户可能从旧备份恢复一份缺列的库而迁移账本已标记完成。
  const RISK_ANALYSIS_COLUMNS: Array<[string, string]> = [
    ['risk_likelihood', 'ALTER TABLE issues ADD COLUMN risk_likelihood TEXT'],
    ['risk_impact', 'ALTER TABLE issues ADD COLUMN risk_impact TEXT'],
    ['risk_score', 'ALTER TABLE issues ADD COLUMN risk_score INTEGER'],
    ['risk_evaluated_level', 'ALTER TABLE issues ADD COLUMN risk_evaluated_level TEXT'],
    ['risk_threat', 'ALTER TABLE issues ADD COLUMN risk_threat TEXT'],
    ['risk_consequence', 'ALTER TABLE issues ADD COLUMN risk_consequence TEXT'],
    ['risk_strategy', 'ALTER TABLE issues ADD COLUMN risk_strategy TEXT'],
    ['risk_countermeasure', 'ALTER TABLE issues ADD COLUMN risk_countermeasure TEXT'],
    ['risk_residual', 'ALTER TABLE issues ADD COLUMN risk_residual TEXT'],
    ['risk_analyst', 'ALTER TABLE issues ADD COLUMN risk_analyst TEXT'],
    ['risk_analyzed_at', 'ALTER TABLE issues ADD COLUMN risk_analyzed_at TEXT'],
  ];
  for (const [column, ddl] of RISK_ANALYSIS_COLUMNS) {
    addColumnIfMissing('issues', column, ddl, '风险分析 0005');
  }

  // 重大风险隐患第一阶段识别（0012）：与迁移并行保留无条件兜底，
  // 防止旧备份恢复后账本已完成但列缺失，运行时报 no such column。
  const MAJOR_RISK_MATCH_COLUMNS: Array<[string, string]> = [
    ['match_status', 'ALTER TABLE major_risk_analysis ADD COLUMN match_status TEXT'],
    ['match_reason', 'ALTER TABLE major_risk_analysis ADD COLUMN match_reason TEXT'],
    ['matched_at', 'ALTER TABLE major_risk_analysis ADD COLUMN matched_at TEXT'],
  ];
  for (const [column, ddl] of MAJOR_RISK_MATCH_COLUMNS) {
    addColumnIfMissing('major_risk_analysis', column, ddl, '重大风险隐患识别 0012');
  }

  // 重大风险隐患清单内置种子版本：0=未入驻；从旧库恢复时补列后仍为 0，下次启动入驻一次
  addColumnIfMissing('system_settings', 'major_risk_seed_version',
    'ALTER TABLE system_settings ADD COLUMN major_risk_seed_version INTEGER NOT NULL DEFAULT 0', '兼容旧库');

  // 测评点知识库内置种子版本：同上，0=未入驻，补列后下次启动入驻一次
  addColumnIfMissing('system_settings', 'checkpoint_seed_version',
    'ALTER TABLE system_settings ADD COLUMN checkpoint_seed_version INTEGER NOT NULL DEFAULT 0', '兼容旧库');

  // 系统设置创建时间
  // 注意：SQLite 的 `ALTER TABLE ADD COLUMN` **只接受常量默认值**，
  // `DEFAULT (strftime(...))` 会被判为 non-constant default 直接抛
  // "Cannot add a column with non-constant default"（该表达式只在 CREATE TABLE 里合法）。
  // 因此这里用 JS 现算的当前时间作常量默认：存量行拿到此刻的时间戳，语义可接受，
  // 后续新行由 drizzle 走 0002 建表时的表达式默认。
  addColumnIfMissing('system_settings', 'created_at',
    `ALTER TABLE system_settings ADD COLUMN created_at TEXT NOT NULL DEFAULT '${new Date().toISOString()}'`,
    '兼容旧库');
}

function migrateAiConfigsTable(sqlite: Database.Database): void {
  try {
    const columns = sqlite.prepare("PRAGMA table_info(ai_configs)").all() as Array<{ name: string }>;
    const columnNames = columns.map(c => c.name);

    if (!columnNames.includes('mode')) {
      sqlite.exec("ALTER TABLE ai_configs ADD COLUMN mode TEXT DEFAULT 'cloud'");
      log.info('已添加 mode 列到 ai_configs 表');
    }
    if (!columnNames.includes('ollama_model')) {
      sqlite.exec("ALTER TABLE ai_configs ADD COLUMN ollama_model TEXT");
      log.info('已添加 ollama_model 列到 ai_configs 表');
    }
    if (!columnNames.includes('ollama_url')) {
      sqlite.exec("ALTER TABLE ai_configs ADD COLUMN ollama_url TEXT DEFAULT 'http://localhost:11434'");
      log.info('已添加 ollama_url 列到 ai_configs 表');
    }
    if (!columnNames.includes('ocr_preprocess')) {
      sqlite.exec("ALTER TABLE ai_configs ADD COLUMN ocr_preprocess INTEGER NOT NULL DEFAULT 0");
      log.info('已添加 ocr_preprocess 列到 ai_configs 表');
    }
    if (!columnNames.includes('active_model_id')) {
      sqlite.exec("ALTER TABLE ai_configs ADD COLUMN active_model_id TEXT");
      log.info('已添加 active_model_id 列到 ai_configs 表');
    }
    if (!columnNames.includes('proxy_mode')) {
      sqlite.exec("ALTER TABLE ai_configs ADD COLUMN proxy_mode TEXT DEFAULT 'system'");
      log.info('已添加 proxy_mode 列到 ai_configs 表');
    }
    if (!columnNames.includes('proxy_url')) {
      sqlite.exec("ALTER TABLE ai_configs ADD COLUMN proxy_url TEXT");
      log.info('已添加 proxy_url 列到 ai_configs 表');
    }
    if (!columnNames.includes('local_engine')) {
      sqlite.exec("ALTER TABLE ai_configs ADD COLUMN local_engine TEXT DEFAULT 'ollama'");
      log.info('已添加 local_engine 列到 ai_configs 表');
    }
    if (!columnNames.includes('herdsman_url')) {
      sqlite.exec("ALTER TABLE ai_configs ADD COLUMN herdsman_url TEXT DEFAULT 'http://localhost:8080'");
      log.info('已添加 herdsman_url 列到 ai_configs 表');
    }
    if (!columnNames.includes('herdsman_model')) {
      sqlite.exec('ALTER TABLE ai_configs ADD COLUMN herdsman_model TEXT');
      log.info('已添加 herdsman_model 列到 ai_configs 表');
    }

    // 创建云端模型表
    const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ai_cloud_models'").all() as Array<{ name: string }>;
    if (tables.length === 0) {
      sqlite.exec(`
        CREATE TABLE ai_cloud_models (
          id TEXT PRIMARY KEY,
          config_id TEXT NOT NULL DEFAULT 'default',
          name TEXT NOT NULL,
          api_base TEXT NOT NULL,
          api_key TEXT,
          model TEXT NOT NULL,
          api_format TEXT NOT NULL DEFAULT 'openai',
          enabled INTEGER NOT NULL DEFAULT 1,
          priority INTEGER NOT NULL DEFAULT 99,
          updated_at TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
      log.info('已创建 ai_cloud_models 表');
    }

    // 创建用户自定义提示词表
    const promptTables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ai_prompts'").all() as Array<{ name: string }>;
    if (promptTables.length === 0) {
      sqlite.exec(`
        CREATE TABLE ai_prompts (
          prompt_key TEXT PRIMARY KEY,
          template TEXT NOT NULL,
          updated_at TEXT
        );
      `);
      log.info('已创建 ai_prompts 表');
    }
  } catch (err) {
    log.warn('迁移 ai_configs 表失败:', err);
  }
}

/**
 * 结构漂移检测（只读诊断，不自动修改）。
 *
 * 背景：drizzle 正式迁移停在 0001，其后新增的列靠 `ensureCompatColumns()` 等 JS 补列兜底。
 * 这套机制能跑，但一旦有人改了 `schema.ts` 却忘了同步补列，故障不会在启动时暴露，
 * 而是等到业务代码真正写入时才抛 "no such column" —— 现场排查成本极高。
 * 这里在启动时把 schema.ts 声明的列与实际表结构做一次比对，缺失直接告警，
 * 把"运行时崩溃"提前成"启动日志里的一行明确提示"。
 */
function detectSchemaDrift(sqlite: Database.Database): void {
  try {
    const tableRows = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all() as Array<{ name: string }>;
    const existingTables = new Set(tableRows.map(r => r.name));

    const drift: string[] = [];
    for (const value of Object.values(schema) as unknown[]) {
      if (!is(value, Table)) continue;
      const table = value as unknown as Record<string, unknown>;
      let tableName: string;
      let columns: Record<string, { name: string }>;
      try {
        tableName = getTableName(table as never);
        columns = getTableColumns(table as never) as Record<string, { name: string }>;
      } catch {
        continue;
      }
      if (!existingTables.has(tableName)) {
        drift.push(`表缺失：${tableName}`);
        continue;
      }
      const actualRows = sqlite.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
      const actual = new Set(actualRows.map(c => c.name));
      for (const col of Object.values(columns)) {
        if (!actual.has(col.name)) {
          drift.push(`列缺失：${tableName}.${col.name}`);
        }
      }
    }

    if (drift.length > 0) {
      log.warn(
        `[结构漂移] 检测到 ${drift.length} 处 schema.ts 与实际表结构不一致，` +
          `请补充 drizzle 迁移或在 ensureCompatColumns() 中补列：\n  - ${drift.slice(0, 30).join('\n  - ')}` +
          (drift.length > 30 ? `\n  - ...（另有 ${drift.length - 30} 处）` : '')
      );
    } else {
      log.info('[结构漂移] schema.ts 与数据库表结构一致');
    }
  } catch (err) {
    log.warn('[结构漂移] 检测失败（不影响启动）:', err);
  }
}

/**
 * 孤儿数据检测与清理（P1-14）。
 *
 * schema.ts 开启了 `PRAGMA foreign_keys = ON`，但**没有任何 `.references()` 声明**，
 * 级联删除全靠 IPC 里的手工枚举。一旦新增关联表忘了同步枚举，就会产生孤儿行。
 * 其中 `connection_profiles` 存有 `password_encrypted`，残留即凭据泄露面，
 * 因此对指向已删除资产的孤儿连接配置做**主动清理**，其余表仅告警（数据宝贵，不自动删）。
 */
/** 孤儿检测最小间隔：默认 7 天 */
const ORPHAN_CHECK_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * 判断本次启动是否需要跑孤儿检测。
 *
 * detectOrphanData 会执行 5 条 `NOT IN (SELECT id FROM ...)` 全表扫描，
 * 其中 assessment_records 往往是库里最大的表 —— 每次启动都跑一遍纯属浪费，
 * 而孤儿本身是低频问题（只在删除资产/项目未级联时才会产生）。
 * 改为「距上次检测超过 7 天才跑」，用一个小标记文件记录时间戳。
 */
function orphanCheckDue(): boolean {
  try {
    const marker = join(getAppDataPathSync(), '.orphan-check-at');
    if (fs.existsSync(marker)) {
      const last = Number(fs.readFileSync(marker, 'utf-8').trim()) || 0;
      if (Date.now() - last < ORPHAN_CHECK_INTERVAL_MS) {
        return false;
      }
    }
    fs.writeFileSync(marker, String(Date.now()), 'utf-8');
    return true;
  } catch (e) {
    // 标记文件读写失败不能挡住启动：宁可多做一次检测
    log.warn('孤儿检测节流标记读写失败，本次仍执行检测:', e);
    return true;
  }
}

function detectOrphanData(sqlite: Database.Database): void {
  try {
    const tables = new Set(
      (sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>)
        .map(r => r.name)
    );
    const has = (t: string) => tables.has(t);
    const count = (sql: string): number => {
      const row = sqlite.prepare(sql).get() as { c: number } | undefined;
      return row?.c ?? 0;
    };

    // ① 含凭据的孤儿连接配置：直接清理
    if (has('connection_profiles') && has('assets')) {
      const orphanProfiles = count(
        'SELECT COUNT(*) AS c FROM connection_profiles WHERE asset_id IS NOT NULL AND asset_id NOT IN (SELECT id FROM assets)'
      );
      if (orphanProfiles > 0) {
        const res = sqlite
          .prepare('DELETE FROM connection_profiles WHERE asset_id IS NOT NULL AND asset_id NOT IN (SELECT id FROM assets)')
          .run();
        log.warn(`[孤儿数据] 已清理 ${res.changes} 条指向已删除资产的连接配置（含凭据，避免残留泄露）`);
      }
    }

    // ② 其余孤儿行仅告警
    const checks: Array<{ name: string; sql: string }> = [];
    if (has('assessment_records') && has('projects')) {
      checks.push({
        name: 'assessment_records 指向不存在的项目',
        sql: 'SELECT COUNT(*) AS c FROM assessment_records WHERE project_id NOT IN (SELECT id FROM projects)',
      });
    }
    if (has('issues') && has('projects')) {
      checks.push({
        name: 'issues 指向不存在的项目',
        sql: 'SELECT COUNT(*) AS c FROM issues WHERE project_id NOT IN (SELECT id FROM projects)',
      });
    }
    if (has('assets') && has('projects')) {
      checks.push({
        name: 'assets 指向不存在的项目',
        sql: 'SELECT COUNT(*) AS c FROM assets WHERE project_id NOT IN (SELECT id FROM projects)',
      });
    }
    if (has('collection_tasks') && has('projects')) {
      checks.push({
        name: 'collection_tasks 指向不存在的项目',
        sql: 'SELECT COUNT(*) AS c FROM collection_tasks WHERE project_id NOT IN (SELECT id FROM projects)',
      });
    }
    if (has('asset_connections') && has('assets')) {
      checks.push({
        name: 'asset_connections 指向不存在的资产',
        sql: 'SELECT COUNT(*) AS c FROM asset_connections WHERE asset_id NOT IN (SELECT id FROM assets)',
      });
    }
    if (has('major_risk_analysis') && has('issues')) {
      checks.push({
        name: 'major_risk_analysis 指向不存在的问题',
        sql: 'SELECT COUNT(*) AS c FROM major_risk_analysis WHERE issue_id NOT IN (SELECT id FROM issues)',
      });
      checks.push({
        name: 'major_risk_analysis 指向不存在的项目',
        sql: 'SELECT COUNT(*) AS c FROM major_risk_analysis WHERE project_id NOT IN (SELECT id FROM projects)',
      });
    }

    const found: string[] = [];
    for (const c of checks) {
      const n = count(c.sql);
      if (n > 0) found.push(`${c.name}：${n} 条`);
    }
    if (found.length > 0) {
      log.warn(`[孤儿数据] 检测到以下孤儿记录（不自动删除，请核查是否为级联遗漏）：\n  - ${found.join('\n  - ')}`);
    }
  } catch (err) {
    log.warn('[孤儿数据] 检测失败（不影响启动）:', err);
  }
}

function ensureCollectionTables(sqlite: Database.Database): void {
  try {
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS connection_profiles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        conn_type TEXT NOT NULL,
        host TEXT NOT NULL,
        port INTEGER,
        username TEXT,
        auth_method TEXT NOT NULL DEFAULT 'password',
        password_encrypted TEXT,
        private_key_path TEXT,
        timeout_ms INTEGER NOT NULL DEFAULT 10000,
        extra_config TEXT,
        asset_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS asset_connections (
        id TEXT PRIMARY KEY,
        asset_id TEXT NOT NULL,
        connection_id TEXT NOT NULL,
        command_scope TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS collection_tasks (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        connection_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        total_commands INTEGER NOT NULL DEFAULT 0,
        completed_commands INTEGER NOT NULL DEFAULT 0,
        progress INTEGER NOT NULL DEFAULT 0,
        started_at TEXT,
        finished_at TEXT,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS collection_results (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        command_id TEXT,
        command TEXT NOT NULL,
        status TEXT NOT NULL,
        exit_code INTEGER,
        stdout TEXT,
        stderr TEXT,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        parsed_data TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS collection_documents (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        asset_id TEXT,
        asset_name TEXT NOT NULL,
        host TEXT NOT NULL,
        file_path TEXT NOT NULL,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);

    const profileCols = sqlite.prepare(`SELECT name FROM pragma_table_info('connection_profiles')`).all() as Array<{ name: string }>;
    if (!profileCols.some((c) => c.name === 'asset_id')) {
      sqlite.exec(`ALTER TABLE connection_profiles ADD COLUMN asset_id TEXT`);
      log.info('已为 connection_profiles 补充 asset_id 列');
    }

    log.info('已确保采集引擎表存在');
  } catch (err) {
    log.warn('创建采集引擎表失败:', err);
  }
}

function createIndexes(sqlite: Database.Database): void {
  try {
    sqlite.exec(`
      -- 冗余索引清理（幂等）：历史上 createIndexes 与 0002 迁移各建了一套「列相同、名字不同」
      -- 的索引，assessment_records / issues 上因此堆了多个 project_id 前缀索引 ——
      -- 每次写入都要维护多个索引（写放大），库也白白膨胀。
      -- 保留项足以覆盖查询：
      --   assets(project_id)            → asset_project_idx
      --   assessment_items(standard_id) → item_standard_domain_idx 的前缀
      --   assessment_records(project_id)→ record_project_idx；(project_id,item_id) → record_project_item_idx
      --   issues(project_id)            → issue_project_idx；再分别有 status / risk_level 复合索引
      DROP INDEX IF EXISTS idx_assets_project_id;
      DROP INDEX IF EXISTS idx_assessment_items_standard_domain;
      DROP INDEX IF EXISTS idx_assessment_records_project_id;
      DROP INDEX IF EXISTS idx_issues_project_id;
      DROP INDEX IF EXISTS idx_issues_project_risk;
      DROP INDEX IF EXISTS idx_issues_project_status;

      CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status);
      CREATE INDEX IF NOT EXISTS idx_projects_status_created ON projects(status, created_at);
      CREATE INDEX IF NOT EXISTS idx_assessment_items_level ON assessment_items(min_level);
      CREATE INDEX IF NOT EXISTS idx_assessment_items_extension ON assessment_items(extension_type);
      -- item_id 单列查询（按测评项聚合记录）用不上 (project_id, item_id) 复合索引的前缀，必须保留
      CREATE INDEX IF NOT EXISTS idx_assessment_records_item_id ON assessment_records(item_id);
      CREATE INDEX IF NOT EXISTS idx_assessment_records_result ON assessment_records(result);
      CREATE INDEX IF NOT EXISTS idx_issues_project_domain ON issues(project_id, security_domain);
      CREATE INDEX IF NOT EXISTS idx_issues_asset_id ON issues(asset_id);
      CREATE INDEX IF NOT EXISTS idx_issues_item_id ON issues(item_id);
      CREATE INDEX IF NOT EXISTS idx_knowledge_documents_category ON knowledge_documents(category_id);
      CREATE INDEX IF NOT EXISTS idx_knowledge_documents_title ON knowledge_documents(title);
      CREATE INDEX IF NOT EXISTS idx_knowledge_commands_category ON knowledge_commands(category);
      CREATE INDEX IF NOT EXISTS idx_operation_logs_module_action ON operation_logs(module, action);
      CREATE INDEX IF NOT EXISTS idx_operation_logs_created_at ON operation_logs(created_at);
      CREATE INDEX IF NOT EXISTS idx_collection_tasks_project ON collection_tasks(project_id);
      CREATE INDEX IF NOT EXISTS idx_collection_tasks_asset ON collection_tasks(asset_id);
      CREATE INDEX IF NOT EXISTS idx_collection_results_task ON collection_results(task_id);
      CREATE INDEX IF NOT EXISTS idx_collection_documents_task ON collection_documents(task_id);
      CREATE INDEX IF NOT EXISTS idx_collection_documents_project ON collection_documents(project_id);
      CREATE INDEX IF NOT EXISTS idx_connection_profiles_asset ON connection_profiles(asset_id);
      CREATE UNIQUE INDEX IF NOT EXISTS project_user_idx ON project_members(project_id, user_id);
      -- 以下为 schema.ts 声明的索引（P2-13）：0002 正式迁移已补齐，这里兜底保证
      -- **已执行过 0002 的存量库**同样能拿到（迁移器按 created_at 跳过已应用的迁移）。
      CREATE INDEX IF NOT EXISTS asset_project_idx ON assets(project_id);
      CREATE INDEX IF NOT EXISTS asset_project_category_idx ON assets(project_id, category);
      -- item_standard_idx 是 item_standard_domain_idx 的前缀，纯冗余，已在上文 DROP
      CREATE INDEX IF NOT EXISTS item_standard_domain_idx ON assessment_items(standard_id, domain);
      CREATE INDEX IF NOT EXISTS record_project_idx ON assessment_records(project_id);
      CREATE INDEX IF NOT EXISTS record_project_item_idx ON assessment_records(project_id, item_id);
      CREATE INDEX IF NOT EXISTS record_project_asset_idx ON assessment_records(project_id, asset_id);
      -- assessment_records 按 asset_id 过滤此前无任何索引，最大表走全表扫描
      CREATE INDEX IF NOT EXISTS record_asset_idx ON assessment_records(asset_id);
      CREATE INDEX IF NOT EXISTS issue_project_idx ON issues(project_id);
      CREATE INDEX IF NOT EXISTS issue_project_status_idx ON issues(project_id, status);
      CREATE INDEX IF NOT EXISTS issue_project_risk_idx ON issues(project_id, risk_level);
      -- 此前完全无索引的关联/过滤字段：资产拓扑按端点查、采集任务按状态轮询、采集结果按命令回溯
      CREATE INDEX IF NOT EXISTS idx_asset_connections_asset ON asset_connections(asset_id);
      CREATE INDEX IF NOT EXISTS idx_asset_connections_connection ON asset_connections(connection_id);
      CREATE INDEX IF NOT EXISTS idx_collection_tasks_status ON collection_tasks(status);
      CREATE INDEX IF NOT EXISTS idx_collection_results_command ON collection_results(command_id);
    `);
  } catch (err) {
    log.warn('创建索引失败:', err);
  }
}

async function initDefaultData(): Promise<void> {
  const dbInstance = getDb();

  const settingsCount = await dbInstance.select().from(schema.systemSettings).limit(1);
  if (settingsCount.length === 0) {
    const now = new Date().toISOString();
    await dbInstance.insert(schema.systemSettings).values({
      id: 'default',
      dbVersion: 1,
      theme: 'light',
      language: 'zh-CN',
      autoBackupEnabled: 1,
      autoBackupDays: 7,
      defaultStandard: '',
      updatedAt: now,
    });
    log.info('初始化系统设置');
  }

  const userCount = await dbInstance.select().from(schema.users).limit(1);
  if (userCount.length === 0) {
    const now = new Date().toISOString();
    const passwordHash = await bcrypt.hash('admin123', 12);

    await dbInstance.insert(schema.users).values({
      id: 'default_admin',
      username: 'admin',
      passwordHash,
      realName: '系统管理员',
      role: 'admin',
      isActive: 1,
      mustChangePassword: 1,
      createdAt: now,
      updatedAt: now,
    });
    // 不在日志里写明文口令：日志文件长期留存，泄露默认口令等于绕过首次改密防线
    log.info('已创建默认管理员账号（首次登录需修改密码，初始口令见安装文档）');
  }

  const aiConfigCount = await dbInstance.select().from(schema.aiConfigs).limit(1);
  if (aiConfigCount.length === 0) {
    const now = new Date().toISOString();
    await dbInstance.insert(schema.aiConfigs).values({
      id: 'default',
      provider: 'openai',
      model: 'gpt-4o-mini',
      temperature: 0.7,
      ocrProvider: 'tesseract',
      enableAi: 0,
      updatedAt: now,
      createdAt: now,
    });
    log.info('初始化AI配置');
  }
}

/** 启动备份最小间隔（毫秒）：默认 24 小时内只做一次 */
const STARTUP_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** 启动备份体积上限：超过则跳过（VACUUM INTO 需要整库读写，大库代价过高） */
const STARTUP_BACKUP_MAX_BYTES = 256 * 1024 * 1024;
/** 延后执行的等待时间：让主窗口先渲染出来，避免备份拖慢启动 */
const STARTUP_BACKUP_DELAY_MS = 5000;

/**
 * 按需创建启动备份（不阻塞启动流程）。
 *
 * 原实现在每次启动时同步 `VACUUM INTO` 整库复制：better-sqlite3 为同步 API，
 * 数据库越大启动越慢，主线程被完全阻塞表现为白屏。
 * 这里做三层收敛：① 24 小时节流；② 超过 256MB 跳过；③ 延后 5 秒后台执行。
 */
async function scheduleStartupBackup(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, STARTUP_BACKUP_DELAY_MS));
  const sqlite = sqliteInstance;
  if (!sqlite) return;

  try {
    const dbPath = sqlite.name;
    const backupDir = dirname(dbPath);
    const backupBase = `${dbPath}.bak-`;
    const prefix = backupBase.slice(backupDir.length + 1);

    // ① 节流：最近已备份过则跳过
    let latestMtime = 0;
    let baks: Array<{ f: string; mtime: number }> = [];
    try {
      baks = fs.readdirSync(backupDir)
        .filter((f) => f.startsWith(prefix))
        .map((f) => ({ f, mtime: fs.statSync(join(backupDir, f)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime);
      latestMtime = baks[0]?.mtime ?? 0;
    } catch (e) {
      log.warn('读取启动备份列表失败，继续执行:', e);
    }
    if (latestMtime && Date.now() - latestMtime < STARTUP_BACKUP_INTERVAL_MS) {
      log.info('启动备份：距上次备份不足 24 小时，本次跳过');
      return;
    }

    // ② 体积阈值
    const dbSize = fs.statSync(dbPath).size;
    if (dbSize > STARTUP_BACKUP_MAX_BYTES) {
      log.warn(
        `启动备份：数据库 ${(dbSize / 1024 / 1024).toFixed(0)}MB 超过 ${STARTUP_BACKUP_MAX_BYTES / 1024 / 1024}MB 上限，本次跳过（请使用设置页的手动备份）`
      );
      return;
    }

    const backupPath = `${backupBase}${Date.now()}`;
    // 单引号转义，避免路径含引号时破坏 SQL（VACUUM INTO 不支持参数绑定）
    const escapedBackupPath = backupPath.replace(/'/g, "''");
    sqlite.exec(`VACUUM INTO '${escapedBackupPath}'`);
    log.info(`数据库已备份到: ${backupPath}`);

    // 轮转清理：仅保留最近 3 份启动备份
    baks.unshift({ f: backupPath.slice(backupDir.length + 1), mtime: Date.now() });
    for (const item of baks.slice(3)) {
      try { fs.unlinkSync(join(backupDir, item.f)); } catch { /* 忽略单文件删除失败 */ }
    }
  } catch (e) {
    log.warn('启动备份失败:', e);
  }
}

async function initStandardLibrary(): Promise<void> {
  const dbInstance = getDb();
  if (!sqliteInstance) throw new Error('数据库未初始化');

  // 启动备份：原实现在此处**同步**执行 VACUUM INTO 全库复制，better-sqlite3 是同步 API，
  // 库越大启动越慢、主线程完全阻塞导致白屏。改为按需（节流 + 体积阈值）+ 后台延后执行。
  void scheduleStartupBackup();

  // 防御性迁移：为 assessment_items 补充新增的预置字段列（避免旧库 no such column）
  try {
    const tableInfo = sqliteInstance.prepare('PRAGMA table_info(assessment_items)').all() as Array<{ name: string }>;
    if (!tableInfo.some(c => c.name === 'preset_result')) {
      sqliteInstance.exec('ALTER TABLE assessment_items ADD COLUMN preset_result TEXT');
      log.info('已为 assessment_items 添加 preset_result 列');
    }
    if (!tableInfo.some(c => c.name === 'preset_record')) {
      sqliteInstance.exec('ALTER TABLE assessment_items ADD COLUMN preset_record TEXT');
      log.info('已为 assessment_items 添加 preset_record 列');
    }
    if (!tableInfo.some(c => c.name === 'preset_by_type')) {
      sqliteInstance.exec('ALTER TABLE assessment_items ADD COLUMN preset_by_type TEXT');
      log.info('已为 assessment_items 添加 preset_by_type 列');
    }
  } catch (e) {
    log.warn('补充预置字段列失败:', e);
  }

  // 内置测评标准 seed 入驻：数据源来自用户在「标准库」中导入的标准，封装为内置 seed。
  // 关键约束（满足用户需求）：
  //  - 全新环境 / 版本升级时自动入驻；
  //  - 按 code 幂等判重：若该 code 已存在（含用户覆盖导入的内置标准、或用户导入的其他标准），
  //    绝不重复插入、绝不覆盖、也绝不删除用户的测评记录或既有测评项；
  //  - 仅对「本次新入驻」的标准写入其测评项。
  const STANDARD_DATA_VERSION = 9;

  // 短路：seed 数据 468KB / 811 条测评项，原实现每次启动都先全量构造再按 code 判重，
  // 绝大多数启动其实是「全都在」的空跑（启动耗时 + 堆峰值都耗在这）。
  // 这里用轻量常量先做一次存在性比对：数据版本一致且内置标准都在，直接跳过加载。
  let seedAlreadyInstalled = false;
  try {
    const { BUILTIN_STANDARD_CODES } = await import('./seeds/standards');
    const setting = await dbInstance
      .select({ standardDataVersion: schema.systemSettings.standardDataVersion })
      .from(schema.systemSettings)
      .where(eq(schema.systemSettings.id, 'default'))
      .limit(1);
    if (setting[0]?.standardDataVersion === STANDARD_DATA_VERSION) {
      const existing = await dbInstance
        .select({ code: schema.standards.code })
        .from(schema.standards)
        .where(inArray(schema.standards.code, [...BUILTIN_STANDARD_CODES]));
      const present = new Set(existing.map(r => r.code));
      seedAlreadyInstalled = BUILTIN_STANDARD_CODES.every(c => present.has(c));
      if (seedAlreadyInstalled) {
        log.info(`内置标准已全部入驻且数据版本一致(v${STANDARD_DATA_VERSION})，跳过 seed 加载`);
      }
    }
  } catch (e) {
    log.warn('检查内置标准入驻状态失败，回退为完整加载:', e);
  }

  if (!seedAlreadyInstalled) {
  try {
    const { getStandardSeeds } = await import('./seeds/standards');
    const seed = getStandardSeeds();
    // code -> seed 等级组合与行业映射，用于内置标准强制同步（校正历史误填的非对角线组合/行业）
    const seedComboByCode = new Map<string, { levelCombo: string; industry: string }>();
    for (const s of seed.standards) {
      if (s.code) seedComboByCode.set(s.code, { levelCombo: s.levelCombo || '', industry: s.industry || '' });
    }

    // 内置标准代号勘误迁移：历史 seed 中两条内置标准的 code 误写（与 name/levelCombo 不一致），
    // 存量库按 id + 旧代号 锚定改名；若新代号已被其他标准占用（如用户手动导入过）则跳过，
    // 后续按 code 的幂等判重会自然命中新代号而不再重复入驻，不会产生脏数据。
    // 注意：seed 里这两条标准的 **id** 仍沿用历史命名（...-s3a3g2-l3 / ...-s2a3a3-l3），
    // 与它们自身的 code / name / levelCombo（S3A3G3 / S2A3G3）不一致 —— 这是历史遗留，
    // id 是 assessment_items.standard_id 的外键（393 条引用），改名需要同步迁移整批测评项，
    // 风险远大于收益；**以 code 与 levelCombo 为权威值**，id 仅作内部键。
    //
    // 判定条件用「后缀匹配」而非精确相等：新库的 code 早已是正确值（...-S3A3G3），
    // 精确比对必然不成立（形成死码）；只有历史残留库才会带 -S3A3G2/-S2A3A3 后缀。
    const STANDARD_CODE_FIXUPS: Array<{ id: string; from: string; to: string }> = [
      { id: 'gb-t-22239-2019-s3a3g2-l3', from: 'GB/T 22239-2019-S3A3G2', to: 'GB/T 22239-2019-S3A3G3' },
      { id: 'dl-t-2614-2023-s2a3a3-l3', from: 'DL/T 2614-2023-S2A3A3', to: 'DL/T 2614-2023-S2A3G3' },
    ];
    try {
      for (const fix of STANDARD_CODE_FIXUPS) {
        const current = sqliteInstance.prepare('SELECT code FROM standards WHERE id = ?').get(fix.id) as { code: string } | undefined;
        if (!current) continue;
        // 已勘误（或本就是新代号）则跳过；否则按旧代号后缀匹配
        if (current.code === fix.to || !current.code.endsWith(fix.from)) continue;
        const occupied = sqliteInstance.prepare('SELECT id FROM standards WHERE code = ?').get(fix.to);
        if (occupied) {
          log.warn(`内置标准代号勘误跳过(id=${fix.id})：新代号 ${fix.to} 已被其他标准占用`);
          continue;
        }
        sqliteInstance.prepare('UPDATE standards SET code = ? WHERE id = ?').run(fix.to, fix.id);
        log.info(`内置标准代号已勘误: ${fix.from} → ${fix.to}`);
      }
    } catch (e) {
      log.warn('内置标准代号勘误迁移失败:', e);
    }

    // 防御性迁移：为 standards 补充 level_combo 列，并回填/校正存量数据的等级组合与行业
    //  - 内置 seed 标准：始终以 seed 的 levelCombo / industry 为准（校正历史误填，如电力 S2A3G3 / 行业）
    //  - 用户导入/自定义标准：仅在 level_combo 为空时按 grade 回填对角线 S{grade}A{grade}G{grade}；行业不强制改动
    try {
      const stdTableInfo = sqliteInstance.prepare('PRAGMA table_info(standards)').all() as Array<{ name: string }>;
      if (!stdTableInfo.some(c => c.name === 'level_combo')) {
        sqliteInstance.exec('ALTER TABLE standards ADD COLUMN level_combo TEXT');
        log.info('已为 standards 添加 level_combo 列');
      }
      const rows = sqliteInstance.prepare('SELECT id, code, grade, level_combo, industry FROM standards').all() as Array<{ id: string; code: string; grade: number; level_combo: string | null; industry: string | null }>;
      let backfilled = 0;
      let corrected = 0;
      for (const row of rows) {
        const seed = seedComboByCode.get(row.code);
        if (seed) {
          // 内置标准：强制同步到 seed 组合与行业（校正历史误填）
          if (row.level_combo !== seed.levelCombo) {
            sqliteInstance.prepare('UPDATE standards SET level_combo = ? WHERE id = ?').run(seed.levelCombo, row.id);
            corrected++;
          }
          if ((row.industry || '') !== seed.industry) {
            sqliteInstance.prepare('UPDATE standards SET industry = ? WHERE id = ?').run(seed.industry, row.id);
            corrected++;
          }
        } else {
          // 用户标准：仅在 level_combo 为空时回填对角线
          const combo = row.level_combo;
          if (combo === null || combo === undefined || combo.trim() === '') {
            const g = Number(row.grade) || 3;
            sqliteInstance.prepare('UPDATE standards SET level_combo = ? WHERE id = ?').run(`S${g}A${g}G${g}`, row.id);
            backfilled++;
          }
        }
      }
      if (backfilled > 0) log.info(`已回填 ${backfilled} 条用户 standards 的 level_combo`);
      if (corrected > 0) log.info(`已校正 ${corrected} 条内置 standards 的 level_combo / industry`);
    } catch (e) {
      log.warn('补充 level_combo 列/回填失败:', e);
    }

    const existingRows = await dbInstance
      .select({ code: schema.standards.code })
      .from(schema.standards);
    const existingCodes = new Set(existingRows.map(r => r.code));

    let added = 0;
    for (const std of seed.standards) {
      if (existingCodes.has(std.code)) {
        log.info(`内置标准已存在(code=${std.code})，跳过入驻，不覆盖`);
        continue;
      }

      const items = seed.items.filter(i => i.standardId === std.id);
      // 标准行与其测评项必须原子写入。
      // 原实现先插 standards 再插 items，中途失败会留下"有标准、items 为 0"的僵尸标准；
      // 下次启动按 code 判重直接跳过，该标准永远无法自愈。这里用事务保证要么全成要么回滚。
      try {
        dbInstance.transaction((tx: any) => {
          tx.insert(schema.standards).values({
            id: std.id,
            name: std.name,
            code: std.code,
            version: std.version,
            description: std.description,
            grade: std.grade,
            domainCount: std.domainCount,
            itemCount: std.itemCount,
            isDefault: std.isDefault,
            standardType: std.standardType,
            industry: std.industry,
            source: std.source,
            presetTemplate: std.presetTemplate,
            domainsMeta: std.domainsMeta,
            presetMethod: std.presetMethod,
            columnMap: std.columnMap,
            levelCombo: std.levelCombo,
            createdAt: new Date().toISOString(),
          }).run();

          if (items.length > 0) {
            tx.insert(schema.assessmentItems).values(items.map(i => ({
              id: i.id,
              standardId: i.standardId,
              domain: i.domain,
              controlPoint: i.controlPoint,
              controlName: i.controlName,
              requirement: i.requirement,
              minLevel: i.minLevel,
              maxLevel: i.maxLevel,
              extensionType: i.extensionType,
              isHighRisk: i.isHighRisk,
              sortOrder: i.sortOrder,
              parentId: i.parentId,
              presetResult: i.presetResult,
              presetRecord: i.presetRecord,
              presetByType: i.presetByType,
            }))).run();
          }
        });
      } catch (e) {
        log.error(`内置标准入驻失败(code=${std.code})，该标准已整体回滚:`, e);
        continue;
      }
      added++;
      log.info(`内置标准入驻成功: ${std.name}(code=${std.code})，测评项 ${items.length} 条`);
    }

    log.info(`内置标准入驻完成：本次新增 ${added} 个（seed 共 ${seed.standards.length} 个）`);
  } catch (e) {
    log.error('内置标准入驻失败:', e);
  } finally {
    // seed 数据（468KB JSON / 811 条测评项）只在入驻时用一次，
    // 用后释放引用，让解析出的对象可被 GC 回收，避免常驻堆内存（P2-18）。
    try {
      const mod = await import('./seeds/standards');
      mod.releaseStandardSeeds?.();
    } catch {
      // 释放失败不影响功能，仅需保证不抛到启动流程
    }
  }
  } // end if (!seedAlreadyInstalled)

  // 版本号更新（同步 system_settings.standardDataVersion，便于后续升级识别）
  try {
    await dbInstance.update(schema.systemSettings)
      .set({ standardDataVersion: STANDARD_DATA_VERSION, updatedAt: new Date().toISOString() })
      .where(eq(schema.systemSettings.id, 'default'));
    log.info(`标准库初始化完成（数据版本=${STANDARD_DATA_VERSION}）`);
  } catch (e) {
    log.warn('更新标准数据版本失败:', e);
  }
}

async function initKnowledgeBase(): Promise<void> {
  const dbInstance = getDb();

  try {
    const { getKnowledgeSeed } = await import('./seeds/knowledge');
    const seed = getKnowledgeSeed();

    const existingCategories = await dbInstance
      .select({ count: count() })
      .from(schema.knowledgeCategories);
    const existingDocs = await dbInstance
      .select({ count: count() })
      .from(schema.knowledgeDocuments);

    const categoryCount = existingCategories[0]?.count || 0;
    const docCount = existingDocs[0]?.count || 0;

    if (categoryCount > 0 || docCount > 0) {
      log.info(`知识库已存在(${categoryCount}个分类，${docCount}篇文档)，跳过初始化`);
      return;
    }

    log.info('初始化知识库：导入种子数据...');
    log.info('初始化知识库:', seed.categories.length + '个分类，' + seed.documents.length + '篇文档');

    // 分类与文档要么都进库、要么都不进：
    // 此前两者分开提交，文档写一半失败会留下「有分类、没文档」的半残知识库，
    // 而下次启动按 count>0 判重直接跳过，永远自愈不了。与 initCommandLibrary 对齐改用事务。
    dbInstance.transaction((tx) => {
      if (seed.categories.length > 0) {
        tx.insert(schema.knowledgeCategories)
          .values(seed.categories as Array<typeof schema.knowledgeCategories.$inferInsert>)
          .run();
      }

      if (seed.documents.length > 0) {
        const batchSize = 20;
        for (let i = 0; i < seed.documents.length; i += batchSize) {
          const batch = seed.documents.slice(i, i + batchSize);
          tx.insert(schema.knowledgeDocuments)
            .values(batch as Array<typeof schema.knowledgeDocuments.$inferInsert>)
            .run();
        }
      }
    });

    log.info('知识库初始化完成');
  } catch (error) {
    log.error('知识库初始化失败:', error);
  }
}

async function initCommandLibrary(): Promise<void> {
  const dbInstance = getDb();

  try {
    const { getCommandSeeds } = await import('./seeds/commands');
    const seeds = getCommandSeeds();

    // 按 id 判重：仅插入缺失的种子命令。避免用户删除命令后 count 减少触发全量重灌，
    // 也避免 onConflictDoUpdate 覆盖用户对种子命令的编辑。
    const existingRows = await dbInstance
      .select({ id: schema.knowledgeCommands.id })
      .from(schema.knowledgeCommands);
    const existingIds = new Set(existingRows.map(r => r.id));
    const missingSeeds = seeds.filter(s => !existingIds.has(s.id));

    if (missingSeeds.length === 0) {
      log.info(`核查命令库已存在(${existingRows.length}条命令)，跳过初始化`);
      return;
    }

    log.info(`初始化核查命令库: 本次新增 ${missingSeeds.length} 条（种子共 ${seeds.length} 条）`);

    // 批量插入：原实现逐条 await insert（319 条 = 319 次往返），首次启动显著耗时。
    // 改为「一次事务 + 分批多行 values」，对齐 initKnowledgeBase 的做法。
    const rows = missingSeeds.map((cmd) => ({
      id: cmd.id,
      name: cmd.name,
      target: cmd.target,
      command: cmd.command,
      description: cmd.description,
      os: cmd.os,
      brand: cmd.brand,
      deviceType: cmd.deviceType,
      category: cmd.category,
      subCategory: cmd.subCategory,
      isFavorite: 0,
      referenceCount: 0,
      createdAt: cmd.createdAt || new Date().toISOString(),
      updatedAt: cmd.updatedAt || new Date().toISOString(),
    }));

    const BATCH_SIZE = 50;
    dbInstance.transaction((tx) => {
      for (let i = 0; i < rows.length; i += BATCH_SIZE) {
        tx.insert(schema.knowledgeCommands)
          .values(rows.slice(i, i + BATCH_SIZE))
          .onConflictDoNothing({ target: schema.knowledgeCommands.id })
          .run();
      }
    });

    log.info('核查命令库初始化完成');
  } catch (error) {
    log.error('核查命令库初始化失败:', error);
  }
}

/**
 * 重大风险隐患清单入驻：首次启动写入用户提供的 32 条内置清单。
 *
 * 幂等策略（对齐 standardDataVersion）：system_settings.major_risk_seed_version < 当前版本时
 * 才补种，补完写回版本号。用户导入自己的清单（全量替换）或删除条目后不会被重新覆盖；
 * 清单内容变更时提升 MAJOR_RISK_SEED_VERSION，只补缺失的 builtin-* 条目，不覆盖用户编辑。
 */
async function initMajorRiskCatalog(): Promise<void> {
  const dbInstance = getDb();
  try {
    const { getMajorRiskCatalogSeeds, MAJOR_RISK_SEED_VERSION } = await import('./seeds/major-risk-catalog');
    const [settings] = await dbInstance.select().from(schema.systemSettings).limit(1);
    const current = Number(settings?.majorRiskSeedVersion ?? 0);
    if (current >= MAJOR_RISK_SEED_VERSION) {
      log.info(`重大风险隐患清单已入驻(v${current})，跳过 seed 加载`);
      return;
    }

    const seeds = getMajorRiskCatalogSeeds();
    const existingRows = await dbInstance
      .select({ id: schema.majorRiskCatalog.id })
      .from(schema.majorRiskCatalog);
    const existingIds = new Set(existingRows.map(r => r.id));
    const missing = seeds.filter(s => !existingIds.has(s.id));

    const now = new Date().toISOString();
    if (missing.length > 0) {
      const rows = missing.map(s => ({
        id: s.id,
        code: s.code,
        title: s.title,
        category: s.category || null,
        criteria: s.criteria || null,
        keywords: s.keywords || null,
        source: s.source || null,
        sortOrder: s.sortOrder,
        enabled: 1,
        createdAt: now,
        updatedAt: now,
      }));
      dbInstance.transaction((tx) => {
        for (let i = 0; i < rows.length; i += 50) {
          tx.insert(schema.majorRiskCatalog)
            .values(rows.slice(i, i + 50))
            .onConflictDoNothing({ target: schema.majorRiskCatalog.id })
            .run();
        }
      });
    }

    if (settings?.id) {
      await dbInstance.update(schema.systemSettings)
        .set({ majorRiskSeedVersion: MAJOR_RISK_SEED_VERSION, updatedAt: now })
        .where(eq(schema.systemSettings.id, settings.id));
    }
    log.info(`重大风险隐患清单入驻完成: 本次新增 ${missing.length} 条（种子共 ${seeds.length} 条）`);
  } catch (error) {
    log.error('重大风险隐患清单入驻失败:', error);
  }
}

/**
 * 测评点知识库内置入驻：从 S2A2G2 / S3A3G3 现场测评记录表提取的 783 条测评点。
 *
 * 幂等策略与重大风险清单一致：
 *  - system_settings.checkpoint_seed_version 低于种子版本时才补种，补完写回版本号；
 *  - 按唯一键（语义键+设备键+等级区间）只插缺失项，不覆盖用户手改/导入的条目；
 *  - 用户主动清空知识库不回滚版本，避免每次重启又把内置数据塞回去。
 * 种子条目携带的语义键/设备键由导入器纯函数离线生成，与运行时落库口径一致。
 */
async function initCheckpointSeeds(): Promise<void> {
  const dbInstance = getDb();
  try {
    const { getCheckpointSeeds, CHECKPOINT_SEED_VERSION } = await import('./seeds/checkpoints');
    const [settings] = await dbInstance.select().from(schema.systemSettings).limit(1);
    const current = Number(settings?.checkpointSeedVersion ?? 0);
    if (current >= CHECKPOINT_SEED_VERSION) {
      log.info(`测评点知识库已入驻(v${current})，跳过 seed 加载`);
      return;
    }

    const seeds = getCheckpointSeeds();
    const existingRows = dbInstance.select({
      semanticKey: schema.assessmentCheckpoints.semanticKey,
      deviceKey: schema.assessmentCheckpoints.deviceKey,
      minLevel: schema.assessmentCheckpoints.minLevel,
      maxLevel: schema.assessmentCheckpoints.maxLevel,
    }).from(schema.assessmentCheckpoints).all();
    const keyOf = (s: { semanticKey: string; deviceKey: string; minLevel: number; maxLevel: number }) =>
      `${s.semanticKey}\u0001${s.deviceKey}\u0001${s.minLevel}\u0001${s.maxLevel}`;
    const existingKeys = new Set(existingRows.map(keyOf));
    const missing = seeds.filter(s => !existingKeys.has(keyOf(s)));

    const now = new Date().toISOString();
    if (missing.length > 0) {
      dbInstance.transaction((tx) => {
        for (let i = 0; i < missing.length; i += 50) {
          tx.insert(schema.assessmentCheckpoints).values(missing.slice(i, i + 50).map(s => ({
            id: randomUUID(),
            semanticKey: s.semanticKey,
            deviceKey: s.deviceKey,
            domain: s.domain || null,
            controlPoint: s.controlPoint || null,
            requirement: s.requirement,
            checkpoints: JSON.stringify(s.checkpoints),
            judgmentCriteria: s.judgmentCriteria || null,
            standardType: s.standardType || null,
            minLevel: s.minLevel,
            maxLevel: s.maxLevel,
            resultTemplate: s.resultTemplate || null,
            source: s.source || '内置/现场测评记录',
            createdAt: now,
            updatedAt: now,
          }))).onConflictDoNothing().run();
        }
      });
    }

    if (settings?.id) {
      await dbInstance.update(schema.systemSettings)
        .set({ checkpointSeedVersion: CHECKPOINT_SEED_VERSION, updatedAt: now })
        .where(eq(schema.systemSettings.id, settings.id));
    }
    log.info(`测评点知识库入驻完成: 本次新增 ${missing.length} 条（种子共 ${seeds.length} 条）`);
  } catch (error) {
    log.error('测评点知识库入驻失败:', error);
  }
}

/**
 * 等保大模型测评知识入驻（随包 resources/knowledge）。
 * 幂等策略与测评点种子一致：按 system_settings.dengbaoKnowledgeSeedVersion 判重；
 * 文档按固定 id onConflictDoNothing，只补缺失项，不覆盖用户手改；
 * 用户主动清空知识库不回滚版本，避免每次启动又把内置内容塞回去。
 */
async function initDengbaoKnowledge(): Promise<void> {
  const dbInstance = getDb();
  try {
    const { getDengbaoKnowledgeSeed, DENGBAO_KNOWLEDGE_SEED_VERSION } =
      await import('./seeds/dengbao-knowledge');
    const [settings] = await dbInstance.select().from(schema.systemSettings).limit(1);
    const current = Number(settings?.dengbaoKnowledgeSeedVersion ?? 0);
    if (current >= DENGBAO_KNOWLEDGE_SEED_VERSION) {
      log.info(`等保大模型知识已入驻(v${current})，跳过 seed 加载`);
      return;
    }

    const seed = getDengbaoKnowledgeSeed();
    if (seed.documents.length === 0) {
      log.warn('等保大模型知识资源目录为空或不存在，跳过入驻（不推进版本，下次启动重试）');
      return;
    }

    const now = new Date().toISOString();
    const existingIds = new Set(
      dbInstance.select({ id: schema.knowledgeDocuments.id })
        .from(schema.knowledgeDocuments).all().map(r => r.id)
    );
    const missingDocs = seed.documents.filter(d => !existingIds.has(d.id));
    const existingCategoryIds = new Set(
      dbInstance.select({ id: schema.knowledgeCategories.id })
        .from(schema.knowledgeCategories).all().map(r => r.id)
    );
    const missingCategories = seed.categories.filter(c => !existingCategoryIds.has(c.id));

    dbInstance.transaction((tx) => {
      if (missingCategories.length > 0) {
        tx.insert(schema.knowledgeCategories).values(missingCategories.map(c => ({
          ...c,
          createdAt: now,
          updatedAt: now,
        }))).onConflictDoNothing().run();
      }
      for (let i = 0; i < missingDocs.length; i += 50) {
        tx.insert(schema.knowledgeDocuments).values(missingDocs.slice(i, i + 50).map(d => ({
          ...d,
          uploadDate: now,
          createdAt: now,
          updatedAt: now,
        }))).onConflictDoNothing().run();
      }
      if (settings?.id) {
        tx.update(schema.systemSettings)
          .set({ dengbaoKnowledgeSeedVersion: DENGBAO_KNOWLEDGE_SEED_VERSION, updatedAt: now })
          .where(eq(schema.systemSettings.id, settings.id)).run();
      }
    });

    // 同步分类上的文档计数
    for (const c of seed.categories) {
      const counted = dbInstance.select({ n: count() })
        .from(schema.knowledgeDocuments)
        .where(eq(schema.knowledgeDocuments.categoryId, c.id)).get();
      const n = Number(counted?.n ?? 0);
      dbInstance.update(schema.knowledgeCategories)
        .set({ documentCount: n, updatedAt: now })
        .where(eq(schema.knowledgeCategories.id, c.id)).run();
    }

    log.info(`等保大模型知识入驻完成: 分类 ${missingCategories.length} 个、文档 ${missingDocs.length} 篇（种子共 ${seed.documents.length} 篇）`);
  } catch (error) {
    log.error('等保大模型知识入驻失败:', error);
  }
}
