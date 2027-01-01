import { createServer } from 'node:http';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_SCORE } from './score.js';

const root = new URL('./', import.meta.url);
const dataDirectory = resolve(process.env.SCORE_DATA_DIR || fileURLToPath(new URL('./data/', root)));
mkdirSync(dataDirectory, { recursive: true });
const database = resolve(dataDirectory, 'results.json');
const port = Number(process.env.PORT || 8080);
const publicOrigin = process.env.SCORE_PUBLIC_ORIGIN ? new URL(process.env.SCORE_PUBLIC_ORIGIN) : null;
const allowedHosts = new Set([ 'localhost', '127.0.0.1', '[::1]' ]
  .flatMap(host => [host, host + ':' + port]));
if (publicOrigin) allowedHosts.add(publicOrigin.host);
const assets = new Map([
  ['/', ['index.html', 'text/html']], ['/index.html', ['index.html', 'text/html']],
  ['/install.html', ['install.html', 'text/html']], ['/install.js', ['install.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']], ['/app.js', ['app.js', 'text/javascript']],
  ['/score.js', ['score.js', 'text/javascript']], ['/matches.js', ['matches.js', 'text/javascript']],
  ['/language.js', ['language.js', 'text/javascript']],
  ['/offline-voice.js', ['offline-voice.js', 'text/javascript']],
  ['/offline-voice-worker.js', ['offline-voice-worker.js', 'text/javascript']],
  ['/offline-voice-capture.js', ['offline-voice-capture.js', 'text/javascript']],
  ['/sw.js', ['sw.js', 'text/javascript']], ['/manifest.webmanifest', ['manifest.webmanifest', 'application/manifest+json']],
  ['/icon-192.png', ['icon-192.png', 'image/png']], ['/icon-512.png', ['icon-512.png', 'image/png']],
]);

const voiceAssets = [
  'runtime/transformers.min.js', 'runtime/ort-wasm-simd-threaded.jsep.mjs', 'runtime/ort-wasm-simd-threaded.jsep.wasm',
  'whisper-base/config.json', 'whisper-base/generation_config.json', 'whisper-base/preprocessor_config.json',
  'whisper-base/tokenizer.json', 'whisper-base/tokenizer_config.json',
  'whisper-base/onnx/encoder_model_quantized.onnx', 'whisper-base/onnx/decoder_model_merged_quantized.onnx',
];
const voiceMime = { js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm', json: 'application/json' };
for (const name of voiceAssets) {
  const file = 'offline-model/' + name;
  assets.set('/' + file, [file, voiceMime[name.split('.').at(-1)] || 'application/octet-stream']);
}

function loadResults() {
  try {
    return JSON.parse(readFileSync(database, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function validCorrection(correction) {
  return correction && ['left', 'right'].includes(correction.side)
    && ['touch', 'undo'].includes(correction.action)
    && typeof correction.date === 'string' && Number.isFinite(Date.parse(correction.date))
    && ['before', 'after', 'leftSets', 'rightSets'].every(key => (
      Number.isInteger(correction[key]) && correction[key] >= 0 && correction[key] <= MAX_SCORE
    ))
    && Math.abs(correction.before - correction.after) === 1;
}

function valid(result) {
  return result && typeof result.id === 'string' && /^[a-z\d-]{1,64}$/i.test(result.id)
    && typeof result.date === 'string' && Number.isFinite(Date.parse(result.date))
    && Array.isArray(result.players) && result.players.length === 2
    && result.players[0] !== result.players[1]
    && result.players.every(name => typeof name === 'string' && name.trim() && name.length <= 40)
    && ['left', 'right', 'leftSets', 'rightSets'].every(key => (
      Number.isInteger(result[key]) && result[key] >= 0 && result[key] <= MAX_SCORE
    ))
    && (result.targetSets === undefined || [2, 3, 4].includes(result.targetSets))
    && (result.completedSets === undefined || (Array.isArray(result.completedSets)
      && result.completedSets.every(set => set && ['left', 'right'].every(side => (
        Number.isInteger(set[side]) && set[side] >= 0 && set[side] <= MAX_SCORE
      )))))
    && result.leftSets !== result.rightSets
    && (result.corrections === undefined
      || (Array.isArray(result.corrections) && result.corrections.every(validCorrection)));
}

function json(response, code, payload) {
  response.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(payload));
}

createServer(async (request, response) => {
  try {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=()');
    const host = request.headers.host;
    if (!allowedHosts.has(host)) return json(response, 403, { error: 'Nepovolená adresa.' });
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path === '/api/results') {
      const origin = request.headers.origin;
      const expectedOrigin = host === publicOrigin?.host ? publicOrigin.origin : 'http://' + host;
      const site = request.headers['sec-fetch-site'];
      if ((site && !['same-origin', 'none'].includes(site)) || (origin && origin !== expectedOrigin)) {
        return json(response, 403, { error: 'Nepovolená požiadavka.' });
      }
      if (request.method === 'GET') return json(response, 200, loadResults());
      if (request.method !== 'PUT') return json(response, 405, { error: 'Nepodporovaná metóda.' });
      if (request.headers['content-type'] !== 'application/json') {
        return json(response, 403, { error: 'Nepovolená požiadavka.' });
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 1_048_576) return json(response, 413, { error: 'Príliš veľká požiadavka.' });
        chunks.push(chunk);
      }
      let result;
      try {
        result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return json(response, 400, { error: 'Požiadavka neobsahuje platné JSON.' });
      }
      if (!valid(result)) return json(response, 400, { error: 'Neplatný výsledok.' });
      const { id, date, players, left, right, leftSets, rightSets, corrections = [], completedSets = [], targetSets } = result;
      const records = loadResults().filter(record => record.id !== id);
      const correctionLog = corrections.map(({ date, side, before, after, leftSets, rightSets, action }) =>
        ({ date, side, before, after, leftSets, rightSets, action }));
      const setScores = completedSets.map(({ left, right }) => ({ left, right }));
      records.push({ id, date, players, left, right, leftSets, rightSets,
        corrections: correctionLog, completedSets: setScores, targetSets });
      writeFileSync(database + '.tmp', JSON.stringify(records, null, 2), { mode: 0o600 });
      renameSync(database + '.tmp', database);
      return json(response, 200, { id });
    }
    const asset = assets.get(path);
    if (!asset || !['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(404).end();
      return;
    }
    const [file, type] = asset;
    response.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' });
    response.end(request.method === 'HEAD' ? undefined : readFileSync(new URL(file, root)));
  } catch {
    if (!response.headersSent) json(response, 500, { error: 'Výsledkové úložisko je nedostupné.' });
    else response.end();
  }
}).listen(port, process.env.SCORE_HOST || '127.0.0.1');
