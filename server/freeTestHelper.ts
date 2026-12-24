import { AppState, FreeTestOption, PanelType, SellerBotConfig, User } from './db.js';
import { isMrOceanPanel, isPanel4, isPanel5, isPanel6, isRebeccaPanel, isSanaeiPanel } from './multiPanel.js';

export type SinglePanelKey = 'sanaei' | 'rebecca' | 'mrocean' | 'panel4' | 'panel5' | 'panel6';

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
  panel5InboundIds?: (number | string)[];
  panel6InboundIds?: (number | string)[];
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
  panel5: 'پاسارگاد (پنل ۵)',
  panel6: 'پاسارگاد ۲ (پنل ۶)',
};

export function panelTypeToPanels(panelType?: PanelType | string): SinglePanelKey[] {
  const panels: SinglePanelKey[] = [];
  if (isSanaeiPanel(panelType)) panels.push('sanaei');
  if (isRebeccaPanel(panelType)) panels.push('rebecca');
  if (isMrOceanPanel(panelType)) panels.push('mrocean');
  if (isPanel4(panelType)) panels.push('panel4');
  if (isPanel5(panelType)) panels.push('panel5');
  if (isPanel6(panelType)) panels.push('panel6');
  return panels.length > 0 ? panels : ['sanaei'];
}

export function panelsToPanelType(panels: string[]): PanelType {
  const order: SinglePanelKey[] = ['sanaei', 'rebecca', 'mrocean', 'panel4', 'panel5', 'panel6'];
  const unique = order.filter((p) => panels.includes(p));
  if (unique.length === 0) return 'sanaei';
  if (unique.length === 6) return 'all';
  return unique.join('_') as PanelType;
}

export function formatPanelsLabel(panelType?: PanelType | string): string {
  const panels = panelTypeToPanels(panelType);
  if (panels.length === 6) return 'هر ۶ پنل همزمان';
  return panels.map((p) => PANEL_LABELS[p]).join(' + ');
}

export function isPanelConfiguredInState(state: AppState, panel: SinglePanelKey): boolean {
  switch (panel) {
    case 'sanaei':
      return Boolean(state.panel?.url && state.panel?.username);
    case 'rebecca':
      return Boolean(
        state.rebeccaPanel?.url &&
          (state.rebeccaPanel?.username || state.rebeccaPanel?.apiKey) &&
          state.rebeccaPanel?.enabled !== false
      );
    case 'mrocean':
      return Boolean(
        state.mroceanPanel?.url &&
          (state.mroceanPanel?.apiKey || state.mroceanPanel?.username) &&
          state.mroceanPanel?.enabled !== false
      );
    case 'panel4':
      return Boolean(
        state.panel4?.url &&
          (state.panel4?.apiKey || state.panel4?.username) &&
          state.panel4?.enabled !== false
      );
    case 'panel5':
      return Boolean(
        state.panel5?.url &&
          (state.panel5?.apiKey || state.panel5?.username) &&
          state.panel5?.enabled !== false
      );
    case 'panel6':
      return Boolean(
        state.panel6?.url &&
          (state.panel6?.apiKey || state.panel6?.username) &&
          state.panel6?.enabled !== false
      );
    default:
      return false;
  }
}

export function getConfiguredPanels(state: AppState): SinglePanelKey[] {
  const order: SinglePanelKey[] = ['sanaei', 'rebecca', 'mrocean', 'panel4', 'panel5', 'panel6'];
  return order.filter((p) => isPanelConfiguredInState(state, p));
}

