const groq = require('./groqClient');
const pollinations = require('./pollinationsClient');
const ollama = require('./ollamaClient');

function providerChain(env = process.env) {
  const chain = [];
  if (env.GROQ_API_KEY?.trim()) chain.push({ name: 'Groq', client: groq });
  if (env.POLLINATIONS_API_KEY?.trim()) chain.push({ name: 'Pollinations', client: pollinations });
  if (env.OLLAMA_ENABLED === 'true' || env.OLLAMA_HOST?.trim()) chain.push({ name: 'Ollama local', client: ollama });
  return chain;
}

function unavailableError() {
  return Object.assign(new Error('Los servicios de chat no están disponibles en este momento.'), {
    code: 'chat_provider_unavailable',
    status: 503,
  });
}

module.exports = { providerChain, unavailableError };
