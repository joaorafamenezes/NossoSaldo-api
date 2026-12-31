import joi from "joi";

export const PROVEDORES_IA_PERMITIDOS = ["openai"] as const;
export const MODELOS_IA_PERMITIDOS = ["gpt-4.1-mini", "gpt-4o", "gpt-4o-mini"] as const;

const configurarIaSchema = joi.object({
  apiKey: joi.string().trim().min(10).max(300).required().messages({
    "string.empty": "O campo 'apiKey' e obrigatorio.",
    "string.min": "A chave de API parece invalida.",
    "string.max": "A chave de API excede o tamanho permitido.",
    "any.required": "O campo 'apiKey' e obrigatorio.",
  }),
  modelo: joi.string().trim().valid(...MODELOS_IA_PERMITIDOS).optional().messages({
    "any.only": "Modelo de IA nao permitido. Utilize gpt-4.1-mini, gpt-4o ou gpt-4o-mini.",
  }),
  provedor: joi.string().trim().valid(...PROVEDORES_IA_PERMITIDOS).optional().messages({
    "any.only": "Provedor de IA nao permitido. Utilize apenas openai.",
  }),
});

export { configurarIaSchema };
