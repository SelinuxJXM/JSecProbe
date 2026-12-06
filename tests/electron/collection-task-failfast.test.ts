/**
 * 采集任务「连接配置缺失」失败快路径测试
 *
 * 为什么值得测：runCollectionTask 在 connectionProfiles 查不到配置时直接标库 failed 就 return，
 * 但前端任务卡片只靠 collection:progress 的终态事件推进状态、触发结果加载，且没有定时轮询兜底。
 * 若这一分支不发事件，卡片会永久停在「排队等待调度…」，用户既看不到失败、也加载不出结果。
 * 这里断言该分支必须：①推 failed 终态事件；②事件带命令明细（含命令原文）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({
  getDbMock: vi.fn(),
  sendMock: vi.fn(),
  selectCount: 0,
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

vi.mock('../../electron/services/connectors/factory', () => ({
  createConnector: vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn(), execute: vi.fn(), testConnection: vi.fn() })),
}));

vi.mock('../../electron/services/connectors/connector', () => ({
  CommandTimeoutError: class CommandTimeoutError extends Error {},
}));

import { runCollectionTask } from '../../electron/services/collection.service';

const TASK_ID = 'task-1';
const COMMANDS = [
  { id: 'cmd-1', command: 'show running-config' },
  { id: 'cmd-2', command: 'show version' },
];
const PARAMS = {
  projectId: 'proj-1',
  assetId: 'asset-1',
  connectionId: 'conn-deleted',
  commandIds: COMMANDS.map((c) => c.id),
};

/**
 * 构造链式 db：
 * - collectionTasks 查询（存在、pending）→ [taskRow]
 * - connectionProfiles 查询 → []（配置已删除）
 * - knowledgeCommands 查询 → 命令原文
 * - update 链 → 空结果
 */
function mockDbWithMissingProfile() {
  return {
    select: () => ({
      from: (table: any) => {
        const tableName = String(table?.[Symbol.for('drizzle:Name')] || table?.name || '');
        // 依据调用顺序区分：先查任务，再查连接配置；命令查询在 update 之后。
        // 用可累积的调用序号比依赖表名更稳（drizzle 表对象的字段名在不同版本有差异）。
        const n = state.selectCount++;
        const rowsOf = () => {
          if (n === 0) return [{ id: TASK_ID, status: 'pending' }]; // collectionTasks
          if (n === 1) return [];                                   // connectionProfiles：已删除
          if (n === 2) return COMMANDS;                             // knowledgeCommands
          return [];
        };
        return {
          where: () => {
            // 同时支持两种调用形态：
            //  - .where().limit(1)（任务/配置查询）
            //  - await .where(...)（knowledgeCommands 直接 await，需 thenable）
            const q: any = {
              limit: async () => rowsOf(),
              all: async () => rowsOf(),
            };
            q.then = (resolve: any, reject: any) => Promise.resolve(rowsOf()).then(resolve, reject);
            return q;
          },
        };
      },
    }),
    update: () => ({
      set: () => ({
        where: async () => ({ rowsAffected: 1 }),
      }),
    }),
  };
}

describe('runCollectionTask：连接配置缺失的失败快路径', () => {
  beforeEach(() => {
    state.getDbMock.mockReset();
    state.sendMock.mockReset();
    state.selectCount = 0;
    state.getDbMock.mockImplementation(() => mockDbWithMissingProfile());
  });

  it('配置缺失时推送 failed 终态事件，且事件带命令明细（含命令原文）', async () => {
    await runCollectionTask(TASK_ID, PARAMS, { send: state.sendMock } as any);

    expect(state.sendMock).toHaveBeenCalledTimes(1);
    const [channel, data] = state.sendMock.mock.calls[0];
    expect(channel).toBe('collection:progress');
    expect(data.taskId).toBe(TASK_ID);
    expect(data.status).toBe('failed');
    expect(data.stage).toBe('error');
    expect(data.totalCommands).toBe(2);
    expect(data.commandStates).toEqual([
      { commandId: 'cmd-1', command: 'show running-config', status: 'pending' },
      { commandId: 'cmd-2', command: 'show version', status: 'pending' },
    ]);
  });
});
