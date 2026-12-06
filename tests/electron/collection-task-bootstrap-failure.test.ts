/**
 * 采集任务「后台执行入口异常」必须上报终态事件。
 *
 * createTask 把 runCollectionTask 放进后台队列；runCollectionTask 的入口
 * （DB 读取、createConnector 等）在它自己的 try 之外，一旦抛错会冒泡到
 * createTask 的兜底 catch。前端卡片只靠 collection:progress 终态事件推进、
 * 无轮询兜底，若这里只标库 failed 不推事件，卡片会永久停在
 * 「任务已创建，排队等待调度…」。
 *
 * 复现路径：createConnector 抛错（对应历史脏 connType / 不支持的连接类型），
 * 断言兜底 catch 仍推 failed 终态且带命令明细占位。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({
  getDbMock: vi.fn(),
  sendMock: vi.fn(),
}));

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn(), removeAllListeners: vi.fn() },
  app: { getPath: vi.fn(() => ''), isPackaged: true, getAppPath: vi.fn(() => '') },
  webContents: {},
}));

vi.mock('electron-log', () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('../../electron/db', () => ({
  getDb: state.getDbMock,
}));

vi.mock('../../electron/main/paths', () => ({
  getDbPath: vi.fn(() => ''),
}));

vi.mock('../../electron/utils/operation-log', () => ({
  writeOperationLog: vi.fn(),
}));

vi.mock('../../electron/services/credential.util', () => ({
  encryptSecret: vi.fn((s: string) => s),
  decryptSecret: vi.fn((s: string) => s),
}));

// 关键点：入口处 createConnector 直接抛错，模拟不支持的连接类型
vi.mock('../../electron/services/connectors/factory', () => ({
  createConnector: vi.fn(() => { throw new Error('暂不支持连接类型: legacy'); }),
}));

vi.mock('../../electron/services/connectors/connector', () => ({
  CommandTimeoutError: class CommandTimeoutError extends Error {},
}));

import { createTask } from '../../electron/services/collection.service';

const TASK_ROW = {
  id: 'task-bootstrap',
  status: 'pending',
  projectId: 'proj-1',
  assetId: 'asset-1',
  connectionId: 'conn-1',
  totalCommands: 2,
  completedCommands: 0,
  progress: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function mockDb() {
  const rows = [TASK_ROW];
  return {
    // 所有 select 都返回同一行：任务查询/配置查询/命令查询在本用例中只需「有结果」，
    // 不依赖具体表内容；createConnector 会被无条件抛错的 mock 打断。
    select: () => ({
      from: () => ({
        where: () => {
          const q: any = {
            limit: async () => rows,
            all: async () => rows,
          };
          q.then = (resolve: any, reject: any) => Promise.resolve(rows).then(resolve, reject);
          return q;
        },
      }),
    }),
    insert: () => ({ values: async () => ({ rowsAffected: 1 }) }),
    update: () => ({ set: () => ({ where: async () => ({ rowsAffected: 1 }) }) }),
  };
}

describe('createTask：后台执行入口异常', () => {
  beforeEach(() => {
    state.getDbMock.mockReset();
    state.sendMock.mockReset();
    state.getDbMock.mockImplementation(() => mockDb());
  });

  it('仍推 failed 终态事件，且带命令明细占位（否则卡片永久排队）', async () => {
    const params = {
      projectId: 'proj-1',
      assetId: 'asset-1',
      connectionId: 'conn-1',
      commandIds: ['cmd-1', 'cmd-2'],
    };
    await createTask(params, { send: state.sendMock } as any);

    // 后台任务不在 createTask 中 await，等待其微任务链完成
    await vi.waitFor(() => expect(state.sendMock).toHaveBeenCalled(), { timeout: 2000 });

    const call = state.sendMock.mock.calls.find((c: any[]) => c[0] === 'collection:progress');
    expect(call).toBeTruthy();
    const data = call![1] as any;
    expect(data.status).toBe('failed');
    expect(data.stage).toBe('error');
    expect(data.totalCommands).toBe(2);
    expect(data.commandStates).toHaveLength(2);
    expect(data.commandStates.map((s: any) => s.commandId)).toEqual(['cmd-1', 'cmd-2']);
  });
});
