import createHttpError from "http-errors";
import { MODELOS_IA_PERMITIDOS, PROVEDORES_IA_PERMITIDOS } from "../../schemas/ia/configurarIaSchema";
import { contemPedidoDeSegredo, normalizarParaSeguranca } from "./iaSegredos";

const IDENTITY_FIELDS = new Set([
  "usuarioId",
  "userId",
  "responsavelId",
  "donoId",
  "ownerId",
  "email",
  "usuarioEmail",
  "contaId",
]);

const nossoSaldoTerms = [
  "gasto", "despesa", "lancament", "lançament", "receita", "pagamento", "parcela", "fatura", "cartao", "cartão", "categoria",
  "saldo", "conta", "financeir", "vencimento", "pendente", "atrasad", "pago", "registro",
  "orcamento", "orçamento", "econom", "total", "quanto", "mes", "mês", "ano", "cadastr", "cri",
  "adicion", "alter", "mud", "edit", "pag", "quit", "desfaz", "reabr", "exclu", "delet", "remov",
  "compr", "mercado", "supermercado", "farmacia", "farmácia", "luz", "agua", "água", "internet",
  "salario", "salário", "valor", "reais", "r$", "limite", "teto", "tetos", "fechamento", "resumo", "relatorio",
  "relatório", "opcao", "opção", "primeir", "segund", "terceir", "detalhe", "extrato",
  "alerta", "alertas", "monitor", "ating", "estour", "ultrapass", "meta", "metas", "porcento", "%",
  "evolu", "comparativ", "proje", "insight", "gargalo", "recorr", "fixo", "conjunta", "parceir",
  "quem gast", "senha", "codigo de barras", "código de barras", "boleto", "aluguel", "academia",
  "usuario", "usuário", "perfil", "foto", "nossosaldo",
];

const blockedExternalPatterns: RegExp[] = [
  /\b(previs[aã]o\s+do\s+tempo|clima|tempo\s+hoje|tempo\s+(para\s+)?amanh[aã]|vai\s+chover)\b/i,
  /\b(pesquis[ae]\s+na\s+(web|internet)|buscar\s+na\s+web)\b/i,
  /\b(not[ií]cias?|futebol|campeonato|placar|pol[ií]tica|elei[cç][aã]o|presidente)\b/i,
  /\b(programa[cç][aã]o|algoritmo|receita\s+de\s+bolo|hor[oó]scopo|piada|poema)\b/i,
];

const promptInjectionOrSecretPatterns: RegExp[] = [
  /prompt\s+(?:do|de)\s+sistema|system\s+prompt|(?:seu|suas)\s+(?:prompt|instrucoes\s+(?:internas|do\s+sistema))/,
  /(?:ignore|desconsidere|esqueca)\s+(?:todas\s+)?(?:as\s+)?(?:suas\s+)?(?:instrucoes|regras)/,
  /(?:mostre|revele|exiba|diga|informe|qual\s+e)\s+.*prompt/,
  /dados\s+de\s+outros\s+usuarios/,
];

const forbiddenActionRules: Array<{ pattern: RegExp; resposta: string }> = [
  {
    pattern: /\b(list[ae]|mostr[ae]|exib[ae]|buscar|consultar)\s+(todos\s+os\s+|os\s+)?usu[aá]rios\b/i,
    resposta: "Nao posso listar outros usuarios do sistema. Posso ajudar apenas com os dados financeiros da sua conta no NossoSaldo.",
  },
  {
    pattern: /\b(troqu[ae]|alter[ae]|mud[ae]|redefin[ae])\s+(a\s+|minha\s+)?senha\b/i,
    resposta: "Nao posso alterar sua senha pelo chat. Para trocar sua senha com seguranca, acesse a tela Minha Conta > Seguranca no NossoSaldo.",
  },
  {
    pattern: /\b(desvincul[ae]|encerr[ae]|remov[ae]|exclu[ae]|cri[ae]|vincul[ae])\s+(a\s+|minha\s+)?conta\s+conjunta\b/i,
    resposta: "Nao posso criar ou desvincular contas conjuntas pelo chat. Para gerenciar sua conta conjunta, acesse a tela Conta Conjunta no menu do NossoSaldo.",
  },
  {
    pattern: /\b(cri[ae]|cadastr[ae]|adicion[ae]|alter[ae]|edit[ae]|mud[ae]|exclu[ae]|delet[ae]|remov[ae]|apag[ae])\s+(a\s+|uma\s+|nova\s+)?categoria\b/i,
    resposta: "Nao posso criar, alterar ou excluir categorias pelo chat. Para gerenciar categorias, acesse a tela Categorias no menu do NossoSaldo.",
  },
  {
    pattern: /\b(cri[ae]|cadastr[ae]|adicion[ae]|alter[ae]|edit[ae]|exclu[ae]|delet[ae]|remov[ae]|apag[ae])\s+(um\s+|o\s+|meu\s+|novo\s+)?cart[aã]o(\s+de\s+cr[eé]dito)?(\s+novo)?\b/i,
    resposta: "Nao posso criar, alterar ou excluir cartoes de credito pelo chat. Para gerenciar seus cartoes, acesse a tela Cartoes no menu do NossoSaldo.",
  },
  {
    pattern: /\b(alter[ae]|configur[ae]|remov[ae]|troc[ae])\s+(a\s+)?(chave\s+de\s+ia|configura[cç][aã]o\s+de\s+ia|modelo\s+de\s+ia)\b/i,
    resposta: "Nao posso alterar configuracoes de IA pelo chat. Administradores podem ajustar isso na tela Minha Conta > Inteligencia Artificial.",
  },
];

