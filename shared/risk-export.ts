/**
 * 风险分析 Excel 导出的字段口径（纯函数，无 electron 依赖，供后端与测试共用）。
 *
 * 「问题描述」列与前端表格（risk-analysis/index.vue 第 238 行）及整改建议/重大风险
 * 导出保持一致：显示问题描述正文；历史数据描述为空时回落标题，避免整列空白。
 */
export function riskDescriptionCell(row: {
  issueDescription?: string | null;
  issueTitle?: string | null;
}): string {
  const desc = typeof row.issueDescription === 'string' ? row.issueDescription.trim() : '';
  const title = typeof row.issueTitle === 'string' ? row.issueTitle.trim() : '';
  return desc || title || '-';
}
