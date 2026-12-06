import { ipcMain, dialog } from 'electron';
import { randomUUID } from 'crypto';
import ExcelJS from 'exceljs';
import { getDb } from '../db';
import * as schema from '../db/schema';
import { eq, and, inArray } from 'drizzle-orm';
import type {
  MajorRiskRow,
  MajorRiskListResult,
  MajorRiskSummary,
  MajorRiskSavePayload,
  MajorRiskCatalogItem,
  MajorRiskApplyMatchPayload,
  MajorRiskVerdict,
} from '../../shared/types';
import { wrap } from '../utils/ipc-wrapper';
import { getRowMaxHeight, styleCell } from '../utils/excel-helper';
import { buildAssetSheetGroups } from '../utils/excel-sheet-groups';
import { matchCatalogCandidates, searchAssessmentRecords } from '../services/major-risk.service';
import { FALLBACK_DOMAIN_LABELS, getSecurityDomainName, type DomainMeta } from '../../shared/domain-labels';
import { formatLocalDate } from '../../shared/date-utils';

/**
 * 重大风险隐患识别与分析后端。
 *
 * 清单（major_risk_catalog）全局共用，由用户提供内容后导入/编辑；
 * 分析结论（major_risk_analysis）一条问题一份，三要素各一段话 + 最终判定。
 * AI 判定返回草稿不写库，前端人工复核后走 majorRisk:save（带归属校验与字段白名单）。
 */

const LEVEL_LABEL: Record<string, string> = { high: '高', medium: '中', low: '低' };
const VERDICT_LABEL: Record<MajorRiskVerdict, string> = {
  major: '属于重大风险隐患',
  non_major: '不属于',
  pending: '待判定',
};

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function normalizeVerdict(value: unknown): MajorRiskVerdict {
  return value === 'major' || value === 'non_major' || value === 'pending' ? value : 'pending';
}

function toCatalogItem(row: any): MajorRiskCatalogItem {
  return {
    id: row.id,
    code: row.code || undefined,
    title: row.title || '',
    category: row.category || undefined,
    criteria: row.criteria || undefined,
    keywords: row.keywords || undefined,
    source: row.source || undefined,
    sortOrder: Number(row.sortOrder ?? row.sort_order ?? 0),
    enabled: Number(row.enabled ?? 1) === 1,
    createdAt: row.createdAt || row.created_at || '',
    updatedAt: row.updatedAt || row.updated_at || '',
  };
}

/** 把 issues 行 + 分析行 + 资产名映射成前端视图行 */
function toRow(issue: any, analysis: any | undefined, assetId?: string | null, assetName?: string): MajorRiskRow {
  return {
    issueId: issue.id,
    projectId: issue.projectId,
    issueTitle: issue.issueTitle || '',
    issueDescription: issue.issueDescription || '',
    securityDomain: issue.securityDomain || '',
    controlPoint: issue.controlPoint || '',
    controlName: issue.controlName || '',
    assetId: assetId || undefined,
    assetName: assetName || '',
    riskLevel: (['high', 'medium', 'low'].includes(issue.riskLevel) ? issue.riskLevel : 'medium') as MajorRiskRow['riskLevel'],
    status: issue.status || 'pending',
    catalogId: analysis?.catalogId || undefined,
    catalogTitle: analysis?.catalogTitle || undefined,
    relevance: analysis?.relevance || undefined,
    severity: analysis?.severity || undefined,
    frequency: analysis?.frequency || undefined,
    verdict: normalizeVerdict(analysis?.verdict),
    conclusion: analysis?.conclusion || undefined,
    analyst: analysis?.analyst || undefined,
    analyzedAt: analysis?.analyzedAt || undefined,
    reviewedAt: analysis?.reviewedAt || undefined,
    source: analysis?.source === 'ai' ? 'ai' : 'manual',
    matchStatus: analysis?.matchStatus === 'matched' || analysis?.matchStatus === 'unmatched'
      ? analysis.matchStatus : undefined,
    matchReason: analysis?.matchReason || undefined,
    matchedAt: analysis?.matchedAt || undefined,
  };
}