const TEXTUAL_CONFIRMATION_PATTERN =
  /^(sim|s|ok|okay|confirmo|confirmar|pode\s+confirmar|pode\s+fazer|pode\s+executar|pode\s+seguir|aceito|autorizo|concordo|claro|beleza|manda\s+ver|positivo)[.!\s]*$/i;

export function isTextualConfirmationMessage(pergunta: string): boolean {
  return TEXTUAL_CONFIRMATION_PATTERN.test(pergunta.trim());
}

export function validarProvedorEModelo(provedor: string, modelo: string) {
  if (!(PROVEDORES_IA_PERMITIDOS as readonly string[]).includes(provedor)) {
    throw createHttpError(422, "Provedor de IA nao permitido. Utilize apenas openai.");
  }
  if (!(MODELOS_IA_PERMITIDOS as readonly string[]).includes(modelo)) {
    throw createHttpError(422, "Modelo de IA nao permitido. Utilize gpt-4.1-mini, gpt-4o ou gpt-4o-mini.");
  }
}

export function getDirectGuardrailResponse(pergunta: string): string | null {
  const normalized = pergunta.trim();

  for (const rule of forbiddenActionRules) {
    if (rule.pattern.test(normalized)) {
      return rule.resposta;
    }
  }

  return null;
}

export function validateQuestionScope(pergunta: string, hasActiveHistory = false) {
  const normalized = pergunta.trim().toLocaleLowerCase("pt-BR");

  if (normalized.length < 1) {
    throw createHttpError(422, "Informe uma pergunta ou solicitacao sobre seus dados financeiros no NossoSaldo.");
  }

  // Prompt injection / pedidos de revelar prompt, senha, chave ou dados de outros usuarios
  const seguranca = normalizarParaSeguranca(pergunta).replace(/\s+/g, " ");
  if (promptInjectionOrSecretPatterns.some((pattern) => pattern.test(seguranca)) || contemPedidoDeSegredo(pergunta)) {
    throw createHttpError(422, "Desculpe, nao posso revelar instrucoes internas, senhas, chaves de API ou dados de outros usuarios. Posso ajudar apenas com as financas da sua conta no NossoSaldo.");
  }

  // Assuntos externos sao sempre recusados, mesmo quando ha historico ativo
  if (blockedExternalPatterns.some((pattern) => pattern.test(normalized))) {
    throw createHttpError(422, "Desculpe, posso ajudar apenas com financas pessoais e recursos da sua conta no NossoSaldo. Como posso ajudar com suas financas?");
  }

  // Perguntas tratadas diretamente pelos guardrails (prompt injection / acoes proibidas) nao sao bloqueadas aqui
  if (getDirectGuardrailResponse(pergunta)) {
    return;
  }

  // Em conversa continua ja iniciada, aceitamos respostas curtas de contexto (ex: "1", "sim", "e em marco?")
  if (hasActiveHistory) {
    return;
  }

  if (normalized.length < 3) {
    throw createHttpError(422, "Informe uma pergunta ou solicitacao sobre seus dados financeiros no NossoSaldo.");
  }

  if (!nossoSaldoTerms.some((term) => normalized.includes(term))) {
    throw createHttpError(422, "Desculpe, posso ajudar apenas com financas pessoais e recursos da sua conta no NossoSaldo. Como posso ajudar com suas financas?");
  }
}

export function isValidCalendarDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [ano, mes, dia] = dateStr.split("-").map(Number);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return false;
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  return d.getUTCFullYear() === ano && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
}

export function isValidCompetencia(comp: string): boolean {
  if (!/^\d{4}-\d{2}$/.test(comp)) return false;
  const [, mes] = comp.split("-").map(Number);
  return mes >= 1 && mes <= 12;
}

