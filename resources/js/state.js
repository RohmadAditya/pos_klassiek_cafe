import {
  createIcons,
  LayoutGrid,
  ShoppingBag,
  ReceiptText,
  Clock,
  Truck,
  Warehouse,
  Wallet,
  Layers,
  Coffee,
  Package,
  PackagePlus,
  Tag,
  Building2,
  CreditCard,
  Sliders,
  BarChart3,
  Settings,
  ShieldCheck,
  Search,
  Bell,
  Printer,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  X,
  Plus,
  Minus,
  Trash2,
  Pencil,
  Eye,
  Download,
  Upload,
  RefreshCw,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Info,
  LogOut,
  Lock,
  Unlock,
  Bluetooth,
  ArrowLeftRight,
  ArrowUpRight,
  ArrowDownRight,
  Check,
  ClipboardList,
  FileSpreadsheet,
  Users,
  TrendingUp,
  Inbox,
  SearchX,
  Utensils,
  Store,
  Ban,
  Copy,
  Banknote,
  FlaskConical,
  Shield,
  KeyRound,
} from 'lucide';

const LUCIDE_ICONS = {
  LayoutGrid,
  ShoppingBag,
  ReceiptText,
  Clock,
  Truck,
  Warehouse,
  Wallet,
  Banknote,
  Layers,
  Coffee,
  Package,
  PackagePlus,
  Tag,
  Building2,
  CreditCard,
  Sliders,
  BarChart3,
  Settings,
  ShieldCheck,
  Search,
  Bell,
  Printer,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  X,
  Plus,
  Minus,
  Trash2,
  Pencil,
  Eye,
  Download,
  Upload,
  RefreshCw,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Info,
  LogOut,
  Lock,
  Unlock,
  Bluetooth,
  ArrowLeftRight,
  ArrowUpRight,
  ArrowDownRight,
  Check,
  ClipboardList,
  FileSpreadsheet,
  Users,
  TrendingUp,
  Inbox,
  SearchX,
  Utensils,
  Store,
  Ban,
  Copy,
  FlaskConical,
  Shield,
  KeyRound,
};

export const store = {
  user: null,
  settings: {},
  categories: [],
  products: [],
  productAddons: [],
  rawMaterials: [],
  promos: [],
  suppliers: [],
  paymentMethods: [],
  drawerBalance: 0,
  activeShift: null,
  recentSales: [],
  imageDataUrlMap: {},

  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  isSyncing: false,
  outboxCount: 0,
  lastSyncedAt: null,

  activeView: 'dashboard',
  forbiddenContext: null,
  reportType: 'grid',

  sidebarCollapsed: false,
  sidebarGroups: {
    main: true,
    ops: true,
    logistics: true,
    finance: true,
    master: true,
    reports: true,
    system: true,
  },

  // POS Cart State
  pos: {
    categoryId: 'all',
    search: '',
    orderType: 'dine_in',
    takeawayChannel: '',
    tableNo: '',
    paxCount: '1',
    customerName: '',
    customerWhatsapp: '',
    promoCode: '',
    appliedPromo: null,
    paymentMethodId: null,
    paidAmount: '',
    cart: [],
  },

  // Pre-fill cash transfer from Shift Close shortcut
  prefillTransfer: null,

  charts: {},
};

let activeViewRenderId = 0;
let activeViewAbortController = null;

export function beginViewRender() {
  if (activeViewAbortController) {
    try {
      activeViewAbortController.abort();
    } catch (_) {}
  }
  activeViewRenderId += 1;
  activeViewAbortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
  return {
    renderId: activeViewRenderId,
    signal: activeViewAbortController?.signal,
  };
}

export function getViewRenderState() {
  return {
    renderId: activeViewRenderId,
    signal: activeViewAbortController?.signal,
  };
}

export function isViewRenderStale(renderId) {
  return renderId !== activeViewRenderId;
}

export function refreshIcons(root = document) {
  createIcons({ icons: LUCIDE_ICONS, root: root || document });
}

export function destroyAllCharts() {
  Object.keys(store.charts).forEach((key) => {
    try {
      if (store.charts[key] && typeof store.charts[key].destroy === 'function') {
        store.charts[key].destroy();
      }
    } catch (_) {}
    delete store.charts[key];
  });
}

