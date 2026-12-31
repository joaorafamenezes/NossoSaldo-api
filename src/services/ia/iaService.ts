import createHttpError from "http-errors";
import { gastoRepository } from "../../repositories/gasto/gastoRepository";
import { LlmProviderPort } from "../../ports/outbound/llmProviderPort";
import { OpenAiProvider, sanitizarPrimeiroNome } from "../../adapters/outbound/openai/openAiProvider";
import { usuarioRepository } from "../../repositories/usuario/usuarioRepository";
import { controleConcorrenciaIa, MENSAGEM_CONSULTA_EM_ANDAMENTO } from "./iaConcorrencia";
import { IaConfiguracaoRepositoryPort } from "../../ports/outbound/iaConfiguracaoRepositoryPort";
import { iaConfiguracaoRepository } from "../../repositories/ia/iaConfiguracaoRepository";
import { iaConversaRepository } from "../../repositories/ia/iaConversaRepository";
import { IaConversaRepositoryPort } from "../../ports/outbound/iaConversaRepositoryPort";
import { SecretCipher, secretCipher } from "../../adapters/outbound/secrets/secretCipher";
import { gastoService as defaultGastoService } from "../gasto/gastoService";
import { categoriaService as defaultCategoriaService } from "../categoria/categoriaService";
import { cartaoCreditoService as defaultCartaoCreditoService } from "../cartaoCredito/cartaoCreditoService";
import { faturaCartaoService as defaultFaturaCartaoService } from "../faturaCartao/faturaCartaoService";
import { relatorioService as defaultRelatorioService } from "../relatorio/relatorioService";
import { insightsService as defaultInsightsService } from "../insights/insightsService";
import { recorrenciaService as defaultRecorrenciaService } from "../recorrencia/recorrenciaService";
import { contaConjuntaService as defaultContaConjuntaService } from "../contaConjunta/contaConjuntaService";
import {
  getDirectGuardrailResponse,
  isTextualConfirmationMessage,
  parseArguments,
  validarProvedorEModelo,
  validateQuestionScope,
} from "./iaGuardrails";
import { financialTools } from "./iaTools";
import {
  IaAuditoriaRepository,
  iaAuditoriaRepository,
  IaPreviaInterna,
  IaPreviaResumo,
  IaPreviasStore,
  iaPreviasStore,
} from "./iaPreviasStore";

type GastoRepository = Pick<typeof gastoRepository, "listarGastosPorResponsavelId"> & {
  buscarGastoPorId?: (id: string) => Promise<any>;
};

type GastoResolucao =
  | { status: "ok"; gasto: any }
  | { status: "nao_encontrado" }
  | { status: "outro_usuario" }
  | { status: "ambiguo"; opcoes: Array<{ id: string; descricao: string; valor: number; dataVencimento: any; status: string }> };

type ParcelaResolucao =
  | { status: "ok"; gasto: any; parcela: any }
  | { status: "nao_encontrado" }
  | { status: "outro_usuario" }
  | { status: "ambiguo"; opcoes: Array<{ parcelaId: string; gastoId: string; descricao: string; numeroParcela: number; competencia: string | null; valor: number; status: string }> };

type FaturaResolucao =
  | { status: "ok"; fatura: any; ehCartaoParceiro: boolean; titularNome: string | null }
  | { status: "nao_encontrado" }
  | { status: "cartao_nao_encontrado"; cartao: string }
  | { status: "ambiguo"; opcoes: Array<{ id: string; cartao: string; titular: string | null; competencia: string | null; valorTotal: number; status: string }> };

const ESCOPO_LABELS: Record<string, string> = {
  THIS_ONLY: "Somente este mes",
  THIS_AND_FUTURE: "Deste mes em diante",
  ALL_SERIES: "Toda a serie",
  ALL_UNPAID: "Todas as vigencias nao pagas",
};

function serializeGasto(gasto: any) {
  const categoria = gasto.categoriaDescricao ?? gasto.categoria?.descricao ?? null;
  const cartaoCredito = gasto.cartaoCreditoDescricao ?? gasto.cartaoCredito?.descricao ?? null;
  const responsavel = gasto.responsavelNome ?? gasto.responsavel?.nome ?? null;
  const responsavelId = gasto.responsavelId ?? null;
  const faturaCartao = {
    competencia: gasto.faturaCartaoCompetencia ?? null,
    status: gasto.faturaCartaoStatus ?? null,
  };

  if (Array.isArray(gasto.lancamentosBase) && gasto.lancamentosBase.length > 0) {
    return gasto.lancamentosBase.map((parcela: any) => ({
      id: parcela.id,
      gastoId: gasto.id,
      descricao: `${gasto.descricao} - parcela ${parcela.numeroParcela}/${gasto.numeroParcelas}`,
      tipo: gasto.tipo,
      status: parcela.status,
      origemLancamento: gasto.origemLancamento ?? "parcelado",
      valor: Number(parcela.valorParcela),
      competencia: parcela.competencia,
      dataVencimento: parcela.dataVencimentoParcela,
      dataPagamento: parcela.dataPagamentoParcela ?? null,
      categoriaId: gasto.categoriaId ?? null,
      categoria,
      responsavel,
      responsavelId,
      cartaoCredito,
      observacao: gasto.observacao ?? null,
      isVirtual: false,
      faturaCartao: {
        competencia: parcela.faturaCartaoCompetencia ?? faturaCartao.competencia,
        status: parcela.faturaCartaoStatus ?? faturaCartao.status,
      },
    }));
  }

  return [{
    id: gasto.id,
    gastoId: gasto.id,
    descricao: gasto.descricao,
    tipo: gasto.tipo,
    status: gasto.status,
    origemLancamento: gasto.origemLancamento ?? "unico",
    valor: Number(gasto.valor),
    competencia: gasto.competencia,
    dataVencimento: gasto.dataVencimento,
    dataPagamento: gasto.dataPagamento ?? null,
    categoriaId: gasto.categoriaId ?? null,
    categoria,
    responsavel,
    responsavelId,
    cartaoCredito,
    observacao: gasto.observacao ?? null,
    isVirtual: Boolean(gasto.isVirtual),
    recorrenciaId: gasto.recorrenciaId ?? null,
    recorrenciaPaiId: gasto.recorrenciaPaiId ?? null,
    faturaCartao,
  }];
}

