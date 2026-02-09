/**
 * Script de limpeza automática de arquivos antigos
 * Remove arquivos em uploads/ e chunks/ com mais de X horas
 * 
 * Uso:
 * - Manual: node scripts/cleanupOldFiles.js
 * - Automático: Executado periodicamente pelo index.js
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

// Configuração: arquivos mais antigos que isso serão deletados
const MAX_AGE_HOURS = parseInt(process.env.CLEANUP_MAX_AGE_HOURS) || 2; // 2 horas por padrão
const MAX_AGE_MS = MAX_AGE_HOURS * 60 * 60 * 1000;

const baseDir = path.resolve(__dirname, '..');
const directories = [
    path.join(baseDir, 'uploads'),
    path.join(baseDir, 'chunks')
];

/**
 * Remove arquivos e diretórios antigos recursivamente
 */
async function cleanupDirectory(dirPath) {
    if (!fs.existsSync(dirPath)) {
        console.log(`[Cleanup] Diretório não existe: ${dirPath}`);
        return { files: 0, dirs: 0, bytes: 0 };
    }

    let stats = { files: 0, dirs: 0, bytes: 0 };
    const now = Date.now();

    try {
        const entries = await fsp.readdir(dirPath, { withFileTypes: true });

        for (const entry of entries) {
            const fullPath = path.join(dirPath, entry.name);

            try {
                const stat = await fsp.stat(fullPath);
                const age = now - stat.mtimeMs;

                if (entry.isDirectory()) {
                    // Processa subdiretório recursivamente
                    const subStats = await cleanupDirectory(fullPath);
                    stats.files += subStats.files;
                    stats.dirs += subStats.dirs;
                    stats.bytes += subStats.bytes;

                    // Tenta remover diretório se estiver vazio e antigo
                    try {
                        const remaining = await fsp.readdir(fullPath);
                        if (remaining.length === 0 && age > MAX_AGE_MS) {
                            await fsp.rmdir(fullPath);
                            stats.dirs++;
                            console.log(`[Cleanup] 🗑️  Diretório vazio removido: ${entry.name} (${(age / 3600000).toFixed(1)}h)`);
                        }
                    } catch (err) {
                        // Diretório não vazio ou erro ao remover, ignora
                    }

                } else if (entry.isFile()) {
                    // Remove arquivo se for antigo
                    if (age > MAX_AGE_MS) {
                        const size = stat.size;
                        await fsp.unlink(fullPath);
                        stats.files++;
                        stats.bytes += size;
                        console.log(`[Cleanup] 🗑️  Arquivo removido: ${entry.name} (${(size / 1024).toFixed(1)}KB, ${(age / 3600000).toFixed(1)}h)`);
                    }
                }
            } catch (err) {
                console.error(`[Cleanup] ❌ Erro ao processar ${entry.name}:`, err.message);
            }
        }
    } catch (err) {
        console.error(`[Cleanup] ❌ Erro ao ler diretório ${dirPath}:`, err.message);
    }

    return stats;
}

/**
 * Executa limpeza em todos os diretórios configurados
 */
async function runCleanup() {
    console.log(`[Cleanup] 🧹 Iniciando limpeza de arquivos com mais de ${MAX_AGE_HOURS}h...`);
    const startTime = Date.now();

    let totalStats = { files: 0, dirs: 0, bytes: 0 };

    for (const dir of directories) {
        console.log(`[Cleanup] Verificando: ${path.basename(dir)}/`);
        const stats = await cleanupDirectory(dir);
        totalStats.files += stats.files;
        totalStats.dirs += stats.dirs;
        totalStats.bytes += stats.bytes;
    }

    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    const freedMB = (totalStats.bytes / 1024 / 1024).toFixed(2);

    console.log(`[Cleanup] ✅ Limpeza concluída em ${duration}s`);
    console.log(`[Cleanup] 📊 Removidos: ${totalStats.files} arquivos, ${totalStats.dirs} diretórios, ${freedMB}MB liberados`);

    return totalStats;
}

// Se executado diretamente (não importado como módulo)
if (require.main === module) {
    runCleanup()
        .then(() => {
            console.log('[Cleanup] Script finalizado');
            process.exit(0);
        })
        .catch((error) => {
            console.error('[Cleanup] Erro fatal:', error);
            process.exit(1);
        });
}

module.exports = { runCleanup, cleanupDirectory };
