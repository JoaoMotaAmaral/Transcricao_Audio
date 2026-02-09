// transcriptionWorker.js - Versão com Suporte à Verificação de Duração
require('dotenv').config();

// Validação de variáveis de ambiente obrigatórias
const { validateEnv } = require('../utils/validateEnv');
validateEnv();

const { Worker, QueueEvents } = require('bullmq');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const axios = require('axios');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegPath = require('ffmpeg-static');
const ffprobePath = require('ffprobe-static').path;

ffmpeg.setFfmpegPath(ffmpegPath);
ffmpeg.setFfprobePath(ffprobePath);

const { connection } = require('../utils/bullmqConnection');
const { getAudioDuration } = require('../utils/audio');
const { groqPrimary, groqBackup } = require('../clients/groq');
const { redis } = require('../utils/redis');
const ErrorCodes = require('../utils/errorCodes');

console.log('[Worker] Iniciando TranscriptionWorker...');

// Configurações simplificadas
const CONFIG = {
  maxRetries: 2,
  baseDelay: 2000,
  groqTimeout: 60000, // 1 minuto por chunk
  webhookTimeout: 15000
};

/**
 * Sleep utility
 */
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Transcreve um chunk com retry simples
 * @param {string} filePath - Caminho do arquivo
 * @param {number} usedSeconds - Segundos já utilizados na API
 * @param {number} attempt - Tentativa atual
 * @param {boolean} skipAcceleration - Se true, não considera aceleração no cálculo
 */
async function transcribeChunk(filePath, usedSeconds = 0, attempt = 0, skipAcceleration = false) {
  console.log(`[Transcribe] Processando ${path.basename(filePath)} (tentativa ${attempt + 1})`);

  let audioStream = null;

  try {
    // Verifica se arquivo existe
    if (!fs.existsSync(filePath)) {
      throw new Error(`Arquivo não encontrado: ${filePath}`);
    }

    const stats = fs.statSync(filePath);
    if (stats.size === 0) {
      throw new Error(`Arquivo vazio: ${filePath}`);
    }

    console.log(`[Transcribe] Arquivo válido: ${(stats.size / 1024).toFixed(1)}KB`);

    // Seleciona cliente Groq baseado na quota
    const quotaLimit = parseInt(process.env.GROQ_PRIMARY_QUOTA_SECONDS) || 7000;
    const groqClient = usedSeconds <= quotaLimit ? groqPrimary : groqBackup;
    console.log(`[Transcribe] Usando API ${usedSeconds <= quotaLimit ? 'primária' : 'backup'}`);

    // Cria stream do arquivo
    audioStream = fs.createReadStream(filePath);

    // Promise da transcrição com timeout manual
    const transcriptionPromise = groqClient.audio.transcriptions.create({
      file: audioStream,
      model: 'whisper-large-v3-turbo',
      response_format: 'verbose_json',
      timestamp_granularities: ['segment'],
      language: 'pt',
      temperature: 0
    });

    // Aplica timeout manual
    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => {
        reject(new Error('Timeout na transcrição da Groq'));
      }, CONFIG.groqTimeout);
    });

    const transcription = await Promise.race([transcriptionPromise, timeoutPromise]);

    // Valida resposta
    if (!transcription) {
      throw new Error('Resposta vazia da API Groq');
    }

    console.log(`[Transcribe] ✅ Sucesso para ${path.basename(filePath)}`);
    return transcription;

  } catch (error) {
    console.error(`[Transcribe] ❌ Erro na tentativa ${attempt + 1}:`, error.message);

    // Retry se ainda tem tentativas
    if (attempt < CONFIG.maxRetries) {
      const delay = CONFIG.baseDelay * (attempt + 1);
      console.log(`[Transcribe] Aguardando ${delay}ms para retry...`);
      await sleep(delay);
      return transcribeChunk(filePath, usedSeconds, attempt + 1, skipAcceleration);
    }

    throw error;
  } finally {
    // Garante que o stream seja fechado para evitar vazamento de file descriptors
    if (audioStream) {
      audioStream.destroy();
    }
  }
}

