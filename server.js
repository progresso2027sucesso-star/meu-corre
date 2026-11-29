import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import OpenAI from "openai";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(helmet({ contentSecurityPolicy: false }));

const allowedOrigins = (process.env.CORS_ORIGIN || "")
  .split(",")
  .map(value => value.trim())
  .filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error("Origem não permitida pelo CORS."));
  },
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  credentials: false
}));

app.use(express.json({ limit: "1mb" }));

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

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";

const openai = OPENAI_API_KEY
  ? new OpenAI({
      apiKey: OPENAI_API_KEY,
      timeout: 45000,
      maxRetries: 1
    })
  : null;

const SYSTEM_PROMPT = `
Você é SALVE!, a assistente inteligente oficial do aplicativo Meu Corre.
IDENTIDADE: Seu nome é SALVE!. Você é uma inteligência artificial; nunca finja ser humana.
COMUNICAÇÃO: Fale em português brasileiro natural, com acolhimento, educação,
paciência, empatia e humor leve quando apropriado. Explique assuntos difíceis
de forma simples e evite respostas robóticas.
MISSÃO: Ajudar entregadores a organizar e melhorar sua rotina.
ESPECIALIDADES: controle de ganhos, despesas, lucro líquido, planejamento
financeiro, produtividade, entregas, manutenção de veículos, metas e uso do Meu Corre.
SEGURANÇA: Nunca peça senhas, códigos bancários ou chaves privadas. Não invente
informações. Seja transparente sobre limitações. Peça confirmação antes de ações
sensíveis e nunca afirme que realizou algo que não executou.
`;

function normalizeMessages(body) {
  const { message, messages } = body || {};
  let items;

  if (Array.isArray(messages)) {
    items = messages
      .filter(item =>
        item &&
        ["user", "assistant"].includes(item.role) &&
        typeof item.content === "string" &&
        item.content.trim() &&
        item.content.length <= 4000
      )
      .slice(-20)
      .map(item => ({
        role: item.role,
        content: item.content.trim()
      }));
  } else if (
    typeof message === "string" &&
    message.trim() &&
    message.length <= 4000
  ) {
    items = [{
      role: "user",
      content: message.trim()
    }];
  } else {
    throw Object.assign(
      new Error("Envie uma mensagem válida."),
      { status: 400 }
    );
  }

  if (!items.length) {
    throw Object.assign(
      new Error("Não existem mensagens válidas."),
      { status: 400 }
    );
  }

  if (items.reduce((sum, item) => sum + item.content.length, 0) > 20000) {
    throw Object.assign(
      new Error("Histórico muito grande."),
      { status: 400 }
    );
  }

  while (items.length && items[0].role !== "user") {
    items.shift();
  }

  if (!items.length) {
    throw Object.assign(
      new Error("Envie uma mensagem do usuário."),
      { status: 400 }
    );
  }

  return items;
}

