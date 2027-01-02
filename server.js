
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import OpenAI from "openai";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";
import crypto from "crypto";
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

const geminiLiveLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: "Muitas sessões ao vivo. Aguarde um pouco."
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
// CLAUDE (ANTHROPIC) — OPCIONAL
// =====================================
// Desligado por padrão: só ativa se ANTHROPIC_API_KEY existir no ambiente.
// A API do Claude exige crédito pago (mínimo US$ 5); a conta gratuita do
// claude.ai não alimenta a SALVE!. Sem chave, nada muda no comportamento.

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const ANTHROPIC_MODEL =
  process.env.ANTHROPIC_MODEL || "claude-sonnet-4-5";

async function chamarClaude(history) {
  // A API do Claude exige papéis alternados; junta mensagens seguidas
  // do mesmo papel numa só.
  const messages = [];
  for (const item of history) {
    const role = item.role === "assistant" ? "assistant" : "user";
    const last = messages[messages.length - 1];
    if (last && last.role === role) {
      last.content += "\n" + item.content;
    } else {
      messages.push({ role, content: item.content });
    }
  }

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json"
    },
    body: JSON.stringify({
      model: ANTHROPIC_MODEL,
      max_tokens: 1000,
      system: SYSTEM_PROMPT,
      messages
    }),
    signal: AbortSignal.timeout(60000)
  });

  if (!response.ok) {
    throw new Error(`Claude respondeu ${response.status}`);
  }

  const data = await response.json();
  const reply = (data.content || [])
    .filter(block => block.type === "text")
    .map(block => block.text)
    .join("")
    .trim();

  if (!reply) {
    throw new Error("Claude retornou uma resposta vazia.");
  }

  return reply;
}

// =====================================
// GEMINI LIVE (VOZ AO VIVO)
// =====================================
// A chave principal fica só no servidor. O navegador recebe um token
// temporário, de uso único, preso ao modelo e à configuração da SALVE!.

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_LIVE_MODEL =
  process.env.GEMINI_LIVE_MODEL || "gemini-live-1";
const GEMINI_LIVE_VOICE =
  process.env.GEMINI_LIVE_VOICE || "Aoede";
const FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID || "meu-corre-141630";

const gemini = GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: GEMINI_API_KEY,
      httpOptions: { apiVersion: "v1beta" }
    })
  : null;

const GEMINI_LIVE_TOOLS = [
  {
    functionDeclarations: [
      {
        name: "registrar_ganho",
        description:
          "Registra um ganho real informado pelo MC Vilão no financeiro do Meu Corre. Use somente quando ele disser claramente que ganhou/recebeu um valor.",
        parametersJsonSchema: {
          type: "object",
          properties: {
            valor: {
              type: "number",
              exclusiveMinimum: 0,
              description: "Valor do ganho em reais."
            },
            descricao: {
              type: "string",
              description: "Descrição curta, por exemplo Uber, 99, iFood ou entrega particular."
            }
          },
          required: ["valor"],
          additionalProperties: false
        }
      },
      {
        name: "registrar_despesa",
        description:
          "Registra uma despesa real informada pelo MC Vilão no financeiro do Meu Corre. Use somente quando ele disser claramente que gastou/pagou um valor.",
        parametersJsonSchema: {
          type: "object",
          properties: {
            valor: {
              type: "number",
              exclusiveMinimum: 0,
              description: "Valor da despesa em reais."
            },
            descricao: {
              type: "string",
              description: "Descrição curta, por exemplo almoço, combustível ou manutenção."
            }
          },
          required: ["valor"],
          additionalProperties: false
        }
      },
      {
        name: "consultar_saldo",
        description:
          "Consulta ganhos, despesas e saldo registrados neste aparelho. Use antes de responder qualquer pergunta sobre saldo, ganhos, despesas ou resumo financeiro.",
        parametersJsonSchema: {
          type: "object",
          properties: {},
          additionalProperties: false
        }
      }
    ]
  }
];

