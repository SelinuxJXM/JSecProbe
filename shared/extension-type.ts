/**
 * 项目扩展类型中文名 → 测评项库 code 的唯一映射。
 *
 * 背景：projects.extension_type 存的是中文名（如"云计算安全扩展要求"，由项目列表
 * 多选弹窗写入），而 assessment_items.extension_type 存的是 code（如 cloud）。
 * 两处口径不同，凡是用项目扩展类型去筛选测评项的地方都必须先做映射，否则扩展项
 * 会被静默漏掉——此前 compliance-stats.ts 漏了这一步，导致多选扩展项目的合规
 * 差距统计只统计通用要求项。
 *
 * 本映射与原 assessment-progress.ts / project.ipc.ts / asset.ipc.ts 中的同名表逐项一致，
 * 抽到 shared 供纯逻辑层与统计层共用，避免再出现"抄漏一行"的漂移。
 */
export const EXT_TYPE_MAP: Record<string, string> = {
  '安全通用要求': 'general',
  '云计算安全扩展要求': 'cloud',
  '移动互联安全扩展要求': 'mobile',
  '物联网安全扩展要求': 'iot',
  '工业控制系统安全扩展要求': 'industrial',
  '大数据安全扩展要求': 'bigdata',
  '大数据安全扩展要求（国标附录）': 'bigdata',
  '关键信息基础设施安全扩展要求': 'cii',
};

/**
 * 把项目扩展类型（中文名字符串 / code 字符串 / 数组）解析为去重的 code 列表。
 * - 返回值恒含 'general'：通用要求项对所有项目都适用。
 * - 未知项原样保留（兼容行业扩展 code，避免 EXT_TYPE_MAP 无映射时被静默丢弃）。
 */
export function parseExtensionTypeCodes(raw: unknown): string[] {
  const codes = new Set<string>(['general']);
  if (raw === null || raw === undefined) return [...codes];

  const items = Array.isArray(raw) ? raw : String(raw).split(',');
  for (const item of items) {
    const token = String(item ?? '').trim();
    if (!token) continue;
    codes.add(EXT_TYPE_MAP[token] || token);
  }
  return [...codes];
}
