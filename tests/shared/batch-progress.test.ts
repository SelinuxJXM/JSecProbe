import { describe, it, expect } from 'vitest';
import { toItemProgress, toDoneProgress } from '../../shared/batch-progress';

describe('toItemProgress — 条目级进度口径', () => {
  // 12 条问题、每批 5 条 → 3 批（批开始时回调：cur=1/2/3，completedItems=0/5/10）
  const cases = [
    { cur: 1, completed: 0, percent: 0 },
    { cur: 2, completed: 5, percent: 42 },
    { cur: 3, completed: 10, percent: 83 },
  ];
  const totalItems = 12;
  const totalBatches = 3;

  it('one-based 弹窗：current 为已完成数+1，逐条点亮 idx === current-1', () => {
    const got = cases.map(c => toItemProgress({
      currentBatch: c.cur, totalItems, base: 'one-based',
    }));
    expect(got.map(g => g.current)).toEqual([1, 6, 11]);
    expect(got.map(g => g.total)).toEqual([12, 12, 12]);
    expect(got.map(g => g.percent)).toEqual([0, 42, 83]);
  });

  it('zero-based 弹窗：current 为已完成数，逐条点亮 idx === current', () => {
    const got = cases.map(c => toItemProgress({
      currentBatch: c.cur, totalItems, base: 'zero-based',
    }));
    expect(got.map(g => g.current)).toEqual([0, 5, 10]);
    expect(got.map(g => g.total)).toEqual([12, 12, 12]);
    expect(got.map(g => g.percent)).toEqual([0, 42, 83]);
  });

  it('两种口径 percent/total 一致，仅 current 相差 1', () => {
    for (const c of cases) {
      const one = toItemProgress({ currentBatch: c.cur, totalItems, base: 'one-based' });
      const zero = toItemProgress({ currentBatch: c.cur, totalItems, base: 'zero-based' });
      expect(one.percent).toBe(zero.percent);
      expect(one.total).toBe(zero.total);
      expect(one.current).toBe(zero.current + 1);
    }
  });

  it('最后一批不满 5 条时 completedItems 不越界、percent 不超 100', () => {
    // 7 条、每批 5 条 → 2 批（completed=0/5），第 2 批处理剩余 2 条
    const p2 = toItemProgress({ currentBatch: 2, totalBatches: 2, totalItems: 7, base: 'one-based' });
    expect(p2.current).toBe(6);
    expect(p2.total).toBe(7);
    expect(p2.percent).toBe(71); // round(5/7*100)
    expect(p2.percent).toBeLessThanOrEqual(100);
  });

  it('可自定义 batchSize 与实际后端批次大小一致', () => {
    const p = toItemProgress({
      currentBatch: 3, totalBatches: 4, totalItems: 18, base: 'zero-based', batchSize: 5,
    });
    expect(p.current).toBe(10);
    expect(p.percent).toBe(56); // round(10/18*100)
  });

  it('空列表安全降级，不产生 NaN', () => {
    for (const base of ['one-based', 'zero-based'] as const) {
      const p = toItemProgress({ currentBatch: 1, totalBatches: 1, totalItems: 0, base });
      expect(p).toEqual({ current: 0, total: 0, percent: 0 });
    }
  });
});

describe('toDoneProgress — 完成事件', () => {
  it('current/total 均为条目总数、percent=100', () => {
    expect(toDoneProgress(12)).toEqual({ current: 12, total: 12, percent: 100 });
    expect(toDoneProgress(0)).toEqual({ current: 0, total: 0, percent: 100 });
  });
});
