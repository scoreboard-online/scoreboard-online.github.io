import { language, setLanguage, t, translatePage } from './language.js';
import { emptyScore, MAX_SCORE, normalizePlayer, openingNameWords, parsePlayers, parseScoreSeries, parseSingleScore, resolveOpeningPlayers, servingSide, setWinner } from './score.js';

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
if (launchLanguage === 'en' || launchLanguage === 'sk') setLanguage(launchLanguage);

const namesPrompt = () => t('Povedz mená hráčov.', 'Say the player names.');
const scorePrompt = () => t('Povedz „jedna nula“.', 'Say “one zero”.');
const defaultPlayerName = index => t('HRÁČ ', 'PLAYER ') + (index + 1);
const labelFor = tile => t(tile.dataset.label, tile.dataset.labelEn);
let changeSpeechLanguage = () => {};
for (const button of document.querySelectorAll('[data-language]')) {
  button.addEventListener('click', () => {
    if (language === button.dataset.language) return;
    setLanguage(button.dataset.language);
    translatePage();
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
const newMatch = document.querySelector('#new-match');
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
let pendingPoint;
let livePoints;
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

function render() {
  for (const tile of tiles) {
    const key = tile.dataset.score;
    const value = livePoints?.[key] ?? score[key];
    tile.textContent = value;
    const manual = corrected[key] === true;
    tile.setAttribute('aria-label', labelFor(tile) + ', ' + value
      + (manual ? t(', ručne opravené', ', manually adjusted') : '') + (tile.matches('button') ? t('. Upraviť', '. Edit') : ''));
    tile.classList.toggle('corrected', manual);
    tile.dataset.digits = String(value).length;
  }
  leftName.textContent = players[0] || defaultPlayerName(0);
  rightName.textContent = players[1] || defaultPlayerName(1);
  undo.disabled = history.length === 0 || finished?.saved === true || finished?.saving === true;
  const server = servingSide(firstServer, score.left, score.right);
  serve.textContent = t('Podáva ', 'Serving: ') + (players[server === 'left' ? 0 : 1] || defaultPlayerName(server === 'left' ? 0 : 1));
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
  if (freezeIfWon()) return;
  score = { ...score, left: 0, right: 0 };
  corrected = { left: false, right: false };
  firstServer = firstServer === 'left' ? 'right' : 'left';
}

function update(values) {
  if (finished) return;
  pendingPoint = undefined;
  livePoints = undefined;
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
    livePoints = undefined;
    pendingPoint = undefined;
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
  pendingPoint = undefined;
  clearTimeout(finishTimer);
  const previous = history.pop();
  if (matchId !== previous.matchId) corrections = previous.corrections;
  ({ score, players, matchId, corrected, firstServer, completedSets, finished } = previous);
  scheduleFinish();
  if (previous.correction) {
    const { before, after } = previous.correction;
    corrections = [...corrections, {
      ...previous.correction, date: new Date().toISOString(), before: after, after: before, action: 'undo',
    }];
  }
  save();
});
document.querySelector('#reset').addEventListener('click', () => {
  if (finished && !finished.saved) {
    status.textContent = t('Po zobrazení víťaza sa výsledok automaticky uloží.', 'The result will be saved after the winner announcement.');
    return;
  }
  newMatch.returnValue = '';
  newMatch.showModal();
});
newMatch.addEventListener('close', () => {
  if (newMatch.returnValue === 'reset') resetBoard();
});

function resetBoard() {
  openingNames = [];
  captureOpeningNames = true;
  status.textContent = namesPrompt();
  history.length = 0;
  clearTimeout(finishTimer);
  livePoints = undefined;
  pendingPoint = undefined;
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

async function saveFinished() {
  if (!finished || finished.saved || finished.saving) return;
  finished.saving = true;
  render();
  try {
    await matchHistory.save(finished.result);
    finished.saved = true;
    status.textContent = t('Výsledok je uložený.', 'Result saved.');
  } catch {
    status.textContent = t('Uloženie sa nepodarilo. Skús tlačidlo Uložiť zápas.', 'Could not save the result. Try Save match.');
  } finally {
    delete finished.saving;
    save();
  }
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

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
function showUnavailable() {
  voice.disabled = true;
  status.textContent = !window.isSecureContext
    ? t('Mikrofón na tablete vyžaduje HTTPS.', 'The microphone on a tablet requires HTTPS.')
    : desktopBrave ? speechServiceMessage()
    : t('Tento prehliadač neponúka hlasové rozpoznávanie.', 'This browser does not support speech recognition.');
}
if (!SpeechRecognition || !window.isSecureContext) {
  showUnavailable();
} else {
  const recognition = new SpeechRecognition();
  recognition.lang = t('sk-SK', 'en-GB');
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 5;
  let listening = false;
  let restarting;
  let retryCount = 0;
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
    voice.textContent = active ? t('Vypnúť mikrofón', 'Turn off microphone') : t('Zapnúť mikrofón', 'Turn on microphone');
    if (!active && wakeLock) void wakeLock.release();
  }

  function start() {
    try {
      recognition.start();
    } catch {
      showVoiceState(false);
      status.textContent = t('Počúvanie sa nepodarilo spustiť. Zapni mikrofón znova.', 'Could not start listening. Turn the microphone on again.');
    }
  }

  voice.addEventListener('click', () => {
    if (listening) {
      showVoiceState(false);
      clearTimeout(restarting);
      restarting = undefined;
      recognition.abort();
      livePoints = undefined;
      render();
      status.textContent = t('Mikrofón je vypnutý.', 'Microphone is off.');
    } else {
      showVoiceState(true);
      retryCount = 0;
      openingNames = [];
      captureOpeningNames = true;
      pendingPoint = undefined;
      status.textContent = t('Pripájam mikrofón…', 'Connecting to microphone…');
      start();
      void keepScreenOn();
    }
  });
  changeSpeechLanguage = () => {
    recognition.lang = t('sk-SK', 'en-GB');
    pendingPoint = undefined;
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
      voice.textContent = t('Zapnúť mikrofón', 'Turn on microphone');
    }
  };
  recognition.onstart = () => {
    if (listening) status.textContent = captureOpeningNames
      ? namesPrompt()
      : scorePrompt();
  };
  recognition.onresult = event => {
    if (!listening || finished || document.querySelector('dialog[open]')) return;
    livePoints = undefined;
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      const transcript = result[0].transcript.trim();
      if (!result.isFinal) {
        if (captureOpeningNames || pendingPoint || !/\s|[:/–-]/.test(transcript)) continue;
        const series = parseScoreSeries(transcript);
        let previous = livePoints || score;
        for (const points of series) {
          if (!('left' in points)) break;
          const leftGain = points.left - previous.left;
          const rightGain = points.right - previous.right;
          if (leftGain < 0 || rightGain < 0 || leftGain + rightGain > 1) break;
          livePoints = points;
          previous = points;
        }
        continue;
      }
      retryCount = 0;
      if (captureOpeningNames) {
        openingNames.push(...openingNameWords(transcript));
        const names = resolveOpeningPlayers(openingNames, roster, aliases);
        if (names.length < 2) {
          status.textContent = openingNames.length
            ? t('Povedz meno druhého hráča.', 'Say the second player’s name.')
            : namesPrompt();
          continue;
        }
        openingNames = [];
        setPlayers(names);
        continue;
      }
      const single = parseSingleScore(transcript);
      const now = Date.now();
      if (pendingPoint && now - pendingPoint.time > 4000) pendingPoint = undefined;
      let scores = pendingPoint && single !== undefined
        ? [{ left: pendingPoint.value, right: single }]
        : parseScoreSeries(transcript);
      if (!scores.length) {
        const alternatives = Array.from(result).slice(1)
          .map(item => parseScoreSeries(item.transcript)).filter(items => items.length);
        if (alternatives.length && alternatives.every(items => JSON.stringify(items) === JSON.stringify(alternatives[0]))) {
          [scores] = alternatives;
        }
      }
      if (!scores.length && single !== undefined) {
        pendingPoint = { value: single, time: now };
        status.textContent = t('Povedz druhé číslo skóre.', 'Say the second score number.');
        continue;
      }
      pendingPoint = undefined;
      if (scores.length) {
        for (const values of scores) update(values);
        const latest = scores.at(-1);
        const [left, right] = Object.values(latest);
        status.textContent = ('leftSets' in latest ? t('Sety ', 'Sets ') : t('Body ', 'Points ')) + left + ' : ' + right;
      } else {
        const explicit = /^(?:hráči|hraci|mená|mena|players|names)\s*[: ,]+/iu.test(transcript);
        const pair = explicit && parsePlayers(transcript);
        if (pair) setPlayers(pair);
        else status.textContent = t('Zachytené: „' + transcript + '“. Skús povedať „jedna jedna“.',
          'Heard: “' + transcript + '”. Try saying “one one”.');
      }
      if (finished) break;
    }
    render();
  };
  recognition.onerror = event => {
    if (!listening || event.error === 'no-speech') return;
    if (event.error === 'aborted') return;
    if (!desktopBrave && event.error === 'network' && retryCount < 2) {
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
      'audio-capture': t('Mikrofón nie je dostupný.', 'Microphone unavailable.'),
      network: speechServiceMessage(),
    }[event.error] || t('Počúvanie sa prerušilo. Zapni mikrofón znova.', 'Listening stopped. Turn the microphone on again.');
  };
  recognition.onend = () => {
    livePoints = undefined;
    render();
    if (listening) {
      restarting = setTimeout(() => {
        restarting = undefined;
        start();
      }, retryCount ? 250 * retryCount : 30);
    }
  };
  document.addEventListener('visibilitychange', keepScreenOn);
}

translatePage();
if (voice.disabled) showUnavailable();
else status.textContent = namesPrompt();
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
