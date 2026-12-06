// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getSelectedModelName } from '../../src/utils/ai-selected-model';

const getConfig = vi.fn();
const getModels = vi.fn();

function setApi(overrides?: { noApi?: boolean }) {
  const w = window as any;
  if (overrides?.noApi) {
    delete w.api;
    return;
  }
  w.api = {
    ai: {
      getConfig,
      getModels,
    },
  };
}

beforeEach(() => {
  getConfig.mockReset();
  getModels.mockReset();
  setApi();
});

afterEach(() => {
  setApi({ noApi: true });
});

describe('getSelectedModelName - 执行期选定模型名', () => {
  it('云端模式：activeModelId 对应模型的 name', async () => {
    getConfig.mockResolvedValue({ success: true, data: { mode: 'cloud', activeModelId: 'm2' } });
    getModels.mockResolvedValue({
      success: true,
      data: {
        models: [
          { id: 'm1', name: 'GPT', model: 'gpt-4o' },
          { id: 'm2', name: '深度求索', model: 'deepseek-chat' },
        ],
        activeModelId: 'm2',
      },
    });
    expect(await getSelectedModelName()).toBe('深度求索');
  });

  it('云端模式：模型无 name 时回退到 model 字段', async () => {
    getConfig.mockResolvedValue({ success: true, data: { mode: 'cloud', activeModelId: 'm1' } });
    getModels.mockResolvedValue({
      success: true,
      data: { models: [{ id: 'm1', name: '', model: 'qwen2.5:14b' }], activeModelId: 'm1' },
    });
    expect(await getSelectedModelName()).toBe('qwen2.5:14b');
  });

  it('云端模式：未指定主模型时按优先级自动，显示自动文案', async () => {
    getConfig.mockResolvedValue({ success: true, data: { mode: 'cloud', activeModelId: null } });
    getModels.mockResolvedValue({
      success: true,
      data: { models: [{ id: 'm1', name: 'GPT', model: 'gpt-4o' }], activeModelId: null },
    });
    expect(await getSelectedModelName()).toBe('自动（按优先级）');
  });

  it('本地模式：按 localEngine 取对应引擎的模型名', async () => {
    getConfig.mockResolvedValue({
      success: true,
      data: { mode: 'local', localEngine: 'herdsman', herdsmanModel: 'qwen3:8b', ollamaModel: 'llama3' },
    });
    getModels.mockResolvedValue({ success: true, data: { models: [], activeModelId: null } });
    expect(await getSelectedModelName()).toBe('qwen3:8b');
  });

  it('本地模式：ollama 引擎取 ollamaModel', async () => {
    getConfig.mockResolvedValue({
      success: true,
      data: { mode: 'local', localEngine: 'ollama', ollamaModel: 'llama3', herdsmanModel: '' },
    });
    getModels.mockResolvedValue({ success: true, data: { models: [], activeModelId: null } });
    expect(await getSelectedModelName()).toBe('llama3');
  });

  it('IPC 失败或无 api 时返回空串，由调用方显示模型待定', async () => {
    getConfig.mockRejectedValue(new Error('IPC fail'));
    getModels.mockResolvedValue({ success: true, data: { models: [] } });
    expect(await getSelectedModelName()).toBe('');
    setApi({ noApi: true });
    expect(await getSelectedModelName()).toBe('');
  });
});
