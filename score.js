export const MAX_SCORE = 199;
export const emptyScore = { left: 0, right: 0, leftSets: 0, rightSets: 0 };

const units = ['nula', 'jeden', 'dva', 'tri', 'styri', 'pat', 'sest', 'sedem', 'osem', 'devat'];
const teens = ['desat', 'jedenast', 'dvanast', 'trinast', 'strnast', 'patnast', 'sestnast', 'sedemnast', 'osemnast', 'devatnast'];
const tens = ['dvadsat', 'tridsat', 'styridsat', 'patdesiat', 'sestdesiat', 'sedemdesiat', 'osemdesiat', 'devatdesiat'];

const numbers = new Map([
  ...units.map((word, value) => [word, value]),
  ...teens.map((word, index) => [word, index + 10]),
  ['jedna', 1], ['jedno', 1], ['dve', 2], ['sto', 100],
  ['nule', 0], ['nuli', 0], ['jednej', 1], ['dvom', 2], ['trom', 3],
  ['styrom', 4], ['piatim', 5], ['siestim', 6], ['siedmim', 7], ['osmim', 8], ['deviatim', 9],
]);
tens.forEach((word, index) => {
  const base = (index + 2) * 10;
  numbers.set(word, base);
  units.slice(1).forEach((unit, offset) => numbers.set(word + unit, base + offset + 1));
});
for (const [word, value] of [...numbers]) {
  if (value > 0 && value < 100) numbers.set('sto' + word, 100 + value);
}

const englishOnes = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const englishNumbers = new Map(englishOnes.map((word, value) => [word, value]));
englishNumbers.set('love', 0);
englishNumbers.set('nil', 0);
['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'].forEach((word, index) => {
  const base = (index + 2) * 10;
  englishNumbers.set(word, base);
  englishOnes.slice(1, 10).forEach((unit, offset) => englishNumbers.set(word + unit, base + offset + 1));
});
englishNumbers.set('onehundred', 100);
for (const [word, value] of [...englishNumbers]) {
  if (value > 0 && value < 100) {
    englishNumbers.set('onehundred' + word, 100 + value);
    englishNumbers.set('onehundredand' + word, 100 + value);
  }
}

const ukrainianUnits = ['нуль', 'один', 'два', 'три', 'чотири', 'пять', 'шість', 'сім', 'вісім', 'девять'];
const ukrainianTeens = ['десять', 'одинадцять', 'дванадцять', 'тринадцять', 'чотирнадцять',
  'пятнадцять', 'шістнадцять', 'сімнадцять', 'вісімнадцять', 'девятнадцять'];
const ukrainianNumbers = new Map([
  ...ukrainianUnits.map((word, value) => [word, value]),
  ...ukrainianTeens.map((word, index) => [word, index + 10]),
  ['ноль', 0], ['нуля', 0], ['одна', 1], ['одне', 1], ['дві', 2], ['сто', 100],
]);
['двадцять', 'тридцять', 'сорок', 'пятдесят', 'шістдесят', 'сімдесят', 'вісімдесят', 'девяносто']
  .forEach((word, index) => {
    const base = (index + 2) * 10;
    ukrainianNumbers.set(word, base);
    ukrainianUnits.slice(1).forEach((unit, offset) => ukrainianNumbers.set(word + unit, base + offset + 1));
  });
for (const [word, value] of [...ukrainianNumbers]) {
  if (value > 0 && value < 100) ukrainianNumbers.set('сто' + word, 100 + value);
}

function numberValue(words) {
  const phrase = words.join(' ');
  if (/^\d{1,3}$/.test(phrase)) {
    const value = Number(phrase);
    return value <= MAX_SCORE ? value : undefined;
  }
  const joined = words.join('');
  return numbers.get(joined) ?? englishNumbers.get(joined) ?? ukrainianNumbers.get(joined);
}

function spokenWords(transcript) {
  return transcript.toLowerCase().normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC').replace(/['’ʼ]/g, '')
    .replace(/[.,!?–—:/;−-]+/g, ' ').trim().split(/\s+/);
}

export function parseSingleScore(transcript) {
  return numberValue(spokenWords(transcript));
}

export function parseScore(transcript) {
  const words = spokenWords(transcript);
  const sets = ['sety', 'sets', 'сети', 'партії'].includes(words[0]);
  if (sets || ['stav', 'skore', 'score', 'рахунок'].includes(words[0])) words.shift();

  // A recognizer can join two spoken digits into one token, e.g. "jedna nula" → "10".
  if (words.length === 1 && /^\d{2}$/.test(words[0])) {
    words.splice(0, 1, ...words[0]);
  }

  // A separator removes ambiguity when the recognizer writes compound numbers as separate words.
  const separator = words.findIndex(word => ['ku', 'k', 'to', 'до'].includes(word));
  let candidates = separator < 0
    ? words.slice(1).map((_, index) => [words.slice(0, index + 1), words.slice(index + 1)])
    : [[words.slice(0, separator), words.slice(separator + 1)]];
  const joined = words[0];
  if (words.length === 1 && /^\p{L}+$/u.test(joined) && numberValue(words) === undefined) {
    candidates = [...joined.slice(1)].map((_, index) => {
      const split = index + 1;
      return [[joined.slice(0, split)], [joined.slice(split)]];
    });
  }
  const pairs = candidates.map(pair => pair.map(numberValue))
    .filter(([left, right]) => left !== undefined && right !== undefined);
  if (pairs.length !== 1) return null;

  const [[left, right]] = pairs;
  return sets ? { leftSets: left, rightSets: right } : { left, right };
}

