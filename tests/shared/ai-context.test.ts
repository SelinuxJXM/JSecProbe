import { describe, it, expect } from 'vitest';
import {
  CONTEXT_BUDGETS, isContextLengthError, friendlyAiError, clampText,
} from '../../shared/ai-context';

describe('isContextLengthError：上下文超限识别', () => {
  it('识别 OpenAI/Azure 常见英文文案', () => {
    expect(isContextLengthError("This model's maximum context length is 16384 tokens, however you requested 25000 tokens")).toBe(true);
    expect(isContextLengthError('context_length_exceeded: reduction needed')).toBe(true);
    expect(isContextLengthError('The request exceeds the token limit of this model')).toBe(true);
    expect(isContextLengthError('prompt is too long')).toBe(true);
  });

  it('识别通过 runWithFailover 包装后的 400 错误', () => {
    const msg = '云端模型全部失败（共 2 个）。最近错误：API请求失败(400): {"error":{"message":"maximum context length is 8192"}}';
    expect(isContextLengthError(msg)).toBe(true);
  });

  it('识别中文网关措辞', () => {
    expect(isContextLengthError('API请求失败(400): 上下文长度超出限制')).toBe(true);
    expect(isContextLengthError('输入token数量超限')).toBe(true);
  });

  it('不误判鉴权/限流/网络类错误', () => {
    expect(isContextLengthError('API请求失败(401): 无效的令牌')).toBe(false);
    expect(isContextLengthError('API请求失败(429): rate limit exceeded')).toBe(false);
    expect(isContextLengthError('API请求失败(500): Internal Server Error')).toBe(false);
    expect(isContextLengthError('请求超时')).toBe(false);
    expect(isContextLengthError('用户已取消')).toBe(false);
  });

  it('不误判无关的 400', () => {
    expect(isContextLengthError('API请求失败(400): invalid api key format')).toBe(false);
    // 裸 input 不能作为超限特征：参数校验错误同样是 400
    expect(isContextLengthError('API请求失败(400): input validation error')).toBe(false);
    expect(isContextLengthError('')).toBe(false);
  });

  it('识别 input too large 这类无 token 字样的超限文案', () => {
    expect(isContextLengthError('API请求失败(400): input too large')).toBe(true);
  });
});

describe('friendlyAiError：面向用户的中文提示', () => {
  it('超限错误给出可操作建议', () => {
    const msg = friendlyAiError('API请求失败(400): maximum context length exceeded');
    expect(msg).toContain('上下文');
    expect(msg).toContain('OCR');
    expect(msg).toContain('减少');
  });

  it('非超限错误原样返回', () => {
    expect(friendlyAiError('API请求失败(401): 无效的令牌')).toBe('API请求失败(401): 无效的令牌');
  });
});

describe('clampText：文本裁剪', () => {
  it('未超限原样返回', () => {
    expect(clampText('abcdef', 10)).toBe('abcdef');
  });

  it('超限时裁剪并标注原文长度', () => {
    const out = clampText('abcdefghij', 4);
    expect(out).toContain('abcd');
    expect(out).toContain('10 字');
  });

  it('无上限（MAX_SAFE_INTEGER）不裁剪', () => {
    expect(clampText('abc', Number.MAX_SAFE_INTEGER)).toBe('abc');
  });

  it('非法上限不裁剪', () => {
    expect(clampText('abc', 0)).toBe('abc');
    expect(clampText('abc', -1)).toBe('abc');
  });
});

describe('CONTEXT_BUDGETS：降级档位单调收紧', () => {
  it('三档齐全且参数逐级收紧', () => {
    expect(CONTEXT_BUDGETS).toHaveLength(3);
    expect(CONTEXT_BUDGETS.map(b => b.id)).toEqual(['full', 'medium', 'minimal']);
    for (let i = 1; i < CONTEXT_BUDGETS.length; i++) {
      expect(CONTEXT_BUDGETS[i].maxImages).toBeLessThan(CONTEXT_BUDGETS[i - 1].maxImages);
      expect(CONTEXT_BUDGETS[i].docCharLimit).toBeLessThan(CONTEXT_BUDGETS[i - 1].docCharLimit);
      expect(CONTEXT_BUDGETS[i].ocrCharLimit).toBeLessThan(CONTEXT_BUDGETS[i - 1].ocrCharLimit);
      expect(CONTEXT_BUDGETS[i].maxTokens).toBeLessThan(CONTEXT_BUDGETS[i - 1].maxTokens);
    }
  });

  it('首档为完全不裁剪（成功路径行为不变）', () => {
    expect(CONTEXT_BUDGETS[0].maxImages).toBe(Number.MAX_SAFE_INTEGER);
    expect(CONTEXT_BUDGETS[0].docCharLimit).toBe(Number.MAX_SAFE_INTEGER);
    expect(CONTEXT_BUDGETS[0].ocrCharLimit).toBe(Number.MAX_SAFE_INTEGER);
    expect(CONTEXT_BUDGETS[0].maxTokens).toBe(16000);
  });
});
