/**
 * 项目编号判重的纯判定：从同编号的记录 id 列表中找出构成冲突的 id。
 *
 * 背景：project_groups.project_no 无数据库唯一约束，判重完全依赖应用层。
 * create 与 update 两条路径共用本函数，避免重复实现再次漂移（update 曾遗漏判重）。
 *
 * @param existingIds 同编号记录的 id 列表
 * @param selfId      当前正在编辑的记录 id（编辑时排除自身；新建时不传）
 * @returns 构成冲突的记录 id；无冲突返回 null
 */
export function findProjectNoConflict(existingIds: string[], selfId?: string): string | null {
  for (const id of existingIds) {
    if (selfId === undefined || id !== selfId) return id;
  }
  return null;
}
