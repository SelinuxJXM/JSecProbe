/**
 * 问题描述风险尾巴清洗（纯函数，主进程与渲染进程共用）。
 *
 * 用户口径：问题描述只写客观现状本身，例如"SSH登录失败锁定策略未配置"；
 * 不带风险/后果推断尾巴，例如"，存在暴力破解风险""，易受字典攻击""，无法追溯安全事件"。
 * 风险与后果由风险分析页单独承载，问题描述里一个字都不写。
 *
 * 策略保守：只剥除出现在主体之后、明确命中风险/后果句式的从句，主体本身绝不改动；
 * 没有任何从句命中时原样返回，避免误伤真实的客观描述。若全部从句都被剥光则保留原文
 * （宁可留风险尾巴，也不把用户的问题描述清空）。
 */

/** 明确的风险/后果引导词：出现在从句开头即判为风险尾巴 */
const RISK_LEAD_RE = /^(?:因此|从而|进而|所以|故)?\s*(?:将|会|可能|极有可能|有可能|容易|易|极易)?\s*(?:导致|造成|带来|致使|使得|面临|遭受|易受|危及|引发|诱发|形成)/;
/** "存在……风险/漏洞/隐患/威胁/弱点" */
const EXIST_RISK_RE = /^(?:则|将|会|可能)?\s*存在[^，,；;。]{0,40}(?:风险|漏洞|隐患|威胁|弱点)/;
/** "无法/难以……追溯/审计/定位/恢复/发现……" 等后果性无能力描述 */
const CANNOT_RE = /^(?:将|会|可能)?\s*(?:无法|难以|不能|不能够)[^，,；;。]{0,40}(?:追溯|审计|定位|恢复|发现|查明|追查|保障|防护|保护|管控)/;

function isRiskClause(raw: string): boolean {
  const c = raw.replace(/[。.！!？?\s]+$/, '').trim();
  if (!c) return false;
  return RISK_LEAD_RE.test(c) || EXIST_RISK_RE.test(c) || CANNOT_RE.test(c);
}

/**
 * 剥除问题描述末尾的风险/后果推断尾巴，返回清洗后的客观问题描述。
 * 无风险从句命中时返回原文（不做任何改动）。
 */
export function stripIssueRiskTail(description: string): string {
  const text = String(description || '').trim();
  if (!text) return text;
  // 带捕获组切分：奇数索引为分隔符，偶数索引为文本段；parts[0] 为主体
  const parts = text.split(/([，,；;])/);
  if (parts.length <= 1) return text;

  const kept: string[] = [parts[0]];
  for (let i = 1; i < parts.length; i += 2) {
    const sep = parts[i];
    const clause = (parts[i + 1] || '').trim();
    if (!clause) continue;
    if (isRiskClause(clause)) continue; // 丢弃该风险从句及其分隔符
    kept.push(sep, clause);
  }

  let result = kept.join('').replace(/[,，;；]\s*$/, '').trim();
  if (!result) return text; // 剥光则保留原文，绝不返回空问题描述
  return result;
}
