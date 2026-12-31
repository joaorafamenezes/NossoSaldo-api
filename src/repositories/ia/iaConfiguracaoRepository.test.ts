import { PrismaIaConfiguracaoRepository } from "./iaConfiguracaoRepository";

describe("PrismaIaConfiguracaoRepository", () => {
  it("E1-BDD-11: retorna null quando usuario nao tem chave propria e nenhum ADMIN configurou chave (nao faz fallback para outro usuario comum)", async () => {
    const prismaMock = {
      iaConfiguracao: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    const repo = new PrismaIaConfiguracaoRepository(prismaMock as any);

    const ativa = await repo.buscarConfiguracaoAtiva("ana-id");

    expect(ativa).toBeNull();
    expect(prismaMock.iaConfiguracao.findUnique).toHaveBeenCalledWith({ where: { usuarioId: "ana-id" } });
    expect(prismaMock.iaConfiguracao.findFirst).toHaveBeenCalledTimes(1);
    expect(prismaMock.iaConfiguracao.findFirst).toHaveBeenCalledWith({
      where: { usuario: { perfil: "ADMIN" } },
      orderBy: { updatedAt: "desc" },
    });
  });

  it("usa a chave global de ADMIN quando o usuario nao tem chave propria", async () => {
    const adminConfig = { usuarioId: "admin-1", provedor: "openai", modelo: "gpt-4o" };
    const prismaMock = {
      iaConfiguracao: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(adminConfig),
      },
    };
    const repo = new PrismaIaConfiguracaoRepository(prismaMock as any);

    await expect(repo.buscarConfiguracaoAtiva("ana-id")).resolves.toEqual(adminConfig);
  });

  it("prioriza a chave do proprio usuario quando existente", async () => {
    const userConfig = { usuarioId: "ana-id", provedor: "openai", modelo: "gpt-4.1-mini" };
    const prismaMock = {
      iaConfiguracao: {
        findUnique: jest.fn().mockResolvedValue(userConfig),
        findFirst: jest.fn(),
      },
    };
    const repo = new PrismaIaConfiguracaoRepository(prismaMock as any);

    await expect(repo.buscarConfiguracaoAtiva("ana-id")).resolves.toEqual(userConfig);
    expect(prismaMock.iaConfiguracao.findFirst).not.toHaveBeenCalled();
  });
});
