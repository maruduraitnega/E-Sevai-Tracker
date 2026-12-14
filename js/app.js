(function (ES) {
  const {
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
    formatDisplayDate,
    parseCSVText,
    mapCSVRowsToEntries,
    exportEntriesToCSV,
    getSampleEntries
  } = ES.db;

  const {
    isValidScriptUrl,
    isDriveConnected,
    getLastSyncTime,
    clearLastSyncTime,
    downloadDriveData,
    uploadAndMergeDriveData
  } = ES.gdrive;

  const {
    extractPhoneNumbers,
    buildWhatsAppMessage,
    getWhatsAppUrl,
    getTelUrl
  } = ES.contact;

  const { exportEntriesToXLSX } = ES.xlsx;
  const SignaturePad = ES.SignaturePad;

  const PAGE_SIZE = 25;

  const I18N = {
    en: {
      nav_register: 'Register',
      nav_dashboard: 'Dashboard',
      nav_sync: 'Drive & Backup',
      nav_settings: 'Settings',
      install_app: 'Install App',
      kpi_total_entries: 'Total Entries',
      kpi_pending: 'Pending',
      kpi_received: 'Received (Yes)',
      kpi_rejected: 'Rejected / No',
      kpi_total_fee: 'Total Collection'
    },
    ta: {
      nav_register: 'பதிவேடு',
      nav_dashboard: 'புள்ளிவிவரம்',
      nav_sync: 'டிரைவ் & காப்பு',
      nav_settings: 'அமைப்புகள்',
      install_app: 'செயலி நிறுவு',
      kpi_total_entries: 'மொத்த பதிவுகள்',
      kpi_pending: 'நிலுவையில்',
      kpi_received: 'பெறப்பட்டது',
      kpi_rejected: 'நிராகரிப்பு',
      kpi_total_fee: 'மொத்த வசூல்'
    }
  };

  const state = {
    entries: [],
    filtered: [],
    filterStatus: 'ALL',
    searchQuery: '',
    dateFrom: '',
    dateTo: '',
    villageFilter: '',
    serviceFilter: '',
    remarksFilter: '',
    filterField: '',
    filterValue: '',
    sortBy: 'slNo',
    sortDir: 'desc',
    page: 1,
    settings: getSettings(),
    deferredPrompt: null,
    sigPad: null
  };

  const $ = (id) => document.getElementById(id);

  function showToast(msg) {
    const toast = $('toast');
    toast.textContent = msg;
    toast.classList.remove('hidden');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => toast.classList.add('hidden'), 3200);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  function formatINR(num) {
    return '₹' + Number(num || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  function applyLanguage() {
    const lang = state.settings.language || 'en';
    const dict = I18N[lang] || I18N.en;
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (dict[key]) el.textContent = dict[key];
    });
  }

  function applyCentreBranding() {
    const { centreName, centreCode, deviceName } = state.settings;
    $('headerCentreTitle').textContent = `${centreName} - ${centreCode}`;
    $('headerSubtitle').textContent = `Customer Visit & Service Register • Device: ${deviceName || 'My Device'}`;
    $('sidebarCentreName').textContent = centreName;
    $('sidebarCentreCode').textContent = centreCode;
    $('topbarDeviceLabel').textContent = deviceName || 'My Device';
  }

  function updateSyncStatusUI(mode, customText) {
    const pill = $('topbarSyncPill');
    const label = $('topbarSyncLabel');
    const sideCard = $('sidebarSyncStatus');
    const online = navigator.onLine;

    let dotClass = 'dot-local';
    let text = customText || (online ? 'Saved Locally' : 'Offline Mode');

    if (!online && mode !== 'syncing') {
      dotClass = 'dot-offline';
      text = 'Offline (Local Saved)';
    } else if (mode === 'synced') {
      dotClass = 'dot-synced';
      text = customText || 'Synced with Drive';
    } else if (mode === 'syncing') {
      dotClass = 'dot-syncing';
      text = customText || 'Syncing...';
    }

    pill.querySelector('.status-dot').className = `status-dot ${dotClass}`;
    label.textContent = text;
    sideCard.querySelector('.status-dot').className = `status-dot ${dotClass}`;
    sideCard.querySelector('.status-text').textContent = text;

    const connected = isDriveConnected(state.settings.appsScriptUrl);
    $('driveConnectionBadge').textContent = connected ? 'Connected' : 'Not Connected';
    $('driveConnectionBadge').className = `badge ${connected ? 'badge-yes' : ''}`;
    $('driveUserInfo').classList.toggle('hidden', !connected);
    $('driveSignInBtn').classList.toggle('hidden', connected);
    $('driveSyncNowBtn').classList.toggle('hidden', !connected);
    $('drivePullBtn').classList.toggle('hidden', !connected);
    $('driveSignOutBtn').classList.toggle('hidden', !connected);

    const last = getLastSyncTime();
    $('driveLastSync').textContent = last ? `Last synced: ${new Date(last).toLocaleString()}` : 'Last synced: Never';
  }

  function switchView(viewName) {
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    $(`view-${viewName}`).classList.add('active');

    document.querySelectorAll('.nav-item, .bottom-nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });

    if (viewName === 'dashboard') renderDashboard();
  }

  function switchRemarksTab(tabNum) {
    document.querySelectorAll('.remarks-tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.remarksTab === String(tabNum));
    });
    $('remarksPanel1').classList.toggle('hidden', String(tabNum) !== '1');
    $('remarksPanel2').classList.toggle('hidden', String(tabNum) !== '2');
  }

  function populateFilterDropdowns() {
    const villages = [...new Set(state.entries.map((e) => (e.addressVillage || '').trim()).filter(Boolean))].sort();
    const services = [
      ...new Set(state.entries.map((e) => (e.serviceDetails || '').split('+')[0].trim()).filter(Boolean))
    ].sort();
    const remarksTags = [...new Set(state.entries.map((e) => (e.remarks || '').trim()).filter(Boolean))].sort();

    const fillSelect = (el, defaultLabel, items, currentVal, extraOptions = '') => {
      el.innerHTML =
        `<option value="">${defaultLabel}</option>` +
        extraOptions +
        items.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join('');
      el.value = currentVal;
    };

    fillSelect($('villageFilterSelect'), 'All Villages', villages, state.villageFilter);
    fillSelect($('serviceFilterSelect'), 'All Services', services, state.serviceFilter);
    fillSelect(
      $('remarksFilterSelect'),
      'All Remarks',
      remarksTags,
      state.remarksFilter,
      '<option value="__HAS__">Has Any Remarks</option>'
    );
  }

  function hasActiveFilters() {
    return Boolean(
      state.searchQuery ||
        state.filterStatus !== 'ALL' ||
        state.dateFrom ||
        state.dateTo ||
        state.villageFilter ||
        state.serviceFilter ||
        state.remarksFilter ||
        (state.filterField && state.filterValue)
    );
  }

  function applyFiltersAndSort() {
    const q = state.searchQuery.trim().toLowerCase();
    const status = state.filterStatus;
    const fField = state.filterField;
    const fVal = state.filterValue.trim().toLowerCase();

    state.filtered = state.entries.filter((e) => {
      if (status !== 'ALL' && (e.docReceived || 'Pending') !== status) return false;
      if (state.dateFrom && (e.date || '') < state.dateFrom) return false;
      if (state.dateTo && (e.date || '') > state.dateTo) return false;
      if (state.villageFilter && (e.addressVillage || '').trim() !== state.villageFilter) return false;
      if (state.serviceFilter && !(e.serviceDetails || '').toUpperCase().includes(state.serviceFilter.toUpperCase())) {
        return false;
      }
      if (state.remarksFilter === '__HAS__') {
        if (!(e.remarks || '').trim() && !(e.remarksDetail || '').trim()) return false;
      } else if (state.remarksFilter && (e.remarks || '').trim() !== state.remarksFilter) {
        return false;
      }
      if (fField && fVal) {
        if (fField === 'feeMin') {
          if ((Number(e.totalFee) || 0) < (parseFloat(fVal) || 0)) return false;
        } else if (fField === 'feeMax') {
          if ((Number(e.totalFee) || 0) > (parseFloat(fVal) || 0)) return false;
        } else {
          const cellVal = String(e[fField] ?? '').toLowerCase();
          if (!cellVal.includes(fVal)) return false;
        }
      }
      if (!q) return true;
      const hay = [
        e.slNo,
        e.customerName,
        e.mobileNumber,
        e.addressVillage,
        e.serviceDetails,
        e.applicationNumber,
        e.remarks,
        e.remarksDetail
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });

    // Sort
    const dir = state.sortDir === 'asc' ? 1 : -1;
    const key = state.sortBy;
    state.filtered.sort((a, b) => {
      if (key === 'slNo' || key === 'totalFee') {
        return ((Number(a[key]) || 0) - (Number(b[key]) || 0)) * dir;
      }
      const va = String(a[key] ?? '').toLowerCase();
      const vb = String(b[key] ?? '').toLowerCase();
      return va.localeCompare(vb) * dir;
    });

    $('resetFiltersBtn').classList.toggle('hidden', !hasActiveFilters());
    $('sortBySelect').value = state.sortBy;
    $('sortDirBtn').textContent = state.sortDir === 'asc' ? '↑ Asc' : '↓ Desc';

    const maxPage = Math.max(1, Math.ceil(state.filtered.length / PAGE_SIZE));
    if (state.page > maxPage) state.page = maxPage;
    renderRegister();
  }

  function statusBadgeHtml(status) {
    if (status === 'Yes') return '<span class="badge badge-yes">Yes</span>';
    if (status === 'No') return '<span class="badge badge-no">No</span>';
    return '<span class="badge badge-pending">Pending</span>';
  }

  function renderRegister() {
    const total = state.entries.length;
    let pending = 0;
    let yes = 0;
    let no = 0;
    let feeSum = 0;
    for (const e of state.entries) {
      if (e.docReceived === 'Yes') yes++;
      else if (e.docReceived === 'No') no++;
      else pending++;
      feeSum += Number(e.totalFee) || 0;
    }
    $('kpiTotalCount').textContent = total;
    $('kpiPendingCount').textContent = pending;
    $('kpiYesCount').textContent = yes;
    $('kpiNoCount').textContent = no;
    $('kpiTotalFee').textContent = formatINR(feeSum);

    const villages = [...new Set(state.entries.map((e) => e.addressVillage).filter(Boolean))].slice(0, 80);
    $('villageSuggestions').innerHTML = villages.map((v) => `<option value="${escapeHtml(v)}"></option>`).join('');

    const start = (state.page - 1) * PAGE_SIZE;
    const pageItems = state.filtered.slice(start, start + PAGE_SIZE);

    const empty = $('emptyState');
    const tbody = $('registerTableBody');
    const cards = $('registerCardsContainer');

    if (state.filtered.length === 0) {
      empty.classList.remove('hidden');
      tbody.innerHTML = '';
      cards.innerHTML = '';
      $('paginationBar').classList.add('hidden');
      return;
    }

    empty.classList.add('hidden');
    $('paginationBar').classList.remove('hidden');

    tbody.innerHTML = pageItems
      .map((e) => {
        const phones = extractPhoneNumbers(e.mobileNumber);
        const hasPhone = phones.length > 0;
        const r1 = (e.remarks || '').trim();
        const r2 = (e.remarksDetail || '').trim();
        return `
          <tr data-id="${e.id}" title="Double-click to edit">
            <td><strong>#${e.slNo}</strong></td>
            <td>${escapeHtml(formatDisplayDate(e.date))}</td>
            <td>
              <div class="cell-main">${escapeHtml(e.customerName)}</div>
              <div class="cell-sub">${escapeHtml(e.addressVillage || '-')}</div>
            </td>
            <td>${escapeHtml(e.mobileNumber)}</td>
            <td class="service-cell">
              <div class="cell-main">${escapeHtml(e.serviceDetails)}</div>
            </td>
            <td><span class="appno-code" title="${escapeHtml(e.applicationNumber)}">${escapeHtml(e.applicationNumber || '-')}</span></td>
            <td class="num-col"><strong>${formatINR(e.totalFee)}</strong></td>
            <td>${statusBadgeHtml(e.docReceived)}</td>
            <td class="service-cell">
              ${r1 ? `<div class="cell-main">${escapeHtml(r1)}</div>` : ''}
              ${r2 ? `<div class="cell-sub" title="${escapeHtml(r2)}">${escapeHtml(r2.slice(0, 55))}${r2.length > 55 ? '…' : ''}</div>` : ''}
              ${!r1 && !r2 ? '<span class="cell-sub">-</span>' : ''}
            </td>
            <td>
              <div class="row-actions">
                ${hasPhone ? `<button class="action-chip action-call" data-action="call" data-id="${e.id}" title="Call Customer">📞</button>` : ''}
                ${hasPhone ? `<button class="action-chip action-wa" data-action="wa" data-id="${e.id}" title="Send WhatsApp">💬</button>` : ''}
                <button class="action-chip action-view" data-action="view" data-id="${e.id}" title="View / Receipt">👁️</button>
                <button class="action-chip action-view" data-action="edit" data-id="${e.id}" title="Edit Entry">✏️ Edit</button>
                <button class="action-chip action-delete" data-action="delete" data-id="${e.id}" title="Delete Entry">🗑️</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');

    cards.innerHTML = pageItems
      .map((e) => {
        const phones = extractPhoneNumbers(e.mobileNumber);
        const hasPhone = phones.length > 0;
        const r1 = (e.remarks || '').trim();
        const r2 = (e.remarksDetail || '').trim();
        return `
          <article class="entry-card" data-id="${e.id}">
            <div class="entry-card-top">
              <div>
                <div class="entry-card-title">#${e.slNo} • ${escapeHtml(e.customerName)}</div>
                <div class="entry-card-meta">${escapeHtml(formatDisplayDate(e.date))} • ${escapeHtml(e.addressVillage || 'No address')}</div>
              </div>
              ${statusBadgeHtml(e.docReceived)}
            </div>
            <div class="entry-card-service">
              <div><strong>${escapeHtml(e.serviceDetails)}</strong></div>
              ${e.applicationNumber ? `<div class="cell-sub">App No: ${escapeHtml(e.applicationNumber)}</div>` : ''}
              ${r1 || r2 ? `<div class="cell-sub" style="margin-top:4px;">📝 ${escapeHtml([r1, r2].filter(Boolean).join(' — '))}</div>` : ''}
            </div>
            <div class="entry-card-row">
              <span>📱 ${escapeHtml(e.mobileNumber || '-')}</span>
              <strong>${formatINR(e.totalFee)}</strong>
            </div>
            <div class="entry-card-actions">
              <button class="action-chip action-call" data-action="call" data-id="${e.id}" ${hasPhone ? '' : 'disabled'}>📞 Call</button>
              <button class="action-chip action-wa" data-action="wa" data-id="${e.id}" ${hasPhone ? '' : 'disabled'}>💬 WhatsApp</button>
              <button class="action-chip action-view" data-action="view" data-id="${e.id}">👁️</button>
              <button class="action-chip action-view" data-action="edit" data-id="${e.id}">✏️ Edit</button>
              <button class="action-chip action-delete" data-action="delete" data-id="${e.id}" title="Delete">🗑️</button>
            </div>
          </article>
        `;
      })
      .join('');

    const end = Math.min(start + PAGE_SIZE, state.filtered.length);
    $('paginationInfo').textContent = `Showing ${start + 1}–${end} of ${state.filtered.length} entries`;
    $('prevPageBtn').disabled = state.page <= 1;
    $('nextPageBtn').disabled = end >= state.filtered.length;
  }

  function renderDashboard() {
    const todayISO = new Date().toISOString().slice(0, 10);
    $('dashTodayDate').textContent = formatDisplayDate(todayISO);

    let todayCount = 0;
    let todayFee = 0;
    let pending = 0;
    let appSum = 0;
    let printSum = 0;
    let xeroxSum = 0;
    const serviceCounts = {};
    const villageCounts = {};

    for (const e of state.entries) {
      if (e.date === todayISO) {
        todayCount++;
        todayFee += Number(e.totalFee) || 0;
      }
      if ((e.docReceived || 'Pending') === 'Pending') pending++;
      appSum += Number(e.appFee) || 0;
      printSum += Number(e.printFee) || 0;
      xeroxSum += Number(e.xeroxFee) || 0;

      const svc = (e.serviceDetails || 'Other').split('+')[0].trim();
      serviceCounts[svc] = (serviceCounts[svc] || 0) + 1;

      const vil = (e.addressVillage || 'Unknown').split(',').pop().trim();
      if (vil) villageCounts[vil] = (villageCounts[vil] || 0) + 1;
    }

    $('dashTodayVisits').textContent = todayCount;
    $('dashTodayFee').textContent = formatINR(todayFee);
    $('dashPending').textContent = pending;
    $('dashAllRevenue').textContent = formatINR(appSum + printSum + xeroxSum);
    $('dashFeeBreakdown').textContent = `App: ${formatINR(appSum)} • Print: ${formatINR(printSum)} • Xerox: ${formatINR(xeroxSum)}`;

    const renderTop = (obj, containerId) => {
      const top = Object.entries(obj)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6);
      $(containerId).innerHTML = top.length
        ? top
            .map(
              ([k, v]) => `
          <div class="breakdown-item">
            <span>${escapeHtml(k)}</span>
            <strong>${v}</strong>
          </div>`
            )
            .join('')
        : '<p class="muted-text">No data yet</p>';
    };

    renderTop(serviceCounts, 'topServicesList');
    renderTop(villageCounts, 'topVillagesList');
  }

  function updateLiveTotalFee() {
    const total =
      (Number($('entryAppFee').value) || 0) +
      (Number($('entryPrintFee').value) || 0) +
      (Number($('entryXeroxFee').value) || 0);
    $('entryTotalFeeDisplay').textContent = formatINR(total);
  }

  function openEntryModal(entry = null) {
    const isEdit = Boolean(entry);
    $('entryModalTitle').textContent = isEdit ? `Edit Entry #${entry.slNo}` : 'New Customer Visit Entry';
    $('entryId').value = entry?.id || '';

    const nextSlNo =
      state.entries.reduce((max, item) => Math.max(max, Number(item.slNo) || 0), 0) + 1;

    $('entrySlNo').value = entry?.slNo ?? nextSlNo;
    $('entryDate').value = entry?.date || new Date().toISOString().slice(0, 10);
    $('entryName').value = entry?.customerName || '';
    $('entryMobile').value = entry?.mobileNumber || '';
    $('entryAddress').value = entry?.addressVillage || '';
    $('entryService').value = entry?.serviceDetails || '';
    $('entryAppNo').value = entry?.applicationNumber || '';
    $('entryDocReceived').value = entry?.docReceived || 'Pending';
    $('entryAppFee').value = entry?.appFee ?? 0;
    $('entryPrintFee').value = entry?.printFee ?? 0;
    $('entryXeroxFee').value = entry?.xeroxFee ?? 0;
    $('entryRemarks').value = entry?.remarks || '';
    $('entryRemarksDetail').value = entry?.remarksDetail || '';

    switchRemarksTab(1);
    updateLiveTotalFee();
    state.sigPad.load(entry?.signature || '');
    $('entryModal').classList.remove('hidden');
    setTimeout(() => $('entryName').focus(), 50);
  }

  function openDetailModal(entry) {
    const sigHtml =
      entry.signature && entry.signature.startsWith('data:image')
        ? `<img src="${entry.signature}" alt="Customer Signature" class="receipt-sig-img" />`
        : `<span>${escapeHtml(entry.signature || 'Manual Sign')}</span>`;

    $('detailModalBody').innerHTML = `
      <div class="receipt-box">
        <div style="text-align:center; padding-bottom:8px; border-bottom:2px solid var(--primary);">
          <strong>${escapeHtml(state.settings.centreName)} (${escapeHtml(state.settings.centreCode)})</strong>
          <div class="cell-sub">Customer Visit &amp; Service Receipt</div>
        </div>
        <div class="receipt-row"><span>Sl. No. / Date</span><strong>#${entry.slNo} • ${escapeHtml(formatDisplayDate(entry.date))}</strong></div>
        <div class="receipt-row"><span>Customer Name</span><strong>${escapeHtml(entry.customerName)}</strong></div>
        <div class="receipt-row"><span>Mobile</span><span>${escapeHtml(entry.mobileNumber)}</span></div>
        <div class="receipt-row"><span>Address / Village</span><span>${escapeHtml(entry.addressVillage || '-')}</span></div>
        <div class="receipt-row"><span>Service</span><strong>${escapeHtml(entry.serviceDetails)}</strong></div>
        <div class="receipt-row"><span>Application No.</span><code>${escapeHtml(entry.applicationNumber || '-')}</code></div>
        <div class="receipt-row"><span>Status</span>${statusBadgeHtml(entry.docReceived)}</div>
        <div class="receipt-row"><span>Fees (App / Print / Xerox)</span><span>${formatINR(entry.appFee)} / ${formatINR(entry.printFee)} / ${formatINR(entry.xeroxFee)}</span></div>
        <div class="receipt-row"><span>Total Paid</span><strong class="text-primary">${formatINR(entry.totalFee)}</strong></div>
        ${entry.remarks ? `<div class="receipt-row"><span>Remarks 1</span><span>${escapeHtml(entry.remarks)}</span></div>` : ''}
        ${entry.remarksDetail ? `<div class="receipt-row"><span>Remarks 2</span><span>${escapeHtml(entry.remarksDetail)}</span></div>` : ''}
        ${entry.deviceName ? `<div class="receipt-row"><span>Recorded By Device</span><span>${escapeHtml(entry.deviceName)}</span></div>` : ''}
        <div class="receipt-row"><span>Signature</span>${sigHtml}</div>
        <div style="margin-top:8px; display:flex; justify-content:flex-end;">
          <button type="button" class="btn btn-danger-ghost btn-xs" id="detailDeleteBtn">🗑️ Delete Entry</button>
        </div>
      </div>
    `;

    $('detailEditBtn').onclick = () => {
      $('detailModal').classList.add('hidden');
      openEntryModal(entry);
    };
    $('detailDeleteBtn').onclick = async () => {
      if (!confirm(`Delete entry #${entry.slNo} (${entry.customerName})?`)) return;
      await deleteEntry(entry.id);
      $('detailModal').classList.add('hidden');
      await reloadEntriesAndSync();
      showToast('Entry deleted');
    };

    $('detailModal').classList.remove('hidden');
  }

  function triggerDialer(telUrl) {
    const a = document.createElement('a');
    a.href = telUrl;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  function handleCallAction(entry) {
    const phones = extractPhoneNumbers(entry.mobileNumber);
    if (phones.length === 0) {
      showToast('No valid phone number found');
      return;
    }
    if (phones.length === 1) {
      triggerDialer(getTelUrl(phones[0].tel));
      return;
    }
    $('contactModalTitle').textContent = `Call ${entry.customerName}`;
    $('contactModalBody').innerHTML = `
      <p class="muted-text" style="margin-top:0;">Select a phone number to call:</p>
      <div class="contact-list">
        ${phones
          .map(
            (p, i) => `
          <div style="display:flex; gap:6px;">
            <a class="contact-option" href="${getTelUrl(p.tel)}" style="flex:1;">
              <span>📞 Number ${i + 1}: ${escapeHtml(p.display)}</span>
              <span>Call →</span>
            </a>
            <button type="button" class="btn btn-outline btn-sm copy-phone-btn" data-phone="${escapeHtml(p.display)}" title="Copy Number">📋</button>
          </div>`
          )
          .join('')}
      </div>
    `;
    $('contactModalBody').querySelectorAll('.copy-phone-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(btn.dataset.phone);
          showToast(`Copied: ${btn.dataset.phone}`);
        } catch {
          showToast(btn.dataset.phone);
        }
      });
    });
    $('contactModal').classList.remove('hidden');
  }

  async function handleDeleteAction(entry) {
    if (!confirm(`Delete entry #${entry.slNo} (${entry.customerName})?`)) return;
    await deleteEntry(entry.id);
    await reloadEntriesAndSync();
    showToast(`Deleted entry #${entry.slNo}`);
  }

  function handleWhatsAppAction(entry) {
    const phones = extractPhoneNumbers(entry.mobileNumber);
    if (phones.length === 0) {
      showToast('No valid mobile number for WhatsApp');
      return;
    }
    const defaultMsg = buildWhatsAppMessage(entry, state.settings);
    $('contactModalTitle').textContent = `WhatsApp ${entry.customerName}`;
    $('contactModalBody').innerHTML = `
      <div class="form-group">
        <label for="waMessageText">Message Preview</label>
        <textarea id="waMessageText" rows="4">${escapeHtml(defaultMsg)}</textarea>
      </div>
      <div class="contact-list" style="margin-top:12px;">
        ${phones
          .map(
            (p) => `
          <button type="button" class="contact-option wa-send-btn" data-wa="${p.wa}" style="cursor:pointer; width:100%;">
            <span>💬 Send to +91 ${escapeHtml(p.display)}</span>
            <span style="color:#15803d;">Open WhatsApp →</span>
          </button>`
          )
          .join('')}
      </div>
    `;

    $('contactModalBody')
      .querySelectorAll('.wa-send-btn')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const msg = $('waMessageText').value;
          const url = getWhatsAppUrl(btn.dataset.wa, msg);
          window.open(url, '_blank', 'noopener');
          $('contactModal').classList.add('hidden');
        });
      });

    $('contactModal').classList.remove('hidden');
  }

  function exportFilteredToCSV() {
    if (state.filtered.length === 0) {
      showToast('No entries to export');
      return;
    }
    const csv = exportEntriesToCSV(state.filtered);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadFile(`ESevai_Register_${stamp}.csv`, csv, 'text/csv;charset=utf-8;');
    showToast(`Exported ${state.filtered.length} entries to CSV!`);
  }

  function exportFilteredToXLSX() {
    if (state.filtered.length === 0) {
      showToast('No entries to export');
      return;
    }
    const blob = exportEntriesToXLSX(state.filtered, formatDisplayDate);
    const stamp = new Date().toISOString().slice(0, 10);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ESevai_Register_${stamp}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${state.filtered.length} entries to XLSX!`);
  }

  function exportFilteredToPDF() {
    if (state.filtered.length === 0) {
      showToast('No entries to export');
      return;
    }
    const totalSum = state.filtered.reduce((s, e) => s + (Number(e.totalFee) || 0), 0);
    const rowsHtml = state.filtered
      .map(
        (e) => `
      <tr>
        <td>${e.slNo}</td>
        <td>${escapeHtml(formatDisplayDate(e.date))}</td>
        <td>${escapeHtml(e.customerName)}</td>
        <td>${escapeHtml(e.mobileNumber)}</td>
        <td>${escapeHtml(e.addressVillage || '-')}</td>
        <td>${escapeHtml(e.serviceDetails)}</td>
        <td>${escapeHtml(e.applicationNumber || '-')}</td>
        <td class="num">${formatINR(e.totalFee)}</td>
        <td>${escapeHtml(e.docReceived || 'Pending')}</td>
        <td>${escapeHtml([e.remarks, e.remarksDetail].filter(Boolean).join(' | '))}</td>
      </tr>`
      )
      .join('');

    $('pdfReportContainer').innerHTML = `
      <div class="pdf-report-header">
        <div>
          <h2>${escapeHtml(state.settings.centreName)} - ${escapeHtml(state.settings.centreCode)}</h2>
          <div>Customer Visit &amp; Service Register Report</div>
        </div>
        <div class="pdf-report-meta">
          <div>Generated: ${new Date().toLocaleString()}</div>
          <div>Records: ${state.filtered.length} • Total Fee: ${formatINR(totalSum)}</div>
        </div>
      </div>
      <table class="pdf-report-table">
        <thead>
          <tr>
            <th>Sl.</th>
            <th>Date</th>
            <th>Customer Name</th>
            <th>Mobile</th>
            <th>Village / Address</th>
            <th>Service Details</th>
            <th>App No.</th>
            <th class="num">Total (₹)</th>
            <th>Status</th>
            <th>Remarks 1 &amp; 2</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    `;

    document.body.classList.add('printing-report');
    window.print();
    setTimeout(() => document.body.classList.remove('printing-report'), 500);
  }

  let syncInFlight = false;
  let syncQueued = false;
  let syncDebounceTimer = null;

  async function performDriveSync(silent = false, forceFull = false) {
    const scriptUrl = state.settings.appsScriptUrl;
    if (!isDriveConnected(scriptUrl) || !navigator.onLine) return;
    if (syncInFlight) {
      syncQueued = true;
      return;
    }
    syncInFlight = true;
    try {
      updateSyncStatusUI('syncing', 'Syncing...');
      const since = forceFull ? '' : (getLastSyncTime() || '');
      const dirtyEntries = forceFull ? await getAllEntriesRaw() : await getDirtyEntriesRaw();

      let result;
      if (dirtyEntries.length > 0) {
        result = await uploadAndMergeDriveData(scriptUrl, dirtyEntries, since);
      } else {
        result = await downloadDriveData(scriptUrl, since);
      }

      const pushedIds = dirtyEntries.map((e) => e.id);
      const hasRemoteChanges = await applySyncedChanges(pushedIds, result.entries);

      if (hasRemoteChanges || !silent) {
        state.entries = await getAllEntries();
        populateFilterDropdowns();
        applyFiltersAndSort();
      }
      updateSyncStatusUI('synced');
      if (!silent) showToast('Synced & merged with Google Drive!');
    } catch (err) {
      console.error(err);
      updateSyncStatusUI('local');
      if (!silent) showToast(err.message || 'Drive sync failed');
    } finally {
      syncInFlight = false;
      if (syncQueued) {
        syncQueued = false;
        performDriveSync(true, false);
      }
    }
  }

  function scheduleBackgroundSync() {
    if (!state.settings.autoSync || !isDriveConnected(state.settings.appsScriptUrl) || !navigator.onLine) return;
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = setTimeout(() => performDriveSync(true, false), 900);
  }

  async function reloadEntriesAndSync() {
    state.entries = await getAllEntries();
    populateFilterDropdowns();
    applyFiltersAndSort();
    scheduleBackgroundSync();
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.warn('SW registration skipped:', err);
      });
    }
  }

  function setupEventListeners() {
    document.querySelectorAll('.nav-item, .bottom-nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    $('addEntryBtnTop').addEventListener('click', () => openEntryModal());
    $('mobileFabBtn').addEventListener('click', () => openEntryModal());
    $('emptyNewEntryBtn').addEventListener('click', () => openEntryModal());

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => $(btn.dataset.closeModal).classList.add('hidden'));
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.add('hidden');
      });
    });

    // Remarks Tabs
    document.querySelectorAll('.remarks-tab').forEach((tab) => {
      tab.addEventListener('click', () => switchRemarksTab(tab.dataset.remarksTab));
    });

    // Search & Filters
    $('searchInput').addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      state.page = 1;
      $('clearSearchBtn').classList.toggle('hidden', !state.searchQuery);
      applyFiltersAndSort();
    });

    $('clearSearchBtn').addEventListener('click', () => {
      $('searchInput').value = '';
      state.searchQuery = '';
      $('clearSearchBtn').classList.add('hidden');
      applyFiltersAndSort();
    });

    document.querySelectorAll('.filter-pills .pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        document.querySelectorAll('.filter-pills .pill').forEach((p) => p.classList.remove('active'));
        pill.classList.add('active');
        state.filterStatus = pill.dataset.filter;
        state.page = 1;
        applyFiltersAndSort();
      });
    });

    $('dateFromInput').addEventListener('change', (e) => {
      state.dateFrom = e.target.value;
      state.page = 1;
      applyFiltersAndSort();
    });
    $('dateToInput').addEventListener('change', (e) => {
      state.dateTo = e.target.value;
      state.page = 1;
      applyFiltersAndSort();
    });
    $('villageFilterSelect').addEventListener('change', (e) => {
      state.villageFilter = e.target.value;
      state.page = 1;
      applyFiltersAndSort();
    });
    $('serviceFilterSelect').addEventListener('change', (e) => {
      state.serviceFilter = e.target.value;
      state.page = 1;
      applyFiltersAndSort();
    });
    $('remarksFilterSelect').addEventListener('change', (e) => {
      state.remarksFilter = e.target.value;
      state.page = 1;
      applyFiltersAndSort();
    });
    $('filterFieldSelect').addEventListener('change', (e) => {
      state.filterField = e.target.value;
      state.page = 1;
      applyFiltersAndSort();
    });
    $('filterValueInput').addEventListener('input', (e) => {
      state.filterValue = e.target.value;
      state.page = 1;
      applyFiltersAndSort();
    });

    $('resetFiltersBtn').addEventListener('click', () => {
      $('searchInput').value = '';
      $('dateFromInput').value = '';
      $('dateToInput').value = '';
      $('villageFilterSelect').value = '';
      $('serviceFilterSelect').value = '';
      $('remarksFilterSelect').value = '';
      $('filterFieldSelect').value = '';
      $('filterValueInput').value = '';
      state.searchQuery = '';
      state.dateFrom = '';
      state.dateTo = '';
      state.villageFilter = '';
      state.serviceFilter = '';
      state.remarksFilter = '';
      state.filterField = '';
      state.filterValue = '';
      state.filterStatus = 'ALL';
      state.page = 1;
      document.querySelectorAll('.filter-pills .pill').forEach((p) => p.classList.toggle('active', p.dataset.filter === 'ALL'));
      $('clearSearchBtn').classList.add('hidden');
      applyFiltersAndSort();
    });

    // Sorting (Dropdown, Direction Button, and Table Header Clicks)
    $('sortBySelect').addEventListener('change', (e) => {
      state.sortBy = e.target.value;
      applyFiltersAndSort();
    });
    $('sortDirBtn').addEventListener('click', () => {
      state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
      applyFiltersAndSort();
    });
    document.querySelectorAll('#registerTable th.sortable').forEach((th) => {
      th.addEventListener('click', () => {
        const col = th.dataset.sort;
        if (state.sortBy === col) {
          state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          state.sortBy = col;
          state.sortDir = col === 'slNo' || col === 'date' || col === 'totalFee' ? 'desc' : 'asc';
        }
        applyFiltersAndSort();
      });
    });

    // Filtered Exports (CSV / XLSX / PDF)
    $('exportFilteredCsvBtn').addEventListener('click', exportFilteredToCSV);
    $('exportFilteredXlsxBtn').addEventListener('click', exportFilteredToXLSX);
    $('exportFilteredPdfBtn').addEventListener('click', exportFilteredToPDF);

    // Pagination
    $('prevPageBtn').addEventListener('click', () => {
      if (state.page > 1) {
        state.page--;
        renderRegister();
      }
    });
    $('nextPageBtn').addEventListener('click', () => {
      state.page++;
      renderRegister();
    });

    // Row & Card Actions + Double-click row to edit
    const handleActionClick = (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const entry = state.entries.find((item) => item.id === btn.dataset.id);
      if (!entry) return;
      const action = btn.dataset.action;
      if (action === 'call') handleCallAction(entry);
      else if (action === 'wa') handleWhatsAppAction(entry);
      else if (action === 'view') openDetailModal(entry);
      else if (action === 'edit') openEntryModal(entry);
      else if (action === 'delete') handleDeleteAction(entry);
    };
    $('registerTableBody').addEventListener('click', handleActionClick);
    $('registerCardsContainer').addEventListener('click', handleActionClick);
    $('registerTableBody').addEventListener('dblclick', (e) => {
      const row = e.target.closest('tr[data-id]');
      if (!row) return;
      const entry = state.entries.find((item) => item.id === row.dataset.id);
      if (entry) openEntryModal(entry);
    });

    ['entryAppFee', 'entryPrintFee', 'entryXeroxFee'].forEach((id) => {
      $(id).addEventListener('input', updateLiveTotalFee);
    });
    $('serviceQuickChips').addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      $('entryService').value = chip.dataset.service;
    });

    $('sigClearBtn').addEventListener('click', () => state.sigPad.clear());
    $('sigManualBtn').addEventListener('click', () => state.sigPad.markManual());
    $('sigUploadInput').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) state.sigPad.loadFromFile(file);
      e.target.value = '';
    });
    $('sigCameraInput').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) state.sigPad.loadFromFile(file);
      e.target.value = '';
    });

    // Live Camera Capture for Signature
    let cameraStream = null;
    let facingMode = 'environment';

    function stopCamera() {
      if (cameraStream) {
        cameraStream.getTracks().forEach((t) => t.stop());
        cameraStream = null;
      }
      $('cameraVideo').srcObject = null;
      $('cameraModal').classList.add('hidden');
    }

    async function startCamera() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        $('sigCameraInput').click();
        return;
      }
      try {
        if (cameraStream) cameraStream.getTracks().forEach((t) => t.stop());
        cameraStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facingMode } },
          audio: false
        });
        $('cameraVideo').srcObject = cameraStream;
        $('cameraModal').classList.remove('hidden');
      } catch {
        // Fallback to native file/camera input if permission denied or unavailable
        $('sigCameraInput').click();
      }
    }

    $('sigCameraBtn').addEventListener('click', startCamera);
    $('closeCameraModalBtn').addEventListener('click', stopCamera);
    $('cameraSwitchBtn').addEventListener('click', () => {
      facingMode = facingMode === 'environment' ? 'user' : 'environment';
      startCamera();
    });
    $('cameraCaptureBtn').addEventListener('click', () => {
      state.sigPad.loadFromVideo($('cameraVideo'));
      stopCamera();
      showToast('Signature photo captured!');
    });

    $('entryForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const existingId = $('entryId').value;
      const existing = existingId ? state.entries.find((x) => x.id === existingId) : null;

      await saveEntry({
        id: existingId || undefined,
        createdAt: existing?.createdAt,
        slNo: Number($('entrySlNo').value) || 1,
        date: $('entryDate').value,
        customerName: $('entryName').value.trim(),
        mobileNumber: $('entryMobile').value.trim(),
        addressVillage: $('entryAddress').value.trim(),
        serviceDetails: $('entryService').value.trim(),
        applicationNumber: $('entryAppNo').value.trim(),
        docReceived: $('entryDocReceived').value,
        appFee: Number($('entryAppFee').value) || 0,
        printFee: Number($('entryPrintFee').value) || 0,
        xeroxFee: Number($('entryXeroxFee').value) || 0,
        remarks: $('entryRemarks').value.trim(),
        remarksDetail: $('entryRemarksDetail').value.trim(),
        signature: $('entrySignatureData').value || 'Manual Sign',
        deviceName: state.settings.deviceName || 'My Device'
      });

      $('entryModal').classList.add('hidden');
      await reloadEntriesAndSync();
      showToast(existingId ? 'Entry updated!' : 'Customer entry saved!');
    });

    $('detailPrintBtn').addEventListener('click', () => {
      document.body.classList.remove('printing-report');
      window.print();
    });

    $('langToggleBtn').addEventListener('click', () => {
      state.settings.language = state.settings.language === 'ta' ? 'en' : 'ta';
      saveSettings(state.settings);
      applyLanguage();
      showToast(state.settings.language === 'ta' ? 'தமிழ் மொழி மாற்றப்பட்டது' : 'Switched to English');
    });

    $('topbarDevicePill').addEventListener('click', () => {
      const nextName = prompt(
        'Enter Device Name (e.g. Shop PC, Counter 1, Aravinth Mobile):',
        state.settings.deviceName || 'My Device'
      );
      if (nextName === null) return;
      const trimmed = nextName.trim();
      if (!trimmed) return;
      state.settings = saveSettings({ ...state.settings, deviceName: trimmed });
      $('settingDeviceName').value = trimmed;
      applyCentreBranding();
      showToast(`Device name set to: ${trimmed}`);
    });

    $('settingsForm').addEventListener('submit', (e) => {
      e.preventDefault();
      state.settings = saveSettings({
        ...state.settings,
        centreName: $('settingCentreName').value.trim() || 'E-SEVAI MAIYAM',
        centreCode: $('settingCentreCode').value.trim() || 'TNEFATPR617-01',
        deviceName: $('settingDeviceName').value.trim() || 'My Device',
        appsScriptUrl: $('settingAppsScriptUrl').value.trim(),
        whatsappTemplate: $('settingWhatsappTemplate').value.trim(),
        autoSync: $('settingAutoSync').checked
      });
      $('driveScriptUrlInput').value = state.settings.appsScriptUrl;
      applyCentreBranding();
      updateSyncStatusUI(isDriveConnected(state.settings.appsScriptUrl) ? 'synced' : 'local');
      showToast('Settings saved!');
    });

    $('saveDriveScriptUrlBtn').addEventListener('click', () => {
      const url = $('driveScriptUrlInput').value.trim();
      if (url && !isValidScriptUrl(url)) {
        showToast('URL must start with https://script.google.com/macros/s/ and end with /exec');
        return;
      }
      state.settings = saveSettings({ ...state.settings, appsScriptUrl: url });
      $('settingAppsScriptUrl').value = url;
      updateSyncStatusUI(isDriveConnected(url) ? 'synced' : 'local');
      showToast('Apps Script URL saved!');
    });

    $('copyAppsScriptBtn').addEventListener('click', async () => {
      const gsCode = `const FILE_NAME = 'TNGEA_ESevai_Register.json';
function getOrCreateDataFile() {
  const files = DriveApp.getFilesByName(FILE_NAME);
  return files.hasNext() ? files.next() : DriveApp.createFile(FILE_NAME, JSON.stringify({ entries: [] }), MimeType.PLAIN_TEXT);
}
function readEntries(file) {
  try {
    const parsed = JSON.parse(file.getBlob().getDataAsString() || '{}');
    return Array.isArray(parsed) ? parsed : (parsed.entries || []);
  } catch (e) { return []; }
}
function mergeEntries(remoteList, incomingList) {
  const map = {};
  (remoteList || []).forEach(function(item) { if (item && item.id) map[item.id] = item; });
  (incomingList || []).forEach(function(item) {
    if (!item || !item.id) return;
    const ex = map[item.id];
    if (!ex || (item.updatedAt || '') >= (ex.updatedAt || '')) map[item.id] = item;
  });
  return Object.keys(map).map(function(k) { return map[k]; });
}
function filterSince(entries, since) {
  if (!since) return entries;
  return entries.filter(function(item) { return (item.updatedAt || '') > since; });
}
function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function doGet(e) {
  try {
    const since = (e && e.parameter && e.parameter.since) ? String(e.parameter.since) : '';
    const entries = readEntries(getOrCreateDataFile());
    return jsonResponse({ ok: true, entries: filterSince(entries, since), totalCount: entries.length, syncedAt: new Date().toISOString() });
  } catch (err) { return jsonResponse({ ok: false, error: err.message }); }
}
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const payload = JSON.parse((e.postData && e.postData.contents) || '{}');
    const since = payload.since ? String(payload.since) : '';
    const file = getOrCreateDataFile();
    const incoming = Array.isArray(payload.entries) ? payload.entries : [];
    const merged = mergeEntries(readEntries(file), incoming);
    const syncedAt = new Date().toISOString();
    if (incoming.length > 0) {
      file.setContent(JSON.stringify({ app: 'TNGEA_ESevai_Tracker', syncedAt: syncedAt, entries: merged }));
    }
    return jsonResponse({ ok: true, entries: filterSince(merged, since), totalCount: merged.length, syncedAt: syncedAt });
  } catch (err) { return jsonResponse({ ok: false, error: err.message }); }
  finally { try { lock.releaseLock(); } catch (ignore) {} }
}`;
      try {
        await navigator.clipboard.writeText(gsCode);
        showToast('Apps Script code copied!');
      } catch {
        showToast('Copy from google-apps-script/Code.gs');
      }
    });

    $('driveSignInBtn').addEventListener('click', async () => {
      const url = $('driveScriptUrlInput').value.trim() || state.settings.appsScriptUrl;
      if (!isValidScriptUrl(url)) {
        showToast('Please paste a valid Apps Script Web App URL (.../exec)');
        return;
      }
      state.settings = saveSettings({ ...state.settings, appsScriptUrl: url });
      $('settingAppsScriptUrl').value = url;
      clearLastSyncTime();
      updateSyncStatusUI('synced', 'Connected');
      await performDriveSync(false, true);
    });
    $('driveSyncNowBtn').addEventListener('click', () => performDriveSync(false, true));
    $('drivePullBtn').addEventListener('click', async () => {
      try {
        updateSyncStatusUI('syncing', 'Restoring...');
        const res = await downloadDriveData(state.settings.appsScriptUrl, '');
        if (!res.entries || res.entries.length === 0) {
          showToast('No entries found in Google Drive yet.');
          updateSyncStatusUI('synced');
          return;
        }
        await applySyncedChanges([], res.entries);
        state.entries = await getAllEntries();
        populateFilterDropdowns();
        applyFiltersAndSort();
        updateSyncStatusUI('synced');
        showToast(`Restored ${res.entries.length} records from Drive!`);
      } catch (err) {
        updateSyncStatusUI('local');
        showToast(err.message);
      }
    });
    $('driveSignOutBtn').addEventListener('click', () => {
      state.settings = saveSettings({ ...state.settings, appsScriptUrl: '' });
      clearLastSyncTime();
      $('driveScriptUrlInput').value = '';
      $('settingAppsScriptUrl').value = '';
      updateSyncStatusUI('local');
      showToast('Disconnected from Google Apps Script');
    });

    $('importFileInput').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const text = await file.text();
      let imported = [];
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(text);
        imported = Array.isArray(parsed) ? parsed : parsed.entries || [];
      } else {
        const rows = parseCSVText(text);
        imported = mapCSVRowsToEntries(rows);
      }
      if (imported.length === 0) {
        showToast('No valid entries found in file.');
        return;
      }
      await bulkPutEntries(imported, true);
      await reloadEntriesAndSync();
      showToast(`Imported ${imported.length} entries!`);
      e.target.value = '';
    });

    $('exportCsvBtn').addEventListener('click', exportFilteredToCSV);

    $('exportJsonBtn').addEventListener('click', async () => {
      const raw = await getAllEntriesRaw();
      const stamp = new Date().toISOString().slice(0, 10);
      downloadFile(`ESevai_Backup_${stamp}.json`, JSON.stringify({ entries: raw }, null, 2), 'application/json');
      showToast('Exported JSON backup!');
    });

    const loadSamples = async () => {
      await bulkPutEntries(getSampleEntries(), true);
      await reloadEntriesAndSync();
      showToast('Sample entries loaded!');
    };
    $('loadSampleBtn').addEventListener('click', loadSamples);
    $('emptyLoadSampleBtn').addEventListener('click', loadSamples);

    $('clearAllDataBtn').addEventListener('click', async () => {
      if (!confirm('Are you sure you want to clear all local entries? Export a backup first!')) return;
      await clearAllEntries();
      await reloadEntriesAndSync();
      showToast('Local data cleared');
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
        e.preventDefault();
        $('searchInput').focus();
      } else if (e.key === 'Escape') {
        document.querySelectorAll('.modal-backdrop').forEach((m) => m.classList.add('hidden'));
      }
    });

    window.addEventListener('online', () => {
      const connected = isDriveConnected(state.settings.appsScriptUrl);
      updateSyncStatusUI(connected ? 'synced' : 'local');
      if (state.settings.autoSync && connected) performDriveSync(true, false);
    });
    window.addEventListener('offline', () => updateSyncStatusUI('offline'));

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && state.settings.autoSync && isDriveConnected(state.settings.appsScriptUrl) && navigator.onLine) {
        performDriveSync(true, false);
      }
    });

    setInterval(() => {
      if (document.visibilityState === 'visible' && state.settings.autoSync && isDriveConnected(state.settings.appsScriptUrl) && navigator.onLine) {
        performDriveSync(true, false);
      }
    }, 30000);

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredPrompt = e;
      $('installAppBtnTop').classList.remove('hidden');
      $('installAppBtnSidebar').classList.remove('hidden');
    });

    const triggerInstall = async () => {
      if (!state.deferredPrompt) return;
      state.deferredPrompt.prompt();
      await state.deferredPrompt.userChoice;
      state.deferredPrompt = null;
      $('installAppBtnTop').classList.add('hidden');
      $('installAppBtnSidebar').classList.add('hidden');
    };
    $('installAppBtnTop').addEventListener('click', triggerInstall);
    $('installAppBtnSidebar').addEventListener('click', triggerInstall);
  }

  async function init() {
    state.sigPad = new SignaturePad(
      $('signatureCanvas'),
      $('sigPlaceholder'),
      $('entrySignatureData')
    );

    $('settingCentreName').value = state.settings.centreName;
    $('settingCentreCode').value = state.settings.centreCode;
    $('settingDeviceName').value = state.settings.deviceName || '';
    $('settingAppsScriptUrl').value = state.settings.appsScriptUrl || '';
    $('driveScriptUrlInput').value = state.settings.appsScriptUrl || '';
    $('settingWhatsappTemplate').value = state.settings.whatsappTemplate;
    $('settingAutoSync').checked = state.settings.autoSync;

    applyCentreBranding();
    applyLanguage();
    setupEventListeners();
    registerServiceWorker();
    updateSyncStatusUI(isDriveConnected(state.settings.appsScriptUrl) ? 'synced' : 'local');

    state.entries = await getAllEntries();
    populateFilterDropdowns();
    applyFiltersAndSort();

    if (state.settings.autoSync && isDriveConnected(state.settings.appsScriptUrl) && navigator.onLine) {
      performDriveSync(true, false);
    }

    const params = new URLSearchParams(window.location.search);
    if (params.get('action') === 'new') openEntryModal();
    if (params.get('filter') === 'Pending') {
      document.querySelector('.filter-pills .pill[data-filter="Pending"]')?.click();
    }
  }

  init();
})(window.ESevai = window.ESevai || {});
