require('dotenv').config();

// Validação de variáveis de ambiente obrigatórias
const { validateEnv } = require('./utils/validateEnv');
validateEnv();

const express = require('express');
const multer = require('multer');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegPath = require('ffmpeg-static');
const ffprobePath = require('ffprobe-static').path;
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { transcriptionQueue } = require('./queues/transcriptionQueue');
const ErrorCodes = require('./utils/errorCodes');

const app = express();
const PORT = process.env.PORT || 3000;

// Diretórios de trabalho
const uploadDir = path.join(__dirname, 'uploads');
const chunksDir = path.join(__dirname, 'chunks');

fs.mkdirSync(uploadDir, { recursive: true });
fs.mkdirSync(chunksDir, { recursive: true });

// ffmpeg config
ffmpeg.setFfmpegPath(ffmpegPath);
ffmpeg.setFfprobePath(ffprobePath);

// Imports dos utils
const { redis } = require('./utils/redis');
const { getAudioDuration, convertToFlac, removeSilence } = require('./utils/audio');
const { runCleanup } = require('./scripts/cleanupOldFiles');

console.log('[Init] Servidor inicializando...');

// Limpeza automática periódica de arquivos órfãos
const CLEANUP_INTERVAL_HOURS = parseInt(process.env.CLEANUP_INTERVAL_HOURS) || 6;
const CLEANUP_INTERVAL_MS = CLEANUP_INTERVAL_HOURS * 60 * 60 * 1000;

// Executa limpeza na inicialização (após 30 segundos)
setTimeout(() => {
  console.log('[Init] Executando limpeza inicial de arquivos órfãos...');
  runCleanup().catch(err => console.error('[Cleanup] Erro na limpeza inicial:', err.message));
}, 30000);

// Configura limpeza periódica
setInterval(() => {
  console.log('[Cleanup] Executando limpeza periódica...');
  runCleanup().catch(err => console.error('[Cleanup] Erro na limpeza periódica:', err.message));
}, CLEANUP_INTERVAL_MS);

console.log(`[Init] Limpeza automática configurada: a cada ${CLEANUP_INTERVAL_HOURS}h`);


// Rate limiting para proteção contra abuso
const rateLimit = require('express-rate-limit');

const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  max: 10, // máximo 10 uploads por IP
  message: {
    error: 'RATE_LIMIT_EXCEEDED',
    message: 'Muitas requisições. Tente novamente em 15 minutos.',
    retryAfter: '15 minutos'
  },
  standardHeaders: true, // Retorna info de rate limit nos headers `RateLimit-*`
  legacyHeaders: false, // Desabilita headers `X-RateLimit-*`
  handler: (req, res) => {
    console.warn(`[RateLimit] IP ${req.ip} excedeu o limite de requisições`);
    res.status(429).json({
      error: 'RATE_LIMIT_EXCEEDED',
      message: 'Muitas requisições. Tente novamente em 15 minutos.',
      retryAfter: '15 minutos'
    });
  }
});

const statusLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minuto
  max: 30, // máximo 30 consultas de status por IP
  message: {
    error: 'RATE_LIMIT_EXCEEDED',
    message: 'Muitas consultas de status. Aguarde um momento.'
  }
});

// Middleware de logging simples
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
});

// Health check com timeout
app.get('/health', async (req, res) => {
  try {
    // Promise com timeout para evitar travamento
    const pingPromise = redis.ping();
    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Redis ping timeout')), 5000);
    });

    await Promise.race([pingPromise, timeoutPromise]);
    res.json({ status: 'ok', redis: 'connected' });
  } catch (error) {
    console.error('[Health] Redis não conectado:', error.message);
    res.status(503).json({ status: 'error', redis: 'disconnected' });
  }
});

/**
 * Split de áudio com timeout aprimorado
 */
