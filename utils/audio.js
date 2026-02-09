const ffmpeg = require('fluent-ffmpeg');

function getAudioDuration(filePath) {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(filePath, (err, metadata) => {
      if (err) return reject(err);
      resolve(metadata.format.duration);
    });
  });
}

function convertToFlac(inputPath, outputPath) {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .audioCodec('flac')
      .outputOptions([
        '-ar 16000',      // reamostragem para 16 kHz
        '-ac 1',          // canal mono
        '-compression_level 5' // nível de compressão (opcional)
      ])

      .toFormat('flac')
      .save(outputPath)
      .on('end', () => resolve(outputPath))
      .on('error', reject);
  });
}

function removeSilence(inputPath, outputPath, threshold = -20, duration = 0.5) {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .audioFilters(`silenceremove=stop_periods=-1:stop_duration=${duration}:stop_threshold=${threshold}dB`)
      .output(outputPath)
      .on('end', () => resolve(outputPath))
      .on('error', reject)
      .run();
  });
}

module.exports = { getAudioDuration, convertToFlac, removeSilence };