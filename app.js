import { createOfflineRecognition, offlineVoicePrepared, offlineVoiceSupported, prepareOfflineVoice } from './offline-voice.js';
import { language, locale, setLanguage, supportedLanguage, t, translatePage } from './language.js';
import { emptyScore, MAX_SCORE, inferPointFromLeft, isNextPoint, normalizePlayer, openingNameWords, parsePlayers, parseScoreSeries, parseSingleScore, recoverScoreFromTranscript, resolveOpeningPlayers, servingSide, setWinner } from './score.js';

import { createMatchHistory } from './matches.js';

const launch = new URL(location.href);
const launchLanguage = launch.searchParams.get('jazyk');
const rosterImport = new URLSearchParams(launch.hash.slice(1));
const rosterKey = 'scoreboard-player-roster';
let roster = [];
let aliases = {};
try {
  const savedRoster = JSON.parse(localStorage.getItem(rosterKey) || '{}');
  roster = Array.isArray(savedRoster.names) ? savedRoster.names : [];
  aliases = savedRoster.aliases || {};
  if (rosterImport.has('hraci')) {
    const incoming = rosterImport.get('hraci').split(',').map(name => name.trim().toLocaleUpperCase('sk'))
      .filter(name => /^\p{L}[\p{L}\p{M}'’ -]{0,39}$/u.test(name));
    roster = [...new Map([...roster, ...incoming].map(name => [normalizePlayer(name), name])).values()];
    for (const entry of rosterImport.getAll('prepis')) {
      const [heard, intended] = entry.split(':').map(normalizePlayer);
      if (heard && roster.some(name => normalizePlayer(name) === intended)) aliases[heard] = intended;
    }
    localStorage.setItem(rosterKey, JSON.stringify({ names: roster, aliases }));
  }
} catch {
  // Voice and manual input still work without a saved list.
}
if (supportedLanguage(launchLanguage)) setLanguage(launchLanguage);

const namesPrompt = () => t('Povedz mená hráčov.', 'Say the player names.', 'Назвіть імена гравців.');
const scorePrompt = () => t('Povedz body ľavého hráča alebo celý stav.',
  'Say the left player’s points or the full score.', 'Назвіть очки лівого гравця або повний рахунок.');
const defaultPlayerName = index => t('HRÁČ ', 'PLAYER ', 'ГРАВЕЦЬ ') + (index + 1);
const labelFor = tile => t(tile.dataset.label, tile.dataset.labelEn);
let changeSpeechLanguage = () => {};
let onSetCompleted = () => {};
for (const button of document.querySelectorAll('[data-language]')) {
  button.addEventListener('click', () => {
    if (language === button.dataset.language) return;
    setLanguage(button.dataset.language);
    translatePage();
    renderOfflineControl();
    matchHistory.refresh();
    status.textContent = captureOpeningNames ? namesPrompt() : scorePrompt();
    changeSpeechLanguage();
    if (voice.disabled) showUnavailable();
    render();
  });
}

const storageKey = 'stolny-tenis-score';
const tiles = [...document.querySelectorAll('[data-score]')];
const voice = document.querySelector('#voice');
const status = document.querySelector('#status');
const undo = document.querySelector('#undo');
const editor = document.querySelector('#editor');
const number = document.querySelector('#number');
const playersDialog = document.querySelector('#players');
const leftName = document.querySelector('#left-name');
const rightName = document.querySelector('#right-name');
const playerLeft = document.querySelector('#player-left');
const playerRight = document.querySelector('#player-right');
const rosterOptions = document.querySelector('#player-roster');
for (const name of roster) {
  const option = document.createElement('option');
  option.value = name;
  rosterOptions.append(option);
}
let players = ['', ''];
let matchId = crypto.randomUUID?.() || String(Date.now());
let editedKey;
let corrections = [];
let corrected = { left: false, right: false };
let score = { ...emptyScore };
const history = [];
const format = document.querySelector('#format');
const serve = document.querySelector('#serve');
const winnerBanner = document.querySelector('#winner');
let targetSets = 2;
let firstServer = 'left';
let completedSets = [];
let finished = null;
let finishTimer;
const winnerDuration = 30_000;
let openingNames = [];
let captureOpeningNames = true;

try {
  const saved = JSON.parse(localStorage.getItem(storageKey));
  if ([2, 3, 4].includes(saved?.targetSets)) targetSets = saved.targetSets;
  if (saved?.firstServer === 'right') firstServer = 'right';
  if (Array.isArray(saved?.completedSets)) completedSets = saved.completedSets;
  if (saved?.finished && saved.finished.result?.id === saved.matchId) finished = saved.finished;
  if (Array.isArray(saved?.players) && saved.players.length === 2
      && saved.players.every(name => typeof name === 'string' && name.length <= 40)) {
    players = saved.players;
  }
  if (Array.isArray(saved?.corrections)) corrections = saved.corrections;
  corrected = { left: saved?.corrected?.left === true, right: saved?.corrected?.right === true };
  if (typeof saved?.matchId === 'string') matchId = saved.matchId;
  for (const key of Object.keys(score)) {
    if (Number.isInteger(saved?.[key]) && saved[key] >= 0 && saved[key] <= MAX_SCORE) {
      score[key] = saved[key];
    }
  }
} catch {
  // The board still works when storage is disabled.
}

function needsOpeningNames() {
  return players.some(name => !name) && Object.values(score).every(value => value === 0);
}

captureOpeningNames = needsOpeningNames();

function render() {
  for (const tile of tiles) {
    const key = tile.dataset.score;
    const value = score[key];
    tile.textContent = value;
    const manual = corrected[key] === true;
    tile.setAttribute('aria-label', labelFor(tile) + ', ' + value
      + (manual ? t(', ručne opravené', ', manually adjusted') : '') + (tile.matches('button') ? t('. Upraviť', '. Edit') : ''));
    tile.classList.toggle('corrected', manual);
    tile.dataset.digits = String(value).length;
    if (key.endsWith('Sets')) tile.dataset.won = String(value > 0);
  }
  leftName.textContent = players[0] || defaultPlayerName(0);
  rightName.textContent = players[1] || defaultPlayerName(1);
  undo.disabled = history.length === 0 || finished?.saved === true || finished?.saving === true;
  const server = servingSide(firstServer, score.left, score.right);
  serve.textContent = t('Podáva ', 'Serving: ', 'Подає: ') + (players[server === 'left' ? 0 : 1] || defaultPlayerName(server === 'left' ? 0 : 1));
  serve.disabled = Boolean(finished);
  format.value = targetSets;
  winnerBanner.hidden = !finished || Date.now() >= finished.hideAt;
  document.querySelector('#winner-name').textContent = finished?.winner || '';
}

function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ ...score, players, matchId, corrections, corrected, targetSets, firstServer, completedSets, finished }));
  } catch {
    // Storage is optional for the current match.
  }
  render();
}

