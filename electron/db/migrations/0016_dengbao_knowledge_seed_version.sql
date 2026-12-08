-- 等保大模型测评知识种子版本：0=未入驻，>0=已入驻对应版本。
-- 用户导入或清空知识库后版本号不回滚，不会被内置内容反复覆盖。
ALTER TABLE system_settings ADD COLUMN dengbao_knowledge_seed_version INTEGER NOT NULL DEFAULT 0;
