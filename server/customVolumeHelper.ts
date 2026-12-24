import type {
  AppState,
  CustomVolumePanelKey,
  CustomVolumePanelSetting,
  PanelType,
  User
} from './db.js';

export const CUSTOM_VOLUME_PANEL_KEYS: CustomVolumePanelKey[] = [
  'sanaei',
  'rebecca',
  'mrocean',
  'panel4',
  'panel5',
  'panel6'
];

export interface CustomVolumePanelMeta {
  key: CustomVolumePanelKey;
  defaultName: string;
  shortName: string;
  emoji: string;
}

export const CUSTOM_VOLUME_PANEL_META: Record<CustomVolumePanelKey, CustomVolumePanelMeta> = {
  sanaei: {
    key: 'sanaei',
    defaultName: 'سنایی (X-UI) 🔵',
    shortName: 'سنایی',
    emoji: '🔵'
  },
  rebecca: {
    key: 'rebecca',
    defaultName: 'ربکا (Rebecca) 🟣',
    shortName: 'ربکا',
    emoji: '🟣'
  },
  mrocean: {
    key: 'mrocean',
    defaultName: 'مستر اوشن (Mr Ocean) 🌊',
    shortName: 'مستر اوشن',
    emoji: '🌊'
  },
  panel4: {
    key: 'panel4',
    defaultName: 'پنل ۴ (Panel 4) 🔸',
    shortName: 'پنل ۴',
    emoji: '🔸'
  },
  panel5: {
    key: 'panel5',
    defaultName: 'پاسارگاد (پنل ۵) 🛡️',
    shortName: 'پاسارگاد (پنل ۵)',
    emoji: '🛡️'
  },
  panel6: {
    key: 'panel6',
    defaultName: 'پاسارگاد ۲ (پنل ۶) 🛡️',
    shortName: 'پاسارگاد ۲',
    emoji: '🛡️'
  }
};

export interface ResolvedCustomVolumePanelOption {
  id: CustomVolumePanelKey;
  name: string;
  shortName: string;
  emoji: string;
  basePricePerGb: number;
  sellerDiscount: number;
  finalPricePerGb: number;
  enabled: boolean;
  configured: boolean;
}

export interface ResolvedCustomVolumePricing {
  targetPanel: PanelType;
  panelKey?: CustomVolumePanelKey;
  panelLabel: string;
  rawRatePerGb: number;
  sellerDiscount: number;
  finalRatePerGb: number;
  isPanelEnabled: boolean;
}

export function isCustomVolumePanelKey(val: unknown): val is CustomVolumePanelKey {
  return val === 'sanaei' || val === 'rebecca' || val === 'mrocean' || val === 'panel4' || val === 'panel5' || val === 'panel6';
}

export function isPanelConfiguredInState(state: AppState, key: CustomVolumePanelKey): boolean {
  if (key === 'sanaei') {
    return Boolean(state.panel?.url && String(state.panel.url).trim());
  }
  if (key === 'rebecca') {
    return Boolean(state.rebeccaPanel?.url && String(state.rebeccaPanel.url).trim() && state.rebeccaPanel?.enabled !== false);
  }
  if (key === 'mrocean') {
    return Boolean(state.mroceanPanel?.url && String(state.mroceanPanel.url).trim() && state.mroceanPanel?.enabled !== false);
  }
  if (key === 'panel4') {
    return Boolean(state.panel4?.url && String(state.panel4.url).trim() && state.panel4?.enabled !== false);
  }
  if (key === 'panel5') {
    return Boolean(state.panel5?.url && String(state.panel5.url).trim() && state.panel5?.enabled !== false);
  }
  if (key === 'panel6') {
    return Boolean(state.panel6?.url && String(state.panel6.url).trim() && state.panel6?.enabled !== false);
  }
  return false;
}

export function sanitizeCustomVolumePanelSettingsInput(
  raw: any,
  fallbackPricePerGb = 3000
): Partial<Record<CustomVolumePanelKey, CustomVolumePanelSetting>> {
  const result: Partial<Record<CustomVolumePanelKey, CustomVolumePanelSetting>> = {};
  if (!raw || typeof raw !== 'object') return result;

  const safeFallback = Number.isFinite(Number(fallbackPricePerGb)) && Number(fallbackPricePerGb) >= 0
    ? Math.round(Number(fallbackPricePerGb))
    : 3000;

  for (const key of CUSTOM_VOLUME_PANEL_KEYS) {
    const entry = raw[key];
    if (entry && typeof entry === 'object') {
      const parsedPrice = Number(entry.pricePerGb);
      const label = entry.label !== undefined ? String(entry.label).trim() : '';
      result[key] = {
        enabled: entry.enabled !== false,
        pricePerGb: Number.isFinite(parsedPrice) && parsedPrice >= 0 ? Math.round(parsedPrice) : safeFallback,
        ...(label ? { label } : {})
      };
    }
  }
  return result;
}

