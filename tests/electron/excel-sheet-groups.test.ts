import { describe, it, expect } from 'vitest';
import { buildAssetSheetGroups, uniqueSheetName } from '../../electron/utils/excel-sheet-groups';

describe('Excel 按资产分 sheet 公共分组', () => {
  it('按 assetId 分表，同资产的多次问题落在同一张 sheet', () => {
    const rows = [
      { securityDomain: 'secure_computing', assetId: 'a1', assetName: '主机A', v: 1 },
      { securityDomain: 'secure_computing', assetId: 'a2', assetName: '主机B', v: 2 },
      { securityDomain: 'secure_computing', assetId: 'a1', assetName: '主机A', v: 3 },
    ];
    const groups = buildAssetSheetGroups(rows, {
      domainOrder: ['secure_computing'],
      domainName: () => '安全计算环境',
      categoryOrder: ['server_storage'],
    });
    expect(groups.map(g => g.sheetName)).toEqual(['安全计算环境_主机A', '安全计算环境_主机B']);
    expect(groups[0].rows.map(r => r.v)).toEqual([1, 3]);
    expect(groups[1].rows.map(r => r.v)).toEqual([2]);
  });

  it('无测评对象单独成全局层面表，并排在资产表之前', () => {
    const rows = [
      { securityDomain: 'secure_computing', assetId: 'a1', assetName: '主机A' },
      { securityDomain: 'secure_computing', assetId: null, assetName: null },
    ];
    const groups = buildAssetSheetGroups(rows, {
      domainOrder: ['secure_computing'],
      domainName: () => '安全计算环境',
    });
    expect(groups.map(g => g.sheetName)).toEqual(['安全计算环境_全局层面', '安全计算环境_主机A']);
  });

  it('按项目标准域顺序排列，未知域置于末尾', () => {
    const rows = [
      { securityDomain: 'custom', assetId: 'a3', assetName: 'C' },
      { securityDomain: 'secure_physical', assetId: 'a1', assetName: 'A' },
      { securityDomain: 'secure_computing', assetId: 'a2', assetName: 'B' },
    ];
    const groups = buildAssetSheetGroups(rows, {
      domainOrder: ['secure_physical', 'secure_computing'],
      domainName: d => d,
    });
    expect(groups.map(g => g.domain)).toEqual(['secure_physical', 'secure_computing', 'custom']);
  });

  it('同名资产与非法/超长 sheet 名均不冲突', () => {
    const rows = [
      { securityDomain: 'd', assetId: 'a1', assetName: '同名/资产' },
      { securityDomain: 'd', assetId: 'a2', assetName: '同名?资产' },
      { securityDomain: 'd', assetId: 'a3', assetName: '很长'.repeat(40) },
    ];
    const groups = buildAssetSheetGroups(rows, {
      domainName: () => '安全计算环境',
    });
    const names = groups.map(g => g.sheetName);
    expect(new Set(names.map(n => n.toLowerCase())).size).toBe(names.length);
    expect(names.every(n => n.length <= 31)).toBe(true);
    expect(names.some(n => n.includes('同名-资产'))).toBe(true);
    expect(names.some(n => n.endsWith('_2'))).toBe(true);
  });

  it('空输入返回空数组，不产生伪 sheet', () => {
    expect(buildAssetSheetGroups([], { domainName: () => '安全计算环境' })).toEqual([]);
  });
});

describe('uniqueSheetName', () => {
  it('非法字符被替换，重名追加序号', () => {
    const used = new Set<string>();
    expect(uniqueSheetName('安全:环境/物理', used)).toBe('安全-环境-物理');
    expect(uniqueSheetName('安全:环境/物理', used)).toBe('安全-环境-物理_2');
    expect(uniqueSheetName('安全:环境/物理', used)).toBe('安全-环境-物理_3');
  });

  it('空名称回落为 Sheet', () => {
    expect(uniqueSheetName('  ', new Set())).toBe('Sheet');
  });
});
