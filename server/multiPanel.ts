import crypto from 'crypto';
import axios from 'axios';
import { xui } from './xui.js';
import { rebecca } from './rebecca.js';
import { mrocean } from './mrocean.js';
import { panel4 } from './panel4.js';
import { panel5 } from './panel5.js';
import { db, User, Product, Purchase, PanelType, ComboSubMode } from './db.js';

export type PanelKey = 'sanaei' | 'rebecca' | 'mrocean' | 'panel4' | 'panel5';

function getPanelTokens(panelType?: PanelType | string): Set<string> {
  const raw = String(panelType || '').trim().toLowerCase();
  if (!raw) return new Set();
  const tokens = new Set(raw.split(/[_\s+,|]+/).filter(Boolean));
  if (tokens.has('xui')) tokens.add('sanaei');
  return tokens;
}

export function isSanaeiPanel(panelType?: PanelType | string): boolean {
  const tokens = getPanelTokens(panelType);
  return tokens.has('sanaei') || tokens.has('both') || tokens.has('all');
}

export function isRebeccaPanel(panelType?: PanelType | string): boolean {
  const tokens = getPanelTokens(panelType);
  return tokens.has('rebecca') || tokens.has('both') || tokens.has('all');
}

export function isMrOceanPanel(panelType?: PanelType | string): boolean {
  const tokens = getPanelTokens(panelType);
  return tokens.has('mrocean') || tokens.has('all');
}

export function isPanel4(panelType?: PanelType | string): boolean {
  const tokens = getPanelTokens(panelType);
  return tokens.has('panel4') || tokens.has('all');
}

export function isPanel5(panelType?: PanelType | string): boolean {
  const tokens = getPanelTokens(panelType);
  return tokens.has('panel5') || tokens.has('all');
}

export function getActivePanelsForType(panelType?: PanelType | string): PanelKey[] {
  const list: PanelKey[] = [];
  if (isSanaeiPanel(panelType)) list.push('sanaei');
  if (isRebeccaPanel(panelType)) list.push('rebecca');
  if (isMrOceanPanel(panelType)) list.push('mrocean');
  if (isPanel4(panelType)) list.push('panel4');
  if (isPanel5(panelType)) list.push('panel5');
  return list;
}

export function isComboPanelType(panelType?: PanelType | string): boolean {
  return getActivePanelsForType(panelType).length > 1;
}

export function isComboPurchase(purchase?: Partial<Purchase> | null): boolean {
  if (!purchase) return false;
  if (isComboPanelType(purchase.panelType)) return true;
  const linkCount = [
    purchase.sanaeiSubUrl,
    purchase.rebeccaSubUrl,
    purchase.mroceanSubUrl || purchase.mroceanPortalUrl,
    purchase.panel4SubUrl,
    purchase.panel5SubUrl
  ].filter(Boolean).length;
  return linkCount > 1;
}

export function normalizeSubDomainBase(rawDomain?: string): string {
  let clean = String(rawDomain || '').trim();
  if (!clean) return '';
  // Strip any trailing /sub or slashes so user can paste https://templatetesti.shop or https://templatetesti.shop/sub
  clean = clean.replace(/\/+$/, '').replace(/\/sub$/i, '').replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(clean)) {
    const isIpOrLocal = /^(\d{1,3}\.){3}\d{1,3}(:\d+)?$|^localhost(:\d+)?$/i.test(clean);
    clean = (isIpOrLocal ? 'http://' : 'https://') + clean;
  }
  return clean;
}

export function resolveUnifiedSubBase(customDomain?: string): string {
  const state = db.getState();
  const candidates = [
    customDomain,
    state.unifiedSubDomain,
    state.portalDomain,
    process.env.UNIFIED_SUB_DOMAIN,
    process.env.PUBLIC_URL
  ];
  for (const c of candidates) {
    const norm = normalizeSubDomainBase(c);
    if (norm) return norm;
  }
  return '';
}

export function buildUnifiedSubUrl(token: string, customDomain?: string): string {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) return '';
  const base = resolveUnifiedSubBase(customDomain);
  if (!base) return '';
  return `${base}/sub/${cleanToken}`;
}

export interface UnifiedClientCreationResult {
  panelType: PanelType;
  clientEmail: string;
  subId: string;
  subUrl: string;
  unifiedSubToken?: string;
  unifiedSubUrl?: string;
  comboSubMode?: ComboSubMode | string;
  sanaeiSubUrl?: string;
  rebeccaSubUrl?: string;
  mroceanSubUrl?: string;
  mroceanPortalUrl?: string;
  panel4SubUrl?: string;
  panel5SubUrl?: string;
  sanaeiDetails?: any;
  rebeccaDetails?: any;
  mroceanDetails?: any;
  panel4Details?: any;
  panel5Details?: any;
}

export interface UnifiedTrafficClient {
  id: string;
  email: string;
  subId?: string;
  token?: string;
  subUrl?: string;
  portalUrl?: string;
  up: number;
  down: number;
  totalUsed: number;
  total: number;
  expiryTime: number;
  enable: boolean;
  panel: 'sanaei' | 'rebecca' | 'mrocean' | 'panel4' | 'panel5';
}