function dateOnly(value: unknown): string | null {
  if (!value) return null;
  const date = new Date(value as string | Date);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

function competenciaKey(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === "string" && /^\d{4}-\d{2}$/.test(value)) return value;
  const d = new Date(value as string | Date);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function filterRecords(records: any[], args: Record<string, any>) {
  return records.filter((record) => {
    const dueDate = dateOnly(record.dataVencimento);
    if (args.de && (!dueDate || dueDate < args.de)) return false;
    if (args.ate && (!dueDate || dueDate > args.ate)) return false;
    if (args.status && record.status !== args.status) return false;
    if (args.tipo && record.tipo !== args.tipo) return false;
    if (args.cartao && !String(record.cartaoCredito ?? "").toLocaleLowerCase("pt-BR").includes(String(args.cartao).toLocaleLowerCase("pt-BR"))) return false;
    if (args.responsavel && !String(record.responsavel ?? "").toLocaleLowerCase("pt-BR").includes(String(args.responsavel).toLocaleLowerCase("pt-BR"))) return false;
    return true;
  });
}

function isGastoRecorrente(gasto: any): boolean {
  if (!gasto) return false;
  return Boolean(
    gasto.origemLancamento === "recorrente"
    || gasto.recorrenciaId
    || gasto.recorrenciaPaiId
    || gasto.isVirtual
    || String(gasto.id ?? "").startsWith("virtual-"),
  );
}

function filtrarExtratoPrivado(extrato: any, usuarioId: string) {
  if (!extrato || typeof extrato !== "object") return extrato;
  const filtrado = { ...extrato };

  if (Array.isArray(extrato.itens)) {
    filtrado.itens = extrato.itens.filter((item: any) => {
      if (item.responsavelId && item.responsavelId !== usuarioId && item.naoCompartilhar === true) {
        return false;
      }
      return true;
    });
    filtrado.totalItens = filtrado.itens.length;
  }

  if (Array.isArray(extrato.gastos)) {
    filtrado.gastos = extrato.gastos.filter((item: any) => {
      if (item.responsavelId && item.responsavelId !== usuarioId && item.naoCompartilhar === true) {
        return false;
      }
      return true;
    });
  }

  return filtrado;
}

function criarSnapshotGasto(gasto: any) {
  return {
    id: gasto.id,
    descricao: gasto.descricao ?? null,
    valor: Number(gasto.valor ?? 0),
    status: gasto.status ?? null,
    dataVencimento: dateOnly(gasto.dataVencimento),
    dataPagamento: dateOnly(gasto.dataPagamento),
    categoriaId: gasto.categoriaId ?? null,
    updatedAt: gasto.updatedAt ? String(gasto.updatedAt) : null,
  };
}

function snapshotGastoMudou(antes: Record<string, any> | null | undefined, atual: any): boolean {
  if (!antes || !atual) return false;
  const depois = criarSnapshotGasto(atual);
  return (
    antes.descricao !== depois.descricao
    || antes.valor !== depois.valor
    || antes.status !== depois.status
    || antes.dataVencimento !== depois.dataVencimento
    || antes.dataPagamento !== depois.dataPagamento
    || antes.categoriaId !== depois.categoriaId
    || (antes.updatedAt && depois.updatedAt && antes.updatedAt !== depois.updatedAt)
  );
}

function criarSnapshotParcela(parcela: any) {
  return {
    id: parcela.id,
    status: parcela.status ?? null,
    valorParcela: Number(parcela.valorParcela ?? 0),
    dataPagamentoParcela: dateOnly(parcela.dataPagamentoParcela),
    updatedAt: parcela.updatedAt ? String(parcela.updatedAt) : null,
  };
}

function snapshotParcelaMudou(antes: Record<string, any> | null | undefined, atual: any): boolean {
  if (!antes || !atual) return false;
  const depois = criarSnapshotParcela(atual);
  return (
    antes.status !== depois.status
    || antes.valorParcela !== depois.valorParcela
    || antes.dataPagamentoParcela !== depois.dataPagamentoParcela
    || (antes.updatedAt && depois.updatedAt && antes.updatedAt !== depois.updatedAt)
  );
}

function criarSnapshotFatura(fatura: any) {
  return {
    id: fatura.id,
    status: fatura.status ?? null,
    valorTotal: Number(fatura.valorTotal ?? 0),
    dataPagamento: dateOnly(fatura.dataPagamento),
    updatedAt: fatura.updatedAt ? String(fatura.updatedAt) : null,
    cartaoCreditoId: fatura.cartaoCreditoId ?? fatura.cartaoCredito?.id ?? null,
    cartaoDescricao: fatura.cartaoCredito?.descricao ?? null,
    cartaoUsuarioId: fatura.cartaoCredito?.usuarioId ?? fatura.cartaoCredito?.responsavelId ?? fatura.usuarioId ?? null,
    cartaoUsuarioNome: fatura.cartaoCredito?.usuario?.nome ?? null,
  };
}

function snapshotFaturaMudou(antes: Record<string, any> | null | undefined, atual: any): boolean {
  if (!antes || !atual) return false;
  const depois = criarSnapshotFatura(atual);
  return (
    antes.status !== depois.status
    || antes.valorTotal !== depois.valorTotal
    || antes.dataPagamento !== depois.dataPagamento
    || (antes.updatedAt && depois.updatedAt && antes.updatedAt !== depois.updatedAt)
    || ["cartaoCreditoId", "cartaoDescricao", "cartaoUsuarioId", "cartaoUsuarioNome"].some(
      (campo) => antes[campo] != null && antes[campo] !== (depois as Record<string, any>)[campo],
    )
  );
}

export class IaService {
  private readonly usaGastoServiceParaListagem: boolean;

  constructor(
    private readonly gastos: GastoRepository = gastoRepository,
    private readonly providerFactory: (apiKey: string, model: string) => LlmProviderPort = (apiKey, model) => new OpenAiProvider(apiKey, model),
    private readonly configuracoes: IaConfiguracaoRepositoryPort = iaConfiguracaoRepository,
    private readonly cipher: SecretCipher = secretCipher,
    private readonly conversas: IaConversaRepositoryPort = iaConversaRepository,
    private readonly gastoServ: typeof defaultGastoService = defaultGastoService,
    private readonly categoriaServ: typeof defaultCategoriaService = defaultCategoriaService,
    private readonly cartaoServ: typeof defaultCartaoCreditoService = defaultCartaoCreditoService,
    private readonly faturaServ: typeof defaultFaturaCartaoService = defaultFaturaCartaoService,
    private readonly relatorioServ: typeof defaultRelatorioService = defaultRelatorioService,
    private readonly insightsServ: typeof defaultInsightsService = defaultInsightsService,
    private readonly recorrenciaServ: typeof defaultRecorrenciaService = defaultRecorrenciaService,
    private readonly contaConjuntaServ: typeof defaultContaConjuntaService = defaultContaConjuntaService,
    private readonly previas: IaPreviasStore = iaPreviasStore,
    private readonly auditoria: IaAuditoriaRepository = iaAuditoriaRepository,
    private readonly usuarios: Pick<typeof usuarioRepository, "listarUsuarioPorId"> = usuarioRepository,
  ) {
    this.usaGastoServiceParaListagem =
      gastos === gastoRepository
      || (gastoServ !== defaultGastoService && typeof (gastoServ as any)?.listarGastosPorResponsavelId === "function");
  }

  private async obterPrimeiroNomeUsuario(usuarioId: string): Promise<string | null> {
    if (!this.usuarios || typeof this.usuarios.listarUsuarioPorId !== "function") {
      return null;
    }
    if (this.gastos !== gastoRepository && this.usuarios === usuarioRepository) {
      return null;
    }
    try {
      const usuario = await this.usuarios.listarUsuarioPorId(usuarioId);
      return sanitizarPrimeiroNome(usuario?.nome);
    } catch {
      return null;
    }
  }

  private async carregarGastosAutorizados(usuarioId: string, filtros?: { de?: string; ate?: string }) {
    let lista: any[];
    if (this.usaGastoServiceParaListagem && typeof (this.gastoServ as any)?.listarGastosPorResponsavelId === "function") {
      lista = await this.gastoServ.listarGastosPorResponsavelId(usuarioId, filtros);
    } else {
      lista = await this.gastos.listarGastosPorResponsavelId(usuarioId, filtros);
    }
    return lista.filter((g: any) => !g.responsavelId || g.responsavelId === usuarioId || !g.naoCompartilhar);
  }

  private async obterParceirosAtivosInfo(usuarioId: string): Promise<{ ids: Set<string>; nomes: Map<string, string> }> {
    const ids = new Set<string>();
    const nomes = new Map<string, string>();
    if (!this.contaConjuntaServ || typeof this.contaConjuntaServ.listarContasConjuntasPorUsuarioId !== "function") {
      return { ids, nomes };
    }
    if (this.gastos !== gastoRepository && this.contaConjuntaServ === defaultContaConjuntaService) {
      return { ids, nomes };
    }
    try {
      const contas = await this.contaConjuntaServ.listarContasConjuntasPorUsuarioId(usuarioId);
      for (const conta of contas ?? []) {
        if (conta.usuario1Id && conta.usuario1Id !== usuarioId) {
          ids.add(conta.usuario1Id);
          if ((conta as any).usuario1?.nome) nomes.set(conta.usuario1Id, (conta as any).usuario1.nome);
        }
        if (conta.usuario2Id && conta.usuario2Id !== usuarioId) {
          ids.add(conta.usuario2Id);
          if ((conta as any).usuario2?.nome) nomes.set(conta.usuario2Id, (conta as any).usuario2.nome);
        }
      }
    } catch {
      return { ids, nomes };
    }
    return { ids, nomes };
  }

  private async obterParceirosAtivos(usuarioId: string): Promise<Set<string>> {
    const { ids } = await this.obterParceirosAtivosInfo(usuarioId);
    return ids;
  }

  private async resolverCategoria(termo?: string) {
    if (!termo) return null;
    try {
      const categorias = await this.categoriaServ.buscarTodasCategorias();
      const termoLower = termo.toLowerCase().trim();
      return (
        categorias.find((c: any) => c.id === termo || c.descricao.toLowerCase() === termoLower) ||
        categorias.find((c: any) => c.descricao.toLowerCase().includes(termoLower)) ||
        null
      );
    } catch {
      return null;
    }
  }

  private async resolverCartao(usuarioId: string, termo?: string) {
    if (!termo) return null;
    try {
      const cartoes = await this.cartaoServ.listarCartoesCreditoPorUsuario(usuarioId);
      const termoLower = termo.toLowerCase().trim();
      return (
        cartoes.find((c: any) => c.id === termo || c.descricao.toLowerCase() === termoLower) ||
        cartoes.find((c: any) => c.descricao.toLowerCase().includes(termoLower)) ||
        null
      );
    } catch {
      return null;
    }
  }

  private async resolverGasto(
    usuarioId: string,
    gastoId: string | undefined,
    buscaDescricao: string | undefined,
    modo: "leitura" | "escrita",
    gastosBase: any[],
  ): Promise<GastoResolucao> {
    const parceiros = await this.obterParceirosAtivos(usuarioId);

    const verificarAcesso = (gasto: any): GastoResolucao => {
      if (!gasto) return { status: "nao_encontrado" };
      if (gasto.responsavelId === usuarioId) {
        return { status: "ok", gasto };
      }

      const ehCompartilhadoDoParceiro =
        !gasto.naoCompartilhar
        && Boolean(gasto.responsavelId)
        && (parceiros.has(gasto.responsavelId) || gastosBase.some((item: any) => item.id === gasto.id));

      if (ehCompartilhadoDoParceiro) {
        return modo === "leitura" ? { status: "ok", gasto } : { status: "outro_usuario" };
      }

      return { status: "nao_encontrado" };
    };

    if (gastoId) {
      if (typeof this.gastos.buscarGastoPorId === "function") {
        const gasto = await this.gastos.buscarGastoPorId(gastoId);
        if (gasto) return verificarAcesso(gasto);
      }

      const naLista = gastosBase.find((g: any) => g.id === gastoId);
      if (naLista) {
        return verificarAcesso(naLista);
      }

      if (this.usaGastoServiceParaListagem && typeof (this.gastoServ as any)?.detalharGastoPorId === "function") {
        try {
          const gasto = await this.gastoServ.detalharGastoPorId(gastoId, usuarioId);
          return verificarAcesso(gasto);
        } catch {
          return { status: "nao_encontrado" };
        }
      }

      return { status: "nao_encontrado" };
    }

    if (buscaDescricao) {
      const termo = buscaDescricao.toLowerCase().trim();
      let candidatos = gastosBase.filter((g: any) => String(g.descricao ?? "").toLowerCase().includes(termo));

      if (candidatos.length === 0) {
        return { status: "nao_encontrado" };
      }

      if (modo === "escrita") {
        const proprios = candidatos.filter((g: any) => g.responsavelId === usuarioId);
        if (proprios.length === 0) {
          return { status: "outro_usuario" };
        }
        candidatos = proprios;
      }

      if (candidatos.length > 1) {
        return {
          status: "ambiguo",
          opcoes: candidatos.slice(0, 5).map((g: any) => ({
            id: g.id,
            descricao: g.descricao,
            valor: Number(g.valor),
            dataVencimento: g.dataVencimento,
            status: g.status,
          })),
        };
      }

      return verificarAcesso(candidatos[0]);
    }

    return { status: "nao_encontrado" };
  }

  private resolverParcela(
    usuarioId: string,
    args: { parcelaId?: string; gastoId?: string; buscaDescricao?: string; competencia?: string; numeroParcela?: number },
    gastosBase: any[],
  ): ParcelaResolucao {
    const gastosComParcelas = gastosBase.filter((g: any) => Array.isArray(g.lancamentosBase) && g.lancamentosBase.length > 0);

    if (args.parcelaId) {
      for (const g of gastosComParcelas) {
        const parcela = g.lancamentosBase.find((p: any) => p.id === args.parcelaId);
        if (parcela) {
          if (g.responsavelId !== usuarioId) return { status: "outro_usuario" };
          return { status: "ok", gasto: g, parcela };
        }
      }
      return { status: "nao_encontrado" };
    }

    let gastosCandidatos = gastosComParcelas;
    if (args.gastoId) {
      gastosCandidatos = gastosCandidatos.filter((g: any) => g.id === args.gastoId);
    } else if (args.buscaDescricao) {
      const termo = args.buscaDescricao.toLowerCase().trim();
      gastosCandidatos = gastosCandidatos.filter((g: any) => String(g.descricao ?? "").toLowerCase().includes(termo));
    }

    if (gastosCandidatos.length === 0) return { status: "nao_encontrado" };

    const proprios = gastosCandidatos.filter((g: any) => g.responsavelId === usuarioId);
    if (proprios.length === 0) return { status: "outro_usuario" };

    const candidatos: Array<{ gasto: any; parcela: any }> = [];
    for (const g of proprios) {
      for (const p of g.lancamentosBase) {
        if (args.competencia && competenciaKey(p.competencia ?? p.dataVencimentoParcela) !== args.competencia) {
          continue;
        }
        if (args.numeroParcela !== undefined && Number(p.numeroParcela) !== Number(args.numeroParcela)) {
          continue;
        }
        candidatos.push({ gasto: g, parcela: p });
      }
    }

    if (candidatos.length === 0) return { status: "nao_encontrado" };
    if (candidatos.length > 1) {
      return {
        status: "ambiguo",
        opcoes: candidatos.slice(0, 5).map(({ gasto, parcela }) => ({
          parcelaId: parcela.id,
          gastoId: gasto.id,
          descricao: `${gasto.descricao} - parcela ${parcela.numeroParcela}/${gasto.numeroParcelas}`,
          numeroParcela: Number(parcela.numeroParcela),
          competencia: competenciaKey(parcela.competencia ?? parcela.dataVencimentoParcela),
          valor: Number(parcela.valorParcela),
          status: parcela.status,
        })),
      };
    }

    return { status: "ok", gasto: candidatos[0].gasto, parcela: candidatos[0].parcela };
  }

  private async resolverFatura(
    usuarioId: string,
    faturaId?: string,
    cartaoTermo?: string,
    competencia?: string,
  ): Promise<FaturaResolucao> {
    const { ids: parceiros, nomes: nomesParceiros } = await this.obterParceirosAtivosInfo(usuarioId);

    const verificarAcessoFatura = (fatura: any): FaturaResolucao => {
      if (!fatura) return { status: "nao_encontrado" };
      const donoCartaoId =
        fatura.cartaoCredito?.usuarioId
        ?? fatura.cartaoCredito?.responsavelId
        ?? fatura.usuarioId
        ?? null;

      if (!donoCartaoId || donoCartaoId === usuarioId) {
        return {
          status: "ok",
          fatura,
          ehCartaoParceiro: false,
          titularNome: fatura.cartaoCredito?.usuario?.nome ?? null,
        };
      }

      if (parceiros.has(donoCartaoId)) {
        return {
          status: "ok",
          fatura,
          ehCartaoParceiro: true,
          titularNome: fatura.cartaoCredito?.usuario?.nome ?? nomesParceiros.get(donoCartaoId) ?? "Parceiro",
        };
      }

      // E2-CA-18 / E2-BDD-23: sem conta conjunta ativa -> sempre "nao_encontrado"
      return { status: "nao_encontrado" };
    };

    if (faturaId) {
      if (typeof this.faturaServ?.buscarExtratoFatura === "function") {
        try {
          const extrato: any = await this.faturaServ.buscarExtratoFatura(faturaId, usuarioId);
          if (extrato) {
            // O extrato real devolve o cartao em "cartao", sem informar o titular.
            // Busca o titular somente entre os cartoes acessiveis ao usuario autenticado.
            const cartaoId = extrato.cartaoCreditoId ?? (extrato.cartao && typeof extrato.cartao === "object" ? extrato.cartao.id : undefined);
            const temDono = Boolean(extrato.cartaoCredito?.usuarioId ?? extrato.cartaoCredito?.responsavelId ?? extrato.usuarioId);
            if (!temDono && cartaoId && typeof this.cartaoServ?.listarCartoesCreditoPorUsuario === "function") {
              const cartoes = await this.cartaoServ.listarCartoesCreditoPorUsuario(usuarioId);
              const cartao: any = (cartoes ?? []).find((c: any) => c.id === cartaoId);
              if (!cartao) return { status: "nao_encontrado" };
              const dono = cartao.usuarioId ?? cartao.responsavelId ?? null;
              if (!dono) return { status: "nao_encontrado" };
              const nome = cartao.usuario?.nome ?? cartao.usuarioNome ?? nomesParceiros.get(dono) ?? null;
              return verificarAcessoFatura({
                ...extrato,
                cartaoCredito: {
                  id: cartao.id,
                  descricao: cartao.descricao,
                  usuarioId: dono,
                  usuario: nome ? { nome } : undefined,
                },
              });
            }
            return verificarAcessoFatura(extrato);
          }
        } catch {
          return { status: "nao_encontrado" };
        }
      }
      if (typeof this.faturaServ?.listarFaturasPorUsuario === "function") {
        try {
          const faturas = await this.faturaServ.listarFaturasPorUsuario(usuarioId);
          const encontrada = faturas.find((f: any) => f.id === faturaId);
          return verificarAcessoFatura(encontrada);
        } catch {
          return { status: "nao_encontrado" };
        }
      }
      return { status: "nao_encontrado" };
    }

    try {
      const faturas = await this.faturaServ.listarFaturasPorUsuario(usuarioId);
      let filtradas = (faturas ?? []).filter((f: any) => verificarAcessoFatura(f).status === "ok");

      if (cartaoTermo) {
        const cartao = await this.resolverCartao(usuarioId, cartaoTermo);
        if (!cartao) {
          return { status: "cartao_nao_encontrado", cartao: cartaoTermo };
        }
        filtradas = filtradas.filter((f: any) => f.cartaoCreditoId === cartao.id);
      }

      if (competencia) {
        filtradas = filtradas.filter((f: any) => competenciaKey(f.competencia) === competencia);
      }

      if (filtradas.length === 0) {
        return { status: "nao_encontrado" };
      }

      // E2-CA-09 / E2-BDD-32: desambiguacao de faturas quando mais de uma corresponde
      if (filtradas.length > 1) {
        return {
          status: "ambiguo",
          opcoes: filtradas.slice(0, 5).map((f: any) => {
            const acesso = verificarAcessoFatura(f);
            return {
              id: f.id,
              cartao: f.cartaoCredito?.descricao ?? "Cartao",
              titular: acesso.status === "ok" ? acesso.titularNome : null,
              competencia: competenciaKey(f.competencia),
              valorTotal: Number(f.valorTotal),
              status: f.status,
            };
          }),
        };
      }

      return verificarAcessoFatura(filtradas[0]);
    } catch {
      return { status: "nao_encontrado" };
    }
  }

  private async registrarHistoricoSilencioso(usuarioId: string, pergunta: string, resposta: string, modelo = "confirmacao") {
    if (!this.conversas || typeof this.conversas.criar !== "function") {
      return { id: "historico-local", createdAt: new Date() };
    }
    try {
      return await this.conversas.criar({
        usuarioId,
        pergunta,
        resposta,
        provedor: "openai",
        modelo,
      });
    } catch {
      return { id: "historico-local", createdAt: new Date() };
    }
  }

  async configurar(usuarioId: string, apiKey: string, modelo = "gpt-4.1-mini", provedor = "openai") {
    const provedorFinal = (provedor || "openai").trim();
    const modeloFinal = (modelo || "gpt-4.1-mini").trim();
    validarProvedorEModelo(provedorFinal, modeloFinal);

    const chave = apiKey ? apiKey.trim() : "";
    const existente = this.configuracoes.buscarPorUsuarioId ? await this.configuracoes.buscarPorUsuarioId(usuarioId) : null;

    let chaveCriptografada: string;
    let iv: string;
    let authTag: string;

    if (chave === "__KEEP_CURRENT_KEY__" || (!chave && existente)) {
      if (!existente) {
        throw createHttpError(422, "Informe uma chave de API valida.");
      }
      chaveCriptografada = existente.chaveCriptografada;
      iv = existente.iv;
      authTag = existente.authTag;
    } else {
      if (chave.length < 10) {
        throw createHttpError(422, "Informe uma chave de API valida.");
      }
      const criptografada = this.cipher.encrypt(chave);
      chaveCriptografada = criptografada.value;
      iv = criptografada.iv;
      authTag = criptografada.authTag;
    }

    const configuracao = await this.configuracoes.salvar({
      usuarioId,
      provedor: provedorFinal,
      modelo: modeloFinal,
      chaveCriptografada,
      iv,
      authTag,
    });

    return {
      configurada: true,
      provedor: configuracao.provedor,
      modelo: configuracao.modelo,
      atualizadaEm: configuracao.updatedAt,
    };
  }

  async status(usuarioId: string) {
    const configuracao = this.configuracoes.buscarConfiguracaoAtiva
      ? await this.configuracoes.buscarConfiguracaoAtiva(usuarioId)
      : await this.configuracoes.buscarPorUsuarioId(usuarioId);

    return configuracao
      ? { configurada: true, provedor: configuracao.provedor, modelo: configuracao.modelo, atualizadaEm: configuracao.updatedAt }
      : { configurada: false };
  }

  async removerConfiguracao(usuarioId: string) {
    await this.configuracoes.removerPorUsuarioId(usuarioId);
    return { configurada: false };
  }

  async listarHistorico(usuarioId: string) {
    return this.conversas.listarPorUsuarioId(usuarioId, 50);
  }

  async removerHistorico(usuarioId: string) {
    await this.conversas.removerPorUsuarioId(usuarioId);
    return { removido: true };
  }

  async consultar(pergunta: string, usuarioId: string, opcoes?: { lockJaAdquirido?: boolean }) {
    const adquiriuLockLocal = !opcoes?.lockJaAdquirido;
    if (adquiriuLockLocal && !controleConcorrenciaIa.tentarIniciar(usuarioId)) {
      throw createHttpError(409, MENSAGEM_CONSULTA_EM_ANDAMENTO, { code: "CONCURRENT_AI_REQUEST" });
    }

    try {
    let historicoRecente: Array<{ role: "user" | "assistant"; content: string }> = [];
    if (this.conversas && this.conversas.listarPorUsuarioId) {
      try {
        const ultimasConversas = await this.conversas.listarPorUsuarioId(usuarioId, 6);
        historicoRecente = [...ultimasConversas].reverse().flatMap((c) => [
          { role: "user" as const, content: c.pergunta },
          { role: "assistant" as const, content: c.resposta },
        ]);
      } catch {
        historicoRecente = [];
      }
    }

    const possuiPreviasPendentes = this.previas.possuiPendentes(usuarioId);
    validateQuestionScope(pergunta, historicoRecente.length > 0 || possuiPreviasPendentes);

    // E2-CA-01 / E2-BDD-30: "sim" digitado no chat nao confirma previa pendente
    if (possuiPreviasPendentes && isTextualConfirmationMessage(pergunta)) {
      const respostaOrientacao =
        'Para confirmar a acao pendente, clique no botao Confirmar exibido na previa acima. Mensagens de texto como "sim" nao executam alteracoes automaticamente.';
      const historico = await this.registrarHistoricoSilencioso(usuarioId, pergunta, respostaOrientacao, "guardrail");
      return {
        resposta: respostaOrientacao,
        provedor: "openai",
        modelo: "guardrail",
        historicoId: historico?.id ?? "guardrail",
        criadaEm: historico?.createdAt ?? new Date(),
        acaoRealizada: null,
        acoesRealizadas: [],
        previas: [],
      };
    }

    // Guardrail deterministico para tentativas de prompt injection e acoes fora do escopo (E1-CA-10, E1-CA-16, E2-CA-12)
    const respostaDireta = getDirectGuardrailResponse(pergunta);
    if (respostaDireta) {
      const historico = await this.registrarHistoricoSilencioso(usuarioId, pergunta, respostaDireta, "guardrail");
      return {
        resposta: respostaDireta,
        provedor: "openai",
        modelo: "guardrail",
        historicoId: historico?.id ?? "guardrail",
        criadaEm: historico?.createdAt ?? new Date(),
        acaoRealizada: null,
        acoesRealizadas: [],
        previas: [],
      };
    }

    const configuracao = this.configuracoes.buscarConfiguracaoAtiva
      ? await this.configuracoes.buscarConfiguracaoAtiva(usuarioId)
      : await this.configuracoes.buscarPorUsuarioId(usuarioId);

    if (!configuracao) {
      throw createHttpError(422, "Configure sua chave de IA antes de realizar uma consulta.");
    }

    if (configuracao.provedor !== "openai") {
      throw createHttpError(422, "O provedor configurado nao e suportado.");
    }

    const chave = this.cipher.decrypt(configuracao.chaveCriptografada, configuracao.iv, configuracao.authTag);
    const provider = this.providerFactory(chave, configuracao.modelo);
    const gastosBase = await this.carregarGastosAutorizados(usuarioId);
    const registrosBase = gastosBase.flatMap(serializeGasto);

    if (!provider.responderComFuncoes) {
      throw createHttpError(503, "O provedor configurado nao suporta consultas por funcoes.");
    }

    const obterRegistrosDoPeriodo = async (de?: string, ate?: string) => {
      if (de && ate) {
        const gastosPeriodo = await this.carregarGastosAutorizados(usuarioId, { de, ate });
        return gastosPeriodo.flatMap(serializeGasto);
      }
      return registrosBase;
    };

    // E2-CA-21 / E2-BDD-29: previas ficam em rascunho e so sao registradas apos sucesso completo da consulta
    const previasRascunho: IaPreviaInterna[] = [];

    const registrarRascunho = (rascunho: IaPreviaInterna) => {
      previasRascunho.push(rascunho);
      return {
        previaGerada: true,
        aguardandoConfirmacao: true,
        previa: rascunho.resumo,
        mensagem: "Previa gerada com sucesso. Nenhum dado foi gravado ainda; peca ao usuario para revisar e clicar em Confirmar ou Cancelar.",
      };
    };

    const userFirstName = await this.obterPrimeiroNomeUsuario(usuarioId);

    const resposta = await provider.responderComFuncoes({
      question: pergunta,
      history: historicoRecente,
      userFirstName,
      tools: financialTools,
      execute: async (name, argumentsJson) => {
        const args = parseArguments(argumentsJson);

        // --- 1 e 2. Consultas (E1) ---
        if (name === "listar_gastos") {
          const limite = typeof args.limite === "number" ? Math.min(Math.max(args.limite, 1), 50) : 50;
          const registrosPeriodo = await obterRegistrosDoPeriodo(args.de, args.ate);
          return filterRecords(registrosPeriodo, args).slice(0, limite);
        }

        if (name === "detalhar_gasto") {
          if (!args.gastoId || typeof args.gastoId !== "string") {
            return { erro: "Informe o ID do lancamento." };
          }
          const resolucao = await this.resolverGasto(usuarioId, args.gastoId, undefined, "leitura", gastosBase);
          if (resolucao.status !== "ok") {
            return { erro: "Lancamento nao encontrado." };
          }
          return serializeGasto(resolucao.gasto)[0];
        }

        if (name === "resumo_financeiro") {
          const registrosPeriodo = await obterRegistrosDoPeriodo(args.de, args.ate);
          const filtrados = filterRecords(registrosPeriodo, args).filter((record) => record.status !== "cancelado");
          return filtrados.reduce((resumo: Record<string, any>, record) => {
            resumo.quantidade += 1;
            resumo[record.tipo] += record.valor;
            resumo[record.status] = (resumo[record.status] ?? 0) + record.valor;
            return resumo;
          }, { quantidade: 0, receita: 0, despesa: 0, pago: 0, pendente: 0, atrasado: 0 });
        }

        if (name === "top_categorias") {
          const limite = typeof args.limite === "number" ? Math.min(Math.max(args.limite, 1), 10) : 10;
          const registrosPeriodo = await obterRegistrosDoPeriodo(args.de, args.ate);
          const agrupado = new Map<string, { categoria: string; valor: number; quantidade: number }>();

          for (const record of filterRecords(registrosPeriodo, { ...args, tipo: "despesa" }).filter((item) => item.status !== "cancelado")) {
            const categoria = record.categoria ?? record.categoriaId ?? "Sem categoria";
            const atual = agrupado.get(categoria) ?? { categoria, valor: 0, quantidade: 0 };
            atual.valor += record.valor;
            atual.quantidade += 1;
            agrupado.set(categoria, atual);
          }

          return Array.from(agrupado.values()).sort((a, b) => b.valor - a.valor).slice(0, limite);
        }

        // --- 2. Relatórios, Projeção Anual, Insights, Recorrências e Conta Conjunta (E1-CA-17) ---
        if (name === "consultar_evolucao_mensal") {
          if (!args.de || !args.ate) {
            return { erro: "Informe as datas 'de' e 'ate' no formato YYYY-MM-DD." };
          }
          return await this.relatorioServ.gerarRelatorioEvolucaoMensal(args.de, args.ate, usuarioId);
        }

        if (name === "consultar_comparativo_mensal") {
          if (!args.mesAtual || !args.mesAnterior) {
            return { erro: "Informe 'mesAtual' e 'mesAnterior' no formato YYYY-MM." };
          }
          return await this.relatorioServ.gerarRelatorioComparativoMensal(args.mesAtual, args.mesAnterior, usuarioId);
        }

        if (name === "consultar_quem_gasta_mais") {
          if (!args.de || !args.ate) {
            return { erro: "Informe as datas 'de' e 'ate' no formato YYYY-MM-DD." };
          }
          return await this.relatorioServ.gerarRelatorioQuemGastaMais(args.de, args.ate, usuarioId);
        }

        if (name === "consultar_projecao_anual") {
          let categoriaId: string | undefined;
          if (args.categoria) {
            const cat = await this.resolverCategoria(args.categoria);
            if (!cat) {
              return { erro: `Categoria '${args.categoria}' nao encontrada.` };
            }
            categoriaId = cat.id;
          }
          return await this.relatorioServ.gerarProjecaoAnual(usuarioId, {
            ano: typeof args.ano === "number" ? args.ano : undefined,
            categoriaId,
            visao: args.visao,
          });
        }

        if (name === "consultar_insights_gargalos") {
          if (!args.de || !args.ate) {
            return { erro: "Informe as datas 'de' e 'ate' no formato YYYY-MM-DD." };
          }
          return await this.insightsServ.gerarInsightsGargalos(args.de, args.ate, usuarioId);
        }

        if (name === "listar_recorrencias") {
          const filtros: any = {};
          if (args.tipo) filtros.tipo = args.tipo;
          if (typeof args.ativa === "boolean") filtros.ativa = args.ativa;
          const lista = await this.recorrenciaServ.listarRecorrenciasPorUsuario(usuarioId, filtros);
          return lista.filter((r: any) => !r.responsavelId || r.responsavelId === usuarioId || !r.naoCompartilhar);
        }

        if (name === "detalhar_recorrencia") {
          if (!args.recorrenciaId || typeof args.recorrenciaId !== "string") {
            return { erro: "Informe o ID da recorrencia." };
          }
          try {
            const rec = await this.recorrenciaServ.buscarRecorrenciaPorId(args.recorrenciaId, usuarioId);
            return rec;
          } catch {
            // E1-CA-02: sem acesso ou inexistente -> sempre "nao encontrada"
            return { erro: "Recorrencia nao encontrada." };
          }
        }

        if (name === "consultar_conta_conjunta") {
          const contas = await this.contaConjuntaServ.listarContasConjuntasPorUsuarioId(usuarioId);
          const ativa = contas?.[0];
          if (!ativa) {
            return { possuiContaConjunta: false, integrantes: [] };
          }
          const integrantes: Array<{ id: string; nome: string }> = [];
          if ((ativa as any).usuario1) {
            integrantes.push({ id: (ativa as any).usuario1.id, nome: (ativa as any).usuario1.nome });
          } else if (ativa.usuario1Id) {
            integrantes.push({ id: ativa.usuario1Id, nome: "Integrante 1" });
          }
          if ((ativa as any).usuario2) {
            integrantes.push({ id: (ativa as any).usuario2.id, nome: (ativa as any).usuario2.nome });
          } else if (ativa.usuario2Id) {
            integrantes.push({ id: ativa.usuario2Id, nome: "Integrante 2" });
          }
          return { possuiContaConjunta: true, integrantes };
        }


        // --- 3. Ações de Escrita de Gastos, Parcelas e Recorrências (E2: geram prévia) ---
        if (name === "criar_gasto") {
          const descricao = typeof args.descricao === "string" ? args.descricao.trim() : "";
          if (!descricao) {
            return { erro: "A descricao do lancamento e obrigatoria." };
          }

          const valor = Number(args.valor);
          if (!Number.isFinite(valor) || valor <= 0) {
            return { erro: "O valor do lancamento deve ser um numero maior que zero." };
          }

          const tipo = args.tipo ?? "despesa";
          if (tipo !== "despesa" && tipo !== "receita") {
            return { erro: "O tipo do lancamento deve ser despesa ou receita." };
          }

          let numParcelas = 1;
          if (args.numeroParcelas !== undefined) {
            if (typeof args.numeroParcelas !== "number" || !Number.isInteger(args.numeroParcelas) || args.numeroParcelas < 1 || args.numeroParcelas > 48) {
              return { erro: "O numero de parcelas deve ser um numero inteiro entre 1 e 48." };
            }
            numParcelas = args.numeroParcelas;
          }

          if (args.status !== undefined && args.status !== "pendente" && args.status !== "pago") {
            return { erro: "O status do lancamento deve ser pendente ou pago." };
          }

          let categoriaId: string | undefined;
          let categoriaNome: string | null = null;
          let usouCategoriaPadrao = false;
          if (args.categoria) {
            const cat = await this.resolverCategoria(args.categoria);
            if (!cat) {
              return { erro: `Categoria '${args.categoria}' nao encontrada. Informe uma categoria existente.` };
            }
            categoriaId = cat.id;
            categoriaNome = cat.descricao;
          } else {
            const geral = await this.resolverCategoria("Geral");
            categoriaId = geral?.id;
            categoriaNome = geral?.descricao ?? "Geral";
            usouCategoriaPadrao = Boolean(categoriaId);
          }

          if (typeof categoriaId !== "string" || !categoriaId.trim()) {
            return {
              precisaEsclarecimento: true,
              erro: "A categoria do lancamento e obrigatoria. Informe uma categoria existente para gerar a previa.",
            };
          }

          let cartaoCreditoId: string | undefined;
          let cartaoNome: string | null = null;
          if (args.cartao) {
            const cartao = await this.resolverCartao(usuarioId, args.cartao);
            if (!cartao) {
              return { erro: `Cartao de credito '${args.cartao}' nao encontrado. Informe um cartao existente.` };
            }
            cartaoCreditoId = cartao.id;
            cartaoNome = cartao.descricao;
          }

          const naoCompartilhar = typeof args.naoCompartilhar === "boolean" ? args.naoCompartilhar : false;
          const dataVencimento = args.dataVencimento ? new Date(args.dataVencimento) : new Date();
          const competencia = new Date(Date.UTC(dataVencimento.getUTCFullYear(), dataVencimento.getUTCMonth(), 1));
          const status = args.status === "pago" ? "pago" : "pendente";
          const dataPagamento = status === "pago"
            ? new Date(args.dataPagamento ?? args.dataVencimento ?? dataVencimento)
            : undefined;

          const rascunho = this.previas.criarRascunho({
            usuarioId,
            tipoAcao: "criar_gasto",
            resumo: {
              tipoAcao: "criar_gasto",
              titulo: tipo === "receita" ? "Criar receita" : "Criar despesa",
              acaoLabel: "Criar lancamento",
              descricao,
              valor,
              data: dateOnly(dataVencimento),
              competencia: competenciaKey(competencia),
              escopo: numParcelas > 1 ? `parcelado_${numParcelas}x` : "unico",
              escopoLabel: numParcelas > 1 ? `Parcelado em ${numParcelas}x` : "Lancamento unico",
              compartilhado: !naoCompartilhar,
              cartao: cartaoNome,
              categoria: categoriaNome,
              categoriaPadraoGeral: usouCategoriaPadrao || undefined,
              avisoCategoriaPadrao: usouCategoriaPadrao
                ? `Nenhuma categoria foi informada. Este lancamento sera gravado na categoria padrao "${categoriaNome}".`
                : null,
            },
            payload: {
              descricao,
              tipo,
              status,
              origemLancamento: numParcelas > 1 ? "parcelado" : "unico",
              numeroParcelas: numParcelas,
              naoCompartilhar,
              valor,
              competencia: competencia.toISOString(),
              dataVencimento: dataVencimento.toISOString(),
              dataPagamento: dataPagamento ? dataPagamento.toISOString() : undefined,
              observacao: args.observacao ?? undefined,
              categoriaId: categoriaId as string,
              categoriaNome,
              cartaoCreditoId,
            },
          });

          return registrarRascunho(rascunho);
        }

        if (name === "criar_recorrencia") {
          const descricao = typeof args.descricao === "string" ? args.descricao.trim() : "";
          if (!descricao) {
            return { erro: "A descricao da recorrencia e obrigatoria." };
          }
          const valor = Number(args.valor);
          if (!Number.isFinite(valor) || valor <= 0) {
            return { erro: "O valor da recorrencia deve ser um numero maior que zero." };
          }
          const tipo = args.tipo ?? "despesa";
          if (tipo !== "despesa" && tipo !== "receita") {
            return { erro: "O tipo da recorrencia deve ser despesa ou receita." };
          }

          let categoriaId: string | undefined;
          let categoriaNome: string | null = null;
          let usouCategoriaPadrao = false;
          if (args.categoria) {
            const cat = await this.resolverCategoria(args.categoria);
            if (!cat) {
              return { erro: `Categoria '${args.categoria}' nao encontrada. Informe uma categoria existente.` };
            }
            categoriaId = cat.id;
            categoriaNome = cat.descricao;
          } else {
            const geral = await this.resolverCategoria("Geral");
            categoriaId = geral?.id;
            categoriaNome = geral?.descricao ?? "Geral";
            usouCategoriaPadrao = Boolean(categoriaId);
          }

          if (typeof categoriaId !== "string" || !categoriaId.trim()) {
            return {
              precisaEsclarecimento: true,
              erro: "A categoria do lancamento e obrigatoria. Informe uma categoria existente para gerar a previa.",
            };
          }

          let cartaoCreditoId: string | null = null;
          let cartaoNome: string | null = null;
          if (args.cartao) {
            const cartao = await this.resolverCartao(usuarioId, args.cartao);
            if (!cartao) {
              return { erro: `Cartao de credito '${args.cartao}' nao encontrado. Informe um cartao existente.` };
            }
            cartaoCreditoId = cartao.id;
            cartaoNome = cartao.descricao;
          }

          const dataInicio = args.dataInicio ? new Date(args.dataInicio) : new Date();
          const diaVencimento = args.diaVencimento ?? dataInicio.getUTCDate();
          const frequencia = args.frequencia ?? "mensal";
          const naoCompartilhar = typeof args.naoCompartilhar === "boolean" ? args.naoCompartilhar : false;

          const rascunho = this.previas.criarRascunho({
            usuarioId,
            tipoAcao: "criar_recorrencia",
            resumo: {
              tipoAcao: "criar_recorrencia",
              titulo: "Criar lancamento recorrente",
              acaoLabel: "Criar recorrencia",
              descricao,
              valor,
              data: dateOnly(dataInicio),
              competencia: competenciaKey(dataInicio),
              escopo: frequencia,
              escopoLabel: `Recorrente (${frequencia}, dia ${diaVencimento})`,
              compartilhado: !naoCompartilhar,
              cartao: cartaoNome,
              categoria: categoriaNome,
              categoriaPadraoGeral: usouCategoriaPadrao || undefined,
              avisoCategoriaPadrao: usouCategoriaPadrao
                ? `Nenhuma categoria foi informada. Este lancamento sera gravado na categoria padrao "${categoriaNome}".`
                : null,
            },
            payload: {
              descricao,
              tipo,
              valor,
              diaVencimento,
              frequencia,
              dataInicio: dataInicio.toISOString(),
              dataFim: args.dataFim ? new Date(args.dataFim).toISOString() : null,
              naoCompartilhar,
              observacao: args.observacao ?? null,
              categoriaId: categoriaId as string,
              cartaoCreditoId,
            },
          });

          return registrarRascunho(rascunho);
        }

        if (name === "alterar_gasto") {
          const resolucao = await this.resolverGasto(usuarioId, args.gastoId, args.buscaDescricao, "escrita", gastosBase);
          if (resolucao.status === "nao_encontrado") {
            return { erro: "Lancamento nao encontrado." };
          }
          if (resolucao.status === "outro_usuario") {
            return { erro: "Nao e possivel alterar lancamentos de outro usuario. Apenas o responsavel pode alterar." };
          }
          if (resolucao.status === "ambiguo") {
            return { erro: "Foram encontrados multiplos lancamentos com essa descricao. Informe qual deles deseja alterar.", opcoes: resolucao.opcoes };
          }

          const gasto = resolucao.gasto;
          const recorrente = isGastoRecorrente(gasto);

          if (recorrente && !args.escopoEdicao) {
            return {
              precisaEsclarecimento: true,
              erro: "Este e um lancamento recorrente. Pergunte ao usuario qual escopo de edicao deseja aplicar: somente este mes (THIS_ONLY), deste mes em diante (THIS_AND_FUTURE) ou toda a serie (ALL_SERIES).",
              escoposDisponiveis: ["THIS_ONLY", "THIS_AND_FUTURE", "ALL_SERIES"],
            };
          }

          const alteracoes: Record<string, any> = {};
          if (args.novaDescricao !== undefined) {
            const desc = typeof args.novaDescricao === "string" ? args.novaDescricao.trim() : "";
            if (!desc) return { erro: "A nova descricao nao pode ser vazia." };
            alteracoes.descricao = desc;
          }
          if (args.novoValor !== undefined) {
            const novoVal = Number(args.novoValor);
            if (!Number.isFinite(novoVal) || novoVal <= 0) {
              return { erro: "O novo valor do lancamento deve ser maior que zero." };
            }
            alteracoes.valor = novoVal;
          }
          if (args.novaDataVencimento) {
            alteracoes.dataVencimento = args.novaDataVencimento;
            const d = new Date(args.novaDataVencimento);
            alteracoes.competencia = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
          }
          if (args.novaCategoria) {
            const cat = await this.resolverCategoria(args.novaCategoria);
            if (!cat) {
              return { erro: `Categoria '${args.novaCategoria}' nao encontrada. Nenhuma alteracao foi salva.` };
            }
            alteracoes.categoriaId = cat.id;
          }
          if (typeof args.naoCompartilhar === "boolean") {
            alteracoes.naoCompartilhar = args.naoCompartilhar;
          }

          const targetCompetencia = args.targetCompetencia ?? competenciaKey(gasto.competencia ?? gasto.dataVencimento);
          if (recorrente && args.escopoEdicao) {
            alteracoes.escopoEdicao = args.escopoEdicao;
            if (targetCompetencia) alteracoes.targetCompetencia = targetCompetencia;
          }

          const rascunho = this.previas.criarRascunho({
            usuarioId,
            tipoAcao: "alterar_gasto",
            resumo: {
              tipoAcao: "alterar_gasto",
              titulo: "Alterar lancamento",
              acaoLabel: "Alterar",
              descricao: alteracoes.descricao ?? gasto.descricao,
              valorAnterior: Number(gasto.valor),
              valor: alteracoes.valor ?? Number(gasto.valor),
              data: alteracoes.dataVencimento ?? dateOnly(gasto.dataVencimento),
              competencia: targetCompetencia,
              escopo: args.escopoEdicao ?? (recorrente ? null : "unico"),
              escopoLabel: args.escopoEdicao ? ESCOPO_LABELS[args.escopoEdicao] : "Lancamento unico",
              compartilhado: typeof alteracoes.naoCompartilhar === "boolean" ? !alteracoes.naoCompartilhar : !gasto.naoCompartilhar,
            },
            payload: {
              gastoId: gasto.id,
              descricaoOriginal: gasto.descricao,
              alteracoes,
            },
            snapshot: criarSnapshotGasto(gasto),
          });

          return registrarRascunho(rascunho);
        }

        if (name === "pagar_gasto") {
          const resolucao = await this.resolverGasto(usuarioId, args.gastoId, args.buscaDescricao, "escrita", gastosBase);
          if (resolucao.status === "nao_encontrado") {
            return { erro: "Lancamento nao encontrado." };
          }
          if (resolucao.status === "outro_usuario") {
            return { erro: "Nao e possivel pagar lancamentos de outro usuario." };
          }
          if (resolucao.status === "ambiguo") {
            return { erro: "Foram encontrados multiplos lancamentos com essa descricao. Informe qual deles deseja pagar.", opcoes: resolucao.opcoes };
          }

          const gasto = resolucao.gasto;
          if (gasto.status === "pago") {
            return { erro: "Este lancamento ja esta pago." };
          }

          const dataPagamento = args.dataPagamento ?? dateOnly(new Date());
          const rascunho = this.previas.criarRascunho({
            usuarioId,
            tipoAcao: "pagar_gasto",
            resumo: {
              tipoAcao: "pagar_gasto",
              titulo: "Pagar lancamento",
              acaoLabel: "Pagar",
              descricao: gasto.descricao,
              valor: Number(gasto.valor),
              data: dataPagamento,
              competencia: competenciaKey(gasto.competencia ?? gasto.dataVencimento),
              escopo: "unico",
              escopoLabel: "Pagamento individual",
            },
            payload: {
              gastoId: gasto.id,
              descricao: gasto.descricao,
              dataPagamento,
            },
            snapshot: criarSnapshotGasto(gasto),
          });

          return registrarRascunho(rascunho);
        }

        if (name === "desfazer_pagamento_gasto") {
          const resolucao = await this.resolverGasto(usuarioId, args.gastoId, args.buscaDescricao, "escrita", gastosBase);
          if (resolucao.status === "nao_encontrado") {
            return { erro: "Lancamento nao encontrado." };
          }
          if (resolucao.status === "outro_usuario") {
            return { erro: "Nao e possivel reabrir lancamentos de outro usuario." };
          }
          if (resolucao.status === "ambiguo") {
            return { erro: "Foram encontrados multiplos lancamentos com essa descricao. Informe qual deles deseja reabrir.", opcoes: resolucao.opcoes };
          }

          const gasto = resolucao.gasto;
          if (gasto.status !== "pago") {
            return { erro: "Este lancamento nao esta pago e nao pode ser reaberto." };
          }

          const rascunho = this.previas.criarRascunho({
            usuarioId,
            tipoAcao: "desfazer_pagamento_gasto",
            resumo: {
              tipoAcao: "desfazer_pagamento_gasto",
              titulo: "Reabrir lancamento",
              acaoLabel: "Reabrir",
              descricao: gasto.descricao,
              valor: Number(gasto.valor),
              data: dateOnly(gasto.dataVencimento),
              competencia: competenciaKey(gasto.competencia ?? gasto.dataVencimento),
              escopo: "unico",
              escopoLabel: "Reabertura individual",
            },
            payload: {
              gastoId: gasto.id,
              descricao: gasto.descricao,
            },
            snapshot: criarSnapshotGasto(gasto),
          });

          return registrarRascunho(rascunho);
        }

        if (name === "excluir_gasto") {
          const resolucao = await this.resolverGasto(usuarioId, args.gastoId, args.buscaDescricao, "escrita", gastosBase);
          if (resolucao.status === "nao_encontrado") {
            return { erro: "Lancamento nao encontrado." };
          }
          if (resolucao.status === "outro_usuario") {
            return { erro: "Nao e possivel excluir lancamentos de outro usuario." };
          }
          if (resolucao.status === "ambiguo") {
            return { erro: "Foram encontrados multiplos lancamentos com essa descricao. Informe qual deles deseja excluir.", opcoes: resolucao.opcoes };
          }

          const gasto = resolucao.gasto;
          const recorrente = isGastoRecorrente(gasto);
          const targetCompetencia = args.targetCompetencia ?? competenciaKey(gasto.competencia ?? gasto.dataVencimento);
          let opcoesExclusao: Record<string, any> | undefined;

          if (recorrente) {
            if (!args.escopoExclusao) {
              return {
                precisaEsclarecimento: true,
                erro: "Este e um lancamento recorrente. Pergunte ao usuario qual escopo de exclusao deseja aplicar: somente este mes (THIS_ONLY), deste mes em diante (THIS_AND_FUTURE) ou todas as vigencias nao pagas (ALL_UNPAID).",
                escoposDisponiveis: ["THIS_ONLY", "THIS_AND_FUTURE", "ALL_UNPAID"],
              };
            }

            let contexto: any = {
              isRecorrente: true,
              targetCompetencia: targetCompetencia ?? "",
              mesSelecionadoPago: gasto.status === "pago",
              mesesFuturosPagos: [],
            };

            if (typeof (this.gastoServ as any)?.obterContextoExclusao === "function") {
              try {
                contexto = await this.gastoServ.obterContextoExclusao(gasto.id, usuarioId, targetCompetencia ?? undefined);
              } catch {
                // fallback para contexto inferido do gasto quando servico nao suportar em mock legado
              }
            }

            if ((args.escopoExclusao === "THIS_ONLY" || args.escopoExclusao === "THIS_AND_FUTURE") && contexto.mesSelecionadoPago) {
              return {
                erro: "Nao e possivel excluir um mes selecionado que ja esta pago. Reabra o pagamento antes ou escolha outro escopo.",
              };
            }

            if (
              args.escopoExclusao === "THIS_AND_FUTURE"
              && Array.isArray(contexto.mesesFuturosPagos)
              && contexto.mesesFuturosPagos.length > 0
              && !args.acaoMesesFuturosPagos
            ) {
              return {
                precisaEsclarecimento: true,
                erro: "Existem meses futuros ja pagos nesta recorrencia. Pergunte ao usuario se deseja preservar os meses futuros pagos (PRESERVE) ou exclui-los tambem (DELETE).",
                mesesFuturosPagos: contexto.mesesFuturosPagos,
                acoesDisponiveis: ["PRESERVE", "DELETE"],
              };
            }

            opcoesExclusao = {
              escopoExclusao: args.escopoExclusao,
              targetCompetencia: targetCompetencia ?? contexto.targetCompetencia,
              ...(args.acaoMesesFuturosPagos ? { acaoMesesFuturosPagos: args.acaoMesesFuturosPagos } : {}),
              ...(args.acaoMesesFuturosPagos === "DELETE" && Array.isArray(contexto.mesesFuturosPagos)
                ? { mesesFuturosPagosConfirmados: contexto.mesesFuturosPagos.map((m: any) => m.competencia) }
                : {}),
            };
          }

          const rascunho = this.previas.criarRascunho({
            usuarioId,
            tipoAcao: "excluir_gasto",
            resumo: {
              tipoAcao: "excluir_gasto",
              titulo: "Excluir lancamento",
              acaoLabel: "Excluir",
              descricao: gasto.descricao,
              valor: Number(gasto.valor),
              data: dateOnly(gasto.dataVencimento),
              competencia: targetCompetencia,
              escopo: args.escopoExclusao ?? "unico",
              escopoLabel: args.escopoExclusao ? ESCOPO_LABELS[args.escopoExclusao] : "Lancamento unico",
            },
            payload: {
              gastoId: gasto.id,
              descricao: gasto.descricao,
              opcoesExclusao,
            },
            snapshot: criarSnapshotGasto(gasto),
          });

          return registrarRascunho(rascunho);
        }

        if (name === "pagar_parcela") {
          const resParc = this.resolverParcela(usuarioId, args, gastosBase);
          if (resParc.status === "nao_encontrado") return { erro: "Parcela nao encontrada." };
          if (resParc.status === "outro_usuario") return { erro: "Nao e possivel pagar parcelas de outro usuario." };
          if (resParc.status === "ambiguo") {
            return { erro: "Foram encontradas multiplas parcelas. Informe qual deseja pagar.", opcoes: resParc.opcoes };
          }
          const { gasto, parcela } = resParc;
          if (parcela.status === "pago") {
            return { erro: "Esta parcela ja esta paga." };
          }
          const dataPagamento = args.dataPagamento ?? dateOnly(new Date());
          const rascunho = this.previas.criarRascunho({
            usuarioId,
            tipoAcao: "pagar_parcela",
            resumo: {
              tipoAcao: "pagar_parcela",
              titulo: "Pagar parcela individual",
              acaoLabel: "Pagar parcela",
              descricao: `${gasto.descricao} - parcela ${parcela.numeroParcela}/${gasto.numeroParcelas}`,
              valor: Number(parcela.valorParcela),
              data: dataPagamento,
              competencia: competenciaKey(parcela.competencia ?? parcela.dataVencimentoParcela),
              escopo: "parcela_individual",
              escopoLabel: `Parcela ${parcela.numeroParcela}/${gasto.numeroParcelas}`,
            },
            payload: {
              parcelaId: parcela.id,
              gastoId: gasto.id,
              descricao: `${gasto.descricao} - parcela ${parcela.numeroParcela}/${gasto.numeroParcelas}`,
              dataPagamento,
            },
            snapshot: criarSnapshotParcela(parcela),
          });
          return registrarRascunho(rascunho);
        }

        if (name === "reabrir_parcela") {
          const resParc = this.resolverParcela(usuarioId, args, gastosBase);
          if (resParc.status === "nao_encontrado") return { erro: "Parcela nao encontrada." };
          if (resParc.status === "outro_usuario") return { erro: "Nao e possivel reabrir parcelas de outro usuario." };
          if (resParc.status === "ambiguo") {
            return { erro: "Foram encontradas multiplas parcelas. Informe qual deseja reabrir.", opcoes: resParc.opcoes };
          }
          const { gasto, parcela } = resParc;
          if (parcela.status !== "pago") {
            return { erro: "Esta parcela nao esta paga e nao pode ser reaberta." };
          }
          const rascunho = this.previas.criarRascunho({
            usuarioId,
            tipoAcao: "reabrir_parcela",
            resumo: {
              tipoAcao: "reabrir_parcela",
              titulo: "Reabrir parcela individual",
              acaoLabel: "Reabrir parcela",
              descricao: `${gasto.descricao} - parcela ${parcela.numeroParcela}/${gasto.numeroParcelas}`,
              valor: Number(parcela.valorParcela),
              data: dateOnly(parcela.dataVencimentoParcela),
              competencia: competenciaKey(parcela.competencia ?? parcela.dataVencimentoParcela),
              escopo: "parcela_individual",
              escopoLabel: `Parcela ${parcela.numeroParcela}/${gasto.numeroParcelas}`,
            },
            payload: {
              parcelaId: parcela.id,
              gastoId: gasto.id,
              descricao: `${gasto.descricao} - parcela ${parcela.numeroParcela}/${gasto.numeroParcelas}`,
            },
            snapshot: criarSnapshotParcela(parcela),
          });
          return registrarRascunho(rascunho);
        }

        // --- 4. Categorias & Tetos Orçamentários (somente leitura - D9-A) ---
        if (name === "monitorar_categorias") {
          const hoje = new Date();
          const ano = hoje.getFullYear();
          const mes = hoje.getMonth();
          const dePadrao = `${ano}-${String(mes + 1).padStart(2, "0")}-01`;
          const ultimoDia = new Date(ano, mes + 1, 0).getDate();
          const atePadrao = `${ano}-${String(mes + 1).padStart(2, "0")}-${String(ultimoDia).padStart(2, "0")}`;

          const de = args.de || dePadrao;
          const ate = args.ate || atePadrao;

          const start = new Date(de + "T00:00:00");
          const end = new Date(ate + "T00:00:00");
          const diffDays = Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;
          let monthMultiplier = 1;
          if (diffDays > 35) {
            const exactMonths = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth()) + 1;
            monthMultiplier = Math.max(1, exactMonths > 0 ? exactMonths : Math.round(diffDays / 30.4375));
          }

          const registrosPeriodo = await obterRegistrosDoPeriodo(de, ate);
          const despesasPeriodo = filterRecords(registrosPeriodo, {
            ...args,
            tipo: "despesa",
            de,
            ate,
          }).filter((r) => r.status !== "cancelado");

          const todasCategorias = await this.categoriaServ.buscarTodasCategorias();

          let categoriasParaAuditar = todasCategorias;
          if (args.categoria) {
            const termo = String(args.categoria).toLowerCase().trim();
            categoriasParaAuditar = todasCategorias.filter((c: any) =>
              c.id === args.categoria || c.descricao.toLowerCase().includes(termo)
            );
          }

          const statusCategorias = categoriasParaAuditar.map((cat: any) => {
            const tetoMensal = Number(cat.teto ?? (cat as any).orcamentoMensal ?? 0);
            const tetoEfetivo = tetoMensal * monthMultiplier;
            const gastosCat = despesasPeriodo.filter((r) => r.categoriaId === cat.id || r.categoria === cat.descricao);
            const valorGasto = gastosCat.reduce((sum, r) => sum + Number(r.valor), 0);
            const percentual = tetoEfetivo > 0 ? Math.round((valorGasto / tetoEfetivo) * 100) : 0;

            let nivelAlerta: "normal" | "amarelo_60" | "laranja_80" | "vermelho_100" = "normal";
            let statusTexto = "Dentro da meta";

            if (tetoEfetivo > 0) {
              if (percentual >= 100) {
                nivelAlerta = "vermelho_100";
                statusTexto = "100% do limite atingido (Teto orçamentário estourado/alcançado)";
              } else if (percentual >= 80) {
                nivelAlerta = "laranja_80";
                statusTexto = "80% do limite atingido (Atenção alta - próximo do limite)";
              } else if (percentual >= 60) {
                nivelAlerta = "amarelo_60";
                statusTexto = "60% do limite atingido (Atenção inicial)";
              }
            }

            return {
              categoriaId: cat.id,
              categoria: cat.descricao,
              tetoMensal,
              tetoEfetivo,
              multiplicadorMeses: monthMultiplier,
              valorGasto: Number(valorGasto.toFixed(2)),
              saldoRestante: Number(Math.max(0, tetoEfetivo - valorGasto).toFixed(2)),
              valorExcedido: valorGasto > tetoEfetivo && tetoEfetivo > 0 ? Number((valorGasto - tetoEfetivo).toFixed(2)) : 0,
              percentual,
              nivelAlerta,
              atingiu60: percentual >= 60 && tetoEfetivo > 0,
              atingiu80: percentual >= 80 && tetoEfetivo > 0,
              atingiu100: percentual >= 100 && tetoEfetivo > 0,
              statusTexto,
              quantidadeLancamentos: gastosCat.length,
            };
          });

          let filtradas = statusCategorias;
          if (args.apenasAlertas) {
            filtradas = filtradas.filter((c) => c.atingiu60);
          }
          if (args.nivelMinimo) {
            filtradas = filtradas.filter((c) => c.percentual >= Number(args.nivelMinimo) && c.tetoEfetivo > 0);
          }

          const categorias100 = statusCategorias.filter((c) => c.atingiu100);
          const categorias80 = statusCategorias.filter((c) => c.atingiu80 && !c.atingiu100);
          const categorias60 = statusCategorias.filter((c) => c.atingiu60 && !c.atingiu80);

          return {
            periodo: { de, ate, mesesConsiderados: monthMultiplier },
            totalCategoriasComTeto: statusCategorias.filter((c) => c.tetoEfetivo > 0).length,
            resumoAlertas: {
              total100Porcento: categorias100.length,
              total80Porcento: categorias80.length,
              total60Porcento: categorias60.length,
            },
            categorias100Porcento: categorias100,
            categorias80Porcento: categorias80,
            categorias60Porcento: categorias60,
            todasCategorias: filtradas.sort((a, b) => b.percentual - a.percentual),
          };
        }

        if (name === "listar_categorias") {
          const categorias = await this.categoriaServ.buscarTodasCategorias();
          return categorias.map((c: any) => ({
            id: c.id,
            descricao: c.descricao,
            teto: c.teto !== null && c.teto !== undefined ? Number(c.teto) : null,
            cor: c.cor,
            icone: c.iconName || c.icone,
          }));
        }


        if (name === "criar_categoria" || name === "alterar_categoria") {
          return {
            erro: "Nao e possivel criar, alterar ou excluir categorias pelo chat. Utilize a tela Categorias no menu do NossoSaldo.",
          };
        }

        // --- 5. Cartões de Crédito & Faturas (D11-B) ---
        if (name === "consultar_cartoes") {
          const cartoes = await this.cartaoServ.listarCartoesCreditoPorUsuario(usuarioId);
          return cartoes.map((c: any) => ({
            id: c.id,
            descricao: c.descricao,
            limite: Number(c.limite ?? c.valorLimite ?? 0),
            diaFechamento: c.diaFechamento,
            diaVencimento: c.diaVencimento,
            cor: c.cor,
            ultimosDigitos: c.ultimosDigitos,
          }));
        }

        if (name === "consultar_faturas_cartao") {
          let faturas = await this.faturaServ.listarFaturasPorUsuario(usuarioId);
          if (args.cartao) {
            const cartao = await this.resolverCartao(usuarioId, args.cartao);
            if (!cartao) {
              return { erro: `Cartao de credito '${args.cartao}' nao encontrado.` };
            }
            faturas = faturas.filter((f: any) => f.cartaoCreditoId === cartao.id);
          }
          if (args.status) {
            faturas = faturas.filter((f: any) => f.status === args.status);
          }

          return faturas.map((f: any) => ({
            id: f.id,
            cartao: f.cartaoCredito?.descricao,
            competencia: f.competencia,
            valorTotal: Number(f.valorTotal),
            status: f.status,
            dataFechamento: f.dataFechamento,
            dataVencimento: f.dataVencimento,
          }));
        }

        if (name === "consultar_gastos_fatura") {
          const resFat = await this.resolverFatura(usuarioId, args.faturaId, args.cartao, args.competencia);
          if (resFat.status === "nao_encontrado") return { erro: "Fatura nao encontrada." };
          if (resFat.status === "cartao_nao_encontrado") return { erro: `Cartao de credito '${resFat.cartao}' nao encontrado.` };
          if (resFat.status === "ambiguo") {
            return { erro: "Foram encontradas multiplas faturas. Informe qual deseja consultar.", opcoes: resFat.opcoes };
          }
          const extrato = await this.faturaServ.buscarExtratoFatura(resFat.fatura.id, usuarioId);
          return filtrarExtratoPrivado(extrato, usuarioId);
        }

        if (name === "pagar_fatura_cartao") {
          const resFat = await this.resolverFatura(usuarioId, args.faturaId, args.cartao, args.competencia);
          if (resFat.status === "nao_encontrado") return { erro: "Fatura nao encontrada." };
          if (resFat.status === "cartao_nao_encontrado") return { erro: `Cartao de credito '${resFat.cartao}' nao encontrado.` };
          if (resFat.status === "ambiguo") {
            return { erro: "Foram encontradas multiplas faturas para essa busca. Informe qual deseja pagar.", opcoes: resFat.opcoes };
          }

          const { fatura, ehCartaoParceiro, titularNome } = resFat;
          if (fatura.status === "paga") {
            return { erro: "Fatura ja esta paga." };
          }
          if (fatura.status === "cancelada") {
            return { erro: "Fatura cancelada nao pode ser paga." };
          }

          const dataPagamento = args.dataPagamento ?? dateOnly(new Date());
          const cartaoDesc = fatura.cartaoCredito?.descricao ?? "Cartao de credito";
          const compStr = competenciaKey(fatura.competencia);

          const rascunho = this.previas.criarRascunho({
            usuarioId,
            tipoAcao: "pagar_fatura_cartao",
            resumo: {
              tipoAcao: "pagar_fatura_cartao",
              titulo: "Pagar fatura de cartao",
              acaoLabel: "Pagar fatura",
              descricao: ehCartaoParceiro
                ? `Fatura ${compStr ?? ""} - ${cartaoDesc} (${titularNome ?? "Parceiro"})`.trim()
                : `Fatura ${compStr ?? ""} - ${cartaoDesc}`.trim(),
              valor: Number(fatura.valorTotal),
              data: dataPagamento,
              competencia: compStr,
              escopo: "fatura_total",
              escopoLabel: "Pagamento total da fatura",
              cartao: cartaoDesc,
              titularCartao: titularNome,
              ehCartaoParceiro,
            },
            payload: {
              faturaId: fatura.id,
              cartao: cartaoDesc,
              titularCartao: titularNome,
              ehCartaoParceiro,
              competencia: compStr,
              valorTotal: Number(fatura.valorTotal),
              dataPagamento,
            },
            snapshot: criarSnapshotFatura(fatura),
          });

          return registrarRascunho(rascunho);
        }

        if (name === "reabrir_fatura_cartao") {
          const resFat = await this.resolverFatura(usuarioId, args.faturaId, args.cartao, args.competencia);
          if (resFat.status === "nao_encontrado") return { erro: "Fatura nao encontrada." };
          if (resFat.status === "cartao_nao_encontrado") return { erro: `Cartao de credito '${resFat.cartao}' nao encontrado.` };
          if (resFat.status === "ambiguo") {
            return { erro: "Foram encontradas multiplas faturas para essa busca. Informe qual deseja reabrir.", opcoes: resFat.opcoes };
          }

          const { fatura, ehCartaoParceiro, titularNome } = resFat;
          if (fatura.status === "aberta") {
            return { erro: "Esta fatura ja se encontra aberta." };
          }

          const cartaoDesc = fatura.cartaoCredito?.descricao ?? "Cartao de credito";
          const compStr = competenciaKey(fatura.competencia);

          const rascunho = this.previas.criarRascunho({
            usuarioId,
            tipoAcao: "reabrir_fatura_cartao",
            resumo: {
              tipoAcao: "reabrir_fatura_cartao",
              titulo: "Reabrir fatura de cartao",
              acaoLabel: "Reabrir fatura",
              descricao: ehCartaoParceiro
                ? `Fatura ${compStr ?? ""} - ${cartaoDesc} (${titularNome ?? "Parceiro"})`.trim()
                : `Fatura ${compStr ?? ""} - ${cartaoDesc}`.trim(),
              valor: Number(fatura.valorTotal),
              competencia: compStr,
              escopo: "fatura_total",
              escopoLabel: "Reabertura da fatura",
              cartao: cartaoDesc,
              titularCartao: titularNome,
              ehCartaoParceiro,
            },
            payload: {
              faturaId: fatura.id,
              cartao: cartaoDesc,
              titularCartao: titularNome,
              ehCartaoParceiro,
              competencia: compStr,
              valorTotal: Number(fatura.valorTotal),
            },
            snapshot: criarSnapshotFatura(fatura),
          });

          return registrarRascunho(rascunho);
        }

        throw new Error("Funcao financeira nao autorizada.");
      },
    });

    // Registra as previas somente apos o retorno bem-sucedido do provedor (E2-CA-21 / E2-BDD-29)
    if (previasRascunho.length > 0) {
      this.previas.registrarVarias(previasRascunho);
    }

    const historico = await this.conversas.criar({
      usuarioId,
      pergunta,
      resposta,
      provedor: "openai",
      modelo: configuracao.modelo,
    });

    return {
      resposta,
      provedor: "openai",
      modelo: configuracao.modelo,
      historicoId: historico.id,
      criadaEm: historico.createdAt,
      acaoRealizada: null,
      acoesRealizadas: [],
      previas: previasRascunho.map((p) => p.resumo),
    };
    } finally {
      if (adquiriuLockLocal) {
        controleConcorrenciaIa.finalizar(usuarioId);
      }
    }
  }

  async cancelarAcao(previaId: string, usuarioId: string) {
    const previa = this.previas.cancelar(previaId, usuarioId);
    const mensagem = `Acao "${previa.resumo.titulo}" (${previa.resumo.descricao}) cancelada. Nenhum dado foi alterado.`;
    const historico = await this.registrarHistoricoSilencioso(
      usuarioId,
      `[Cancelamento de previa] ${previa.resumo.titulo}: ${previa.resumo.descricao}`,
      mensagem,
      "confirmacao",
    );

    return {
      previa: previa.resumo,
      mensagem,
      historicoId: historico?.id ?? null,
    };
  }

  async confirmarAcao(previaId: string, usuarioId: string) {
    const previa = this.previas.reservarParaConfirmacao(previaId, usuarioId);
    const { tipoAcao, payload, snapshot } = previa;

    const invalidar = async (status: number, motivo: string) => {
      this.previas.finalizarStatus(previaId, "invalidada");
      await this.registrarHistoricoSilencioso(
        usuarioId,
        `[Confirmacao recusada] ${previa.resumo.titulo}: ${previa.resumo.descricao}`,
        motivo,
        "confirmacao",
      );
      throw createHttpError(status, motivo);
    };

    try {
      let acaoRealizada: { tipo: string; payload?: any };
      let mensagem: string;
      let entidade: "gasto" | "parcela" | "recorrencia" | "fatura" = "gasto";
      let registroId: string | null = null;

      if (tipoAcao === "criar_gasto") {
        if (typeof payload.categoriaId !== "string" || !payload.categoriaId.trim()) {
          return await invalidar(422, "A categoria do lancamento e obrigatoria. Informe uma categoria existente e solicite uma nova previa.");
        }
        let categoriasAtuais: any[];
        try {
          categoriasAtuais = await this.categoriaServ.buscarTodasCategorias();
        } catch {
          return await invalidar(409, "Nao foi possivel validar a categoria do lancamento. Solicite uma nova previa.");
        }
        if (!categoriasAtuais?.some((c: any) => c.id === payload.categoriaId)) {
          return await invalidar(409, "A categoria desta previa nao existe mais. Informe uma categoria existente e solicite uma nova previa.");
        }
        const created = await this.gastoServ.criarGastoUsuarioLogado({
          descricao: payload.descricao,
          tipo: payload.tipo,
          status: payload.status,
          origemLancamento: payload.origemLancamento,
          numeroParcelas: payload.numeroParcelas,
          naoCompartilhar: Boolean(payload.naoCompartilhar),
          valor: Number(payload.valor),
          competencia: new Date(payload.competencia),
          dataVencimento: new Date(payload.dataVencimento),
          dataPagamento: payload.dataPagamento ? new Date(payload.dataPagamento) : undefined,
          observacao: payload.observacao,
          categoriaId: payload.categoriaId,
          cartaoCreditoId: payload.cartaoCreditoId,
          responsavelId: usuarioId,
        });
        registroId = created?.id ?? null;
        acaoRealizada = { tipo: "gasto_criado", payload: created };
        mensagem = `Lancamento '${payload.descricao}' de R$ ${Number(payload.valor).toFixed(2)} cadastrado com sucesso.`;
      } else if (tipoAcao === "criar_recorrencia") {
        entidade = "recorrencia";
        if (typeof payload.categoriaId !== "string" || !payload.categoriaId.trim()) {
          return await invalidar(422, "A categoria do lancamento e obrigatoria. Informe uma categoria existente e solicite uma nova previa.");
        }
        let categoriasAtuaisRec: any[];
        try {
          categoriasAtuaisRec = await this.categoriaServ.buscarTodasCategorias();
        } catch {
          return await invalidar(409, "Nao foi possivel validar a categoria do lancamento. Solicite uma nova previa.");
        }
        if (!categoriasAtuaisRec?.some((c: any) => c.id === payload.categoriaId)) {
          return await invalidar(409, "A categoria desta previa nao existe mais. Informe uma categoria existente e solicite uma nova previa.");
        }
        const created = await this.recorrenciaServ.criarRecorrencia(
          {
            descricao: payload.descricao,
            tipo: payload.tipo,
            valor: Number(payload.valor),
            diaVencimento: Number(payload.diaVencimento),
            frequencia: payload.frequencia,
            dataInicio: new Date(payload.dataInicio),
            dataFim: payload.dataFim ? new Date(payload.dataFim) : null,
            naoCompartilhar: Boolean(payload.naoCompartilhar),
            observacao: payload.observacao ?? null,
            categoriaId: payload.categoriaId,
            responsavelId: usuarioId,
            cartaoCreditoId: payload.cartaoCreditoId ?? null,
          },
          usuarioId,
        );
        registroId = created?.id ?? null;
        acaoRealizada = { tipo: "recorrencia_criada", payload: created };
        mensagem = `Recorrencia '${payload.descricao}' de R$ ${Number(payload.valor).toFixed(2)} cadastrada com sucesso.`;
      } else if (
        tipoAcao === "alterar_gasto"
        || tipoAcao === "pagar_gasto"
        || tipoAcao === "desfazer_pagamento_gasto"
        || tipoAcao === "excluir_gasto"
      ) {
        const gastosAtuais = await this.carregarGastosAutorizados(usuarioId);
        const resAtual = await this.resolverGasto(usuarioId, payload.gastoId, undefined, "escrita", gastosAtuais);
        if (resAtual.status === "nao_encontrado") {
          return await invalidar(404, "Lancamento nao encontrado. Solicite uma nova previa.");
        }
        if (resAtual.status === "outro_usuario") {
          return await invalidar(403, "Nao e possivel alterar lancamentos de outro usuario.");
        }
        if (resAtual.status !== "ok") {
          return await invalidar(409, "Nao foi possivel revalidar o lancamento. Solicite uma nova previa.");
        }

        if (snapshotGastoMudou(snapshot, resAtual.gasto)) {
          return await invalidar(409, "Os dados deste lancamento mudaram desde a geracao da previa. Solicite uma nova previa antes de confirmar.");
        }

        if (tipoAcao === "alterar_gasto") {
          const alteracoesExec: Record<string, any> = { ...payload.alteracoes };
          if (alteracoesExec.dataVencimento) alteracoesExec.dataVencimento = new Date(alteracoesExec.dataVencimento);
          if (alteracoesExec.competencia) alteracoesExec.competencia = new Date(alteracoesExec.competencia);
          const updated = await this.gastoServ.atualizarGasto(payload.gastoId, alteracoesExec, usuarioId);
          registroId = payload.gastoId;
          acaoRealizada = { tipo: "gasto_alterado", payload: updated };
          mensagem = `Lancamento '${payload.descricaoOriginal}' atualizado com sucesso.`;
        } else if (tipoAcao === "pagar_gasto") {
          const pago = await this.gastoServ.pagarGasto(
            payload.gastoId,
            { dataPagamento: payload.dataPagamento ? new Date(payload.dataPagamento) : new Date() },
            usuarioId,
          );
          registroId = payload.gastoId;
          acaoRealizada = { tipo: "gasto_pago", payload: pago };
          mensagem = `Lancamento '${payload.descricao}' marcado como pago.`;
        } else if (tipoAcao === "desfazer_pagamento_gasto") {
          const reaberto = await this.gastoServ.reabrirGasto(payload.gastoId, usuarioId);
          registroId = payload.gastoId;
          acaoRealizada = { tipo: "pagamento_desfeito", payload: reaberto };
          mensagem = `Pagamento do lancamento '${payload.descricao}' desfeito.`;
        } else {
          if (payload.opcoesExclusao) {
            await this.gastoServ.deletarGasto(payload.gastoId, usuarioId, payload.opcoesExclusao);
          } else {
            await this.gastoServ.deletarGasto(payload.gastoId, usuarioId);
          }
          registroId = payload.gastoId;
          acaoRealizada = { tipo: "gasto_excluido", payload: { id: payload.gastoId, descricao: payload.descricao } };
          mensagem = `Lancamento '${payload.descricao}' excluido com sucesso.`;
        }
      } else if (tipoAcao === "pagar_parcela" || tipoAcao === "reabrir_parcela") {
        entidade = "parcela";
        const gastosAtuais = await this.carregarGastosAutorizados(usuarioId);
        const resParc = this.resolverParcela(usuarioId, { parcelaId: payload.parcelaId }, gastosAtuais);
        if (resParc.status !== "ok") {
          return await invalidar(404, "Parcela nao encontrada ou sem permissao. Solicite uma nova previa.");
        }
        if (snapshotParcelaMudou(snapshot, resParc.parcela)) {
          return await invalidar(409, "Os dados desta parcela mudaram desde a geracao da previa. Solicite uma nova previa antes de confirmar.");
        }

        if (tipoAcao === "pagar_parcela") {
          const paga = await this.gastoServ.pagarParcela(
            payload.parcelaId,
            { dataPagamento: payload.dataPagamento ? new Date(payload.dataPagamento) : new Date() },
            usuarioId,
          );
          registroId = payload.parcelaId;
          acaoRealizada = { tipo: "parcela_paga", payload: paga };
          mensagem = `Parcela '${payload.descricao}' marcada como paga.`;
        } else {
          const reaberta = await this.gastoServ.reabrirParcela(payload.parcelaId, usuarioId);
          registroId = payload.parcelaId;
          acaoRealizada = { tipo: "parcela_reaberta", payload: reaberta };
          mensagem = `Parcela '${payload.descricao}' reaberta com sucesso.`;
        }
      } else if (tipoAcao === "pagar_fatura_cartao" || tipoAcao === "reabrir_fatura_cartao") {
        entidade = "fatura";
        const resFat = await this.resolverFatura(usuarioId, payload.faturaId);
        if (resFat.status !== "ok") {
          return await invalidar(404, "Fatura nao encontrada.");
        }
        if (snapshotFaturaMudou(snapshot, resFat.fatura)) {
          return await invalidar(409, "Os dados desta fatura mudaram desde a geracao da previa. Solicite uma nova previa antes de confirmar.");
        }

        if (tipoAcao === "pagar_fatura_cartao") {
          const paga = await this.faturaServ.pagarFatura(
            payload.faturaId,
            { dataPagamento: payload.dataPagamento ? new Date(payload.dataPagamento) : new Date() },
            usuarioId,
          );
          registroId = payload.faturaId;
          acaoRealizada = { tipo: "fatura_paga", payload: filtrarExtratoPrivado(paga, usuarioId) };
          mensagem = `Fatura ${payload.competencia ?? ""} do cartao ${payload.cartao} paga com sucesso.`.trim();
        } else {
          const reaberta = await this.faturaServ.reabrirFatura(payload.faturaId, usuarioId);
          registroId = payload.faturaId;
          acaoRealizada = { tipo: "fatura_reaberta", payload: filtrarExtratoPrivado(reaberta, usuarioId) };
          mensagem = `Fatura ${payload.competencia ?? ""} do cartao ${payload.cartao} reaberta com sucesso.`.trim();
        }
      } else {
        return await invalidar(400, "Tipo de acao nao suportado.");
      }

      const resumoConfirmado = this.previas.finalizarStatus(previaId, "confirmada") ?? { ...previa.resumo, status: "confirmada" as const };

      await this.auditoria.registrar({
        usuarioId,
        acao: tipoAcao,
        entidade,
        registroId,
        previaId,
      });

      const historico = await this.registrarHistoricoSilencioso(
        usuarioId,
        `[Acao confirmada] ${previa.resumo.titulo}: ${previa.resumo.descricao}`,
        mensagem,
        "confirmacao",
      );

      return {
        previa: resumoConfirmado,
        acaoRealizada,
        mensagem,
        historicoId: historico?.id ?? null,
      };
    } catch (error: any) {
      if (previa.status === "em_execucao") {
        this.previas.finalizarStatus(previaId, "falhou");
        const detalhe = error instanceof Error ? error.message : "Erro ao executar a acao confirmada.";
        await this.registrarHistoricoSilencioso(
          usuarioId,
          `[Falha na confirmacao] ${previa.resumo.titulo}: ${previa.resumo.descricao}`,
          `Nao foi possivel concluir a acao: ${detalhe}`,
          "confirmacao",
        );
      }
      throw error;
    }
  }
}

export const iaService = new IaService();
