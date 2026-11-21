import { AppState, FreeTestOption, PanelType, SellerBotConfig, User } from './db.js';
import { isMrOceanPanel, isPanel4, isRebeccaPanel, isSanaeiPanel } from './multiPanel.js';

export type SinglePanelKey = 'sanaei' | 'rebecca' | 'mrocean' | 'panel4';

export interface ResolvedFreeTestOption {
  id: string;
  name: string;
  categoryId?: string;
  categoryName?: string;
  panelType: PanelType;
  panels: SinglePanelKey[];
  panelLabel: string;
  volumeGb: number;
  durationDays: number;
  inboundIds?: (number | string)[];
  rebeccaInboundTags?: string[];
  panel4InboundIds?: (number | string)[];
  enabled: boolean;
  isDefaultFallback?: boolean;
}

export interface UserTestQuotaInfo {
  used: number;
  limit: number; // 0 = unlimited, -1 = blocked/disabled, >0 = exact max count
  remaining: number | null; // null = unlimited
  blocked: boolean;
  canTake: boolean;
  isCustomLimit: boolean;
}

export interface BuyerTestQuotaInfo {
  buyerUsed: number;
  buyerLimit: number; // 0 = unlimited, -1 = disabled, >0 = exact max
  buyerRemaining: number | null;
  botUsed: number;
  botLimit: number; // 0 = no separate bot cap
  botRemaining: number | null;
  sellerQuota: UserTestQuotaInfo;
  canTake: boolean;
  reason?: string;
}

const PANEL_LABELS: Record<SinglePanelKey, string> = {
  sanaei: 'سنایی',
  rebecca: 'ربکا',
  mrocean: 'مستر اوشن',
  panel4: 'پنل ۴',
};

export function panelTypeToPanels(panelType?: PanelType | string): SinglePanelKey[] {
  const panels: SinglePanelKey[] = [];
  if (isSanaeiPanel(panelType)) panels.push('sanaei');
  if (isRebeccaPanel(panelType)) panels.push('rebecca');
  if (isMrOceanPanel(panelType)) panels.push('mrocean');
  if (isPanel4(panelType)) panels.push('panel4');
  return panels.length > 0 ? panels : ['sanaei'];
}

export function panelsToPanelType(panels: string[]): PanelType {
  const order: SinglePanelKey[] = ['sanaei', 'rebecca', 'mrocean', 'panel4'];
  const unique = order.filter((p) => panels.includes(p));
  if (unique.length === 0) return 'sanaei';
  if (unique.length === 4) return 'all';
  return unique.join('_') as PanelType;
}

export function formatPanelsLabel(panelType?: PanelType | string): string {
  const panels = panelTypeToPanels(panelType);
  if (panels.length === 4) return 'هر ۴ پنل همزمان';
  return panels.map((p) => PANEL_LABELS[p]).join(' + ');
}