function snapshot(extra = {}) {
  history.push({ score, players, matchId, corrections, corrected, firstServer, completedSets, finished, ...extra });
}

function freezeIfWon() {
  const winner = score.leftSets >= targetSets && score.leftSets > score.rightSets ? 0
    : score.rightSets >= targetSets && score.rightSets > score.leftSets ? 1 : -1;
  if (winner < 0 || finished) return false;

  const date = new Date();
  const names = players.map((name, index) => name || defaultPlayerName(index));
  finished = {
    hideAt: date.getTime() + winnerDuration,
    winner: names[winner],
    result: { id: matchId, date: date.toISOString(), players: names, ...score, corrections, completedSets, targetSets },
    saved: false,
  };
  scheduleFinish();
  return true;
}

function advanceSet() {
  const winner = setWinner(score.left, score.right);
  if (!winner) return;
  completedSets = [...completedSets, { left: score.left, right: score.right }];
  score = { ...score, [winner + 'Sets']: score[winner + 'Sets'] + 1 };
  const matchWon = freezeIfWon();
  onSetCompleted(completedSets.length, matchWon);
  if (matchWon) return;
  score = { ...score, left: 0, right: 0 };
  corrected = { left: false, right: false };
  firstServer = firstServer === 'left' ? 'right' : 'left';
}

function update(values) {
  if (finished) return;
  const updatePoints = 'left' in values && 'right' in values;
  if (Object.entries(values).every(([key, value]) => score[key] === value)
      && !(updatePoints && (corrected.left || corrected.right))) return;
  snapshot();
  score = { ...score, ...values };
  if (updatePoints) {
    corrected = { left: false, right: false };
    const previousSet = completedSets.at(-1);
    if (previousSet?.left === score.left && previousSet?.right === score.right
        && history.at(-1).score.left === 0 && history.at(-1).score.right === 0) {
      score = history.pop().score;
      render();
      return;
    }
    advanceSet();
  } else freezeIfWon();
  save();
}

for (const button of document.querySelectorAll('[data-step]')) {
  button.addEventListener('click', () => {
    if (finished) return;
    const { side, step } = button.dataset;
    const before = score[side];
    const after = before + Number(step);
    if (after < 0 || after > MAX_SCORE) return;

    const correction = {
      date: new Date().toISOString(), side, before, after,
      leftSets: score.leftSets, rightSets: score.rightSets, action: 'touch',
    };
    snapshot({ correction });
    score = { ...score, [side]: after };
    corrected = { ...corrected, [side]: true };
    corrections = [...corrections, correction];
    advanceSet();
    save();
  });
}

