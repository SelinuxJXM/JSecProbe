/**
 * 测评点知识库内置种子门禁：数据完整性 + 与落库口径一致 + 启动接线不漂移。
 * seed 模块用 ?raw 导入 JSON，vitest(node) 不认识该后缀；按项目惯例 mock 成文本读取。
 */
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

vi.mock('./checkpoints.seed.json?raw', () => {
  const p = path.resolve(__dirname, '../../electron/db/seeds/checkpoints.seed.json');
  return { default: fs.readFileSync(p, 'utf-8') };
});

function read(relativePath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');
}

describe('测评点知识库内置种子', () => {
  it('783 条，二三级各 368 / 415', async () => {
    const { getCheckpointSeeds, CHECKPOINT_SEED_VERSION } = await import('../../electron/db/seeds/checkpoints');
    const seeds = getCheckpointSeeds();
    expect(seeds).toHaveLength(783);
    expect(CHECKPOINT_SEED_VERSION).toBe(1);
    expect(seeds.filter(s => s.minLevel === 2 && s.maxLevel === 2)).toHaveLength(368);
    expect(seeds.filter(s => s.minLevel === 3 && s.maxLevel === 3)).toHaveLength(415);
  });

  it('每条字段完整、设备键合法、唯一键无重复', async () => {
    const { getCheckpointSeeds } = await import('../../electron/db/seeds/checkpoints');
    const seeds = getCheckpointSeeds();
    const validDevices = new Set([
      '', 'machine_room', 'network_boundary', 'network_device', 'security_device',
      'server_storage', 'management_platform', 'business_app', 'terminal',
    ]);
    const keys = new Set<string>();
    for (const s of seeds) {
      expect(s.requirement).toBeTruthy();
      expect(Array.isArray(s.checkpoints) && s.checkpoints.length > 0).toBe(true);
      expect(s.checkpoints.every(p => typeof p === 'string' && p.trim().length > 0)).toBe(true);
      expect(s.semanticKey).toMatch(/^[^|]+\|\|/);
      expect(validDevices.has(s.deviceKey)).toBe(true);
      expect(s.minLevel).toBeGreaterThanOrEqual(2);
      expect(s.maxLevel).toBeLessThanOrEqual(4);
      expect(s.minLevel).toBeLessThanOrEqual(s.maxLevel);
      const key = [s.semanticKey, s.deviceKey, s.minLevel, s.maxLevel].join('\u0001');
      expect(keys.has(key)).toBe(false);
      keys.add(key);
    }
  });

  it('语义键与导入器口径一致（安全层面+控制点+归一化控制项）', async () => {
    const { getCheckpointSeeds } = await import('../../electron/db/seeds/checkpoints');
    const { buildSemanticKey } = await import('../../electron/services/checkpoint-core');
    const seeds = getCheckpointSeeds();
    for (const s of [seeds[0], seeds[100], seeds[400], seeds[782]]) {
      expect(s.semanticKey).toBe(buildSemanticKey(s.domain, s.controlPoint, s.requirement));
    }
  });

  it('启动接线、版本列与迁移文件齐全', () => {
    const db = read('electron/db/index.ts');
    const schema = read('electron/db/schema.ts');
    expect(db).toContain('await initCheckpointSeeds()');
    expect(db).toContain("import('./seeds/checkpoints')");
    expect(db).toContain("addColumnIfMissing('system_settings', 'checkpoint_seed_version'");
    expect(schema).toContain('checkpointSeedVersion: integer(\'checkpoint_seed_version\')');
    expect(fs.existsSync(path.resolve(process.cwd(), 'electron/db/migrations/0015_checkpoint_seed_version.sql'))).toBe(true);
    const journal = JSON.parse(read('electron/db/migrations/meta/_journal.json'));
    expect(journal.entries.some((e: any) => e.tag === '0015_checkpoint_seed_version')).toBe(true);
  });
});
