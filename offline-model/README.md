# Súbory pre offline hlas

Prehliadač ich uloží pri voľbe **Pripraviť offline hlas**. Model a výpočtové knižnice sa načítavajú z toho istého webu ako tabuľa. Do offline cache sa ukladajú iba súbory aplikácie a modelu.

- [Whisper Base, konverzia ONNX Community](https://huggingface.co/onnx-community/whisper-base/tree/27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c), kvantizovaný viacjazyčný model a jeho konfigurácia. [Pôvodný Whisper a licencia MIT](https://github.com/openai/whisper/blob/main/LICENSE).
- [Transformers.js 3.8.1](https://github.com/huggingface/transformers.js/tree/3.8.1), zostavenie pre web vrátane súborov WebAssembly z distribúcie. Texty licencií Transformers.js a ONNX Runtime sú v priečinku `runtime`.
