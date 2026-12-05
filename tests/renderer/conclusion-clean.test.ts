// @vitest-environment happy-dom
/**
 * 测评结论判定尾清洗测试。
 *
 * AI 常在 conclusion 句尾追加"判定为符合/部分符合/不符合"复述，
 * 而判定已由 compliance 字段承载，正文不该重复。这里守住：
 * 只剥除句尾判定分句、保留客观事实；无判定时绝不改动正文（避免误伤占位文本）。
 */
import { describe, it, expect } from 'vitest';
import {
  stripVerdictTail,
  buildUnimplementedConclusion,
  fillMissingBatchResults,
} from '../../src/views/onsite-verification/utils/conclusion-clean';

describe('stripVerdictTail 剥除句尾判定复述', () => {
  it('剥除"因此判定为X"并补句号', () => {
    expect(stripVerdictTail('经核查，完整性校验存在漏洞，因此判定为部分符合。'))
      .toBe('经核查，完整性校验存在漏洞。');
  });

  it('剥除"判定为X"（无"因此"）', () => {
    expect(stripVerdictTail('经核查，权限分离机制缺失，判定为不符合。'))
      .toBe('经核查，权限分离机制缺失。');
  });

  it('剥除后保留事实验述中的"不符合…要求"评价', () => {
    const text = '经核查，未安装审计插件，不符合安全审计功能启用要求，判定为不符合。';
    expect(stripVerdictTail(text)).toBe('经核查，未安装审计插件，不符合安全审计功能启用要求。');
  });

  it('无判定尾时原样返回（占位/测试数据不受影响）', () => {
    expect(stripVerdictTail('11111')).toBe('11111');
    expect(stripVerdictTail('经核查，配置正常。')).toBe('经核查，配置正常。');
    expect(stripVerdictTail('判定依据见附件')).toBe('判定依据见附件');
  });

  it('剥除后为空则保留原文', () => {
    expect(stripVerdictTail('判定为符合。')).toBe('判定为符合。');
  });
});

describe('未实现记录与逐条覆盖兜底', () => {
  it('证据缺失时以资产名称为主语写未实现', () => {
    expect(buildUnimplementedConclusion('堡垒机'))
      .toBe('经核查，堡垒机未在证据材料中呈现与本测评项相关的配置、记录或访谈内容，该测评项未实现。');
    expect(buildUnimplementedConclusion('  ')).toContain('该测评对象');
  });

  it('AI 漏返测评项时补齐未实现记录，已有结果不改动', () => {
    const items = [
      { id: 'i1', requirement: '条款1', assetName: '堡垒机' },
      { id: 'i2', requirement: '条款2', assetName: '堡垒机' },
      { id: 'i3', requirement: '条款3', assetName: '堡垒机' },
    ];
    const returned = [{ itemId: 'i2', requirement: '条款2', compliance: '符合', conclusion: '经核查，堡垒机已启用审计。' }];
    const filled = fillMissingBatchResults(items, returned);
    expect(filled).toHaveLength(3);
    expect(filled[0]).toBe(returned[0]);
    expect(filled.filter(r => (r as any).__unimplementedFallback).map(r => r.itemId)).toEqual(['i1', 'i3']);
    expect(filled.find(r => r.itemId === 'i3')?.compliance).toBe('不符合');
    expect(filled.find(r => r.itemId === 'i3')?.conclusion).toContain('堡垒机');
    expect(filled.find(r => r.itemId === 'i3')?.conclusion).toContain('未实现');
  });

  it('AI 返回零条时不补齐（解析故障不能伪装成业务未实现）', () => {
    expect(fillMissingBatchResults([{ id: 'i1', requirement: '条款1' }], [])).toEqual([]);
  });
});
