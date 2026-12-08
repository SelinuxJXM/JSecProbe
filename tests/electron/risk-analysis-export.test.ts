import { describe, it, expect } from 'vitest';
import { buildAssetSheetGroups } from '../../electron/utils/excel-sheet-groups';
import { riskDescriptionCell } from '../../shared/risk-export';
import { FALLBACK_DOMAIN_LABELS, getSecurityDomainName } from '../../shared/domain-labels';
import type { IssueRiskAnalysis } from '../../shared/types';

/**
 * 风险分析 Excel 导出的口径回归：
 * 1. 按「安全域_资产」分 sheet，同一资产的多条问题落同一张表、无测评对象单独成表；
 * 2. 「问题描述」列取 issueDescription 正文（历史数据为空回落标题），不得取 issueTitle。
 * 直接引用导出函数 riskDescriptionCell，避免测试与实现各自复制逻辑导致漂移。
 */

describe('风险分析导出 - 分 sheet 与字段口径', () => {
  const makeRow = (over: Partial<IssueRiskAnalysis>): IssueRiskAnalysis => ({
    issueId: 'i1', projectId: 'p1', issueTitle: '标题', issueDescription: '描述正文',
    securityDomain: 'secure_computing', controlPoint: 'cp', controlName: 'cn',
    riskLevel: 'medium', status: 'pending', ...over,
  });

  it('问题描述列取正文而非标题；正文为空时回落标题', () => {
    expect(riskDescriptionCell(makeRow({ issueTitle: '问题标题', issueDescription: '客观描述内容' })))
      .toBe('客观描述内容');
    expect(riskDescriptionCell(makeRow({ issueTitle: '旧数据标题', issueDescription: '' })))
      .toBe('旧数据标题');
    expect(riskDescriptionCell(makeRow({ issueTitle: '', issueDescription: '' }))).toBe('-');
  });

  it('按 assetId 分表：同资产多条问题合并，全局层面单独成表且排前', () => {
    const rows: IssueRiskAnalysis[] = [
      makeRow({ issueId: 'i1', assetId: 'a1', assetName: '主机A' }),
      makeRow({ issueId: 'i2', assetId: 'a2', assetName: '主机B' }),
      makeRow({ issueId: 'i3', assetId: 'a1', assetName: '主机A' }),
      makeRow({ issueId: 'i4', assetId: undefined, assetName: undefined }),
    ];
    const groups = buildAssetSheetGroups(rows, {
      domainOrder: Object.keys(FALLBACK_DOMAIN_LABELS),
      domainName: d => getSecurityDomainName(d),
    });
    expect(groups.map(g => g.sheetName)).toEqual([
      '安全计算环境_全局层面', '安全计算环境_主机A', '安全计算环境_主机B',
    ]);
    expect(groups[1].rows.map(r => r.issueId)).toEqual(['i1', 'i3']);
    expect(groups[2].rows.map(r => r.issueId)).toEqual(['i2']);
  });

  it('sheet 内序号从 1 重新开始', () => {
    const rows: IssueRiskAnalysis[] = [
      makeRow({ issueId: 'i1', assetId: 'a1', assetName: '主机A' }),
      makeRow({ issueId: 'i2', assetId: 'a1', assetName: '主机A' }),
      makeRow({ issueId: 'i3', assetId: 'a2', assetName: '主机B' }),
    ];
    const groups = buildAssetSheetGroups(rows, { domainName: d => getSecurityDomainName(d) });
    const indexesOf = (g: typeof groups[number]) => g.rows.map((_, i) => i + 1);
    expect(indexesOf(groups[0])).toEqual([1, 2]);
    expect(indexesOf(groups[1])).toEqual([1]);
  });
});
