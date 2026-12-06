// @vitest-environment node
/**
 * 现场测评记录提示词纪律测试。
 *
 * 指导书"预期结果"的写法已固化进内置模板，并对历史自定义模板在调用时追加，
 * 防止用户定制因模板升级被回退、也防止旧模板继续输出"截图/照片"或漏项。
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../electron/db', () => ({ getDb: vi.fn() }));
vi.mock('electron-log', () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import {
  BUILTIN_PROMPTS,
  withMandatoryRecordRules,
  withMandatoryIssueDescRules,
  validateTemplate,
} from '../../electron/services/ai-prompt.service';

const analyze = BUILTIN_PROMPTS.find(p => p.key === 'analyze_record')!;
const batch = BUILTIN_PROMPTS.find(p => p.key === 'batch_match')!;

describe('现场测评记录内置模板', () => {
  it('单条模板以资产名称为主语并包含预期结果写法', () => {
    expect(analyze.builtinTemplate).toContain('{{测评对象}}');
    expect(analyze.builtinTemplate).toContain('预期结果');
    expect(analyze.builtinTemplate).toContain('测评记录写作纪律（强制）');
  });

  it('新增变量为可选，历史自定义模板不会因此被回退', () => {
    expect(validateTemplate('analyze_record', '{{安全控制点}}\n{{测评项}}').ok).toBe(true);
    expect(validateTemplate('batch_match', '{{证据描述}}\n{{测评项列表}}').ok).toBe(true);
  });

  it('批量模板要求逐项覆盖且未找到证据按未实现记录', () => {
    expect(batch.builtinTemplate).toContain('results 条数必须与输入测评项数一致');
    expect(batch.builtinTemplate).toContain('未实现');
    expect(batch.builtinTemplate).toContain('{{测评对象}}');
  });

  it('单条/批量模板示例的 conclusion 均含实际核查路径（执行命令）', () => {
    expect(analyze.builtinTemplate).toContain('执行 cat /etc/login.defs');
    expect(batch.builtinTemplate).toContain('执行 cat /etc/login.defs');
    expect(analyze.builtinTemplate).toContain('不照抄指导书');
    expect(batch.builtinTemplate).toContain('不得编造命令或路径');
  });
});

describe('强制规则对自定义模板的兜底', () => {
  it('追加强制纪律且保留用户原文', () => {
    const custom = '用户自己的模板：{{安全控制点}}\n{{测评项}}';
    const result = withMandatoryRecordRules('analyze_record', custom);
    expect(result.startsWith(custom)).toBe(true);
    expect(result).toContain('【测评记录写作纪律（强制）】');
    expect(result).toContain('严禁出现"截图""照片"');
    expect(result).toContain('主语必须是"测评对象"字段给出的系统构成资产名称');
  });

  it('幂等：已有纪律块不重复追加', () => {
    const once = withMandatoryRecordRules('batch_match', '原始模板');
    const twice = withMandatoryRecordRules('batch_match', once);
    expect(twice).toBe(once);
  });

  it('批量独有纪律：每条测评项必须有结果', () => {
    expect(withMandatoryRecordRules('batch_match', '原始模板'))
      .toContain('测评项列表中的每一项都必须返回一条结果');
  });

  it('强制纪律含核查路径要求，并禁止编造命令', () => {
    const forced = withMandatoryRecordRules('analyze_record', '用户模板');
    expect(forced).toContain('记录须体现可复现的核查路径');
    expect(forced).toContain('严禁编造命令');
    // 消歧：禁止的是"应核查"祈使句模板，不是实际执行动作
    expect(forced).toContain('尚未执行的祈使句步骤模板');
    expect(forced).toContain('本次已经实际执行的核查动作与路径');
  });
});

describe('问题描述内置模板（只写客观事实）', () => {
  const single = BUILTIN_PROMPTS.find(p => p.key === 'issue_desc')!;
  const batchDesc = BUILTIN_PROMPTS.find(p => p.key === 'batch_issue_desc')!;

  it('示例只有客观现状，不再带风险尾巴', () => {
    expect(single.builtinTemplate).toContain('未配置口令复杂度策略、未启用登录失败锁定账户');
    expect(single.builtinTemplate).not.toContain('SSH登录失败锁定策略未配置，存在暴力破解风险');
    expect(batchDesc.builtinTemplate).not.toContain('易受字典攻击"');
  });

  it('强制规则锚定原描述未实现点、禁止泛化归纳', () => {
    const forced = withMandatoryIssueDescRules('issue_desc', '用户自定义模板');
    expect(forced).toContain('必须以输入"当前问题描述"中明确写出的未实现事实为锚点');
    expect(forced).toContain('逐字保留');
    expect(forced).toContain('不得泛化、归纳或同义改写');
    expect(forced).toContain('配置不规范');
  });

  it('单条/批量内置模板示例体现"原描述→锚定输出"对照，明确拒绝泛化', () => {
    expect(single.builtinTemplate).toContain('不要写成"密码策略配置不规范"');
    expect(batchDesc.builtinTemplate).toContain('不要写成"密码策略配置不规范"');
    expect(batchDesc.builtinTemplate).toContain('锚定每条问题原描述的未实现点');
  });

  it('内置模板自带问题描述纪律 marker（幂等）', () => {
    expect(single.builtinTemplate).toContain('【问题描述写作纪律（强制）】');
    expect(withMandatoryIssueDescRules('issue_desc', single.builtinTemplate)).toBe(single.builtinTemplate);
  });

  it('纪律明确禁止风险/后果尾巴并要求真实', () => {
    const forced = withMandatoryIssueDescRules('issue_desc', '用户自定义模板');
    expect(forced).toContain('存在……风险');
    expect(forced).toContain('不得编造');
    expect(forced.startsWith('用户自定义模板')).toBe(true);
  });

  it('风险分析模板不受影响（仍负责"可能导致……的风险"）', () => {
    const risk = BUILTIN_PROMPTS.find(p => p.key === 'risk_analysis')!;
    expect(risk.builtinTemplate).toContain('可能导致');
    expect(risk.builtinTemplate).not.toContain('【问题描述写作纪律（强制）】');
  });
});
