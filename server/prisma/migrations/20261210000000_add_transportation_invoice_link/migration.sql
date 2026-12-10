-- AddColumn invoiceId to Transportation
ALTER TABLE "Transportation" ADD COLUMN "invoiceId" TEXT;

-- AddUniqueConstraint on invoiceId
ALTER TABLE "Transportation" ADD CONSTRAINT "Transportation_invoiceId_key" UNIQUE ("invoiceId");

-- CreateIndex
CREATE INDEX "Transportation_invoiceId_idx" ON "Transportation"("invoiceId");

-- AddForeignKey
ALTER TABLE "Transportation" ADD CONSTRAINT "Transportation_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;