/**
 * Returns normalized settings for all 4 panels (sanaei, rebecca, mrocean, panel4).
 * Backward compatible with older db.json files that only have customVolumePricePerGb.
 */
export function getNormalizedCustomVolumePanelSettings(
  state: AppState
): Record<CustomVolumePanelKey, CustomVolumePanelSetting> {
  const fallbackPrice = Math.max(0, Math.round(Number(state.customVolumePricePerGb) || 3000));
  const stored = state.customVolumePanelSettings || {};
  const hasStoredAny = CUSTOM_VOLUME_PANEL_KEYS.some(k => Boolean(stored[k]));

  const anyConfigured = CUSTOM_VOLUME_PANEL_KEYS.some(k => isPanelConfiguredInState(state, k));

  const out = {} as Record<CustomVolumePanelKey, CustomVolumePanelSetting>;
  for (const key of CUSTOM_VOLUME_PANEL_KEYS) {
    const rawEntry = stored[key];
    const meta = CUSTOM_VOLUME_PANEL_META[key];
    if (rawEntry) {
      const parsedPrice = Number(rawEntry.pricePerGb);
      out[key] = {
        enabled: rawEntry.enabled !== false,
        pricePerGb: Number.isFinite(parsedPrice) && parsedPrice >= 0 ? Math.round(parsedPrice) : fallbackPrice,
        label: rawEntry.label && String(rawEntry.label).trim() ? String(rawEntry.label).trim() : meta.defaultName
      };
    } else {
      const configured = isPanelConfiguredInState(state, key);
      out[key] = {
        enabled: hasStoredAny ? configured : (anyConfigured ? configured : key === 'mrocean'),
        pricePerGb: fallbackPrice,
        label: meta.defaultName
      };
    }
  }
  return out;
}

function getRawRateForSinglePanel(
  state: AppState,
  key: CustomVolumePanelKey,
  normalized: Record<CustomVolumePanelKey, CustomVolumePanelSetting>,
  seller?: User
): number {
  const sellerPerPanel = seller?.customVolumePanelPrices?.[key];
  if (sellerPerPanel !== undefined && Number.isFinite(Number(sellerPerPanel)) && Number(sellerPerPanel) > 0) {
    return Math.round(Number(sellerPerPanel));
  }

  const explicitAdminPanelEntry = state.customVolumePanelSettings?.[key];
  if (
    explicitAdminPanelEntry &&
    Number.isFinite(Number(explicitAdminPanelEntry.pricePerGb)) &&
    Number(explicitAdminPanelEntry.pricePerGb) > 0
  ) {
    return Math.round(Number(explicitAdminPanelEntry.pricePerGb));
  }

  if (seller?.customVolumePricePerGb && Number(seller.customVolumePricePerGb) > 0) {
    return Math.round(Number(seller.customVolumePricePerGb));
  }

  return Math.max(0, Math.round(Number(normalized[key]?.pricePerGb) || Number(state.customVolumePricePerGb) || 3000));
}

export function getAllCustomVolumePanelOptions(
  state: AppState,
  seller?: User,
  discountPercent = 0
): ResolvedCustomVolumePanelOption[] {
  const normalized = getNormalizedCustomVolumePanelSettings(state);
  const safeDiscount = Math.max(0, Math.min(100, Number(discountPercent) || 0));

  return CUSTOM_VOLUME_PANEL_KEYS.map(key => {
    const setting = normalized[key];
    const meta = CUSTOM_VOLUME_PANEL_META[key];
    const basePricePerGb = getRawRateForSinglePanel(state, key, normalized, seller);
    const finalPricePerGb = safeDiscount > 0
      ? Math.max(0, Math.round(basePricePerGb * (1 - safeDiscount / 100)))
      : basePricePerGb;
    return {
      id: key,
      name: (setting.label && setting.label.trim()) || meta.defaultName,
      shortName: meta.shortName,
      emoji: meta.emoji,
      basePricePerGb,
      sellerDiscount: safeDiscount,
      finalPricePerGb,
      enabled: setting.enabled !== false,
      configured: isPanelConfiguredInState(state, key)
    };
  });
}

