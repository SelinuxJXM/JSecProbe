-- 重大风险隐患两阶段工作流：第一阶段 AI 识别（与清单匹配）单独留痕。
-- 三要素与最终判定仍沿用原列；match_status 为空的历史数据按"尚未识别"处理。
ALTER TABLE major_risk_analysis ADD COLUMN match_status TEXT;
ALTER TABLE major_risk_analysis ADD COLUMN match_reason TEXT;
ALTER TABLE major_risk_analysis ADD COLUMN matched_at TEXT;