function dedupeValues<T extends string | number>(arr: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of arr) {
    if (item === undefined || item === null || item === '') continue;
    const key = String(item);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

export function getEffectiveFreeTestOptions(
  state: AppState,
  allowedOptionIds?: string[]
): ResolvedFreeTestOption[] {
  const categoriesMap = new Map<string, string>();
  for (const cat of state.categories || []) {
    if (cat?.id) categoriesMap.set(String(cat.id), cat.name || String(cat.id));
  }

  const allManual = Array.isArray(state.freeTestOptions) ? state.freeTestOptions : [];
  const handledCategoryIds = new Set<string>(
    allManual.filter((o) => o && o.categoryId).map((o) => String(o.categoryId))
  );
  const configured = allManual.filter((o) => o && o.enabled !== false);

  const defaultVolGb = Math.max(0.05, Number(state.freeTestVolumeGb || 1));
  const defaultDurationDays = Math.max(1, Number(state.freeTestDurationDays || 1));
  const globalRebeccaTags = state.freeTestRebeccaTags || state.freeTestRebeccaInbounds;

  const resolved: ResolvedFreeTestOption[] = configured.map((opt: FreeTestOption, idx: number) => {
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
      volumeGb: Math.max(0.05, Number(opt.volumeGb || defaultVolGb)),
      durationDays: Math.max(1, Number(opt.durationDays || defaultDurationDays)),
      inboundIds:
        Array.isArray(opt.inboundIds) && opt.inboundIds.length > 0
          ? opt.inboundIds
          : state.freeTestInboundIds,
      rebeccaInboundTags:
        Array.isArray(opt.rebeccaInboundTags) && opt.rebeccaInboundTags.length > 0
          ? opt.rebeccaInboundTags
          : globalRebeccaTags,
      panel4InboundIds:
        Array.isArray(opt.panel4InboundIds) && opt.panel4InboundIds.length > 0
          ? opt.panel4InboundIds
          : state.freeTestPanel4InboundIds,
      panel5InboundIds:
        Array.isArray(opt.panel5InboundIds) && opt.panel5InboundIds.length > 0
          ? opt.panel5InboundIds
          : state.freeTestPanel5InboundIds,
      panel6InboundIds:
        Array.isArray(opt.panel6InboundIds) && opt.panel6InboundIds.length > 0
          ? opt.panel6InboundIds
          : state.freeTestPanel6InboundIds,
      enabled: true,
    };
  });

  // Automatically derive selectable options from active product groups (categories)
  if (state.freeTestUseProductCategories !== false) {
    const activeCategories = (state.categories || []).filter((c) => c && !c.disabled);
    const activeProducts = (state.products || []).filter((p) => p && !p.disabled);

    activeCategories.forEach((cat, cIdx) => {
      const catId = String(cat.id);
      if (handledCategoryIds.has(catId)) return;

      const catProducts = activeProducts.filter(
        (p) =>
          String(p.categoryId || '').trim().toLowerCase() === catId.trim().toLowerCase() ||
          String(p.categoryId || '').trim().toLowerCase() === String(cat.name || '').trim().toLowerCase()
      );

      let pType: PanelType;
      let inboundIds = state.freeTestInboundIds;
      let rebeccaTags = globalRebeccaTags;
      let panel4Ids = state.freeTestPanel4InboundIds;
      let panel5Ids = state.freeTestPanel5InboundIds;
      let panel6Ids = state.freeTestPanel6InboundIds;

      if (catProducts.length > 0) {
        const panelSet = new Set<SinglePanelKey>();
        const sIds: (number | string)[] = [];
        const rTags: string[] = [];
        const p4Ids: (number | string)[] = [];
        const p5Ids: (number | string)[] = [];
        const p6Ids: (number | string)[] = [];

        for (const p of catProducts) {
          for (const token of panelTypeToPanels(p.panelType || 'sanaei')) {
            panelSet.add(token);
          }
          if (Array.isArray(p.inboundIds) && p.inboundIds.length > 0) {
            sIds.push(...p.inboundIds);
          } else if (p.inboundId !== undefined && p.inboundId !== null && p.inboundId !== '') {
            sIds.push(p.inboundId);
          }
          if (Array.isArray(p.rebeccaInboundTags) && p.rebeccaInboundTags.length > 0) {
            rTags.push(...p.rebeccaInboundTags);
          }
          if (Array.isArray(p.panel4InboundIds) && p.panel4InboundIds.length > 0) {
            p4Ids.push(...p.panel4InboundIds);
          } else if (p.panel4InboundId !== undefined && p.panel4InboundId !== null && p.panel4InboundId !== '') {
            p4Ids.push(p.panel4InboundId);
          }
          if (Array.isArray(p.panel5InboundIds) && p.panel5InboundIds.length > 0) {
            p5Ids.push(...p.panel5InboundIds);
          } else if (p.panel5InboundId !== undefined && p.panel5InboundId !== null && p.panel5InboundId !== '') {
            p5Ids.push(p.panel5InboundId);
          }
          if (Array.isArray(p.panel6InboundIds) && p.panel6InboundIds.length > 0) {
            p6Ids.push(...p.panel6InboundIds);
          } else if (p.panel6InboundId !== undefined && p.panel6InboundId !== null && p.panel6InboundId !== '') {
            p6Ids.push(p.panel6InboundId);
          }
        }

        pType = panelsToPanelType(Array.from(panelSet));
        const dedupS = dedupeValues(sIds);
        const dedupR = dedupeValues(rTags);
        const dedupP4 = dedupeValues(p4Ids);
        const dedupP5 = dedupeValues(p5Ids);
        const dedupP6 = dedupeValues(p6Ids);

        if (dedupS.length > 0) inboundIds = dedupS;
        if (dedupR.length > 0) rebeccaTags = dedupR;
        if (dedupP4.length > 0) panel4Ids = dedupP4;
        if (dedupP5.length > 0) panel5Ids = dedupP5;
        if (dedupP6.length > 0) panel6Ids = dedupP6;
      } else {
        pType = (state.freeTestPanel || 'sanaei') as PanelType;
      }

      const rawId = `c_${catId}`;
      const safeId = rawId.length <= 42 ? rawId : `c_${cIdx}`;
      const panels = panelTypeToPanels(pType);

      resolved.push({
        id: safeId,
        name: String(cat.name || 'گروه محصول').trim(),
        categoryId: catId,
        categoryName: String(cat.name || 'گروه محصول').trim(),
        panelType: pType,
        panels,
        panelLabel: formatPanelsLabel(pType),
        volumeGb: defaultVolGb,
        durationDays: defaultDurationDays,
        inboundIds,
        rebeccaInboundTags: rebeccaTags,
        panel4InboundIds: panel4Ids,
        panel5InboundIds: panel5Ids,
        panel6InboundIds: panel6Ids,
        enabled: true,
      });
    });
  }

  // Optionally split selected test panels into separate selectable options per panel
  if (state.freeTestSplitPanels) {
    const selectedPanels = panelTypeToPanels(state.freeTestPanel || 'sanaei');
    const configuredPanels = getConfiguredPanels(state);
    const usable = configuredPanels.length > 0
      ? selectedPanels.filter((p) => configuredPanels.includes(p))
      : selectedPanels;
    const panelsToOffer = usable.length > 0 ? usable : selectedPanels;

    for (const panelKey of panelsToOffer) {
      const splitId = `panel_${panelKey}`;
      if (resolved.some((r) => r.id === splitId)) continue;
      resolved.push({
        id: splitId,
        name: `سرور ${PANEL_LABELS[panelKey]}`,
        panelType: panelKey,
        panels: [panelKey],
        panelLabel: PANEL_LABELS[panelKey],
        volumeGb: defaultVolGb,
        durationDays: defaultDurationDays,
        inboundIds: panelKey === 'sanaei' ? state.freeTestInboundIds : undefined,
        rebeccaInboundTags: panelKey === 'rebecca' ? globalRebeccaTags : undefined,
        panel4InboundIds: panelKey === 'panel4' ? state.freeTestPanel4InboundIds : undefined,
        panel5InboundIds: panelKey === 'panel5' ? state.freeTestPanel5InboundIds : undefined,
        panel6InboundIds: panelKey === 'panel6' ? state.freeTestPanel6InboundIds : undefined,
        enabled: true,
      });
    }
  }

  // Fallback single option when no manual options, no active categories, and split mode is off
  if (resolved.length === 0) {
    const defaultPanel = (state.freeTestPanel || 'sanaei') as PanelType;
    resolved.push({
      id: 'default',
      name: 'تست رایگان',
      panelType: defaultPanel,
      panels: panelTypeToPanels(defaultPanel),
      panelLabel: formatPanelsLabel(defaultPanel),
      volumeGb: defaultVolGb,
      durationDays: defaultDurationDays,
      inboundIds: state.freeTestInboundIds,
      rebeccaInboundTags: globalRebeccaTags,
      panel4InboundIds: state.freeTestPanel4InboundIds,
      panel5InboundIds: state.freeTestPanel5InboundIds,
      panel6InboundIds: state.freeTestPanel6InboundIds,
      enabled: true,
      isDefaultFallback: true,
    });
  }

  if (Array.isArray(allowedOptionIds) && allowedOptionIds.length > 0) {
    const allowedSet = new Set(allowedOptionIds.map((id) => String(id)));
    const filtered = resolved.filter(
      (opt) => allowedSet.has(opt.id) || (opt.categoryId && allowedSet.has(opt.categoryId))
    );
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
