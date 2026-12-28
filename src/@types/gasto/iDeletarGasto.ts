export type EscopoExclusaoRecorrencia = "THIS_ONLY" | "THIS_AND_FUTURE" | "ALL_UNPAID";
export type AcaoMesesFuturosPagos = "PRESERVE" | "DELETE";

export interface iDeletarGastoOpcoes {
  escopoExclusao?: EscopoExclusaoRecorrencia;
  targetCompetencia?: string;
  acaoMesesFuturosPagos?: AcaoMesesFuturosPagos;
  mesesFuturosPagosConfirmados?: string[];
}

export interface MesFuturoPagoInfo {
  competencia: string;
  valor: number;
  dataPagamento: string | null;
}

export interface ContextoExclusaoRecorrencia {
  isRecorrente: boolean;
  targetCompetencia: string;
  mesSelecionadoPago: boolean;
  isCartaoCredito: boolean;
  mesesFuturosPagos: MesFuturoPagoInfo[];
}

export interface TombstoneGastoInput {
  descricao: string;
  tipo: "receita" | "despesa";
  naoCompartilhar: boolean;
  valor: number;
  competencia: Date;
  dataVencimento: Date;
  observacao?: string | null;
  categoriaId: string;
  responsavelId: string;
  cartaoCreditoId?: string | null;
  recorrenciaPaiId?: string | null;
  recorrenciaId?: string | null;
  dataInicioRecorrencia?: Date | null;
  dataFimRecorrencia?: Date | null;
}

export interface ExecutarExclusaoComEscopoInput {
  idsParaExcluir: string[];
  tombstonesParaCriar: TombstoneGastoInput[];
  promoverRaiz?: {
    antigaRaizId: string;
    novaRaizId: string;
    dataInicioRecorrencia?: Date | null;
    dataFimRecorrencia?: Date | null;
  };
  deslocarRaiz?: {
    raizId: string;
    novaCompetencia: Date;
    novaDataVencimento: Date;
    novaFaturaCartaoId: string | null;
  };
  atualizarDataFimSobreviventes?: {
    ids: string[];
    dataFimRecorrencia: Date | null;
  };
  atualizarRecorrencia?: {
    id: string;
    dataFim: Date | null;
    marcarExcluida: boolean;
  };
  faturasParaRecalcular: string[];
}
