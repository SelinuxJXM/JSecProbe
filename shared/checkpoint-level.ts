/** 测评点适用等级区间的展示文案（主进程导入器与前端列表共用）。 */
export function formatLevelRange(minLevel: number, maxLevel: number): string {
  const min = Number(minLevel) || 2;
  const max = Number(maxLevel) || 4;
  if (min <= 2 && max >= 4) return '通用';
  const cn = ['', '', '二', '三', '四'];
  const label = (n: number) => cn[n] ? `${cn[n]}级` : `${n}级`;
  return min === max ? label(min) : `${label(min)}~${label(max)}`;
}
