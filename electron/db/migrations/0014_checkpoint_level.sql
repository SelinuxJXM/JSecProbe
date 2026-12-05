-- 测评点知识库：按等保等级区分适用条目
-- 指导书按二级/三级分册或分 sheet，旧库只有 (semantic_key, device_key) 唯一键，
-- 同时导入二级/三级版本会互相覆盖；这里补等级区间并把它纳入唯一键。
ALTER TABLE assessment_checkpoints ADD COLUMN min_level INTEGER NOT NULL DEFAULT 2;
--> statement-breakpoint
ALTER TABLE assessment_checkpoints ADD COLUMN max_level INTEGER NOT NULL DEFAULT 4;
--> statement-breakpoint
DROP INDEX IF EXISTS assessment_checkpoints_semantic_device_unique;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS assessment_checkpoints_semantic_level_unique
  ON assessment_checkpoints(semantic_key, device_key, min_level, max_level);
