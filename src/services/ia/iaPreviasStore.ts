import crypto from "crypto";
import createHttpError from "http-errors";

export type TipoAcaoIa =
  | "criar_gasto"
  | "criar_recorrencia"
  | "alterar_gasto"
  | "pagar_gasto"
  | "desfazer_pagamento_gasto"
  | "excluir_gasto"
  | "pagar_parcela"
  | "reabrir_parcela"
  | "pagar_fatura_cartao"
  | "reabrir_fatura_cartao";

export type IaPreviaStatus =
  | "pendente"
  | "em_execucao"
  | "confirmada"
  | "cancelada"
  | "invalidada"
  | "falhou";

export interface IaPreviaResumo {
  id: string;
  tipoAcao: TipoAcaoIa;
  titulo: string;
  acaoLabel: string;
  descricao: string;
  valor?: number | null;
  valorAnterior?: number | null;
  data?: string | null;
  competencia?: string | null;
  escopo?: string | null;
  escopoLabel?: string | null;
  compartilhado?: boolean | null;
  cartao?: string | null;
  titularCartao?: string | null;
  ehCartaoParceiro?: boolean;
  categoria?: string | null;
  categoriaPadraoGeral?: boolean;
  avisoCategoriaPadrao?: string | null;
  status: Exclude<IaPreviaStatus, "em_execucao">;
  criadaEm: string;
}

export interface IaPreviaInterna {
  id: string;
  usuarioId: string;
  tipoAcao: TipoAcaoIa;
  resumo: IaPreviaResumo;
  payload: Record<string, any>;
  snapshot?: Record<string, any> | null;
  status: IaPreviaStatus;
  criadaEm: Date;
  expiraEm: Date;
}

export interface IaAuditoriaRegistro {
  id: string;
  usuarioId: string;
  acao: TipoAcaoIa;
  entidade: "gasto" | "parcela" | "recorrencia" | "fatura";
  registroId: string | null;
  previaId: string;
  executadaEm: string;
}

const DEFAULT_TTL_MS = 15 * 60 * 1000;

export class IaPreviasStore {
  private readonly items = new Map<string, IaPreviaInterna>();

  constructor(private readonly ttlMs: number = DEFAULT_TTL_MS) {}

  criarRascunho(params: {
    usuarioId: string;
    tipoAcao: TipoAcaoIa;
    resumo: Omit<IaPreviaResumo, "id" | "status" | "criadaEm">;
    payload: Record<string, any>;
    snapshot?: Record<string, any> | null;
  }): IaPreviaInterna {
    const id = crypto.randomUUID();
    const agora = new Date();
    const resumoCompleto: IaPreviaResumo = {
      ...params.resumo,
      id,
      status: "pendente",
      criadaEm: agora.toISOString(),
    };

    return {
      id,
      usuarioId: params.usuarioId,
      tipoAcao: params.tipoAcao,
      resumo: resumoCompleto,
      payload: params.payload,
      snapshot: params.snapshot ?? null,
      status: "pendente",
      criadaEm: agora,
      expiraEm: new Date(agora.getTime() + this.ttlMs),
    };
  }

  registrarVarias(previas: IaPreviaInterna[]) {
    this.limparExpiradas();
    for (const previa of previas) {
      this.items.set(previa.id, previa);
    }
  }

  possuiPendentes(usuarioId: string): boolean {
    this.limparExpiradas();
    for (const item of this.items.values()) {
      if (item.usuarioId === usuarioId && item.status === "pendente") {
        return true;
      }
    }
    return false;
  }

  reservarParaConfirmacao(previaId: string, usuarioId: string): IaPreviaInterna {
    this.limparExpiradas();
    const item = this.items.get(previaId);
    if (!item || item.usuarioId !== usuarioId) {
      throw createHttpError(404, "Previa de acao nao encontrada: ela expirou ou nao esta mais disponivel. Por favor, solicite uma nova previa no chat.");
    }
    if (item.status !== "pendente") {
      throw createHttpError(409, "Esta previa ja foi processada e nao pode ser confirmada novamente.");
    }
    item.status = "em_execucao";
    return item;
  }

  cancelar(previaId: string, usuarioId: string): IaPreviaInterna {
    this.limparExpiradas();
    const item = this.items.get(previaId);
    if (!item || item.usuarioId !== usuarioId) {
      throw createHttpError(404, "Previa de acao nao encontrada: ela expirou ou nao esta mais disponivel. Nenhum dado foi alterado; se precisar, solicite uma nova previa no chat.");
    }
    if (item.status !== "pendente") {
      throw createHttpError(409, "Esta previa ja foi processada e nao pode ser cancelada.");
    }
    item.status = "cancelada";
    item.resumo = { ...item.resumo, status: "cancelada" };
    return item;
  }

  finalizarStatus(previaId: string, status: Exclude<IaPreviaStatus, "pendente" | "em_execucao">): IaPreviaResumo | null {
    const item = this.items.get(previaId);
    if (!item) return null;
    item.status = status;
    item.resumo = { ...item.resumo, status };
    return item.resumo;
  }

  limparExpiradas() {
    const agora = Date.now();
    for (const [id, item] of this.items.entries()) {
      if (item.status === "pendente" && item.expiraEm.getTime() <= agora) {
        this.items.delete(id);
      }
    }
  }
}

export class IaAuditoriaRepository {
  private readonly registros: IaAuditoriaRegistro[] = [];

  async registrar(input: Omit<IaAuditoriaRegistro, "id" | "executadaEm"> & { executadaEm?: Date }): Promise<IaAuditoriaRegistro> {
    const registro: IaAuditoriaRegistro = {
      id: crypto.randomUUID(),
      usuarioId: input.usuarioId,
      acao: input.acao,
      entidade: input.entidade,
      registroId: input.registroId ?? null,
      previaId: input.previaId,
      executadaEm: (input.executadaEm ?? new Date()).toISOString(),
    };
    this.registros.push(registro);
    return registro;
  }

  async listarPorUsuarioId(usuarioId: string): Promise<IaAuditoriaRegistro[]> {
    return this.registros.filter((r) => r.usuarioId === usuarioId);
  }
}

export const iaPreviasStore = new IaPreviasStore();
export const iaAuditoriaRepository = new IaAuditoriaRepository();
