/**
 * 安全域 ID → 中文名称的统一口径。
 *
 * 历史问题：问题页、风险分析页各自定义了一份完全相同的 FALLBACK_DOMAIN_ID_MAP，
 * 后端重大风险 Excel 导出又直接写英文 ID（如 secure_computing），三处口径不一。
 * 本模块把兜底映射与解析函数收敛到一处，前端展示与后端导出共用。
 *
 * 动态覆盖：项目可绑定自定义标准，其 domainsMeta 会改写域名。调用方若拿到
 * domainsMeta（id -> {name}），通过 overrides 传入即可覆盖兜底值，与前端
 * domainMetaMap 的加载结果保持一致。
 */
export interface DomainMeta {
  name: string;
  domainType?: string;
  icon?: string;
}

/** 国标十域兜底映射（项目未绑定标准或标准未自定义域名时使用）。 */
export const FALLBACK_DOMAIN_LABELS: Record<string, DomainMeta> = {
  secure_physical: { name: '安全物理环境', domainType: 'national' },
  secure_communication: { name: '安全通信网络', domainType: 'national' },
  secure_boundary: { name: '安全区域边界', domainType: 'national' },
  secure_computing: { name: '安全计算环境', domainType: 'national' },
  secure_management: { name: '安全管理中心', domainType: 'national' },
  security_management: { name: '安全管理制度', domainType: 'national' },
  security_organization: { name: '安全管理机构', domainType: 'national' },
  security_personnel: { name: '安全管理人员', domainType: 'national' },
  security_construction: { name: '安全建设管理', domainType: 'national' },
  security_maintenance: { name: '安全运维管理', domainType: 'national' },
};

/**
 * 解析安全域显示名称。
 * - 空值返回 '-'，与页面口径一致；
 * - 本身就是中文名（旧数据兼容）原样返回；
 * - 命中动态覆盖或兜底映射返回中文名；
 * - 都未命中时原样返回 ID（不丢信息）。
 */
export function getSecurityDomainName(
  domainId: string | null | undefined,
  overrides?: Record<string, DomainMeta>,
): string {
  if (!domainId) return '-';
  const all = overrides ? { ...FALLBACK_DOMAIN_LABELS, ...overrides } : FALLBACK_DOMAIN_LABELS;
  if (all[domainId]?.name) return all[domainId].name;
  // 传入值本身就是中文名称（旧数据兼容）
  if (Object.values(all).some(m => m?.name === domainId)) return domainId;
  return domainId;
}
