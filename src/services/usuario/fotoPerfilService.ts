import createHttpError from "http-errors";
import { fotoPerfilRepository, FotoPerfilRepository } from "../../repositories/usuario/fotoPerfilRepository";
import { contaConjuntaRepository, PrismaContaConjuntaRepository } from "../../repositories/contaConjunta/contaConjuntaRepository";
import { validarESanitizarFotoPerfil } from "./fotoPerfilValidator";

export interface FotoPerfilStatus {
  possuiFotoPerfil: boolean;
  fotoPerfilAtualizadaEm: Date | null;
  mimeType?: string;
  tamanho?: number;
}

export interface FotoPerfilConteudo {
  dados: Buffer;
  mimeType: string;
  tamanho: number;
  updatedAt: Date;
}

export class FotoPerfilService {
  constructor(
    private readonly fotoRepository: FotoPerfilRepository = fotoPerfilRepository,
    private readonly contaConjuntaRepo: Pick<PrismaContaConjuntaRepository, "listarContaConjuntaPorIds"> = contaConjuntaRepository,
  ) {}

  async salvarFotoPerfil(
    usuarioAutenticadoId: string,
    usuarioAlvoId: string | undefined,
    buffer: Buffer,
  ): Promise<FotoPerfilStatus> {
    if (usuarioAlvoId && usuarioAlvoId !== usuarioAutenticadoId) {
      throw createHttpError(403, "Voce nao tem permissao para alterar a foto de outro usuario.");
    }

    const validada = validarESanitizarFotoPerfil(buffer);
    const salva = await this.fotoRepository.salvarPorUsuarioId(
      usuarioAutenticadoId,
      validada.dados,
      validada.mimeType,
      validada.tamanho,
    );

    return {
      possuiFotoPerfil: true,
      fotoPerfilAtualizadaEm: salva.updatedAt,
      mimeType: salva.mimeType,
      tamanho: salva.tamanho,
    };
  }

  async excluirFotoPerfil(
    usuarioAutenticadoId: string,
    usuarioAlvoId?: string,
  ): Promise<FotoPerfilStatus> {
    if (usuarioAlvoId && usuarioAlvoId !== usuarioAutenticadoId) {
      throw createHttpError(403, "Voce nao tem permissao para excluir a foto de outro usuario.");
    }

    await this.fotoRepository.excluirPorUsuarioId(usuarioAutenticadoId);

    return {
      possuiFotoPerfil: false,
      fotoPerfilAtualizadaEm: null,
    };
  }

  async obterFotoPerfil(
    usuarioAutenticadoId: string,
    usuarioAlvoId?: string,
  ): Promise<FotoPerfilConteudo> {
    const targetId = usuarioAlvoId || usuarioAutenticadoId;

    if (targetId !== usuarioAutenticadoId) {
      const vinculoAtivo = await this.contaConjuntaRepo.listarContaConjuntaPorIds(
        usuarioAutenticadoId,
        targetId,
      );

      if (!vinculoAtivo) {
        throw createHttpError(403, "Voce nao tem permissao para visualizar a foto deste usuario.");
      }
    }

    const foto = await this.fotoRepository.buscarPorUsuarioId(targetId);

    if (!foto) {
      throw createHttpError(404, "Foto de perfil nao encontrada.");
    }

    return {
      dados: Buffer.from(foto.dados),
      mimeType: foto.mimeType,
      tamanho: foto.tamanho,
      updatedAt: foto.updatedAt,
    };
  }
}

export const fotoPerfilService = new FotoPerfilService();
