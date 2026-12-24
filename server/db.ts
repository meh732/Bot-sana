import fs from 'fs';
import os from 'os';
import path from 'path';

export interface PanelConfig {
  url?: string;
  username?: string;
  password?: string;
  inboundId?: number | string;
  inboundIds?: (number | string)[];
  apiKey?: string;
  subUrlBase?: string;
  panelType?: 'sanaei' | 'rebecca' | 'both' | string;
}

export interface RebeccaPanelConfig {
  url?: string;
  username?: string;
  password?: string;
  apiKey?: string;
  inboundTags?: string[];
  serviceId?: number | string;
  subUrlBase?: string;
  enabled?: boolean;
}

export interface MrOceanPanelConfig {
  url?: string;
  username?: string;
  password?: string;
  apiKey?: string;
  serviceId?: number | string;
  subUrlBase?: string;
  enabled?: boolean;
  _sessionCookie?: string;
  _csrfToken?: string;
  _sessionExpiryTime?: number;
  _serviceId?: string | number;
  _apiBase?: string;
}

export interface Panel4Config {
  url?: string;
  username?: string;
  password?: string;
  inboundId?: number | string;
  inboundIds?: (number | string)[];
  apiKey?: string;
  subUrlBase?: string;
  enabled?: boolean;
  panelType?: 'xui' | 'rebecca' | 'mrocean' | 'custom' | string;
}

export interface Panel5Config {
  url?: string;
  username?: string;
  password?: string;
  inboundId?: number | string;
  inboundIds?: (number | string)[];
  apiKey?: string;
  subUrlBase?: string;
  enabled?: boolean;
}

export interface Panel6Config {
  url?: string;
  username?: string;
  password?: string;
  inboundId?: number | string;
  inboundIds?: (number | string)[];
  apiKey?: string;
  subUrlBase?: string;
  enabled?: boolean;
}

export interface Category {
  id: string;
  name: string;
  disabled?: boolean;
}

export type PanelType = 
  | 'sanaei' 
  | 'rebecca' 
  | 'mrocean' 
  | 'panel4'
  | 'panel5'
  | 'panel6'
  | 'sanaei_rebecca' 
  | 'sanaei_mrocean' 
  | 'sanaei_panel4'
  | 'sanaei_panel5'
  | 'sanaei_panel6'
  | 'rebecca_mrocean' 
  | 'rebecca_panel4'
  | 'rebecca_panel5'
  | 'rebecca_panel6'
  | 'mrocean_panel4'
  | 'mrocean_panel5'
  | 'mrocean_panel6'
  | 'panel4_panel5'
  | 'panel4_panel6'
  | 'panel5_panel6'
  | 'sanaei_rebecca_mrocean'
  | 'sanaei_rebecca_panel4'
  | 'sanaei_rebecca_panel5'
  | 'sanaei_rebecca_panel6'
  | 'sanaei_mrocean_panel4'
  | 'sanaei_mrocean_panel5'
  | 'sanaei_mrocean_panel6'
  | 'sanaei_panel4_panel5'
  | 'sanaei_panel4_panel6'
  | 'sanaei_panel5_panel6'
  | 'rebecca_mrocean_panel4'
  | 'rebecca_mrocean_panel5'
  | 'rebecca_mrocean_panel6'
  | 'rebecca_panel4_panel5'
  | 'rebecca_panel4_panel6'
  | 'rebecca_panel5_panel6'
  | 'mrocean_panel4_panel5'
  | 'mrocean_panel4_panel6'
  | 'mrocean_panel5_panel6'
  | 'panel4_panel5_panel6'
  | 'all' 
  | 'both'
  | (string & {});

export type CustomVolumePanelKey = 'sanaei' | 'rebecca' | 'mrocean' | 'panel4' | 'panel5' | 'panel6';

export interface CustomVolumePanelSetting {
  enabled: boolean;
  pricePerGb: number;
  label?: string;
}

export interface FreeTestOption {
  id: string;
  name: string;
  categoryId?: string;
  panelType: PanelType;
  volumeGb: number;
  durationDays: number;
  inboundIds?: (number | string)[];
  rebeccaInboundTags?: string[];
  panel4InboundIds?: (number | string)[];
  panel5InboundIds?: (number | string)[];
  panel6InboundIds?: (number | string)[];
  enabled?: boolean;
}

export type ComboSubMode =
  | 'unified'
  | 'all_separate'
  | 'sanaei'
  | 'rebecca'
  | 'mrocean'
  | 'panel4'
  | 'panel5'
  | 'panel6';

export interface Product {
  id: string;
  name: string;
  price: number; // in Toman
  volumeGb: number; // Gigabytes
  durationDays: number;
  categoryId?: string;
  panelType?: PanelType;
  comboSubMode?: ComboSubMode | string;
  comboSubDomain?: string;
  inboundId?: number | string;
  inboundIds?: (number | string)[];
  rebeccaInboundTags?: string[];
  rebeccaServiceId?: number | string;
  panel4InboundId?: number | string;
  panel4InboundIds?: (number | string)[];
  panel5InboundId?: number | string;
  panel5InboundIds?: (number | string)[];
  panel6InboundId?: number | string;
  panel6InboundIds?: (number | string)[];
  limitIp?: number;
  disabled?: boolean;
  isPayAsYouGo?: boolean;
}

export interface SellerDiscountRule {
  type: 'global' | 'category' | 'product';
  targetId?: string; // categoryId or productId (empty for global)
  percent: number;
}