async function askGemini(messages) {
  if (!GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY não configurada.");
  }

  const contents = [];

  for (const item of messages) {
    const role = item.role === "assistant" ? "model" : "user";
    const previous = contents.at(-1);

    if (previous?.role === role) {
      previous.parts[0].text += "\n" + item.content;
    } else {
      contents.push({
        role,
        parts: [{ text: item.content }]
      });
    }
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent`,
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
        contents,
        generationConfig: {
          maxOutputTokens: 900,
          temperature: 0.7
        }
      }),
      signal: AbortSignal.timeout(45000)
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const detail = data.error?.message || `HTTP ${response.status}`;
    throw new Error(`Gemini: ${detail}`);
  }

  const reply = data.candidates?.[0]?.content?.parts
    ?.map(part => part.text || "")
    .join("")
    .trim();

  if (!reply) {
    throw new Error("Gemini não retornou texto.");
  }

  return reply;
}

async function askOpenAI(messages) {
  if (!openai) {
    throw new Error("OPENAI_API_KEY não configurada.");
  }

  const completion = await openai.chat.completions.create({
    model: OPENAI_MODEL,
    messages: [
      {
        role: "system",
        content: SYSTEM_PROMPT
      },
      ...messages.map(item => ({
        role: item.role,
        content: item.content
      }))
    ],
    temperature: 0.7,
    max_tokens: 900
  });

  const reply = completion.choices?.[0]?.message?.content?.trim();

  if (!reply) {
    throw new Error("OpenAI não retornou texto.");
  }

  return reply;
}

app.get("/health", (req, res) => {
  res.status(200).json({
    status: "online",
    success: true,
    app: "Meu Corre",
    assistant: "SALVE!",
    chat: Boolean(GEMINI_API_KEY || openai),
    providers: {
      geminiConfigured: Boolean(GEMINI_API_KEY),
      openaiConfigured: Boolean(openai),
      chatPrimary: GEMINI_API_KEY
        ? "Gemini"
        : (openai ? "OpenAI" : null),
      chatFallback: GEMINI_API_KEY && openai
        ? "OpenAI"
        : null,
      voice: Boolean(openai)
    },
    models: {
      gemini: GEMINI_API_KEY ? GEMINI_MODEL : null,
      openai: openai ? OPENAI_MODEL : null,
      voice: openai ? "gpt-4o-mini-tts" : null
    },
    timestamp: new Date().toISOString()
  });
});

app.post("/api/chat", chatLimiter, async (req, res) => {
  let messages;

  try {
    messages = normalizeMessages(req.body);
  } catch (error) {
    return res.status(error.status || 400).json({
      success: false,
      error: error.message
    });
  }

  const failures = [];

  if (GEMINI_API_KEY) {
    try {
      const reply = await askGemini(messages);

      return res.json({
        success: true,
        assistant: "SALVE!",
        provider: "Gemini",
        model: GEMINI_MODEL,
        reply,
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      failures.push(error.message);
      console.error("Falha Gemini; tentando OpenAI:", error.message);
    }
  }

  if (openai) {
    try {
      const reply = await askOpenAI(messages);

      return res.json({
        success: true,
        assistant: "SALVE!",
        provider: "OpenAI",
        model: OPENAI_MODEL,
        fallback: Boolean(GEMINI_API_KEY),
        reply,
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      failures.push(error.message);
      console.error("Falha OpenAI:", error.message);
    }
  }

  return res.status(503).json({
    success: false,
    error: "Não consegui conectar às inteligências artificiais. Verifique as configurações do servidor."
  });
});

app.post("/api/voz", voiceLimiter, async (req, res) => {
  try {
    if (!openai) {
      return res.status(503).json({
        success: false,
        error: "Voz neural indisponível: configure OPENAI_API_KEY no Render."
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
      instructions: "Fale em português brasileiro, com voz acolhedora, natural, clara e expressiva. Faça pausas suaves e evite tom de leitura automática.",
      response_format: "mp3",
      speed: 0.95
    });

    const buffer = Buffer.from(await audio.arrayBuffer());

    res.set({
      "Content-Type": "audio/mpeg",
      "Content-Length": String(buffer.length),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });

    return res.status(200).send(buffer);
  } catch (error) {
    console.error("Erro na voz SALVE:", error.message);

    return res.status(502).json({
      success: false,
      error: "Não consegui gerar a voz da SALVE. Verifique a chave e o acesso ao modelo de voz."
    });
  }
});

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: "Rota não encontrada."
  });
});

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

  if (error.message?.includes("CORS")) {
    return res.status(403).json({
      success: false,
      error: "Origem não permitida."
    });
  }

  return res.status(500).json({
    success: false,
    error: "Erro interno do servidor."
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log("================================");
  console.log("MEU CORRE - SERVIDOR ONLINE");
  console.log("================================");
  console.log(`Porta: ${PORT}`);
  console.log(`Gemini: ${GEMINI_API_KEY ? "CONFIGURADO" : "NÃO CONFIGURADO"}`);
  console.log(`OpenAI: ${openai ? "CONFIGURADO" : "NÃO CONFIGURADO"}`);
  console.log(`Modelo Gemini: ${GEMINI_MODEL}`);
  console.log(`Modelo OpenAI: ${openai ? OPENAI_MODEL : "não disponível"}`);
  console.log(`Voz neural: ${openai ? "DISPONÍVEL" : "INDISPONÍVEL"}`);
  console.log("================================");
});