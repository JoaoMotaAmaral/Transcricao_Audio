/**
 * Valida variáveis de ambiente obrigatórias
 */
function validateEnv() {
    const required = [
        'GROQ_API_KEY',
        'GROQ_API_KEY_RESERVA',
        'REDIS_URL',
        'N8N_WEBHOOK_URL'
    ];

    const missing = required.filter(key => !process.env[key]);

    if (missing.length > 0) {
        console.error('[FATAL] ❌ Variáveis de ambiente obrigatórias não definidas:');
        missing.forEach(key => console.error(`  - ${key}`));
        console.error('\nVerifique seu arquivo .env e tente novamente.');
        process.exit(1);
    }

    console.log('[Env] ✅ Todas as variáveis obrigatórias estão definidas');

    // Validações opcionais com warnings
    const optional = {
        'PORT': '3000',
        'GROQ_PRIMARY_QUOTA_SECONDS': '7000',
        'REMOVE_SILENCE': 'false'
    };

    Object.entries(optional).forEach(([key, defaultValue]) => {
        if (!process.env[key]) {
            console.warn(`[Env] ⚠️  ${key} não definida, usando padrão: ${defaultValue}`);
        }
    });
}

module.exports = { validateEnv };
