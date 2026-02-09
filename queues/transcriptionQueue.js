// queues/transcriptionQueue.js
const { Queue, QueueEvents } = require('bullmq');
const { connection }        = require('../utils/bullmqConnection');

// 1) Fila
const transcriptionQueue = new Queue('transcription', { connection });

// 2) Eventos (opcional)
const queueEvents = new QueueEvents('transcription', { connection });
queueEvents.on('failed', ({ jobId, failedReason }) =>
  console.error(`[QueueEvents] Job ${jobId} falhou:`, failedReason)
);

// 3) Exporte **depois** das declarações
module.exports = { transcriptionQueue, queueEvents };