export class MultiPanelService {
  /**
   * Creates client config on Sanaei, Rebecca, Mr Ocean, or any combination
   */
  public async createClientConfig(params: {
    user: User;
    product: Product | {
      id?: string;
      name: string;
      volumeGb: number;
      durationDays: number;
      isPayAsYouGo?: boolean;
      panelType?: PanelType;
      comboSubMode?: ComboSubMode | string;
      comboSubDomain?: string;
      inboundId?: number | string;
      inboundIds?: (number | string)[];
      rebeccaInboundTags?: string[];
      panel4InboundId?: number | string;
      panel4InboundIds?: (number | string)[];
      panel5InboundId?: number | string;
      panel5InboundIds?: (number | string)[];
      limitIp?: number;
    };
    customName?: string;
  }): Promise<UnifiedClientCreationResult> {
    const { user, product, customName } = params;
    const state = db.getState();

    // Determine target panel
    let panelType: PanelType = product.panelType || 'sanaei';
    if (!product.panelType) {
      if (state.activePanelMode) {
        panelType = state.activePanelMode === 'xui' ? 'sanaei' : (state.activePanelMode as PanelType);
      } else if (state.mroceanPanel?.url && state.mroceanPanel?.username && (!state.panel?.url || state.panel?.panelType === 'mrocean')) {
        panelType = 'mrocean';
      } else if (state.rebeccaPanel?.url && (!state.panel?.url || state.panel?.panelType === 'rebecca')) {
        panelType = 'rebecca';
      }
    }

    const useSanaei = isSanaeiPanel(panelType);
    const useRebecca = isRebeccaPanel(panelType);
    const useMrOcean = isMrOceanPanel(panelType);
    const usePanel4 = isPanel4(panelType);
    const usePanel5 = isPanel5(panelType);

    // Generate unique identifier / email
    let clientEmail = '';
    if (customName && String(customName).trim() !== '') {
      clientEmail = String(customName)
        .trim()
        .replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1728))
        .replace(/[٠-٩]/g, d => String.fromCharCode(d.charCodeAt(0) - 1632))
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '');
    }
    if (!clientEmail) {
      const cleanUsername = user.username ? String(user.username).trim().toLowerCase().replace(/[^a-z0-9_]/g, '') : '';
      const emailPrefix = cleanUsername || String(user.chatId);
      const uniqueSuffix = Date.now().toString().slice(-6);
      clientEmail = `${emailPrefix}_${uniqueSuffix}`;
    }

    const isPAYG = !!product.isPayAsYouGo;
    let volGb = isPAYG ? 0 : (product.volumeGb !== undefined ? Number(product.volumeGb) : 0);
    let durDays = isPAYG ? 0 : (product.durationDays !== undefined ? Number(product.durationDays) : 0);
    if (!isPAYG && volGb <= 0 && product.name) {
      const norm = String(product.name)
        .replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1728))
        .replace(/[٠-٩]/g, d => String.fromCharCode(d.charCodeAt(0) - 1632));
      const mVol = norm.match(/(\d+(?:\.\d+)?)\s*(?:گیگ|گیگابایت|gb|gig)/i);
      if (mVol) volGb = parseFloat(mVol[1]);
    }
    if (!isPAYG && durDays <= 0 && product.name) {
      const norm = String(product.name)
        .replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1728))
        .replace(/[٠-٩]/g, d => String.fromCharCode(d.charCodeAt(0) - 1632));
      const mMonth = norm.match(/(\d+)\s*ماهه?/i);
      if (mMonth) durDays = parseInt(mMonth[1]) * 30;
      const mDay = norm.match(/(\d+)\s*روزه?/i);
      if (mDay) durDays = parseInt(mDay[1]);
    }

    const selectedInboundIds = (product.inboundIds && product.inboundIds.length > 0)
      ? product.inboundIds
      : (product.inboundId ? [product.inboundId] : undefined);

    const selectedPanel4Inbounds = (product.panel4InboundIds && product.panel4InboundIds.length > 0)
      ? product.panel4InboundIds
      : (product.panel4InboundId ? [product.panel4InboundId] : undefined);

    const selectedPanel5Inbounds = (product.panel5InboundIds && product.panel5InboundIds.length > 0)
      ? product.panel5InboundIds
      : (product.panel5InboundId ? [product.panel5InboundId] : undefined);

    const targetServiceId = (product as any).rebeccaServiceId || state.rebeccaPanel?.serviceId;

    const rebeccaInbounds = product.rebeccaInboundTags && product.rebeccaInboundTags.length > 0
      ? product.rebeccaInboundTags
      : (state.rebeccaPanel?.inboundTags && state.rebeccaPanel.inboundTags.length > 0 ? state.rebeccaPanel.inboundTags : undefined);

    const sellerGroupName = user.isSeller
      ? (user.nickname ? user.nickname : (user.username ? `${user.username}` : `Seller_${user.chatId}`))
      : undefined;

    let sanaeiSubUrl = '';
    let rebeccaSubUrl = '';
    let mroceanSubUrl = '';
    let mroceanPortalUrl = '';
    let panel4SubUrl = '';
    let panel5SubUrl = '';
    let sanaeiDetails: any = null;
    let rebeccaDetails: any = null;
    let mroceanDetails: any = null;
    let panel4Details: any = null;
    let panel5Details: any = null;

    let sanaeiErr: string | null = null;
    let rebeccaErr: string | null = null;
    let mroceanErr: string | null = null;
    let panel4Err: string | null = null;
    let panel5Err: string | null = null;

    // 1. Sanaei Panel Creation
    if (useSanaei) {
      try {
        const sanaeiClient = await xui.addClient(
          clientEmail,
          volGb,
          durDays,
          selectedInboundIds,
          product.limitIp || 0,
          String(user.chatId),
          sellerGroupName
        );
        sanaeiSubUrl = sanaeiClient.subUrl || '';
        sanaeiDetails = sanaeiClient;
        console.log(`[MultiPanel] Created Sanaei client: ${clientEmail}`);
      } catch (err: any) {
        sanaeiErr = err.message || 'خطا در اتصال به پنل سنایی';
        console.error(`[MultiPanel Error] Sanaei creation failed for ${clientEmail}:`, sanaeiErr);
        if (panelType === 'sanaei') {
          throw new Error(`خطا در ایجاد سرویس در پنل سنایی: ${sanaeiErr}`);
        }
      }
    }

    // 2. Rebecca Panel Creation
    if (useRebecca) {
      try {
        const note = `User: ${user.chatId} | ${user.username || 'NoUser'} | Product: ${product.name || 'Custom'}`;
        const rebeccaClient = await rebecca.addClient(
          clientEmail,
          volGb,
          durDays,
          targetServiceId || rebeccaInbounds,
          product.limitIp || 0,
          String(user.chatId),
          undefined,
          note
        );
        rebeccaSubUrl = rebeccaClient.subUrl || '';
        rebeccaDetails = rebeccaClient;
        console.log(`[MultiPanel] Created Rebecca client: ${clientEmail}`);
      } catch (err: any) {
        rebeccaErr = err.message || 'خطا در اتصال به پنل ربکا';
        console.error(`[MultiPanel Error] Rebecca creation failed for ${clientEmail}:`, rebeccaErr);
        if (panelType === 'rebecca') {
          throw new Error(`خطا در ایجاد سرویس در پنل ربکا: ${rebeccaErr}`);
        }
      }
    }

    // 3. Mr Ocean Reseller Panel Creation
    if (useMrOcean) {
      try {
        const note = `ChatID: ${user.chatId} | ${user.username ? '@' + user.username : 'NoUser'} | Product: ${product.name || 'Custom'}`;
        const mroceanClient = await mrocean.addClient({
          username: clientEmail,
          volumeGb: volGb,
          durationDays: durDays,
          note
        });
        mroceanSubUrl = mroceanClient.subUrl || '';
        mroceanPortalUrl = mroceanClient.portalUrl || '';
        mroceanDetails = mroceanClient;
        console.log(`[MultiPanel] Created Mr Ocean client: ${clientEmail}`);
      } catch (err: any) {
        mroceanErr = err.message || 'خطا در اتصال به پنل مستر اوشن';
        console.error(`[MultiPanel Error] Mr Ocean creation failed for ${clientEmail}:`, mroceanErr);
        if (panelType === 'mrocean') {
          throw new Error(`خطا در ایجاد سرویس در پنل نمایندگی مستر اوشن: ${mroceanErr}`);
        }
      }
    }

    // 4. Panel 4 Creation
    if (usePanel4) {
      try {
        const p4Client = await panel4.addClient(
          clientEmail,
          isPAYG ? 0 : (volGb > 0 ? volGb : 10),
          isPAYG ? 0 : (durDays > 0 ? durDays : 30),
          selectedPanel4Inbounds,
          product.limitIp || 0,
          String(user.chatId),
          sellerGroupName
        );
        panel4SubUrl = p4Client.subUrl || '';
        panel4Details = p4Client;
        if (!useSanaei && !useRebecca && !useMrOcean && p4Client.email) {
          clientEmail = p4Client.email;
        }
        console.log(`[MultiPanel] Created Panel 4 client: ${clientEmail}`);
      } catch (err: any) {
        panel4Err = err.message || 'خطا در اتصال به پنل ۴';
        console.error(`[MultiPanel Error] Panel 4 creation failed for ${clientEmail}:`, panel4Err);
        if (panelType === 'panel4') {
          throw new Error(`خطا در ایجاد سرویس در پنل ۴: ${panel4Err}`);
        }
      }
    }

    // 5. Panel 5 (PasarGuard) Creation
    if (usePanel5) {
      try {
        const p5Client = await panel5.addClient(
          clientEmail,
          isPAYG ? 0 : volGb,
          isPAYG ? 0 : durDays,
          selectedPanel5Inbounds,
          product.limitIp || 0,
          String(user.chatId),
          sellerGroupName
        );
        panel5SubUrl = p5Client.subUrl || '';
        panel5Details = p5Client;
        if (!useSanaei && !useRebecca && !useMrOcean && !usePanel4 && p5Client.email) {
          clientEmail = p5Client.email;
        }
        console.log(`[MultiPanel] Created Panel 5 client: ${clientEmail}`);
      } catch (err: any) {
        panel5Err = err.message || 'خطا در اتصال به پنل ۵ (پاسارگاد)';
        console.error(`[MultiPanel Error] Panel 5 creation failed for ${clientEmail}:`, panel5Err);
        if (panelType === 'panel5') {
          throw new Error(`خطا در ایجاد سرویس در پنل ۵ (پاسارگاد): ${panel5Err}`);
        }
      }
    }

    // Verify at least one link produced for multi-panel setups
    const isMultiPanel = [useSanaei, useRebecca, useMrOcean, usePanel4, usePanel5].filter(Boolean).length > 1;
    if (isMultiPanel) {
      const createdCount = [sanaeiSubUrl, rebeccaSubUrl, mroceanSubUrl, panel4SubUrl, panel5SubUrl].filter(Boolean).length;
      if (createdCount === 0) {
        const errDetails = [
          useSanaei && `• سنایی: ${sanaeiErr || 'ناموفق'}`,
          useRebecca && `• ربکا: ${rebeccaErr || 'ناموفق'}`,
          useMrOcean && `• مستر اوشن: ${mroceanErr || 'ناموفق'}`,
          usePanel4 && `• پنل ۴: ${panel4Err || 'ناموفق'}`,
          usePanel5 && `• پنل ۵ (پاسارگاد): ${panel5Err || 'ناموفق'}`
        ].filter(Boolean).join('\n');
        throw new Error(`خطا در ایجاد اکانت روی پنل‌های انتخابی:\n${errDetails}`);
      }
    }

    const fallbackPanelSubUrl = sanaeiSubUrl || rebeccaSubUrl || mroceanSubUrl || mroceanPortalUrl || panel4SubUrl || panel5SubUrl;
    if (!fallbackPanelSubUrl) {
      throw new Error('هیچ لینک اتصالی از پنل‌های انتخاب شده تولید نشد. لطفاً از اتصال پنل به ربات اطمینان حاصل فرمایید.');
    }

    const requestedSubMode = (product as any).comboSubMode ? String((product as any).comboSubMode).trim() : '';
    const customDomain = (product as any).comboSubDomain ? String((product as any).comboSubDomain).trim() : '';
    const hasConfiguredUnifiedDomain = Boolean(resolveUnifiedSubBase(customDomain));

    let unifiedSubToken = '';
    let unifiedSubUrl = '';
    const shouldGenerateUnified = isMultiPanel || requestedSubMode === 'unified';
    if (shouldGenerateUnified) {
      unifiedSubToken = crypto.randomBytes(12).toString('hex');
      unifiedSubUrl = buildUnifiedSubUrl(unifiedSubToken, customDomain);
    }

    const effectiveSubMode = requestedSubMode || (isMultiPanel && unifiedSubUrl ? 'unified' : '');

    let primarySubUrl = '';
    if (effectiveSubMode === 'unified' && unifiedSubUrl) {
      primarySubUrl = unifiedSubUrl;
    } else if (effectiveSubMode === 'sanaei' && sanaeiSubUrl) {
      primarySubUrl = sanaeiSubUrl;
    } else if (effectiveSubMode === 'rebecca' && rebeccaSubUrl) {
      primarySubUrl = rebeccaSubUrl;
    } else if (effectiveSubMode === 'mrocean' && (mroceanSubUrl || mroceanPortalUrl)) {
      primarySubUrl = mroceanSubUrl || mroceanPortalUrl;
    } else if (effectiveSubMode === 'panel4' && panel4SubUrl) {
      primarySubUrl = panel4SubUrl;
    } else if (effectiveSubMode === 'panel5' && panel5SubUrl) {
      primarySubUrl = panel5SubUrl;
    } else if (isMultiPanel && unifiedSubUrl && effectiveSubMode !== 'all_separate' && hasConfiguredUnifiedDomain) {
      primarySubUrl = unifiedSubUrl;
    }
    if (!primarySubUrl) {
      primarySubUrl = fallbackPanelSubUrl;
    }

    const sanaeiSubId = sanaeiDetails?.subId || '';
    const rebeccaSubId = rebeccaDetails?.subId || rebeccaDetails?.token || (rebeccaDetails?.subUrl ? rebecca.extractSubToken(rebeccaDetails.subUrl) : '');
    const mroceanSubId = clientEmail;
    const panel4SubId = panel4Details?.subId || '';
    const panel5SubId = panel5Details?.subId || '';
    const primarySubId = sanaeiSubId || rebeccaSubId || mroceanSubId || panel4SubId || panel5SubId || '';

    this.invalidateTrafficCache();

    return {
      panelType,
      clientEmail,
      subId: primarySubId,
      subUrl: primarySubUrl,
      unifiedSubToken: unifiedSubToken || undefined,
      unifiedSubUrl: unifiedSubUrl || undefined,
      comboSubMode: effectiveSubMode || undefined,
      sanaeiSubUrl: sanaeiSubUrl || undefined,
      rebeccaSubUrl: rebeccaSubUrl || undefined,
      mroceanSubUrl: mroceanSubUrl || undefined,
      mroceanPortalUrl: mroceanPortalUrl || undefined,
      panel4SubUrl: panel4SubUrl || undefined,
      panel5SubUrl: panel5SubUrl || undefined,
      sanaeiDetails,
      rebeccaDetails,
      mroceanDetails,
      panel4Details,
      panel5Details
    };
  }

  private trafficCache: { data: UnifiedTrafficClient[]; timestamp: number } | null = null;
  private trafficCacheTtlMs = 45 * 1000; // 45 seconds TTL for responsive combo quota monitoring
  private inflightTrafficPromise: Promise<UnifiedTrafficClient[]> | null = null;

  public invalidateTrafficCache(): void {
    this.trafficCache = null;
  }

  private withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
    let timer: NodeJS.Timeout;
    return Promise.race([
      promise.catch(() => fallback).finally(() => clearTimeout(timer)),
      new Promise<T>(resolve => {
        timer = setTimeout(() => resolve(fallback), ms);
      })
    ]);
  }

  /**
   * Retrieves all clients and traffic data across all connected panels in parallel with caching & deduplication
   */
  public async getAllClientsWithTraffic(forceRefresh: boolean = false): Promise<UnifiedTrafficClient[]> {
    const now = Date.now();
    if (!forceRefresh && this.trafficCache && (now - this.trafficCache.timestamp < this.trafficCacheTtlMs)) {
      return this.trafficCache.data;
    }

    if (this.inflightTrafficPromise) {
      return this.inflightTrafficPromise;
    }

    this.inflightTrafficPromise = (async () => {
      try {
        const state = db.getState();
        const results: UnifiedTrafficClient[] = [];

        const hasSanaei = !!(state.panel?.url && state.panel.url.trim() !== '' && state.panel.panelType !== 'rebecca');
        const hasRebecca = !!(state.rebeccaPanel?.url && state.rebeccaPanel?.enabled !== false);
        const hasMrOcean = !!(state.mroceanPanel?.url && state.mroceanPanel?.enabled !== false);
        const hasPanel4 = !!(state.panel4?.url && state.panel4?.enabled !== false);
        const hasPanel5 = !!(state.panel5?.url && state.panel5?.enabled !== false);

        const [sanaeiRes, rebeccaRes, mroceanRes, p4Res, p5Res] = await Promise.allSettled([
          hasSanaei ? this.withTimeout(xui.getXuiAllClientsWithTrafficDirect(), 5000, []) : Promise.resolve([]),
          hasRebecca ? this.withTimeout(rebecca.getAllClientsWithTraffic(), 5000, []) : Promise.resolve([]),
          hasMrOcean ? this.withTimeout(mrocean.getAllClientsWithTraffic(), 5000, []) : Promise.resolve([]),
          hasPanel4 ? this.withTimeout(panel4.getAllClientsWithTraffic(), 5000, []) : Promise.resolve([]),
          hasPanel5 ? this.withTimeout(panel5.getAllClientsWithTraffic(), 5000, []) : Promise.resolve([])
        ]);

    if (sanaeiRes.status === 'fulfilled' && Array.isArray(sanaeiRes.value)) {
      for (const cl of sanaeiRes.value) {
        results.push({
          id: cl.id || cl.email,
          email: cl.email,
          subId: cl.subId || cl.id,
          up: cl.up || 0,
          down: cl.down || 0,
          totalUsed: (cl.up || 0) + (cl.down || 0),
          total: cl.total || 0,
          expiryTime: cl.expiryTime || 0,
          enable: cl.enable !== false,
          panel: 'sanaei'
        });
      }
    }

    if (rebeccaRes.status === 'fulfilled' && Array.isArray(rebeccaRes.value)) {
      for (const cl of rebeccaRes.value) {
        results.push({
          id: cl.id || cl.email,
          email: cl.email,
          subId: cl.subId,
          token: cl.token,
          subUrl: cl.subUrl,
          up: cl.up || 0,
          down: cl.down || 0,
          totalUsed: cl.totalUsed || ((cl.up || 0) + (cl.down || 0)),
          total: cl.total || 0,
          expiryTime: cl.expiryTime || 0,
          enable: cl.enable !== false,
          panel: 'rebecca'
        });
      }
    }

    if (mroceanRes.status === 'fulfilled' && Array.isArray(mroceanRes.value)) {
      for (const cl of mroceanRes.value) {
        results.push({
          id: cl.id || cl.email,
          email: cl.email,
          subId: cl.subId,
          subUrl: cl.subUrl,
          portalUrl: cl.portalUrl,
          up: cl.up || 0,
          down: cl.down || 0,
          totalUsed: cl.totalUsed || ((cl.up || 0) + (cl.down || 0)),
          total: cl.total || 0,
          expiryTime: cl.expiryTime || 0,
          enable: cl.enable !== false,
          panel: 'mrocean'
        });
      }
    }

    if (p4Res.status === 'fulfilled' && Array.isArray(p4Res.value)) {
      for (const cl of p4Res.value) {
        results.push({
          id: cl.id || cl.email,
          email: cl.email,
          subId: cl.subId || cl.id,
          subUrl: cl.subUrl,
          up: cl.up || 0,
          down: cl.down || 0,
          totalUsed: cl.totalUsed || ((cl.up || 0) + (cl.down || 0)),
          total: cl.total || 0,
          expiryTime: cl.expiryTime || 0,
          enable: cl.enable !== false,
          panel: 'panel4'
        });
      }
    }

    if (p5Res.status === 'fulfilled' && Array.isArray(p5Res.value)) {
      for (const cl of p5Res.value) {
        results.push({
          id: cl.id || cl.email,
          email: cl.email,
          subId: cl.subId || cl.id,
          subUrl: cl.subUrl,
          up: cl.up || 0,
          down: cl.down || 0,
          totalUsed: cl.totalUsed || ((cl.up || 0) + (cl.down || 0)),
          total: cl.total || 0,
          expiryTime: cl.expiryTime || 0,
          enable: cl.enable !== false,
          panel: 'panel5'
        });
      }
    }

        this.trafficCache = { data: results, timestamp: Date.now() };
        return results;
      } finally {
        this.inflightTrafficPromise = null;
      }
    })();

    return this.inflightTrafficPromise;
  }

  /**
   * Matches ALL panel client records belonging to a purchase (supports single & multi-panel combos)
   */
  public matchClientsForPurchase(purchase: Partial<Purchase>, allClients: UnifiedTrafficClient[]): UnifiedTrafficClient[] {
    if (!purchase || !Array.isArray(allClients) || allClients.length === 0) return [];

    const cleanPId = purchase.id ? String(purchase.id).trim().toLowerCase() : '';
    const cleanSubId = purchase.subId ? String(purchase.subId).trim().toLowerCase() : '';
    const subTokens = new Set<string>();
    if (cleanSubId && cleanSubId.length >= 4) subTokens.add(cleanSubId);

    const urlCandidates = [
      purchase.subUrl,
      purchase.sanaeiSubUrl,
      purchase.rebeccaSubUrl,
      purchase.mroceanSubUrl,
      purchase.panel4SubUrl,
      purchase.panel5SubUrl
    ];
    for (const u of urlCandidates) {
      const tok = rebecca.extractSubToken(u);
      if (tok && tok.length >= 4) subTokens.add(tok.toLowerCase());
    }

    const allowedPanels = new Set<string>();
    for (const p of getActivePanelsForType(purchase.panelType)) allowedPanels.add(p);
    if (purchase.sanaeiSubUrl) allowedPanels.add('sanaei');
    if (purchase.rebeccaSubUrl) allowedPanels.add('rebecca');
    if (purchase.mroceanSubUrl || purchase.mroceanPortalUrl) allowedPanels.add('mrocean');
    if (purchase.panel4SubUrl) allowedPanels.add('panel4');
    if (purchase.panel5SubUrl) allowedPanels.add('panel5');

    const perPanelBest = new Map<PanelKey, UnifiedTrafficClient>();

    for (const cl of allClients) {
      if (allowedPanels.size > 0 && !allowedPanels.has(cl.panel)) continue;

      const clEmail = cl.email ? String(cl.email).trim().toLowerCase() : '';
      const clId = cl.id ? String(cl.id).trim().toLowerCase() : '';
      const clSubId = cl.subId ? String(cl.subId).trim().toLowerCase() : '';
      const clToken = cl.token ? String(cl.token).trim().toLowerCase() : '';
      const clSubUrl = cl.subUrl ? String(cl.subUrl).trim().toLowerCase() : '';

      const matchesEmailOrId = cleanPId.length >= 4 && (clEmail === cleanPId || clId === cleanPId);
      let matchesToken = false;
      if (subTokens.size > 0) {
        if ((clSubId && subTokens.has(clSubId)) || (clToken && subTokens.has(clToken)) || (clId && subTokens.has(clId))) {
          matchesToken = true;
        } else if (clSubUrl) {
          for (const tok of subTokens) {
            if (clSubUrl.endsWith('/' + tok) || clSubUrl.includes('/' + tok + '?')) {
              matchesToken = true;
              break;
            }
          }
        }
      }

      if (!matchesEmailOrId && !matchesToken) continue;

      const existing = perPanelBest.get(cl.panel);
      const clUsed = Number(cl.totalUsed || ((cl.up || 0) + (cl.down || 0))) || 0;
      const existingUsed = existing ? (Number(existing.totalUsed || ((existing.up || 0) + (existing.down || 0))) || 0) : -1;
      if (!existing || clUsed > existingUsed) {
        perPanelBest.set(cl.panel, cl);
      }
    }

    return Array.from(perPanelBest.values());
  }

  /**
   * Aggregates cumulative traffic, enable status, and expiry across all panels of a purchase
   */
  public aggregatePurchaseTraffic(purchase: Partial<Purchase>, allClients: UnifiedTrafficClient[]): {
    matchedClients: UnifiedTrafficClient[];
    totalUp: number;
    totalDown: number;
    totalUsed: number;
    perPanelUsedBytes: Record<string, number>;
    anyEnabled: boolean;
    allEnabled: boolean;
    minExpiryTime: number;
    maxTotalLimit: number;
  } {
    const matchedClients = this.matchClientsForPurchase(purchase, allClients);
    let totalUp = 0;
    let totalDown = 0;
    let totalUsed = 0;
    const perPanelUsedBytes: Record<string, number> = {};
    let anyEnabled = false;
    let allEnabled = matchedClients.length > 0;
    let minExpiryTime = 0;
    let maxTotalLimit = 0;

    for (const cl of matchedClients) {
      const up = Number(cl.up) || 0;
      const down = Number(cl.down) || 0;
      const used = Number(cl.totalUsed || (up + down)) || 0;
      totalUp += up;
      totalDown += down;
      totalUsed += used;
      perPanelUsedBytes[cl.panel] = used;

      if (cl.enable !== false) anyEnabled = true;
      else allEnabled = false;

      if (cl.total && Number(cl.total) > maxTotalLimit) {
        maxTotalLimit = Number(cl.total);
      }

      const rawExp = Number(cl.expiryTime || 0);
      if (rawExp > 0) {
        const expMs = rawExp < 10000000000 ? rawExp * 1000 : rawExp;
        if (minExpiryTime === 0 || expMs < minExpiryTime) {
          minExpiryTime = expMs;
        }
      } else if (rawExp < 0 && minExpiryTime === 0) {
        minExpiryTime = rawExp;
      }
    }

    return {
      matchedClients,
      totalUp,
      totalDown,
      totalUsed,
      perPanelUsedBytes,
      anyEnabled,
      allEnabled,
      minExpiryTime,
      maxTotalLimit
    };
  }

  /**
   * Fetches and merges live V2Ray proxy lines from all associated panels for a unified /sub/:token subscription
   */
  public async buildMergedUnifiedSubscription(purchase: Purchase): Promise<{
    lines: string[];
    totalUp: number;
    totalDown: number;
    totalUsed: number;
    totalLimitBytes: number;
    expireUnixSec: number;
    isStopped: boolean;
  }> {
    const isStopped = Boolean(purchase.disabled || purchase.isCancelled || purchase.isDeleted || purchase.paygDisabled || purchase.comboQuotaStopped);
    const panelUrls: Array<{ panel: PanelKey; url: string }> = [];
    if (purchase.sanaeiSubUrl) panelUrls.push({ panel: 'sanaei', url: purchase.sanaeiSubUrl });
    if (purchase.rebeccaSubUrl) panelUrls.push({ panel: 'rebecca', url: purchase.rebeccaSubUrl });
    if (purchase.mroceanSubUrl) panelUrls.push({ panel: 'mrocean', url: purchase.mroceanSubUrl });
    if (purchase.panel4SubUrl) panelUrls.push({ panel: 'panel4', url: purchase.panel4SubUrl });
    if (purchase.panel5SubUrl) panelUrls.push({ panel: 'panel5', url: purchase.panel5SubUrl });

    // Compute cumulative usage across panels (using cached traffic if fresh)
    let totalUp = 0;
    let totalDown = 0;
    let totalUsed = Number(purchase.lastUsedBytes) || 0;
    let minExpiryMs = 0;

    try {
      const allClients = await this.getAllClientsWithTraffic(false);
      const agg = this.aggregatePurchaseTraffic(purchase, allClients);
      if (agg.matchedClients.length > 0) {
        totalUp = agg.totalUp;
        totalDown = agg.totalDown;
        totalUsed = Math.max(agg.totalUsed, totalUsed);
        minExpiryMs = agg.minExpiryTime;
      }
    } catch {}

    const totalLimitBytes = !purchase.isPayAsYouGo && purchase.volumeGb && Number(purchase.volumeGb) > 0
      ? Math.round(Number(purchase.volumeGb) * 1024 * 1024 * 1024)
      : 0;

    let expireUnixSec = 0;
    if (minExpiryMs > 0) {
      expireUnixSec = Math.floor(minExpiryMs / 1000);
    } else if (purchase.expiryDate) {
      const t = new Date(purchase.expiryDate).getTime();
      if (!isNaN(t) && t > 0) expireUnixSec = Math.floor(t / 1000);
    } else if (purchase.durationDays && Number(purchase.durationDays) > 0 && purchase.createdAt) {
      const t = new Date(purchase.createdAt).getTime();
      if (!isNaN(t)) expireUnixSec = Math.floor((t + Number(purchase.durationDays) * 86400000) / 1000);
    }

    if (isStopped || (totalLimitBytes > 0 && totalUsed >= totalLimitBytes)) {
      return {
        lines: [],
        totalUp,
        totalDown,
        totalUsed: totalLimitBytes > 0 ? Math.max(totalUsed, totalLimitBytes) : totalUsed,
        totalLimitBytes,
        expireUnixSec,
        isStopped: true
      };
    }

    const fetchResults = await Promise.allSettled(
      panelUrls.map(async ({ url }) => {
        const cleanUrl = url.includes('/sub/sub/') ? url.replace(/\/sub\/sub\//g, '/sub/') : url;
        const res = await axios.get(cleanUrl, {
          headers: { 'User-Agent': 'v2rayNG/1.8.5' },
          timeout: 5500,
          responseType: 'text',
          validateStatus: () => true
        });
        if (res.status < 200 || res.status >= 300 || !res.data) return [];
        let body = String(res.data).trim();
        if (!body) return [];
        const hasScheme = /^(vless|vmess|trojan|ss|ssr|hy2|hysteria2|tuic|wireguard|socks|http):\/\//im.test(body);
        if (!hasScheme && /^[A-Za-z0-9+/=_\r\n-]+$/.test(body)) {
          try {
            const normalizedB64 = body.replace(/-/g, '+').replace(/_/g, '/');
            const decoded = Buffer.from(normalizedB64, 'base64').toString('utf8').trim();
            if (/^(vless|vmess|trojan|ss|ssr|hy2|hysteria2|tuic|wireguard|socks|http):\/\//im.test(decoded)) {
              body = decoded;
            }
          } catch {}
        }
        return body
          .split(/\r?\n/)
          .map(l => l.trim())
          .filter(l => /^(vless|vmess|trojan|ss|ssr|hy2|hysteria2|tuic|wireguard|socks|http):\/\//i.test(l));
      })
    );

    const allLines: string[] = [];
    const seen = new Set<string>();
    for (const r of fetchResults) {
      if (r.status === 'fulfilled' && Array.isArray(r.value)) {
        for (const line of r.value) {
          if (!seen.has(line)) {
            seen.add(line);
            allLines.push(line);
          }
        }
      }
    }

    const nonDummyLines = allLines.filter(l => !l.includes('00000000-0000-0000-0000-000000000000@127.0.0.1'));
    const finalLines = nonDummyLines.length > 0 ? nonDummyLines : allLines;

    return {
      lines: finalLines,
      totalUp,
      totalDown,
      totalUsed,
      totalLimitBytes,
      expireUnixSec,
      isStopped: false
    };
  }

  /**
   * Disables or enables client across all associated panels simultaneously
   */
  public async updateClientEnable(purchase: Purchase, enable: boolean): Promise<void> {
    const pType = purchase.panelType || 'sanaei';
    const email = purchase.id;
    const tasks: Promise<void>[] = [];

    if (isSanaeiPanel(pType) || purchase.sanaeiSubUrl) {
      tasks.push((async () => {
        try {
          const inboundsList = await xui.getInbounds().catch(() => []);
          for (const ib of inboundsList) {
            if (ib.settings) {
              const p = typeof ib.settings === 'string' ? JSON.parse(ib.settings) : ib.settings;
              if (p && p.clients) {
                const clientObj = p.clients.find((cl: any) =>
                  (cl.email && cl.email.toLowerCase() === email.toLowerCase()) ||
                  (cl.id && cl.id.toLowerCase() === email.toLowerCase())
                );
                if (clientObj) {
                  clientObj.enable = enable;
                  await xui.updateClient(ib.id, clientObj.id, clientObj);
                }
              }
            }
          }
        } catch (e: any) {
          console.error(`[MultiPanel] updateClientEnable error Sanaei for ${email}:`, e.message);
        }
      })());
    }

    if (isRebeccaPanel(pType) || purchase.rebeccaSubUrl) {
      tasks.push(
        rebecca.updateClientEnable(email, enable).then(() => undefined).catch((e: any) => {
          console.error(`[MultiPanel] updateClientEnable error Rebecca for ${email}:`, e.message);
        })
      );
    }

    if (isMrOceanPanel(pType) || purchase.mroceanSubUrl || purchase.mroceanPortalUrl) {
      tasks.push(
        mrocean.updateClientEnable(email, enable).catch((e: any) => {
          console.error(`[MultiPanel] updateClientEnable error Mr Ocean for ${email}:`, e.message);
        })
      );
    }

    if (isPanel4(pType) || purchase.panel4SubUrl) {
      tasks.push(
        panel4.updateClientEnable(email, enable).catch((e: any) => {
          console.error(`[MultiPanel] updateClientEnable error Panel 4 for ${email}:`, e.message);
        })
      );
    }

    if (isPanel5(pType) || purchase.panel5SubUrl) {
      tasks.push(
        panel5.updateClientEnable(email, enable).catch((e: any) => {
          console.error(`[MultiPanel] updateClientEnable error Panel 5 for ${email}:`, e.message);
        })
      );
    }

    await Promise.allSettled(tasks);
    this.invalidateTrafficCache();
  }

  /**
   * Renews client traffic and expiration on connected panel(s)
   */
  public async renewClient(purchase: Purchase, volumeGb: number, durationDays: number): Promise<void> {
    const pType = purchase.panelType || 'sanaei';
    const email = purchase.id;
    let anySuccess = false;

    if (isSanaeiPanel(pType) || purchase.sanaeiSubUrl) {
      try {
        await xui.renewClient(email, volumeGb, durationDays);
        anySuccess = true;
      } catch (e: any) {
        console.error(`[MultiPanel] renewClient error Sanaei for ${email}:`, e.message);
        if (pType === 'sanaei') throw e;
      }
    }

    if (isRebeccaPanel(pType) || purchase.rebeccaSubUrl) {
      try {
        await rebecca.renewClient(email, volumeGb, durationDays);
        anySuccess = true;
      } catch (e: any) {
        console.error(`[MultiPanel] renewClient error Rebecca for ${email}:`, e.message);
        if (pType === 'rebecca') throw e;
      }
    }

    if (isMrOceanPanel(pType) || purchase.mroceanSubUrl || purchase.mroceanPortalUrl) {
      try {
        await mrocean.renewClient(email, volumeGb, durationDays);
        anySuccess = true;
      } catch (e: any) {
        console.error(`[MultiPanel] renewClient error Mr Ocean for ${email}:`, e.message);
        if (pType === 'mrocean') throw e;
      }
    }

    if (isPanel4(pType) || purchase.panel4SubUrl) {
      try {
        await panel4.renewClient(email, volumeGb, durationDays);
        anySuccess = true;
      } catch (e: any) {
        console.error(`[MultiPanel] renewClient error Panel 4 for ${email}:`, e.message);
        if (pType === 'panel4') throw e;
      }
    }

    if (isPanel5(pType) || purchase.panel5SubUrl) {
      try {
        await panel5.renewClient(email, volumeGb, durationDays);
        anySuccess = true;
      } catch (e: any) {
        console.error(`[MultiPanel] renewClient error Panel 5 for ${email}:`, e.message);
        if (pType === 'panel5') throw e;
      }
    }

    if (!anySuccess) {
      throw new Error('تمدید سرویس در سرورها با خطا مواجه شد. لطفاً اتصال پنل‌ها را بررسی فرمایید.');
    }
    this.invalidateTrafficCache();
  }

  /**
   * Deletes client on expired retention removal
   */
  public async delClient(purchase: Purchase): Promise<void> {
    const pType = purchase.panelType || 'sanaei';
    const email = purchase.id;

    if (isSanaeiPanel(pType) || purchase.sanaeiSubUrl) {
      try {
        const inboundsList = await xui.getInbounds().catch(() => []);
        for (const ib of inboundsList) {
          if (ib.settings) {
            const p = typeof ib.settings === 'string' ? JSON.parse(ib.settings) : ib.settings;
            if (p && p.clients) {
              const clientObj = p.clients.find((cl: any) =>
                (cl.email && cl.email.toLowerCase() === email.toLowerCase()) ||
                (cl.id && cl.id.toLowerCase() === email.toLowerCase())
              );
              if (clientObj) {
                await xui.delClient(ib.id, clientObj.id);
                break;
              }
            }
          }
        }
      } catch (e: any) {
        console.error(`[MultiPanel] delClient error Sanaei for ${email}:`, e.message);
      }
    }

    if (isRebeccaPanel(pType) || purchase.rebeccaSubUrl) {
      try {
        await rebecca.delClient(email);
      } catch (e: any) {
        console.error(`[MultiPanel] delClient error Rebecca for ${email}:`, e.message);
      }
    }

    if (isMrOceanPanel(pType) || purchase.mroceanSubUrl || purchase.mroceanPortalUrl) {
      try {
        await mrocean.delClient(email);
      } catch (e: any) {
        console.error(`[MultiPanel] delClient error Mr Ocean for ${email}:`, e.message);
      }
    }

    if (isPanel4(pType) || purchase.panel4SubUrl) {
      try {
        await panel4.delClient(email);
      } catch (e: any) {
        console.error(`[MultiPanel] delClient error Panel 4 for ${email}:`, e.message);
      }
    }

    if (isPanel5(pType) || purchase.panel5SubUrl) {
      try {
        await panel5.delClient(email);
      } catch (e: any) {
        console.error(`[MultiPanel] delClient error Panel 5 for ${email}:`, e.message);
      }
    }
  }

  /**
   * Fetches real-time online statistics across Sanaei, Rebecca, Mr Ocean, Panel 4, and Panel 5 separately
   */
  public async getOnlineStats(): Promise<{
    sanaei: { onlineCount: number; totalClients: number; clients: any[] };
    rebecca: { onlineCount: number; totalUsers: number; users: any[] };
    mrocean: { onlineCount: number; totalUsers: number; users: any[] };
    panel4: { onlineCount: number; totalUsers: number; users: any[] };
    panel5: { onlineCount: number; totalUsers: number; users: any[] };
    totalOnline: number;
    totalAll: number;
  }> {
    const [sanaeiRes, rebeccaRes, mroceanRes, panel4Res, panel5Res] = await Promise.allSettled([
      xui.getOnlineClients(),
      rebecca.getOnlineUsers(),
      mrocean.getOnlineUsers(),
      panel4.getOnlineUsers(),
      panel5.getOnlineUsers()
    ]);

    const sanaei = sanaeiRes.status === 'fulfilled' ? sanaeiRes.value : { onlineCount: 0, totalClients: 0, clients: [] };
    const reb = rebeccaRes.status === 'fulfilled' ? rebeccaRes.value : { onlineCount: 0, totalUsers: 0, users: [] };
    const mro = mroceanRes.status === 'fulfilled' ? mroceanRes.value : { onlineCount: 0, totalUsers: 0, users: [] };
    const p4 = panel4Res.status === 'fulfilled' ? panel4Res.value : { onlineCount: 0, totalUsers: 0, users: [] };
    const p5 = panel5Res.status === 'fulfilled' ? panel5Res.value : { onlineCount: 0, totalUsers: 0, users: [] };

    const totalOnline = (sanaei.onlineCount || 0) + (reb.onlineCount || 0) + (mro.onlineCount || 0) + (p4.onlineCount || 0) + (p5.onlineCount || 0);
    const totalAll = (sanaei.totalClients || 0) + (reb.totalUsers || 0) + (mro.totalUsers || 0) + (p4.totalUsers || 0) + (p5.totalUsers || 0);

    return {
      sanaei,
      rebecca: reb,
      mrocean: mro,
      panel4: p4,
      panel5: p5,
      totalOnline,
      totalAll
    };
  }
}

export const multiPanel = new MultiPanelService();