export function getEffectiveFreeTestOptions(
  state: AppState,
  allowedOptionIds?: string[]
): ResolvedFreeTestOption[] {
  const categoriesMap = new Map<string, string>();
  for (const cat of state.categories || []) {
    if (cat?.id) categoriesMap.set(String(cat.id), cat.name || String(cat.id));
  }

  const configured = Array.isArray(state.freeTestOptions)
    ? state.freeTestOptions.filter((o) => o && o.enabled !== false)
    : [];

  let resolved: ResolvedFreeTestOption[] = [];

  if (configured.length > 0) {
    resolved = configured.map((opt: FreeTestOption, idx: number) => {
      const catName = opt.categoryId ? categoriesMap.get(String(opt.categoryId)) : undefined;
      const pType = (opt.panelType || state.freeTestPanel || 'sanaei') as PanelType;
      const panels = panelTypeToPanels(pType);
      return {
        id: String(opt.id || `ft_${idx}`),
        name: String(opt.name || catName || 'تست رایگان').trim(),
        categoryId: opt.categoryId ? String(opt.categoryId) : undefined,
        categoryName: catName,
        panelType: pType,
        panels,
        panelLabel: formatPanelsLabel(pType),
        volumeGb: Math.max(0.05, Number(opt.volumeGb || state.freeTestVolumeGb || 1)),
        durationDays: Math.max(1, Number(opt.durationDays || state.freeTestDurationDays || 1)),
        inboundIds:
          Array.isArray(opt.inboundIds) && opt.inboundIds.length > 0
            ? opt.inboundIds
            : state.freeTestInboundIds,
        rebeccaInboundTags:
          Array.isArray(opt.rebeccaInboundTags) && opt.rebeccaInboundTags.length > 0
            ? opt.rebeccaInboundTags
            : (state.freeTestRebeccaTags || state.freeTestRebeccaInbounds),
        panel4InboundIds:
          Array.isArray(opt.panel4InboundIds) && opt.panel4InboundIds.length > 0
            ? opt.panel4InboundIds
            : state.freeTestPanel4InboundIds,
        enabled: true,
      };
    });
  } else {
    const defaultPanel = (state.freeTestPanel || 'sanaei') as PanelType;
    resolved = [
      {
        id: 'default',
        name: 'تست رایگان',
        panelType: defaultPanel,
        panels: panelTypeToPanels(defaultPanel),
        panelLabel: formatPanelsLabel(defaultPanel),
        volumeGb: Math.max(0.05, Number(state.freeTestVolumeGb || 1)),
        durationDays: Math.max(1, Number(state.freeTestDurationDays || 1)),
        inboundIds: state.freeTestInboundIds,
        rebeccaInboundTags: state.freeTestRebeccaTags || state.freeTestRebeccaInbounds,
        panel4InboundIds: state.freeTestPanel4InboundIds,
        enabled: true,
        isDefaultFallback: true,
      },
    ];
  }

  if (Array.isArray(allowedOptionIds) && allowedOptionIds.length > 0) {
    const allowedSet = new Set(allowedOptionIds.map((id) => String(id)));
    const filtered = resolved.filter((opt) => allowedSet.has(opt.id));
    if (filtered.length > 0) {
      return filtered;
    }
  }

  return resolved;
}

export function getUsedTestCount(entity?: { testUsed?: boolean; testCount?: number } | null): number {
  if (!entity) return 0;
  if (typeof entity.testCount === 'number' && !isNaN(entity.testCount) && entity.testCount >= 0) {
    return Math.floor(entity.testCount);
  }
  return entity.testUsed ? 1 : 0;
}

export function getUserTestQuotaInfo(user: User, state: AppState): UserTestQuotaInfo {
  const used = getUsedTestCount(user);
  const hasCustomLimit =
    user.freeTestLimit !== undefined &&
    user.freeTestLimit !== null &&
    !isNaN(Number(user.freeTestLimit));

  let limit: number;
  if (hasCustomLimit) {
    limit = Math.floor(Number(user.freeTestLimit));
  } else if (user.isSeller) {
    limit =
      state.freeTestDefaultSellerQuota !== undefined && !isNaN(Number(state.freeTestDefaultSellerQuota))
        ? Math.floor(Number(state.freeTestDefaultSellerQuota))
        : 0; // 0 = unlimited for resellers by default
  } else {
    limit =
      state.freeTestMaxPerUser !== undefined && !isNaN(Number(state.freeTestMaxPerUser))
        ? Math.floor(Number(state.freeTestMaxPerUser))
        : 1; // 1 for regular users by default
  }

  if (limit < 0) {
    return {
      used,
      limit,
      remaining: 0,
      blocked: true,
      canTake: false,
      isCustomLimit: hasCustomLimit,
    };
  }

  if (limit === 0) {
    return {
      used,
      limit: 0,
      remaining: null,
      blocked: false,
      canTake: true,
      isCustomLimit: hasCustomLimit,
    };
  }

  const remaining = Math.max(0, limit - used);
  return {
    used,
    limit,
    remaining,
    blocked: false,
    canTake: remaining > 0,
    isCustomLimit: hasCustomLimit,
  };
}

