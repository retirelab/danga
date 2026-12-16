// Reads the OOXML workbook, keeping text cells distinct from numeric cells.
export async function readWorkbook(buffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  let end = view.byteLength - 22;
  for (; end >= Math.max(0, view.byteLength - 65557); end--) {
    if (view.getUint32(end, true) === 0x06054b50 && end + 22 + view.getUint16(end + 20, true) === view.byteLength) break;
  }
  if (end < Math.max(0, view.byteLength - 65557)) throw new Error('올바른 .xlsx 파일을 선택해 주세요.');
  const entries = new Map();
  const decoder = new TextDecoder();
  let offset = view.getUint32(end + 16, true);
  for (let i = 0; i < view.getUint16(end + 10, true); i++) {
    if (view.getUint32(offset, true) !== 0x02014b50) throw new Error('엑셀 파일 구조를 읽을 수 없습니다.');
    const nameLength = view.getUint16(offset + 28, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    entries.set(name, {
      method: view.getUint16(offset + 10, true), flags: view.getUint16(offset + 8, true),
      size: view.getUint32(offset + 20, true), inflated: view.getUint32(offset + 24, true),
      offset: view.getUint32(offset + 42, true)
    });
    offset += 46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }

  async function xml(name) {
    const entry = entries.get(name);
    if (!entry || entry.flags & 1 || entry.inflated > 20000000 || view.getUint32(entry.offset, true) !== 0x04034b50) {
      throw new Error('엑셀 내부 파일을 읽을 수 없습니다. 암호가 없는 .xlsx를 선택해 주세요.');
    }
    const dataOffset = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
    let data = bytes.subarray(dataOffset, dataOffset + entry.size);
    if (entry.method === 8) {
      data = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
    } else if (entry.method !== 0) throw new Error('지원하지 않는 엑셀 압축 방식입니다.');
    const parsed = new DOMParser().parseFromString(decoder.decode(data), 'application/xml');
    if (parsed.querySelector('parsererror')) throw new Error('엑셀 시트 내용을 읽을 수 없습니다.');
    return parsed;
  }

  const strings = entries.has('xl/sharedStrings.xml')
    ? [...(await xml('xl/sharedStrings.xml')).getElementsByTagNameNS('*', 'si')].map(textOf)
    : [];
  const workbook = await xml('xl/workbook.xml');
  const relations = await xml('xl/_rels/workbook.xml.rels');
  const targets = new Map([...relations.getElementsByTagNameNS('*', 'Relationship')]
    .filter(el => el.getAttribute('Type').endsWith('/worksheet'))
    .map(el => [el.getAttribute('Id'), el.getAttribute('Target')]));
  const date1904 = ['1', 'true'].includes(workbook.getElementsByTagNameNS('*', 'workbookPr')[0]?.getAttribute('date1904'));
  const sheets = [];
  for (const sheet of workbook.getElementsByTagNameNS('*', 'sheet')) {
    const path = targets.get([...sheet.attributes].find(attr => attr.localName === 'id')?.value);
    if (!path) continue;
    const name = new URL(path, 'https://workbook.invalid/xl/').pathname.slice(1);
    const source = await xml(name);
    sheets.push([...source.getElementsByTagNameNS('*', 'row')].map(row => {
      const values = [];
      for (const cell of row.getElementsByTagNameNS('*', 'c')) {
        const column = cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
        const index = column ? [...column].reduce((n, char) => n * 26 + char.charCodeAt(0) - 64, 0) - 1 : values.length;
        const type = cell.getAttribute('t');
        const raw = cell.getElementsByTagNameNS('*', 'v')[0]?.textContent;
        values[index] = type === 's' ? strings[Number(raw)] ?? ''
          : type === 'inlineStr' ? textOf(cell)
          : ['str', 'd'].includes(type) ? raw ?? ''
          : raw && (!type || type === 'n') ? Number(raw) : '';
      }
      return values;
    }));
  }
  return { sheets, date1904 };
}
function textOf(node) {
  return [...node.getElementsByTagNameNS('*', 't')].map(el => el.textContent).join('');
}