export function can(permission) {
  const user = store.user;
  if (!user) return false;
  if (user.role === 'superadmin') return true;
  if (Array.isArray(user.permissions)) {
    return user.permissions.includes(permission);
  }
  // Safe fallback for stale offline caches before permissions array existed
  if (user.role === 'owner') return permission !== 'special.system_maintenance';
  if (permission === 'special.see_hpp') return Boolean(user.can_see_hpp);
  return false;
}

export function canAny(...permissions) {
  return permissions.some((p) => can(p));
}

export function canSeeHpp() {
  return can('special.see_hpp');
}

export function hasRole(...roles) {
  return store.user && roles.includes(store.user.role);
}

const POS_DRAFT_KEY = 'klassiek_pos_draft_v1';

export function savePosDraft() {
  try {
    const p = store.pos;
    const hasData =
      (p.cart && p.cart.length > 0) ||
      Boolean(p.tableNo) ||
      Boolean(p.customerName) ||
      Boolean(p.customerWhatsapp) ||
      Boolean(p.takeawayChannel) ||
      (p.paxCount && String(p.paxCount) !== '1') ||
      Boolean(p.promoCode) ||
      p.paidAmount !== '';

    if (!hasData && p.orderType === 'dine_in') {
      localStorage.removeItem(POS_DRAFT_KEY);
      return;
    }

    localStorage.setItem(
      POS_DRAFT_KEY,
      JSON.stringify({
        orderType: p.orderType,
        takeawayChannel: p.takeawayChannel,
        tableNo: p.tableNo,
        paxCount: p.paxCount,
        customerName: p.customerName,
        customerWhatsapp: p.customerWhatsapp,
        promoCode: p.promoCode,
        paymentMethodId: p.paymentMethodId,
        paidAmount: p.paidAmount,
        cart: p.cart,
        updatedAt: Date.now(),
      })
    );
  } catch (_) {}
}

export function loadPosDraft() {
  try {
    const raw = localStorage.getItem(POS_DRAFT_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;

    if (parsed.orderType === 'dine_in' || parsed.orderType === 'takeaway') {
      store.pos.orderType = parsed.orderType;
    }
    if (typeof parsed.takeawayChannel === 'string') store.pos.takeawayChannel = parsed.takeawayChannel;
    if (typeof parsed.tableNo === 'string') store.pos.tableNo = parsed.tableNo;
    if (typeof parsed.paxCount === 'string' || typeof parsed.paxCount === 'number') {
      store.pos.paxCount = String(parsed.paxCount || '1');
    }
    if (typeof parsed.customerName === 'string') store.pos.customerName = parsed.customerName;
    if (typeof parsed.customerWhatsapp === 'string') store.pos.customerWhatsapp = parsed.customerWhatsapp;
    if (typeof parsed.promoCode === 'string') store.pos.promoCode = parsed.promoCode;
    if (parsed.paymentMethodId !== undefined && parsed.paymentMethodId !== null) {
      store.pos.paymentMethodId = parsed.paymentMethodId;
    }
    if (typeof parsed.paidAmount === 'string' || typeof parsed.paidAmount === 'number') {
      store.pos.paidAmount = String(parsed.paidAmount);
    }
    if (Array.isArray(parsed.cart)) {
      store.pos.cart = parsed.cart.filter(
        (item) => item && item.product_id && Number(item.qty) > 0
      );
    }
  } catch (_) {}
}

export function clearPosDraft() {
  store.pos.orderType = 'dine_in';
  store.pos.takeawayChannel = '';
  store.pos.tableNo = '';
  store.pos.paxCount = '1';
  store.pos.customerName = '';
  store.pos.customerWhatsapp = '';
  store.pos.promoCode = '';
  store.pos.appliedPromo = null;
  store.pos.paidAmount = '';
  store.pos.cart = [];
  try {
    localStorage.removeItem(POS_DRAFT_KEY);
  } catch (_) {}
}

export function resetClientStore() {
  store.user = null;
  store.settings = {};
  store.categories = [];
  store.products = [];
  store.productAddons = [];
  store.rawMaterials = [];
  store.promos = [];
  store.suppliers = [];
  store.paymentMethods = [];
  store.drawerBalance = 0;
  store.activeShift = null;
  store.recentSales = [];
  store.imageDataUrlMap = {};
  store.outboxCount = 0;
  store.lastSyncedAt = null;
  store.prefillTransfer = null;
  store.forbiddenContext = null;
  store.pos.categoryId = 'all';
  store.pos.search = '';
  store.pos.paymentMethodId = null;
  clearPosDraft();
}

loadPosDraft();
