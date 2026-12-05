-- 测评点知识库字段调整：新增「判断标准」「标准类型」两列
-- 「判断标准」（judgment_criteria）注入 AI 提示词辅助符合性判定；
-- 「标准类型」（standard_type）标注安全通用要求/安全扩展要求。
-- 原「要求解读」(interpretation) 与「标准条款号」(catalog_no) 已停止读写，
-- SQLite 不支持安全删列，物理列保留但不进入任何查询与界面，避免旧库损坏。
ALTER TABLE assessment_checkpoints ADD COLUMN judgment_criteria TEXT;
ALTER TABLE assessment_checkpoints ADD COLUMN standard_type TEXT;
