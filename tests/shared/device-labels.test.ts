import { describe, expect, it } from 'vitest';
import { DEVICE_KEY_LABELS, DEVICE_LABEL_OPTIONS, PRIMARY_DEVICE_KEYS, formatDeviceLabel } from '../../shared/device-labels';
import { toDeviceKey } from '../../electron/services/checkpoint-core';

describe('设备类型中文显示名', () => {
  it('空值显示通用，未知键原样返回', () => {
    expect(formatDeviceLabel('')).toBe('通用');
    expect(formatDeviceLabel(null)).toBe('通用');
    expect(formatDeviceLabel('custom_key')).toBe('custom_key');
  });

  it('下拉里的中文名都能被导入器反解成同一个内部设备键', () => {
    for (const [key, label] of Object.entries(DEVICE_KEY_LABELS)) {
      expect(toDeviceKey(label), label).toBe(key);
      expect(formatDeviceLabel(key), key).toBe(label);
    }
    expect(toDeviceKey('通用')).toBe('');
  });

  it('模板下拉只含 8 类资产，旧键只留在显示映射里', () => {
    expect(DEVICE_LABEL_OPTIONS).toEqual(['通用', ...PRIMARY_DEVICE_KEYS.map(k => DEVICE_KEY_LABELS[k])]);
    expect(DEVICE_LABEL_OPTIONS).toHaveLength(9);
    expect(DEVICE_LABEL_OPTIONS.join('')).not.toContain('旧键');
  });
});
