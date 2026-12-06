/**
 * AI 弹窗「执行期显示选定模型」的取值口径。
 *
 * 需求：AI 分析进行中先显示配置里选定的模型名，请求返回后再由 extractUsedModel
 * 更新为实际命中的模型名（故障转移后真正返回结果的那个）。
 *
 * 选定模型 = 配置里"当前使用"的那个：
 * - 本地模式：按 localEngine 取 ollamaModel / herdsmanModel
 * - 云端模式：activeModelId 对应模型的 name（无 activeModelId 时为"自动（按优先级）"）
 *
 * 不做长缓存：配置在 AI 设置页随时可改，缓存会导致弹窗显示过期模型名。
 * 每次调用读两次 IPC（getConfig + getModels），开销可忽略，且弹窗本就是异步流程。
 * 调用方应在发起 AI 请求前 await 本函数并赋值，避免"模型待定"一闪而过。
 */

/** 计算选定模型名；任何异常都返回空串，由调用方显示兜底文案 */
export async function getSelectedModelName(): Promise<string> {
  try {
    const api = (window as any)?.api?.ai;
    if (!api) return '';
    const [configRes, modelsRes] = await Promise.all([
      api.getConfig(),
      api.getModels(),
    ]);
    const config = configRes?.success ? configRes.data : null;
    const mode = config?.mode || 'cloud';

    if (mode === 'local') {
      const engine = config?.localEngine === 'herdsman' ? 'herdsmanModel' : 'ollamaModel';
      const name = String(config?.[engine] || '').trim();
      return name || '';
    }

    const models = modelsRes?.success && Array.isArray(modelsRes.data?.models)
      ? modelsRes.data.models
      : [];
    const activeId = config?.activeModelId || modelsRes?.data?.activeModelId || null;
    if (activeId) {
      const active = models.find((m: any) => m.id === activeId);
      if (active) return String(active.name || active.model || '').trim() || '';
    }
    // 与 AI 设置页口径一致：未指定主模型时按优先级自动选择
    return models.length > 0 ? '自动（按优先级）' : '';
  } catch {
    return '';
  }
}
