-- CreateTable
CREATE TABLE "FotoPerfil" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "dados" BYTEA NOT NULL,
    "mimeType" VARCHAR(50) NOT NULL,
    "tamanho" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FotoPerfil_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FotoPerfil_usuarioId_key" ON "FotoPerfil"("usuarioId");

-- CreateIndex
CREATE INDEX "FotoPerfil_usuarioId_idx" ON "FotoPerfil"("usuarioId");

-- AddForeignKey
ALTER TABLE "FotoPerfil" ADD CONSTRAINT "FotoPerfil_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;
