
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

app.use(
  helmet({
    contentSecurityPolicy: false
  })
);

app.use(express.json({ limit: "1mb" }));

// =====================================
// CORS
// =====================================

const originsConfig =
  process.env.CORS_ORIGIN ||
  process.env.FRONTEND_ORIGIN ||
  "";

const allowedOrigins = originsConfig
  .split(",")
  .map(origin => origin.trim().replace(/\/$/, ""))
  .filter(Boolean);

app.use(
  cors((req, callback) => {
    const origin = req.headers.origin;

    // Permite ferramentas locais e chamadas sem Origin.
    if (!origin) {
      return callback(null, { origin: true, methods: ["GET", "POST", "OPTIONS"], allowedHeaders: ["Content-Type", "Authorization"], credentials: false, optionsSuccessStatus: 204 });
    }

    const normalizedOrigin = origin.replace(/\/$/, "");

    // A própria página do app (mesmo domínio) sempre pode chamar a API.
    let sameOrigin = false;
    try {
      sameOrigin = new URL(normalizedOrigin).host === req.headers.host;
    } catch (e) {
      sameOrigin = false;
    }

    if (sameOrigin || allowedOrigins.includes(normalizedOrigin)) {
      return callback(null, { origin: true, methods: ["GET", "POST", "OPTIONS"], allowedHeaders: ["Content-Type", "Authorization"], credentials: false, optionsSuccessStatus: 204 });
    }

    return callback(new Error("CORS_ORIGIN_DENIED"));
  })
);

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
    error: "Muitas requisições. Aguarde um pouco."
  }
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
  legacyHeaders: false,
  message: {
    success: false,
    error: "Muitas solicitações de voz. Aguarde."
  }
});

app.use("/api", apiLimiter);

// =====================================
// OPENAI
// =====================================

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

const OPENAI_MODEL =
  process.env.OPENAI_MODEL || "gpt-4o-mini";

const OPENAI_TTS_MODEL =
  process.env.OPENAI_TTS_MODEL || "gpt-4o-mini-tts";

const OPENAI_TTS_VOICE =
  process.env.OPENAI_TTS_VOICE || "coral";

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
- Responda considerando o contexto recebido.
- Não repita perguntas já respondidas.
- Seja objetiva quando necessário.
- Adapte o tamanho das respostas à situação.
- Se não tiver uma informação, não invente.
- Não diga que executou uma ação sem executá-la.

SEGURANÇA:
- Nunca solicite senhas.
- Nunca solicite códigos bancários.
- Nunca solicite chaves privadas.
- Não invente informações.
- Seja transparente sobre suas limitações.
- Peça confirmação antes de ações sensíveis.

PERSONALIDADE:
Seja inteligente, prestativa, simpática,
confiável, natural e humanizada.

