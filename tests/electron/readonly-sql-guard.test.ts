import { describe, it, expect } from 'vitest';
import { assertReadonlySql } from '../../electron/services/connectors/db.util';

describe('assertReadonlySql · 只读核查语句护栏', () => {
  it('放行含 OFFSET / updated_at / comment 等合法标识符的只读语句', () => {
    // 子串匹配时代这些语句会被 SET / UPDATE / COMMENT 标记误伤，导致分页与列查询直接不可用。
    const safe = [
      'SELECT user, host FROM mysql.user ORDER BY user LIMIT 10 OFFSET 5',
      'SELECT updated_at, create_time FROM audit_log WHERE result = 1',
      'SELECT comment FROM mysql.user',
      "SELECT * FROM t WHERE name LIKE '%update%'",
      'SELECT /* UPDATE 仅注释 */ version()',
      'SHOW VARIABLES LIKE "ssl%"',
      'PRAGMA table_info(users)',
      'WITH c AS (SELECT 1 AS n) SELECT * FROM c',
    ];
    for (const sql of safe) {
      expect(() => assertReadonlySql(sql), sql).not.toThrow();
    }
  });

  it('拦截真实写操作与借只读前缀夹带写操作', () => {
    const dangerous = [
      'DELETE FROM users WHERE id = 1',
      'UPDATE users SET enabled = 0',
      'INSERT INTO users VALUES (1)',
      'DROP TABLE users',
      'SELECT 1; DROP TABLE users',
      'WITH c AS (SELECT 1) DELETE FROM users',
      "SELECT * FROM users INTO OUTFILE '/tmp/x'",
      "COMMENT ON TABLE users IS 'x'",
    ];
    for (const sql of dangerous) {
      expect(() => assertReadonlySql(sql), sql).toThrow(/检测到疑似写操作|仅允许执行只读核查语句/);
    }
  });

  it('保留 EXEC sp_configure 只读例外', () => {
    expect(() => assertReadonlySql("EXEC sp_configure 'show advanced options'")).not.toThrow();
  });
});