export interface Purchase {
  id: string;
  name: string;
  productId?: string;
  customName?: string;
  price: number;
  subId?: string;
  subUrl: string;
  unifiedSubToken?: string;
  unifiedSubUrl?: string;
  comboSubMode?: ComboSubMode | string;
  comboQuotaStopped?: boolean;
  comboQuotaStoppedAt?: string;
  perPanelUsedBytes?: Record<string, number>;
  sanaeiSubUrl?: string;
  rebeccaSubUrl?: string;
  mroceanSubUrl?: string;
  mroceanPortalUrl?: string;
  panel4SubUrl?: string;
  panel4Details?: any;
  panel5SubUrl?: string;
  panel5Details?: any;
  panel6SubUrl?: string;
  panel6Details?: any;
  panelUsernames?: Partial<Record<'sanaei' | 'rebecca' | 'mrocean' | 'panel4' | 'panel5' | 'panel6', string>>;
  panelType?: PanelType | string;
  volumeGb: number;
  durationDays: number;
  createdAt: string;
  isPayAsYouGo?: boolean;
  pricePerGb?: number;
  lastUsedBytes?: number;
  baseSettledBytes?: number; // Volume in bytes already settled / paid for
  paygDisabled?: boolean;
  warnedPayg?: boolean;
  warnedData?: boolean;
  warnedTime?: boolean;
  originalPrice?: number;
  originalPricePerGb?: number;
  discountPercent?: number;
  discountAmount?: number;
  expiredAt?: number;
  expiryDate?: string;
  isDeleted?: boolean;
  disabled?: boolean;
  isCustomVolume?: boolean;
  ratePerGb?: number;
  isCancelled?: boolean;
  cancelledAt?: string;
  cancellationUsedBytes?: number;
  cancellationUsedGb?: number;
  cancellationCost?: number;
  refundAmount?: number;
}

export interface UserTransaction {
  id: string;
  type: 'purchase' | 'payment' | 'deposit' | 'settlement' | 'manual_credit' | 'manual_debit' | 'gift' | 'refund';
  amount: number;
  direction: 'debit' | 'credit'; // 'debit' = بدهکاری/خرید, 'credit' = بستانکاری/واریز
  balanceAfter?: number;
  debtAfter?: number;
  description: string;
  configName?: string;
  volumeGb?: number;
  createdAt: string;
}

export interface SellerBotOrder {
  id: string;
  buyerChatId: number;
  buyerUsername?: string;
  buyerName?: string;
  type: 'product' | 'custom_volume' | 'free_test' | 'renew' | 'deposit';
  productId?: string;
  productName?: string;
  panelType?: PanelType | string;
  volumeGb?: number;
  durationDays?: number;
  retailPrice: number;
  wholesalePrice: number;
  profit: number;
  customName?: string;
  targetOrderId?: string;
  receiptBase64?: string;
  receiptFileId?: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  approvedAt?: string;
  deliveredPurchaseId?: string;
  deliveredSubUrl?: string;
  rejectReason?: string;
}

export interface SellerBotConfig {
  enabled: boolean;
  botToken: string;
  botUsername?: string;
  botFirstName?: string;
  botName: string;
  adminChatId?: number | string;
  logoUrl?: string;
  welcomeMessage?: string;
  supportUsername?: string;
  channelUsername?: string;
  forceJoinEnabled?: boolean;
  forceJoinChannels?: { id: string; name: string; url: string }[];
  cardNumber?: string;
  cardHolder?: string;
  autoDeliverAfterPayment?: boolean;
  customRetailPrices?: Record<string, number>;
  customVolumeRetailPricePerGb?: number;
  customVolumePanelRetailPrices?: Partial<Record<CustomVolumePanelKey, number>>;
  freeTestEnabled?: boolean;
  freeTestVolumeGb?: number;
  freeTestDurationDays?: number;
  freeTestMaxPerBuyer?: number;
  freeTestTotalLimit?: number;
  freeTestAllowedOptionIds?: string[];
  referralRewardToman?: number;
  coupons?: {
    code: string;
    discountPercent?: number;
    giftAmount?: number;
    maxUsage?: number;
    usedCount?: number;
    usedBy?: Record<string, number>;
  }[];
  orders?: SellerBotOrder[];
  buyers?: {
    chatId: number;
    username?: string;
    name?: string;
    joinedAt: string;
    testUsed?: boolean;
    testCount?: number;
    balance?: number;
    referredBy?: number;
    referralRewarded?: boolean;
    referralCount?: number;
    referralEarnings?: number;
  }[];
  totalRevenueToman?: number;
  totalWholesaleCostToman?: number;
  totalProfitToman?: number;
}

export interface User {
  chatId: number;
  username?: string;
  nickname?: string;
  name?: string;
  portalUsername?: string;
  portalPassword?: string;
  customDisplayPrices?: Record<string, number>;
  showCustomPricesOnly?: boolean;
  hidePricesInBot?: boolean;
  balance: number;
  testUsed: boolean;
  testCount?: number;
  freeTestLimit?: number | null; // undefined/null = default global limit, 0 = unlimited, -1 = disabled, >0 = exact max count
  registeredAt: string;
  referredBy?: number;
  referralsMade?: number;
  isSeller?: boolean;
  sellerDiscount?: number; // legacy global discount
  sellerDiscounts?: SellerDiscountRule[];
  debt?: number;
  debtVolume?: number;
  debtLimit?: number;
  isUnlimitedLimit?: boolean;
  totalSales?: number;
  totalPayments?: number;
  customVolumePricePerGb?: number;
  customVolumePanelPrices?: Partial<Record<CustomVolumePanelKey, number>>;
  apiKey?: string;
  apiEnabled?: boolean;
  sellerBot?: SellerBotConfig;
  purchases?: Purchase[];
  transactions?: UserTransaction[];
}

export interface Coupon {
  code: string;
  discountPercent: number; // e.g. 15 for 15%
  giftAmount?: number; // Optional amount for gift coupon
  maxUsage?: number;
  usedCount?: number;
  expirationDate?: string;
  maxUsagePerUser?: number;
  usedBy?: Record<string, number>; // Stringified chatId to avoid index signature issues, or number
}

