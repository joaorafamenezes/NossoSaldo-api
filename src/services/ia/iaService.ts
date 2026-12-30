import createHttpError from "http-errors";
import { gastoRepository } from "../../repositories/gasto/gastoRepository";
import { LlmProviderPort } from "../../ports/outbound/llmProviderPort";
import { OpenAiProvider } from "../../adapters/outbound/openai/openAiProvider";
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
  parseArguments,
  validarProvedorEModelo,
  validateQuestionScope,
} from "./iaGuardrails";
import { financialTools } from "./iaTools";

type GastoRepository = Pick<typeof gastoRepository, "listarGastosPorResponsavelId"> & {
  buscarGastoPorId?: (id: string) => Promise<any>;
};

type GastoResolucao =
  | { status: "ok"; gasto: any }
  | { status: "nao_encontrado" }
  | { status: "outro_usuario" }
  | { status: "ambiguo"; opcoes: Array<{ id: string; descricao: string; valor: number; dataVencimento: any; status: string }> };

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

function dateOnly(value: unknown) {
  if (!value) return null;
  const date = new Date(value as string | Date);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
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
  ) {
    this.usaGastoServiceParaListagem =
      gastos === gastoRepository
      || (gastoServ !== defaultGastoService && typeof (gastoServ as any)?.listarGastosPorResponsavelId === "function");
  }

  private async carregarGastosAutorizados(usuarioId: string, filtros?: { de?: string; ate?: string }) {
    let lista: any[];
    if (this.usaGastoServiceParaListagem && typeof (this.gastoServ as any)?.listarGastosPorResponsavelId === "function") {
      lista = await this.gastoServ.listarGastosPorResponsavelId(usuarioId, filtros);
    } else {
      lista = await this.gastos.listarGastosPorResponsavelId(usuarioId, filtros);
    }
    // Defesa em profundidade: nunca incluir item privado de outro usuario
    return lista.filter((g: any) => !g.responsavelId || g.responsavelId === usuarioId || !g.naoCompartilhar);
  }

  private async obterParceirosAtivos(usuarioId: string): Promise<Set<string>> {
    const parceiros = new Set<string>();
    if (!this.contaConjuntaServ || typeof this.contaConjuntaServ.listarContasConjuntasPorUsuarioId !== "function") {
      return parceiros;
    }
    // Em testes unitarios legados com mocks parciais, evitar chamada real ao Prisma se gastoRepo foi mockado e contaConjuntaServ e o default
    if (this.gastos !== gastoRepository && this.contaConjuntaServ === defaultContaConjuntaService) {
      return parceiros;
    }
    try {
      const contas = await this.contaConjuntaServ.listarContasConjuntasPorUsuarioId(usuarioId);
      for (const conta of contas ?? []) {
        if (conta.usuario1Id && conta.usuario1Id !== usuarioId) parceiros.add(conta.usuario1Id);
        if (conta.usuario2Id && conta.usuario2Id !== usuarioId) parceiros.add(conta.usuario2Id);
      }
    } catch {
      return parceiros;
    }
    return parceiros;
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

      // E1-CA-02 e E1-CA-03: sem acesso -> sempre "nao_encontrado" (nunca revelar status, valor ou descricao)
      return { status: "nao_encontrado" };
    };

    if (gastoId) {
      const naLista = gastosBase.find((g: any) => g.id === gastoId);
      if (naLista) {
        return verificarAcesso(naLista);
      }

      if (typeof this.gastos.buscarGastoPorId === "function") {
        const gasto = await this.gastos.buscarGastoPorId(gastoId);
        return verificarAcesso(gasto);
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

  private async resolverFatura(usuarioId: string, faturaId?: string, cartaoTermo?: string, competencia?: string) {
    if (faturaId) {
      if (typeof this.faturaServ?.buscarExtratoFatura === "function") {
        try {
          const extrato = await this.faturaServ.buscarExtratoFatura(faturaId, usuarioId);
          if (extrato) return extrato;
        } catch {
          return null;
        }
      }
      if (typeof this.faturaServ?.listarFaturasPorUsuario === "function") {
        try {
          const faturas = await this.faturaServ.listarFaturasPorUsuario(usuarioId);
          const encontrada = faturas.find((f: any) => f.id === faturaId);
          return encontrada ?? null;
        } catch {
          return null;
        }
      }
      return null;
    }

    try {
      const faturas = await this.faturaServ.listarFaturasPorUsuario(usuarioId);
      let filtradas = faturas;

      if (cartaoTermo) {
        const cartao = await this.resolverCartao(usuarioId, cartaoTermo);
        if (!cartao) {
          return { __cartaoNaoEncontrado: cartaoTermo };
        }
        filtradas = filtradas.filter((f: any) => f.cartaoCreditoId === cartao.id);
      }

      if (competencia) {
        filtradas = filtradas.filter((f: any) => {
          const compDate = new Date(f.competencia);
          const compStr = `${compDate.getUTCFullYear()}-${String(compDate.getUTCMonth() + 1).padStart(2, "0")}`;
          return compStr === competencia || f.competencia === competencia;
        });
      }

      return filtradas.length > 0 ? filtradas[0] : null;
    } catch {
      return null;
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

  async consultar(pergunta: string, usuarioId: string) {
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

    validateQuestionScope(pergunta, historicoRecente.length > 0);

    // Guardrail deterministico para tentativas de prompt injection e acoes fora do escopo (E1-CA-10, E1-CA-16)
    const respostaDireta = getDirectGuardrailResponse(pergunta);
    if (respostaDireta) {
      const historico = this.conversas?.criar
        ? await this.conversas.criar({
            usuarioId,
            pergunta,
            resposta: respostaDireta,
            provedor: "openai",
            modelo: "guardrail",
          })
        : { id: "guardrail", createdAt: new Date() };

      return {
        resposta: respostaDireta,
        provedor: "openai",
        modelo: "guardrail",
        historicoId: historico?.id ?? "guardrail",
        criadaEm: historico?.createdAt ?? new Date(),
        acaoRealizada: null,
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

    let acaoRealizada: { tipo: string; payload?: any } | null = null;

    const resposta = await provider.responderComFuncoes({
      question: pergunta,
      history: historicoRecente,
      tools: financialTools,
      execute: async (name, argumentsJson) => {
        const args = parseArguments(argumentsJson);

        // --- 1. Consultas de Lançamentos e Resumos ---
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

        // --- 3. Criação e Mutação de Gastos (E1-CA-05, E1-CA-06, E1-CA-20) ---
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

          // E1-CA-06: categoria informada e nao encontrada nao e substituida por "Geral"
          let categoriaId: string | undefined;
          if (args.categoria) {
            const cat = await this.resolverCategoria(args.categoria);
            if (!cat) {
              return { erro: `Categoria '${args.categoria}' nao encontrada. Informe uma categoria existente.` };
            }
            categoriaId = cat.id;
          } else {
            categoriaId = (await this.resolverCategoria("Geral"))?.id;
          }

          // E1-CA-06: cartao informado e nao encontrado nao e ignorado/substituido
          let cartaoCreditoId: string | undefined;
          if (args.cartao) {
            const cartao = await this.resolverCartao(usuarioId, args.cartao);
            if (!cartao) {
              return { erro: `Cartao de credito '${args.cartao}' nao encontrado. Informe um cartao existente.` };
            }
            cartaoCreditoId = cartao.id;
          }

          const dataVencimento = args.dataVencimento ? new Date(args.dataVencimento) : new Date();
          const competencia = new Date(Date.UTC(dataVencimento.getUTCFullYear(), dataVencimento.getUTCMonth(), 1));
          const status = args.status === "pago" ? "pago" : "pendente";
          const dataPagamento = status === "pago"
            ? new Date(args.dataPagamento ?? args.dataVencimento ?? dataVencimento)
            : undefined;

          const created = await this.gastoServ.criarGastoUsuarioLogado({
            descricao,
            tipo,
            status,
            origemLancamento: numParcelas > 1 ? "parcelado" : "unico",
            numeroParcelas: numParcelas,
            naoCompartilhar: false,
            valor,
            competencia,
            dataVencimento,
            dataPagamento,
            observacao: args.observacao ?? undefined,
            categoriaId: categoriaId as string,
            cartaoCreditoId,
            responsavelId: usuarioId,
          });

          acaoRealizada = { tipo: "gasto_criado", payload: created };
          return {
            sucesso: true,
            mensagem: `Gasto '${descricao}' de R$ ${valor.toFixed(2)} cadastrado com sucesso.`,
            gasto: created,
          };
        }

        if (name === "alterar_gasto") {
          const resolucao = await this.resolverGasto(usuarioId, args.gastoId, args.buscaDescricao, "escrita", gastosBase);
          if (resolucao.status === "nao_encontrado") {
            return { erro: "Lancamento nao encontrado." };
          }
          if (resolucao.status === "outro_usuario") {
            return { erro: "Nao e possivel alterar lancamentos de outro usuario." };
          }
          if (resolucao.status === "ambiguo") {
            return { erro: "Foram encontrados multiplos lancamentos com essa descricao. Informe qual deles deseja alterar.", opcoes: resolucao.opcoes };
          }

          const gasto = resolucao.gasto;
          if (isGastoRecorrente(gasto)) {
            return {
              erro: "Para editar um lancamento recorrente escolhendo o escopo (apenas este mes, deste mes em diante ou toda a serie), utilize a tela de Lancamentos do NossoSaldo.",
            };
          }

          const alteracoes: any = {};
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
            alteracoes.dataVencimento = new Date(args.novaDataVencimento);
            alteracoes.competencia = new Date(Date.UTC(alteracoes.dataVencimento.getUTCFullYear(), alteracoes.dataVencimento.getUTCMonth(), 1));
          }
          if (args.novaCategoria) {
            const cat = await this.resolverCategoria(args.novaCategoria);
            if (!cat) {
              return { erro: `Categoria '${args.novaCategoria}' nao encontrada. Nenhuma alteracao foi salva.` };
            }
            alteracoes.categoriaId = cat.id;
          }

          const updated = await this.gastoServ.atualizarGasto(gasto.id, alteracoes, usuarioId);
          acaoRealizada = { tipo: "gasto_alterado", payload: updated };
          return {
            sucesso: true,
            mensagem: `Gasto '${gasto.descricao}' atualizado com sucesso.`,
            gastoAtualizado: updated,
          };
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
          const dataPagamento = args.dataPagamento ? new Date(args.dataPagamento) : new Date();
          const pago = await this.gastoServ.pagarGasto(gasto.id, { dataPagamento }, usuarioId);
          acaoRealizada = { tipo: "gasto_pago", payload: pago };
          return {
            sucesso: true,
            mensagem: `Gasto '${gasto.descricao}' de R$ ${Number(gasto.valor).toFixed(2)} marcado como pago.`,
            gasto: pago,
          };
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
          const reaberto = await this.gastoServ.reabrirGasto(gasto.id, usuarioId);
          acaoRealizada = { tipo: "pagamento_desfeito", payload: reaberto };
          return {
            sucesso: true,
            mensagem: `Pagamento do gasto '${gasto.descricao}' desfeito. Status alterado para pendente.`,
            gasto: reaberto,
          };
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
          // E1-CA-20 / E1-BDD-27: nao excluir serie inteira de recorrencia sem escopo antes do E2
          if (isGastoRecorrente(gasto)) {
            return {
              erro: "Para excluir um lancamento recorrente escolhendo o escopo (apenas este mes, deste mes em diante ou todas as vigencias nao pagas), utilize a tela de Lancamentos do NossoSaldo.",
            };
          }

          await this.gastoServ.deletarGasto(gasto.id, usuarioId);
          acaoRealizada = { tipo: "gasto_excluido", payload: { id: gasto.id, descricao: gasto.descricao } };
          return {
            sucesso: true,
            mensagem: `Gasto '${gasto.descricao}' excluido com sucesso.`,
          };
        }

        // --- 4. Categorias & Tetos Orçamentários ---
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

        if (name === "criar_categoria") {
          const descricao = typeof args.descricao === "string" ? args.descricao.trim() : "";
          if (!descricao) {
            return { erro: "A descricao da categoria e obrigatoria." };
          }
          if (args.teto !== undefined && args.teto !== null && (!Number.isFinite(Number(args.teto)) || Number(args.teto) < 0)) {
            return { erro: "O teto da categoria deve ser um numero maior ou igual a zero." };
          }
          const cat = await this.categoriaServ.criarCategoria({
            descricao,
            teto: args.teto !== undefined ? (args.teto !== null ? Number(args.teto) : null) : undefined,
            cor: args.cor || "#10B981",
            iconName: args.icone || args.iconName || "Folder",
          });
          acaoRealizada = { tipo: "categoria_criada", payload: cat };
          return {
            sucesso: true,
            mensagem: `Categoria '${cat.descricao}' criada com sucesso${cat.teto ? ` com teto de R$ ${Number(cat.teto).toFixed(2)}` : ""}.`,
            categoria: cat,
          };
        }

        if (name === "alterar_categoria") {
          const cat = await this.resolverCategoria(args.categoriaId || args.nomeAtual || args.buscaDescricao);
          if (!cat) {
            return { erro: "Categoria nao encontrada para alteracao." };
          }

          const alteracoes: any = {};
          if (args.novaDescricao) alteracoes.descricao = args.novaDescricao;
          if (args.novaCor) alteracoes.cor = args.novaCor;
          if (args.novoIcone || args.novoIconName) alteracoes.iconName = args.novoIcone || args.novoIconName;
          if (args.novoTeto !== undefined) alteracoes.teto = args.novoTeto !== null ? Number(args.novoTeto) : null;
          if (args.teto !== undefined) alteracoes.teto = args.teto !== null ? Number(args.teto) : null;

          const updated = await this.categoriaServ.atualizarCategoria(cat.id, alteracoes);
          acaoRealizada = { tipo: "categoria_alterada", payload: updated };
          return {
            sucesso: true,
            mensagem: `Categoria '${updated.descricao}' atualizada com sucesso.`,
            categoria: updated,
          };
        }

        // --- 5. Cartões de Crédito & Faturas (D11-B, E1-CA-04, E1-BDD-31, E1-BDD-32) ---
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
          const fatura = await this.resolverFatura(usuarioId, args.faturaId, args.cartao, args.competencia);
          if (!fatura) {
            return { erro: "Fatura nao encontrada." };
          }
          if ((fatura as any).__cartaoNaoEncontrado) {
            return { erro: `Cartao de credito '${(fatura as any).__cartaoNaoEncontrado}' nao encontrado.` };
          }

          const extrato = await this.faturaServ.buscarExtratoFatura(fatura.id, usuarioId);
          return filtrarExtratoPrivado(extrato, usuarioId);
        }

        if (name === "pagar_fatura_cartao") {
          const fatura = await this.resolverFatura(usuarioId, args.faturaId, args.cartao, args.competencia);
          if (!fatura) {
            return { erro: "Fatura nao encontrada." };
          }
          if ((fatura as any).__cartaoNaoEncontrado) {
            return { erro: `Cartao de credito '${(fatura as any).__cartaoNaoEncontrado}' nao encontrado.` };
          }

          const dataPagamento = args.dataPagamento ? new Date(args.dataPagamento) : new Date();
          const paga = await this.faturaServ.pagarFatura(fatura.id, { dataPagamento }, usuarioId);
          acaoRealizada = { tipo: "fatura_paga", payload: paga };
          return {
            sucesso: true,
            mensagem: `Fatura paga com sucesso. Valor total: R$ ${Number(fatura.valorTotal).toFixed(2)}.`,
            fatura: paga,
          };
        }

        if (name === "reabrir_fatura_cartao") {
          const fatura = await this.resolverFatura(usuarioId, args.faturaId, args.cartao, args.competencia);
          if (!fatura) {
            return { erro: "Fatura nao encontrada." };
          }
          if ((fatura as any).__cartaoNaoEncontrado) {
            return { erro: `Cartao de credito '${(fatura as any).__cartaoNaoEncontrado}' nao encontrado.` };
          }

          const reaberta = await this.faturaServ.reabrirFatura(fatura.id, usuarioId);
          acaoRealizada = { tipo: "fatura_reaberta", payload: reaberta };
          return {
            sucesso: true,
            mensagem: "Fatura reaberta com sucesso. Todos os lancamentos foram retornados para pendente.",
            fatura: reaberta,
          };
        }

        throw new Error("Funcao financeira nao autorizada.");
      },
    });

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
      acaoRealizada,
    };
  }
}

export const iaService = new IaService();
