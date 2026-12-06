/**
 * AI 实际使用模型的展示口径。
 *
 * 后端各 AI 通道在响应里带回 modelName（单条）或 modelNames（批量），
 * 值是 runWithFailover 故障转移后真正返回结果的模型名，而非配置里"选定"的模型。
 * 这里统一提取，避免每个弹窗各写一遍兼容逻辑、口径漂移。
 *
 * 多模型场景（批量分多处命中）用「、」连接并去重；无值返回空串，由调用方决定提示文案。
 */
export function extractUsedModel(data: any): string {
  if (!data || typeof data !== 'object') return '';
  const single = typeof data.modelName === 'string' ? data.modelName.trim() : '';
  if (single) return single;
  const names = Array.isArray(data.modelNames)
    ? data.modelNames.filter((n: unknown): n is string => typeof n === 'string' && !!n.trim())
    : [];
  return [...new Set(names.map((n: string) => n.trim()))].join('、');
}