export interface PendingPayment {
  id: string;
  chatId: number;
  amount: number;
  fileId?: string;
  receiptBase64?: string;
  timestamp: number;
  pendingPurchase?: {
    productId?: string;
    couponCode?: string;
    customName?: string;
    isSellerDebtPayment?: boolean;
  };
}

export interface AppState {
  botToken?: string;
  portalDomain?: string;
  unifiedSubDomain?: string;
  activePanelMode?: PanelType | 'xui';
  panel: PanelConfig;
  rebeccaPanel?: RebeccaPanelConfig;
  mroceanPanel?: MrOceanPanelConfig;
  panel4?: Panel4Config;
  panel5?: Panel5Config;
  panel6?: Panel6Config;
  categories?: Category[];
  products: Product[];
  users: User[];
  pendingPayments?: PendingPayment[];
  freeTestVolumeGb: number;
  freeTestDurationDays: number;
  freeTestEnabled: boolean;
  freeTestPanel?: PanelType | string;
  freeTestInboundId?: number | string;
  freeTestInboundIds?: (number | string)[];
  freeTestRebeccaInbounds?: string[];
  freeTestRebeccaTags?: string[];
  freeTestPanel4InboundIds?: (number | string)[];
  freeTestPanel5InboundIds?: (number | string)[];
  freeTestPanel6InboundIds?: (number | string)[];
  freeTestOptions?: FreeTestOption[];
  freeTestUseProductCategories?: boolean; // Automatically offer active product categories as free test choices
  freeTestSplitPanels?: boolean; // Offer each enabled test panel as an individual selectable test option
  freeTestMaxPerUser?: number; // Default max tests per regular user (default 1; 0 = unlimited)
  freeTestDefaultSellerQuota?: number; // Default total free tests per reseller (0 = unlimited, -1 = disabled, >0 = max)
  forceJoinEnabled?: boolean;
  forceJoinChannels?: { id: string; name: string; url: string }[];
  adminIds: number[];
  referralRewardToman: number;
  cardNumber?: string;
  cardHolder?: string;
  supportUsername?: string;
  coupons: Coupon[];
  customVolumePricePerGb?: number;
  customVolumeMinGb?: number;
  customVolumeDefaultDays?: number;
  customVolumePanelType?: PanelType;
  customVolumeEnabled?: boolean;
  customVolumePanelSettings?: Partial<Record<CustomVolumePanelKey, CustomVolumePanelSetting>>;
  autoBackupIntervalHours?: number;
  autoBackupPassword?: string;
  lastAutoBackupSent?: number;
  lastDailyReportSent?: number;
}

function resolveAppRoot(): string {
  const cwd = process.cwd();
  if (fs.existsSync(path.join(cwd, 'package.json')) || fs.existsSync(path.join(cwd, 'db.json'))) {
    return cwd;
  }
  if (typeof __dirname !== 'undefined') {
    const parentDir = path.resolve(__dirname, '..');
    if (fs.existsSync(path.join(parentDir, 'package.json')) || fs.existsSync(path.join(parentDir, 'db.json'))) {
      return parentDir;
    }
  }
  return cwd;
}

const APP_ROOT = resolveAppRoot();
const DB_PATH = path.join(APP_ROOT, 'db.json');
const SAFE_EXTERNAL_BACKUP_PATH = path.join(os.homedir(), '.sanaei_safe_db_backup.json');

function isDummyOrEmptyToken(token?: string | null): boolean {
  if (!token || typeof token !== 'string') return true;
  const trimmed = token.trim();
  if (!trimmed || !trimmed.includes(':')) return true;
  if (
    trimmed === '123456789:ABCdefGHIjklMNOpqrSTUvwxYZ123456789' ||
    trimmed.startsWith('123456789:ABC') ||
    trimmed.startsWith('123456:') ||
    trimmed.startsWith('000000000:')
  ) {
    return true;
  }
  return false;
}

const defaultState: AppState = {
  botToken: '',
  panel: {},
  rebeccaPanel: {
    enabled: true
  },
  mroceanPanel: {
    url: 'https://panel.mrocean.ir',
    username: 'mo_78_347_misieoig7k-6',
    password: 'Mo!RgElMrGlPlNIKFIQX8xN9MopPeuIcVZ9',
    apiKey: 'rk_-itJXBc5_vWntoQxC9QflcAQ8jRIF9H6zULsm3KHJpI',
    serviceId: 347,
    enabled: true
  },
  panel4: {
    url: 'https://app.solidlayerco.com',
    username: 'meh7375',
    password: 'X7k2jPCj5z#FH6',
    apiKey: 'df34a8861140b16669963f4d9c95c8502beb01379dca16413d6b984cfc11ac51',
    inboundId: 4,
    inboundIds: [4],
    enabled: true
  },
  panel5: {
    url: process.env.PANEL5_URL || '',
    username: process.env.PANEL5_USERNAME || '',
    password: process.env.PANEL5_PASSWORD || '',
    apiKey: process.env.PANEL5_API_KEY || '',
    subUrlBase: process.env.PANEL5_SUB_URL_BASE || '',
    inboundId: undefined,
    inboundIds: [],
    enabled: true
  },
  panel6: {
    url: process.env.PANEL6_URL || '',
    username: process.env.PANEL6_USERNAME || '',
    password: process.env.PANEL6_PASSWORD || '',
    apiKey: process.env.PANEL6_API_KEY || '',
    subUrlBase: process.env.PANEL6_SUB_URL_BASE || '',
    inboundId: undefined,
    inboundIds: [],
    enabled: true
  },
  products: [],
  users: [],
  freeTestVolumeGb: 1,
  freeTestDurationDays: 3,
  freeTestEnabled: true,
  freeTestPanel: 'sanaei',
  freeTestOptions: [],
  freeTestUseProductCategories: true,
  freeTestSplitPanels: false,
  freeTestMaxPerUser: 1,
  freeTestDefaultSellerQuota: 0,
  adminIds: [],
  referralRewardToman: 0,
  cardNumber: '۶۰۳۷۹۹۷۹۱۲۳۴۵۶۷۸',
  cardHolder: 'نام مدیر حساب',
  supportUsername: '',
  coupons: [],
  customVolumePricePerGb: 3000,
  customVolumeMinGb: 1,
  customVolumeDefaultDays: 30,
  customVolumePanelType: 'mrocean',
  customVolumeEnabled: true
};

