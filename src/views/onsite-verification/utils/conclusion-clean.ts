/**
 * 测评结论正文清洗。
 *
 * 背景：批量/单条 AI 分析时，模型常在 conclusion 句尾追加"判定为符合/部分符合/
 * 不符合"这类符合性判定的复述。判定结果已由独立字段 compliance 承载，
 * 正文里再写一遍属于冗余的判定性描述，用户不需要。
 *
 * 这里只剥除句尾明确的判定分句，保留前面的客观事实陈述；不改动正文中间内容，
 * 避免误删有效描述。多处判定时循环剥除。
 */

/** 句尾判定分句：支持"判定为X""因此判定为X""，判定为X""，故判定为X"及中文句号/无句号 */
const VERDICT_TAIL_RE = /[,，]?\s*(?:因此|故|所以)?\s*判定为\s*(?:符合|部分符合|不符合|不适用)\s*[。.]?\s*$/;

/**
 * 剥除结论正文末尾的判定性描述，返回清洗后的正文。
 * 若剥除后正文为空，则保留原文（宁可留判定，也不把结论清空）。
 */
export function stripVerdictTail(conclusion: string): string {
  const text = String(conclusion || '').trim();
  let cleaned = text;
  let stripped = false;
  // 循环剥除：AI 偶尔会连写多个判定尾巴
  for (let i = 0; i < 5; i++) {
    const next = cleaned.replace(VERDICT_TAIL_RE, '').trim();
    if (next === cleaned) break;
    cleaned = next;
    stripped = true;
  }
  // 没有判定尾就原样返回，绝不改动（避免误伤占位/测试文本）
  if (!stripped || !cleaned) return text;
  // 剥除判定尾后正文可能以逗号或无标点结尾，补一个句号使语句完整
  if (!/[。.!！?？]$/.test(cleaned)) {
    cleaned = cleaned.replace(/[,，、;；]\s*$/, '') + '。';
  }
  return cleaned;
}

/** 证据缺失时的统一记录口径：按"未实现"写，主语取系统构成中的资产名称。 */
export function buildUnimplementedConclusion(assetName?: string): string {
  const subject = String(assetName || '').trim() || '该测评对象';
  return `经核查，${subject}未在证据材料中呈现与本测评项相关的配置、记录或访谈内容，该测评项未实现。`;
}

export interface BatchResultLike {
  itemId: string;
  requirement?: string;
  compliance?: string;
  conclusion?: string;
  keyEvidencePoints?: string[];
  attachedFiles?: any[];
  [key: string]: any;
}

/**
 * 批量 AI 漏返测评项时补齐"未实现"记录，保证每条测评项都有记录。
 *
 * 仅在 AI 已返回至少一条结果时调用：整批解析失败是接口/输出故障，
 * 不能把故障伪装成"未实现"。补齐项带 __unimplementedFallback 标记供提示语计数。
 */
export function fillMissingBatchResults<T extends BatchResultLike>(
  items: Array<{ id: string; requirement?: string; assetName?: string }>,
  results: T[]
): Array<T | BatchResultLike> {
  if (results.length === 0) return results;
  const filled: Array<T | BatchResultLike> = [...results];
  const seen = new Set(results.map(r => String(r?.itemId || '')));
  for (const item of items) {
    const id = String(item?.id || '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    filled.push({
      itemId: id,
      requirement: String(item?.requirement || ''),
      compliance: '不符合',
      conclusion: buildUnimplementedConclusion(item?.assetName),
      keyEvidencePoints: [],
      attachedFiles: [],
      __unimplementedFallback: true,
    });
  }
  return filled;
}
