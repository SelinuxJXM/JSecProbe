// @vitest-environment node
/**
 * AI 资产识别提示词字段语义纪律测试。
 *
 * 回归点：用户最初反馈"数据库所在设备是 A 服务器，还得手动去服务器那再填一遍数据库名和版本"。
 * 系统管理平台行的 os（所在设备名称）/version 与服务器行的 dbSystem/middleware 是同一事实的两个视角，
 * 必须两处交叉填写、保持一致。提示词层要求 AI 两处都填，导入前 linkHostedComponents 再做确定性兜底。
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../electron/db', () => ({ getDb: vi.fn() }));
vi.mock('electron-log', () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import { BUILTIN_PROMPTS, withMandatoryAssetIdentifyRules } from '../../electron/services/ai-prompt.service';

const assetIdentify = BUILTIN_PROMPTS.find(p => p.key === 'asset_identify')!;

describe('AI 资产识别内置模板', () => {
  it('要求数据库/中间件两处交叉填写、保持一致', () => {
    expect(assetIdentify.builtinTemplate).toContain('数据库/中间件须在两处交叉填写、保持一致');
  });

  it('要求生成 management_platform 资产行且不得省略', () => {
    expect(assetIdentify.builtinTemplate).toContain('按 management_platform（系统管理平台）类别正常生成');
    expect(assetIdentify.builtinTemplate).toContain('不得省略这条资产行');
  });

  it('要求服务器行交叉填写名称+版本，且 os 用所在设备名称与前端兜底口径一致', () => {
    expect(assetIdentify.builtinTemplate).toContain('dbSystem 或 middleware 字段填入"名称+版本"');
    expect(assetIdentify.builtinTemplate).toContain('os 填所在设备名称（即宿主服务器名）');
    // 前端 linkHostedComponents 以 a.os === host.name 精确匹配；提示词必须要求同一种写法
    expect(assetIdentify.builtinTemplate).toContain('os 填所在设备名称（即宿主服务器名）');
  });

  it('旧的"不单独生成"错误规则已撤销', () => {
    expect(assetIdentify.builtinTemplate).not.toContain('不要为数据库/中间件单独生成一条资产');
    expect(assetIdentify.builtinTemplate).not.toContain('优先归位到宿主服务器');
  });

  it('原有字段语义映射规则未被破坏', () => {
    expect(assetIdentify.builtinTemplate).toContain('sys_doc（系统管理文档）：os=文档主要内容');
    expect(assetIdentify.builtinTemplate).toContain('crypto_product（密码产品）：version=生产厂商');
    expect(assetIdentify.builtinTemplate).toContain('server_storage（服务器/存储）：os=操作系统及版本');
  });

  it('模板变量完整，未因新增规则丢失占位符', () => {
    for (const v of ['系统信息', '系统描述', '资产分类说明', '现有资产清单']) {
      expect(assetIdentify.builtinTemplate).toContain(`{{${v}}}`);
    }
  });
});

describe('withMandatoryAssetIdentifyRules 强制规则追加', () => {
  const MARKER = '【数据库/中间件交叉填写规则（强制）】';

  it('内置模板已自带规则：再次追加幂等，不重复膨胀', () => {
    const builtin = assetIdentify.builtinTemplate;
    expect(builtin).toContain(MARKER);
    const out = withMandatoryAssetIdentifyRules(builtin);
    expect(out).toBe(builtin);
    expect(out.split(MARKER).length - 1).toBe(1);
  });

  it('自定义模板缺失规则：调用时追加，不丢失用户原文', () => {
    const custom = '【自定义模板】只按我自己的规则识别资产。{{系统描述}}';
    const out = withMandatoryAssetIdentifyRules(custom);
    expect(out.startsWith(custom)).toBe(true);
    expect(out).toContain(MARKER);
    expect(out).toContain('数据库/中间件须在两处交叉填写、保持一致');
    expect(out).toContain('dbSystem 或 middleware 字段填入"名称+版本"');
  });

  it('自定义模板已含规则：不重复追加', () => {
    const custom = '自定义内容\n\n' + MARKER + '\n- 已有交叉填写规则';
    const out = withMandatoryAssetIdentifyRules(custom);
    expect(out).toBe(custom);
    expect(out.split(MARKER).length - 1).toBe(1);
  });

  it('空值安全返回，不生成只有规则的孤立模板（与现有强制规则函数同一判空口径）', () => {
    expect(withMandatoryAssetIdentifyRules('')).toBe('');
    expect(withMandatoryAssetIdentifyRules(undefined as any)).toBe('');
    expect(withMandatoryAssetIdentifyRules(null as any)).toBe('');
  });

  it('追加后的规则文本与内置模板同源（同一常量，无口径分叉）', () => {
    const out = withMandatoryAssetIdentifyRules('自定义');
    const ruleLine = out.split('\n').find(l => l.includes('数据库/中间件须在两处交叉填写'))!;
    expect(assetIdentify.builtinTemplate).toContain(ruleLine);
  });
});
