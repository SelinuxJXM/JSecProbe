// @vitest-environment node
/**
 * 问题描述风险尾巴清洗测试。
 * 用户口径：问题描述只写客观现状，不带"存在……风险/易受……攻击/无法……"等后果尾巴。
 */
import { describe, it, expect } from 'vitest';
import { stripIssueRiskTail } from '../../shared/issue-description';

describe('问题描述风险尾巴清洗', () => {
  it('剥除用户举例的三类风险尾巴，只留客观现状', () => {
    expect(stripIssueRiskTail('SSH登录失败锁定策略未配置，存在暴力破解风险')).toBe('SSH登录失败锁定策略未配置');
    expect(stripIssueRiskTail('系统密码复杂度策略未启用，易受字典攻击')).toBe('系统密码复杂度策略未启用');
    expect(stripIssueRiskTail('日志审计功能未开启，无法追溯安全事件')).toBe('日志审计功能未开启');
  });

  it('纯客观问题描述无命中时原样返回', () => {
    const plain = 'SSH登录失败锁定策略未配置';
    expect(stripIssueRiskTail(plain)).toBe(plain);
    expect(stripIssueRiskTail('')).toBe('');
  });

  it('多个风险从句连续出现时全部剥除', () => {
    expect(stripIssueRiskTail('口令策略未启用，存在弱口令风险，易受字典攻击'))
      .toBe('口令策略未启用');
  });

  it('非风险的客观补充从句保留，不误伤', () => {
    const text = '系统未配置登录失败锁定，当前策略为默认值';
    expect(stripIssueRiskTail(text)).toBe(text);
  });

  it('整句都是风险推断时保留原文，绝不清空问题描述', () => {
    const onlyRisk = '存在暴力破解风险';
    expect(stripIssueRiskTail(onlyRisk)).toBe(onlyRisk);
  });

  it('分号分隔与"可能导致/面临威胁"句式同样剥除', () => {
    expect(stripIssueRiskTail('未启用审计功能；可能导致安全事件无法定位'))
      .toBe('未启用审计功能');
    expect(stripIssueRiskTail('边界未做访问控制，面临未授权访问威胁'))
      .toBe('边界未做访问控制');
  });
});
