// test-redis.js - Teste rápido para identificar o problema
require('dotenv').config();
const IORedis = require('ioredis');

console.log('🔍 TESTE RÁPIDO DE CONECTIVIDADE REDIS');
console.log('=====================================\n');

// Configurações para testar
const configs = [
  {
    name: 'Configuração Mínima',
    options: {
      host: '147.93.35.157',
      port: 5432,
      username: 'default',
      password: 'rNr6i2rS5k1M92XWNuKYh80CinOTiYD0ejT8eETbtkhrzV4iyT9aknte8XBQ2dUj',
      connectTimeout: 10000,
      commandTimeout: 5000,
      maxRetriesPerRequest: null,
      retryDelayOnFailover: 100
    }
  },
  {
    name: 'Sem Socket Timeout',
    options: {
      host: '147.93.35.157',
      port: 5432,
      username: 'default', 
      password: 'rNr6i2rS5k1M92XWNuKYh80CinOTiYD0ejT8eETbtkhrzV4iyT9aknte8XBQ2dUj',
      connectTimeout: 15000,
      commandTimeout: 8000,
      maxRetriesPerRequest: null,
      // SEM socketTimeout definido
      keepAlive: true,
      family: 4
    }
  },
  {
    name: 'Socket Timeout 30s',
    options: {
      host: '147.93.35.157',
      port: 5432,
      username: 'default',
      password: 'rNr6i2rS5k1M92XWNuKYh80CinOTiYD0ejT8eETbtkhrzV4iyT9aknte8XBQ2dUj',
      connectTimeout: 15000,
      commandTimeout: 8000,
      maxRetriesPerRequest: null,
      socketTimeout: 30000, // 30 segundos
      keepAlive: true,
      family: 4
    }
  }
];

async function testConfig(config) {
  console.log(`\n🧪 Testando: ${config.name}`);
  console.log('   Configuração:', JSON.stringify(config.options, null, 2));
  
  const redis = new IORedis(config.options);
  
  return new Promise((resolve) => {
    let resolved = false;
    
    // Timeout de teste
    const testTimeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        console.log('   ❌ TIMEOUT - não conectou em 20 segundos');
        redis.disconnect();
        resolve(false);
      }
    }, 20000);
    
    // Success
    redis.on('ready', async () => {
      if (!resolved) {
        resolved = true;
        clearTimeout(testTimeout);
        
        try {
          const pingResult = await redis.ping();
          console.log('   ✅ SUCESSO - Ping:', pingResult);
          
          // Teste operação
          await redis.set('test:config', 'ok', 'EX', 10);
          const value = await redis.get('test:config');
          console.log('   ✅ SET/GET funcionando:', value);
          
          redis.disconnect();
          resolve(true);
          
        } catch (error) {
          console.log('   ❌ Ping/operação falhou:', error.message);
          redis.disconnect();
          resolve(false);
        }
      }
    });
    
    // Errors
    redis.on('error', (err) => {
      if (!resolved) {
        console.log('   ❌ ERRO:', err.message);
      }
    });
    
    redis.on('close', () => {
      if (!resolved) {
        resolved = true;
        clearTimeout(testTimeout);
        console.log('   ❌ CONEXÃO FECHADA antes de conectar');
        resolve(false);
      }
    });
  });
}

async function runTests() {
  console.log('Iniciando testes de conectividade...\n');
  
  for (const config of configs) {
    const success = await testConfig(config);
    
    if (success) {
      console.log(`\n🎯 CONFIGURAÇÃO FUNCIONANDO: ${config.name}`);
      console.log('📋 Use esta configuração no bullmqConnection.js:');
      console.log('```javascript');
      console.log('const redisOptions = ' + JSON.stringify(config.options, null, 2) + ';');
      console.log('```\n');
      break;
    }
    
    // Pausa entre testes
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  
  console.log('🔚 Teste concluído');
  process.exit(0);
}

runTests().catch(error => {
  console.error('❌ Erro no teste:', error.message);
  process.exit(1);
});