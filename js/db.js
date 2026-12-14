(function (ES) {
  const DB_NAME = 'esevai_tracker_db';
  const DB_VERSION = 1;
  const STORE_NAME = 'entries';
  const SETTINGS_KEY = 'esevai_settings_v1';

  function detectDefaultDeviceName() {
    const ua = navigator.userAgent || '';
    if (/android/i.test(ua)) return 'Android Mobile';
    if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS Device';
    if (/Windows/i.test(ua)) return 'Windows PC';
    if (/Mac/i.test(ua)) return 'Mac Desktop';
    return 'My Device';
  }

  const DEFAULT_SETTINGS = {
    centreName: 'E-SEVAI MAIYAM',
    centreCode: 'TNEFATPR617-01',
    deviceName: detectDefaultDeviceName(),
    appsScriptUrl: '',
    autoSync: true,
    language: 'en',
    whatsappTemplate:
      'Vanakkam {name}, your E-Sevai application ({service}, App No: {appNo}) status is: {status}. Total Fee: ₹{totalFee}. {remarks} - {centre}'
  };

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('date', 'date', { unique: false });
          store.createIndex('slNo', 'slNo', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function genId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  async function getAllEntries() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (req.result || []).filter((r) => !r._deleted);
        rows.sort((a, b) => (b.slNo || 0) - (a.slNo || 0) || (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        resolve(rows);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function getAllEntriesRaw() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveEntry(entry) {
    const db = await openDB();
    const now = new Date().toISOString();
    const record = {
      ...entry,
      id: entry.id || genId(),
      appFee: Number(entry.appFee) || 0,
      printFee: Number(entry.printFee) || 0,
      xeroxFee: Number(entry.xeroxFee) || 0,
      totalFee: (Number(entry.appFee) || 0) + (Number(entry.printFee) || 0) + (Number(entry.xeroxFee) || 0),
      updatedAt: now,
      createdAt: entry.createdAt || now,
      _dirty: true
    };
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function bulkPutEntries(entries, markDirty = false) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      entries.forEach((item) => {
        const rec = markDirty ? { ...item, _dirty: true } : { ...item };
        if (!markDirty) delete rec._dirty;
        store.put(rec);
      });
      tx.oncomplete = () => resolve(entries.length);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getDirtyEntriesRaw() {
    const all = await getAllEntriesRaw();
    return all.filter((r) => r._dirty === true);
  }

  async function applySyncedChanges(pushedIds, remoteUpdates) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);

      const getAllReq = store.getAll();
      getAllReq.onsuccess = () => {
        const map = new Map();
        for (const item of getAllReq.result || []) {
          map.set(item.id, item);
        }

        // Clear _dirty on entries we just pushed (unless modified again during flight)
        for (const id of pushedIds || []) {
          const local = map.get(id);
          if (local && local._dirty) {
            const clean = { ...local };
            delete clean._dirty;
            store.put(clean);
            map.set(id, clean);
          }
        }

        // Apply remote updates only if remote updatedAt >= local updatedAt
        let changed = false;
        for (const rem of remoteUpdates || []) {
          if (!rem || !rem.id) continue;
          const local = map.get(rem.id);
          if (!local || (rem.updatedAt || '') >= (local.updatedAt || '')) {
            const cleanRem = { ...rem };
            delete cleanRem._dirty;
            store.put(cleanRem);
            changed = true;
          }
        }
        tx._hasChanges = changed;
      };
      tx.oncomplete = () => resolve(Boolean(tx._hasChanges));
      tx.onerror = () => reject(tx.error);
    });
  }

  async function deleteEntry(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const existing = getReq.result;
        if (existing) {
          existing._deleted = true;
          existing._dirty = true;
          existing.updatedAt = new Date().toISOString();
          store.put(existing);
        }
      };
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function clearAllEntries() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  function getSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : { ...DEFAULT_SETTINGS };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  function saveSettings(settings) {
    const merged = { ...DEFAULT_SETTINGS, ...settings };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
    return merged;
  }

  function normalizeDateToISO(input) {
    if (!input) return new Date().toISOString().slice(0, 10);
    const str = String(input).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
    const m = str.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
    if (m) {
      const day = m[1].padStart(2, '0');
      const month = m[2].padStart(2, '0');
      const year = m[3].length === 2 ? `20${m[3]}` : m[3];
      return `${year}-${month}-${day}`;
    }
    return new Date().toISOString().slice(0, 10);
  }

  function formatDisplayDate(isoDate) {
    if (!isoDate) return '';
    const m = String(isoDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : isoDate;
  }

  function parseCurrency(val) {
    if (typeof val === 'number') return val;
    if (!val) return 0;
    const cleaned = String(val).replace(/[₹,*\s]/g, '');
    const num = parseFloat(cleaned);
    return Number.isFinite(num) ? num : 0;
  }

  function parseCSVText(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const next = text[i + 1];
      if (inQuotes) {
        if (ch === '"' && next === '"') {
          field += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field.trim());
      rows.push(row);
    }
    return rows;
  }

  function mapCSVRowsToEntries(rows) {
    const headerIdx = rows.findIndex((r) => r.some((c) => /customer\s*name/i.test(c)));
    const startIdx = headerIdx >= 0 ? headerIdx + 1 : 0;
    const entries = [];
    const now = new Date().toISOString();

    for (let i = startIdx; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.length < 4) continue;
      const customerName = (r[2] || '').trim();
      const mobileNumber = (r[3] || '').trim();
      if (!customerName && !mobileNumber) continue;

      const appFee = parseCurrency(r[5]);
      const printFee = parseCurrency(r[6]);
      const xeroxFee = parseCurrency(r[7]);
      const statusRaw = (r[11] || 'Pending').trim();
      const docReceived = /^(yes|no|pending)$/i.test(statusRaw)
        ? statusRaw[0].toUpperCase() + statusRaw.slice(1).toLowerCase()
        : 'Pending';

      entries.push({
        id: genId(),
        slNo: parseInt(r[0], 10) || entries.length + 1,
        date: normalizeDateToISO(r[1]),
        customerName,
        mobileNumber,
        addressVillage: (r[4] || '').trim(),
        appFee,
        printFee,
        xeroxFee,
        totalFee: appFee + printFee + xeroxFee,
        serviceDetails: (r[9] || '').trim(),
        applicationNumber: (r[10] || '').trim(),
        docReceived,
        signature: (r[12] || 'Manual Sign').trim(),
        remarks: (r[13] || '').trim(),
        remarksDetail: (r[14] || '').trim(),
        createdAt: now,
        updatedAt: now
      });
    }
    return entries;
  }

  function exportEntriesToCSV(entries) {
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
      'Remarks',
      'Remarks 1',
      'Device Name'
    ];

    const escape = (v) => {
      const s = String(v ?? '');
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    const sorted = [...entries].sort((a, b) => (a.slNo || 0) - (b.slNo || 0));
    const lines = [headers.map(escape).join(',')];

    for (const e of sorted) {
      lines.push(
        [
          e.slNo,
          formatDisplayDate(e.date),
          e.customerName,
          e.mobileNumber,
          e.addressVillage,
          e.appFee,
          e.printFee,
          e.xeroxFee,
          e.totalFee,
          e.serviceDetails,
          e.applicationNumber,
          e.docReceived,
          e.signature && e.signature.startsWith('data:image') ? 'Digital Signature' : e.signature || 'Manual Sign',
          e.remarks,
          e.remarksDetail,
          e.deviceName || ''
        ]
          .map(escape)
          .join(',')
      );
    }
    return '\uFEFF' + lines.join('\r\n');
  }

  function getSampleEntries() {
    const now = new Date().toISOString();
    return [
      {
        id: genId(),
        slNo: 1,
        date: '2026-08-07',
        customerName: 'VELISAMY C',
        mobileNumber: '9524315420',
        addressVillage: 'PUDHUVALASU, KUPPICHIPALAYAM',
        appFee: 0,
        printFee: 0,
        xeroxFee: 0,
        totalFee: 0,
        serviceDetails: 'OAP - INDRA GANDHI',
        applicationNumber: 'TN-9020260807626',
        docReceived: 'No',
        signature: 'Manual Sign',
        remarks: 'REJECTION',
        remarksDetail: 'Applicant having 50 cents of land, wife receiving KMUT benefit.',
        createdAt: now,
        updatedAt: now
      },
      {
        id: genId(),
        slNo: 2,
        date: '2026-08-12',
        customerName: 'PALANIYAPPAN',
        mobileNumber: '9976662763',
        addressVillage: 'KALIVALASU, MARUDURAI',
        appFee: 60,
        printFee: 220,
        xeroxFee: 0,
        totalFee: 280,
        serviceDetails: 'TNEB - METER SHIFTING + TNEB METER SHIFTING FEE',
        applicationNumber: 'TNEB-200030800826429',
        docReceived: 'Pending',
        signature: 'Manual Sign',
        remarks: '',
        remarksDetail: '',
        createdAt: now,
        updatedAt: now
      },
      {
        id: genId(),
        slNo: 3,
        date: '2026-08-13',
        customerName: 'K JAGADEESH',
        mobileNumber: '9790130345 / 9043729866',
        addressVillage: 'MUTHUR MAIN ROAD, VELLAKOVIL',
        appFee: 60,
        printFee: 10,
        xeroxFee: 0,
        totalFee: 70,
        serviceDetails: 'TAMIL NILAM - SUB DIV PATTA TRANSFER + EC DOWNLOAD',
        applicationNumber: '2026/0105/32/036246',
        docReceived: 'Yes',
        signature: 'Manual Sign',
        remarks: 'ARAVINTH',
        remarksDetail: '',
        createdAt: now,
        updatedAt: now
      },
      {
        id: genId(),
        slNo: 4,
        date: '2026-08-14',
        customerName: 'KATHIRVEL P',
        mobileNumber: '6382046696',
        addressVillage: 'METTUKADAI, PARAYAKATTUVALASU, MARUDURAI',
        appFee: 120,
        printFee: 320,
        xeroxFee: 100,
        totalFee: 540,
        serviceDetails: 'TAMIL NILAM - PATTA CITTA RSR + TNEB BILL + NAME TRANSFER',
        applicationNumber: '03080005416, 200030800826435',
        docReceived: 'Yes',
        signature: 'Manual Sign',
        remarks: '',
        remarksDetail: '',
        createdAt: now,
        updatedAt: now
      },
      {
        id: genId(),
        slNo: 5,
        date: '2026-08-18',
        customerName: 'SIVAKUMAR',
        mobileNumber: '9698573566',
        addressVillage: 'NEELIKARADU, RAYAPALAYAMPUDUR, SURIYAMPALAYAM',
        appFee: 60,
        printFee: 50,
        xeroxFee: 100,
        totalFee: 210,
        serviceDetails: 'REV - INCOME CERT APPLY + PHOTO EDIT + JX',
        applicationNumber: 'TN-42026081812535',
        docReceived: 'Yes',
        signature: 'Manual Sign',
        remarks: '',
        remarksDetail: '',
        createdAt: now,
        updatedAt: now
      }
    ];
  }

  ES.db = {
    DEFAULT_SETTINGS,
    getAllEntries,
    getAllEntriesRaw,
    getDirtyEntriesRaw,
    applySyncedChanges,
    saveEntry,
    bulkPutEntries,
    deleteEntry,
    clearAllEntries,
    getSettings,
    saveSettings,
    normalizeDateToISO,
    formatDisplayDate,
    parseCSVText,
    mapCSVRowsToEntries,
    exportEntriesToCSV,
    getSampleEntries
  };
})(window.ESevai = window.ESevai || {});
