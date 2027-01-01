const installedKey = 'scoreboard-offline-voice-v1';
let worker;
let sequence = 0;
const requests = new Map();

export function offlineVoiceSupported() {
  return Boolean(window.isSecureContext && window.Worker && window.AudioWorkletNode
    && (window.AudioContext || window.webkitAudioContext) && navigator.mediaDevices?.getUserMedia
    && navigator.serviceWorker);
}

export function offlineVoicePrepared() {
  try {
    return localStorage.getItem(installedKey) === 'yes';
  } catch {
    return false;
  }
}

function callWorker(message, transfer = []) {
  if (!worker) {
    worker = new Worker(new URL('./offline-voice-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      const request = requests.get(data.id);
      if (!request) return;
      requests.delete(data.id);
      if (data.error) request.reject(new Error(data.error));
      else request.resolve(data);
    };
    worker.onerror = event => {
      for (const request of requests.values()) request.reject(new Error(event.message || 'Offline voice worker'));
      requests.clear();
      worker.terminate();
      worker = undefined;
    };
  }
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    requests.set(id, { resolve, reject });
    try {
      worker.postMessage({ ...message, id }, transfer);
    } catch (error) {
      requests.delete(id);
      reject(error);
    }
  });
}

async function ensureOfflineStorage() {
  await navigator.serviceWorker.register('./sw.js');
  const registration = await navigator.serviceWorker.ready;
  if (navigator.serviceWorker.controller?.scriptURL === registration.active?.scriptURL) return;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      navigator.serviceWorker.removeEventListener('controllerchange', changed);
      reject(new Error('Offline cache is not active'));
    }, 10000);
    function changed() {
      clearTimeout(timer);
      resolve();
    }
    navigator.serviceWorker.addEventListener('controllerchange', changed, { once: true });
    if (navigator.serviceWorker.controller) {
      navigator.serviceWorker.removeEventListener('controllerchange', changed);
      changed();
    }
  });
}

export async function prepareOfflineVoice() {
  await ensureOfflineStorage();
  const files = [
    'runtime/transformers.min.js', 'runtime/ort-wasm-simd-threaded.jsep.mjs', 'runtime/ort-wasm-simd-threaded.jsep.wasm',
    'whisper-base/config.json', 'whisper-base/generation_config.json', 'whisper-base/preprocessor_config.json',
    'whisper-base/tokenizer.json', 'whisper-base/tokenizer_config.json',
    'whisper-base/onnx/encoder_model_quantized.onnx', 'whisper-base/onnx/decoder_model_merged_quantized.onnx',
  ];
  const cache = await caches.open('scoreboard-offline-runtime-v1');
  for (const name of files) {
    const url = new URL('./offline-model/' + name, import.meta.url);
    if (!await cache.match(url)) await cache.add(url);
  }
  await callWorker({ type: 'prepare' });
  localStorage.setItem(installedKey, 'yes');
  void navigator.storage?.persist?.().catch(() => {});
}

export function createOfflineRecognition() {
  let context;
  let stream;
  let capture;
  let source;
  let opening;
  let session = 0;
  let active = false;
  let busy = false;
  let preRoll = [];
  let utterance = [];
  let quiet = 0;
  let voiced = 0;
  let noise = 0.003;

  function resetCapture() {
    preRoll = [];
    utterance = [];
    quiet = 0;
    voiced = 0;
  }

  function end() {
    if (!active) return;
    active = false;
    session += 1;
    resetCapture();
    busy = false;
    recognition.onend?.();
  }

  async function openAudio() {
    const Context = window.AudioContext || window.webkitAudioContext;
    const audio = new Context();
    context = audio;
    let input;
    try {
      void audio.resume().catch(() => {});
      input = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (context !== audio) return;
      stream = input;
      await audio.audioWorklet.addModule(new URL('./offline-voice-capture.js', import.meta.url));
      if (context !== audio) return;
      capture = new AudioWorkletNode(audio, 'scoreboard-audio-capture');
      // Keep the worklet in the rendering graph. Its output is silent.
      capture.connect(audio.destination);
      capture.port.onmessage = ({ data }) => consume(data);
      source = audio.createMediaStreamSource(stream);
      source.connect(capture);
    } finally {
      if (context !== audio) input?.getTracks().forEach(track => track.stop());
    }
  }

  function consume(samples) {
    if (!active || busy || !context) return;
    const seconds = samples.length / context.sampleRate;
    let power = 0;
    for (const sample of samples) power += sample * sample;
    const rms = Math.sqrt(power / samples.length);
    const speech = rms > Math.max(0.008, noise * 3);
    if (!utterance.length) {
      preRoll.push(samples);
      if (preRoll.length * seconds > 0.22) preRoll.shift();
      if (!speech) {
        noise = noise * 0.97 + rms * 0.03;
        return;
      }
      utterance = preRoll;
      preRoll = [];
      recognition.onsoundstart?.();
    } else {
      utterance.push(samples);
    }
    if (speech) {
      quiet = 0;
      voiced += seconds;
    } else {
      quiet += seconds;
    }
    if (quiet >= 0.37 || utterance.length * seconds >= 4) {
      if (voiced >= 0.1) void recognizeUtterance();
      else resetCapture();
    }
  }

  async function recognizeUtterance() {
    const current = session;
    const sampleRate = context.sampleRate;
    const samples = new Float32Array(utterance.reduce((size, chunk) => size + chunk.length, 0));
    let offset = 0;
    for (const chunk of utterance) {
      samples.set(chunk, offset);
      offset += chunk.length;
    }
    resetCapture();
    busy = true;
    try {
      const { text } = await callWorker({ type: 'transcribe', samples, sampleRate, language: recognition.lang }, [samples.buffer]);
      if (current !== session || !active) return;
      if (text) recognition.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
      else recognition.onnomatch?.();
    } catch {
      if (current !== session || !active) return;
      recognition.onerror?.({ error: 'offline-model' });
      end();
    } finally {
      if (current === session) busy = false;
    }
  }

  const recognition = {
    lang: 'sk-SK',
    async start() {
      if (active) return;
      active = true;
      busy = true;
      const current = ++session;
      try {
        if (!capture) {
          opening ||= openAudio().finally(() => { opening = undefined; });
          await opening;
        }
        if (current !== session || !active) return;
        await callWorker({ type: 'prepare' }).catch(() => { throw new Error('offline-model'); });
        if (current === session && active) {
          busy = false;
          recognition.onstart?.();
        }
      } catch (error) {
        if (current !== session || !active) return;
        recognition.onerror?.({ error: error.message === 'offline-model' ? 'offline-model' : error.name === 'NotAllowedError' ? 'not-allowed' : 'audio-capture' });
        end();
      }
    },
    stop: end,
    abort: end,
    release() {
      stream?.getTracks().forEach(track => track.stop());
      source?.disconnect();
      capture?.disconnect();
      if (context) void context.close().catch(() => {});
      stream = source = capture = context = undefined;
    },
  };
  return recognition;
}
