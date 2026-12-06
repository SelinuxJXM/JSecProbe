/**
 * 测评 Excel 导出 / 导入共用的「扩展分组」口径。
 *
 * 背景：assessment:exportExcel 与 assessment:exportExcelByAssets 会按项目标准的
 * standards.domainsMeta 动态生成扩展分组（行标行业域以 domainType 作为 key，如 industry），
 * 并用「全部分组」查询测评项，因此导出的表格里包含行业扩展项。
 * 若导入端另写一套（只认国标 7 组 + 按项目中文扩展类型过滤），这些行在导回时
 * 找不到对应测评项，会被静默丢弃 —— 导出能看到、导入却写不回去。
 *
 * 这里收口为唯一实现，两端共用，避免再次漂移。
 */
export interface ExtensionGroup {
  /** 与 assessment_items.extension_type 存的值一致（general/cloud/.../industry/自定义） */
  key: string;
  /** Excel 中扩展分组标记行的显示文案 */
  label: string;
}

/** 国标 7 组兜底（domainsMeta 缺失、损坏或没有行业域时使用） */
export const DEFAULT_EXTENSION_GROUPS: ExtensionGroup[] = [
  { key: 'general', label: '安全通用要求' },
  { key: 'cloud', label: '云计算安全扩展要求' },
  { key: 'mobile', label: '移动互联安全扩展要求' },
  { key: 'iot', label: '物联网安全扩展要求' },
  { key: 'industrial', label: '工业控制系统安全扩展要求' },
  { key: 'bigdata', label: '大数据安全扩展要求（国标附录）' },
  { key: 'cii', label: '关键信息基础设施安全扩展要求' },
];

function cloneDefaults(): ExtensionGroup[] {
  return DEFAULT_EXTENSION_GROUPS.map((g) => ({ ...g }));
}

/**
 * 从 standards.domainsMeta 的 JSON 文本解析扩展分组。
 *
 * - 优先用域自身的 extensionType；否则用非 national 的 domainType（行标行业域）；
 * - 标签优先 extensionLabel，其次域 name，最后退回 key；
 * - general 恒为第一组，其余按 domainsMeta 自然顺序去重；
 * - 无有效行业域 / JSON 损坏 / 非数组时回落到国标 7 组，与历史导出行为一致。
 */
export function resolveExtensionGroups(domainsMetaRaw: string | null | undefined): ExtensionGroup[] {
  if (!domainsMetaRaw) return cloneDefaults();
  let arr: unknown;
  try {
    arr = JSON.parse(domainsMetaRaw);
  } catch {
    return cloneDefaults();
  }
  if (!Array.isArray(arr) || arr.length === 0) return cloneDefaults();

  const seen = new Set<string>(['general']);
  const groups: ExtensionGroup[] = [{ key: 'general', label: '安全通用要求' }];
  for (const d of arr as any[]) {
    const key = typeof d?.extensionType === 'string' && d.extensionType
      ? d.extensionType
      : (typeof d?.domainType === 'string' && d.domainType !== 'national' ? d.domainType : '');
    const label = (typeof d?.extensionLabel === 'string' && d.extensionLabel)
      || (typeof d?.name === 'string' && d.name)
      || key;
    if (!key || seen.has(key)) continue;
    groups.push({ key, label });
    seen.add(key);
  }
  return groups.length > 1 ? groups : cloneDefaults();
}
