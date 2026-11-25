ALTER TABLE task_role_presets ADD COLUMN tag TEXT NOT NULL DEFAULT '';
ALTER TABLE task_role_presets ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1));
CREATE UNIQUE INDEX task_role_single_default ON task_role_presets(is_default) WHERE is_default = 1;

INSERT OR IGNORE INTO task_role_presets (id,name,instructions,created_at,updated_at,tag) VALUES
('00000000-0000-4000-8000-000000000001','文档验收助手','逐条对照验收标准与资料证据，列明通过、缺口与待验证项。引用出处，避免推测。',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,'文档验收'),
('00000000-0000-4000-8000-000000000002','架构分析助手','梳理系统边界、组件职责、数据流和设计取舍。明确证据来源、假设与待验证项。',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,'架构分析'),
('00000000-0000-4000-8000-000000000003','求职辅导助手','将岗位要求与简历证据逐条对应，提出可核实的优化建议，不虚构经历或成果。',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,'求职辅导');
