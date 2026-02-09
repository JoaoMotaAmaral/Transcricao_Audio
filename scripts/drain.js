// scripts/drain.js (execução única em dev)
require('dotenv').config();
const { transcriptionQueue } = require('../queues/transcriptionQueue');

(async () => {
  await transcriptionQueue.drain(true);   // limpa wait + active + delayed
  console.log('Fila drenada');
  process.exit(0);
})();
