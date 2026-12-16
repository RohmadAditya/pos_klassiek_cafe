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
} from 'lucide';

const LUCIDE_ICONS = {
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
  masterTab: 'products',
  reportType: 'grid',
  warehouseTab: 'overview',
  cashBankTab: 'accounts',
  settingsTab: 'cafe',

  sidebarCollapsed: false,
  sidebarGroups: {
    main: true,
    ops: true,
    logistics: true,
    finance: true,
    master: false,
    reports: true,
    system: true,
  },

  // POS Cart State
  pos: {
    categoryId: 'all',
    search: '',
    orderType: 'dine_in',
    tableNo: '',
    customerName: '',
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

export function refreshIcons() {
  createIcons({ icons: LUCIDE_ICONS });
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

export function canSeeHpp() {
  return store.user && (store.user.role === 'superadmin' || store.user.role === 'owner');
}

export function hasRole(...roles) {
  return store.user && roles.includes(store.user.role);
}
