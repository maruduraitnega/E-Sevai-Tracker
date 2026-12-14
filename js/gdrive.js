(function (ES) {
  const LAST_SYNC_KEY = 'esevai_drive_last_sync';

  function isValidScriptUrl(url) {
    if (!url) return false;
    const s = url.trim();
    return /^https:\/\/script\.google\.com\/macros\/s\/.+\/exec/i.test(s);
  }

  function isDriveConnected(scriptUrl) {
    return isValidScriptUrl(scriptUrl);
  }

  function getLastSyncTime() {
    return localStorage.getItem(LAST_SYNC_KEY) || null;
  }

  function setLastSyncTime(iso) {
    localStorage.setItem(LAST_SYNC_KEY, iso);
  }

  function clearLastSyncTime() {
    localStorage.removeItem(LAST_SYNC_KEY);
  }

  function stripInternalFlags(entries) {
    return (entries || []).map((item) => {
      const clean = { ...item };
      delete clean._dirty;
      return clean;
    });
  }

  async function downloadDriveData(scriptUrl, since = '') {
    if (!isValidScriptUrl(scriptUrl)) {
      throw new Error('Please paste a valid Google Apps Script Web App URL (.../exec).');
    }
    const base = scriptUrl.trim();
    const url = since ? `${base}${base.includes('?') ? '&' : '?'}since=${encodeURIComponent(since)}` : base;
    const res = await fetch(url, { method: 'GET' });
    if (!res.ok) {
      throw new Error(`Apps Script error (${res.status}). Check deployment access is set to "Anyone".`);
    }
    const data = await res.json();
    if (!data.ok) {
      throw new Error(data.error || 'Failed to read from Google Drive.');
    }
    const syncedAt = data.syncedAt || new Date().toISOString();
    setLastSyncTime(syncedAt);
    return {
      entries: Array.isArray(data.entries) ? data.entries : [],
      syncedAt
    };
  }

  async function uploadAndMergeDriveData(scriptUrl, entriesToPush, since = '') {
    if (!isValidScriptUrl(scriptUrl)) {
      throw new Error('Please paste a valid Google Apps Script Web App URL (.../exec).');
    }
    const payload = {
      entries: stripInternalFlags(entriesToPush),
      since: since || ''
    };
    // Use text/plain to avoid CORS preflight (OPTIONS) which Apps Script does not support
    const res = await fetch(scriptUrl.trim(), {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      throw new Error(`Apps Script sync failed (${res.status}). Check deployment access is set to "Anyone".`);
    }
    const data = await res.json();
    if (!data.ok) {
      throw new Error(data.error || 'Sync failed on Google Apps Script.');
    }
    const syncedAt = data.syncedAt || new Date().toISOString();
    setLastSyncTime(syncedAt);
    return {
      entries: Array.isArray(data.entries) ? data.entries : [],
      syncedAt
    };
  }

  ES.gdrive = {
    isValidScriptUrl,
    isDriveConnected,
    getLastSyncTime,
    clearLastSyncTime,
    downloadDriveData,
    uploadAndMergeDriveData
  };
})(window.ESevai = window.ESevai || {});
