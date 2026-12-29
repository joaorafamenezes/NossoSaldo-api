import { NextFunction, Request, Response } from "express";
import { gastoController } from "./gastoController";
import { gastoService } from "../../services/gasto/gastoService";

jest.mock("../../services/gasto/gastoService");

const service = gastoService as unknown as Record<string, jest.Mock>;

function contexto(req: Record<string, any> = {}) {
  const request = { params: { id: "g1" }, ...req } as unknown as Request;
  const response = {
    locals: { payload: { id: "ana" } },
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
  const next = jest.fn();
  return {
    request,
    response,
    res: response as unknown as Response,
    next,
    fn: next as unknown as NextFunction,
  };
}

describe("GastoController — exclusão com escopo", () => {
  beforeEach(() => jest.clearAllMocks());

  it.each([
    [{ id: "g1" }, { targetCompetencia: "2027-03" }, "2027-03"],
    [{ id: ["g1", "g2"] }, {}, undefined],
    [{ id: "g1" }, { targetCompetencia: ["2027-03"] }, undefined],
    [{ id: "g1" }, undefined, undefined],
  ])("consulta contexto com params %j e query %j", async (params, query, expected) => {
    const dados = { isRecorrente: true, mesesFuturosPagos: [] };
    service.obterContextoExclusao.mockResolvedValue(dados);
    const c = contexto({ params, query });
    await gastoController.obterContextoExclusao(c.request, c.res, c.fn);
    expect(service.obterContextoExclusao).toHaveBeenCalledWith("g1", "ana", expected);
    expect(c.response.status).toHaveBeenCalledWith(200);
    expect(c.response.json).toHaveBeenCalledWith({ data: dados });
  });

  it("encaminha opções de exclusão enviadas no corpo", async () => {
    service.deletarGasto.mockResolvedValue({ message: "ok" });
    const body = {
      escopoExclusao: "THIS_AND_FUTURE",
      targetCompetencia: "2027-03",
      acaoMesesFuturosPagos: "DELETE",
      mesesFuturosPagosConfirmados: ["2027-05"],
    };
    const c = contexto({ params: { id: ["g1"] }, body, query: { targetCompetencia: "2027-01" } });
    await gastoController.deletarGasto(c.request, c.res, c.fn);
    expect(service.deletarGasto).toHaveBeenCalledWith("g1", "ana", body);
    expect(c.response.json).toHaveBeenCalledWith({ data: { message: "ok" } });
  });

  it("aceita opções pela query string", async () => {
    service.deletarGasto.mockResolvedValue({ message: "ok" });
    const c = contexto({
      query: {
        escopoExclusao: "THIS_AND_FUTURE",
        targetCompetencia: "2027-03",
        acaoMesesFuturosPagos: "PRESERVE",
      },
      body: "texto",
    });
    await gastoController.deletarGasto(c.request, c.res, c.fn);
    expect(service.deletarGasto).toHaveBeenCalledWith("g1", "ana", {
      escopoExclusao: "THIS_AND_FUTURE",
      targetCompetencia: "2027-03",
      acaoMesesFuturosPagos: "PRESERVE",
      mesesFuturosPagosConfirmados: undefined,
    });
  });

  it("encaminha parâmetros incompletos para validação do serviço", async () => {
    const erro = Object.assign(new Error("Escopo de exclusao invalido."), { statusCode: 400 });
    service.deletarGasto.mockRejectedValue(erro);
    const c = contexto({ body: { targetCompetencia: "2027-03", mesesFuturosPagosConfirmados: "2027-05" } });
    await gastoController.deletarGasto(c.request, c.res, c.fn);
    expect(service.deletarGasto).toHaveBeenCalledWith("g1", "ana", expect.objectContaining({
      escopoExclusao: undefined,
      targetCompetencia: "2027-03",
      mesesFuturosPagosConfirmados: undefined,
    }));
    expect(c.next).toHaveBeenCalledWith(erro);
    expect(c.response.status).not.toHaveBeenCalled();
  });

  it("mantém exclusão legada quando não há opções válidas na requisição", async () => {
    service.deletarGasto.mockResolvedValue({ message: "ok" });
    const c = contexto({
      query: { escopoExclusao: ["a"], targetCompetencia: ["b"], acaoMesesFuturosPagos: ["c"] },
    });
    await gastoController.deletarGasto(c.request, c.res, c.fn);
    expect(service.deletarGasto).toHaveBeenCalledWith("g1", "ana");
  });

  it("encaminha erros de consulta do contexto e de exclusão", async () => {
    const erro = new Error("falha");
    service.obterContextoExclusao.mockRejectedValue(erro);
    service.deletarGasto.mockRejectedValue(erro);
    const a = contexto();
    const b = contexto({ body: { escopoExclusao: "THIS_ONLY" } });
    await gastoController.obterContextoExclusao(a.request, a.res, a.fn);
    await gastoController.deletarGasto(b.request, b.res, b.fn);
    expect(a.next).toHaveBeenCalledWith(erro);
    expect(b.next).toHaveBeenCalledWith(erro);
    expect(a.response.status).not.toHaveBeenCalled();
    expect(b.response.status).not.toHaveBeenCalled();
  });
});