function splitAudio(filePath, outputBase, duration, parts, targetDir) {
  return new Promise((resolve, reject) => {
    const segmentDuration = duration / parts;
    const promises = [];

    console.log(`[Split] Dividindo em ${parts} partes de ${segmentDuration.toFixed(1)}s cada`);

    for (let i = 0; i < parts; i++) {
      const start = i * segmentDuration;
      const partName = `${outputBase}-part${String(i + 1).padStart(3, '0')}.flac`;
      const outputPath = path.join(targetDir, partName);

      const p = new Promise((resolveChunk, rejectChunk) => {
        let completed = false;

        const command = ffmpeg(filePath)
          .setStartTime(start)
          .setDuration(segmentDuration)
          .audioFilters('atempo=2.0')
          .audioCodec('flac')
          .outputOptions([
            '-ar 16000',
            '-ac 1',
            '-compression_level 5'
          ])
          .output(outputPath)
          .on('start', (cmdLine) => {
            console.log(`[FFmpeg] Iniciando parte ${i + 1}...`);
          })
          .on('end', () => {
            if (!completed) {
              completed = true;
              console.log(`[Split] ✅ Parte ${i + 1} concluída`);
              resolveChunk(outputPath);
            }
          })
          .on('error', (err) => {
            if (!completed) {
              completed = true;
              console.error(`[Split] ❌ Erro na parte ${i + 1}:`, err.message);
              rejectChunk(err);
            }
          });

        // Timeout baseado no tamanho do arquivo e parte
        const timeoutMs = Math.max(180000, segmentDuration * 2000); // Mínimo 3 min, ou 2s por segundo de áudio
        const timeout = setTimeout(() => {
          if (!completed) {
            completed = true;
            console.error(`[Split] ⏰ Timeout na parte ${i + 1} após ${timeoutMs}ms`);
            command.kill('SIGKILL');
            rejectChunk(new Error(`Timeout na parte ${i + 1}`));
          }
        }, timeoutMs);

        command.run();
      });

      promises.push(p);
    }

    Promise.allSettled(promises).then(results => {
      const successful = results
        .filter(r => r.status === 'fulfilled')
        .map(r => r.value);

      const failed = results.filter(r => r.status === 'rejected');

      if (failed.length > 0) {
        console.error(`[Split] ${failed.length} partes falharam`);
      }

      if (successful.length === 0) {
        reject(new Error('Todas as partes falharam no split'));
      } else {
        console.log(`[Split] ✅ ${successful.length}/${parts} partes bem-sucedidas`);
        resolve(successful);
      }
    });
  });
}

// Configuração do Multer com limites corretos
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    req.requestId = uuidv4();
    const dir = path.join(uploadDir, req.requestId);
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => cb(null, `original-${file.originalname}`)
});

const upload = multer({
  storage,
  limits: {
    fileSize: 200 * 1024 * 1024, // 200MB em bytes
    fieldSize: 200 * 1024 * 1024  // Também aumenta o limite de field
  },
  fileFilter: (req, file, cb) => {
    console.log(`[Upload] Recebendo arquivo: ${file.originalname} (${file.mimetype})`);
    cb(null, true);
  }
});

// Função auxiliar para Redis com timeout
async function setRedisWithTimeout(key, value, expireSeconds = 600) {
  try {
    const setPromise = redis.set(key, value, 'EX', expireSeconds);
    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Redis SET timeout')), 10000);
    });

    await Promise.race([setPromise, timeoutPromise]);
    console.log(`[Redis] ✅ Chave definida: ${key}`);
    return true;
  } catch (error) {
    console.error(`[Redis] ❌ Erro ao definir ${key}:`, error.message);
    return false;
  }
}

async function getRedisWithTimeout(key) {
  try {
    const getPromise = redis.get(key);
    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Redis GET timeout')), 8000);
    });

    return await Promise.race([getPromise, timeoutPromise]);
  } catch (error) {
    console.error(`[Redis] ❌ Erro ao buscar ${key}:`, error.message);
    return null;
  }
}

