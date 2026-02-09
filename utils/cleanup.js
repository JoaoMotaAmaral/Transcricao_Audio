const fs = require('fs/promises');
const path = require('path');

async function deleteFromDir(dirPath) {
    try {
        const files = await fs.readdir(dirPath);
        await Promise.all(files.map(file => fs.unlink(path.join(dirPath, file))));
        await fs.rmdir(dirPath);
    } catch (err) {
        console.error(`[cleanup] Falha ao apagar ${dirPath}:`, err.message);
    }
}

module.exports = { deleteFromDir };