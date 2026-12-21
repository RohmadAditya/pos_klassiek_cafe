import $ from './jquery-global.js';
import AutoNumeric from 'autonumeric';
import DataTable from 'datatables.net-dt';
import select2Factory from 'select2';

if (typeof select2Factory === 'function' && (!$.fn || !$.fn.select2)) {
  select2Factory(window, $);
}

const DT_ID_LANGUAGE = {
  search: 'Cari:',
  searchPlaceholder: 'Ketik kata kunci...',
  lengthMenu: 'Tampilkan _MENU_ data',
  info: 'Menampilkan _START_–_END_ dari _TOTAL_ data',
  infoEmpty: 'Menampilkan 0 data',
  infoFiltered: '(disaring dari _MAX_ total data)',
  zeroRecords: 'Tidak ditemukan data yang cocok.',
  emptyTable: 'Belum ada data tersedia.',
  paginate: {
    first: '«',
    previous: '‹',
    next: '›',
    last: '»',
  },
};

function parseInitialOrder(attr) {
  if (!attr || attr === 'none') return [];
  return attr
    .split(',')
    .map((part) => {
      const [colStr, dir] = part.trim().split(':');
      const col = Number(colStr);
      if (Number.isNaN(col)) return null;
      return [col, dir === 'desc' ? 'desc' : 'asc'];
    })
    .filter(Boolean);
}

/**
 * Destroy all active DataTable instances inside a root container before DOM replacement.
 */
export function destroyDataTables(root = document) {
  const scope = root || document;
  scope.querySelectorAll('table').forEach((table) => {
    try {
      if (DataTable.isDataTable(table)) {
        new DataTable(table).destroy();
      }
    } catch (_) {}
  });
}

/**
 * Initialize DataTables on all tables inside a root container.
 * Respects `data-dt-skip`, `data-dt-paging`, `data-dt-searching`, `data-dt-info`,
 * `data-dt-page-length`, and `data-dt-order`.
 */
export function initDataTables(root = document, defaultOptions = {}) {
  const scope = root || document;
  const instances = [];

  scope.querySelectorAll('table').forEach((table) => {
    if (table.hasAttribute('data-dt-skip')) return;
    if (DataTable.isDataTable(table)) return;

    const theadCols = table.querySelectorAll('thead tr:first-child th').length;
    if (!theadCols) return;

    // Remove static colspan empty-state rows so DataTables handles emptyTable cleanly
    const tbody = table.querySelector('tbody');
    if (tbody) {
      Array.from(tbody.querySelectorAll('tr')).forEach((tr) => {
        if (tr.querySelector('td[colspan], th[colspan]')) {
          tr.remove();
        }
      });
    }

    const thList = Array.from(table.querySelectorAll('thead tr:first-child th'));
    const nonOrderableTargets = [];
    thList.forEach((th, idx) => {
      const label = th.textContent.trim().toLowerCase();
      if (th.hasAttribute('data-dt-no-order') || label === 'aksi' || label === 'action' || label === 'z-report') {
        nonOrderableTargets.push(idx);
      }
    });

    const pagingAttr = table.getAttribute('data-dt-paging');
    const searchingAttr = table.getAttribute('data-dt-searching');
    const infoAttr = table.getAttribute('data-dt-info');
    const pageLengthAttr = table.getAttribute('data-dt-page-length');
    const orderAttr = table.getAttribute('data-dt-order');

    const paging = pagingAttr !== null ? pagingAttr !== 'false' : (defaultOptions.paging ?? true);
    const searching = searchingAttr !== null ? searchingAttr !== 'false' : (defaultOptions.searching ?? true);
    const info = infoAttr !== null ? infoAttr !== 'false' : (defaultOptions.info ?? true);
    const pageLength = pageLengthAttr ? Number(pageLengthAttr) : (defaultOptions.pageLength ?? 10);
    const order = orderAttr !== null ? parseInitialOrder(orderAttr) : (defaultOptions.order ?? []);

    const columnDefs = [...(defaultOptions.columnDefs || [])];
    if (nonOrderableTargets.length > 0) {
      columnDefs.push({ orderable: false, targets: nonOrderableTargets });
    }

    const isMobile = window.matchMedia && window.matchMedia('(max-width: 640px)').matches;

    const dt = new DataTable(table, {
      paging,
      pagingType: isMobile ? 'simple_numbers' : 'full_numbers',
      searching,
      info,
      pageLength,
      lengthMenu: [5, 10, 25, 50, 100],
      order,
      autoWidth: false,
      deferRender: true,
      language: DT_ID_LANGUAGE,
      columnDefs,
      ...defaultOptions.overrides,
    });

    instances.push(dt);
  });

  return instances;
}