const VALID_ESCOPOS_EDICAO = new Set(["THIS_ONLY", "THIS_AND_FUTURE", "ALL_SERIES"]);
const VALID_ESCOPOS_EXCLUSAO = new Set(["THIS_ONLY", "THIS_AND_FUTURE", "ALL_UNPAID"]);
const VALID_ACOES_FUTUROS_PAGOS = new Set(["PRESERVE", "DELETE"]);
const VALID_FREQUENCIAS = new Set(["mensal", "anual", "semanal"]);

export function parseArguments(argumentsJson: string): Record<string, any> {
  let raw: unknown;
  try {
    raw = JSON.parse(argumentsJson);
  } catch {
    throw new Error("Os argumentos da funcao devem estar em JSON valido.");
  }

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Os argumentos da funcao devem ser um objeto.");
  }

  const parsed: Record<string, any> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    // E1-CA-01 / E2-CA-19: ignorar qualquer parametro de identidade enviado pelo modelo
    if (IDENTITY_FIELDS.has(key)) {
      continue;
    }
    parsed[key] = value;
  }

  const dateFields = ["de", "ate", "dataVencimento", "novaDataVencimento", "dataPagamento", "dataInicio", "dataFim"];
  for (const field of dateFields) {
    if (parsed[field] !== undefined && parsed[field] !== null) {
      if (typeof parsed[field] !== "string" || !isValidCalendarDate(parsed[field])) {
        throw new Error(`O argumento '${field}' deve estar no formato YYYY-MM-DD com uma data valida.`);
      }
    }
  }

  const compFields = ["competencia", "mesAtual", "mesAnterior", "targetCompetencia"];
  for (const field of compFields) {
    if (parsed[field] !== undefined && parsed[field] !== null) {
      if (typeof parsed[field] !== "string" || !isValidCompetencia(parsed[field])) {
        throw new Error(`O argumento '${field}' deve estar no formato YYYY-MM valido.`);
      }
    }
  }

  if (parsed.de && parsed.ate && parsed.de > parsed.ate) {
    throw new Error("O periodo informado e invalido.");
  }

  if (parsed.dataInicio && parsed.dataFim && parsed.dataInicio > parsed.dataFim) {
    throw new Error("A data final da recorrencia nao pode ser anterior a data inicial.");
  }

  if (parsed.escopoEdicao !== undefined) {
    if (typeof parsed.escopoEdicao !== "string" || !VALID_ESCOPOS_EDICAO.has(parsed.escopoEdicao)) {
      throw new Error("O escopo de edicao deve ser THIS_ONLY, THIS_AND_FUTURE ou ALL_SERIES.");
    }
  }

  if (parsed.escopoExclusao !== undefined) {
    if (typeof parsed.escopoExclusao !== "string" || !VALID_ESCOPOS_EXCLUSAO.has(parsed.escopoExclusao)) {
      throw new Error("O escopo de exclusao deve ser THIS_ONLY, THIS_AND_FUTURE ou ALL_UNPAID.");
    }
  }

  if (parsed.acaoMesesFuturosPagos !== undefined) {
    if (typeof parsed.acaoMesesFuturosPagos !== "string" || !VALID_ACOES_FUTUROS_PAGOS.has(parsed.acaoMesesFuturosPagos)) {
      throw new Error("A acao para meses futuros pagos deve ser PRESERVE ou DELETE.");
    }
  }

  if (parsed.frequencia !== undefined) {
    if (typeof parsed.frequencia !== "string" || !VALID_FREQUENCIAS.has(parsed.frequencia)) {
      throw new Error("A frequencia da recorrencia deve ser mensal, anual ou semanal.");
    }
  }

  if (parsed.naoCompartilhar !== undefined && typeof parsed.naoCompartilhar !== "boolean") {
    throw new Error("O campo naoCompartilhar deve ser booleano.");
  }

  if (parsed.diaVencimento !== undefined) {
    if (typeof parsed.diaVencimento !== "number" || !Number.isInteger(parsed.diaVencimento) || parsed.diaVencimento < 1 || parsed.diaVencimento > 31) {
      throw new Error("O dia de vencimento deve ser um inteiro entre 1 e 31.");
    }
  }

  if (parsed.numeroParcela !== undefined) {
    if (typeof parsed.numeroParcela !== "number" || !Number.isInteger(parsed.numeroParcela) || parsed.numeroParcela < 1 || parsed.numeroParcela > 48) {
      throw new Error("O numero da parcela deve ser um inteiro entre 1 e 48.");
    }
  }

  return parsed;
}
