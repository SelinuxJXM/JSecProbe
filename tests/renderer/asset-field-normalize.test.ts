// @vitest-environment happy-dom
/**
 * AI 资产识别结果字段语义纠正测试。
 *
 * 回归点：表格里 sys_doc 的 os 列显示名是"文档主要内容"，description 列是"备注"。
 * 旧提示词让 AI 把"主要内容"填进 description，导致内容跑到备注列。
 * 这里守住：os 空而 description 有内容时搬到 os；os 已有内容时不误伤真实备注。
 */
import { describe, it, expect } from 'vitest';
import { normalizeIdentifiedAsset, linkHostedComponents } from '../../src/views/system-composition/utils/asset-field-normalize';

describe('normalizeIdentifiedAsset 字段语义纠正', () => {
  it('sys_doc：主要内容错填进 description → 搬到 os，备注清空', () => {
    const a = { category: 'sys_doc', name: '日志安全管理规范', os: '', description: '日志管理中涉及的岗位职责以及日志记录、日志管理和日志保护方面。' };
    const out = normalizeIdentifiedAsset(a);
    expect(out.os).toBe('日志管理中涉及的岗位职责以及日志记录、日志管理和日志保护方面。');
    expect(out.description).toBe('');
  });

  it('sys_doc：os 已有内容时不改动真实备注', () => {
    const a = { category: 'sys_doc', name: 'X', os: '主要内容A', description: '这是补充说明' };
    const out = normalizeIdentifiedAsset(a);
    expect(out.os).toBe('主要内容A');
    expect(out.description).toBe('这是补充说明');
  });

  it('sys_doc：两者都空保持不变', () => {
    expect(normalizeIdentifiedAsset({ category: 'sys_doc', name: 'X', os: '', description: '' }))
      .toMatchObject({ os: '', description: '' });
  });

  it('非 sys_doc 类别完全不改动', () => {
    const a = { category: 'network_device', name: '核心交换机', os: 'CentOS', description: '机房A' };
    expect(normalizeIdentifiedAsset(a)).toEqual(a);
  });

  it('不修改原对象（纯函数）', () => {
    const a = { category: 'sys_doc', name: 'X', os: '', description: '主要内容' };
    normalizeIdentifiedAsset(a);
    expect(a.description).toBe('主要内容');
  });
});

describe('linkHostedComponents 数据库/中间件字段补齐', () => {
  const asset = (o: Record<string, unknown>) => Object.assign(
    { category: 'other_asset', name: '', os: '', version: '', dbSystem: '', middleware: '' }, o
  );

  it('management_platform 的 os（所在设备名称）+version 交叉填入服务器行（名称+版本）', () => {
    const input = [
      asset({ category: 'server_storage', name: 'A服务器', os: 'CentOS 7.9' }),
      asset({ category: 'management_platform', name: 'Oracle 数据库', os: 'A服务器', version: '11g' }),
      asset({ category: 'management_platform', name: 'Nginx', os: 'A服务器', version: '1.24' }),
    ];
    const r = linkHostedComponents(input);
    const host = r.assets.find(a => a.name === 'A服务器')!;
    expect(host.dbSystem).toBe('Oracle 数据库 11g');
    expect(host.middleware).toBe('Nginx 1.24');
    expect(r.dbLinked).toBe(1);
    expect(r.middlewareLinked).toBe(1);
    // 来源管理平台资产保持不变，两处交叉一致
    expect(r.assets[1].name).toBe('Oracle 数据库');
    expect(r.assets[1].os).toBe('A服务器');
    expect(r.assets[1].version).toBe('11g');
  });

  it('名称已含版本时不重复拼接', () => {
    const r = linkHostedComponents([
      asset({ category: 'server_storage', name: 'S' }),
      asset({ category: 'management_platform', name: 'Oracle 11g 数据库', os: 'S', version: '11g' }),
    ]);
    expect(r.assets[0].dbSystem).toBe('Oracle 11g 数据库');
  });

  it('独立数据库与中间件资产的 os 精确指向服务器时，补进服务器空字段', () => {
    const input = [
      asset({ category: 'server_storage', name: 'A服务器', os: 'CentOS 7.9' }),
      asset({ name: 'Oracle 11g 数据库', os: 'A服务器' }),
      asset({ name: 'Nginx 1.24', os: 'A服务器' }),
    ];
    const r = linkHostedComponents(input);
    const host = r.assets.find(a => a.name === 'A服务器')!;
    expect(host.dbSystem).toBe('Oracle 11g 数据库');
    expect(host.middleware).toBe('Nginx 1.24');
    expect(r.dbLinked).toBe(1);
    expect(r.middlewareLinked).toBe(1);
  });

  it('服务器行已有值时绝不覆盖', () => {
    const r = linkHostedComponents([
      asset({ category: 'server_storage', name: 'S', dbSystem: '已有数据库', middleware: '已有中间件' }),
      asset({ name: 'Oracle 19c', os: 'S' }),
      asset({ name: 'Tomcat 9', os: 'S' }),
    ]);
    expect(r.assets[0].dbSystem).toBe('已有数据库');
    expect(r.assets[0].middleware).toBe('已有中间件');
    expect(r.dbLinked).toBe(0);
    expect(r.middlewareLinked).toBe(0);
  });

  it('不写入 crypto_product（同字段在密码产品里是证书编号/密码算法）', () => {
    const r = linkHostedComponents([
      asset({ category: 'crypto_product', name: '密码机' }),
      asset({ name: 'MySQL 8.0', os: '密码机' }),
    ]);
    expect(r.assets[0].dbSystem).toBe('');
    expect(r.dbLinked).toBe(0);
  });

  it('os 模糊匹配不生效，避免误填', () => {
    const r = linkHostedComponents([
      asset({ category: 'server_storage', name: 'A服务器' }),
      asset({ name: 'Oracle 11g', os: 'A服务器-备机' }),
    ]);
    expect(r.assets[0].dbSystem).toBe('');
  });

  it('歧义词（Redis/MongoDB）不参与联动', () => {
    const r = linkHostedComponents([
      asset({ category: 'server_storage', name: 'S' }),
      asset({ name: 'Redis 7.0', os: 'S' }),
      asset({ name: 'MongoDB 6.0', os: 'S' }),
    ]);
    expect(r.assets[0].dbSystem).toBe('');
    expect(r.assets[0].middleware).toBe('');
  });

  it('不修改入参，来源资产保持不变（纯函数）', () => {
    const input = [
      asset({ category: 'server_storage', name: 'S' }),
      asset({ name: 'Oracle 11g', os: 'S' }),
    ];
    const snapshot = JSON.stringify(input);
    linkHostedComponents(input);
    expect(JSON.stringify(input)).toBe(snapshot);
  });
});