class Database {
  private state: AppState;
  private userMap = new Map<number, User>();

  constructor() {
    this.state = { ...defaultState };
    this.load();
    this.rebuildUserMap();
  }

  private rebuildUserMap() {
    this.userMap.clear();
    if (Array.isArray(this.state?.users)) {
      for (const u of this.state.users) {
        if (u && u.chatId !== undefined && u.chatId !== null) {
          this.userMap.set(Number(u.chatId), u);
        }
      }
    }
  }

  private sanitizeState(rawState: any): AppState {
    const sanitized: AppState = {
      ...defaultState,
      ...(typeof rawState === 'object' && rawState !== null ? rawState : {})
    };

    // Sanitize users
    if (!Array.isArray(sanitized.users)) {
      sanitized.users = [];
    } else {
      sanitized.users = sanitized.users
        .filter((u: any) => u && (u.chatId !== undefined && u.chatId !== null))
        .map((u: any) => ({
          ...u,
          chatId: Number(u.chatId),
          balance: typeof u.balance === 'number' && !isNaN(u.balance) ? u.balance : Number(u.balance || 0),
          debt: typeof u.debt === 'number' && !isNaN(u.debt) ? u.debt : Number(u.debt || 0),
          testUsed: Boolean(u.testUsed),
          testCount: typeof u.testCount === 'number' && !isNaN(u.testCount) && u.testCount >= 0 ? Math.floor(u.testCount) : (u.testUsed ? 1 : 0),
          freeTestLimit: u.freeTestLimit !== undefined && u.freeTestLimit !== null && u.freeTestLimit !== '' && !isNaN(Number(u.freeTestLimit))
            ? Math.floor(Number(u.freeTestLimit))
            : undefined,
          registeredAt: u.registeredAt || u.joinedAt || new Date().toISOString(),
          purchases: Array.isArray(u.purchases) ? u.purchases.map((p: any) => ({
            ...p,
            id: p.id ? String(p.id) : `p_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            name: p.name || 'سرویس',
            price: Number(p.price || 0),
            volumeGb: Number(p.volumeGb || 0),
            durationDays: Number(p.durationDays || 0),
            createdAt: p.createdAt || new Date().toISOString()
          })) : []
        }));
    }

    // Sanitize products
    if (!Array.isArray(sanitized.products)) {
      sanitized.products = [];
    } else {
      sanitized.products = sanitized.products
        .filter((p: any) => p && p.id)
        .map((p: any) => {
          let vol = Number(p.volumeGb || 0);
          let dur = Number(p.durationDays || 0);
          if (vol <= 0 && p.name) {
            const norm = String(p.name).replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1728));
            const m = norm.match(/(\d+(?:\.\d+)?)\s*(?:گیگ|گیگابایت|gb|gig)/i);
            if (m) vol = parseFloat(m[1]);
          }
          if (dur <= 0 && p.name) {
            const norm = String(p.name).replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1728));
            const mMonth = norm.match(/(\d+)\s*ماهه?/i);
            if (mMonth) dur = parseInt(mMonth[1]) * 30;
            const mDay = norm.match(/(\d+)\s*روزه?/i);
            if (mDay) dur = parseInt(mDay[1]);
          }
          let pType = p.panelType;
          if (!pType) {
            if (p.panel6InboundIds && p.panel6InboundIds.length > 0) pType = "panel6";
            else if (p.panel5InboundIds && p.panel5InboundIds.length > 0) pType = "panel5";
            else if (p.panel4InboundIds && p.panel4InboundIds.length > 0) pType = "panel4";
            else if (sanitized.activePanelMode && sanitized.activePanelMode !== "xui") pType = sanitized.activePanelMode;
            else pType = "sanaei";
          }
          return {
            ...p,
            id: String(p.id),
            name: p.name || "محصول بدون نام",
            price: Number(p.price || 0),
            volumeGb: vol,
            durationDays: dur,
            panelType: pType
          };
        });
    }

    // Sanitize categories
    if (!Array.isArray(sanitized.categories)) {
      sanitized.categories = [];
    } else {
      sanitized.categories = sanitized.categories
        .filter((c: any) => c && c.id)
        .map((c: any) => ({
          ...c,
          id: String(c.id),
          name: c.name || 'دسته'
        }));
    }

    // Sanitize adminIds
    if (!Array.isArray(sanitized.adminIds)) {
      sanitized.adminIds = [];
    } else {
      sanitized.adminIds = sanitized.adminIds.map((id: any) => Number(id)).filter((id: number) => !isNaN(id));
    }

    // Sanitize coupons
    if (!Array.isArray(sanitized.coupons)) {
      sanitized.coupons = [];
    }

    // Sanitize freeTestOptions & free test quota defaults
    if (!Array.isArray(sanitized.freeTestOptions)) {
      sanitized.freeTestOptions = [];
    } else {
      sanitized.freeTestOptions = sanitized.freeTestOptions
        .filter((opt: any) => opt && (opt.id || opt.name))
        .map((opt: any, idx: number) => ({
          id: opt.id ? String(opt.id) : `ft_${Date.now()}_${idx}`,
          name: String(opt.name || 'تست رایگان').trim(),
          categoryId: opt.categoryId ? String(opt.categoryId) : undefined,
          panelType: (opt.panelType ? String(opt.panelType).trim() : 'sanaei') as PanelType,
          volumeGb: Math.max(0.05, Number(opt.volumeGb || sanitized.freeTestVolumeGb || 1)),
          durationDays: Math.max(1, Number(opt.durationDays || sanitized.freeTestDurationDays || 1)),
          inboundIds: Array.isArray(opt.inboundIds) ? opt.inboundIds : undefined,
          rebeccaInboundTags: Array.isArray(opt.rebeccaInboundTags) ? opt.rebeccaInboundTags : undefined,
          panel4InboundIds: Array.isArray(opt.panel4InboundIds) ? opt.panel4InboundIds : undefined,
          panel5InboundIds: Array.isArray(opt.panel5InboundIds) ? opt.panel5InboundIds : undefined,
          panel6InboundIds: Array.isArray(opt.panel6InboundIds) ? opt.panel6InboundIds : undefined,
          enabled: opt.enabled !== false,
        }));
    }
    if (sanitized.freeTestUseProductCategories === undefined) {
      sanitized.freeTestUseProductCategories = true;
    } else {
      sanitized.freeTestUseProductCategories = Boolean(sanitized.freeTestUseProductCategories);
    }
    sanitized.freeTestSplitPanels = Boolean(sanitized.freeTestSplitPanels);
    if (sanitized.freeTestMaxPerUser === undefined || isNaN(Number(sanitized.freeTestMaxPerUser))) {
      sanitized.freeTestMaxPerUser = 1;
    } else {
      sanitized.freeTestMaxPerUser = Math.max(-1, Math.floor(Number(sanitized.freeTestMaxPerUser)));
    }
    if (sanitized.freeTestDefaultSellerQuota === undefined || isNaN(Number(sanitized.freeTestDefaultSellerQuota))) {
      sanitized.freeTestDefaultSellerQuota = 0;
    } else {
      sanitized.freeTestDefaultSellerQuota = Math.max(-1, Math.floor(Number(sanitized.freeTestDefaultSellerQuota)));
    }

    // Sanitize pendingPayments & prune abandoned entries older than 14 days (and strip heavy receiptBase64 > 48h old)
    if (!Array.isArray(sanitized.pendingPayments)) {
      sanitized.pendingPayments = [];
    } else {
      const maxPendingAgeMs = 14 * 24 * 60 * 60 * 1000;
      const maxReceiptBase64AgeMs = 48 * 60 * 60 * 1000;
      const nowTs = Date.now();
      sanitized.pendingPayments = sanitized.pendingPayments
        .filter((p: any) => p && p.id && (!p.timestamp || nowTs - Number(p.timestamp) <= maxPendingAgeMs))
        .slice(-200)
        .map((p: any) => {
          if (p.receiptBase64 && p.timestamp && nowTs - Number(p.timestamp) > maxReceiptBase64AgeMs) {
            const { receiptBase64: _stripped, ...rest } = p;
            return rest;
          }
          return p;
        });
    }

    // Strip heavy base64 receipt images from already-processed (approved/rejected) reseller bot orders to keep RAM & db.json lean
    if (Array.isArray(sanitized.users)) {
      for (const u of sanitized.users) {
        if (u?.sellerBot && Array.isArray(u.sellerBot.orders)) {
          for (const ord of u.sellerBot.orders) {
            if (ord && ord.receiptBase64 && ord.status && ord.status !== 'pending') {
              delete ord.receiptBase64;
            }
          }
        }
      }
    }

    // Sanitize panel4 to prevent losing credentials or storing masked passwords
    const rawP4 = (rawState && typeof rawState.panel4 === 'object' && rawState.panel4 !== null) ? rawState.panel4 : {};
    const defP4 = defaultState.panel4 || {};
    sanitized.panel4 = {
      ...defP4,
      ...rawP4,
      url: (rawP4.url && String(rawP4.url).trim() !== '') ? String(rawP4.url).trim() : defP4.url,
      username: (rawP4.username && String(rawP4.username).trim() !== '') ? String(rawP4.username).trim() : defP4.username,
      password: (rawP4.password && String(rawP4.password).trim() !== '' && rawP4.password !== '********') ? String(rawP4.password).trim() : defP4.password,
      apiKey: (rawP4.apiKey && String(rawP4.apiKey).trim() !== '' && rawP4.apiKey !== '********') ? String(rawP4.apiKey).trim() : defP4.apiKey,
      inboundId: rawP4.inboundId !== undefined && rawP4.inboundId !== '' ? rawP4.inboundId : defP4.inboundId,
      inboundIds: Array.isArray(rawP4.inboundIds) && rawP4.inboundIds.length > 0 ? rawP4.inboundIds : defP4.inboundIds,
      enabled: rawP4.enabled !== undefined ? Boolean(rawP4.enabled) : true
    };

    // Sanitize panel5 to prevent losing credentials or storing masked secrets
    const rawP5 = (rawState && typeof rawState.panel5 === 'object' && rawState.panel5 !== null) ? rawState.panel5 : {};
    const defP5 = defaultState.panel5 || {};
    sanitized.panel5 = {
      ...defP5,
      ...rawP5,
      url: (rawP5.url && String(rawP5.url).trim() !== '') ? String(rawP5.url).trim() : (defP5.url || ''),
      username: (rawP5.username && String(rawP5.username).trim() !== '') ? String(rawP5.username).trim() : (defP5.username || ''),
      password: (rawP5.password && String(rawP5.password).trim() !== '' && rawP5.password !== '********') ? String(rawP5.password).trim() : (defP5.password || ''),
      apiKey: (rawP5.apiKey && String(rawP5.apiKey).trim() !== '' && rawP5.apiKey !== '********') ? String(rawP5.apiKey).trim() : (defP5.apiKey || ''),
      subUrlBase: (rawP5.subUrlBase && String(rawP5.subUrlBase).trim() !== '') ? String(rawP5.subUrlBase).trim() : (defP5.subUrlBase || ''),
      inboundId: rawP5.inboundId !== undefined && rawP5.inboundId !== '' ? rawP5.inboundId : defP5.inboundId,
      inboundIds: Array.isArray(rawP5.inboundIds) && rawP5.inboundIds.length > 0 ? rawP5.inboundIds : defP5.inboundIds,
      enabled: rawP5.enabled !== undefined ? Boolean(rawP5.enabled) : true
    };

    // Sanitize panel6 to prevent losing credentials or storing masked secrets
    const rawP6 = (rawState && typeof rawState.panel6 === 'object' && rawState.panel6 !== null) ? rawState.panel6 : {};
    const defP6 = defaultState.panel6 || {};
    sanitized.panel6 = {
      ...defP6,
      ...rawP6,
      url: (rawP6.url && String(rawP6.url).trim() !== '') ? String(rawP6.url).trim() : (defP6.url || ''),
      username: (rawP6.username && String(rawP6.username).trim() !== '') ? String(rawP6.username).trim() : (defP6.username || ''),
      password: (rawP6.password && String(rawP6.password).trim() !== '' && rawP6.password !== '********') ? String(rawP6.password).trim() : (defP6.password || ''),
      apiKey: (rawP6.apiKey && String(rawP6.apiKey).trim() !== '' && rawP6.apiKey !== '********') ? String(rawP6.apiKey).trim() : (defP6.apiKey || ''),
      subUrlBase: (rawP6.subUrlBase && String(rawP6.subUrlBase).trim() !== '') ? String(rawP6.subUrlBase).trim() : (defP6.subUrlBase || ''),
      inboundId: rawP6.inboundId !== undefined && rawP6.inboundId !== '' ? rawP6.inboundId : defP6.inboundId,
      inboundIds: Array.isArray(rawP6.inboundIds) && rawP6.inboundIds.length > 0 ? rawP6.inboundIds : defP6.inboundIds,
      enabled: rawP6.enabled !== undefined ? Boolean(rawP6.enabled) : true
    };

    // Preserve and sanitize per-panel custom volume pricing settings if defined
    if (rawState && typeof rawState.customVolumePanelSettings === 'object' && rawState.customVolumePanelSettings !== null) {
      const validKeys: CustomVolumePanelKey[] = ['sanaei', 'rebecca', 'mrocean', 'panel4', 'panel5', 'panel6'];
      const cleanedPanelSettings: Partial<Record<CustomVolumePanelKey, CustomVolumePanelSetting>> = {};
      for (const k of validKeys) {
        const entry = rawState.customVolumePanelSettings[k];
        if (entry && typeof entry === 'object') {
          const parsedPrice = Number(entry.pricePerGb);
          cleanedPanelSettings[k] = {
            enabled: entry.enabled !== false,
            pricePerGb: Number.isFinite(parsedPrice) && parsedPrice >= 0 ? Math.round(parsedPrice) : (Number(sanitized.customVolumePricePerGb) || 3000),
            ...(entry.label && String(entry.label).trim() ? { label: String(entry.label).trim() } : {})
          };
        }
      }
      sanitized.customVolumePanelSettings = cleanedPanelSettings;
    }

    return sanitized;
  }

  private load() {
    let dbExistedOnDisk = false;
    let loadFailed = false;
    try {
      if (fs.existsSync(DB_PATH)) {
        dbExistedOnDisk = true;
        const data = fs.readFileSync(DB_PATH, 'utf-8');
        const parsed = JSON.parse(data);
        this.state = this.sanitizeState(parsed);
      }
    } catch (e) {
      loadFailed = true;
      console.error('Failed to load db.json', e);
      try {
        if (fs.existsSync(DB_PATH)) {
          fs.copyFileSync(DB_PATH, `${DB_PATH}.corrupt.${Date.now()}.bak`);
        }
      } catch {}
      this.state = { ...defaultState };
    }

    // Auto-Recovery Guard: If db.json contains dummy or empty bot token (or is missing/corrupt), check backups to restore real data
    if (isDummyOrEmptyToken(this.state.botToken)) {
      const candidatePaths: string[] = [];

      const collectBackupsFromDir = (dir: string) => {
        if (!fs.existsSync(dir)) return;
        try {
          const files = fs.readdirSync(dir)
            .filter(f => f.startsWith('backup_') && f.endsWith('.json'))
            .map(f => path.join(dir, f))
            .sort((a, b) => {
              try { return fs.statSync(b).mtime.getTime() - fs.statSync(a).mtime.getTime(); } catch { return 0; }
            });
          candidatePaths.push(...files);
        } catch {}
      };

      // Priority 1: External safe backups that survive git reset --hard
      candidatePaths.push(
        SAFE_EXTERNAL_BACKUP_PATH,
        '/root/.sanaei_safe_db_backup.json',
        '/tmp/sanaei_db_backup.json',
        '/tmp/db.json.bak',
        path.join(APP_ROOT, 'db.json.bak'),
        path.join(APP_ROOT, '..', 'db.json.bak'),
        '/tmp/sanaei_backup.json',
        '/tmp/sanaei-bot-db.json',
        '/tmp/db_backup.json',
        '/root/db.json.bak',
        '/root/sanaei-bot/db.json.bak',
        '/root/Bot-sana/db.json.bak',
        '/root/sanaei-bot/db.json',
        '/root/Bot-sana/db.json'
      );

      // Priority 2: Timestamped backups folder across known locations
      collectBackupsFromDir(path.join(APP_ROOT, 'backups'));
      collectBackupsFromDir('/root/sanaei-bot/backups');
      collectBackupsFromDir('/root/Bot-sana/backups');

      const seenPaths = new Set<string>();
      for (const bPath of candidatePaths) {
        const resolved = path.resolve(bPath);
        if (resolved === path.resolve(DB_PATH) || seenPaths.has(resolved)) continue;
        seenPaths.add(resolved);

        if (fs.existsSync(resolved)) {
          try {
            const rawContent = fs.readFileSync(resolved, 'utf8');
            const candidateParsed = JSON.parse(rawContent);
            const token = candidateParsed.botToken ? String(candidateParsed.botToken).trim() : '';
            if (!isDummyOrEmptyToken(token)) {
              console.log(`[Database Recovery] Successfully restored database and bot token from backup: ${resolved}`);
              this.state = this.sanitizeState(candidateParsed);
              this.saveImmediate();
              break;
            }
          } catch {}
        }
      }

      if (isDummyOrEmptyToken(this.state.botToken)) {
        const envToken = (process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim();
        if (!isDummyOrEmptyToken(envToken)) {
          this.state.botToken = envToken;
          this.saveImmediate();
          console.log('[Database Recovery] Restored botToken from environment variable.');
        } else if (!dbExistedOnDisk && !loadFailed) {
          this.saveImmediate();
        }
      }
    } else {
      // Loaded a real non-dummy database; immediately ensure safe external snapshot is synced
      this.syncExternalSafeBackup(true);
    }
  }

  private lastExternalSafeBackupTime = 0;
  private isWritingExternalBackup = false;

  private syncExternalSafeBackup(force: boolean = false, preSerializedData?: string) {
    try {
      if (isDummyOrEmptyToken(this.state?.botToken)) return;
      if (this.isWritingExternalBackup) return;
      const now = Date.now();
      if (!force && now - this.lastExternalSafeBackupTime < 30000) return;
      this.lastExternalSafeBackupTime = now;
      this.isWritingExternalBackup = true;
      const tmpSafe = `${SAFE_EXTERNAL_BACKUP_PATH}.tmp`;
      const payload = preSerializedData ?? JSON.stringify(this.state);
      fs.writeFile(tmpSafe, payload, 'utf8', (err) => {
        if (!err) {
          fs.rename(tmpSafe, SAFE_EXTERNAL_BACKUP_PATH, () => {
            this.isWritingExternalBackup = false;
          });
        } else {
          this.isWritingExternalBackup = false;
        }
      });
    } catch {
      this.isWritingExternalBackup = false;
    }
  }

  private lastBackupTime = 0;

  private triggerAutoBackup() {
    try {
      const now = Date.now();
      // Wait at least 1 minute between auto-backups to prevent disk spam
      if (now - this.lastBackupTime < 60000) {
        return;
      }
      this.lastBackupTime = now;

      const BACKUPS_DIR = path.join(APP_ROOT, 'backups');
      if (!fs.existsSync(BACKUPS_DIR)) {
        fs.mkdirSync(BACKUPS_DIR, { recursive: true });
      }

      const timestamp = new Date().toISOString()
        .replace(/T/, '_')
        .replace(/\..+/, '')
        .replace(/:/g, '-');
      const backupPath = path.join(BACKUPS_DIR, `backup_auto_${timestamp}.json`);
      
      fs.writeFileSync(backupPath, JSON.stringify(this.state, null, 2), 'utf8');
      console.log(`[Backup Engine] Auto snapshot saved: backup_auto_${timestamp}.json`);

      // Keep only the last 20 backups overall
      const files = fs.readdirSync(BACKUPS_DIR)
        .filter(f => f.startsWith('backup_') && f.endsWith('.json'))
        .map(f => {
          const filePath = path.join(BACKUPS_DIR, f);
          return { name: f, path: filePath, time: fs.statSync(filePath).mtime.getTime() };
        })
        .sort((a, b) => b.time - a.time);

      if (files.length > 20) {
        const toDelete = files.slice(20);
        for (const item of toDelete) {
          try {
            fs.unlinkSync(item.path);
            console.log(`[Backup Engine] Pruned outdated snapshot: ${item.name}`);
          } catch (delErr) {}
        }
      }
    } catch (err: any) {
      console.error('[Backup Engine] Failed to save auto backup snapshot:', err.message);
    }
  }

  public createManualBackup() {
    try {
      const BACKUPS_DIR = path.join(APP_ROOT, 'backups');
      if (!fs.existsSync(BACKUPS_DIR)) {
        fs.mkdirSync(BACKUPS_DIR, { recursive: true });
      }

      const timestamp = new Date().toISOString()
        .replace(/T/, '_')
        .replace(/\..+/, '')
        .replace(/:/g, '-');
      const filename = `backup_manual_${timestamp}.json`;
      const backupPath = path.join(BACKUPS_DIR, filename);
      
      fs.writeFileSync(backupPath, JSON.stringify(this.state, null, 2), 'utf8');
      console.log(`[Backup Engine] Manual restore point created: ${filename}`);
      return filename;
    } catch (err: any) {
      console.error('[Backup Engine] Manual backup creation failed:', err.message);
      throw err;
    }
  }

  private saveTimer: NodeJS.Timeout | null = null;
  private pendingSave = false;
  private isWritingDb = false;
  private dirtyAfterWrite = false;

  public saveImmediate() {
    try {
      if (this.saveTimer) {
        clearTimeout(this.saveTimer);
        this.saveTimer = null;
      }
      this.pendingSave = false;
      this.dirtyAfterWrite = false;
      const data = JSON.stringify(this.state);
      const tempPath = `${DB_PATH}.sync.tmp`;
      fs.writeFileSync(tempPath, data, 'utf8');
      fs.renameSync(tempPath, DB_PATH);
      this.syncExternalSafeBackup(false, data);
    } catch (e: any) {
      console.error('Failed to save db.json immediately:', e.message);
    }
  }

  private flushAsyncWrite() {
    if (this.isWritingDb) {
      this.dirtyAfterWrite = true;
      return;
    }
    this.isWritingDb = true;
    this.dirtyAfterWrite = false;
    try {
      const data = JSON.stringify(this.state);
      const tempPath = `${DB_PATH}.tmp`;
      fs.writeFile(tempPath, data, 'utf8', (err) => {
        if (!err) {
          fs.rename(tempPath, DB_PATH, (renameErr) => {
            if (renameErr) {
              try {
                fs.writeFileSync(DB_PATH, data, 'utf8');
              } catch (fallbackErr: any) {
                console.error('Failed fallback write to db.json:', fallbackErr?.message || fallbackErr);
              }
            }
            this.isWritingDb = false;
            this.syncExternalSafeBackup(false, data);
            if (this.dirtyAfterWrite) {
              this.dirtyAfterWrite = false;
              this.save();
            }
          });
        } else {
          try {
            fs.writeFileSync(DB_PATH, data, 'utf8');
          } catch (fallbackErr: any) {
            console.error('Failed fallback write to db.json:', fallbackErr?.message || fallbackErr);
          }
          this.isWritingDb = false;
          this.syncExternalSafeBackup(false, data);
          if (this.dirtyAfterWrite) {
            this.dirtyAfterWrite = false;
            this.save();
          }
        }
      });
    } catch (e: any) {
      this.isWritingDb = false;
      console.error('Failed to save db.json asynchronously:', e.message);
    }
  }

  private save() {
    if (this.isWritingDb) {
      this.dirtyAfterWrite = true;
      return;
    }
    if (this.pendingSave) return;
    this.pendingSave = true;

    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
    }

    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.pendingSave = false;
      this.flushAsyncWrite();
    }, 350);
  }

  public getAppRoot(): string {
    return APP_ROOT;
  }

  public getDbPath(): string {
    return DB_PATH;
  }

  public getState() {
    return this.state;
  }

  public restoreFullState(rawState: any): AppState {
    const cleanState = this.sanitizeState(rawState);
    this.state = cleanState;
    this.rebuildUserMap();
    this.saveImmediate();
    return this.state;
  }

  public updateState(partial: Partial<AppState>) {
    if (Array.isArray(partial.pendingPayments)) {
      const maxPendingAgeMs = 14 * 24 * 60 * 60 * 1000;
      const nowTs = Date.now();
      partial = {
        ...partial,
        pendingPayments: partial.pendingPayments
          .filter((p: any) => p && p.id && (!p.timestamp || nowTs - Number(p.timestamp) <= maxPendingAgeMs))
          .slice(-200)
      };
    }
    this.state = { ...this.state, ...partial };
    if (partial.users) {
      this.rebuildUserMap();
    }
    this.save();
  }

  public saveUser(user: User) {
    const cid = Number(user.chatId);
    user.chatId = cid;
    const existing = this.userMap.get(cid);
    if (!existing) {
      const idx = this.state.users.findIndex(u => Number(u.chatId) === cid);
      if (idx >= 0) {
        this.state.users[idx] = user;
      } else {
        this.state.users.push(user);
      }
    } else if (existing !== user) {
      const idx = this.state.users.findIndex(u => Number(u.chatId) === cid);
      if (idx >= 0) {
        this.state.users[idx] = user;
      }
    }
    this.userMap.set(cid, user);
    this.save();
  }

  public getUser(chatId: number): User | undefined {
    const cid = Number(chatId);
    const cached = this.userMap.get(cid);
    if (cached) return cached;
    const found = this.state.users.find(u => Number(u.chatId) === cid);
    if (found) {
      this.userMap.set(cid, found);
    }
    return found;
  }

  public getUserByUsername(username: string): User | undefined {
    const cleanUsername = username.replace('@', '').toLowerCase();
    return this.state.users.find(u => u.username?.toLowerCase() === cleanUsername);
  }
}

export function recordUserTransaction(
  user: User,
  tx: {
    type: UserTransaction['type'];
    amount: number;
    direction: 'debit' | 'credit';
    description: string;
    configName?: string;
    volumeGb?: number;
    balanceAfter?: number;
    debtAfter?: number;
    createdAt?: string;
  }
): UserTransaction {
  user.transactions = user.transactions || [];
  const newTx: UserTransaction = {
    id: `tx_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    type: tx.type,
    amount: tx.amount,
    direction: tx.direction,
    description: tx.description,
    configName: tx.configName,
    volumeGb: tx.volumeGb,
    balanceAfter: tx.balanceAfter !== undefined ? tx.balanceAfter : user.balance,
    debtAfter: tx.debtAfter !== undefined ? tx.debtAfter : user.debt,
    createdAt: tx.createdAt || new Date().toISOString()
  };
  user.transactions.push(newTx);
  return newTx;
}

export function generateSellerApiKey(chatId: number): string {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let rand = '';
  for (let i = 0; i < 24; i++) {
    rand += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `sk_seller_${chatId}_${rand}`;
}

export function ensureSellerApiKey(user: User, saveIfChanged = true): string {
  if (!user.apiKey) {
    user.apiKey = generateSellerApiKey(user.chatId);
    if (user.apiEnabled === undefined) {
      user.apiEnabled = true;
    }
    if (saveIfChanged) {
      db.saveUser(user);
    }
  }
  return user.apiKey;
}

export const db = new Database();

