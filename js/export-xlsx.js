(function (ES) {
  // Lightweight, zero-dependency XLSX (OpenXML) generator using uncompressed ZIP (Store method)
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function u16(v) {
    return [v & 0xff, (v >>> 8) & 0xff];
  }

  function u32(v) {
    return [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
  }

  function createZipBlob(files) {
    const enc = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const file of files) {
      const nameBytes = enc.encode(file.name);
      const dataBytes = typeof file.content === 'string' ? enc.encode(file.content) : file.content;
      const crc = crc32(dataBytes);
      const size = dataBytes.length;

      const localHeader = new Uint8Array([
        0x50, 0x4b, 0x03, 0x04,
        ...u16(20), ...u16(0x0800), ...u16(0),
        ...u16(0), ...u16(0),
        ...u32(crc), ...u32(size), ...u32(size),
        ...u16(nameBytes.length), ...u16(0)
      ]);
      localParts.push(localHeader, nameBytes, dataBytes);

      const centralHeader = new Uint8Array([
        0x50, 0x4b, 0x01, 0x02,
        ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0),
        ...u16(0), ...u16(0),
        ...u32(crc), ...u32(size), ...u32(size),
        ...u16(nameBytes.length), ...u16(0), ...u16(0),
        ...u16(0), ...u16(0), ...u32(0), ...u32(offset)
      ]);
      centralParts.push(centralHeader, nameBytes);

      offset += localHeader.length + nameBytes.length + dataBytes.length;
    }

    const centralSize = centralParts.reduce((s, a) => s + a.length, 0);
    const eocd = new Uint8Array([
      0x50, 0x4b, 0x05, 0x06,
      ...u16(0), ...u16(0),
      ...u16(files.length), ...u16(files.length),
      ...u32(centralSize), ...u32(offset),
      ...u16(0)
    ]);

    return new Blob([...localParts, ...centralParts, eocd], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
  }

  function xmlEscape(val) {
    return String(val ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&apos;');
  }

  function colLetter(idx) {
    let s = '';
    let n = idx + 1;
    while (n > 0) {
      const r = (n - 1) % 26;
      s = String.fromCharCode(65 + r) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function buildSheetXml(entries, formatDisplayDate) {
    const headers = [
      'Sl. No.',
      'Date',
      'Customer Name',
      'Mobile Number',
      'Address & Village',
      'Application Fee',
      'Other Charges - Print',
      'Other Charges - Xerox',
      'Total Fee',
      'Service / Application Details',
      'Application Number',
      'Certificate / Document Received?',
      'Customer Signature',
      'Remarks 1',
      'Remarks 2',
      'Device Name'
    ];

    const rowsXml = [];
    // Header row
    const headerCells = headers
      .map((h, c) => `<c r="${colLetter(c)}1" t="inlineStr"><is><t>${xmlEscape(h)}</t></is></c>`)
      .join('');
    rowsXml.push(`<row r="1">${headerCells}</row>`);

    entries.forEach((e, idx) => {
      const rNum = idx + 2;
      const vals = [
        { v: Number(e.slNo) || 0, num: true },
        { v: formatDisplayDate(e.date), num: false },
        { v: e.customerName || '', num: false },
        { v: e.mobileNumber || '', num: false },
        { v: e.addressVillage || '', num: false },
        { v: Number(e.appFee) || 0, num: true },
        { v: Number(e.printFee) || 0, num: true },
        { v: Number(e.xeroxFee) || 0, num: true },
        { v: Number(e.totalFee) || 0, num: true },
        { v: e.serviceDetails || '', num: false },
        { v: e.applicationNumber || '', num: false },
        { v: e.docReceived || 'Pending', num: false },
        { v: e.signature && e.signature.startsWith('data:image') ? 'Digital Signature' : e.signature || 'Manual Sign', num: false },
        { v: e.remarks || '', num: false },
        { v: e.remarksDetail || '', num: false },
        { v: e.deviceName || '', num: false }
      ];

      const cells = vals
        .map((cell, c) => {
          const ref = `${colLetter(c)}${rNum}`;
          if (cell.num) {
            return `<c r="${ref}"><v>${cell.v}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(cell.v)}</t></is></c>`;
        })
        .join('');
      rowsXml.push(`<row r="${rNum}">${cells}</row>`);
    });

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowsXml.join('')}</sheetData>
</worksheet>`;
  }

  function exportEntriesToXLSX(entries, formatDisplayDate) {
    const files = [
      {
        name: '[Content_Types].xml',
        content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`
      },
      {
        name: '_rels/.rels',
        content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
      },
      {
        name: 'xl/workbook.xml',
        content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Customer Visit Register" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`
      },
      {
        name: 'xl/worksheets/sheet1.xml',
        content: buildSheetXml(entries, formatDisplayDate)
      }
    ];

    return createZipBlob(files);
  }

  ES.xlsx = { exportEntriesToXLSX };
})(window.ESevai = window.ESevai || {});
