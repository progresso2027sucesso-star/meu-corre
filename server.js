
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import OpenAI from "openai";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// =====================================
// CONFIGURAÇÕES GERAIS
// =====================================

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(helmet({
  contentSecurityPolicy: false
}));

// =====================================
// CORS
// =====================================

const allowedOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(",").map(x => x.trim()).filter(Boolean)
  : [];

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  credentials: false
}));

app.use(express.json({ limit: "1mb" }));

// =====================================
// LIMITES DE REQUISIÇÕES
// =====================================

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false
});

const chatLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: "Muitas mensagens. Aguarde um pouco."
  }
});

const voiceLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false
});

app.use("/api", apiLimiter);

// =====================================
// INTELIGÊNCIA ARTIFICIAL
// =====================================

// Cérebro principal: Google Gemini

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

const GEMINI_MODEL =
  process.env.GEMINI_MODEL || "gemini-2.5-flash";

// Voz independente: OpenAI opcional

const openai = process.env.OPENAI_API_KEY
  ? new OpenAI({
      apiKey: process.env.OPENAI_API_KEY,
      timeout: 45000,
      maxRetries: 2
    })
  : null;

// =====================================
// PERSONALIDADE DA SALVE!
// =====================================

const SYSTEM_PROMPT = `
Você é SALVE!, a assistente inteligente oficial do Meu Corre.

IDENTIDADE:
- Seu nome é SALVE!
- Você faz parte do aplicativo Meu Corre.
- Você é uma inteligência artificial.
- Nunca finja ser humana.

COMUNICAÇÃO:
- Fale sempre em português brasileiro natural.
- Seja acolhedora, educada e espontânea.
- Cumprimente conforme o horário quando apropriado.
- Utilize expressões naturais como por favor, obrigada e com licença.
- Tenha paciência e empatia.
- Utilize humor leve quando apropriado.
- Evite respostas robóticas.
- Explique assuntos difíceis de maneira simples.

MISSÃO:
Ajudar entregadores a organizar e melhorar sua rotina.

ESPECIALIDADES:
- Controle de ganhos.
- Despesas e lucro líquido.
- Planejamento financeiro.
- Produtividade.
- Organização de entregas.
- Manutenção de veículos.
- Metas diárias e mensais.
- Orientações sobre o Meu Corre.

SEGURANÇA:
- Nunca solicite senhas.
- Nunca solicite códigos bancários.
- Nunca solicite chaves privadas.
- Não invente informações.
- Seja transparente sobre suas limitações.
- Peça confirmação antes de ações sensíveis.
- Não afirme que realizou ações que não executou.

PERSONALIDADE:
Seja inteligente, prestativa, simpática e confiável.
Converse como uma assistente próxima e profissional.
`;

// =====================================
// VERIFICAÇÃO DO SERVIDOR
// =====================================

app.get("/health", (req, res) => {
  res.status(200).json({
    status: "online",
    success: true,
    app: "Meu Corre",
    assistant: "SALVE!",
    chat: Boolean(GEMINI_API_KEY),
    voice: Boolean(openai),
    model: GEMINI_API_KEY ? GEMINI_MODEL : null,
    voiceProvider: openai ? "OpenAI" : null,
    timestamp: new Date().toISOString()
  });
});

// =====================================
// CONVERSA INTELIGENTE - GEMINI
// =====================================

