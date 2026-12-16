import $ from './jquery-global.js';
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

    const dt = new DataTable(table, {
      paging,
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

/**
 * Convenience helper to initialize both DataTables and Select2 inside a container.
 */
export function enhanceContainerUI(root = document) {
  initDataTables(root);
  initSelect2(root);
}

/**
 * Convenience helper to destroy both Select2 and DataTables inside a container.
 */
export function cleanupContainerUI(root = document) {
  destroySelect2(root);
  destroyDataTables(root);
}

export { $, DataTable };