for (const tile of tiles.filter(tile => tile.matches('button'))) {
  tile.addEventListener('click', () => {
    if (finished) return;
    editedKey = tile.dataset.score;
    number.value = score[editedKey];
    document.querySelector('#editor-title').textContent = labelFor(tile);
    editor.returnValue = '';
    editor.showModal();
  });
}
editor.addEventListener('close', () => {
  if (editor.returnValue === 'save' && number.checkValidity()) update({ [editedKey]: number.valueAsNumber });
});
undo.addEventListener('click', () => {
  if (!history.length || finished?.saved || finished?.saving) return;
  clearTimeout(finishTimer);
  const previous = history.pop();
  if (matchId !== previous.matchId) corrections = previous.corrections;
  ({ score, players, matchId, corrected, firstServer, completedSets, finished } = previous);
  openingNames = [];
  captureOpeningNames = needsOpeningNames();
  status.textContent = captureOpeningNames ? namesPrompt() : scorePrompt();
  scheduleFinish();
  if (previous.correction) {
    const { before, after } = previous.correction;
    corrections = [...corrections, {
      ...previous.correction, date: new Date().toISOString(), before: after, after: before, action: 'undo',
    }];
  }
  save();
});
document.querySelector('#reset').addEventListener('click', async () => {
  if (finished && !finished.saved) {
    await saveFinished();
    if (!finished?.saved) return;
  }
  resetBoard({ allowUndo: !finished });
  changeSpeechLanguage();
});

function resetBoard({ allowUndo = false } = {}) {
  const hasProgress = Object.values(score).some(value => value > 0) || players.some(Boolean);
  if (!allowUndo) history.length = 0;
  else if (hasProgress) snapshot();
  openingNames = [];
  captureOpeningNames = true;
  status.textContent = namesPrompt();
  clearTimeout(finishTimer);
  finished = null;
  completedSets = [];
  firstServer = 'left';
  score = { ...emptyScore };
  corrections = [];
  corrected = { left: false, right: false };
  players = ['', ''];
  matchId = crypto.randomUUID?.() || String(Date.now());
  save();
}

format.addEventListener('change', () => {
  targetSets = Number(format.value);
  if (!finished) freezeIfWon();
  save();
});
serve.addEventListener('click', () => {
  snapshot();
  firstServer = firstServer === 'left' ? 'right' : 'left';
  save();
});

function setPlayers(pair) {
  if (finished) return;
  if (pair.some(name => !name) || pair[0] === pair[1]) {
    status.textContent = t('Zadaj dve rôzne mená hráčov.', 'Enter two different player names.');
    return;
  }
  openingNames = [];
  captureOpeningNames = false;
  status.textContent = scorePrompt();
  if (pair.every((name, index) => name === players[index])) return;
  snapshot();
  players = pair;
  save();
}

for (const button of [leftName, rightName]) {
  button.addEventListener('click', () => {
    if (finished) return;
    [playerLeft.value, playerRight.value] = players;
    playersDialog.returnValue = '';
    playersDialog.showModal();
    const field = button === leftName ? playerLeft : playerRight;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  });
}
playersDialog.addEventListener('close', () => {
  if (playersDialog.returnValue === 'save') {
    setPlayers([playerLeft.value, playerRight.value].map(name => name.trim().toLocaleUpperCase('sk')));
  }
});

const matchHistory = createMatchHistory();
function scheduleFinish() {
  clearTimeout(finishTimer);
  if (!finished || finished.saved) return;
  finishTimer = setTimeout(saveFinished, Math.max(0, finished.hideAt - Date.now()));
}

let finishSave;
function saveFinished() {
  if (!finished || finished.saved) return;
  if (finishSave) return finishSave;
  const match = finished;
  match.saving = true;
  render();
  finishSave = (async () => {
    try {
      await matchHistory.save(match.result);
      match.saved = true;
      status.textContent = t('Výsledok je uložený.', 'Result saved.');
    } catch {
      status.textContent = t('Uloženie sa nepodarilo. Skús tlačidlo Uložiť zápas.', 'Could not save the result. Try Save match.');
    } finally {
      delete match.saving;
      finishSave = undefined;
      save();
    }
  })();
  return finishSave;
}

