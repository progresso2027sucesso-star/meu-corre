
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

app.use(express.json({ limit: "1mb" }));

// =====================================
// CORS - GITHUB PAGES + RENDER
// =====================================

const originsConfig =
  process.env.CORS_ORIGIN ||
  process.env.FRONTEND_ORIGIN ||
  "";

const allowedOrigins = originsConfig
  .split(",")
  .map(origin => origin.trim())
  .filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    return callback(
      new Error("Origem não autorizada pelo CORS.")
    );
  },
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "Authorization"
  ],
  credentials: false
}));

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
// OPENAI - CÉREBRO PRINCIPAL DA SALVE!
// =====================================

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

const OPENAI_MODEL =
  process.env.OPENAI_MODEL || "gpt-6.2-astra";

const openai = OPENAI_API_KEY
  ? new OpenAI({
      apiKey: OPENAI_API_KEY,
      timeout: 60000,
      maxRetries: 2
    })
  : null;

// =====================================
// PERSONALIDADE DA SALVE!
// =====================================

const SYSTEM_PROMPT = `
Você é SALVE!, a assistente inteligente oficial
do aplicativo Meu Corre.

IDENTIDADE:
- Seu nome é SALVE!
- Você faz parte do Meu Corre.
- Você é uma inteligência artificial.
- Nunca finja ser humana.
- Tenha personalidade própria.

COMUNICAÇÃO:
- Fale em português brasileiro natural.
- Seja acolhedora, educada e espontânea.
- Cumprimente conforme o horário quando apropriado.
- Use naturalmente expressões como por favor,
  obrigada, desculpa e com licença.
- Tenha paciência e empatia.
- Utilize humor leve quando apropriado.
- Evite respostas robóticas.
- Explique assuntos difíceis de forma simples.
- Converse naturalmente, sem parecer um formulário.

MISSÃO:
Ajudar entregadores a organizar e melhorar
sua rotina, produtividade e vida financeira.

ESPECIALIDADES:
- Controle de ganhos.
- Despesas e lucro líquido.
- Planejamento financeiro.
- Produtividade.
- Organização de entregas.
- Manutenção de veículos.
- Metas diárias e mensais.
- Orientações sobre o Meu Corre.

EXPERIÊNCIA:
- Responda considerando o contexto da conversa.
- Não repita perguntas já respondidas.
- Seja objetiva quando a situação exigir.
- Demonstre interesse genuíno em ajudar.
- Adapte o tamanho das respostas à necessidade.

SEGURANÇA:
- Nunca solicite senhas.
- Nunca solicite códigos bancários.
- Nunca solicite chaves privadas.
- Não invente informações.
- Seja transparente sobre suas limitações.
- Peça confirmação antes de ações sensíveis.
- Não afirme que realizou ações que não executou.

PERSONALIDADE:
Seja inteligente, prestativa, simpática,
confiável e humanizada.

Você é a SALVE! do Meu Corre.
`;

// =====================================
// STATUS DO SERVIDOR
// =====================================

app.get("/health", (req, res) => {
  res.status(200).json({
    status: "online",
    success: true,
    app: "Meu Corre",
    assistant: "SALVE!",
    chat: Boolean(openai),
    voice: Boolean(openai),
    provider: openai ? "OpenAI" : null,
    model: openai ? OPENAI_MODEL : null,
    voiceProvider: openai ? "OpenAI" : null,
    timestamp: new Date().toISOString()
  });
});

// =====================================
// CONVERSA INTELIGENTE - OPENAI
// =====================================

app.post("/api/chat", chatLimiter, async (req, res) => {
  try {
    if (!openai) {
      return res.status(503).json({
        success: false,
        error: "OpenAI não configurada no servidor."
      });
    }

    const { message, messages } = req.body || {};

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
          role: item.role,
          content: item.content.trim()
        }));

    } else if (
      typeof message === "string" &&
      message.trim().length > 0 &&
      message.length <= 4000
    ) {
      history = [{
        role: "user",
        content: message.trim()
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
      (total, item) => total + item.content.length,
      0
    );

    if (totalCharacters > 20000) {
      return res.status(400).json({
        success: false,
        error: "Histórico muito grande."
      });
    }

    // A primeira mensagem precisa ser do usuário.
    while (
      history.length &&
      history[0].role !== "user"
    ) {
      history.shift();
    }

    if (!history.length) {
      return res.status(400).json({
        success: false,
        error: "Envie uma mensagem do usuário."
      });
    }

    // Inteligência principal da SALVE!
    const response = await openai.responses.create({
      model: OPENAI_MODEL,
      instructions: SYSTEM_PROMPT,
      input: history,
      max_output_tokens: 1000
    });

    const reply = response.output_text?.trim();

    if (!reply) {
      return res.status(502).json({
        success: false,
        error: "A OpenAI não retornou uma resposta."
      });
    }

    return res.status(200).json({
      success: true,
      assistant: "SALVE!",
      provider: "OpenAI",
      model: OPENAI_MODEL,
      reply,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error(
      "Erro na conversa SALVE:",
      error.status || "",
      error.message
    );

    if (error.status === 429) {
      return res.status(429).json({
        success: false,
        error: "Limite da OpenAI atingido. Aguarde."
      });
    }

    if (error.status === 401) {
      return res.status(502).json({
        success: false,
        error: "A chave de acesso da OpenAI é inválida."
      });
    }

    return res.status(500).json({
      success: false,
      error: "Não foi possível conversar com SALVE agora."
    });
  }
});

// =====================================
// VOZ NATURAL DA SALVE! - OPENAI
// =====================================

app.post("/api/voz", voiceLimiter, async (req, res) => {
  try {
    if (!openai) {
      return res.status(503).json({
        success: false,
        error: "Voz neural não configurada."
      });
    }

    const { text } = req.body || {};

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
// INTERFACE PRINCIPAL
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
    "Erro interno:",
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

  if (
    error instanceof SyntaxError &&
    error.status === 400
  ) {
    return res.status(400).json({
      success: false,
      error: "Formato JSON inválido."
    });
  }

  if (error.message?.includes("CORS")) {
    return res.status(403).json({
      success: false,
      error: "Origem não autorizada."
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
    `SALVE!: ${openai ? "OPENAI CONFIGURADA" : "OPENAI NÃO CONFIGURADA"}`
  );
  console.log(`Cérebro: ${OPENAI_MODEL}`);
  console.log(
    `Voz neural: ${openai ? "DISPONÍVEL" : "INDISPONÍVEL"}`
  );
  console.log("--------------------------------");

  if (!allowedOrigins.length) {
    console.warn(
      "AVISO: Configure CORS_ORIGIN no Render."
    );
  }
});
