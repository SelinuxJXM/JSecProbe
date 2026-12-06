import { describe, it, expect } from 'vitest';
import { formatLocalDate } from '../../shared/date-utils';

describe('formatLocalDate — 本地日历日期', () => {
  it('本地凌晨不回退到 UTC 前一天', () => {
    // 用本地时间构造，避免测试机时区差异；UTC 实现在东八区 00:30 会得到前一天
    const d = new Date(2026, 11, 5, 0, 30, 0);
    expect(formatLocalDate(d)).toBe('2026-12-05');
  });

  it('本地上午不回退到 UTC 前一天', () => {
    const d = new Date(2026, 11, 5, 7, 59, 0);
    expect(formatLocalDate(d)).toBe('2026-12-05');
  });

  it('月/日补零，与既有 YYYY-MM-DD 文件名格式一致', () => {
    const d = new Date(2026, 0, 2, 12, 0, 0);
    expect(formatLocalDate(d)).toBe('2026-01-02');
  });
});
