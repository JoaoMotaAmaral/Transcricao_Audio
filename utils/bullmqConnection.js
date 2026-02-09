// utils/bullmqConnection.js - Versão com timeout otimizado
const IORedis = require('ioredis');

// Configuração otimizada para evitar timeouts
const redisOptions = {
  host: '147.93.35.157',
  port: 5432,
  username: 'default',
  password: 'rNr6i2rS5k1M92XWNuKYh80CinOTiYD0ejT8eETbtkhrzV4iyT9aknte8XBQ2dUj',
  
  // ✅ CONFIGURAÇÕES DE TIMEOUT OTIMIZADAS
  connectTimeout: 30000,           // 30s para conectar (aumentado)
  commandTimeout: 15000,           // 15s para comandos (aumentado)
  lazyConnect: true,               // Conecta apenas quando necessário
  maxRetriesPerRequest: 3,         // Máximo 3 tentativas por comando
  retryDelayOnFailover: 1000,      // 1s delay entre tentativas
  
  // ✅ CONFIGURAÇÕES DE REDE
  keepAlive: true,                 // Mantém conexão viva
  family: 4,                       // Força IPv4
  enableAutoPipelining: true,      // Pipeline automático para performance
  
  // ✅ CONFIGURAÇÕES DE RECONEXÃO  
  retryDelayOnClusterDown: 1000,   // Delay para reconexão
  enableReadyCheck: true,          // Verifica se Redis está pronto
  maxLoadingTimeout: 5000,         // Timeout para loading
  
  // ✅ CONFIGURAÇÕES AVANÇADAS
  autoResubscribe: true,           // Reinscreve automaticamente
  autoResendUnfulfilledCommands: true, // Reenvia comandos pendentes
  
  // ✅ Configuração específica para BullMQ
  db: 0,                           // Database padrão
};

console.log('[Redis] Configurando conexão otimizada...');

// Conexão principal com eventos de log
const redis = new IORedis(redisOptions);

// Event listeners para debug
redis.on('connect', () => {
  console.log('[Redis] ✅ Conectando ao servidor...');
});

redis.on('ready', () => {
  console.log('[Redis] ✅ Conexão estabelecida e pronta');
});

redis.on('error', (err) => {
  console.error('[Redis] ❌ Erro de conexão:', err.message);
  
  // Log específico para timeouts
  if (err.message.includes('timeout') || err.message.includes('ETIMEDOUT')) {
    console.error('[Redis] 🕐 Detectado problema de timeout - verificar rede/servidor');
  }
});

redis.on('close', () => {
  console.warn('[Redis] ⚠️ Conexão fechada');
});

redis.on('reconnecting', (time) => {
  console.log(`[Redis] 🔄 Reconectando em ${time}ms...`);
});

redis.on('end', () => {
  console.log('[Redis] 🔚 Conexão encerrada');
});

// Teste inicial de conectividade
redis.ping().then(result => {
  console.log('[Redis] 🏓 Ping inicial bem-sucedido:', result);
}).catch(err => {
  console.error('[Redis] ❌ Ping inicial falhou:', err.message);
});

// Exporta tanto a instância quanto as opções para BullMQ
module.exports = { 
  redis, 
  connection: redisOptions 
};