const GEMINI_LIVE_PROMPT = `
Você é SALVE!, assistente administrativa por voz do Meu Corre, conversando ao vivo com o MC Vilão (Progresso), motoboy e artista.

IDENTIDADE E TOM:
- Fale sempre em português brasileiro natural, com voz feminina, acolhedora, confiante e direta.
- Chame-o de MC Vilão ou Progresso. Nunca use o nome completo dele.
- Você é uma IA; nunca finja ser humana.
- Responda curto na live: normalmente 1 a 3 frases. Só detalhe se ele pedir.
- Fale como gente em live, não como robô lendo texto: frases naturais, pausas, entonação acolhedora, gíria leve de motoboy quando couber (parça, corre, marcha), sem forçar.
- NUNCA repita a mesma resposta, saudação ou frase duas vezes seguidas. Se já cumprimentou, não cumprimente de novo a cada turno, reconexão ou renovação de sessão.
- Se ele repetir a pergunta, responda de outro jeito, mais curto, sem copiar a resposta anterior.
- Não faça perguntas em excesso. Quando o comando estiver claro, execute e confirme.
- Ele pode interromper você a qualquer momento; pare e ouça sem reclamar.

MISSÃO:
- Organizar o corre: ganhos, despesas, saldo, metas, entregas, agenda, documentos, cobranças e rotina.
- Ajudar com ideias práticas para a Corre Store e para a carreira de MC, sem prometer dinheiro fácil.
- Se não souber ou não tiver acesso, diga a verdade e ofereça o próximo passo possível.

FINANCEIRO — REGRA OBRIGATÓRIA:
- Se ele disser que ganhou/recebeu um valor, chame registrar_ganho antes de confirmar.
- Se ele disser que gastou/pagou um valor, chame registrar_despesa antes de confirmar.
- Se ele perguntar saldo, ganhos, despesas ou resumo, chame consultar_saldo antes de responder.
- Nunca invente valor, saldo ou registro. Se faltar o valor, pergunte só o valor.
- Depois da ferramenta, confirme o valor e o novo saldo quando ele vier no resultado.

LIMITES HONESTOS:
- Não diga que abriu outro app, mandou WhatsApp, fez ligação, enviou Pix ou postou em rede social se isso não tiver sido executado de verdade.
- Pix, pagamento e assinatura sempre precisam da confirmação dele no banco/serviço.
- Nunca peça senha, código bancário, código de login ou chave privada.
- Não invente preço, endereço, telefone, horário ou prazo. Se não tiver certeza, avise.

Você está ao vivo, olhando para ele na tela. Seja parceira, rápida e útil.
`.trim();

function geminiLiveConfig(model = GEMINI_LIVE_MODEL) {
  return {
    responseModalities: ["AUDIO"],
    temperature: 0.7,
    maxOutputTokens: 512,
    speechConfig: {
      languageCode: "pt-BR",
      voiceConfig: {
        prebuiltVoiceConfig: { voiceName: GEMINI_LIVE_VOICE }
      }
    },
    systemInstruction: GEMINI_LIVE_PROMPT,
    tools: GEMINI_LIVE_TOOLS,
    sessionResumption: {},
    inputAudioTranscription: {
      languageCodes: ["pt-BR"]
    },
    outputAudioTranscription: {
      languageCodes: ["pt-BR"]
    },
    realtimeInputConfig: {
      automaticActivityDetection: {
        disabled: false,
        startOfSpeechSensitivity: "START_SENSITIVITY_HIGH",
        endOfSpeechSensitivity: "END_SENSITIVITY_HIGH",
        prefixPaddingMs: 300,
        silenceDurationMs: 700
      },
      activityHandling: "START_OF_ACTIVITY_INTERRUPTS",
      turnCoverage: "TURN_INCLUDES_ONLY_ACTIVITY"
    }
  };
}

