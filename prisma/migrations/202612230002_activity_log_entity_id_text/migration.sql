BEGIN;

-- ActivityLog.entity_id là polymorphic: ngoài UUID còn có key cài đặt dạng chữ
-- (vd 'PARKING_FEE_UNIT_PRICE') → đổi uuid sang text để ghi audit không lỗi.
ALTER TABLE "activity_logs" ALTER COLUMN "entity_id" TYPE TEXT USING "entity_id"::text;

COMMIT;