async function loadRows(projectId: string): Promise<{ list: MajorRiskRow[]; catalogCount: number }> {
  const db = getDb();
  const issues = await db.select().from(schema.issues).where(eq(schema.issues.projectId, projectId));
  const analyses = await db.select().from(schema.majorRiskAnalysis)
    .where(eq(schema.majorRiskAnalysis.projectId, projectId));
  const analysisByIssue = new Map<string, any>();
  analyses.forEach(a => analysisByIssue.set(a.issueId, a));

  const assetIds = [...new Set(issues.map((i: any) => i.assetId).filter(Boolean))] as string[];
  const assetMap: Record<string, string> = {};
  if (assetIds.length > 0) {
    const assets = await db.select().from(schema.assets).where(inArray(schema.assets.id, assetIds));
    assets.forEach((a: any) => { assetMap[a.id] = a.name || ''; });
  }

  const catalogRows = await db.select().from(schema.majorRiskCatalog)
    .where(eq(schema.majorRiskCatalog.enabled, 1));
  const list = issues.map((i: any) => toRow(
    i,
    analysisByIssue.get(i.id),
    i.assetId || undefined,
    i.assetId ? assetMap[i.assetId] : undefined,
  ));
  // 待判定排前；已分析按分析时间倒序
  list.sort((a, b) => {
    const aDone = a.verdict !== 'pending' ? 1 : 0;
    const bDone = b.verdict !== 'pending' ? 1 : 0;
    if (aDone !== bDone) return aDone - bDone;
    if (aDone === 1) return (b.analyzedAt || '').localeCompare(a.analyzedAt || '');
    return 0;
  });
  return { list, catalogCount: catalogRows.length };
}

function buildSummary(rows: MajorRiskRow[], catalogCount: number): MajorRiskSummary {
  return {
    total: rows.length,
    analyzed: rows.filter(r => r.verdict !== 'pending').length,
    pending: rows.filter(r => r.verdict === 'pending').length,
    major: rows.filter(r => r.verdict === 'major').length,
    nonMajor: rows.filter(r => r.verdict === 'non_major').length,
    catalogCount,
    identified: rows.filter(r => !!r.matchStatus).length,
    matched: rows.filter(r => r.matchStatus === 'matched').length,
    unmatched: rows.filter(r => r.matchStatus === 'unmatched').length,
  };
}

