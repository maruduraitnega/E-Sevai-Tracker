const FILE_NAME = 'TNGEA_ESevai_Register.json';

function getOrCreateDataFile() {
  const files = DriveApp.getFilesByName(FILE_NAME);
  if (files.hasNext()) {
    return files.next();
  }
  return DriveApp.createFile(FILE_NAME, JSON.stringify({ entries: [] }), MimeType.PLAIN_TEXT);
}

function readEntries(file) {
  try {
    const raw = file.getBlob().getDataAsString();
    const parsed = JSON.parse(raw || '{}');
    return Array.isArray(parsed) ? parsed : (parsed.entries || []);
  } catch (err) {
    return [];
  }
}

function mergeEntries(remoteList, incomingList) {
  const map = {};
  (remoteList || []).forEach(function (item) {
    if (item && item.id) map[item.id] = item;
  });
  (incomingList || []).forEach(function (item) {
    if (!item || !item.id) return;
    const existing = map[item.id];
    // Latest updatedAt timestamp always wins
    if (!existing || (item.updatedAt || '') >= (existing.updatedAt || '')) {
      map[item.id] = item;
    }
  });
  return Object.keys(map).map(function (k) { return map[k]; });
}

function filterSince(entries, since) {
  if (!since) return entries;
  return entries.filter(function (item) {
    return (item.updatedAt || '') > since;
  });
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  try {
    const since = (e && e.parameter && e.parameter.since) ? String(e.parameter.since) : '';
    const file = getOrCreateDataFile();
    const entries = readEntries(file);
    return jsonResponse({
      ok: true,
      entries: filterSince(entries, since),
      totalCount: entries.length,
      syncedAt: new Date().toISOString()
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const payload = JSON.parse((e.postData && e.postData.contents) || '{}');
    const since = payload.since ? String(payload.since) : '';
    const file = getOrCreateDataFile();
    const remoteEntries = readEntries(file);
    const incomingEntries = Array.isArray(payload.entries) ? payload.entries : [];
    const merged = mergeEntries(remoteEntries, incomingEntries);
    const syncedAt = new Date().toISOString();

    if (incomingEntries.length > 0) {
      file.setContent(JSON.stringify({
        app: 'TNGEA_ESevai_Tracker',
        syncedAt: syncedAt,
        entries: merged
      }));
    }

    return jsonResponse({
      ok: true,
      entries: filterSince(merged, since),
      totalCount: merged.length,
      syncedAt: syncedAt
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message });
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}
