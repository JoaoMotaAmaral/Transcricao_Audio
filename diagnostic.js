// diagnostic.js - Script para diagnosticar problemas de conexão
require('dotenv').config();

const IORedis = require('ioredis');
const { execSync } = require('child_process');

console.log('🔍 DIAGNÓSTICO DO SISTEMA DE TRANSCRIÇÃO');
console.log('==========================================\n');

// 1. Verificação das variáveis de ambiente
console.log('1. VARIÁVEIS DE AMBIENTE:');
console.log('   REDIS_URL:', process.env.REDIS_URL ? '✅ Definida' : '❌ Não definida');
console.log('   GROQ_API_KEY:', process.env.GROQ_API_KEY ? '✅ Definida' : '❌ Não definida');
console.log('   N8N_WEBHOOK_URL:', process.env.N8N_WEBHOOK_URL ? '✅ Definida' : '❌ Não definida');
console.log('');

// 2. Teste de conectividade Redis
console.log('2. TESTE DE CONECTIVIDADE REDIS:');

async function testRedisConnection() {
  const configs = [
    // Configuração atual (pode estar com problema)
    {
      name: 'Configuração Atual',
      options: {
        host: '147.93.35.157',
        port: 5432,
        username: 'default',
        password: 'rNr6i2rS5k1M92XWNuKYh80CinOTiYD0ejT8eETbtkhrzV4iyT9aknte8XBQ2dUj',
        connectTimeout: 10000,
        commandTimeout: 5000,
        maxRetriesPerRequest: null
      }
    },
    // Configuração alternativa (porta padrão Redis)
    {
      name: 'Porta Padrão Redis (6379)',
      options: {
        host: '147.93.35.157',
        port: 6379,
        username: 'default',
        password: 'rNr6i2rS5k1M92XWNuKYh80CinOTiYD0ejT8eETbtkhrzV4iyT9aknte8XBQ2dUj',
        connectTimeout: 10000,
        commandTimeout: 5000,
        maxRetriesPerRequest: null
      }
    },
    // Configuração sem autenticação
    {
      name: 'Sem Username',
      options: {
        host: '147.93.35.157',
        port: 5432,
        password: 'rNr6i2rS5k1M92XWNuKYh80CinOTiYD0ejT8eETbtkhrzV4iyT9aknte8XBQ2dUj',
        connectTimeout: 10000,
        commandTimeout: 5000,
        maxRetriesPerRequest: null
      }
    }
  ];

  for (const config of configs) {
    console.log(`\n   Testando: ${config.name}`);
    const redis = new IORedis(config.options);
    
    try {
      // Teste de ping com timeout
      const pingPromise = redis.ping();
      const timeoutPromise = new Promise((_, reject) => {
        setTimeout(() => reject(new Error('Timeout')), 15000);
      });
      
      const result = await Promise.race([pingPromise, timeoutPromise]);
      console.log(`   ✅ PING bem-sucedido: ${result}`);
      
      // Teste de operações básicas
      await redis.set('test:diagnostic', 'ok', 'EX', 10);
      const value = await redis.get('test:diagnostic');
      console.log(`   ✅ SET/GET bem-sucedido: ${value}`);
      
      // Informações do servidor
      const info = await redis.info('server');
      const redisVersion = info.match(/redis_version:([^\r\n]+)/)?.[1];
      console.log(`   ✅ Versão do Redis: ${redisVersion || 'N/A'}`);
      
      redis.disconnect();
      console.log(`   ✅ ${config.name} - FUNCIONANDO!`);
      return config.options;
      
    } catch (error) {
      console.log(`   ❌ ${config.name} - Falhou: ${error.message}`);
      redis.disconnect();
    }
  }
  
  return null;
}

// 3. Teste de rede
console.log('3. TESTE DE CONECTIVIDADE DE REDE:');

