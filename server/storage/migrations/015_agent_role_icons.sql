ALTER TABLE task_role_presets ADD COLUMN icon TEXT NOT NULL DEFAULT '';

UPDATE task_role_presets SET icon = 'checklist' WHERE id = '00000000-0000-4000-8000-000000000001' AND icon = '';
UPDATE task_role_presets SET icon = 'architecture' WHERE id = '00000000-0000-4000-8000-000000000002' AND icon = '';
UPDATE task_role_presets SET icon = 'career' WHERE id = '00000000-0000-4000-8000-000000000003' AND icon = '';
