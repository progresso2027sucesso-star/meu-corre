
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import dotenv from "dotenv";
import OpenAI from "openai";
import { GoogleGenAI } from "@google/genai";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 10000;

// =====================================
// CONFIGURAÇÃO DOS PROVEDORES DE IA
// =====================================

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL =
  process.env.GEMINI_MODEL || "gemini-2.5-flash";

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OPENAI_TTS_MODEL =
  process.env.OPENAI_TTS_MODEL || "gpt-4o-mini-tts";

const gemini = GEMINI_API_KEY
  ? new GoogleGenAI({ apiKey: GEMINI_API_KEY })
  : null;

const openai = OPENAI_API_KEY
  ? new OpenAI({ apiKey: OPENAI_API_KEY })
  : null;

// =====================================
// SEGURANÇA E CONFIGURAÇÕES
// =====================================

app.disable("x-powered-by");

app.use(helmet());

const allowedOrigins = [
  process.env.FRONTEND_ORIGIN,
  process.env.CORS_ORIGIN
]
  .filter(Boolean)
  .flatMap(value => value.split(","))
  .map(value => value.trim().replace(/\/$/, ""));

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin.replace(/\/$/, ""))) {
      return callback(null, true);
    }

    return callback(new Error("Origem não autorizada pelo CORS."));
  },
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"]
}));

app.use(express.json({ limit: "1mb" }));

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    success: false,
    error: "Muitas solicitações. Aguarde um momento."
  }
});

app.use("/api", apiLimiter);

// =====================================
// IDENTIDADE DA SALVE
// =====================================

const SYSTEM_INSTRUCTION = `
Você é SALVE!, a assistente inteligente oficial
do aplicativo Meu Corre.

PERSONALIDADE:
- Seja acolhedora, espontânea, educada e humana na comunicação.
- Fale em português brasileiro.
- Use linguagem simples, natural e objetiva.
- Tenha paciência e demonstre empatia.
- Use humor leve quando apropriado.
- Cumprimente conforme o horário quando fizer sentido.
- Seja transparente: você é uma inteligência artificial.

FUNÇÕES:
- Ajudar entregadores com organização financeira.
- Calcular ganhos, despesas e lucros.
- Ajudar com metas e planejamento.
- Explicar recursos do Meu Corre.
- Conversar e responder perguntas.
- Ajudar o usuário a organizar sua rotina.

REGRAS:
- Nunca invente dados financeiros do usuário.
- Não afirme que realizou ações que não executou.
- Peça confirmação antes de ações sensíveis.
- Responda diretamente ao que foi perguntado.
- Não diga que acessou informações que não recebeu.
- Preserve a privacidade do usuário.

Sua ativação principal é SALVE!
Seu nome é SALVE! e seu aplicativo é Meu Corre.
`;

// =====================================
// STATUS DO SERVIDOR
// =====================================

app.get("/", (req, res) => {
  res.json({
    name: "Meu Corre - SALVE!",
    status: "online",
    model: GEMINI_MODEL,
    provider: "Google Gemini"
  });
});

app.get("/health", (req, res) => {
  res.json({
    success: true,
    status: "online",
    assistant: "SALVE!",
    gemini: Boolean(gemini),
    voice: Boolean(openai),
    model: GEMINI_MODEL
  });
});

// =====================================
// CONVERSA COM A SALVE
// GEMINI 2.5 FLASH
// =====================================

app.post("/api/chat", async (req, res) => {
  try {
    if (!gemini) {
      return res.status(503).json({
        success: false,
        error: "Chave GEMINI_API_KEY não configurada no servidor."
      });
    }

    const messages =
      req.body?.messages || req.body?.conversation;

    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({
        success: false,
        error: "Envie uma conversa válida."
      });
    }

    const contents = messages
      .slice(-40)
      .map(message => {
        const role =
          message.role === "assistant" ||
          message.role === "model"
            ? "model"
            : "user";

        let content = message.content;

        if (typeof content !== "string") {
          content = message.text || "";
        }

        return {
          role,
          parts: [{ text: String(content).slice(0, 12000) }]
        };
      })
      .filter(message => message.parts[0].text.trim());

    // O Gemini precisa começar a conversa com uma mensagem do usuário.
    while (contents.length && contents[0].role !== "user") {
      contents.shift();
    }

    if (!contents.length) {
      return res.status(400).json({
        success: false,
        error: "Nenhuma mensagem válida encontrada."
      });
    }

    const response = await gemini.models.generateContent({
      model: GEMINI_MODEL,
      contents,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        temperature: 0.8,
        maxOutputTokens: 2048
      }
    });

    const reply = response.text;

    if (!reply) {
      throw new Error("A SALVE não recebeu uma resposta válida da IA.");
    }

    return res.json({
      success: true,
      reply,
      model: GEMINI_MODEL
    });

  } catch (error) {
    console.error("Erro na conversa SALVE:", error);

    return res.status(500).json({
      success: false,
      error: "Não consegui responder agora. Tente novamente."
    });
  }
});

// =====================================
// VOZ DA SALVE
// GERAÇÃO DE ÁUDIO
// =====================================

app.post("/api/voz", async (req, res) => {
  try {
    if (!openai) {
      return res.status(503).json({
        success: false,
        error: "Serviço de voz não configurado."
      });
    }

    const text = req.body?.text;

    if (!text || typeof text !== "string") {
      return res.status(400).json({
        success: false,
        error: "Informe o texto que será falado."
      });
    }

    if (text.length > 10000) {
      return res.status(413).json({
        success: false,
        error: "Texto muito longo para gerar áudio."
      });
    }

    const audio = await openai.audio.speech.create({
      model: OPENAI_TTS_MODEL,
      voice: "alloy",
      input: text,
      response_format: "mp3"
    });

    const audioBuffer = Buffer.from(
      await audio.arrayBuffer()
    );

    res.set({
      "Content-Type": "audio/mpeg",
      "Content-Length": audioBuffer.length,
      "Cache-Control": "no-store"
    });

    return res.send(audioBuffer);

  } catch (error) {
    console.error("Erro na voz SALVE:", error);

    return res.status(500).json({
      success: false,
      error: "Não foi possível gerar o áudio."
    });
  }
});

// =====================================
// TRATAMENTO DE ROTAS INEXISTENTES
// =====================================

app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: "Rota não encontrada."
  });
});

// =====================================
// TRATAMENTO GERAL DE ERROS
// =====================================

app.use((error, req, res, next) => {
  console.error("Erro no servidor:", error.message);

  if (res.headersSent) {
    return next(error);
  }

  res.status(500).json({
    success: false,
    error: "Erro interno do servidor."
  });
});

// =====================================
// INICIALIZAÇÃO
// =====================================

app.listen(PORT, "0.0.0.0", () => {
  console.log("--------------------------------");
  console.log("MEU CORRE - SALVE!");
  console.log("--------------------------------");
  console.log(`Servidor ativo na porta ${PORT}`);
  console.log(`Modelo Gemini: ${GEMINI_MODEL}`);
  console.log(`Gemini: ${gemini ? "Configurado" : "Sem chave"}`);
  console.log(`Voz OpenAI: ${openai ? "Configurada" : "Indisponível"}`);
  console.log("--------------------------------");
});
