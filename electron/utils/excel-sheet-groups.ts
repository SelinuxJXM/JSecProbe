import { sanitizeSheetName } from './excel-config';

/**
 * Excel「按资产分 sheet」的公共分组口径。
 *
 * 背景：整改建议与重大风险隐患导出原本一个是按安全域单表、一个是全量单表；
 * 而评估记录导出早已按「安全域_资产」分表。本模块把该口径收敛到一处：
 *   - 分组键优先用 assetId，避免同名资产互相串表；无 assetId 时退回资产名；
 *   - 无测评对象（全局层面问题）单独成表，与评估记录导出的 `_全局层面` 一致；
 *   - sheet 名仍需过 Excel 限制（31 字符、非法字符），重名追加序号。
 *
 * 本模块只负责分组与命名，不碰行内排序：调用方传入的行顺序在每张 sheet 内原样保留。
 */
export interface AssetSheetSource {
  assetId?: string | null;
  assetName?: string | null;
  assetCategory?: string | null;
  securityDomain?: string | null;
}

export interface AssetSheetGroup<T extends AssetSheetSource> {
  key: string;
  sheetName: string;
  domain: string;
  assetId: string | null;
  assetName: string;
  rows: T[];
}

const EXCEL_SHEET_MAX = 31;

/** 生成合法且互不重复的 sheet 名；重复时追加 _2/_3，截断时优先保留后缀。 */
export function uniqueSheetName(rawName: string, used: Set<string>): string {
  const base = sanitizeSheetName(String(rawName ?? '').trim()) || 'Sheet';
  let candidate = base;
  let n = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = `_${n++}`;
    candidate = `${base.slice(0, Math.max(1, EXCEL_SHEET_MAX - suffix.length))}${suffix}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

export function buildAssetSheetGroups<T extends AssetSheetSource>(
  rows: readonly T[],
  opts: {
    domainOrder?: readonly string[];
    domainName: (domain: string) => string;
    categoryOrder?: readonly string[];
    globalLabel?: string;
    fallbackDomain?: string;
  },
): AssetSheetGroup<T>[] {
  const domainOrder = opts.domainOrder ?? [];
  const categoryOrder = opts.categoryOrder ?? [];
  const globalLabel = opts.globalLabel || '全局层面';
  const groups = new Map<string, AssetSheetGroup<T>>();

  for (const row of rows) {
    const domain = String(row.securityDomain ?? '').trim() || opts.fallbackDomain || '';
    const assetId = row.assetId ? String(row.assetId) : null;
    const trimmedName = String(row.assetName ?? '').trim();
    const assetName = trimmedName || (assetId ? `未命名资产_${assetId.slice(0, 8)}` : '');
    // 资产 id 优先；同名资产仍按 id 分表。缺 id 的旧数据用名称兜底。
    const assetKey = assetId ? `id:${assetId}` : assetName ? `name:${assetName}` : 'global';
    const key = `${domain}\u0000${assetKey}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, sheetName: '', domain, assetId, assetName, rows: [] };
      groups.set(key, group);
    }
    group.rows.push(row);
  }

  const domainIndex = (domain: string): number => {
    const i = domainOrder.indexOf(domain);
    return i < 0 ? domainOrder.length : i;
  };
  const categoryIndex = (group: AssetSheetGroup<T>): number => {
    if (!group.assetId) return -1; // 全局层面排在该安全域的资产表之前
    const category = group.rows[0]?.assetCategory;
    const i = category ? categoryOrder.indexOf(String(category)) : -1;
    return i < 0 ? categoryOrder.length : i;
  };

  const sorted = [...groups.values()].sort((a, b) =>
    domainIndex(a.domain) - domainIndex(b.domain)
    || categoryIndex(a) - categoryIndex(b)
    || a.assetName.localeCompare(b.assetName, 'zh-CN')
    || a.key.localeCompare(b.key),
  );

  const used = new Set<string>();
  for (const group of sorted) {
    const label = group.assetId ? group.assetName : globalLabel;
    group.sheetName = uniqueSheetName(`${opts.domainName(group.domain)}_${label}`, used);
  }
  return sorted;
}
