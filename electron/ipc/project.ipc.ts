import { ipcMain, dialog } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import log from 'electron-log';
import { getDb } from '../db';
import * as schema from '../db/schema';
import { eq, like, and, desc, count, sql, not, or, lte, inArray, isNull } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import ExcelJS from 'exceljs';
import type { ProjectListParams } from '../../shared/types';
import { writeOperationLog } from '../utils/operation-log';
import { wrap, wrapRaw } from '../utils/ipc-wrapper';
import { resolveStandardIdForProject } from '../services/assessment-progress';
import { syncGroupStatusFromSystems } from '../services/project-status.service';
import {
  exportProjectArchive,
  previewProjectArchive,
  importProjectArchive,
  isArchiveEncrypted,
} from '../services/project-archive.service';
import { validateFsPath, validateReadablePath, authorizeUserFiles } from '../utils/path-resolver';
import { getAppDataPath } from '../main/paths';
import { formatLocalDate } from '../../shared/date-utils';

/**
 * 事务提交后清理系统的拓扑附件物理文件（best-effort，失败只告警不影响主流程）。
 * 白名单：仅删除受管 ai-chat-attachments 目录内的文件，拒绝任意路径。
 */
export async function cleanupTopologyAttachments(relativePaths: string[]): Promise<void> {
  if (!Array.isArray(relativePaths) || relativePaths.length === 0) return;
  try {
    const resolvedDir = path.resolve(path.join(await getAppDataPath(), 'ai-chat-attachments'));
    for (const rel of relativePaths) {
      try {
        const abs = await validateFsPath(rel);
        if (!abs.startsWith(resolvedDir + path.sep)) {
          log.warn('[project:remove] 拒绝清理非受管拓扑附件路径:', rel);
          continue;
        }
        await fs.promises.unlink(abs);
      } catch (e: any) {
        if (e?.code !== 'ENOENT') log.warn('[project:remove] 清理拓扑附件失败:', rel, e?.message);
      }
    }
  } catch (e: any) {
    log.warn('[project:remove] 清理拓扑附件时异常:', e?.message);
  }
}

