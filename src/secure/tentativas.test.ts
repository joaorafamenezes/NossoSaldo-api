import {
  LIMITE_CONSULTA_IA,
  LIMITE_LOGIN,
  LIMITE_RECUPERACAO,
  JANELA_CONSULTA_IA_MS,
  JANELA_LOGIN_MS,
  JANELA_RECUPERACAO_MS,
  chaveDeConsultaIa,
  chaveDeLogin,
  chaveDeRecuperacao,
  criarRegistroDeTentativas,
} from "./tentativas";

describe("registro de tentativas", () => {
  it("bloqueia o login so depois de cinco falhas e zera no acerto", () => {
    let agora = 1_000;
    const registro = criarRegistroDeTentativas(() => agora);
    const chave = chaveDeLogin("  Joao@Example.com ", "203.0.113.10");

    for (let falha = 0; falha < LIMITE_LOGIN; falha += 1) {
      expect(registro.bloqueado(chave, LIMITE_LOGIN, JANELA_LOGIN_MS)).toBe(false);
      registro.registrar(chave, JANELA_LOGIN_MS);
    }

    expect(registro.bloqueado(chave, LIMITE_LOGIN, JANELA_LOGIN_MS)).toBe(true);
    expect(registro.bloqueado(chaveDeLogin("outro@example.com", "203.0.113.10"), LIMITE_LOGIN, JANELA_LOGIN_MS)).toBe(false);
    expect(registro.bloqueado(chaveDeLogin("joao@example.com", "203.0.113.11"), LIMITE_LOGIN, JANELA_LOGIN_MS)).toBe(false);

    registro.zerar(chave);
    expect(registro.bloqueado(chave, LIMITE_LOGIN, JANELA_LOGIN_MS)).toBe(false);
  });

  it("libera o login quando a janela de quinze minutos acaba", () => {
    let agora = 1_000;
    const registro = criarRegistroDeTentativas(() => agora);
    const chave = chaveDeLogin("joao@example.com", "203.0.113.10");

    for (let falha = 0; falha < LIMITE_LOGIN; falha += 1) {
      registro.registrar(chave, JANELA_LOGIN_MS);
    }

    agora += JANELA_LOGIN_MS;
    expect(registro.bloqueado(chave, LIMITE_LOGIN, JANELA_LOGIN_MS)).toBe(false);
  });

  it("bloqueia a quarta recuperacao do mesmo e-mail dentro de uma hora", () => {
    const registro = criarRegistroDeTentativas(() => 5_000);
    const chave = chaveDeRecuperacao("JOAO@example.com");

    for (let pedido = 0; pedido < LIMITE_RECUPERACAO; pedido += 1) {
      expect(registro.bloqueado(chave, LIMITE_RECUPERACAO, JANELA_RECUPERACAO_MS)).toBe(false);
      registro.registrar(chave, JANELA_RECUPERACAO_MS);
    }

    expect(registro.bloqueado(chave, LIMITE_RECUPERACAO, JANELA_RECUPERACAO_MS)).toBe(true);
  });

  it("bloqueia a vigesima primeira consulta do mesmo usuario", () => {
    const registro = criarRegistroDeTentativas(() => 5_000);
    const chave = chaveDeConsultaIa("usuario-1");

    for (let consulta = 0; consulta < LIMITE_CONSULTA_IA; consulta += 1) {
      expect(registro.bloqueado(chave, LIMITE_CONSULTA_IA, JANELA_CONSULTA_IA_MS)).toBe(false);
      registro.registrar(chave, JANELA_CONSULTA_IA_MS);
    }

    expect(registro.bloqueado(chave, LIMITE_CONSULTA_IA, JANELA_CONSULTA_IA_MS)).toBe(true);
    expect(registro.bloqueado(chaveDeConsultaIa("usuario-2"), LIMITE_CONSULTA_IA, JANELA_CONSULTA_IA_MS)).toBe(false);
  });
});
