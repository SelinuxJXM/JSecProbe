/**
 * AI 上下文超限（400 context length exceeded）识别、友好提示与输入预算档位。
 * 纯函数，不依赖 Electron / 数据库，供主进程与测试复用。
 *
 * 背景：批量分析时证据文件（截图 base64 + 文档文本）是大头，模型上下文窗口
 * 又因模型而异。此前 400 错误把英文原文直接透传到前端，用户很难判断是
 * “上下文超限”还是“接口坏了”。这里统一识别 + 给出可操作的中文提示，
 * 并提供逐级收紧的输入预算供自动降级重试使用。
 */

/** 输入预算档位：从宽松到严格，失败时逐级降级重试 */
export interface ContextBudget {
  id: string;
  /** 非 OCR 模式最多发送的图片数（图片按原始顺序保留前 N 个） */
  maxImages: number;
  /** 单份文档文本上限（字符） */
  docCharLimit: number;
  /** OCR 提取文字总上限（字符） */
  ocrCharLimit: number;
  /** 输出预算 tokens */
  maxTokens: number;
}

const UNLIMITED = Number.MAX_SAFE_INTEGER;

/** 三档：原样 → 精简 → 最小。成功路径只用第一档，行为与改造前完全一致。 */
export const CONTEXT_BUDGETS: readonly ContextBudget[] = [
  { id: 'full', maxImages: UNLIMITED, docCharLimit: UNLIMITED, ocrCharLimit: UNLIMITED, maxTokens: 16000 },
  { id: 'medium', maxImages: 6, docCharLimit: 12000, ocrCharLimit: 12000, maxTokens: 8000 },
  { id: 'minimal', maxImages: 2, docCharLimit: 4000, ocrCharLimit: 4000, maxTokens: 4000 },
];

/**
 * 是否为「上下文超限」错误。
 * 覆盖 OpenAI/Azure 兼容网关的常见英文文案，以及中文网关措辞。
 * 严格要求出现 token/context/length 等特征，避免把其它 400（鉴权、参数错误）误判。
 */
export function isContextLengthError(message: string): boolean {
  const m = String(message || '');
  if (/maximum context length|context[_ -]?length[_ -]?exceeded|context window (?:exceeded|limit)|exceeds? (?:the )?(?:maximum )?(?:context|token|input)|too many tokens|prompt is too long|input is too long|(?:request|input) too large|token limit exceeded|num_tokens|string too long|maximum input|context length/i.test(m)) {
    return true;
  }
  // 注意：不要用裸 input 关键字——「input validation error」也是 400，但和上下文无关。
  if (/API请求失败\(400\)/.test(m) && /token|上下文|长度|超长|过长|context|length/i.test(m)) {
    return true;
  }
  if (/上下文(?:长度|窗口)?(?:超|过)?限|超出.{0,8}(?:token|上下文|长度)|(?:token|tokens|输入|内容).{0,8}超限|超出.{0,6}最大.{0,6}(?:长度|token)/i.test(m)) {
    return true;
  }
  return false;
}

/** 面向用户的中文提示：上下文超限给可操作建议，其余原样返回。 */
export function friendlyAiError(message: string): string {
  const m = String(message || '');
  if (!isContextLengthError(m)) return m;
  return '证据内容或输出预算超出模型上下文长度限制。建议减少单次上传的证据文件、开启「OCR 预处理」（只发送文字），或降低单次批量条数后重试。';
}

/** 按字符上限裁剪文本，并在结尾标注裁剪情况，避免模型误以为看到的是全文。 */
export function clampText(text: string, limit: number): string {
  const t = String(text || '');
  if (!Number.isFinite(limit) || limit <= 0 || t.length <= limit) return t;
  return `${t.slice(0, limit)}\n…（内容过长已截断，原文 ${t.length} 字）`;
}