Você é a SALVE! do Meu Corre.
`;

// =====================================
// FUNÇÕES AUXILIARES
// =====================================

function sendError(res, status, message) {
  return res.status(status).json({
    success: false,
    assistant: "SALVE!",
    error: message
  });
}

function isValidMessage(item) {
  return (
    item &&
    ["user", "assistant"].includes(item.role) &&
    typeof item.content === "string" &&
    item.content.trim().length > 0 &&
    item.content.length <= 4000
  );
}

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
    voiceConfigured: Boolean(openai),
    provider: openai ? "OpenAI" : null,
    model: openai ? OPENAI_MODEL : null,
    voiceModel: openai ? OPENAI_TTS_MODEL : null,
    timestamp: new Date().toISOString()
  });
});

// =====================================
// CONVERSA INTELIGENTE
// =====================================

app.post("/api/chat", chatLimiter, async (req, res) => {
  try {
    if (!openai) {
      return sendError(
        res,
        503,
        "OpenAI não configurada no servidor."
      );
    }

    const body = req.body || {};

    let history = [];

    if (Array.isArray(body.messages)) {
      history = body.messages
        .filter(isValidMessage)
        .slice(-20)
        .map(item => ({
          role: item.role,
          content: item.content.trim()
        }));

    } else if (
      typeof body.message === "string" &&
      body.message.trim().length > 0 &&
      body.message.length <= 4000
    ) {
      history = [
        {
          role: "user",
          content: body.message.trim()
        }
      ];

    } else {
      return sendError(
        res,
        400,
        "Envie uma mensagem válida."
      );
    }

    if (!history.length) {
      return sendError(
        res,
        400,
        "Não existem mensagens válidas."
      );
    }

    const totalCharacters = history.reduce(
      (total, item) => total + item.content.length,
      0
    );

    if (totalCharacters > 20000) {
      return sendError(
        res,
        400,
        "O histórico ultrapassou o limite permitido."
      );
    }

    // O histórico precisa começar com uma mensagem do usuário.
    while (
      history.length > 0 &&
      history[0].role !== "user"
    ) {
      history.shift();
    }

    if (!history.length) {
      return sendError(
        res,
        400,
        "Envie uma mensagem do usuário."
      );
    }

    // A última mensagem também precisa ser do usuário.
    if (history[history.length - 1].role !== "user") {
      return sendError(
        res,
        400,
        "A última mensagem precisa ser do usuário."
      );
    }

    const response = await openai.responses.create({
      model: OPENAI_MODEL,
      instructions: SYSTEM_PROMPT,
      input: history,
      max_output_tokens: 1000
    });

    const reply = response.output_text?.trim();

    if (!reply) {
      console.error("OpenAI retornou uma resposta vazia.");

      return sendError(
        res,
        502,
        "A SALVE não conseguiu gerar uma resposta."
      );
    }

    return res.status(200).json({
      success: true,
      assistant: "SALVE!",
      provider: "OpenAI",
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
      return sendError(
        res,
        429,
        "Limite de utilização atingido. Aguarde um pouco."
      );
    }

    if (error.status === 401) {
      return sendError(
        res,
        502,
        "A chave de acesso da OpenAI é inválida."
      );
    }

    if (error.status === 400) {
      return sendError(
        res,
        502,
        "A solicitação enviada à inteligência artificial foi rejeitada."
      );
    }

    if (error.name === "APIConnectionTimeoutError") {
      return sendError(
        res,
        504,
        "A SALVE demorou para responder. Tente novamente."
      );
    }

    if (error.status >= 500) {
      return sendError(
        res,
        502,
        "O serviço de inteligência artificial está temporariamente indisponível."
      );
    }

    return sendError(
      res,
      500,
      "Não foi possível conversar com a SALVE agora."
    );
  }
});

// =====================================
// VOZ NATURAL DA SALVE!
// =====================================

app.post("/api/voz", voiceLimiter, async (req, res) => {
  try {
    if (!openai) {
      return sendError(
        res,
        503,
        "Serviço de voz não configurado."
      );
    }

    const { text } = req.body || {};

    if (
      typeof text !== "string" ||
      !text.trim() ||
      text.length > 3000
    ) {
      return sendError(
        res,
        400,
        "Texto inválido. O limite é de 3.000 caracteres."
      );
    }

    const audio = await openai.audio.speech.create({
      model: OPENAI_TTS_MODEL,
      voice: OPENAI_TTS_VOICE,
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
      error.status || "",
      error.message
    );

    if (error.status === 401) {
      return sendError(
        res,
        502,
        "A chave de acesso da OpenAI é inválida."
      );
    }

    if (error.status === 429) {
      return sendError(
        res,
        429,
        "Limite de geração de voz atingido. Aguarde."
      );
    }

    return sendError(
      res,
      502,
      "Não foi possível gerar a voz da SALVE."
    );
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

// Serve somente a imagem pública da assistente SALVE!.
// Nenhum outro arquivo do projeto é exposto por esta rota.
app.get("/assets/salve.webp", (req, res) => {
  res.set({
    "Content-Type": "image/webp",
    "Cache-Control": "public, max-age=86400",
    "X-Content-Type-Options": "nosniff"
  });
  res.sendFile(
    path.join(__dirname, "assets", "salve.webp"),
    error => {
      if (error && !res.headersSent) {
        res.status(404).json({ success: false, error: "Imagem não encontrada." });
      }
    }
  );
});


// Serve somente o modelo 3D público da assistente SALVE! (GLB).
app.get(["/assets/salve.glb", "/assets/salve-anims.glb"], (req, res) => {
  res.set({
    "Content-Type": "model/gltf-binary",
    "Cache-Control": "public, max-age=86400",
    "X-Content-Type-Options": "nosniff"
  });
  res.sendFile(
    path.join(__dirname, "assets", path.basename(req.path)),
    error => {
      if (error && !res.headersSent) {
        res.status(404).json({ success: false, error: "Modelo não encontrado." });
      }
    }
  );
});

// Three.js servido pelo próprio app (sem depender de CDN externo).
// Só estes arquivos públicos da biblioteca são expostos.
const VENDOR_3D = new Set([
  "three.module.min.js",
  "GLTFLoader.js",
  "BufferGeometryUtils.js",
  "meshopt_decoder.module.js"
]);
app.get("/assets/vendor/:arquivo", (req, res) => {
  const arquivo = path.basename(req.params.arquivo);
  if (!VENDOR_3D.has(arquivo)) {
    return res.status(404).json({ success: false, error: "Arquivo não encontrado." });
  }
  const aceitaGzip = /\bgzip\b/.test(req.headers["accept-encoding"] || "");
  res.set({
    "Content-Type": "text/javascript; charset=utf-8",
    "Cache-Control": "public, max-age=604800, immutable",
    "X-Content-Type-Options": "nosniff",
    "Vary": "Accept-Encoding"
  });
  if (aceitaGzip) res.set("Content-Encoding", "gzip");
  res.sendFile(
    path.join(__dirname, "assets", "vendor", arquivo + (aceitaGzip ? ".gz" : "")),
    error => {
      if (error && !res.headersSent) {
        res.status(404).json({ success: false, error: "Arquivo não encontrado." });
      }
    }
  );
});

// =====================================
// ROTA NÃO ENCONTRADA
// =====================================

app.use((req, res) => {
  return res.status(404).json({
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
    return sendError(
      res,
      413,
      "Requisição muito grande."
    );
  }

  if (
    error instanceof SyntaxError &&
    error.status === 400
  ) {
    return sendError(
      res,
      400,
      "Formato JSON inválido."
    );
  }

  if (error.message === "CORS_ORIGIN_DENIED") {
    return sendError(
      res,
      403,
      "Origem não autorizada."
    );
  }

  return sendError(
    res,
    500,
    "Erro interno do servidor."
  );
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
  console.log(`Voz: ${OPENAI_TTS_MODEL}`);
  console.log(`Voz selecionada: ${OPENAI_TTS_VOICE}`);

  console.log("--------------------------------");

  if (!allowedOrigins.length) {
    console.warn(
      "ATENÇÃO: Configure CORS_ORIGIN nas variáveis do Render."
    );
  }
});
