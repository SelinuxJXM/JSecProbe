import { describe, it, expect } from 'vitest';
import { extractUsedModel } from '../../src/utils/ai-used-model';

describe('extractUsedModel - 实际命中模型名提取', () => {
  it('单条响应取 modelName', () => {
    expect(extractUsedModel({ content: 'x', modelName: 'qwen2.5:14b' })).toBe('qwen2.5:14b');
  });

  it('批量响应取 modelNames 并用顿号连接、去重', () => {
    expect(extractUsedModel({ modelNames: ['gpt-4o-mini', 'gpt-4o-mini', 'deepseek-chat'] }))
      .toBe('gpt-4o-mini、deepseek-chat');
  });

  it('modelName 优先于 modelNames', () => {
    expect(extractUsedModel({ modelName: 'a', modelNames: ['b'] })).toBe('a');
  });

  it('空值/异常输入返回空串，由调用方显示待定', () => {
    expect(extractUsedModel(null)).toBe('');
    expect(extractUsedModel({})).toBe('');
    expect(extractUsedModel({ modelNames: ['', '  '] })).toBe('');
    expect(extractUsedModel({ modelName: '  ' })).toBe('');
  });
});
