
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

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

app.disable("x-powered-by");

app.use(helmet({
  contentSecurityPolicy: false
}));

app.use(cors({
  origin: process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(",").map(v => v.trim())
    : true
}));

app.use(express.json({ limit: "1mb" }));

// Limite de requisições da API
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    error: "Muitas solicitações. Aguarde um pouco."
  }
});

app.use("/api", apiLimiter);

// Verificação do servidor
app.get("/health", (req, res) => {
  res.json({
    status: "online",
    app: "Meu Corre",
    assistant: "SALVE!",
    timestamp: new Date().toISOString()
  });
});

// Assistente SALVE!
app.post("/api/chat", async (req, res) => {
  try {
    if (!process.env.OPENAI_API_KEY) {
      return res.status(503).json({
        error: "A inteligência artificial ainda não está configurada."
      });
    }

    const { message, messages } = req.body;

    let conversation = [];

    if (Array.isArray(messages)) {
      conversation = messages
        .filter(item =>
          item &&
          ["user", "assistant"].includes(item.role) &&
          typeof item.content === "string"
        )
        .slice(-20);
    } else if (typeof message === "string" && message.trim()) {
      conversation = [{
        role: "user",
        content: message.trim()
      }];
    } else {
      return res.status(400).json({
        error: "Envie uma mensagem válida."
      });
    }

    if (conversation.length === 0) {
      return res.status(400).json({
        error: "A conversa está vazia."
      });
    }

    const response = await openai.chat.completions.create({
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      messages: [
        {
          role: "system",
          content: `
Você é SALVE!, a assistente inteligente do aplicativo Meu Corre.

Fale sempre em português brasileiro.
Seja acolhedora, educada, espontânea e objetiva.
Cumprimente conforme o horário quando apropriado.
Use humor leve quando combinar com a conversa.
Ajude entregadores com organização, produtividade,
rotas, ganhos e planejamento financeiro.
Explique suas limitações com transparência.
Nunca finja ser uma pessoa humana.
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
    console.error("Erro na API de chat:", error.message);

    return res.status(500).json({
      success: false,
      error: "Não foi possível conversar com SALVE! agora."
    });
  }
});

// Arquivos da interface
app.use(express.static(path.join(__dirname, "src")));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "src", "index.html"));
});

// Tratamento de rotas inexistentes
app.use((req, res) => {
  res.status(404).json({
    error: "Rota não encontrada."
  });
});

// Inicialização
app.listen(PORT, "0.0.0.0", () => {
  console.log(`Meu Corre online na porta ${PORT}`);
});
