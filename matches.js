import { t } from './language.js';

const key = 'stolny-tenis-matches';
const endpoint = './api/results';
const formatDate = date => new Intl.DateTimeFormat(t('sk-SK', 'en-GB'), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(date));

function formatMatch(record) {
  const locale = t('sk-SK', 'en-GB');
  const playedAt = new Date(record.date);
  const date = new Intl.DateTimeFormat(locale, {
    day: '2-digit', month: '2-digit', year: 'numeric',
  }).format(playedAt).replace(/\.\s+(?=\d)/g, '.');
  const time = new Intl.DateTimeFormat(locale, {
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(playedAt);
  const sets = (record.completedSets || []).map(set => '(' + set.left + ' : ' + set.right + ')').join(', ');
  return date + ', ' + time + ' · ' + record.players.join(' – ')
    + t(' · sety ', ' · sets ') + record.leftSets + ' : ' + record.rightSets
    + (sets ? ' ' + sets : '');
}

function correctionText(correction) {
  const side = correction.side === 'left' ? t('vľavo', 'left') : t('vpravo', 'right');
  const action = correction.action === 'undo' ? t('Vrátenie opravy', 'Adjustment undone') : t('Ručná oprava', 'Manual adjustment');
  return formatDate(correction.date) + ' · ' + action + ' ' + side + ' '
    + correction.before + ' → ' + correction.after
    + t(' · sety ', ' · sets ') + correction.leftSets + ' : ' + correction.rightSets;
}

export function createMatchHistory() {
  const dialog = document.querySelector('#match-results');
  const list = document.querySelector('#match-list');
  const status = document.querySelector('#sync-status');
  const download = document.querySelector('#export-results');
  let synced;
  let records = new Map();
  let requests = Promise.resolve();

  try {
    records = new Map(JSON.parse(localStorage.getItem(key) || '[]').map(record => [record.id, record]));
  } catch {
    // A new history can be created if the previous copy cannot be read.
  }

  function store() {
    localStorage.setItem(key, JSON.stringify([...records.values()]));
  }

  function sorted() {
    return [...records.values()].sort((a, b) => b.date.localeCompare(a.date));
  }

  function render() {
    list.replaceChildren();
    status.textContent = synced === undefined ? '' : synced
      ? t('Výsledky sú synchronizované so serverom.', 'Results are synced with the server.')
      : t('Zobrazená je história uložená v tomto zariadení.', 'Showing results saved on this device.');
    for (const record of sorted()) {
      const row = document.createElement('li');
      row.textContent = formatMatch(record);
      if (record.corrections?.length) {
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = t('Záznam opráv (', 'Adjustment history (') + record.corrections.length + ')';
        const log = document.createElement('ul');
        log.className = 'correction-log';
        for (const correction of record.corrections) {
          const item = document.createElement('li');
          item.textContent = correctionText(correction);
          log.append(item);
        }
        details.append(summary, log);
        row.append(details);
      }
      list.append(row);
    }
    download.disabled = records.size === 0;
  }

  function sync() {
    requests = requests.then(async () => {
      try {
        const response = await fetch(endpoint, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
        if (!response.ok) throw new Error('Úložisko je nedostupné.');
        const remote = await response.json();
        for (const record of remote) {
          if (!records.get(record.id)?.pending) records.set(record.id, record);
        }
        for (const record of records.values()) {
          if (!record.pending) continue;
          const { pending, ...result } = record;
          const upload = await fetch(endpoint, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(result),
            signal: AbortSignal.timeout(6000),
          });
          if (!upload.ok) throw new Error('Uloženie na server zlyhalo.');
          if (records.get(record.id) === record) records.set(record.id, result);
        }
        store();
        synced = true;
      } catch {
        synced = false;
      }
      render();
    });
    return requests;
  }

  document.querySelector('#results').addEventListener('click', () => {
    render();
    dialog.showModal();
    void sync();
  });
  window.addEventListener('online', sync);
  download.addEventListener('click', () => {
    const lines = sorted().map(formatMatch);
    if (!lines.length) return;
    const file = new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'vysledky-stolny-tenis.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  return {
    refresh: render,
    async save(result) {
      records.set(result.id, { ...result, pending: true });
      store();
      void sync();
    },
  };
}