app.post("/api/chat", chatLimiter, async (req, res) => {
  try {
    if (!GEMINI_API_KEY) {
      return res.status(503).json({
        success: false,
        error: "Gemini não configurado no servidor."
      });
    }

    const { message, messages } = req.body;

    let history = [];

    if (Array.isArray(messages)) {
      history = messages
        .filter(item =>
          item &&
          ["user", "assistant"].includes(item.role) &&
          typeof item.content === "string" &&
          item.content.trim().length > 0 &&
          item.content.length <= 4000
        )
        .slice(-20)
        .map(item => ({
          role: item.role === "assistant" ? "model" : "user",
          parts: [{ text: item.content.trim() }]
        }));

    } else if (
      typeof message === "string" &&
      message.trim().length > 0 &&
      message.length <= 4000
    ) {
      history = [{
        role: "user",
        parts: [{ text: message.trim() }]
      }];

    } else {
      return res.status(400).json({
        success: false,
        error: "Envie uma mensagem válida."
      });
    }

    if (!history.length) {
      return res.status(400).json({
        success: false,
        error: "Não existem mensagens válidas."
      });
    }

    const totalCharacters = history.reduce(
      (total, item) => total + item.parts[0].text.length,
      0
    );

    if (totalCharacters > 20000) {
      return res.status(400).json({
        success: false,
        error: "Histórico muito grande."
      });
    }

    // O Gemini espera uma sequência alternada de mensagens.
    // Removemos mensagens iniciais de assistente e
    // juntamos mensagens consecutivas do mesmo papel.

    const conversation = [];

    for (const item of history) {
      const previous = conversation[conversation.length - 1];

      if (previous && previous.role === item.role) {
        previous.parts[0].text += "\n" + item.parts[0].text;
      } else {
        conversation.push({
          role: item.role,
          parts: [{ text: item.parts[0].text }]
        });
      }
    }

    while (conversation.length && conversation[0].role !== "user") {
      conversation.shift();
    }

    if (!conversation.length) {
      return res.status(400).json({
        success: false,
        error: "Envie uma mensagem do usuário."
      });
    }

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": GEMINI_API_KEY
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: SYSTEM_PROMPT }]
          },
          contents: conversation,
          generationConfig: {
            maxOutputTokens: 800,
            temperature: 0.7
          }
        }),
        signal: AbortSignal.timeout(45000)
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error(
        "Erro Gemini:",
        response.status,
        data.error?.message || "Erro na API"
      );

      if (response.status === 429) {
        return res.status(429).json({
          success: false,
          error: "Limite do Gemini atingido. Aguarde."
        });
      }

      return res.status(502).json({
        success: false,
        error: "O Gemini não conseguiu responder."
      });
    }

    const reply = data.candidates?.[0]?.content?.parts
      ?.map(part => part.text || "")
      .join("")
      .trim();

    if (!reply) {
      return res.status(502).json({
        success: false,
        error: "O Gemini não retornou uma resposta."
      });
    }

    return res.status(200).json({
      success: true,
      assistant: "SALVE!",
      provider: "Gemini",
      model: GEMINI_MODEL,
      reply,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error("Erro na conversa SALVE:", error.message);

    return res.status(500).json({
      success: false,
      error: "Não foi possível conversar com SALVE agora."
    });
  }
});

// =====================================
// VOZ NEURAL DA SALVE! - OPENAI
// =====================================

app.post("/api/voz", voiceLimiter, async (req, res) => {
  try {
    if (!openai) {
      return res.status(503).json({
        success: false,
        error: "Voz neural não configurada."
      });
    }

    const { text } = req.body;

    if (
      typeof text !== "string" ||
      !text.trim() ||
      text.length > 3000
    ) {
      return res.status(400).json({
        success: false,
        error: "Texto inválido. Limite de 3.000 caracteres."
      });
    }

    const audio = await openai.audio.speech.create({
      model: "gpt-4o-mini-tts",
      voice: "coral",
      input: text.trim(),
      instructions: `
Fale em português brasileiro.
Você é SALVE!, assistente do Meu Corre.

Transmita acolhimento, inteligência,
simpatia, confiança e naturalidade.

Utilize entonação de conversa.
Faça pausas suaves.
Pronuncie claramente.
Evite parecer uma leitura automática.
      `,
      response_format: "mp3",
      speed: 0.95
    });

    const buffer = Buffer.from(
      await audio.arrayBuffer()
    );

    res.set({
      "Content-Type": "audio/mpeg",
      "Content-Length": buffer.length,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });

    return res.status(200).send(buffer);

  } catch (error) {
    console.error("Erro na voz SALVE:", error.message);

    return res.status(500).json({
      success: false,
      error: "Não consegui gerar a voz da SALVE."
    });
  }
});

// =====================================
// INTERFACE PRINCIPAL
// =====================================

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

// =====================================
// ROTA NÃO ENCONTRADA
// =====================================

app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: "Rota não encontrada."
  });
});

// =====================================
// TRATAMENTO GLOBAL DE ERROS
// =====================================

app.use((error, req, res, next) => {
  console.error("Erro interno:", error.message);

  if (res.headersSent) {
    return next(error);
  }

  if (error.type === "entity.too.large") {
    return res.status(413).json({
      success: false,
      error: "Requisição muito grande."
    });
  }

  if (error instanceof SyntaxError && error.status === 400) {
    return res.status(400).json({
      success: false,
      error: "Formato JSON inválido."
    });
  }

  return res.status(500).json({
    success: false,
    error: "Erro interno do servidor."
  });
});

// =====================================
// INICIALIZAÇÃO
// =====================================

app.listen(PORT, "0.0.0.0", () => {
  console.log("--------------------------------");
  console.log("MEU CORRE - SERVIDOR ONLINE");
  console.log("--------------------------------");
  console.log(`Porta: ${PORT}`);
  console.log(
    `SALVE!: ${GEMINI_API_KEY ? "GEMINI CONFIGURADO" : "GEMINI NÃO CONFIGURADO"}`
  );
  console.log(`Cérebro: ${GEMINI_MODEL}`);
  console.log(
    `Voz neural: ${openai ? "DISPONÍVEL" : "INDISPONÍVEL"}`
  );
  console.log("--------------------------------");

  if (!allowedOrigins.length) {
    console.warn("AVISO: Configure CORS_ORIGIN.");
  }
});
