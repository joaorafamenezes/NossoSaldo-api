import { prisma as defaultPrisma } from "../../lib/prisma";
import { createRepositoryError } from "../../errors/httpError";

export interface FotoPerfilArmazenada {
  usuarioId: string;
  dados: Uint8Array;
  mimeType: string;
  tamanho: number;
  updatedAt: Date;
}

export interface FotoPerfilResumo {
  usuarioId: string;
  mimeType: string;
  tamanho: number;
  updatedAt: Date;
}

export class FotoPerfilRepository {
  private readonly prisma;

  constructor(prismaClient = defaultPrisma) {
    this.prisma = prismaClient;
  }

  async buscarPorUsuarioId(usuarioId: string): Promise<FotoPerfilArmazenada | null> {
    try {
      return await this.prisma.fotoPerfil.findUnique({
        where: { usuarioId },
        select: {
          usuarioId: true,
          dados: true,
          mimeType: true,
          tamanho: true,
          updatedAt: true,
        },
      });
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel consultar a foto de perfil.");
    }
  }

  async salvarPorUsuarioId(
    usuarioId: string,
    dados: Buffer,
    mimeType: string,
    tamanho: number,
  ): Promise<FotoPerfilResumo> {
    const bytes = new Uint8Array(dados);
    try {
      return await this.prisma.fotoPerfil.upsert({
        where: { usuarioId },
        create: {
          usuarioId,
          dados: bytes,
          mimeType,
          tamanho,
        },
        update: {
          dados: bytes,
          mimeType,
          tamanho,
        },
        select: {
          usuarioId: true,
          mimeType: true,
          tamanho: true,
          updatedAt: true,
        },
      });
    } catch (error: unknown) {
      const code = typeof error === "object" && error !== null && "code" in error
        ? (error as { code?: unknown }).code
        : undefined;

      // Em duas requisicoes simultaneas na primeira insercao, o banco pode retornar P2002:
      // reexecuta update atomico garantindo exatamente uma imagem completa.
      if (code === "P2002") {
        try {
          return await this.prisma.fotoPerfil.update({
            where: { usuarioId },
            data: {
              dados: bytes,
              mimeType,
              tamanho,
            },
            select: {
              usuarioId: true,
              mimeType: true,
              tamanho: true,
              updatedAt: true,
            },
          });
        } catch (retryError) {
          throw createRepositoryError(retryError, "Nao foi possivel salvar a foto de perfil.");
        }
      }

      throw createRepositoryError(error, "Nao foi possivel salvar a foto de perfil.");
    }
  }

  async excluirPorUsuarioId(usuarioId: string): Promise<void> {
    try {
      await this.prisma.fotoPerfil.deleteMany({
        where: { usuarioId },
      });
    } catch (error) {
      throw createRepositoryError(error, "Nao foi possivel excluir a foto de perfil.");
    }
  }
}

export const fotoPerfilRepository = new FotoPerfilRepository();
