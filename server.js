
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
// CONFIGURAÇÕES DO SERVIDOR
// =====================================

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(helmet({
  contentSecurityPolicy: false
}));

app.use(cors({
  origin: process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(",").map(v => v.trim())
    : true
}));

app.use(express.json({ limit: "1mb" }));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    success: false,
    error: "Muitas solicitações. Aguarde um pouco."
  }
});

app.use("/api", apiLimiter);

// =====================================
// CLIENTE OPENAI
// =====================================

const openai = process.env.OPENAI_API_KEY
  ? new OpenAI({
      apiKey: process.env.OPENAI_API_KEY
    })
  : null;

// =====================================
// VERIFICAÇÃO DO SERVIDOR
// =====================================

app.get("/health", (req, res) => {
  res.json({
    status: "online",
    app: "Meu Corre",
    assistant: "SALVE!",
    chat: Boolean(openai),
    voice: Boolean(openai),
    timestamp: new Date().toISOString()
  });
});

// =====================================
// INTELIGÊNCIA ARTIFICIAL SALVE!
// =====================================

app.post("/api/chat", async (req, res) => {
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
          item.content.trim()
        )
        .slice(-20)
        .map(item => ({
          role: item.role,
          content: item.content.trim()
        }));
    } else if (
      typeof message === "string" &&
      message.trim()
    ) {
      conversation = [{
        role: "user",
        content: message.trim()
      }];
    } else {
      return res.status(400).json({
        success: false,
        error: "Envie uma mensagem válida."
      });
    }

    if (!conversation.length) {
      return res.status(400).json({
        success: false,
        error: "Conversa vazia."
      });
    }

    const response = await openai.chat.completions.create({
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      messages: [
        {
          role: "system",
          content: `
Você é SALVE!, a assistente inteligente do Meu Corre.

Fale em português brasileiro natural.
Seja acolhedora, educada e espontânea.
Cumprimente conforme o horário quando apropriado.
Tenha paciência, humor leve e empatia.
Ajude entregadores com organização,
produtividade, rotas, ganhos e planejamento financeiro.
Seja transparente sobre suas limitações.
Nunca finja ser humana.
Nunca solicite senhas ou chaves bancárias.
Peça confirmação antes de ações sensíveis.
          `
        },
        ...conversation
      ],
      max_tokens: 800,
      temperature: 0.7
    });

    const reply =
      response.choices[0]?.message?.content ||
      "Desculpe, não consegui responder agora.";

    return res.json({
      success: true,
      assistant: "SALVE!",
      reply
    });

  } catch (error) {
    console.error("Erro na API SALVE:", error.message);

    return res.status(500).json({
      success: false,
      error: "Não foi possível conversar com SALVE agora."
    });
  }
});

// =====================================
// VOZ NEURAL DA SALVE!
// =====================================

app.post("/api/voz", async (req, res) => {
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
        error: "Texto inválido ou muito longo."
      });
    }

    const audio = await openai.audio.speech.create({
      model: "gpt-4o-mini-tts",
      voice: "coral",
      input: text.trim(),
      instructions: `
Fale em português brasileiro.
Sua personalidade é acolhedora, inteligente,
espontânea, educada e confiante.
Use entonação natural, ritmo de conversa,
pausas suaves e pronúncia clara.
Demonstre simpatia sem exagerar.
Evite soar como uma leitura automática.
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

    return res.send(buffer);

  } catch (error) {
    console.error("Erro na voz neural SALVE:", error.message);

    return res.status(500).json({
      success: false,
      error: "Não consegui gerar a voz da SALVE."
    });
  }
});

// =====================================
// PÁGINA PRINCIPAL
// =====================================

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

// =====================================
// ROTAS INEXISTENTES
// =====================================

app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: "Rota não encontrada."
  });
});

// =====================================
// INICIALIZAÇÃO
// =====================================

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Meu Corre online na porta ${PORT}`);
  console.log("SALVE! pronta para conversar.");
});