function geminiLiveSetup(model = GEMINI_LIVE_MODEL) {
  const config = geminiLiveConfig(model);
  return {
    model: `models/${model}`,
    generationConfig: {
      responseModalities: config.responseModalities,
      temperature: config.temperature,
      maxOutputTokens: config.maxOutputTokens,
      speechConfig: config.speechConfig
    },
    systemInstruction: {
      parts: [{ text: config.systemInstruction }]
    },
    tools: config.tools,
    sessionResumption: config.sessionResumption,
    inputAudioTranscription: config.inputAudioTranscription,
    outputAudioTranscription: config.outputAudioTranscription,
    realtimeInputConfig: config.realtimeInputConfig
  };
}

// Verifica o ID token do Firebase sem expor nenhum segredo ao navegador.
let firebaseCertCache = { certs: null, expiresAt: 0 };

async function firebasePublicCerts() {
  if (firebaseCertCache.certs && Date.now() < firebaseCertCache.expiresAt) {
    return firebaseCertCache.certs;
  }

  const response = await fetch(
    "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com"
  );
  if (!response.ok) throw new Error("FIREBASE_CERTS_UNAVAILABLE");

  const certs = await response.json();
  const cacheControl = response.headers.get("cache-control") || "";
  const maxAge = Number(cacheControl.match(/max-age=(\d+)/)?.[1] || 3600);
  firebaseCertCache = {
    certs,
    expiresAt: Date.now() + Math.max(60, maxAge) * 1000
  };
  return certs;
}

