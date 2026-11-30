import nodemailer from "nodemailer";

jest.mock("nodemailer", () => ({
  __esModule: true,
  default: {
    createTransport: jest.fn(),
  },
}));

describe("mailer", () => {
  const sendMail = jest.fn().mockResolvedValue({ messageId: "mensagem-1" });

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.SMTP_HOST = "smtp.example.com";
    process.env.SMTP_PORT = "587";
    process.env.SMTP_SECURE = "false";
    process.env.SMTP_USER = "usuario";
    process.env.SMTP_PASS = "segredo";
    process.env.SMTP_FROM = "NossoSaldo <nao-responda@example.com>";
    process.env.NODE_ENV = "test";
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });
  });

  it("should send verification and password reset without file or raw content", async () => {
    process.env.NODE_ENV = "production";
    const { mailer } = await import("./mailer");

    await mailer.sendEmailVerificationEmail({
      to: "joao@example.com",
      nome: "Joao",
      verificationUrl: "https://nossosaldo.example/validar-email?token=abc",
      expiresInMinutes: 60,
    });
    await mailer.sendPasswordResetEmail({
      to: "joao@example.com",
      nome: "Joao",
      validationUrl: "https://nossosaldo.example/redefinir-senha?token=abc",
      expiresInMinutes: 60,
    });

    expect(sendMail).toHaveBeenCalledTimes(2);
    for (const [mensagem] of sendMail.mock.calls) {
      expect(mensagem.attachments).toBeUndefined();
      expect(mensagem.raw).toBeUndefined();
      expect(mensagem.path).toBeUndefined();
      expect(mensagem.html).not.toMatch(/file:\/\//);
      expect(mensagem.to).toBe("joao@example.com");
    }
  });

  it("should reject a send failure without leaving the process", async () => {
    sendMail.mockRejectedValueOnce(new Error("endereco invalido"));
    const { mailer } = await import("./mailer");

    await expect(
      mailer.sendPasswordResetEmail({
        to: "nao-e-email",
        nome: "Joao",
        validationUrl: "https://nossosaldo.example/redefinir-senha?token=abc",
        expiresInMinutes: 60,
      }),
    ).rejects.toThrow("endereco invalido");
  });
});