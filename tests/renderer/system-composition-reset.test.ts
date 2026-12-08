// @vitest-environment happy-dom
/**
 * AI 资产识别「重新识别」完整复位回归测试。
 *
 * 修复点：旧实现只清 aiIdentifyResults，描述与附件仍留在状态里，
 * 二次识别会把上一份文档一起提交给 AI。这里从 SFC 源码提取真实
 * resetAiIdentify 执行，逐项断言状态被清空。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SFC_PATH = path.resolve(__dirname, '../../src/views/system-composition/index.vue');

function extractFunction(name: string): string {
  const src = fs.readFileSync(SFC_PATH, 'utf8');
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`未找到函数 ${name}`);
  let depth = 0;
  let end = -1;
  for (let i = start; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  if (end < 0) throw new Error(`函数 ${name} 大括号未闭合`);
  return transformSync(src.slice(start, end), { loader: 'ts', format: 'cjs' })
    .code.replace(/^"use strict";?\s*/, '');
}

function makeHarness() {
  const state: Record<string, any> = {
    aiIdentifyResults: { value: [{ name: '旧资产' }] },
    aiIdentifyDescription: { value: '旧系统描述' },
    aiIdentifyAttachments: { value: [{ path: 'old.pdf' }] },
    aiIdentifyAttachmentsLoading: { value: true },
    aiIdentifyModel: { value: 'gpt-4' },
    aiIdentifyProgress: {
      value: { visible: true, percent: 100, stage: 'done', batchLabels: ['旧批次'], batchAssetCounts: [3] },
    },
    assetIdentifyStageIndex: { value: 4 },
    aiIdentifyWaitSeconds: { value: 37 },
    aiIdentifyImageInput: { value: { value: 'C:/old.png' } },
    aiIdentifyDocInput: { value: { value: 'C:/old.docx' } },
    _timerStopped: false,
    _unsubscribed: false,
    stopAiIdentifyWaitTimer: () => { state._timerStopped = true; },
    unsubscribeAssetIdentifyProgress: () => { state._unsubscribed = true; },
    startAiIdentifyWaitTimer: () => {},
  };
  const names = [
    'aiIdentifyResults', 'aiIdentifyDescription', 'aiIdentifyAttachments',
    'aiIdentifyAttachmentsLoading', 'aiIdentifyModel', 'aiIdentifyProgress',
    'assetIdentifyStageIndex', 'aiIdentifyWaitSeconds', 'aiIdentifyImageInput',
    'aiIdentifyDocInput', 'stopAiIdentifyWaitTimer', 'unsubscribeAssetIdentifyProgress',
    'startAiIdentifyWaitTimer',
  ];
  const reset = new Function(
    ...names, `${extractFunction('resetAiIdentify')}; return resetAiIdentify;`
  )(...names.map(n => state[n])) as () => void;
  return { state, reset };
}

describe('resetAiIdentify 完整复位', () => {
  it('清空识别结果与系统描述', () => {
    const { state, reset } = makeHarness();
    reset();
    expect(state.aiIdentifyResults.value).toEqual([]);
    expect(state.aiIdentifyDescription.value).toBe('');
  });

  it('清空附件并复位上传态与文件输入框', () => {
    const { state, reset } = makeHarness();
    reset();
    expect(state.aiIdentifyAttachments.value).toEqual([]);
    expect(state.aiIdentifyAttachmentsLoading.value).toBe(false);
    expect(state.aiIdentifyImageInput.value.value).toBe('');
    expect(state.aiIdentifyDocInput.value.value).toBe('');
  });

  it('复位进度、模型名与阶段索引', () => {
    const { state, reset } = makeHarness();
    reset();
    expect(state.aiIdentifyModel.value).toBe('');
    expect(state.aiIdentifyProgress.value.visible).toBe(false);
    expect(state.aiIdentifyProgress.value.batchLabels).toEqual([]);
    expect(state.aiIdentifyProgress.value.batchAssetCounts).toEqual([]);
    expect(state.assetIdentifyStageIndex.value).toBe(0);
  });

  it('停止计时器并退订进度监听器，避免二次识别叠加', () => {
    const { state, reset } = makeHarness();
    reset();
    expect(state.aiIdentifyWaitSeconds.value).toBe(0);
    expect(state._timerStopped).toBe(true);
    expect(state._unsubscribed).toBe(true);
  });

  it('「重新识别」按钮绑定到 resetAiIdentify 而非清空结果数组', () => {
    const src = fs.readFileSync(SFC_PATH, 'utf8');
    expect(src).toContain('@click="resetAiIdentify">重新识别</el-button>');
    expect(src).not.toContain('@click="aiIdentifyResults = []">重新识别</el-button>');
  });
});
