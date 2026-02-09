const Groq = require('groq-sdk');

const groqPrimary = new Groq({
  apiKey: process.env.GROQ_API_KEY
});

const groqBackup = new Groq({
  apiKey: process.env.GROQ_API_KEY_RESERVA
});

module.exports = { groqPrimary, groqBackup };
