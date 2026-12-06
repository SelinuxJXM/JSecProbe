/**
 * 本地日历日期口径。
 *
 * 历史问题：多处直接用 `new Date().toISOString().slice(0, 10)` 生成"今天"。
 * toISOString 返回 UTC 日期，在东八区 00:00~08:00 会落到前一天，
 * 导致文件名日期错误、整改期限被提前一天判为逾期。
 * 凡涉及「今天」的文件名或本地日期比较，统一走这里。
 */
export function formatLocalDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
