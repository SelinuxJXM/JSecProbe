/**
 * ai:cancelIssueDescription 单条/批量并发取消语义测试（真实加载 registerAIHandlers）。
 *
 * 回归背景：单条 ai:analyzeIssueDescription 与批量 ai:batchAnalyzeIssueDescriptions
 * 共用一个模块级 AbortController 引用。批量在跑时触发单条会覆盖该引用，单条 finally
 * 又无条件置 null，导致用户点「取消批量」时找不到控制器（canceled:false），
 * 云端请求继续跑。本测试锁定修复：两条通道各自登记到同一注册表，任一方结束
 * 都只注销自己，取消仍能中止另一条仍在途的请求。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ipcMain } from 'electron';

const state = vi.hoisted(() => ({
  aiFetchMock: vi.fn(),
  getDbMock: vi.fn(),
}));

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn(), removeAllListeners: vi.fn() },
  app: { getPath: vi.fn(() => ''), isPackaged: true, getAppPath: vi.fn(() => '') },
  safeStorage: { isEncryptionAvailable: vi.fn(() => false) },
  session: {},
}));

vi.mock('electron-log', () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('sharp', () => ({ __esModule: true, default: vi.fn() }));

vi.mock('../../electron/services/ai-net.service', () => ({
  aiFetch: state.aiFetchMock,
  isValidProxyMode: vi.fn(() => true),
  parseProxyUrl: vi.fn(),
  syncAiProxyFromDb: vi.fn(),
}));

vi.mock('../../electron/services/ocr.service', () => ({
  extractTextFromImage: vi.fn(),
  extractTextFromMultipleImages: vi.fn(),
  isOCREnabled: vi.fn(),
  getSharedWorker: vi.fn(),
  withOcrLock: vi.fn(),
}));

vi.mock('../../electron/db', () => ({ getDb: state.getDbMock }));

vi.mock('../../electron/utils/auth-guard', () => ({
  requireAuth: vi.fn(),
  requireSession: vi.fn(),
  requirePasswordChanged: vi.fn(),
  requireRole: vi.fn(),
}));

vi.mock('../../electron/services/ai-prompt.service', () => ({
  getPromptTemplate: vi.fn(async () => 'DESC_TEMPLATE'),
  renderTemplate: vi.fn(() => 'rendered-prompt'),
  isValidPromptKey: vi.fn(() => true),
  validateTemplate: vi.fn(() => ({ missing: [] })),
  withMandatoryRecordRules: vi.fn((_key: string, template: string) => template),
  withMandatoryIssueDescRules: vi.fn((_key: string, template: string) => template),
  MAX_PROMPT_LENGTH: 4000,
  BUILTIN_PROMPTS: [],
}));

vi.mock('../../electron/utils/operation-log', () => ({
  writeOperationLog: vi.fn(),
}));

import { registerAIHandlers } from '../../electron/ipc/ai.ipc';

function captureHandlers(): Record<string, (event: any, ...args: any[]) => Promise<any>> {
  const handleMock = ipcMain.handle as unknown as ReturnType<typeof vi.fn>;
  const map: Record<string, (event: any, ...args: any[]) => Promise<any>> = {};
  for (const [channel, handler] of handleMock.mock.calls) {
    map[channel as string] = handler;
  }
  return map;
}

/** 本地模式配置：避开云端模型列表查询，让请求直接落到 aiFetch */
function localConfigDb() {
  state.getDbMock.mockReturnValue({
    select: () => ({
      from: () => ({
        limit: async () => [
          { mode: 'local', ollamaUrl: 'http://api.example.com:11434', ollamaModel: 'qwen2.5', apiKey: '', temperature: 0.3 },
        ],
      }),
    }),
  });
}

function okResponse(content: string) {
  return {
    status: 200,
    ok: true,
    json: async () => ({ choices: [{ message: { content } }] }),
    text: async () => '',
    headers: { get: () => null },
  };
}

describe('ai:cancelIssueDescription 单条与批量并发取消语义', () => {
  let handlers: ReturnType<typeof captureHandlers>;
  let fetchCount = 0;
  const fakeEvent = {
    senderFrame: { url: 'http://localhost:5173' },
    sender: { send: vi.fn() },
  };

  beforeEach(() => {
    (ipcMain.handle as unknown as ReturnType<typeof vi.fn>).mockClear();
    fakeEvent.sender.send.mockClear();
    fetchCount = 0;
    // 第 1 次请求（批量）挂起直到 abort；第 2 次（单条）立即成功返回
    state.aiFetchMock.mockImplementation((_url: string, options?: { signal?: AbortSignal }) => {
      fetchCount += 1;
      if (fetchCount === 1) {
        return new Promise<void>((_resolve, reject) => {
          const onAbort = () => reject((options?.signal?.reason as Error) ?? new Error('用户已取消'));
          if (options?.signal?.aborted) onAbort();
          else options?.signal?.addEventListener('abort', onAbort, { once: true });
        });
      }
      return Promise.resolve(okResponse('机房未配置门禁'));
    });
    registerAIHandlers();
    handlers = captureHandlers();
  });

  const issue = {
    issueId: 'i1', issueTitle: 'T', issueDescription: 'D',
    securityDomain: 'SD', controlPoint: 'CP', controlName: 'CN',
  };

  it('批量在跑时单条先结束，取消仍能中止批量（本轮回归）', async () => {
    localConfigDb();

    const batchPromise = handlers['ai:batchAnalyzeIssueDescriptions'](fakeEvent, { issues: [issue] });
    await vi.waitFor(() => {
      expect(state.aiFetchMock).toHaveBeenCalledTimes(1);
    }, { timeout: 2000 });

    // 单条与批量并发：单条先完成，其 finally 只应注销自己
    const singleRes = await handlers['ai:analyzeIssueDescription'](fakeEvent, issue);
    expect(singleRes.success).toBe(true);

    const cancelRes = await handlers['ai:cancelIssueDescription'](fakeEvent);
    expect(cancelRes).toEqual({ success: true, data: { canceled: true } });

    const batchRes = await batchPromise;
    expect(batchRes.success).toBe(true);
    expect(batchRes.data.canceled).toBe(true);
  });

  it('两条任务都结束后再次取消返回 canceled:false', async () => {
    localConfigDb();

    const batchPromise = handlers['ai:batchAnalyzeIssueDescriptions'](fakeEvent, { issues: [issue] });
    await vi.waitFor(() => {
      expect(state.aiFetchMock).toHaveBeenCalledTimes(1);
    }, { timeout: 2000 });
    await handlers['ai:analyzeIssueDescription'](fakeEvent, issue);
    await handlers['ai:cancelIssueDescription'](fakeEvent);
    await batchPromise;

    const res = await handlers['ai:cancelIssueDescription'](fakeEvent);
    expect(res).toEqual({ success: true, data: { canceled: false } });
  });
});
