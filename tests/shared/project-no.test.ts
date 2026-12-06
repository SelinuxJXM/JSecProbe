import { describe, it, expect } from 'vitest';
import { findProjectNoConflict } from '../../shared/project-no';

describe('findProjectNoConflict · 项目编号判重', () => {
  it('新建：同编号已有任意记录即判冲突', () => {
    expect(findProjectNoConflict(['g-1'])).toBe('g-1');
    expect(findProjectNoConflict(['g-1', 'g-2'])).toBe('g-1');
  });

  it('新建：无同编号记录放行', () => {
    expect(findProjectNoConflict([])).toBeNull();
  });

  it('编辑：编号未变（冲突记录即自身）放行', () => {
    expect(findProjectNoConflict(['g-1'], 'g-1')).toBeNull();
  });

  it('编辑：改成他人已用编号判冲突', () => {
    // 前端编辑时会回传原编号，列表可能同时含自身与他人；必须命中他人
    expect(findProjectNoConflict(['g-1', 'g-2'], 'g-1')).toBe('g-2');
    expect(findProjectNoConflict(['g-2'], 'g-1')).toBe('g-2');
  });
});