async function calcProjectProgress(projectId: string): Promise<number> {
  try {
    const db = getDb();
    const project = await db.query.projects.findFirst({
      where: eq(schema.projects.id, projectId),
    });
    if (!project) return 0;

    // 解析项目扩展类型（与 assessment.ipc.ts 保持一致）
    const EXT_TYPE_MAP: Record<string, string> = {
      '安全通用要求': 'general',
      '云计算安全扩展要求': 'cloud',
      '移动互联安全扩展要求': 'mobile',
      '物联网安全扩展要求': 'iot',
      '工业控制系统安全扩展要求': 'industrial',
      '大数据安全扩展要求': 'bigdata',
      '大数据安全扩展要求（国标附录）': 'bigdata',
      '关键信息基础设施安全扩展要求': 'cii',
    };
    const projectExtCodes: string[] = [];
    if (project.extensionType) {
      for (const t of project.extensionType.split(',').filter(Boolean)) {
        const code = EXT_TYPE_MAP[t.trim()] || t.trim();
        if (!projectExtCodes.includes(code)) projectExtCodes.push(code);
      }
    }

    // 构建扩展类型过滤条件
    const extOrConditions = [eq(schema.assessmentItems.extensionType, 'general')];
    for (const ext of projectExtCodes) {
      extOrConditions.push(eq(schema.assessmentItems.extensionType, ext));
    }
    const extOr = or(...extOrConditions);

    // 获取项目所有测评对象
    const allAssets = await db.query.assets.findMany({
      where: and(
        eq(schema.assets.projectId, projectId),
        eq(schema.assets.isAssessmentTarget, 1),
      ),
    });
    // security_personnel 是登记类信息，不参与统计
    const assets = allAssets.filter(a => a.category !== 'security_personnel');

    // 按层面统计资产数量
    const CATEGORY_TO_DOMAIN: Record<string, string> = {
      'server_storage': 'secure_computing',
      'sys_doc': 'secure_computing',
      'network_device': 'secure_computing',
      'security_device': 'secure_computing',
      'business_app': 'secure_computing',
      'terminal': 'secure_computing',
      'management_platform': 'secure_computing',
      'machine_room': 'secure_physical',
      'data_resource': 'secure_computing',
      'network_boundary': 'secure_boundary',
      'data_category': 'secure_computing',
      'other_asset': 'secure_computing',
      'crypto_product': 'secure_computing',
    };
    const domainAssetCounts: Record<string, number> = {};
    for (const asset of assets) {
      const domainId = CATEGORY_TO_DOMAIN[asset.category] || 'secure_computing';
      domainAssetCounts[domainId] = (domainAssetCounts[domainId] || 0) + 1;
    }

    // 获取全局层面的测评项（assetId为空的项）
    const standardId = project.standardId;
    const globalItems = await db.query.assessmentItems.findMany({
      where: and(
        eq(schema.assessmentItems.standardId, standardId),
        extOr,
        ...(project.level ? [lte(schema.assessmentItems.minLevel, project.level)] : [])
      ),
      columns: { domain: true },
    });

    // 按层面统计测评项数量
    const domainItemCounts: Record<string, number> = {};
    for (const item of globalItems) {
      domainItemCounts[item.domain] = (domainItemCounts[item.domain] || 0) + 1;
    }

    // 全局层面列表：动态推导（凡不属于资产映射层面的域均为全局层面），
    // 兼容电力等行业标准的额外安全层面（如 domain-0「总体要求」）；与 report.service / 前端口径一致
    const assetDomainIds = new Set(Object.values(CATEGORY_TO_DOMAIN));
    const GLOBAL_DOMAINS = Object.keys(domainItemCounts).filter(d => !assetDomainIds.has(d));

    // 总项数 = Σ(每个层面的资产数 × 该层面测评项数) + 全局层面测评项数
    let total = 0;
    for (const [domainId, assetCount] of Object.entries(domainAssetCounts)) {
      const itemCount = domainItemCounts[domainId] || 0;
      total += assetCount * itemCount;
    }
    for (const domainId of GLOBAL_DOMAINS) {
      const itemCount = domainItemCounts[domainId] || 0;
      if (itemCount > 0 && !domainAssetCounts[domainId]) {
        total += itemCount;
      }
    }
    if (total === 0) total = 1;

    // 适用范围条件（用于子查询过滤itemId）
    const applicableConditions = [
      eq(schema.assessmentItems.standardId, standardId),
      extOr,
    ];
    if (project.level) {
      applicableConditions.push(lte(schema.assessmentItems.minLevel, project.level));
    }
    const itemIdsSubquery = db
      .select({ id: schema.assessmentItems.id })
      .from(schema.assessmentItems)
      .where(and(...applicableConditions));

    // 有效资产ID集合（防止孤儿记录影响统计）
    const validAssetIds = new Set(assets.map(a => a.id));
    const validAssetIdsArray = Array.from(validAssetIds);

    // 已完成：有判定记录的行数（每个资产的每个测评项是一行）
    const doneRecords = await db
      .select({ value: count() })
      .from(schema.assessmentRecords)
      .where(and(
        eq(schema.assessmentRecords.projectId, projectId),
        inArray(schema.assessmentRecords.itemId, itemIdsSubquery),
        sql`result IN ('compliant', 'conform', 'partial', 'non_compliant', 'nonconform', 'not_applicable')`,
        validAssetIdsArray.length > 0
          ? or(
              sql`(asset_id IS NULL OR asset_id = '')`,
              inArray(schema.assessmentRecords.assetId, validAssetIdsArray)
            )
          : sql`(asset_id IS NULL OR asset_id = '')`
      ));
    const done = doneRecords[0]?.value || 0;

    const progress = Math.min(100, Math.round((done / total) * 100));
    await db.update(schema.projects)
      .set({ progress })
      .where(eq(schema.projects.id, projectId));
    return progress;
  } catch {
    return 0;
  }
}

let lastAssetCountFixAt = 0;
const ASSET_COUNT_FIX_INTERVAL_MS = 60_000;

/**
 * 校准项目的 assetCount 冗余字段。
 * 该字段此前仅在备份恢复时写入，日常增删资产从不更新，导致列表/仪表盘统计漂移。
 *
 * 两处优化：
 * 1. 只更新「与实际计数不一致」的行 —— 原写法无条件 UPDATE 全表，
 *    即便一个数字都没变也要重写所有项目行并维护索引。
 * 2. 60 秒节流 —— 项目列表会被搜索、翻页、切页签反复触发，没必要每次都比对。
 *
 * @param force 传 true 跳过节流（资产增删后希望立即生效时使用）
 */
export async function recalculateProjectAssetCounts(force = false): Promise<void> {
  const now = Date.now();
  if (!force && now - lastAssetCountFixAt < ASSET_COUNT_FIX_INTERVAL_MS) return;
  lastAssetCountFixAt = now;
  try {
    const db = getDb();
    await db.run(sql`
      UPDATE projects
      SET asset_count = (
        SELECT COUNT(*) FROM assets
        WHERE assets.project_id = projects.id AND assets.is_assessment_target = 1
      )
      WHERE asset_count IS NULL
         OR asset_count <> (
           SELECT COUNT(*) FROM assets
           WHERE assets.project_id = projects.id AND assets.is_assessment_target = 1
         )
    `);
  } catch (error) {
    log.warn('校准项目资产数失败:', error);
  }
}

/**
 * 级联删除一个系统（projects 行）的全部数据，必须在事务内调用。
 *
 * 顺序与线上行为保持一致：子表 → 父表；并额外清理「无资产归属」的孤儿连接配置
 * （它们携带 password_encrypted，残留等同凭据泄露）。
 * 导出给 `projectGroup:remove` 复用，避免删除项目分组时另写一份枚举而漏掉子表。
 *
 * @returns 该系统的拓扑附件相对路径列表，供调用方在事务提交后清理物理文件（事务内不碰文件系统）。
 */
