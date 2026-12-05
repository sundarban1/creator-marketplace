-- Keep reports (and their evidence) when the reporter deletes their account:
-- reporterId becomes nullable and the FK switches from CASCADE to SET NULL.
ALTER TABLE "reports" ALTER COLUMN "reporterId" DROP NOT NULL;

ALTER TABLE "reports" DROP CONSTRAINT "reports_reporterId_fkey";
ALTER TABLE "reports" ADD CONSTRAINT "reports_reporterId_fkey"
  FOREIGN KEY ("reporterId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