export function getEnabledCustomVolumePanels(
  state: AppState,
  seller?: User,
  discountPercent = 0
): ResolvedCustomVolumePanelOption[] {
  return getAllCustomVolumePanelOptions(state, seller, discountPercent).filter(p => p.enabled);
}

export function getCustomVolumeDefaultPanelKey(state: AppState): CustomVolumePanelKey {
  const normalized = getNormalizedCustomVolumePanelSettings(state);
  const preferred = state.customVolumePanelType;
  if (isCustomVolumePanelKey(preferred) && normalized[preferred]?.enabled) {
    return preferred;
  }
  const firstEnabled = CUSTOM_VOLUME_PANEL_KEYS.find(k => normalized[k]?.enabled);
  if (firstEnabled) return firstEnabled;
  if (isCustomVolumePanelKey(preferred)) return preferred;
  return 'mrocean';
}

export function getCustomVolumePanelLabel(state: AppState, panelType?: PanelType | string): string {
  if (!panelType) {
    const defKey = getCustomVolumeDefaultPanelKey(state);
    return getNormalizedCustomVolumePanelSettings(state)[defKey].label || CUSTOM_VOLUME_PANEL_META[defKey].defaultName;
  }
  if (isCustomVolumePanelKey(panelType)) {
    const normalized = getNormalizedCustomVolumePanelSettings(state);
    return normalized[panelType]?.label || CUSTOM_VOLUME_PANEL_META[panelType].defaultName;
  }
  if (panelType === 'all') return '🚀 تمام پنل‌ها (ترکیبی)';
  if (panelType === 'both') return '⚡️ دوپنله ترکیبی';
  return String(panelType);
}

/**
 * Authoritative server-side pricing resolution for a custom-volume purchase or display.
 */
export function resolveCustomVolumePanelPricing(
  state: AppState,
  user: User | undefined,
  discountPercent: number,
  requestedPanelType?: PanelType | string
): ResolvedCustomVolumePricing {
  const normalized = getNormalizedCustomVolumePanelSettings(state);
  const safeDiscount = Math.max(0, Math.min(100, Number(discountPercent) || 0));

  let targetPanel: PanelType;
  if (requestedPanelType && String(requestedPanelType).trim() !== '') {
    const cleaned = String(requestedPanelType).trim();
    targetPanel = (cleaned === 'xui' ? 'sanaei' : cleaned) as PanelType;
  } else if (state.customVolumePanelType) {
    const pref = String(state.customVolumePanelType).trim();
    if (isCustomVolumePanelKey(pref) && !normalized[pref]?.enabled) {
      targetPanel = getCustomVolumeDefaultPanelKey(state);
    } else {
      targetPanel = (pref === 'xui' ? 'sanaei' : pref) as PanelType;
    }
  } else {
    targetPanel = getCustomVolumeDefaultPanelKey(state);
  }

  if (isCustomVolumePanelKey(targetPanel)) {
    const rawRatePerGb = getRawRateForSinglePanel(state, targetPanel, normalized, user);
    const finalRatePerGb = safeDiscount > 0
      ? Math.max(0, Math.round(rawRatePerGb * (1 - safeDiscount / 100)))
      : rawRatePerGb;
    const isPanelEnabled = normalized[targetPanel]?.enabled !== false;
    const panelLabel = normalized[targetPanel]?.label || CUSTOM_VOLUME_PANEL_META[targetPanel].defaultName;

    return {
      targetPanel,
      panelKey: targetPanel,
      panelLabel,
      rawRatePerGb,
      sellerDiscount: safeDiscount,
      finalRatePerGb,
      isPanelEnabled
    };
  }

  // Fallback for multi-panel combo / 'all'
  const rawRatePerGb = Math.max(
    0,
    Math.round(Number(user?.customVolumePricePerGb) || Number(state.customVolumePricePerGb) || 3000)
  );
  const finalRatePerGb = safeDiscount > 0
    ? Math.max(0, Math.round(rawRatePerGb * (1 - safeDiscount / 100)))
    : rawRatePerGb;

  return {
    targetPanel,
    panelKey: undefined,
    panelLabel: getCustomVolumePanelLabel(state, targetPanel),
    rawRatePerGb,
    sellerDiscount: safeDiscount,
    finalRatePerGb,
    isPanelEnabled: true
  };
}
