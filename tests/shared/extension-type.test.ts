/**
 * 项目扩展类型映射测试。
 *
 * 背景：compliance-stats.ts 曾把 projects.extension_type 的中文名直接当作
 * assessment_items.extension_type 的 code 做 inArray 过滤，导致多选扩展项目的
 * 扩展项全部漏统计（apps 只统计通用要求项）。本测试锁定映射口径，防止再次漂移。
 */
import { describe, it, expect } from 'vitest';
import { EXT_TYPE_MAP, parseExtensionTypeCodes } from '../../shared/extension-type';

describe('parseExtensionTypeCodes（项目扩展类型 → 测评项 code）', () => {
  it('恒含 general：通用要求对所有项目适用', () => {
    expect(parseExtensionTypeCodes(undefined)).toEqual(['general']);
    expect(parseExtensionTypeCodes(null)).toEqual(['general']);
    expect(parseExtensionTypeCodes('')).toEqual(['general']);
  });

  it('中文名映射为 code（compliance-stats 漏掉的场景）', () => {
    expect(parseExtensionTypeCodes('云计算安全扩展要求')).toEqual(['general', 'cloud']);
    expect(parseExtensionTypeCodes('移动互联安全扩展要求')).toEqual(['general', 'mobile']);
    expect(parseExtensionTypeCodes('大数据安全扩展要求（国标附录）')).toEqual(['general', 'bigdata']);
  });

  it('逗号分隔多值全部映射且去重', () => {
    const codes = parseExtensionTypeCodes('云计算安全扩展要求,物联网安全扩展要求,云计算安全扩展要求');
    expect(codes).toEqual(['general', 'cloud', 'iot']);
  });

  it('已是 code 的值原样保留，兼容行业扩展', () => {
    const codes = parseExtensionTypeCodes('general,cloud,custom_industry');
    expect(codes).toEqual(['general', 'cloud', 'custom_industry']);
  });

  it('支持数组入参（与前端 getExtensionTypeCodes 对齐）', () => {
    expect(parseExtensionTypeCodes(['工业控制系统安全扩展要求', 'cii'])).toEqual(['general', 'industrial', 'cii']);
  });

  it('映射表覆盖种子标准中的全部 code，且中文名与 code 一一对应', () => {
    const codes = ['general', 'cloud', 'mobile', 'iot', 'industrial', 'bigdata', 'cii'];
    for (const code of codes) {
      expect(Object.values(EXT_TYPE_MAP)).toContain(code);
    }
    // 大数据两个中文名都映射到 bigdata，是唯一的一对多，其余均唯一
    expect(Object.values(EXT_TYPE_MAP).filter(v => v === 'bigdata')).toHaveLength(2);
  });
});