export function registerMajorRiskHandlers(): void {
  // ---- 清单管理（全局） ----
  ipcMain.handle('majorRisk:catalogList', wrap(async () => {
    const db = getDb();
    const rows = await db.select().from(schema.majorRiskCatalog);
    return rows
      .map(toCatalogItem)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title));
  }, { moduleName: 'majorRisk' }));

  ipcMain.handle('majorRisk:catalogSave', wrap(async (_event, raw: Partial<MajorRiskCatalogItem> & { id?: string }) => {
    const db = getDb();
    const now = new Date().toISOString();
    const title = textOf(raw?.title).trim();
    if (!title) throw new Error('请填写隐患名称');
    const values = {
      code: textOf(raw.code).slice(0, 80) || null,
      title: title.slice(0, 300),
      category: textOf(raw.category).slice(0, 120) || null,
      criteria: textOf(raw.criteria).slice(0, 4000) || null,
      keywords: textOf(raw.keywords).slice(0, 2000) || null,
      source: textOf(raw.source).slice(0, 300) || null,
      sortOrder: Number.isFinite(raw.sortOrder) ? Number(raw.sortOrder) : 0,
      enabled: raw.enabled === false ? 0 : 1,
      updatedAt: now,
    };
    if (raw.id) {
      await db.update(schema.majorRiskCatalog).set(values).where(eq(schema.majorRiskCatalog.id, raw.id));
      const [updated] = await db.select().from(schema.majorRiskCatalog).where(eq(schema.majorRiskCatalog.id, raw.id)).limit(1);
      return toCatalogItem(updated);
    }
    const id = randomUUID();
    await db.insert(schema.majorRiskCatalog).values({
      id,
      ...values,
      createdAt: now,
    });
    const [created] = await db.select().from(schema.majorRiskCatalog).where(eq(schema.majorRiskCatalog.id, id)).limit(1);
    return toCatalogItem(created);
  }, { moduleName: 'majorRisk' }));

  ipcMain.handle('majorRisk:catalogRemove', wrap(async (_event, id: string) => {
    const db = getDb();
    if (!id) throw new Error('缺少清单条目ID');
    await db.delete(schema.majorRiskCatalog).where(eq(schema.majorRiskCatalog.id, id));
  }, { moduleName: 'majorRisk' }));

  ipcMain.handle('majorRisk:catalogImport', wrap(async (_event, items: Array<Partial<MajorRiskCatalogItem>>) => {
    const db = getDb();
    if (!Array.isArray(items)) throw new Error('导入内容格式不正确');
    const now = new Date().toISOString();
    const clean = items
      .map(it => ({ ...it, title: textOf(it?.title).trim() }))
      .filter(it => !!it.title)
      .slice(0, 3000);
    // 全量替换：清单是用户提供的单一来源，导入即覆盖，避免重复累积。
    // 删除与插入必须同一事务，否则中途失败会留下空清单或半套清单且不会自愈
    db.transaction((tx) => {
      tx.delete(schema.majorRiskCatalog).run();
      for (let i = 0; i < clean.length; i++) {
        const it = clean[i];
        tx.insert(schema.majorRiskCatalog).values({
          id: randomUUID(),
          code: textOf(it.code).slice(0, 80) || null,
          title: it.title!.slice(0, 300),
          category: textOf(it.category).slice(0, 120) || null,
          criteria: textOf(it.criteria).slice(0, 4000) || null,
          keywords: textOf(it.keywords).slice(0, 2000) || null,
          source: textOf(it.source).slice(0, 300) || null,
          sortOrder: Number.isFinite(it.sortOrder) ? Number(it.sortOrder) : i,
          enabled: it.enabled === false ? 0 : 1,
          createdAt: now,
          updatedAt: now,
        }).run();
      }
    });
    return { count: clean.length, replaced: true };
  }, { moduleName: 'majorRisk' }));

  // ---- 召回（供页面展示"命中依据"与 AI 识别前使用） ----
  ipcMain.handle('majorRisk:matchCatalog', wrap(async (_event, params: {
    issueTitle?: string;
    issueDescription?: string;
    securityDomain?: string;
    controlPoint?: string;
    controlName?: string;
    assetName?: string;
  }) => {
    const db = getDb();
    const rows = await db.select().from(schema.majorRiskCatalog)
      .where(eq(schema.majorRiskCatalog.enabled, 1));
    return matchCatalogCandidates(params || {}, rows.map(toCatalogItem));
  }, { moduleName: 'majorRisk' }));

  ipcMain.handle('majorRisk:searchRecords', wrap(async (_event, params: {
    projectId: string; issueId?: string; keyword?: string;
  }) => {
    if (!params?.projectId) throw new Error('缺少项目ID');
    return searchAssessmentRecords(params);
  }, { moduleName: 'majorRisk' }));

  // ---- 分析结论读写 ----
  ipcMain.handle('majorRisk:list', wrap(async (_event, params: { projectId: string }) => {
    const projectId = params?.projectId;
    if (!projectId) throw new Error('缺少项目ID');
    const { list, catalogCount } = await loadRows(projectId);
    const result: MajorRiskListResult = { list, summary: buildSummary(list, catalogCount) };
    return result;
  }, { moduleName: 'majorRisk' }));

  ipcMain.handle('majorRisk:save', wrap(async (_event, payload: MajorRiskSavePayload) => {
    const db = getDb();
    const { issueId, projectId } = payload || ({} as MajorRiskSavePayload);
    if (!issueId || !projectId) throw new Error('缺少问题ID或项目ID');

    // 归属校验：只允许改本项目名下的问题
    const [issue] = await db.select().from(schema.issues)
      .where(and(eq(schema.issues.id, issueId), eq(schema.issues.projectId, projectId)))
      .limit(1);
    if (!issue) throw new Error('问题不存在或不属于当前系统');

    const now = new Date().toISOString();
    const verdict = normalizeVerdict(payload.verdict);
    let catalogId = textOf(payload.catalogId).slice(0, 100) || null;
    // AI 来源二次校验：清单表里查不到的编号（模型编造）落库前清掉，
    // catalogTitle 保留作为快照依据，但不再挂一个不存在的条目 id。
    if (payload.source === 'ai' && catalogId) {
      const [known] = await db.select({ id: schema.majorRiskCatalog.id })
        .from(schema.majorRiskCatalog).where(eq(schema.majorRiskCatalog.id, catalogId)).limit(1);
      if (!known) catalogId = null;
    }
    const values = {
      projectId,
      issueId,
      catalogId,
      catalogTitle: textOf(payload.catalogTitle).slice(0, 300) || null,
      relevance: textOf(payload.relevance).slice(0, 3000) || null,
      severity: textOf(payload.severity).slice(0, 3000) || null,
      frequency: textOf(payload.frequency).slice(0, 3000) || null,
      verdict,
      conclusion: textOf(payload.conclusion).slice(0, 3000) || null,
      analyst: textOf(payload.analyst).slice(0, 100) || null,
      source: payload.source === 'ai' ? 'ai' : 'manual',
      analyzedAt: now,
      reviewedAt: now,
      updatedAt: now,
    };

    const [existing] = await db.select().from(schema.majorRiskAnalysis)
      .where(eq(schema.majorRiskAnalysis.issueId, issueId)).limit(1);
    let savedId: string;
    if (existing) {
      savedId = existing.id;
      // reviewedAt 只记录人工复核：AI 草稿回写不制造"已复核"假象。
      // 若此前已人工复核、现在重跑 AI，判定内容已变，复核时间同步清空，需重新复核。
      const finalValues = values.source === 'ai'
        ? { ...values, reviewedAt: null }
        : values;
      await db.update(schema.majorRiskAnalysis).set(finalValues).where(eq(schema.majorRiskAnalysis.id, existing.id));
    } else {
      savedId = randomUUID();
      await db.insert(schema.majorRiskAnalysis).values({
        id: savedId,
        ...values,
        reviewedAt: values.source === 'ai' ? null : now,
        createdAt: now,
      });
    }
    const [saved] = await db.select().from(schema.majorRiskAnalysis)
      .where(eq(schema.majorRiskAnalysis.id, savedId)).limit(1);
    const [asset] = issue.assetId
      ? await db.select().from(schema.assets).where(eq(schema.assets.id, issue.assetId)).limit(1)
      : [];
    return toRow(issue, saved, issue.assetId || undefined, asset?.name);
  }, { moduleName: 'majorRisk' }));

  ipcMain.handle('majorRisk:clear', wrap(async (_event, payload: { issueId: string; projectId: string }) => {
    const db = getDb();
    // 必须同时带 issueId 与 projectId：早期兼容字符串调用会跳过归属校验构成越权后门，已移除
    const issueId = payload?.issueId;
    const projectId = payload?.projectId;
    if (!issueId || !projectId) throw new Error('缺少问题ID或项目ID');
    const [issue] = await db.select().from(schema.issues)
      .where(and(eq(schema.issues.id, issueId), eq(schema.issues.projectId, projectId)))
      .limit(1);
    if (!issue) throw new Error('问题不存在或不属于当前系统');
    await db.delete(schema.majorRiskAnalysis).where(and(
      eq(schema.majorRiskAnalysis.issueId, issueId),
      eq(schema.majorRiskAnalysis.projectId, projectId),
    ));
  }, { moduleName: 'majorRisk' }));

  /**
   * 第一阶段识别结果落库：只写 match_* 与清单快照，三要素与最终判定一律清空，
   * 强制用户走第二阶段复核；重复识别会覆盖旧的识别与判定（前端必须先确认）。
   */
  ipcMain.handle('majorRisk:applyMatch', wrap(async (_event, raw: MajorRiskApplyMatchPayload) => {
    const db = getDb();
    const projectId = textOf(raw?.projectId).trim();
    if (!projectId) throw new Error('缺少项目ID');
    const incoming = Array.isArray(raw?.results) ? raw.results : [];
    if (incoming.length === 0) throw new Error('没有可应用的识别结果');

    // 同一 issueId 多次出现时以最后一条为准，避免批量结果重复写入
    const byIssue = new Map<string, { matched: boolean; catalogId: string; catalogTitle: string; reason: string }>();
    for (const item of incoming) {
      const issueId = textOf(item?.issueId).trim();
      if (!issueId) continue;
      byIssue.set(issueId, {
        matched: item.matched === true,
        catalogId: textOf(item.catalogId).trim(),
        catalogTitle: textOf(item.catalogTitle).trim(),
        reason: textOf(item.reason).trim(),
      });
    }
    const issueIds = [...byIssue.keys()];
    if (issueIds.length === 0) throw new Error('识别结果中没有有效的问题ID');

    // 归属校验：只处理本项目名下的问题，禁止跨项目写入
    const ownedRows = await db.select({ id: schema.issues.id })
      .from(schema.issues)
      .where(and(eq(schema.issues.projectId, projectId), inArray(schema.issues.id, issueIds)));
    const owned = new Set(ownedRows.map(r => r.id));
    if (owned.size === 0) throw new Error('识别结果中的问题均不属于当前系统');

    const catalogIds = [...new Set(
      [...byIssue.values()].filter(r => r.matched && r.catalogId).map(r => r.catalogId),
    )];
    const catalogTitles = new Map<string, string>();
    if (catalogIds.length > 0) {
      const catalogs = await db.select({
        id: schema.majorRiskCatalog.id, title: schema.majorRiskCatalog.title,
      }).from(schema.majorRiskCatalog).where(inArray(schema.majorRiskCatalog.id, catalogIds));
      catalogs.forEach(c => catalogTitles.set(c.id, c.title));
    }

    const now = new Date().toISOString();
    let applied = 0;
    let matched = 0;
    let unmatched = 0;
    db.transaction((tx) => {
      for (const [issueId, item] of byIssue) {
        if (!owned.has(issueId)) continue;
        // 命中必须带真实存在的清单编号；编号失效一律按未命中处理
        const catalogId = item.matched && catalogTitles.has(item.catalogId) ? item.catalogId : '';
        const isMatched = !!catalogId;
        const values = {
          projectId,
          issueId,
          matchStatus: isMatched ? 'matched' : 'unmatched',
          matchReason: item.reason.slice(0, 1200) || null,
          matchedAt: now,
          catalogId: catalogId || null,
          catalogTitle: isMatched ? (item.catalogTitle || catalogTitles.get(catalogId) || '') : null,
          relevance: null,
          severity: null,
          frequency: null,
          verdict: 'pending',
          conclusion: null,
          analyst: null,
          analyzedAt: null,
          reviewedAt: null,
          source: 'ai',
          updatedAt: now,
        };
        const existing = tx.select().from(schema.majorRiskAnalysis)
          .where(eq(schema.majorRiskAnalysis.issueId, issueId)).get();
        if (existing) {
          tx.update(schema.majorRiskAnalysis).set(values)
            .where(eq(schema.majorRiskAnalysis.id, existing.id)).run();
        } else {
          tx.insert(schema.majorRiskAnalysis).values({
            id: randomUUID(),
            ...values,
            createdAt: now,
          }).run();
        }
        applied++;
        if (isMatched) matched++;
        else unmatched++;
      }
    });
    return { applied, matched, unmatched };
  }, { moduleName: 'majorRisk' }));

  // ---- 导出 Excel ----
  ipcMain.handle('majorRisk:exportExcel', wrap(async (_event, projectId: string) => {
    const db = getDb();
    if (!projectId) throw new Error('缺少项目ID');
    const project = await db.query.projects.findFirst({ where: eq(schema.projects.id, projectId) });
    const projectName = project?.name || '未知项目';
    // 安全域名称：优先取项目标准库的 domainsMeta 覆盖，未自定义时回落国标十域兜底映射，
    // 与问题页/风险分析页 domainMetaMap 的展示口径一致，避免导出显示英文 ID。
    const domainOverrides: Record<string, DomainMeta> = {};
    const domainOrder: string[] = [];
    if (project?.standardId) {
      const std = await db.query.standards.findFirst({ where: eq(schema.standards.id, project.standardId) });
      if (std?.domainsMeta) {
        try {
          const parsed = JSON.parse(std.domainsMeta);
          if (Array.isArray(parsed)) {
            for (const d of parsed) {
              if (d?.id) domainOrder.push(d.id);
              if (d?.id && d?.name) domainOverrides[d.id] = d;
            }
          }
        } catch { /* domainsMeta 损坏时忽略，走兜底映射 */ }
      }
    }
    if (domainOrder.length === 0) domainOrder.push(...Object.keys(FALLBACK_DOMAIN_LABELS));
    const { list } = await loadRows(projectId);
    // 与页面口径一致：只导出第一阶段命中的问题；历史数据（尚未跑识别但已判定）保留导出
    const exportRows = list.filter(r => r.matchStatus === 'matched' || (!r.matchStatus && r.verdict !== 'pending'));

    // 与整改建议/评估记录导出同口径：按「安全域_资产」分 sheet；无测评对象的历史问题单独成表
    const groups = buildAssetSheetGroups(exportRows, {
      domainOrder,
      domainName: domain => getSecurityDomainName(domain, domainOverrides),
    });
    // 空数据时保留原单表表头，避免导出零 sheet 工作簿（ExcelJS 会直接报错）
    const sheetTargets: Array<{ sheetName: string; rows: typeof exportRows }> = groups.length > 0
      ? groups.map(g => ({ sheetName: g.sheetName, rows: g.rows }))
      : [{ sheetName: '重大风险隐患识别与分析', rows: [] }];

    const workbook = new ExcelJS.Workbook();
    const columns = [
      { header: '序号', key: 'index', width: 7 },
      { header: '问题描述', key: 'issueDescription', width: 32 },
      { header: '安全域', key: 'securityDomain', width: 16 },
      { header: '测评对象', key: 'assetName', width: 18 },
      { header: '控制点', key: 'controlPoint', width: 16 },
      { header: '初判等级', key: 'riskLevel', width: 11 },
      { header: '命中清单条目', key: 'catalogTitle', width: 30 },
      { header: '匹配依据', key: 'matchReason', width: 50 },
      { header: '相关性', key: 'relevance', width: 50 },
      { header: '严重性', key: 'severity', width: 50 },
      { header: '高发性', key: 'frequency', width: 50 },
      { header: '最终判定', key: 'verdict', width: 16 },
      { header: '综合结论', key: 'conclusion', width: 50 },
      { header: '复核人', key: 'analyst', width: 14 },
    ];
    for (const target of sheetTargets) {
      const worksheet = workbook.addWorksheet(target.sheetName);
      worksheet.columns = columns as ExcelJS.Column[];
      const headerRow = worksheet.getRow(1);
      headerRow.eachCell(cell => {
        styleCell(cell, { bold: true, fontSize: 12, fontColor: 'FFFFFFFF', bgColor: 'FF409EFF', alignH: 'center', alignV: 'middle', border: 'medium' });
      });
      headerRow.height = 30;

      target.rows.forEach((r, index) => {
        const row = worksheet.addRow({
          index: index + 1,
          // 列 key 为 issueDescription：显示问题描述正文（页面第 98 行同口径）；
          // 历史数据描述为空时回落标题，避免出现整列空白。
          issueDescription: r.issueDescription || r.issueTitle || '-',
          securityDomain: getSecurityDomainName(r.securityDomain, domainOverrides),
          assetName: r.assetName || '-',
          controlPoint: r.controlPoint,
          riskLevel: `${LEVEL_LABEL[r.riskLevel] || '中'}风险`,
          catalogTitle: r.catalogTitle || '',
          matchReason: r.matchReason || '',
          relevance: r.relevance || '',
          severity: r.severity || '',
          frequency: r.frequency || '',
          verdict: VERDICT_LABEL[r.verdict] || r.verdict || '-',
          conclusion: r.conclusion || '',
          analyst: r.analyst || '',
        });
        row.height = getRowMaxHeight(row, columns.map((_, i) => i + 1), worksheet);
        row.eachCell((cell, colNumber) => {
          // 第 6 列「初判等级」按页面 el-tag 配色标注文字颜色：高=红、中=黄、低=灰。
          const riskFontColor = colNumber === 6
            ? r.riskLevel === 'high' ? 'FFFF3B30' : r.riskLevel === 'medium' ? 'FFFFC107' : 'FF909399'
            : undefined;
          styleCell(cell, {
            bgColor: index % 2 === 1 ? 'FFF7F9FC' : undefined,
            alignH: [1, 6, 12].includes(colNumber) ? 'center' : 'left',
            alignV: 'middle',
            border: 'thin',
            fontColor: riskFontColor,
          });
        });
      });
    }

    const result = await dialog.showSaveDialog({
      defaultPath: `${projectName}_重大风险隐患识别与分析_${formatLocalDate().replace(/-/g, '')}.xlsx`,
      filters: [{ name: 'Excel文件', extensions: ['xlsx'] }],
    });
    if (result.canceled || !result.filePath) throw new Error('用户取消');
    await workbook.xlsx.writeFile(result.filePath);
    return result.filePath;
  }, { moduleName: 'majorRisk' }));
}
