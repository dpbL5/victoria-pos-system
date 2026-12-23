BEGIN;

ALTER TABLE "memberships" ADD COLUMN "has_locker" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "memberships_has_locker_status_expires_at_idx" ON "memberships"("has_locker", "status", "expires_at");

CREATE TABLE "membership_holds" (
  "id" TEXT NOT NULL,
  "membership_id" TEXT NOT NULL,
  "customer_id" TEXT NOT NULL,
  "months" INTEGER NOT NULL,
  "fee_per_month" DECIMAL(12,0) NOT NULL,
  "total_fee" DECIMAL(12,0) NOT NULL,
  "started_at" TIMESTAMP(3) NOT NULL,
  "resume_at" TIMESTAMP(3) NOT NULL,
  "original_expires_at" TIMESTAMP(3) NOT NULL,
  "extended_expires_at" TIMESTAMP(3) NOT NULL,
  "cancelled_at" TIMESTAMP(3),
  "cancelled_by" TEXT,
  "cancelled_expires_at" TIMESTAMP(3),
  "invoice_id" TEXT,
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "membership_holds_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "membership_holds_membership_id_key" ON "membership_holds"("membership_id");
CREATE INDEX "membership_holds_customer_id_idx" ON "membership_holds"("customer_id");

ALTER TABLE "membership_holds"
  ADD CONSTRAINT "membership_holds_membership_id_fkey"
  FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "membership_holds"
  ADD CONSTRAINT "membership_holds_customer_id_fkey"
  FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
