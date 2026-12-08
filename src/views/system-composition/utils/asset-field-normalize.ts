/**
 * AI 资产识别结果的字段语义纠正，使其与系统构成表格列语义一致。
 *
 * 背景：表格里 sys_doc（系统管理文档）的 os 列显示名是"文档主要内容"，
 * description 列显示名是"备注"。旧提示词让 AI 把"主要内容"填进 description，
 * 结果内容跑到"备注"列、而"文档主要内容"列空着。提示词已改为让 AI 填 os，
 * 这里做导入前的兜底纠正，防止 AI 不遵守模板时仍然错位。
 *
 * 其它类别若后续发现同类错位，可在本函数按 category 扩展。
 */
export function normalizeIdentifiedAsset(a: any): any {
  const out = { ...a };
  if (out.category === 'sys_doc') {
    const os = String(out.os || '').trim();
    const desc = String(out.description || '').trim();
    // 主要内容错填进备注列：os 空而 description 有内容 → 搬到 os，备注清空
    if (!os && desc) {
      out.os = desc;
      out.description = '';
    }
  }
  return out;
}

/**
 * 数据库/中间件 → 所在服务器的字段补齐（低风险兜底）。
 *
 * 背景：AI 有时把数据库、中间件识别成独立资产，并把「所在设备」写进该资产的 os，
 * 而服务器行的「数据库系统及版本」「中间件及版本」仍为空，用户只能手工再填一遍。
 *
 * 本函数只做一件事：当资产（含 management_platform 系统管理平台）的 os 即"所在设备名称"
 * 与某台 server_storage 的 name 完全一致时，把"资产名称+版本"补进服务器的空字段。
 * 系统管理平台行的 os/version 与服务器行的 dbSystem/middleware 是同一事实的两个视角，
 * 此处做交叉填写，使两处一致，用户不必再手工补一遍。约束：
 * - 只填 server_storage，绝不触碰 crypto_product（同字段在密码产品里是证书编号/密码算法）；
 * - 只填空字段，不覆盖 AI 或用户已填内容；
 * - 名称已含版本时不重复拼接（如 name="Oracle 11g 数据库"且 version="11g"）；
 * - 不删除、不改写来源资产，用户可在预览里自行取舍；
 * - 不修改入参数组，返回新数组。
 *
 * 关键词故意只收明确的数据库产品名与中间件产品名，歧义词（如 Redis/MongoDB）
 * 不参与，宁可少补也不误填。
 */
const DB_KEYWORD_RE = /(oracle|mysql|mariadb|postgresql|postgres|sql\s*server|sqlserver|达梦|dameng|kingbase|人大金仓|opengauss|db2)/i;
const MW_KEYWORD_RE = /(nginx|tomcat|apache|weblogic|websphere|jboss|wildfly|kafka|rabbitmq|activemq|iis)/i;

export interface HostedComponentLinkResult {
  assets: any[];
  dbLinked: number;
  middlewareLinked: number;
}

export function linkHostedComponents(input: any[]): HostedComponentLinkResult {
  const assets = (input || []).map(a => ({ ...a }));
  const hostByName = new Map<string, any>();
  for (const h of assets) {
    if (!h || h.category !== 'server_storage') continue;
    const key = String(h.name || '').trim();
    if (key && !hostByName.has(key)) hostByName.set(key, h);
  }
  if (hostByName.size === 0) return { assets, dbLinked: 0, middlewareLinked: 0 };

  let dbLinked = 0;
  let middlewareLinked = 0;
  for (const a of assets) {
    const hostName = String(a?.os || '').trim();
    if (!hostName) continue;
    const host = hostByName.get(hostName);
    // 命中自身时跳过：服务器行的 os 是操作系统，不是「所在设备」
    if (!host || host === a) continue;
    const name = String(a.name || '').trim();
    if (!name) continue;
    const version = String(a.version || '').trim();
    // "数据库系统及版本"/"中间件及版本"要带版本；名称已含版本时不重复拼接
    const labeled = version && !name.includes(version) ? `${name} ${version}` : name;
    if (!String(host.dbSystem || '').trim() && DB_KEYWORD_RE.test(name)) {
      host.dbSystem = labeled;
      dbLinked += 1;
    }
    if (!String(host.middleware || '').trim() && MW_KEYWORD_RE.test(name)) {
      host.middleware = labeled;
      middlewareLinked += 1;
    }
  }
  return { assets, dbLinked, middlewareLinked };
}