export function cascadeDeleteProject(tx: any, id: string): string[] {
  // 删除前收集拓扑附件路径，交给调用方在事务提交后清理，避免磁盘孤儿文件
  let topologyPaths: string[] = [];
  try {
    const row = tx.select({ attachments: schema.projects.topologyAttachments })
      .from(schema.projects).where(eq(schema.projects.id, id)).get() as { attachments: string | null } | undefined;
    const parsed = JSON.parse(row?.attachments || '[]');
    if (Array.isArray(parsed)) {
      topologyPaths = parsed.map((a: any) => a?.path).filter((p: any) => typeof p === 'string' && p);
    }
  } catch { /* 拓扑字段缺失或非法 JSON：无附件可清理 */ }

  // 先收集关联 id，再级联删除，避免遗留孤儿数据
  const assetRows = tx.select({ id: schema.assets.id }).from(schema.assets).where(eq(schema.assets.projectId, id)).all() as Array<{ id: string }>;
  const assetIds = assetRows.map(a => a.id);
  const taskRows = tx.select({ id: schema.collectionTasks.id, connectionId: schema.collectionTasks.connectionId }).from(schema.collectionTasks).where(eq(schema.collectionTasks.projectId, id)).all() as Array<{ id: string; connectionId: string }>;
  const taskIds = taskRows.map(t => t.id);
  // 采集任务引用的连接配置 id（去重、排除本地兜底的空串）
  const taskConnIds = [...new Set(taskRows.map(t => t.connectionId).filter(Boolean))] as string[];

  tx.delete(schema.assessmentRecords).where(eq(schema.assessmentRecords.projectId, id)).run();
  // 重大风险隐患分析：按项目清理，避免删除系统后留下孤儿判定行
  tx.delete(schema.majorRiskAnalysis).where(eq(schema.majorRiskAnalysis.projectId, id)).run();
  tx.delete(schema.issues).where(eq(schema.issues.projectId, id)).run();
  tx.delete(schema.projectMembers).where(eq(schema.projectMembers.projectId, id)).run();
  if (taskIds.length > 0) {
    tx.delete(schema.collectionResults).where(inArray(schema.collectionResults.taskId, taskIds)).run();
  }
  tx.delete(schema.collectionTasks).where(eq(schema.collectionTasks.projectId, id)).run();
  tx.delete(schema.collectionDocuments).where(eq(schema.collectionDocuments.projectId, id)).run();
  // 只清理已不被任何采集任务引用的配置，避免误删仍在其他项目中使用的共用配置
  if (taskConnIds.length > 0) {
    const stillUsedRows = tx
      .select({ connectionId: schema.collectionTasks.connectionId })
      .from(schema.collectionTasks)
      .where(inArray(schema.collectionTasks.connectionId, taskConnIds))
      .all() as Array<{ connectionId: string }>;
    const stillUsed = new Set(stillUsedRows.map(r => r.connectionId));
    const orphanConnIds = taskConnIds.filter(cid => !stillUsed.has(cid));
    if (orphanConnIds.length > 0) {
      const res = tx.delete(schema.connectionProfiles).where(
        and(
          inArray(schema.connectionProfiles.id, orphanConnIds),
          or(
            isNull(schema.connectionProfiles.assetId),
            eq(schema.connectionProfiles.assetId, '')
          )
        )
      ).run();
      if (res.changes > 0) {
        log.info(`[project:remove] 已清理 ${res.changes} 条无资产归属的孤儿连接配置（含加密凭据）`);
      }
    }
  }
  if (assetIds.length > 0) {
    tx.delete(schema.assetConnections).where(inArray(schema.assetConnections.assetId, assetIds)).run();
    tx.delete(schema.connectionProfiles).where(inArray(schema.connectionProfiles.assetId, assetIds)).run();
  }
  tx.delete(schema.assets).where(eq(schema.assets.projectId, id)).run();
  tx.delete(schema.projects).where(eq(schema.projects.id, id)).run();
  return topologyPaths;
}

