# 🎙️ API de Transcrição de Áudio e Vídeo (Groq + Redis)

API de alta performance para transcrição de áudio e vídeo utilizando a tecnologia **Groq (Whisper-large-v3)** de forma gratuita, com processamento assíncrono via fila **Redis**.

---

## 🚀 1. Objetivo
Esta API foi desenvolvida para transcrever arquivos de mídia de qualquer tamanho. Ela automatiza o fluxo de:
1. Recebimento de arquivos (MP3, MP4, Opus, etc.).
2. Conversão e otimização de áudio.
3. Divisão automática em "chunks" (pedaços) para respeitar os limites da API Groq.
4. Processamento em fila para suportar alta demanda.
5. Notificação via Webhook (N8N) com o resultado completo.

---

## 🛠️ 2. Tecnologias
- **Runtime:** Node.js (Express)
- **Fila & Processamento:** BullMQ + Redis
- **Tratamento de Mídia:** FFmpeg (Static)
- **IA de Transcrição:** Groq SDK (Whisper-large-v3-turbo)
- **Containerização:** Docker

---

## 📂 3. Gestão Automática de Arquivos
O sistema conta com uma gestão rigorosa de arquivos temporários para evitar o preenchimento do disco.

### 🧹 Limpeza em 2 Camadas:
1. **Limpeza Imediata:** Assim que o processamento de um áudio termina (sucesso ou erro), todos os arquivos originais e chunks relacionados ao `requestId` são deletados.
2. **Limpeza Periódica:** Um script automático roda a cada X horas (padrão: 6h) varrendo as pastas `uploads/` e `chunks/` para remover arquivos órfãos com mais de 2 horas.

**Configuração:**
- `CLEANUP_INTERVAL_HOURS`: Intervalo entre limpezas (padrão 6h).
- `CLEANUP_MAX_AGE_HOURS`: Idade máxima do arquivo para deleção (padrão 2h).

---

## 🛣️ 4. Rotas da API

### 4.1 Enviar Arquivo para Transcrição
- **Método:** `POST`
- **URL:** `http://localhost:3000/split-audio`
- **Body:** `form-data`
- **Key:** `audio`
- **Value:** `<arquivo>`
- **Response:** Retorna um `requestId` para acompanhamento.

### 4.2 Consultar Status/Resultado
- **Método:** `GET`
- **URL:** `http://localhost:3000/status/:requestId`
- **Response:** Retorna o status (`pending`, `processing`, `completed`, `error`) e o texto da transcrição se concluído.

### 4.3 Estatísticas da Fila
- **Método:** `GET`
- **URL:** `http://localhost:3000/queue/stats`

---

## ☁️ 5. Deploy no Coolify

### ⚠️ Pré-requisitos
- Um serviço **Redis** rodando no Coolify.
- Variáveis de ambiente configuradas na interface do Coolify.

### Configurações Necessárias:
1. **Build Pack:** Dockerfile.
2. **Porta:** 3000.
3. **Volumes (Opcional):** Como temos limpeza automática, volumes persistentes não são obrigatórios para `uploads/` ou `chunks/`.
4. **Health Check:** Ative o health check no path `/health` na porta 3000.

### Variáveis de Ambiente Críticas:
- `GROQ_API_KEY`: Sua chave primária.
- `REDIS_URL`: URL de conexão interna do Redis no Coolify.
- `N8N_WEBHOOK_URL`: URL onde o resultado será enviado.

---

## ✅ 6. Melhorias Implementadas Recentemente
- **Correção de Vazamento de Streams:** Garantia de destruição de `audioStream` para evitar erros de "too many open files".
- **Validação de Environment:** O sistema falha rapidamente se variáveis obrigatórias estiverem ausentes.
- **Rate Limiting:** Proteção contra abusos na API (10 uploads por IP/15min).
- **Suporte a Áudios Curtos:** Áudios <= 60s são processados de forma simplificada e prioritária.
- **Fallback de API Key:** Sistema configurado para alternar chaves da Groq caso a cota da primária seja atingida.

---

## ⚙️ 7. Como rodar localmente

1. **Instale as dependências:**
   ```bash
   npm install
   ```

2. **Configure o `.env`:** (Use o `.env.example` como base)
   ```bash
   cp .env.example .env
   ```

3. **Inicie o sistema:**
   ```bash
   npm start
   ```
   *Este comando inicia simultaneamente a API e o Worker de processamento.*

---

## 📊 Monitoramento e Logs
O sistema utiliza logs estruturados no console para monitorar:
- `[API] 🚀`: Novas requisições.
- `[Worker] 🚀`: Início de processamento de fila.
- `[Cleanup] 🧹`: Ações de limpeza de disco.
- `[Queue] ✅`: Finalização de jobs.