/**
 * Destroy all active Select2 instances inside a root container before DOM replacement.
 */
export function destroySelect2(root = document) {
  if (!$.fn || !$.fn.select2) return;
  const scope = root || document;
  scope.querySelectorAll('select.select2-hidden-accessible').forEach((sel) => {
    try {
      $(sel).select2('destroy');
    } catch (_) {}
  });
}

/**
 * Initialize Select2 on all application <select> elements inside a root container.
 * Skips DataTables internal length dropdowns (`.dt-length select`) and `[data-s2-skip]`.
 * Bridges `select2:select` / `select2:clear` to native DOM `change` events so existing
 * `addEventListener('change', ...)` listeners work seamlessly.
 */
export function initSelect2(root = document, defaultOptions = {}) {
  if (!$.fn || !$.fn.select2) return;
  const scope = root || document;

  scope.querySelectorAll('select').forEach((sel) => {
    if (sel.hasAttribute('data-s2-skip')) return;
    if (sel.closest('.dt-length') || sel.classList.contains('dt-input')) return;
    if ($(sel).hasClass('select2-hidden-accessible')) return;

    const modalRoot = sel.closest('#modalRoot');
    const drawerRoot = sel.closest('#drawerRoot');
    const dropdownParent = modalRoot
      ? $(modalRoot)
      : drawerRoot
        ? $(drawerRoot)
        : (defaultOptions.dropdownParent || $(document.body));

    const searchAttr = sel.getAttribute('data-s2-search');
    const minimumResultsForSearch = searchAttr === 'false' ? Infinity : (defaultOptions.minimumResultsForSearch ?? 0);

    const $sel = $(sel);
    $sel.select2({
      width: '100%',
      dropdownParent,
      minimumResultsForSearch,
      language: {
        noResults: () => 'Tidak ada pilihan yang cocok',
        searching: () => 'Mencari...',
      },
      ...defaultOptions,
    });

    // Bridge Select2 UI selection to native DOM 'change' event for addEventListener('change')
    if (!sel.dataset.s2Bound) {
      sel.dataset.s2Bound = '1';
      $sel.on('select2:select select2:clear', () => {
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }
  });
}

const AN_BASE_OPTIONS = {
  digitGroupSeparator: '.',
  decimalCharacter: ',',
  decimalCharacterAlternative: '.',
  modifyValueOnWheel: false,
  emptyInputBehavior: 'null',
  minimumValue: '0',
};

const AN_PRESETS = {
  currency: {
    ...AN_BASE_OPTIONS,
    decimalPlaces: 0,
  },
  qty: {
    ...AN_BASE_OPTIONS,
    decimalPlaces: 3,
    allowDecimalPadding: false,
  },
  decimal: {
    ...AN_BASE_OPTIONS,
    decimalPlaces: 2,
    allowDecimalPadding: false,
  },
  integer: {
    ...AN_BASE_OPTIONS,
    decimalPlaces: 0,
  },
};

function resolveAutoNumericPreset(el) {
  const mode = el.dataset.an;
  if (mode && AN_PRESETS[mode]) {
    return { ...AN_PRESETS[mode] };
  }
  const step = el.getAttribute('step') || '';
  if (step === '0.001' || step === '0.01') {
    return { ...AN_PRESETS.qty };
  }
  if (step.includes('.')) {
    return { ...AN_PRESETS.decimal };
  }
  return { ...AN_PRESETS.currency };
}

/**
 * Destroy all active AutoNumeric instances inside a root container before DOM replacement.
 */
export function destroyAutoNumeric(root = document) {
  const scope = root || document;
  scope.querySelectorAll('input[data-an], input[data-an-init="1"]').forEach((el) => {
    try {
      if (AutoNumeric.isManagedByAutoNumeric(el)) {
        AutoNumeric.getAutoNumericElement(el).remove();
      }
      delete el.dataset.anInit;
    } catch (_) {}
  });
}

/**
 * Initialize AutoNumeric on all `[data-an]` and `input[type="number"]` elements inside a container.
 */
export function initAutoNumeric(root = document) {
  const scope = root || document;
  const instances = [];

  scope.querySelectorAll('input[data-an], input[type="number"]:not([data-an-skip])').forEach((el) => {
    if (AutoNumeric.isManagedByAutoNumeric(el)) return;

    if (el.type === 'number') {
      el.type = 'text';
    }
    if (!el.getAttribute('inputmode')) {
      el.setAttribute('inputmode', 'decimal');
    }

    const options = resolveAutoNumericPreset(el);
    const minAttr = el.getAttribute('data-an-min');
    const maxAttr = el.getAttribute('data-an-max') ?? el.getAttribute('max');
    if (minAttr !== null && minAttr !== '') {
      options.minimumValue = String(minAttr);
    }
    if (maxAttr !== null && maxAttr !== '') {
      options.maximumValue = String(maxAttr);
    }

    const initialValue = el.value;
    try {
      const instance = initialValue !== ''
        ? new AutoNumeric(el, initialValue, options)
        : new AutoNumeric(el, options);
      el.dataset.anInit = '1';
      instances.push(instance);
    } catch (err) {
      console.error('AutoNumeric init error:', err, el);
    }
  });

  return instances;
}

/**
 * Read raw numeric value from an AutoNumeric-managed input (or plain input/selector).
 */
export function getNumericValue(target, fallback = 0) {
  const el = typeof target === 'string' ? document.querySelector(target) : target;
  if (!el) return fallback;

  try {
    if (AutoNumeric.isManagedByAutoNumeric(el)) {
      const num = AutoNumeric.getAutoNumericElement(el).getNumber();
      return num === null || Number.isNaN(num) ? fallback : num;
    }
  } catch (_) {}

  const raw = String(el.value ?? '').trim();
  if (!raw) return fallback;
  const normalized = raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw;
  const parsed = Number(normalized);
  return Number.isNaN(parsed) ? fallback : parsed;
}

/**
 * Programmatically set a numeric value on an AutoNumeric-managed input (or plain input).
 */
export function setNumericValue(target, value) {
  const el = typeof target === 'string' ? document.querySelector(target) : target;
  if (!el) return;

  try {
    if (AutoNumeric.isManagedByAutoNumeric(el)) {
      AutoNumeric.getAutoNumericElement(el).set(value === '' || value === null || value === undefined ? null : value);
      return;
    }
  } catch (_) {}

  el.value = value ?? '';
}

/**
 * Guard an async form submit or button click against double-submission / double-clicks.
 * Disables target button(s) (or submit buttons inside a form) and shows a loading state
 * while `fn()` is in flight, then restores state in `finally`.
 */
export async function withSubmitGuard(target, fn, { loadingText = 'Menyimpan...' } = {}) {
  const elements = Array.isArray(target) ? target.filter(Boolean) : [target].filter(Boolean);
  if (elements.length === 0) return fn();

  if (elements.some((el) => el.dataset.submitting === '1')) {
    return;
  }

  const buttons = [];
  elements.forEach((el) => {
    el.dataset.submitting = '1';
    if (el.tagName === 'FORM') {
      el.querySelectorAll('button[type="submit"], input[type="submit"]').forEach((btn) => buttons.push(btn));
    } else {
      buttons.push(el);
    }
  });

  const snapshots = buttons.map((btn) => ({
    btn,
    disabled: btn.disabled,
    html: btn.innerHTML,
    hadCursorWait: btn.classList.contains('cursor-wait'),
  }));

  buttons.forEach((btn, idx) => {
    btn.disabled = true;
    btn.classList.add('cursor-wait', 'opacity-70');
    if (loadingText && idx === 0 && btn.tagName === 'BUTTON') {
      btn.innerHTML = `<span class="inline-flex items-center justify-center gap-1.5"><span class="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin"></span><span>${loadingText}</span></span>`;
    }
  });

  try {
    return await fn();
  } finally {
    elements.forEach((el) => {
      delete el.dataset.submitting;
    });
    snapshots.forEach(({ btn, disabled, html, hadCursorWait }) => {
      if (!btn.isConnected) return;
      btn.disabled = disabled;
      if (!hadCursorWait) btn.classList.remove('cursor-wait');
      btn.classList.remove('opacity-70');
      btn.innerHTML = html;
    });
  }
}

/**
 * Convenience helper to initialize DataTables, Select2, and AutoNumeric inside a container.
 */
export function enhanceContainerUI(root = document) {
  initDataTables(root);
  initSelect2(root);
  initAutoNumeric(root);
}

/**
 * Convenience helper to destroy AutoNumeric, Select2, and DataTables inside a container.
 */
export function cleanupContainerUI(root = document) {
  destroyAutoNumeric(root);
  destroySelect2(root);
  destroyDataTables(root);
}

export { $, AutoNumeric, DataTable };
