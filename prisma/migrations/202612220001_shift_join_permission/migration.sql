BEGIN;

-- Cấp bù quyền tham gia ca cho các role đang có quyền mở ca,
-- giữ nguyên hành vi hiện tại sau khi tách shifts.join khỏi shifts.open.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT "role_id", 'shifts.join'
FROM "role_permissions"
WHERE "permission" = 'shifts.open'
ON CONFLICT ("role_id", "permission") DO NOTHING;

COMMIT;