const finishDialog = document.querySelector('#finish-match');
let pendingMatch;
document.querySelector('#finish').addEventListener('click', () => {
  if (finished) {
    if (Date.now() >= finished.hideAt) void saveFinished();
    return;
  }
  if (players.some(name => !name)) {
    leftName.click();
    return;
  }
  if (score.leftSets === score.rightSets) {
    status.textContent = t('Pred uložením zadaj konečný stav setov.', 'Enter the final set score before saving.');
    return;
  }
  pendingMatch = { id: matchId, date: new Date().toISOString(), players, ...score, corrections, completedSets, targetSets };
  document.querySelector('#match-summary').textContent =
    players.join(' – ') + t(' · sety ', ' · sets ') + score.leftSets + ' : ' + score.rightSets;
  finishDialog.returnValue = '';
  finishDialog.showModal();
});
finishDialog.addEventListener('close', async () => {
  if (finishDialog.returnValue !== 'save') return;
  try {
    await matchHistory.save(pendingMatch);
    status.textContent = t('Výsledok je uložený.', 'Result saved.');
  } catch {
    status.textContent = t('Výsledok sa nepodarilo uložiť. Skús to znova.', 'Could not save the result. Try again.');
  }
});

const desktopBrave = Boolean(navigator.brave?.isBrave)
  && !/Android|iPhone|iPad/i.test(navigator.userAgent);
function speechServiceMessage() {
  if (desktopBrave) {
    return t(
      'Brave na počítači podporuje iba anglické povely. Pre slovenčinu otvor tabuľu v Google Chrome.',
      'In Brave 1.100+, download the English speech model in Settings or open this page in Google Chrome.'
    );
  }
  return t(
    'Služba rozpoznávania reči je nedostupná. Skontroluj pripojenie a skús mikrofón zapnúť znova.',
    'Speech recognition is unavailable. Check your connection and try the microphone again.'
  );
}

const offlineButton = document.querySelector('#offline-voice');
const canUseOffline = offlineVoiceSupported();
let downloadingVoice = false;
function renderOfflineControl() {
  if (!offlineButton) return;
  offlineButton.hidden = !canUseOffline;
  offlineButton.disabled = downloadingVoice;
  offlineButton.textContent = downloadingVoice
    ? t('Sťahujem offline hlas…', 'Downloading offline voice…', 'Завантаження офлайн-мови…')
    : offlineVoicePrepared()
      ? t('Overiť offline hlas', 'Check offline voice', 'Перевірити офлайн-мову')
      : t('Pripraviť offline hlas', 'Prepare offline voice', 'Підготувати офлайн-мову');
}

