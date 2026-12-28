import { t } from './language.js';
import { createEmail, createWorkbook } from './workbook.js';

const key = 'stolny-tenis-matches';
const endpoint = './api/results';
const formatDate = date => new Intl.DateTimeFormat(t('sk-SK', 'en-GB'), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(date));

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
  const excel = document.querySelector('#export-excel');
  const email = document.querySelector('#email-results');
  const emailStatus = document.querySelector('#email-status');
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
      row.textContent = formatDate(record.date) + ' · ' + record.players.join(' – ')
        + t(' · sety ', ' · sets ') + record.leftSets + ' : ' + record.rightSets;
      if (record.completedSets?.length) {
        const sets = document.createElement('p');
        sets.textContent = record.completedSets.map(set => set.left + ' : ' + set.right).join(' · ');
        row.append(sets);
      }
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
    for (const button of [download, excel, email]) button.disabled = records.size === 0;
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
  function exportRows() {
    const rows = [[t('Dátum', 'Date'), t('Hráč vľavo', 'Left player'), t('Hráč vpravo', 'Right player'), t('Sety vľavo', 'Left sets'), t('Sety vpravo', 'Right sets'), t('Body vľavo', 'Left points'), t('Body vpravo', 'Right points'), t('Víťaz', 'Winner'), t('Víťazné sety', 'Sets to win'), t('Priebeh setov', 'Set scores'), t('Ručné opravy', 'Manual adjustments')]];
    for (const record of sorted()) {
      rows.push([record.date, ...record.players, record.leftSets, record.rightSets, record.left, record.right,
        record.players[record.leftSets > record.rightSets ? 0 : 1], record.targetSets ?? '',
        (record.completedSets || []).map(set => set.left + ':' + set.right).join(' / '),
        (record.corrections || []).map(correctionText).join("\n")]);
    }
    return rows;
  }

  function downloadFile(file) {
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function datedExport() {
    const date = new Intl.DateTimeFormat('sk-SK', {
      year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
    const filename = 'zapasy-stolny-tenis-' + date.replace(/[^0-9]+/g, '-').replace(/-$/, '') + '.xlsx';
    return { file: createWorkbook(exportRows(), filename), subject: 'Zapasy Stilny Tenis ' + date };
  }

  excel.addEventListener('click', () => downloadFile(datedExport().file));
  email.addEventListener('click', async () => {
    const { file, subject } = datedExport();
    const share = { files: [file], title: subject };
    try {
      if (navigator.canShare?.(share)) {
        await navigator.share(share);
        return;
      }
    } catch (error) {
      if (error.name === 'AbortError') return;
    }
    downloadFile(await createEmail(file, subject));
    emailStatus.hidden = false;
    emailStatus.textContent = t('Otvor stiahnutý e-mailový súbor v poštovej aplikácii, vyplň adresáta a odošli. V Gmaile cez web použi Stiahnuť Excel a súbor prilož k správe.', 'Open the downloaded draft in your mail app and add the recipient. In Gmail on the web, download the Excel file and attach it to a new message.');
  });
  download.addEventListener('click', () => {
    const csv = exportRows().map(row => row.map(value => {
      const text = String(value).replace(/^[\s\uFEFF]*[=+@-]/, match => "'" + match);
      return '"' + text.replaceAll('"', '""') + '"';
    }).join(',')).join('\r\n');
    downloadFile(new File(['\uFEFF', csv], 'vysledky-stolny-tenis.csv', { type: 'text/csv;charset=utf-8' }));
  });

  return {
    refresh() { emailStatus.hidden = true; render(); },
    async save(result) {
      records.set(result.id, { ...result, pending: true });
      store();
      void sync();
    },
  };
}