function testNetworkConnectivity() {
  try {
    // Teste de ping para o host Redis
    console.log('   Testando ping para 147.93.35.157...');
    const pingResult = execSync('ping -n 1 147.93.35.157', { encoding: 'utf8', timeout: 10000 });
    console.log('   ✅ Ping bem-sucedido');
    
    // Teste de telnet para as portas
    console.log('   Testando conectividade para portas...');
    
    // Note: telnet pode não estar disponível no Windows por padrão
    // Usaremos PowerShell Test-NetConnection se estiver no Windows
    
    if (process.platform === 'win32') {
      try {
        const testPort5432 = execSync('powershell "Test-NetConnection -ComputerName 147.93.35.157 -Port 5432 -InformationLevel Quiet"', { encoding: 'utf8', timeout: 10000 });
        console.log(`   Porta 5432: ${testPort5432.trim() === 'True' ? '✅ Aberta' : '❌ Fechada'}`);
        
        const testPort6379 = execSync('powershell "Test-NetConnection -ComputerName 147.93.35.157 -Port 6379 -InformationLevel Quiet"', { encoding: 'utf8', timeout: 10000 });
        console.log(`   Porta 6379: ${testPort6379.trim() === 'True' ? '✅ Aberta' : '❌ Fechada'}`);
      } catch (error) {
        console.log('   ⚠️ Não foi possível testar portas via PowerShell');
      }
    }
    
  } catch (error) {
    console.log(`   ❌ Teste de rede falhou: ${error.message}`);
  }
}

// 4. Verificação de dependências
console.log('\n4. VERIFICAÇÃO DE DEPENDÊNCIAS:');

function checkDependencies() {
  const requiredPackages = [
    'ioredis', 'bullmq', 'ffmpeg-static', 'groq-sdk', 'express', 'multer'
  ];
  
  for (const pkg of requiredPackages) {
    try {
      require(pkg);
      console.log(`   ✅ ${pkg}`);
    } catch (error) {
      console.log(`   ❌ ${pkg} - ${error.message}`);
    }
  }
}

// 5. Teste de FFmpeg
console.log('\n5. VERIFICAÇÃO DE FFMPEG:');

function checkFFmpeg() {
  try {
    const ffmpegStatic = require('ffmpeg-static');
    const ffprobeStatic = require('ffprobe-static');
    
    console.log(`   ✅ ffmpeg-static: ${ffmpegStatic}`);
    console.log(`   ✅ ffprobe-static: ${ffprobeStatic.path}`);
    
    // Teste se os executáveis existem
    const fs = require('fs');
    if (fs.existsSync(ffmpegStatic)) {
      console.log('   ✅ Executável FFmpeg encontrado');
    } else {
      console.log('   ❌ Executável FFmpeg não encontrado');
    }
    
  } catch (error) {
    console.log(`   ❌ Erro ao verificar FFmpeg: ${error.message}`);
  }
}

// 6. Função principal de diagnóstico
async function runDiagnostic() {
  console.log('');
  
  // Testa dependências
  checkDependencies();
  
  // Testa FFmpeg
  checkFFmpeg();
  
  // Testa rede
  testNetworkConnectivity();
  
  // Testa Redis
  const workingRedisConfig = await testRedisConnection();
  
  console.log('\n==========================================');
  console.log('📋 RESUMO DO DIAGNÓSTICO:');
  
  if (workingRedisConfig) {
    console.log('✅ Redis: Conectividade OK');
    console.log('\n🔧 CONFIGURAÇÃO RECOMENDADA:');
    console.log('   Host:', workingRedisConfig.host);
    console.log('   Porta:', workingRedisConfig.port);
    console.log('   Username:', workingRedisConfig.username || 'N/A');
    console.log('   Password: [CONFIGURADO]');
    
    console.log('\n📝 PRÓXIMOS PASSOS:');
    console.log('1. Use a configuração Redis que funcionou');
    console.log('2. Substitua os arquivos pelos novos códigos');
    console.log('3. Reinicie o worker: node queues/TranscriptionWorker.js');
    console.log('4. Reinicie o servidor: node index.js');
    console.log('5. Teste com um arquivo pequeno');
    
  } else {
    console.log('❌ Redis: Problemas de conectividade detectados');
    console.log('\n🚨 AÇÕES NECESSÁRIAS:');
    console.log('1. Verifique se o servidor Redis está rodando');
    console.log('2. Confirme a porta correta (5432 ou 6379)');
    console.log('3. Verifique firewall/proxy');
    console.log('4. Confirme as credenciais de acesso');
    console.log('5. Teste conectividade de rede');
  }
  
  console.log('\n🔚 Diagnóstico concluído');
  process.exit(0);
}

// Executa diagnóstico
runDiagnostic().catch(error => {
  console.error('\n❌ Erro no diagnóstico:', error.message);
  process.exit(1);
});