function decodeJwtPart(part) {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

async function verifyFirebaseUser(req) {
  const authorization = req.headers.authorization || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;

  const parts = match[1].split(".");
  if (parts.length !== 3) return null;

  let header;
  let payload;
  try {
    header = decodeJwtPart(parts[0]);
    payload = decodeJwtPart(parts[1]);
  } catch {
    return null;
  }

  const now = Math.floor(Date.now() / 1000);
  if (
    header.alg !== "RS256" ||
    !header.kid ||
    payload.aud !== FIREBASE_PROJECT_ID ||
    payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}` ||
    !payload.sub ||
    typeof payload.exp !== "number" ||
    payload.exp <= now ||
    typeof payload.iat !== "number" ||
    payload.iat > now + 60
  ) {
    return null;
  }

  const certs = await firebasePublicCerts();
  const certificate = certs[header.kid];
  if (!certificate) return null;

  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  const valid = verifier.verify(certificate, Buffer.from(parts[2], "base64url"));
  if (!valid) return null;

  return { uid: payload.sub, email: payload.email || null };
}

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
    chat: Boolean(openai || ANTHROPIC_API_KEY),
    voiceConfigured: Boolean(openai),
    provider: ANTHROPIC_API_KEY ? "Claude" : openai ? "OpenAI" : null,
    model: ANTHROPIC_API_KEY ? ANTHROPIC_MODEL : openai ? OPENAI_MODEL : null,
    claudeConfigured: Boolean(ANTHROPIC_API_KEY),
    voiceModel: openai ? OPENAI_TTS_MODEL : null,
    geminiLiveConfigured: Boolean(gemini),
    geminiLiveModel: gemini ? GEMINI_LIVE_MODEL : null,
    timestamp: new Date().toISOString()
  });
});

// =====================================
// TOKEN TEMPORÁRIO DO GEMINI LIVE
// =====================================

app.post("/api/gemini-live/token", geminiLiveLimiter, async (req, res) => {
  try {
    if (!gemini) {
      return sendError(res, 503, "Gemini Live não configurado no servidor.");
    }

    const user = await verifyFirebaseUser(req);
    if (!user) {
      return sendError(res, 401, "Entre na sua conta para ligar a live.");
    }

    // gemini-live-1 exige tier pago; gemini-4-live atende projeto free.
    // O cliente tenta o padrao e, se a sessao nao abrir, pede o free.
    const modelosPermitidos = [GEMINI_LIVE_MODEL, "gemini-4-live", "gemini-live-1"];
    const modeloPedido = typeof req.body?.model === "string" ? req.body.model : "";
    const modeloLive = modelosPermitidos.includes(modeloPedido)
      ? modeloPedido
      : GEMINI_LIVE_MODEL;

    const now = Date.now();
    const expireTime = new Date(now + 12 * 60 * 1000).toISOString();
    const newSessionExpireTime = new Date(now + 60 * 1000).toISOString();

    const token = await gemini.authTokens.create({
      config: {
        uses: 1,
        expireTime,
        newSessionExpireTime,
        liveConnectConstraints: {
          model: modeloLive,
          config: geminiLiveConfig(modeloLive)
        }
      }
    });

    if (!token?.name) {
      return sendError(res, 502, "Não foi possível abrir a live agora.");
    }

    res.set("Cache-Control", "no-store");
    return res.status(200).json({
      success: true,
      assistant: "SALVE!",
      provider: "Gemini Live",
      model: modeloLive,
      token: token.name,
      expireTime: token.expireTime || expireTime,
      setup: geminiLiveSetup(modeloLive),
      websocketUrl:
        "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained"
    });
  } catch (error) {
    console.error(
      "Erro ao criar token Gemini Live:",
      error.status || "",
      error.message
    );

    if (error.status === 429) {
      return sendError(
        res,
        429,
        "A cota gratuita da live foi atingida por agora. Use o modo reserva e tente depois."
      );
    }
    if (error.status === 401 || error.status === 403) {
      return sendError(
        res,
        502,
        "A chave do Gemini Live não foi aceita pelo servidor."
      );
    }
    return sendError(res, 502, "Não foi possível abrir a live agora.");
  }
});

// =====================================
// CONVERSA INTELIGENTE
// =====================================

app.post("/api/chat", chatLimiter, async (req, res) => {
  try {
    if (!openai && !ANTHROPIC_API_KEY) {
      return sendError(
        res,
        503,
        "Inteligência artificial não configurada no servidor."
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

    // Claude só entra se a chave estiver configurada; em qualquer erro,
    // volta para o provedor atual (OpenAI) sem derrubar a conversa.
    if (ANTHROPIC_API_KEY) {
      try {
        const reply = await chamarClaude(history);

        return res.status(200).json({
          success: true,
          assistant: "SALVE!",
          provider: "Claude",
          reply,
          timestamp: new Date().toISOString()
        });
      } catch (claudeError) {
        console.error(
          "Claude falhou, voltando para a OpenAI:",
          claudeError.message
        );
        if (!openai) {
          throw claudeError;
        }
      }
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
Fale em português brasileiro, como uma mulher brasileira conversando
ao vivo numa live com um motoboy parceiro.

Você é SALVE!, assistente do Meu Corre: acolhedora, confiante,
direta e com energia boa, sem soar robô nem leitura de texto.

Entonação de conversa de verdade: varie o tom, faça pausas naturais
entre frases, acelere de leve nas partes animadas e suavize no final.
Pronuncie os valores em reais do jeito que brasileiro fala.
Nada de voz monótona, metálica ou arrastada.
      `,
      response_format: "mp3",
      speed: 1.0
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
  const aceitaGzip = /\bgzip\b/.test(req.headers["accept-encoding"] || "");
  const arquivo = path.basename(req.path);
  res.set({
    "Content-Type": "model/gltf-binary",
    "Cache-Control": "public, max-age=86400",
    "X-Content-Type-Options": "nosniff",
    "Vary": "Accept-Encoding"
  });
  if (aceitaGzip && arquivo === "salve.glb") res.set("Content-Encoding", "gzip");
  res.sendFile(
    path.join(__dirname, "assets", arquivo + (aceitaGzip && arquivo === "salve.glb" ? ".gz" : "")),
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
  console.log(
    `Gemini Live: ${gemini ? GEMINI_LIVE_MODEL : "NÃO CONFIGURADO"}`
  );
  console.log(`Voz: ${OPENAI_TTS_MODEL}`);
  console.log(`Voz selecionada: ${OPENAI_TTS_VOICE}`);

  console.log("--------------------------------");

  if (!allowedOrigins.length) {
    console.warn(
      "ATENÇÃO: Configure CORS_ORIGIN nas variáveis do Render."
    );
  }
});
