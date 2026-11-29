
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
  ? process.env.CORS_ORIGIN
      .split(",")
      .map(origin => origin.trim())
      .filter(Boolean)
  : [];

app.use(cors({
  origin(origin, callback) {
    // Permite aplicativos sem origem de navegador.
    // Navegadores precisam estar na lista autorizada.
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    return callback(null, false);
  },
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  credentials: false
}));

app.use(express.json({
  limit: "1mb"
}));

// =====================================
// LIMITES DE REQUISIÇÕES
// =====================================

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: "Muitas solicitações. Aguarde um pouco."
  }
});

const chatLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: "Você atingiu o limite de conversas. Tente novamente mais tarde."
  }
});

const voiceLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: "Limite de geração de voz atingido. Aguarde um pouco."
  }
});

app.use("/api", apiLimiter);

// =====================================
// INTELIGÊNCIA ARTIFICIAL OPENAI
// =====================================

const openai = process.env.OPENAI_API_KEY
  ? new OpenAI({
      apiKey: process.env.OPENAI_API_KEY,
      timeout: 45000,
      maxRetries: 2
    })
  : null;

const CHAT_MODEL =
  process.env.OPENAI_MODEL || "gpt-4o-mini";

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
- Evite respostas excessivamente robóticas.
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
- Orientações sobre o aplicativo Meu Corre.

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
    chat: Boolean(openai),
    voice: Boolean(openai),
    model: openai ? CHAT_MODEL : null,
    timestamp: new Date().toISOString()
  });
});

// =====================================
// CONVERSA INTELIGENTE DA SALVE!
// =====================================

app.post("/api/chat", chatLimiter, async (req, res) => {
  try {
    if (!openai) {
      return res.status(503).json({
        success: false,
        error: "Inteligência artificial não configurada."
      });
    }

    const { message, messages } = req.body;

    let conversation = [];

    if (Array.isArray(messages)) {
      conversation = messages
        .filter(item =>
          item &&
          ["user", "assistant"].includes(item.role) &&
          typeof item.content === "string" &&
          item.content.trim().length > 0 &&
          item.content.length <= 4000
        )
        .slice(-20)
        .map(item => ({
          role: item.role,
          content: item.content.trim()
        }));

    } else if (
      typeof message === "string" &&
      message.trim().length > 0 &&
      message.length <= 4000
    ) {
      conversation = [{
        role: "user",
        content: message.trim()
      }];

    } else {
      return res.status(400).json({
        success: false,
        error: "Envie uma mensagem válida de até 4.000 caracteres."
      });
    }

    if (!conversation.length) {
      return res.status(400).json({
        success: false,
        error: "Não existem mensagens válidas."
      });
    }

    const totalCharacters = conversation.reduce(
      (total, item) => total + item.content.length,
      0
    );

    if (totalCharacters > 20000) {
      return res.status(400).json({
        success: false,
        error: "O histórico da conversa é muito grande."
      });
    }

    const response = await openai.chat.completions.create({
      model: CHAT_MODEL,

      messages: [
        {
          role: "system",
          content: SYSTEM_PROMPT
        },
        ...conversation
      ],

      max_tokens: 800,
      temperature: 0.7
    });

    const reply =
      response.choices?.[0]?.message?.content?.trim() ||
      "Desculpe, não consegui responder agora. Podemos tentar novamente?";

    return res.status(200).json({
      success: true,
      assistant: "SALVE!",
      reply,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error(
      "Erro na conversa SALVE:",
      error.message
    );

    if (error.status === 429) {
      return res.status(429).json({
        success: false,
        error: "Aguarde um instante antes de enviar outra mensagem."
      });
    }

    return res.status(500).json({
      success: false,
      error: "Não foi possível conversar com SALVE agora."
    });
  }
});

// =====================================
// VOZ NEURAL DA SALVE!
// =====================================

app.post("/api/voz", voiceLimiter, async (req, res) => {
  try {
    if (!openai) {
      return res.status(503).json({
        success: false,
        error: "Serviço de voz não configurado."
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
        error: "Texto inválido. O limite é de 3.000 caracteres."
      });
    }

    const audio = await openai.audio.speech.create({
      model: "gpt-4o-mini-tts",
      voice: "coral",

      input: text.trim(),

      instructions: `
Fale em português brasileiro.

Você é SALVE!, assistente do Meu Corre.

Sua voz deve transmitir:
- Acolhimento.
- Inteligência.
- Simpatia.
- Confiança.
- Naturalidade.

Utilize entonação de conversa.
Faça pausas suaves.
Pronuncie as palavras claramente.
Evite parecer uma leitura automática.
Não exagere nas emoções.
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
    console.error(
      "Erro na voz SALVE:",
      error.message
    );

    return res.status(500).json({
      success: false,
      error: "Não consegui gerar a voz da SALVE."
    });
  }
});

// =====================================
// INTERFACE PRINCIPAL MEU CORRE
// =====================================

app.get("/", (req, res) => {
  res.sendFile(
    path.join(__dirname, "index.html")
  );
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
  console.error(
    "Erro interno do servidor:",
    error.message
  );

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
// INICIALIZAÇÃO DO SERVIDOR
// =====================================

app.listen(PORT, "0.0.0.0", () => {
  console.log("--------------------------------");
  console.log("MEU CORRE - SERVIDOR ONLINE");
  console.log("--------------------------------");
  console.log(`Porta: ${PORT}`);
  console.log(`SALVE!: ${openai ? "IA CONFIGURADA" : "IA NÃO CONFIGURADA"}`);
  console.log(`Modelo: ${CHAT_MODEL}`);
  console.log(`Voz neural: ${openai ? "DISPONÍVEL" : "INDISPONÍVEL"}`);
  console.log("--------------------------------");

  if (allowedOrigins.length === 0) {
    console.warn(
      "AVISO: Configure CORS_ORIGIN para liberar seu domínio."
    );
  }
});