// Rota principal com correções e rate limiting
app.post('/split-audio', uploadLimiter, upload.single('audio'), async (req, res, next) => {
  console.log(`[API] 🚀 Processando novo áudio: ${req.requestId}`);

  try {
    if (!req.file || !req.requestId) {
      return res.status(400).json({
        error: 'INVALID_REQUEST',
        message: 'Arquivo ausente ou ID inválido.'
      });
    }

    const chunksPath = path.join(chunksDir, req.requestId);
    fs.mkdirSync(chunksPath, { recursive: true });

    const originalPath = req.file.path;
    const audioBase = path.parse(req.file.filename).name;
    const convertedPath = path.join(path.dirname(originalPath), `${audioBase}-converted.flac`);

    console.log(`[API] Arquivo: ${req.file.originalname}`);
    console.log(`[API] Tamanho: ${(req.file.size / 1024 / 1024).toFixed(2)}MB`);

    // Marca como pendente no Redis com timeout
    await setRedisWithTimeout(`transcription:${req.requestId}`, 'PENDING', 600);

    // 1. Converte para FLAC
    console.log('[API] Convertendo para FLAC...');
    await convertToFlac(originalPath, convertedPath);

    // 2. Verifica duração do áudio convertido
    const duration = await getAudioDuration(convertedPath);
    console.log(`[API] Duração do áudio: ${duration.toFixed(1)}s`);

    // 3. Se <= 60 segundos, vai direto para o worker
    if (duration <= 60) {
      console.log('[API] 📋 Áudio <= 60s - Enviando direto para transcrição');

      await transcriptionQueue.add('process-audio', {
        requestId: req.requestId,
        chunkPaths: [path.resolve(convertedPath)],
        skipAcceleration: true
      }, {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: 5,
        removeOnFail: 3
      });

      console.log(`[API] ✅ Job enfileirado direto: ${req.requestId}`);

      return res.json({
        success: true,
        requestId: req.requestId,
        message: 'Áudio curto enviado diretamente para transcrição',
        duration: duration.toFixed(1),
        shortAudio: true,
        debug: {
          version: '2025-08-07-timeout-fix',
          timestamp: new Date().toISOString(),
          fileSize: req.file.size
        }
      });
    }

    // 4. Processamento completo para áudios > 60s
    console.log('[API] 📋 Áudio > 60s - Aplicando processamento completo');

    const shouldRemoveSilence = process.env.REMOVE_SILENCE === 'true';
    const finalPath = shouldRemoveSilence
      ? convertedPath.replace('.flac', '-cleaned.flac')
      : convertedPath;

    if (shouldRemoveSilence) {
      console.log('[API] Removendo silêncio...');
      await removeSilence(convertedPath, finalPath);
    }

    const stats = fs.statSync(finalPath);
    const fileSize = stats.size;
    const finalDuration = await getAudioDuration(finalPath);

    // Calcula partes baseado no tamanho
    const MAX_SIZE = 25 * 1024 * 1024; // 25MB
    const parts = fileSize > MAX_SIZE ? Math.ceil(fileSize / MAX_SIZE) : 1;

    console.log(`[API] Análise: ${(fileSize / 1024 / 1024).toFixed(2)}MB, ${finalDuration.toFixed(1)}s, ${parts} partes`);

    // Divide o áudio
    console.log('[API] Dividindo áudio...');
    const chunkFiles = await splitAudio(finalPath, audioBase, finalDuration, parts, chunksPath);

    if (chunkFiles.length === 0) {
      throw new Error('Nenhum chunk foi gerado');
    }

    // Adiciona à fila
    await transcriptionQueue.add('process-audio', {
      requestId: req.requestId,
      chunkPaths: chunkFiles.map(file => path.resolve(file)),
      skipAcceleration: false
    }, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: 5,
      removeOnFail: 3
    });

    console.log(`[API] ✅ Job enfileirado: ${req.requestId}`);

    const urls = chunkFiles.map(file => {
      return `${req.protocol}://${req.get('host')}/chunks/${req.requestId}/${path.basename(file)}`;
    });

    res.json({
      success: true,
      requestId: req.requestId,
      message: 'Áudio processado e enviado para transcrição',
      duration: finalDuration.toFixed(1),
      parts: urls.length,
      urls: urls,
      shortAudio: false,
      debug: {
        version: '2025-08-07-timeout-fix',
        timestamp: new Date().toISOString(),
        originalFileSize: req.file.size,
        processedFileSize: fileSize
      }
    });

  } catch (err) {
    console.error(`[API] ❌ Erro no processamento:`, err.message);

    if (req.requestId) {
      await setRedisWithTimeout(`transcription-error:${req.requestId}`, JSON.stringify({
        code: 'PROCESSING_ERROR',
        message: err.message,
        timestamp: new Date().toISOString()
      }), 300);
    }

    next({ code: 'PROCESSING_ERROR', message: err.message, original: err });
  }
});

// Middleware de tratamento de erros corrigido
app.use((err, req, res, next) => {
  console.error('[Error Handler]', err.message || err);

  // Multer errors - específico para arquivo muito grande
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ // Status 413 = Payload Too Large
      error: 'FILE_TOO_LARGE',
      message: 'Arquivo muito grande (máximo 200MB)',
      limit: '200MB',
      received: req.file ? `${(req.file.size / 1024 / 1024).toFixed(2)}MB` : 'unknown'
    });
  }

  // Outros erros do Multer
  if (err.code === 'LIMIT_FIELD_VALUE') {
    return res.status(413).json({
      error: 'FIELD_TOO_LARGE',
      message: 'Campo muito grande'
    });
  }

  if (err.code === 'LIMIT_UNEXPECTED_FILE') {
    return res.status(400).json({
      error: 'UNEXPECTED_FILE',
      message: 'Campo de arquivo inesperado'
    });
  }

  // Erro customizado
  if (err.code === 'PROCESSING_ERROR') {
    return res.status(500).json({
      error: err.code,
      message: err.message
    });
  }

  // Erro genérico
  res.status(500).json({
    error: 'INTERNAL_SERVER_ERROR',
    message: 'Erro interno do servidor'
  });
});

