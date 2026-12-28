const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const encoder = new TextEncoder();
const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function escapeXml(value) {
  return String(value).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ -1) >>> 0;
}

function zip(files) {
  const local = [];
  const directory = [];
  let offset = 0;
  let directorySize = 0;

  for (const [path, content] of Object.entries(files)) {
    const name = encoder.encode(path);
    const bytes = encoder.encode(content);
    const crc = crc32(bytes);
    const header = new Uint8Array(30);
    const headerView = new DataView(header.buffer);
    headerView.setUint32(0, 0x04034b50, true);
    headerView.setUint16(4, 20, true);
    headerView.setUint32(14, crc, true);
    headerView.setUint32(18, bytes.length, true);
    headerView.setUint32(22, bytes.length, true);
    headerView.setUint16(26, name.length, true);
    local.push(header, name, bytes);

    const entry = new Uint8Array(46);
    const entryView = new DataView(entry.buffer);
    entryView.setUint32(0, 0x02014b50, true);
    entryView.setUint16(4, 20, true);
    entryView.setUint16(6, 20, true);
    entryView.setUint32(16, crc, true);
    entryView.setUint32(20, bytes.length, true);
    entryView.setUint32(24, bytes.length, true);
    entryView.setUint16(28, name.length, true);
    entryView.setUint32(42, offset, true);
    directory.push(entry, name);
    directorySize += entry.length + name.length;
    offset += header.length + name.length + bytes.length;
  }

  const footer = new Uint8Array(22);
  const footerView = new DataView(footer.buffer);
  footerView.setUint32(0, 0x06054b50, true);
  footerView.setUint16(8, directory.length / 2, true);
  footerView.setUint16(10, directory.length / 2, true);
  footerView.setUint32(12, directorySize, true);
  footerView.setUint32(16, offset, true);
  return [...local, ...directory, footer];
}

export function createWorkbook(rows, name) {
  const sheetRows = rows.map((row, index) => {
    const cells = row.map((value, column) => {
      const address = String.fromCharCode(65 + column) + (index + 1);
      return typeof value === 'number'
        ? '<c r="' + address + '"><v>' + value + '</v></c>'
        : '<c r="' + address + '" t="inlineStr"><is><t xml:space="preserve">'
          + escapeXml(value) + '</t></is></c>';
    }).join('');
    return '<row r="' + (index + 1) + '">' + cells + '</row>';
  }).join('');

  const files = {
    '[Content_Types].xml': xml + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': xml + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': xml + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Výsledky" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': xml + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': xml + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="3" width="24" customWidth="1"/><col min="4" max="7" width="17" customWidth="1"/><col min="8" max="10" width="23" customWidth="1"/><col min="11" max="11" width="55" customWidth="1"/></cols><sheetData>'
      + sheetRows + '</sheetData><autoFilter ref="A1:K' + rows.length + '"/></worksheet>',
  };
  return new File(zip(files), name, { type: mime });
}

export async function createEmail(workbook, subject) {
  const bytes = new Uint8Array(await workbook.arrayBuffer());
  const lines = [];
  for (let offset = 0; offset < bytes.length; offset += 57) {
    lines.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + 57))));
  }
  const boundary = 'scoreboard-xlsx-attachment';
  return new File([
    [
      'X-Unsent: 1',
      'Subject: ' + subject,
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="' + boundary + '"',
      '',
      '--' + boundary,
      'Content-Type: text/plain; charset=UTF-8',
      '',
      'V prilohe su vysledky zapasov stolneho tenisu.',
      '',
      '--' + boundary,
      'Content-Type: ' + workbook.type,
      'Content-Disposition: attachment; filename="' + workbook.name + '"',
      'Content-Transfer-Encoding: base64',
      '',
      ...lines,
      '--' + boundary + '--',
      '',
    ].join('\r\n'),
  ], workbook.name.replace(/\.xlsx$/, '.eml'), { type: 'message/rfc822' });
}
