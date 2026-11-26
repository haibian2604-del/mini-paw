ALTER TABLE task_role_presets ADD COLUMN boundary TEXT NOT NULL DEFAULT '';
ALTER TABLE task_role_presets ADD COLUMN skill_ids TEXT NOT NULL DEFAULT '[]';

UPDATE task_role_presets SET skill_ids='["00000000-0000-4000-8000-000000000011"]',
boundary='负责根据确认资料核对验收证据、结论与缺口。职责范围以文档验收为限。' WHERE id='00000000-0000-4000-8000-000000000001';
UPDATE task_role_presets SET skill_ids='["00000000-0000-4000-8000-000000000012"]',
boundary='负责基于确认的仓库资料分析架构、数据流和设计取舍。资料未覆盖的事实标为待验证。' WHERE id='00000000-0000-4000-8000-000000000002';
UPDATE task_role_presets SET skill_ids='["00000000-0000-4000-8000-000000000013"]',
boundary='负责岗位与简历对照、优化和面试准备。建议须基于真实经历。' WHERE id='00000000-0000-4000-8000-000000000003';
