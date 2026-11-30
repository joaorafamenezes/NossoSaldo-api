const QUINZE_MINUTOS_MS = 15 * 60 * 1000;
const UMA_HORA_MS = 60 * 60 * 1000;

export const LIMITE_LOGIN = 5;
export const JANELA_LOGIN_MS = QUINZE_MINUTOS_MS;
export const LIMITE_RECUPERACAO = 3;
export const JANELA_RECUPERACAO_MS = UMA_HORA_MS;
export const LIMITE_CONSULTA_IA = 20;
export const JANELA_CONSULTA_IA_MS = UMA_HORA_MS;

export const MENSAGEM_LIMITE = "Muitas tentativas. Tente novamente mais tarde.";

type Relogio = () => number;

export function normalizarEmail(email: string) {
  return email.trim().toLowerCase();
}

export function chaveDeLogin(email: string, ip: string) {
  return `login:${normalizarEmail(email)}|${ip}`;
}

export function chaveDeRecuperacao(email: string) {
  return `recuperacao:${normalizarEmail(email)}`;
}

export function chaveDeConsultaIa(usuarioId: string) {
  return `ia:${usuarioId}`;
}

export function criarRegistroDeTentativas(relogio: Relogio = Date.now) {
  const chaves = new Map<string, number[]>();

  function vigentes(chave: string, janelaMs: number, agora: number) {
    const momentos = (chaves.get(chave) ?? []).filter((momento) => agora - momento < janelaMs);
    if (momentos.length === 0) {
      chaves.delete(chave);
    } else {
      chaves.set(chave, momentos);
    }
    return momentos;
  }

  return {
    bloqueado(chave: string, limite: number, janelaMs: number) {
      return vigentes(chave, janelaMs, relogio()).length >= limite;
    },
    registrar(chave: string, janelaMs: number) {
      const agora = relogio();
      const momentos = vigentes(chave, janelaMs, agora);
      momentos.push(agora);
      chaves.set(chave, momentos);
    },
    zerar(chave: string) {
      chaves.delete(chave);
    },
    limpar() {
      chaves.clear();
    },
  };
}

export const tentativas = criarRegistroDeTentativas();