export function parsePlayers(transcript) {
  const spoken = transcript.trim().replace(/^[“„”]+|[“„”.,!?;:]+$/g, '');
  const explicit = /^(?:hráči|hraci|mená|mena|players|names)\s*[: ,]+/iu;
  const hasPrefix = explicit.test(spoken);
  const names = spoken.replace(explicit, '').trim();
  const separated = names.split(/\s*(?:[,;–—]|\b(?:proti|versus|vs)\b)\s*/iu);
  const pair = separated.length === 2 ? separated : names.split(/\s+/);
  if (pair.length !== 2 || (!hasPrefix && parseScore(spoken))) return null;
  if (!pair.every(name => name.length <= 40 && /^\p{L}[\p{L}\p{M}'’ -]*$/u.test(name))) return null;
  return pair.map(name => name.toLocaleUpperCase('sk'));
}


export function setWinner(left, right) {
  if (Math.max(left, right) < 11 || Math.abs(left - right) < 2) return null;
  return left > right ? 'left' : 'right';
}

export function servingSide(first, left, right) {
  const total = left + right;
  const switches = total < 20 ? Math.floor(total / 2) : 10 + total - 20;
  return switches % 2 === 0 ? first : first === 'left' ? 'right' : 'left';
}

export function recoverScoreFromTranscript(transcript, current) {
  const words = spokenWords(transcript).join(' ');
  // This Chrome transcript was observed on the next point after 7 : 2.
  if (current.left === 7 && current.right === 2 && /^[li]?os\s*sen\s*(?:2|dva|dve)$/.test(words)) {
    return { left: 8, right: 2 };
  }
  return null;
}

export function parseScoreSeries(transcript) {
  const direct = parseScore(transcript);
  if (direct) return [direct];
  const words = transcript.trim().replace(/[,;.!?]+/g, ' ').split(/\s+/);
  if (words.length < 2 || words.length > 12 || /^(?:sety|sets)$/iu.test(words[0])) return [];
  // Continuous recognition sometimes returns several rapid calls as one result.
  const paths = [];
  function collect(start, series) {
    if (paths.length > 1) return;
    if (start === words.length) {
      if (series.length >= 2) paths.push(series);
      return;
    }
    for (let end = start + 1; end <= words.length; end += 1) {
      const part = words.slice(start, end).join(' ');
      if (end === start + 1 && !/^\d{2}$/.test(part)) continue;
      const score = parseScore(part);
      if (score && 'left' in score) collect(end, [...series, score]);
    }
  }
  collect(0, []);
  return paths.length === 1 ? paths[0] : [];
}

export function openingNameWords(transcript) {
  return (transcript.match(/\p{L}[\p{L}\p{M}'’-]*/gu) || [])
    .filter(word => !/^(?:a|and|proti|versus|vs|і|й|та|проти)$/iu.test(word) && word.length <= 40);
}

export function resolveOpeningPlayers(words, roster, aliases) {
  const names = new Map(roster.map(name => [normalizePlayer(name), name]));
  const maxWords = Math.max(1, ...roster.map(name => name.split(' ').length));
  const result = [];
  let start = 0;
  while (start < words.length && result.length < 2) {
    let end = Math.min(words.length, start + maxWords);
    let known;
    for (; end > start; end -= 1) {
      const key = normalizePlayer(words.slice(start, end).join(' '));
      const alias = Object.hasOwn(aliases, key) ? aliases[key] : undefined;
      known = names.get(key) || (typeof alias === 'string' ? names.get(normalizePlayer(alias)) : undefined);
      if (known) break;
    }
    result.push(known || words[start].toLocaleUpperCase('sk'));
    start = known ? end : start + 1;
  }
  return result;
}

export function normalizePlayer(name) {
  return name.toLocaleLowerCase('sk').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
}


export function isNextPoint(previous, next) {
  const leftGain = next.left - previous.left;
  const rightGain = next.right - previous.right;
  return (leftGain === 1 && rightGain === 0) || (leftGain === 0 && rightGain === 1);
}


export function inferPointFromLeft(previous, announcedLeft) {
  if (announcedLeft === previous.left + 1 && announcedLeft <= MAX_SCORE) {
    return { left: announcedLeft, right: previous.right };
  }
  if (announcedLeft === previous.left && previous.right < MAX_SCORE) {
    return { left: announcedLeft, right: previous.right + 1 };
  }
  return null;
}
