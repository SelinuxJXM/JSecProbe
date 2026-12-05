/**
 * 设备键 → 中文显示名。
 * 库内和召回仍使用内部键，界面与导入模板只展示中文。
 * 主表按系统构成前 8 类资产分类定义；旧键只用于兼容历史库记录显示，不再出现在下拉里。
 */
export const DEVICE_KEY_LABELS: Readonly<Record<string, string>> = {
  // 系统构成资产分类（主）
  machine_room: '管理机房',
  network_boundary: '区域边界',
  network_device: '网络设备',
  security_device: '安全设备',
  server_storage: '服务器/存储设备',
  management_platform: '系统管理平台',
  business_app: '业务应用系统',
  terminal: '终端',
  // 历史库里的旧键：仅用于显示，不再给新文件使用
  database: '数据库（旧键）',
  firewall: '防火墙（旧键）',
  router: '路由器（旧键）',
  switch: '交换机（旧键）',
  middleware: '中间件（旧键）',
  linux: 'Linux（旧键）',
  windows: 'Windows（旧键）',
  nginx: 'Nginx（旧键）',
  tomcat: 'Tomcat（旧键）',
  mysql: 'MySQL（旧键）',
  oracle: 'Oracle（旧键）',
  mongodb: 'MongoDB（旧键）',
  cloud: '云平台（旧键）',
  industrial: '工控系统（旧键）',
  mobile: '移动互联（旧键）',
  iot: '物联网（旧键）',
};

/** 主分类键（与系统构成资产分类 id 一致），用于下拉与导入文件。 */
export const PRIMARY_DEVICE_KEYS: readonly string[] = [
  'machine_room', 'network_boundary', 'network_device', 'security_device',
  'server_storage', 'management_platform', 'business_app', 'terminal',
];

/** 导入模板下拉项：中文显示名，导入时由 toDeviceKey 反解回设备键。 */
export const DEVICE_LABEL_OPTIONS: readonly string[] = [
  '通用', ...PRIMARY_DEVICE_KEYS.map(k => DEVICE_KEY_LABELS[k]),
];

/** 空值显示「通用」；未知键原样返回，避免把自定义值吞掉。 */
export function formatDeviceLabel(key?: string | null): string {
  const k = String(key || '').trim();
  if (!k) return '通用';
  return DEVICE_KEY_LABELS[k] || k;
}
