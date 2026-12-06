import { describe, it, expect } from 'vitest';
import { getSecurityDomainName, FALLBACK_DOMAIN_LABELS } from '../../shared/domain-labels';

describe('getSecurityDomainName — 安全域中文名', () => {
  it('国标十域 ID 回落为兜底中文名（导出与页面同口径）', () => {
    expect(getSecurityDomainName('secure_computing')).toBe('安全计算环境');
    expect(getSecurityDomainName('secure_boundary')).toBe('安全区域边界');
    expect(getSecurityDomainName('security_maintenance')).toBe('安全运维管理');
  });

  it('空值返回 -', () => {
    expect(getSecurityDomainName('')).toBe('-');
    expect(getSecurityDomainName(null)).toBe('-');
    expect(getSecurityDomainName(undefined)).toBe('-');
  });

  it('项目标准库的动态覆盖优先于兜底映射', () => {
    const overrides = { secure_computing: { name: '计算环境域（行业）' } };
    expect(getSecurityDomainName('secure_computing', overrides)).toBe('计算环境域（行业）');
  });

  it('已传中文名（旧数据）原样返回，不二次翻译', () => {
    expect(getSecurityDomainName('安全计算环境')).toBe('安全计算环境');
  });

  it('未知 ID 原样返回，不丢失信息', () => {
    expect(getSecurityDomainName('custom_domain_x')).toBe('custom_domain_x');
  });

  it('兜底映射覆盖国标十域', () => {
    expect(Object.keys(FALLBACK_DOMAIN_LABELS)).toHaveLength(10);
  });
});
