-- CreateTable
CREATE TABLE "IaConsultaLimite" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "consultadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IaConsultaLimite_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "IaConsultaLimite_usuarioId_consultadoEm_idx" ON "IaConsultaLimite"("usuarioId", "consultadoEm");

-- AddForeignKey
ALTER TABLE "IaConsultaLimite" ADD CONSTRAINT "IaConsultaLimite_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;
