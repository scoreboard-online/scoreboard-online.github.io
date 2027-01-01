const runtime = new URL('./offline-model/runtime/', import.meta.url).href;
const languages = { 'sk-SK': 'slovak', 'en-GB': 'english', 'uk-UA': 'ukrainian' };
let loading;

function load() {
  if (!loading) loading = (async () => {
    const { env, pipeline } = await import(runtime + 'transformers.min.js');
    env.allowRemoteModels = false;
    env.allowLocalModels = true;
    env.localModelPath = new URL('./offline-model/', import.meta.url).href;
    env.useBrowserCache = false;
    env.backends.onnx.wasm.numThreads = 1;
    env.backends.onnx.wasm.wasmPaths = runtime;
    return pipeline('automatic-speech-recognition', 'whisper-base', {
      device: 'wasm', dtype: 'q8',
    });
  })().catch(error => {
    loading = undefined;
    throw error;
  });
  return loading;
}

function resample(samples, sampleRate) {
  if (sampleRate === 16000) return samples;
  const ratio = sampleRate / 16000;
  const result = new Float32Array(Math.floor(samples.length / ratio));
  for (let index = 0; index < result.length; index += 1) {
    const from = Math.floor(index * ratio);
    const to = Math.max(from + 1, Math.floor((index + 1) * ratio));
    let total = 0;
    for (let offset = from; offset < to; offset += 1) total += samples[offset];
    result[index] = total / (to - from);
  }
  return result;
}

let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      const transcribe = await load();
      if (data.type === 'prepare') {
        self.postMessage({ id: data.id });
      } else {
        const audio = resample(data.samples, data.sampleRate);
        const result = await transcribe(audio, {
          language: languages[data.language], task: 'transcribe', max_new_tokens: 32,
        });
        self.postMessage({ id: data.id, text: result.text.trim() });
      }
    } catch (error) {
      self.postMessage({ id: data.id, error: String(error.message || error) });
    }
  });
};