export function registerProjectHandlers(): void {
  ipcMain.handle('project:list', wrap(async (_event, params: ProjectListParams) => {
      const db = getDb();
      // 每次列表加载前校准 assetCount 冗余字段，杜绝与 assets 表漂移
      await recalculateProjectAssetCounts();
      const { page = 1, pageSize = 20, keyword, status, level, excludeArchived, groupId } = params;

      const conditions = [];
      if (keyword) {
        const escapedKeyword = keyword.replace(/[%_\\]/g, '\\$&');
        // 系统列表按「系统名称」检索；老数据的 name 仍是历史项目名、system_name 才是系统名，
        // 两列都匹配才能保证升级后搜得到。
        conditions.push(or(
          sql`${schema.projects.name} LIKE ${`%${escapedKeyword}%`} ESCAPE '\\'`,
          sql`${schema.projects.systemName} LIKE ${`%${escapedKeyword}%`} ESCAPE '\\'`,
        ));
      }
      if (groupId) {
        conditions.push(eq(schema.projects.groupId, groupId));
      }
      if (status) {
        conditions.push(eq(schema.projects.status, status));
      }
      if (level) {
        conditions.push(eq(schema.projects.level, level));
      }
      if (excludeArchived) {
        conditions.push(not(eq(schema.projects.status, 'archived')));
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

      const totalResult = await db
        .select({ value: count() })
        .from(schema.projects)
        .where(whereClause);
      const total = totalResult[0]?.value || 0;

      const list = await db
        .select()
        .from(schema.projects)
        .where(whereClause)
        .orderBy(desc(schema.projects.createdAt))
        .limit(pageSize)
        .offset((page - 1) * pageSize);

      // calcProjectProgress 会写库并返回新的进度值，直接用返回值覆盖即可。
      // 原实现算完又整页重查一次同样的分页查询，白跑一趟。
      const progressMap = new Map<string, number>();
      for (const project of list) {
        progressMap.set(project.id, await calcProjectProgress(project.id));
      }

      return {
        list: list.map((p) => ({
          id: p.id,
          groupId: p.groupId || undefined,
          name: p.name,
          projectNo: p.projectNo || undefined,
          systemName: p.systemName,
          assessedUnit: p.assessedUnit || undefined,
          standardSystem: p.standardSystem || undefined,
          levelCombo: p.levelCombo || undefined,
          extensionType: p.extensionType || undefined,
          level: p.level,
          standardId: p.standardId,
          status: p.status as any,
          customerName: p.customerName || undefined,
          assessor: p.assessor || undefined,
          startDate: p.startDate || undefined,
          endDate: p.endDate || undefined,
          description: p.description || undefined,
          assetCount: p.assetCount,
          complianceRate: p.complianceRate || undefined,
          progress: progressMap.get(p.id) ?? p.progress ?? 0,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
        })),
        total,
      };
    })
  );

  ipcMain.handle('project:getStatistics', wrap(async () => {
      const db = getDb();

      const totalResult = await db
        .select({ value: count() })
        .from(schema.projects);
      const total = totalResult[0]?.value || 0;

      const statusGroups = await db
        .select({
          status: schema.projects.status,
          count: count(),
        })
        .from(schema.projects)
        .groupBy(schema.projects.status);

      const statusCounts: Record<string, number> = {
        draft: 0,
        in_progress: 0,
        completed: 0,
        archived: 0,
      };
      for (const row of statusGroups) {
        statusCounts[row.status] = row.count;
      }

      const levelGroups = await db
        .select({
          level: schema.projects.level,
          count: count(),
        })
        .from(schema.projects)
        .groupBy(schema.projects.level);

      const levelCounts: Record<number, number> = { 2: 0, 3: 0, 4: 0 };
      let otherLevelCount = 0;
      for (const row of levelGroups) {
        if (row.level >= 2 && row.level <= 4) {
          levelCounts[row.level] = row.count;
        } else {
          otherLevelCount += row.count;
        }
      }

      const assetResult = await db
        .select({ value: sql<number>`coalesce(sum(${schema.projects.assetCount}), 0)` })
        .from(schema.projects);
      const assetTotal = Number(assetResult[0]?.value) || 0;

      return {
        projectCount: total,
        inProgressCount: statusCounts.in_progress,
        completedCount: statusCounts.completed,
        draftCount: statusCounts.draft,
        archivedCount: statusCounts.archived,
        level2Count: levelCounts[2],
        level3Count: levelCounts[3],
        level4Count: levelCounts[4],
        otherLevelCount,
        assetCount: assetTotal,
      };
    })
  );

  ipcMain.handle('project:getTrend', wrap(async () => {
    const db = getDb();
    const rows = await db
      .select({ createdAt: schema.projects.createdAt })
      .from(schema.projects);

    const now = new Date();
    const months: string[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }

    const createdMap: Record<string, number> = Object.fromEntries(months.map((m) => [m, 0]));
    let beforeBase = 0;
    for (const row of rows) {
      if (!row.createdAt) continue;
      const d = new Date(row.createdAt);
      if (Number.isNaN(d.getTime())) continue;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      if (key in createdMap) {
        createdMap[key] += 1;
      } else if ((months[0] ?? '') > key) {
        beforeBase += 1;
      }
    }

    const created = months.map((m) => createdMap[m]);
    const cumulative: number[] = [];
    let running = beforeBase;
    for (const c of created) {
      running += c;
      cumulative.push(running);
    }

    return { months, created, cumulative };
  })
  );

  ipcMain.handle('project:get', wrap(async (_event, id: string) => {
      const db = getDb();
      const project = await db.query.projects.findFirst({
        where: eq(schema.projects.id, id),
      });
      if (!project) throw new Error('项目不存在');
      return project;
    })
  );

  // 解析项目适用的标准 ID（项目绑定值 → 同等级 → 默认 → 首条；绑定值指向已删除标准时自动回落）。
  // 前端 onsite-verification 依赖它避免硬编码标准 ID；此前只有 preload 声明、主进程未注册 → 调用必失败。
  ipcMain.handle('project:resolveStandardId', wrap(async (_event, projectId: string) => {
      return await resolveStandardIdForProject(projectId);
    })
  );

  ipcMain.handle('project:create', wrap(async (_event, data: any) => {
      const db = getDb();
      const now = new Date().toISOString();
      const id = randomUUID();

      // 如果传入了 levelCombo，自动计算 level 值（优先使用前端传入的）
      let level = Number(data.level);
      if (data.levelCombo && !level) {
        const match = data.levelCombo.match(/S(\d)A(\d)G(\d)/);
        if (match) {
          level = Math.max(parseInt(match[1]), parseInt(match[2]), parseInt(match[3]));
        }
      }
      if (!level) level = 3; // 默认三级

      // 根据等级选择对应的标准库
      const standardId = data.standardId || (level === 2 ? 'gb-t-22239-2019-l2' : 'gb-t-22239-2019-l3');

      // 自动生成项目编号 DJCP-XXX
      // 编号现在属于「项目分组」（project_groups.project_no）；分组下新建的系统
      // 不再生成编号，否则分组和系统会出现两个同格式编号、导出台账时分不清。
      let projectNo = data.projectNo;
      if (!projectNo && !data.groupId) {
        // P7：无分组系统此前也用 DJCP-XXX，与项目分组编号空间撞号（都会从 001 起）。
        // 改用独立前缀 SYS-XXX，两空间彻底分开；分组下系统仍不生成编号。
        const allProjects = await db.select({ projectNo: schema.projects.projectNo })
          .from(schema.projects)
          .where(like(schema.projects.projectNo, 'SYS-%'));

        let maxNum = 0;
        for (const p of allProjects) {
          const match = p.projectNo?.match(/SYS-(\d+)/);
          if (match) {
            const num = parseInt(match[1], 10);
            if (num > maxNum) maxNum = num;
          }
        }
        const nextNum = maxNum + 1;
        projectNo = `SYS-${String(nextNum).padStart(3, '0')}`;
      }

      await db.insert(schema.projects).values({
        id,
        groupId: data.groupId || null,
        name: data.name,
        projectNo,
        systemName: data.systemName,
        assessedUnit: data.assessedUnit,
        standardSystem: data.standardSystem,
        levelCombo: data.levelCombo,
        extensionType: data.extensionType,
        level,
        standardId,
        // 新系统一律草稿、零进度：状态由项目状态同步服务按系统状态推导，
        // 不允许客户端直接指定 completed / 100 污染分组状态与统计口径
        status: 'draft',
        customerName: data.customerName,
        assessor: data.assessor,
        startDate: data.startDate,
        endDate: data.endDate,
        description: data.description,
        progress: 0,
        createdAt: now,
        updatedAt: now,
      });

      calcProjectProgress(id).catch((err) => {
        log.error('[project:create] 进度计算失败:', err);
      });

      // 新系统入组可能改变项目状态（如给已完成项目加了一个草稿系统）
      // P6：改为 await，同步失败要上抛，避免"列表显示已完成但筛选不到"的口径不一致
      await syncGroupStatusFromSystems(data.groupId);

      const project = await db.query.projects.findFirst({
        where: eq(schema.projects.id, id),
      });
      if (!project) return;
      await writeOperationLog({
        action: 'create',
        module: 'project',
        targetId: id,
        targetName: project?.name || data.name,
        description: `创建项目: ${project?.name || data.name}`,
      });

      return project;
    })
  );


  /**
   * 系统拓扑图专用更新通道。
   *
   * 独立于 project:update 的原因：
   * 1. 白名单之外的拓扑字段不能走通用 update（防 Mass Assignment），这里单独放行并校验；
   * 2. 拓扑变化不影响测评进度，不该触发 calcProjectProgress 重算；
   * 3. 附件 JSON 与描述文本都可能较大，独立通道便于后续做体积/结构校验。
   */
  ipcMain.handle('project:updateTopology', wrap(async (_event, id: string, data: {
    attachments?: Array<{ name: string; path: string; size: number }>;
    description?: string;
  }) => {
    if (!id) throw new Error('系统 ID 无效');
    const patch: Record<string, any> = { updatedAt: new Date().toISOString() };

    if (data.attachments !== undefined) {
      if (!Array.isArray(data.attachments)) throw new Error('拓扑图附件格式无效');
      // 复用附件落盘规范：只接受受管相对路径 JSON，拒绝绝对路径与路径穿越
      const cleaned = data.attachments.map((a) => {
        const name = String(a?.name || '').trim();
        const p = String(a?.path || '').trim();
        const size = Number(a?.size);
        if (!name || !p) throw new Error('拓扑图附件缺名称或路径');
        if (p.includes('..') || path.isAbsolute(p) || p.includes('\0')) {
          throw new Error('拓扑图附件路径非法');
        }
        return { name: name.slice(0, 200), path: p.slice(0, 500), size: Number.isFinite(size) && size >= 0 ? size : 0 };
      });
      if (cleaned.length > 20) throw new Error('拓扑图最多 20 张');
      patch.topologyAttachments = JSON.stringify(cleaned);
    }

    if (data.description !== undefined) {
      const desc = String(data.description || '');
      if (desc.length > 50000) throw new Error('拓扑描述过长，请控制在 50000 字以内');
      patch.topologyDescription = desc;
    }

    const db = getDb();
    await db.update(schema.projects).set(patch).where(eq(schema.projects.id, id));
    const project = await db.query.projects.findFirst({ where: eq(schema.projects.id, id) });
    if (!project) throw new Error('系统不存在');
    await writeOperationLog({
      action: 'update',
      module: 'project',
      targetId: id,
      targetName: project.systemName || project.name,
      description: '更新系统拓扑图/分区分域描述',
    });
    return project;
  })
  );

  ipcMain.handle('project:update', wrap(async (_event, id: string, data: any) => {
      const db = getDb();
      const now = new Date().toISOString();

      // 如果传入了 levelCombo，自动计算 level 值
      let level = data.level;
      if (data.levelCombo) {
        const match = data.levelCombo.match(/S(\d)A(\d)G(\d)/);
        if (match) {
          level = Math.max(parseInt(match[1]), parseInt(match[2]), parseInt(match[3]));
        }
      }

      // 显式字段白名单，防止 Mass Assignment 覆盖 id/createdAt/standardId/projectNo 等内部字段
      const {
        name, systemName, assessedUnit, standardSystem, levelCombo,
        extensionType, status, customerName, assessor, startDate, endDate,
        description, progress,
      } = data;

      await db.update(schema.projects)
        .set({
          name, systemName, assessedUnit, standardSystem, levelCombo,
          extensionType, level, status, customerName, assessor, startDate,
          endDate, description, progress, updatedAt: now,
        })
        .where(eq(schema.projects.id, id));

      calcProjectProgress(id).catch((err) => {
        log.error('[project:update] 进度计算失败:', err);
      });

      // 系统状态/归档变化会连带项目（分组）状态
      if (status !== undefined) {
        const updated = await db.query.projects.findFirst({
          where: eq(schema.projects.id, id),
        });
        await syncGroupStatusFromSystems(updated?.groupId);
      }

      const project = await db.query.projects.findFirst({
        where: eq(schema.projects.id, id),
      });
      if (!project) return;
      await writeOperationLog({
        action: 'update',
        module: 'project',
        targetId: id,
        targetName: project?.name || data.name,
        description: `更新项目: ${project?.name || data.name}`,
      });

      return project;
    })
  );

  ipcMain.handle('project:remove', wrap(async (_event, id: string) => {
      const db = getDb();
      const project = db.select().from(schema.projects).where(eq(schema.projects.id, id)).get();
      let topologyPaths: string[] = [];
      db.transaction((tx) => {
        topologyPaths = cascadeDeleteProject(tx, id);
      });
      // 事务已提交，清理拓扑附件物理文件（best-effort）
      await cleanupTopologyAttachments(topologyPaths);
      // 剩余系统可能全是已完成/草稿，项目状态跟着变
      await syncGroupStatusFromSystems(project?.groupId);
      writeOperationLog({
        action: 'delete',
        module: 'project',
        targetId: id,
        targetName: project?.name,
        description: `删除项目: ${project?.name || id}`,
      });
    }, { moduleName: 'project', requireSession: true })
  );

  ipcMain.handle('project:export', wrapRaw(async (_event, projectId: string) => {
    try {
      const db = getDb();
      const project = await db.query.projects.findFirst({
        where: eq(schema.projects.id, projectId),
      });
      if (!project) return { success: false, error: new Error('项目不存在') };

      const assets = await db.query.assets.findMany({
        where: eq(schema.assets.projectId, projectId),
      });

      const workbook = new ExcelJS.Workbook();
      const ws = workbook.addWorksheet('项目信息');

      ws.columns = [
        { header: '项目名称', key: 'name', width: 20 },
        { header: '项目编号', key: 'projectNo', width: 18 },
        { header: '系统名称', key: 'systemName', width: 20 },
        { header: '被测单位', key: 'assessedUnit', width: 20 },
        { header: '保护等级', key: 'level', width: 10 },
        { header: '等级组合', key: 'levelCombo', width: 12 },
        { header: '标准体系', key: 'standardSystem', width: 16 },
        { header: '扩展类型', key: 'extensionType', width: 20 },
        { header: '资产数', key: 'assetCount', width: 10 },
        { header: '状态', key: 'status', width: 12 },
      ];

      ws.addRow({
        name: project.name,
        projectNo: project.projectNo,
        systemName: project.systemName,
        assessedUnit: project.assessedUnit,
        level: `第${project.level}级`,
        levelCombo: project.levelCombo,
        standardSystem: project.standardSystem,
        extensionType: project.extensionType,
        assetCount: assets.length,
        status: project.status,
      });

      ws.addRow([]);
      ws.addRow(['资产列表']);
      ws.addRow(['资产名称', 'IP地址', '类型', '操作系统', '说明']);
      for (const asset of assets) {
        ws.addRow([asset.name, asset.ip, asset.category, asset.os, asset.description]);
      }

      const result = await dialog.showSaveDialog({
        defaultPath: `${project.name}_导出数据.xlsx`,
        filters: [{ name: 'Excel文件', extensions: ['xlsx'] }],
      });
      if (result.canceled) return { success: false, error: new Error('用户取消') };

      await workbook.xlsx.writeFile(result.filePath!);
      return { success: true, data: { path: result.filePath } };
    } catch (error: any) {
      return { success: false, error };
    }
  }, { moduleName: 'project', requireSession: true }));

  ipcMain.handle('project:exportAll', wrapRaw(async (_event, projectIds?: string[]) => {
    try {
      const db = getDb();
      const projects = (projectIds && projectIds.length
        ? await db.select().from(schema.projects).where(inArray(schema.projects.id, projectIds))
        : await db.select().from(schema.projects)) as Array<typeof schema.projects.$inferSelect>;

      const STATUS_LABEL: Record<string, string> = {
        draft: '草稿',
        in_progress: '进行中',
        completed: '已完成',
        archived: '已归档',
      };

      const workbook = new ExcelJS.Workbook();
      const ws = workbook.addWorksheet('项目列表');

      ws.columns = [
        { header: '项目名称', key: 'name', width: 20 },
        { header: '项目编号', key: 'projectNo', width: 18 },
        { header: '系统名称', key: 'systemName', width: 20 },
        { header: '被测单位', key: 'assessedUnit', width: 20 },
        { header: '客户名称', key: 'customerName', width: 20 },
        { header: '保护等级', key: 'level', width: 10 },
        { header: '等级组合', key: 'levelCombo', width: 12 },
        { header: '标准体系', key: 'standardSystem', width: 16 },
        { header: '扩展类型', key: 'extensionType', width: 20 },
        { header: '测评师', key: 'assessor', width: 14 },
        { header: '开始日期', key: 'startDate', width: 14 },
        { header: '结束日期', key: 'endDate', width: 14 },
        { header: '说明', key: 'description', width: 30 },
        { header: '资产数', key: 'assetCount', width: 10 },
        { header: '状态', key: 'status', width: 12 },
        { header: '进度', key: 'progress', width: 10 },
      ];

      for (const p of projects) {
        ws.addRow({
          name: p.name,
          projectNo: p.projectNo ?? '',
          systemName: p.systemName,
          assessedUnit: p.assessedUnit ?? '',
          customerName: p.customerName ?? '',
          level: `第${p.level}级`,
          levelCombo: p.levelCombo ?? '',
          standardSystem: p.standardSystem ?? '',
          extensionType: p.extensionType ?? '',
          assessor: p.assessor ?? '',
          startDate: p.startDate ?? '',
          endDate: p.endDate ?? '',
          description: p.description ?? '',
          assetCount: p.assetCount ?? 0,
          status: STATUS_LABEL[p.status] ?? p.status,
          progress: `${p.progress}%`,
        });
      }

      const result = await dialog.showSaveDialog({
        defaultPath: projects.length === 1 ? `${projects[0].name}_项目清单.xlsx` : `项目清单_${projects.length}个.xlsx`,
        filters: [{ name: 'Excel文件', extensions: ['xlsx'] }],
      });
      if (result.canceled || !result.filePath) return { success: false, error: new Error('用户取消') };
      const safePath = await validateFsPath(result.filePath);

      await workbook.xlsx.writeFile(safePath);
      return { success: true, data: { path: safePath } };
    } catch (error: any) {
      return { success: false, error };
    }
  }, { moduleName: 'project', requireSession: true }));

  // ============ 项目归档：把项目的全部数据（含附件与依赖标准）整体导出 / 还原 ============
  //
  // 与上面 Excel 清单导出的分工：
  //  - Excel 清单 = 给人看/给台账用的表格，只含项目字段，不可回导；
  //  - 项目归档   = 含资产、测评记录、问题、采集结果、附件、依赖标准的完整数据包，可原样还原。

  /** 选择待导入的归档包，返回路径与是否加密（加密时前端需先要口令再预览） */
  ipcMain.handle('project:selectArchive', wrapRaw(async () => {
    try {
      const result = await dialog.showOpenDialog({
        filters: [{ name: '项目归档包', extensions: ['zip'] }],
        properties: ['openFile'],
      });
      if (result.canceled || !result.filePaths.length) {
        return { success: false, error: new Error('用户取消') };
      }
      authorizeUserFiles(result.filePaths);
      const safePath = await validateReadablePath(result.filePaths[0], '归档文件');
      return { success: true, data: { path: safePath, encrypted: isArchiveEncrypted(safePath) } };
    } catch (error: any) {
      return { success: false, error };
    }
  }, { moduleName: 'project', requireSession: true }));

  ipcMain.handle('project:exportArchive', wrapRaw(async (
    _event,
    payload: { projectIds: string[]; password?: string; includeStandards?: boolean; includeCredentials?: boolean },
  ) => {
    try {
      const projectIds = payload?.projectIds || [];
      if (!projectIds.length) return { success: false, error: new Error('请至少选择一个项目') };

      const db = getDb();
      const rows = (await db
        .select({ id: schema.projects.id, name: schema.projects.name })
        .from(schema.projects)
        .where(inArray(schema.projects.id, projectIds))) as Array<{ id: string; name: string }>;
      if (!rows.length) return { success: false, error: new Error('所选项目不存在') };

      const stamp = formatLocalDate();
      const defaultName = rows.length === 1
        ? `${rows[0].name}_项目归档_${stamp}.zip`
        : `项目归档_${rows.length}个项目_${stamp}.zip`;

      const result = await dialog.showSaveDialog({
        defaultPath: defaultName,
        filters: [{ name: '项目归档包', extensions: ['zip'] }],
      });
      if (result.canceled || !result.filePath) return { success: false, error: new Error('用户取消') };
      const safePath = await validateFsPath(result.filePath);

      const res = await exportProjectArchive({
        projectIds,
        destPath: safePath,
        password: payload?.password,
        includeStandards: payload?.includeStandards !== false,
        includeCredentials: payload?.includeCredentials === true,
      });
      if (!res.success) return { success: false, error: new Error(res.error || '导出失败') };

      await writeOperationLog({
        action: 'export',
        module: 'project',
        targetId: projectIds.join(','),
        targetName: rows.map(r => r.name).join('、'),
        description: `导出项目归档: ${rows.length} 个项目 / ${res.fileCount || 0} 个附件`,
      });
      return { success: true, data: res };
    } catch (error: any) {
      return { success: false, error };
    }
  }, { moduleName: 'project', requireSession: true }));

  ipcMain.handle('project:previewArchive', wrapRaw(async (
    _event,
    payload: { archivePath: string; password?: string },
  ) => {
    try {
      if (!payload?.archivePath) return { success: false, error: new Error('未选择归档文件') };
      const safePath = await validateReadablePath(payload.archivePath, '归档文件');
      const res = await previewProjectArchive(safePath, payload?.password);
      if (!res.success) return { success: false, error: new Error(res.error || '无法读取归档') };
      return { success: true, data: res };
    } catch (error: any) {
      return { success: false, error };
    }
  }, { moduleName: 'project', requireSession: true }));

  ipcMain.handle('project:importArchive', wrapRaw(async (
    _event,
    payload: { archivePath: string; password?: string; strategy: 'skip' | 'overwrite' | 'copy' },
  ) => {
    try {
      if (!payload?.archivePath) return { success: false, error: new Error('未选择归档文件') };
      const safePath = await validateReadablePath(payload.archivePath, '归档文件');
      const res = await importProjectArchive({
        archivePath: safePath,
        password: payload?.password,
        strategy: payload?.strategy || 'skip',
      });
      if (!res.success) return { success: false, error: new Error(res.error || '导入失败') };

      // 冗余字段回写：assetCount / progress 都是快照值，归档带来的是导出当时的数字，
      // 按本机真实的资产数与测评记录重算，避免列表页显示与点进去看到的不一致。
      // 必须 force：用户导入归档前必然打开过项目列表（已刷新 60s 节流窗口），
      // 不带 force 会直接跳过校准，导入后连着几次刷新列表都沿用归档里的旧数字。
      await recalculateProjectAssetCounts(true);
      const db = getDb();
      // 导入的系统状态可能改变所属项目（分组）状态，逐个同步
      const affectedGroups = new Set<string>();
      for (const item of res.imported) {
        try {
          const progress = await calcProjectProgress(item.id);
          await db
            .update(schema.projects)
            .set({ progress, updatedAt: new Date().toISOString() })
            .where(eq(schema.projects.id, item.id));
          const imported = await db.query.projects.findFirst({
            where: eq(schema.projects.id, item.id),
          });
          if (imported?.groupId) affectedGroups.add(imported.groupId);
        } catch (e) {
          log.warn(`[项目归档] 进度重算失败（沿用归档值）: ${item.id}`, e);
        }
      }
      for (const groupId of affectedGroups) {
        await syncGroupStatusFromSystems(groupId);
      }

      await writeOperationLog({
        action: 'import',
        module: 'project',
        targetId: res.imported.map(i => i.id).join(','),
        targetName: res.imported.map(i => i.name).join('、'),
        description: `导入项目归档: ${res.imported.length} 个项目 / ${res.restoredFiles} 个附件（冲突策略: ${payload?.strategy || 'skip'}）`,
        detailJson: JSON.stringify({ warnings: res.warnings, skipped: res.skipped }),
      });
      return { success: true, data: res };
    } catch (error: any) {
      return { success: false, error };
    }
  }, { moduleName: 'project', requireSession: true }));
}