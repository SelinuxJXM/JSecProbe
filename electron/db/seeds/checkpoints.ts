/**
 * 测评点知识库内置种子（从 S2A2G2 / S3A3G3 现场测评记录表提取，共 783 条）。
 *
 * 数据文件由真实导入器（toDomainKey/toDeviceKey/parseLevelRange/buildSemanticKey/
 * splitCheckpoints）转换生成，字段与 assessment_checkpoints 表一一对应，
 * 避免打包 xlsx 后在运行时依赖 ExcelJS 解析。
 *
 * 种子只在 system_settings.checkpoint_seed_version 低于当前版本时补种，
 * 且按唯一键（语义键+设备+等级）只插缺失项，不覆盖用户手改/导入的数据。
 */
import seedRaw from './checkpoints.seed.json?raw';

/** 种子版本：内容变更（新增/修订条目）时 +1，触发一次补种 */
export const CHECKPOINT_SEED_VERSION = 1;

export interface CheckpointSeedItem {
  domain: string;
  controlPoint: string;
  requirement: string;
  checkpoints: string[];
  judgmentCriteria: string | null;
  standardType: string | null;
  resultTemplate: string | null;
  deviceKey: string;
  semanticKey: string;
  minLevel: number;
  maxLevel: number;
  source: string;
}

interface SeedFile {
  source: string;
  version: number;
  count: number;
  items: CheckpointSeedItem[];
}

let cached: CheckpointSeedItem[] | null = null;

/** 读取种子条目（惰性解析，进程内缓存） */
export function getCheckpointSeeds(): CheckpointSeedItem[] {
  if (!cached) {
    const data = JSON.parse(seedRaw) as SeedFile;
    cached = Array.isArray(data.items) ? data.items : [];
  }
  return cached;
}