offlineButton?.addEventListener('click', async () => {
  downloadingVoice = true;
  renderOfflineControl();
  status.textContent = t('Sťahujem model do zariadenia (asi 102 MB).', 'Downloading the on-device model (about 102 MB).',
    'Завантаження моделі на пристрій (близько 65 МБ).');
  try {
    await prepareOfflineVoice();
    status.textContent = t('Offline hlas je pripravený. Pri ďalšom zapnutí mikrofónu sa použije v zariadení.',
      'Offline voice is ready. It will run on this device the next time you turn on the microphone.',
      'Офлайн-мова готова. Увімкніть мікрофон, щоб використовувати її.');
  } catch {
    status.textContent = t('Offline model sa nepodarilo pripraviť. Skús znova s internetom.',
      'Could not prepare the offline model. Try again with internet access.',
      'Не вдалося підготувати офлайн-модель. Спробуйте з підключенням до Інтернету.');
  } finally {
    downloadingVoice = false;
    renderOfflineControl();
  }
});
renderOfflineControl();

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
function showUnavailable() {
  voice.disabled = true;
  status.textContent = !window.isSecureContext
    ? t('Mikrofón na tablete vyžaduje HTTPS.', 'The microphone on a tablet requires HTTPS.')
    : desktopBrave ? speechServiceMessage()
    : t('Tento prehliadač neponúka hlasové rozpoznávanie.', 'This browser does not support speech recognition.');
}
if ((!SpeechRecognition && !canUseOffline) || !window.isSecureContext) {
  showUnavailable();
} else {
  const onlineRecognition = SpeechRecognition ? new SpeechRecognition() : null;
  const offlineRecognition = canUseOffline ? createOfflineRecognition() : null;
  let recognition = onlineRecognition || offlineRecognition;

  function selectRecognition() {
    const next = offlineRecognition && (offlineVoicePrepared() || !onlineRecognition)
      ? offlineRecognition : onlineRecognition;
    if (next === recognition) return;
    for (const event of ['onstart', 'onend', 'onerror', 'onresult', 'onnomatch', 'onsoundstart',
      'onsoundend', 'onspeechstart', 'onspeechend']) {
      next[event] = recognition[event];
      recognition[event] = null;
    }
    recognition = next;
    recognition.lang = locale();
  }
  recognition.lang = locale();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 5;
  let listening = false;
  let restarting;
  let discardingScoreSession = false;
  let listenAfter = 0;
  let retryCount = 0;
  let announceStart = false;
  let microphoneCue = false;
  let flushTimer;
  let audioContext;
  let audioIdleTimer;
  const activeCues = new Set();
  let openingCandidate;
  let openingTimer;
  let acceptedOpeningIndex;

  function primeAudio() {
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      audioContext ||= new Context();
      void audioContext.resume().catch(() => {});
    } catch {
      // The visual prompts remain available.
    }
  }

  function closeAudio() {
    clearTimeout(audioIdleTimer);
    for (const oscillator of activeCues) oscillator.disconnect();
    activeCues.clear();
    const context = audioContext;
    audioContext = undefined;
    if (context && context.state !== 'closed') void context.close().catch(() => {});
  }

  function flushAfterPause() {
    if (!listening) return;
    clearTimeout(flushTimer);
    flushTimer = setTimeout(() => {
      try {
        recognition.stop();
      } catch {
        // The current recognition session may already have ended.
      }
    }, 850);
  }

  async function playCue(frequency, delay = 0) {
    if (!audioContext) primeAudio();
    const context = audioContext;
    if (!context) return;
    try {
      if (context.state === 'suspended') await context.resume();
      if (audioContext !== context || context.state !== 'running') return;
      clearTimeout(audioIdleTimer);
      const start = context.currentTime + delay;
      const oscillator = context.createOscillator();
      const level = context.createGain();
      oscillator.frequency.value = frequency;
      level.gain.setValueAtTime(0.001, start);
      level.gain.exponentialRampToValueAtTime(0.13, start + 0.018);
      level.gain.exponentialRampToValueAtTime(0.001, start + 0.13);
      oscillator.connect(level).connect(context.destination);
      activeCues.add(oscillator);
      oscillator.onended = () => {
        oscillator.disconnect();
        level.disconnect();
        activeCues.delete(oscillator);
      };
      oscillator.start(start);
      oscillator.stop(start + 0.14);
      audioIdleTimer = setTimeout(() => {
        if (audioContext === context && activeCues.size === 0) void context.suspend().catch(() => {});
      }, (delay + 0.24) * 1000);
    } catch {
      // A sound failure must not stop recognition or score updates.
    }
  }

  onSetCompleted = (number, matchWon) => {
    if (number === 1) {
      listenAfter = Date.now() + 210;
      void playCue(430, 0.035);
    }
    clearScoreCandidate();
    partialScores.clear();
    if (!matchWon) queueMicrotask(restartScoreListening);
  };

  function clearOpeningCandidate() {
    clearTimeout(openingTimer);
    openingCandidate = undefined;
  }

  function acceptSpokenPlayers(names) {
    const pair = names.map(name => name.trim());
    if (pair.length !== 2 || pair[0] === pair[1]) return false;
    clearOpeningCandidate();
    setPlayers(pair);
    playCue(380);
    playCue(490, 0.24);
    return true;
  }

  function trackOpeningCandidate(names, index) {
    if (names.length !== 2 || names[0] === names[1]) return;
    const same = openingCandidate?.index === index && names.every((name, i) => name === openingCandidate.names[i]);
    if (same) return;
    clearOpeningCandidate();
    openingCandidate = { names, index, time: Date.now() };
    openingTimer = setTimeout(acceptOpeningCandidate, 650);
  }

  function acceptOpeningCandidate() {
    if (!listening || finished || !captureOpeningNames || !openingCandidate
        || Date.now() - openingCandidate.time > 2500 || document.querySelector('dialog[open]')) return;
    const { names, index } = openingCandidate;
    if (acceptSpokenPlayers(names)) acceptedOpeningIndex = index;
  }
  const partialScores = new Map();
  let scoreCandidate;
  let scoreTimer;

  function clearScoreCandidate() {
    clearTimeout(scoreTimer);
    scoreCandidate = undefined;
  }

  function applySpokenScores(series) {
    let acceptedPoints = false;
    for (const values of series) {
      if (finished) break;
      const isPoints = 'left' in values;
      const left = isPoints ? values.left : values.leftSets;
      const right = isPoints ? values.right : values.rightSets;
      if (isPoints && !isNextPoint(score, values)) {
        if (left === score.left && right === score.right) continue;
        status.textContent = t(
          'Zachytené ' + left + ' : ' + right + '. Ohlás stav po jednom novom bode.',
          'Heard ' + left + ' : ' + right + '. Call the score after one new point.'
        );
        continue;
      }
      const previousSets = completedSets.length;
      const previousScore = score;
      update(values);
      if (isPoints) {
        acceptedPoints = true;
        const changed = score.left !== previousScore.left || score.right !== previousScore.right
          || completedSets.length !== previousSets;
        const firstSetEnded = previousSets === 0 && completedSets.length === 1;
        if (changed && !firstSetEnded) {
          listenAfter = Date.now() + 210;
          void playCue(380, 0.035);
        }
      }
      if (completedSets.length !== previousSets) {
        status.textContent = t('Set skončil ', 'Set finished ', 'Сет завершено ') + left + ' : ' + right;
        break;
      }
      status.textContent = (isPoints ? t('Body ', 'Points ', 'Очки ') : t('Sety ', 'Sets ', 'Сети ')) + left + ' : ' + right;
    }
    return acceptedPoints;
  }

  function restartScoreListening() {
    if (!listening || finished || discardingScoreSession) return;
    discardingScoreSession = true;
    clearTimeout(flushTimer);
    clearScoreCandidate();
    partialScores.clear();
    recognition.abort();
  }

  function acceptScoreCandidate(sessionEnded = false) {
    const candidate = scoreCandidate;
    clearScoreCandidate();
    if (!candidate || !listening || finished || captureOpeningNames
        || document.querySelector('dialog[open]') || candidate.base !== score) return;
    if (applySpokenScores(candidate.series) && !sessionEnded) restartScoreListening();
  }

  function trackScoreCandidate(series, index) {
    const accepted = [];
    let previous = score;
    for (const points of series) {
      if (!('left' in points)) return;
      const leftGain = points.left - previous.left;
      const rightGain = points.right - previous.right;
      if (leftGain < 0 || rightGain < 0 || leftGain + rightGain > 1) return;
      if (leftGain + rightGain === 1) accepted.push(points);
      previous = points;
    }
    if (!accepted.length) return;
    const signature = JSON.stringify(accepted);
    if (scoreCandidate?.index === index && scoreCandidate.signature === signature && scoreCandidate.base === score) return;
    clearScoreCandidate();
    scoreCandidate = { base: score, index, series: accepted, signature };
    partialScores.set(index, { points: accepted.at(-1), time: Date.now() });
    scoreTimer = setTimeout(acceptScoreCandidate, 550);
  }

  let wakeLock;

  async function keepScreenOn() {
    if (!listening || document.hidden || !navigator.wakeLock || wakeLock) return;
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (!listening) {
        await lock.release();
        return;
      }
      wakeLock = lock;
      lock.addEventListener('release', () => {
        if (wakeLock === lock) wakeLock = undefined;
      });
    } catch {
      // The display can still be controlled through tablet settings.
    }
  }

  function showVoiceState(active) {
    listening = active;
    voice.setAttribute('aria-pressed', String(active));
    voice.textContent = active
      ? t('Vypnúť mikrofón', 'Turn off microphone', 'Вимкнути мікрофон')
      : t('Zapnúť mikrofón', 'Turn on microphone', 'Увімкнути мікрофон');
    if (!active) {
      clearTimeout(flushTimer);
      closeAudio();
      recognition.release?.();
      if (wakeLock) void wakeLock.release();
    }
  }

  function start() {
    try {
      discardingScoreSession = false;
      recognition.start();
    } catch {
      showVoiceState(false);
      status.textContent = t('Počúvanie sa nepodarilo spustiť. Zapni mikrofón znova.', 'Could not start listening. Turn the microphone on again.');
    }
  }

  const voiceChannel = typeof window.BroadcastChannel === 'function'
    ? new window.BroadcastChannel('scoreboard-voice-owner') : null;

  function stopListening(message) {
    showVoiceState(false);
    clearOpeningCandidate();
    clearScoreCandidate();
    microphoneCue = false;
    clearTimeout(restarting);
    restarting = undefined;
    recognition.abort();
    render();
    status.textContent = message;
  }

  if (voiceChannel) {
    voiceChannel.onmessage = event => {
      if (event.data === 'take-microphone' && listening) {
        stopListening(t('Mikrofón je zapnutý v inej karte tabule.', 'The microphone is on in another scoreboard tab.'));
      }
    };
  }

  voice.addEventListener('click', () => {
    if (listening) {
      stopListening(t('Mikrofón je vypnutý.', 'Microphone is off.'));
    } else {
      if ((!onlineRecognition || navigator.onLine === false) && !offlineVoicePrepared()) {
        status.textContent = t('Offline hlas priprav raz s internetom tlačidlom Pripraviť offline hlas.',
          'Prepare offline voice once while connected using the Prepare offline voice button.',
          'Підготуйте офлайн-мову один раз із підключенням до Інтернету.');
        return;
      }
      selectRecognition();
      voiceChannel?.postMessage('take-microphone');
      primeAudio();
      clearOpeningCandidate();
      acceptedOpeningIndex = undefined;
      microphoneCue = true;
      showVoiceState(true);
      retryCount = 0;
      listenAfter = 0;
      announceStart = true;
      partialScores.clear();
      openingNames = [];
      captureOpeningNames = needsOpeningNames();
      status.textContent = t('Pripájam mikrofón…', 'Connecting to microphone…', 'Підключення мікрофона…');
      start();
      void keepScreenOn();
    }
  });
  changeSpeechLanguage = () => {
    recognition.lang = locale();
    clearOpeningCandidate();
    clearScoreCandidate();
    acceptedOpeningIndex = undefined;
    announceStart = true;
    partialScores.clear();
    showVoiceState(listening);
    if (listening) {
      if (restarting !== undefined) {
        clearTimeout(restarting);
        restarting = undefined;
        start();
      } else {
        recognition.abort();
      }
    } else {
      voice.textContent = t('Zapnúť mikrofón', 'Turn on microphone', 'Увімкнути мікрофон');
    }
  };
  recognition.onstart = () => {
    if (listening && microphoneCue) {
      microphoneCue = false;
      playCue(300);
    }
    if (listening && (announceStart || retryCount)) {
      status.textContent = captureOpeningNames ? namesPrompt() : scorePrompt();
      announceStart = false;
    }
  };
  recognition.onsoundstart = () => {
    clearTimeout(flushTimer);
    if (listening && captureOpeningNames) {
      status.textContent = t('Počujem zvuk. Čakám na mená.', 'Sound detected. Waiting for player names.');
    }
  };
  recognition.onresult = event => {
    if (!listening || finished || discardingScoreSession || document.querySelector('dialog[open]')) return;
    let renewListening = false;
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      const transcript = result[0]?.transcript?.trim() || '';
      if (!transcript) continue;
      if (!result.isFinal) {
        if (captureOpeningNames) {
          const names = resolveOpeningPlayers([...openingNames, ...openingNameWords(transcript)], roster, aliases);
          trackOpeningCandidate(names, index);
          status.textContent = t('Zachytené mená: ', 'Names heard: ') + transcript;
          continue;
        }
        if (!/\s|[:/–-]/.test(transcript)) continue;
        const series = parseScoreSeries(transcript);
        if (series.length) trackScoreCandidate(series, index);
        continue;
      }
      clearTimeout(flushTimer);
      retryCount = 0;
      const partial = partialScores.get(index);
      partialScores.delete(index);
      if (captureOpeningNames) {
        const previousCandidate = openingCandidate;
        const previousWords = openingNames.slice();
        openingNames.push(...openingNameWords(transcript));
        const names = resolveOpeningPlayers(openingNames, roster, aliases);
        if (acceptSpokenPlayers(names)) continue;
        const alternatives = Array.from(result).slice(1).map(item =>
          resolveOpeningPlayers([...previousWords,
            ...openingNameWords(item.transcript)], roster, aliases));
        const matched = alternatives.find(pair => pair.length === 2 && pair[0] !== pair[1]);
        if (matched && acceptSpokenPlayers(matched)) continue;
        if (previousCandidate?.index === index && Date.now() - previousCandidate.time <= 2500
            && (names.length === 0 || (names.length === 1 && previousCandidate.names.includes(names[0])))
            && acceptSpokenPlayers(previousCandidate.names)) continue;
        clearOpeningCandidate();
        if (names.length >= 2) openingNames = [];
        status.textContent = openingNames.length
          ? t('Povedz meno druhého hráča.', 'Say the second player’s name.', 'Назвіть ім’я другого гравця.')
          : namesPrompt();
        continue;
      }
      if (acceptedOpeningIndex === index) {
        acceptedOpeningIndex = undefined;
        if (!parseScoreSeries(transcript).length) continue;
      }
      // A short Slovak “šesť” is sometimes transcribed as “česť” by the local model.
      const offlineSix = recognition === offlineRecognition && language === 'sk'
        && /^čes[ťt][.!?]?$/iu.test(transcript);
      const single = offlineSix ? 6 : parseSingleScore(transcript);
      let scores = parseScoreSeries(transcript);
      const shortNumeric = /^\d{2}$/.test(transcript);
      if (single !== undefined && (!scores.length || (shortNumeric && !isNextPoint(score, scores[0])))) {
        const inferred = inferPointFromLeft(score, single);
        if (inferred && !partial) scores = [inferred];
      }
      if (!scores.length) {
        const alternatives = Array.from(result).slice(1)
          .map(item => parseScoreSeries(item.transcript)).filter(items => items.length);
        const plausible = alternatives.filter(items => items.length === 1 && isNextPoint(score, items[0]));
        if (plausible.length && plausible.every(items => JSON.stringify(items) === JSON.stringify(plausible[0]))) {
          [scores] = plausible;
        } else if (!scores.length && alternatives.length
            && alternatives.every(items => JSON.stringify(items) === JSON.stringify(alternatives[0]))) {
          [scores] = alternatives;
        }
      }
      if (!scores.length && language === 'sk') {
        const recovered = recoverScoreFromTranscript(transcript, score);
        if (recovered) scores = [recovered];
      }
      if (!scores.length && partial && Date.now() - partial.time <= 1800
          && (single === partial.points.left || single === partial.points.right)
          && partial.points.left >= score.left && partial.points.right >= score.right
          && partial.points.left + partial.points.right === score.left + score.right + 1) {
        scores = [partial.points];
      }
      if (scores.length) {
        if (scoreCandidate?.index === index) clearScoreCandidate();
        applySpokenScores(scores);
        renewListening = true;
      } else {
        const explicit = /^(?:hráči|hraci|mená|mena|players|names)\s*[: ,]+/iu.test(transcript);
        const pair = explicit && parsePlayers(transcript);
        if (pair) setPlayers(pair);
        else {
          status.textContent = scorePrompt();
          clearScoreCandidate();
          partialScores.clear();
          renewListening = true;
        }
      }
      if (finished) break;
    }
    render();
    if (renewListening) restartScoreListening();
  };
  recognition.onnomatch = () => {
    if (!listening || finished || captureOpeningNames) return;
    status.textContent = scorePrompt();
    restartScoreListening();
  };
  recognition.onerror = event => {
    if (!listening || event.error === 'no-speech') return;
    if (event.error === 'aborted') return;
    if (recognition === onlineRecognition && !desktopBrave && event.error === 'network' && retryCount < 2) {
      retryCount += 1;
      status.textContent = t('Obnovujem hlasové počúvanie…', 'Reconnecting speech recognition…');
      return;
    }
    showVoiceState(false);
    if (desktopBrave && ['network', 'language-not-supported', 'language-unavailable', 'service-not-allowed'].includes(event.error)) {
      status.textContent = speechServiceMessage();
      return;
    }
    status.textContent = {
      'not-allowed': t('Povoľ mikrofón a rozpoznávanie reči v nastaveniach.', 'Allow microphone access and speech recognition in settings.'),
      'service-not-allowed': t('Prehliadač nepovolil službu rozpoznávania reči.', 'The browser blocked the speech service.'),
      'language-not-supported': t('Hlasová služba nepodporuje slovenčinu.', 'The speech service does not support English.'),
      'offline-model': t('Offline model nie je dostupný. Priprav ho znova s internetom.',
        'Offline model unavailable. Prepare it again while connected.',
        'Офлайн-модель недоступна. Підготуйте її з підключенням до Інтернету.'),
      'audio-capture': t('Mikrofón nie je dostupný.', 'Microphone unavailable.'),
      network: speechServiceMessage(),
    }[event.error] || t('Počúvanie sa prerušilo. Zapni mikrofón znova.', 'Listening stopped. Turn the microphone on again.');
  };
  recognition.onspeechstart = () => clearTimeout(flushTimer);
  recognition.onsoundend = flushAfterPause;
  recognition.onspeechend = () => {
    flushAfterPause();
    if (scoreCandidate) {
      clearTimeout(scoreTimer);
      scoreTimer = setTimeout(acceptScoreCandidate, 180);
    }
    if (captureOpeningNames && openingCandidate) {
      clearTimeout(openingTimer);
      openingTimer = setTimeout(acceptOpeningCandidate, 300);
    }
  };
  recognition.onend = () => {
    clearTimeout(flushTimer);
    acceptOpeningCandidate();
    acceptScoreCandidate(true);
    clearOpeningCandidate();
    acceptedOpeningIndex = undefined;
    partialScores.clear();
    render();
    if (listening) {
      const delay = Math.max(listenAfter - Date.now(), retryCount ? 250 * retryCount : 35);
      restarting = setTimeout(() => {
        restarting = undefined;
        start();
      }, delay);
    }
  };
  document.addEventListener('visibilitychange', keepScreenOn);
  window.addEventListener('pagehide', () => {
    if (listening) stopListening(t('Mikrofón je vypnutý.', 'Microphone is off.'));
  });
}

translatePage();
if (voice.disabled) showUnavailable();
else status.textContent = captureOpeningNames ? namesPrompt() : scorePrompt();
if (launch.searchParams.has('novy-zapas') || launchLanguage || rosterImport.has('hraci')) {
  const cleanStart = launch.searchParams.has('novy-zapas');
  launch.searchParams.delete('novy-zapas');
  launch.searchParams.delete('jazyk');
  if (rosterImport.has('hraci')) launch.hash = '';
  window.history.replaceState(null, '', launch);
  if (cleanStart) {
    if (finished && !finished.saved) await saveFinished();
    if (!finished || finished.saved) resetBoard();
  }
}
render();
scheduleFinish();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