// Servir arquivos de chunks
app.use('/chunks/:requestId', (req, res, next) => {
  const dir = path.join(chunksDir, req.params.requestId);
  express.static(dir)(req, res, next);
});

// GET /status/:requestId com timeout e rate limiting
app.get('/status/:requestId', statusLimiter, async (req, res) => {
  const { requestId } = req.params;
  console.log(`[Status] Verificando status de ${requestId}`);

  try {
    // Busca dados do Redis com timeout
    const [statusValue, errorValue] = await Promise.allSettled([
      getRedisWithTimeout(`transcription:${requestId}`),
      getRedisWithTimeout(`transcription-error:${requestId}`)
    ]);

    const status = statusValue.status === 'fulfilled' ? statusValue.value : null;
    const error = errorValue.status === 'fulfilled' ? errorValue.value : null;

    console.log(`[Status] Redis - status: ${status}, error: ${error ? 'sim' : 'não'}`);

    // Se há erro
    if (error) {
      try {
        const errorObj = JSON.parse(error);
        return res.status(500).json({
          requestId,
          status: 'error',
          error: errorObj,
          timestamp: new Date().toISOString()
        });
      } catch {
        return res.status(500).json({
          requestId,
          status: 'error',
          error: { message: error },
          timestamp: new Date().toISOString()
        });
      }
    }

    // Se ainda está processando
    if (!status || status === 'PENDING' || status === 'PROCESSING') {
      return res.json({
        requestId,
        status: status === 'PROCESSING' ? 'processing' : 'pending',
        timestamp: new Date().toISOString()
      });
    }

    // Transcrição concluída
    res.json({
      requestId,
      status: 'completed',
      text: status,
      length: status.length,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error(`[Status] Erro ao verificar ${requestId}:`, error.message);
    res.status(500).json({
      requestId,
      status: 'error',
      error: { message: 'Erro ao verificar status - possível timeout Redis' },
      timestamp: new Date().toISOString()
    });
  }
});

// Estatísticas da fila com timeout
app.get('/queue/stats', async (req, res) => {
  try {
    const promises = [
      transcriptionQueue.getWaiting(),
      transcriptionQueue.getActive(),
      transcriptionQueue.getCompleted(),
      transcriptionQueue.getFailed()
    ];

    // Timeout para não travar
    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Queue stats timeout')), 10000);
    });

    const [waiting, active, completed, failed] = await Promise.race([
      Promise.allSettled(promises),
      timeoutPromise
    ]);

    res.json({
      queue: {
        waiting: waiting?.status === 'fulfilled' ? waiting.value.length : 0,
        active: active?.status === 'fulfilled' ? active.value.length : 0,
        completed: completed?.status === 'fulfilled' ? completed.value.length : 0,
        failed: failed?.status === 'fulfilled' ? failed.value.length : 0
      },
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('[Queue Stats] Erro:', error.message);
    res.status(500).json({
      error: 'Falha ao obter estatísticas',
      message: error.message
    });
  }
});

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('\n[Shutdown] Encerrando servidor...');
  try {
    await transcriptionQueue.close();
    await redis.quit();
    console.log('[Shutdown] ✅ Conexões fechadas');
    process.exit(0);
  } catch (error) {
    console.error('[Shutdown] Erro:', error.message);
    process.exit(1);
  }
});

// Tratamento de erros não capturados
process.on('uncaughtException', (error) => {
  console.error('[Fatal] Uncaught Exception:', error.message);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('[Fatal] Unhandled Rejection:', reason);
  process.exit(1);
});

// Inicialização
const server = app.listen(PORT, () => {
  console.log(`[Server] ✅ API rodando em http://localhost:${PORT}`);
  console.log(`[Server] Versão: 2025-08-07-timeout-fix`);
  console.log(`[Server] Limite de arquivo: 200MB`);
  console.log(`[Server] PID: ${process.pid}`);
});

// Configurações do servidor
server.timeout = 600000; // 10 minutos timeout
server.keepAliveTimeout = 120000; // 2 minutos keep alive
server.headersTimeout = 120000; // 2 minutos headers timeout

console.log('[Init] ✅ Servidor inicializado com correções de timeout');