export function getSellerBotFreeTestUsage(seller: User): number {
  const orders = seller?.sellerBot?.orders;
  if (!Array.isArray(orders)) return 0;
  return orders.filter((o) => o && o.type === 'free_test' && o.status === 'approved').length;
}

export function getBuyerTestQuotaInfo(
  buyer: { testUsed?: boolean; testCount?: number } | undefined,
  botCfg: SellerBotConfig,
  seller: User,
  state: AppState
): BuyerTestQuotaInfo {
  const buyerUsed = getUsedTestCount(buyer);
  const buyerLimit =
    botCfg.freeTestMaxPerBuyer !== undefined && !isNaN(Number(botCfg.freeTestMaxPerBuyer))
      ? Math.floor(Number(botCfg.freeTestMaxPerBuyer))
      : 1;

  const botUsed = getSellerBotFreeTestUsage(seller);
  const botLimit =
    botCfg.freeTestTotalLimit !== undefined && !isNaN(Number(botCfg.freeTestTotalLimit))
      ? Math.floor(Number(botCfg.freeTestTotalLimit))
      : 0;

  const sellerQuota = getUserTestQuotaInfo(seller, state);

  const buyerRemaining = buyerLimit < 0 ? 0 : buyerLimit === 0 ? null : Math.max(0, buyerLimit - buyerUsed);
  const botRemaining = botLimit < 0 ? 0 : botLimit === 0 ? null : Math.max(0, botLimit - botUsed);

  let canTake = true;
  let reason: string | undefined;

  if (sellerQuota.blocked || !sellerQuota.canTake) {
    canTake = false;
    reason = '❌ سهمیه تست رایگان این فروشگاه به پایان رسیده است. لطفاً با پشتیبانی فروشگاه تماس بگیرید.';
  } else if (botLimit < 0 || (botLimit > 0 && botUsed >= botLimit)) {
    canTake = false;
    reason = '❌ سقف مجاز ارائه تست رایگان در این ربات به پایان رسیده است. لطفاً با پشتیبانی تماس بگیرید.';
  } else if (buyerLimit < 0) {
    canTake = false;
    reason = '❌ دریافت تست رایگان در این ربات غیرفعال است.';
  } else if (buyerLimit > 0 && buyerUsed >= buyerLimit) {
    canTake = false;
    reason =
      buyerLimit === 1
        ? '⚠️ شما قبلاً اکانت تست رایگان خود را دریافت کرده‌اید!'
        : `⚠️ شما حداکثر سهمیه مجاز تست رایگان خود (${buyerUsed} از ${buyerLimit} بار) را استفاده کرده‌اید!`;
  }

  return {
    buyerUsed,
    buyerLimit,
    buyerRemaining,
    botUsed,
    botLimit,
    botRemaining,
    sellerQuota,
    canTake,
    reason,
  };
}

export function incrementUserTestCount(user: User, state: AppState): void {
  const nextCount = getUsedTestCount(user) + 1;
  user.testCount = nextCount;
  const quota = getUserTestQuotaInfo(user, state);
  // Keep legacy testUsed accurate: true if user reached/exceeded quota or has taken at least one test when limit=1
  user.testUsed = quota.limit > 0 ? nextCount >= quota.limit : nextCount > 0;
}

export function formatQuotaSummaryFa(quota: UserTestQuotaInfo): string {
  if (quota.blocked) return 'غیرفعال (مسدود)';
  if (quota.limit === 0) return `${quota.used} بار استفاده شده (نامحدود)`;
  return `${quota.used} از ${quota.limit} بار (باقی‌مانده: ${quota.remaining})`;
}
