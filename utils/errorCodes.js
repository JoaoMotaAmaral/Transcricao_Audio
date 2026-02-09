module.exports = {
  INVALID_FILE:       { code: 'E4001', status: 400, message: 'Arquivo de áudio inválido ou não enviado' },
  FILE_TOO_LARGE:     { code: 'E4002', status: 400, message: 'Arquivo acima do tamanho máximo permitido (25 MB)' },
  REDIS_UNAVAILABLE:  { code: 'E5001', status: 500, message: 'Falha de comunicação com o Redis' },
  TRANSCODE_ERROR:    { code: 'E5002', status: 500, message: 'Erro ao converter o áudio para flac' },
  TRANSCRIPTION_FAIL: { code: 'E5003', status: 500, message: 'Falha ao transcrever áudio' },
  INTERNAL_SERVER:    { code: 'E5004', status: 500, message: 'Erro interno no servidor' }
};
