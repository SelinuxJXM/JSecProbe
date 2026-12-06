/**
 * 批量 AI 进度的统一口径换算。
 *
 * 背景：后端 runBatchAiGeneric 按「批」处理（每批最多 5 条），进度回调天然是
 * (当前批, 总批数)；但前端批量弹窗的「分析进度列表」是按「条目」逐条点亮的，
 * 两处口径一度错配——弹窗显示 1/3（批），列表却有 12 行、只有第 1 行被点亮，
 * 且当前批处理完前 5 条时进度条仍是 33%。
 *
 * 约定：后端发出的 current/total/percent 一律为「条目级」，由本函数按前端
 * 列表的分步口径换算。前端有两种历史写法，需分别适配：
 *   - 'one-based'：processing 判定 idx === current - 1（风险分析/整改建议/问题描述）
 *   - 'zero-based'：processing 判定 idx === current（重大风险/风险定级）
 *
 * 换算规则（currentBatch 为 1-based 的批号）：
 *   - completedItems = (currentBatch - 1) * batchSize，但不超过 totalItems
 *   - percent       = round(completedItems / totalItems * 100)（本批开始时已完成比例）
 *   - current       = one-based ? completedItems + 1 : completedItems
 *   - total         = totalItems（条目总数，恒为条目级）
 *
 * 注：每批「开始」时推一次进度，故 percent 在该批处理期间保持不变，下一批开始
 * 才跃升；全部完成时由调用方另发 done 事件（percent=100, current=total）收尾。
 */
/** 批量 AI 每批条目数：后端分批与前端进度换算是同一口径，禁止各自硬编码。 */
export const AI_BATCH_SIZE = 5;

export type ProgressBase = 'one-based' | 'zero-based';

export interface ItemProgress {
  current: number;
  total: number;
  percent: number;
}

export function toItemProgress(params: {
  currentBatch: number;
  totalItems: number;
  base: ProgressBase;
  batchSize?: number;
}): ItemProgress {
  const { currentBatch, totalItems, base } = params;
  const batchSize = params.batchSize ?? AI_BATCH_SIZE;
  const safeTotal = Math.max(0, totalItems);
  const completedItems = Math.min(Math.max(0, currentBatch - 1) * batchSize, safeTotal);
  const percent = safeTotal > 0 ? Math.round((completedItems / safeTotal) * 100) : 0;
  const current = base === 'one-based'
    ? (safeTotal > 0 ? Math.min(completedItems + 1, safeTotal) : 0)
    : Math.min(completedItems, safeTotal);
  return { current, total: safeTotal, percent };
}

/** 完成事件的条目级进度：全部条目完成。 */
export function toDoneProgress(totalItems: number): ItemProgress {
  const total = Math.max(0, totalItems);
  return { current: total, total, percent: 100 };
}