/**
 * Notifica N8N com timeout e retry simples
 */
async function notifyN8n(requestId, payload) {
  const webhookUrl = process.env.N8N_WEBHOOK_URL;
  if (!webhookUrl) {
    console.error('[Webhook] N8N_WEBHOOK_URL não definido');
    return;
  }

  try {
    console.log(`[Webhook] Enviando notificação para ${requestId}...`);

    const response = await axios.post(webhookUrl,
      { requestId, ...payload },
      {
        timeout: CONFIG.webhookTimeout,
        headers: { 'Content-Type': 'application/json' }
      }
    );

    console.log(`[Webhook] ✅ Sucesso (${response.status})`);
  } catch (error) {
    console.error('[Webhook] ❌ Falha:', error.message);

    // Tenta uma vez mais após delay
    try {
      await sleep(3000);
      await axios.post(webhookUrl, { requestId, ...payload }, { timeout: CONFIG.webhookTimeout });
      console.log('[Webhook] ✅ Sucesso no retry');
    } catch (retryError) {
      console.error('[Webhook] ❌ Falha definitiva:', retryError.message);
    }
  }
}

/**
 * Limpeza de arquivos
 */
async function cleanup(requestId) {
  const baseDir = path.resolve(__dirname, '..');
  const dirs = [
    path.join(baseDir, 'chunks', requestId),
    path.join(baseDir, 'uploads', requestId)
  ];

  for (const dir of dirs) {
    try {
      if (fs.existsSync(dir)) {
        const files = await fsp.readdir(dir);
        await Promise.all(files.map(f =>
          fsp.unlink(path.join(dir, f)).catch(() => { })
        ));
        await fsp.rmdir(dir);
        console.log(`[Cleanup] ✅ ${dir}`);
      }
    } catch (error) {
      console.error(`[Cleanup] ❌ ${dir}:`, error.message);
    }
  }
}

/**
 * Worker principal - versão com suporte a áudios curtos
 */
