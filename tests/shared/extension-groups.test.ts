import { describe, it, expect } from 'vitest';
import {
  DEFAULT_EXTENSION_GROUPS,
  resolveExtensionGroups,
} from '../../shared/extension-groups';

describe('resolveExtensionGroups', () => {
  it('无 domainsMeta 时返回国标 7 组，且每次都是独立副本', () => {
    const groups = resolveExtensionGroups(null);
    expect(groups).toEqual(DEFAULT_EXTENSION_GROUPS);
    expect(groups[0]).toEqual({ key: 'general', label: '安全通用要求' });
    groups[0].label = 'mutated';
    expect(DEFAULT_EXTENSION_GROUPS[0].label).toBe('安全通用要求');
  });

  it('损坏 JSON / 非数组 / 空数组一律回落默认分组', () => {
    expect(resolveExtensionGroups('{ not json')).toEqual(DEFAULT_EXTENSION_GROUPS);
    expect(resolveExtensionGroups('{"a":1}')).toEqual(DEFAULT_EXTENSION_GROUPS);
    expect(resolveExtensionGroups('[]')).toEqual(DEFAULT_EXTENSION_GROUPS);
    expect(resolveExtensionGroups('')).toEqual(DEFAULT_EXTENSION_GROUPS);
  });

  it('行标行业域用 domainType 生成 industry 分组（导出/导入共用的关键 key）', () => {
    const meta = JSON.stringify([
      { id: 'secure_computing', name: '安全计算环境', domainType: 'national' },
      { id: 'domain-0', name: '电力监控系统总体要求', domainType: 'industry' },
    ]);
    const groups = resolveExtensionGroups(meta);
    expect(groups.map(g => g.key)).toEqual(['general', 'industry']);
    expect(groups[1].label).toBe('电力监控系统总体要求');
    // 默认分组里没有 industry：这正是旧导入端漏掉行业扩展项的根因
    expect(DEFAULT_EXTENSION_GROUPS.some(g => g.key === 'industry')).toBe(false);
  });

  it('extensionType 优先于 domainType，label 优先 extensionLabel，且 general 恒第一并去重', () => {
    const meta = JSON.stringify([
      { id: 'd1', name: '域一', domainType: 'industry', extensionType: 'power', extensionLabel: '电力扩展' },
      { id: 'd2', name: '域二', domainType: 'industry', extensionType: 'general' },
      { id: 'd3', name: '域三', domainType: 'industry', extensionType: 'power' },
      { id: 'd4', name: '金融扩展', domainType: 'industry' },
    ]);
    const groups = resolveExtensionGroups(meta);
    expect(groups.map(g => g.key)).toEqual(['general', 'power', 'industry']);
    expect(groups[1].label).toBe('电力扩展');
    expect(groups[2].label).toBe('金融扩展');
  });

  it('只有 national 域时回落默认分组，避免只剩 general 一组', () => {
    const meta = JSON.stringify([
      { id: 'd1', name: '安全物理环境', domainType: 'national' },
      { id: 'd2', name: '安全管理制度' },
    ]);
    expect(resolveExtensionGroups(meta)).toEqual(DEFAULT_EXTENSION_GROUPS);
  });

  it('域名为空时 label 回落 key，绝不产生空 label', () => {
    const meta = JSON.stringify([
      { id: 'd1', domainType: 'industry', name: '', extensionLabel: '' },
      { id: 'd2', domainType: 'industry' },
    ]);
    const groups = resolveExtensionGroups(meta);
    expect(groups.map(g => g.key)).toEqual(['general', 'industry']);
    expect(groups.every(g => !!g.label)).toBe(true);
    expect(groups[1].label).toBe('industry');
  });
});