new Worker('transcription', async (job) => {
  const { requestId, chunkPaths, skipAcceleration = false } = job.data;
  const startTime = Date.now();

  console.log(`[Worker] 🚀 Iniciando job ${requestId} com ${chunkPaths?.length || 0} chunks`);
  console.log(`[Worker] Skip acceleration: ${skipAcceleration}`);

  if (!Array.isArray(chunkPaths) || chunkPaths.length === 0) {
    throw new Error('chunkPaths inválido');
  }

  try {
    // Marca como processando no Redis
    try {
      await redis.set(`transcription:${requestId}`, 'PROCESSING', 'EX', 600);
      console.log(`[Worker] Status marcado como PROCESSING no Redis`);
    } catch (redisError) {
      console.error('[Worker] Erro ao marcar status no Redis:', redisError.message);
    }

    const allSegments = [];
    let usedSeconds = 0;
    let processedCount = 0;
    let errorCount = 0;

    // Processa chunks sequencialmente (mais estável)
    for (let i = 0; i < chunkPaths.length; i++) {
      const filePath = chunkPaths[i];
      console.log(`[Worker] Processando chunk ${i + 1}/${chunkPaths.length}: ${path.basename(filePath)}`);

      try {
        // Calcula duração e atualiza contador
        const duration = await getAudioDuration(filePath);

        // Se skipAcceleration é true, não divide por 2 (áudio não foi acelerado)
        const effectiveDuration = skipAcceleration ? duration : duration / 2;
        usedSeconds += effectiveDuration;

        console.log(`[Worker] Duração: ${duration.toFixed(1)}s (efetiva: ${effectiveDuration.toFixed(1)}s), Total usado: ${usedSeconds.toFixed(1)}s`);

        // Transcreve o chunk
        const transcription = await transcribeChunk(filePath, usedSeconds, 0, skipAcceleration);

        // Processa resultado
        if (transcription.segments && transcription.segments.length > 0) {
          allSegments.push(...transcription.segments);
          console.log(`[Worker] ✅ ${transcription.segments.length} segmentos adicionados`);
        } else if (transcription.text) {
          allSegments.push({ text: transcription.text });
          console.log(`[Worker] ✅ Texto direto adicionado`);
        }

        processedCount++;

      } catch (error) {
        console.error(`[Worker] ❌ Falha no chunk ${i + 1}:`, error.message);
        errorCount++;

        // Se mais da metade falhou, para o processo
        if (errorCount > chunkPaths.length / 2) {
          throw new Error(`Muitos chunks falharam: ${errorCount}/${chunkPaths.length}`);
        }
      }

      // Pequeno delay entre chunks para não sobrecarregar
      if (i < chunkPaths.length - 1) {
        await sleep(1000);
      }
    }

    // Verifica se temos conteúdo suficiente
    if (allSegments.length === 0) {
      throw new Error('Nenhum segmento foi transcrito com sucesso');
    }

    // Monta texto final
    const fullText = allSegments
      .map(s => s.text || '')
      .join(' ')
      .trim()
      .replace(/\s+/g, ' '); // Remove espaços duplos

    if (!fullText) {
      throw new Error('Texto final vazio');
    }

    console.log(`[Worker] ✅ Transcrição concluída: ${fullText.length} caracteres`);

    // Salva no Redis com retry
    try {
      await redis.set(`transcription:${requestId}`, fullText, 'EX', 3600);
      console.log('[Worker] ✅ Resultado salvo no Redis');
    } catch (redisError) {
      console.error('[Worker] ❌ Erro ao salvar no Redis:', redisError.message);
      // Tenta uma vez mais
      try {
        await sleep(2000);
        await redis.set(`transcription:${requestId}`, fullText, 'EX', 3600);
        console.log('[Worker] ✅ Resultado salvo no Redis (retry)');
      } catch (retryError) {
        console.error('[Worker] ❌ Falha definitiva ao salvar no Redis:', retryError.message);
      }
    }

    // Notifica N8N
    await notifyN8n(requestId, {
      text: fullText,
      stats: {
        totalChunks: chunkPaths.length,
        processedChunks: processedCount,
        errorChunks: errorCount,
        processingTimeMs: Date.now() - startTime,
        textLength: fullText.length,
        shortAudio: skipAcceleration,
        usedApiSeconds: usedSeconds.toFixed(1)
      }
    });

    console.log(`[Worker] ✅ Job ${requestId} concluído em ${((Date.now() - startTime) / 1000).toFixed(1)}s`);

  } catch (error) {
    console.error(`[Worker] ❌ Erro fatal no job ${requestId}:`, error.message);

    // Marca erro no Redis
    const errorObj = {
      code: 'TRANSCRIPTION_FAILED',
      message: error.message,
      timestamp: new Date().toISOString()
    };

    try {
      await redis.set(`transcription-error:${requestId}`, JSON.stringify(errorObj), 'EX', 300);
    } catch (redisError) {
      console.error('[Worker] Erro ao marcar falha no Redis:', redisError.message);
    }

    // Notifica N8N sobre o erro
    await notifyN8n(requestId, { error: errorObj });

    throw error; // Re-throw para marcar job como failed
  } finally {
    // Limpeza sempre executa
    await cleanup(requestId);
  }
}, {
  connection,
  concurrency: 1, // Processa um job por vez
  settings: {
    stalledInterval: 60000, // 1 minuto
    maxStalledCount: 1
  }
});

// Event listeners simples
const queueEvents = new QueueEvents('transcription', { connection });

queueEvents.on('failed', ({ jobId, failedReason }) => {
  console.error(`[Queue] ❌ Job ${jobId} falhou: ${failedReason}`);
});

queueEvents.on('completed', ({ jobId }) => {
  console.log(`[Queue] ✅ Job ${jobId} concluído`);
});

queueEvents.on('stalled', ({ jobId }) => {
  console.warn(`[Queue] ⚠️ Job ${jobId} travado - será reprocessado`);
});

console.log('[Worker] ✅ TranscriptionWorker iniciado e pronto');