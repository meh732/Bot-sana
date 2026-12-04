import crypto from 'crypto';
import https from 'https';
import axios from 'axios';
import { xui } from './xui.js';
import { rebecca } from './rebecca.js';
import { mrocean } from './mrocean.js';
import { panel4 } from './panel4.js';
import { panel5 } from './panel5.js';
import { db, User, Product, Purchase, PanelType, ComboSubMode } from './db.js';

const subFetchHttpsAgent = new https.Agent({ rejectUnauthorized: false });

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
  panelUsernames?: Partial<Record<PanelKey, string>>;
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

    // Generate ONE canonical username compatible with ALL 5 panels (starts with [a-z], contains [0-9], [a-z0-9_], <= 22 chars)
    const normalizeSharedUsername = (rawInput: string, fallbackSeed: string): string => {
      let clean = String(rawInput || '')
        .trim()
        .replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1728))
        .replace(/[٠-٩]/g, d => String.fromCharCode(d.charCodeAt(0) - 1632))
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '');

      if (!clean) {
        clean = fallbackSeed;
      }

      if (!/^[a-z]/.test(clean)) {
        clean = `u_${clean}`.replace(/_+/g, '_');
      }

      if (clean.length > 22) {
        clean = clean.slice(0, 22).replace(/_+$/g, '');
      }

      if (!/[0-9]/.test(clean)) {
        const suffix = Date.now().toString().slice(-3);
        const maxBase = Math.max(2, 22 - suffix.length - 1);
        clean = `${clean.slice(0, maxBase).replace(/_+$/g, '')}_${suffix}`;
      }

      if (clean.length < 4) {
        clean = `${clean}_${Date.now().toString().slice(-3)}`;
      }

      return clean;
    };

    const cleanUsername = user.username ? String(user.username).trim().toLowerCase().replace(/[^a-z0-9_]/g, '') : '';
    const emailPrefix = cleanUsername || `u_${String(user.chatId)}`;
    const defaultSeed = `${emailPrefix}_${Date.now().toString().slice(-6)}`;
    let clientEmail = (customName && String(customName).trim() !== '')
      ? normalizeSharedUsername(String(customName), defaultSeed)
      : normalizeSharedUsername(defaultSeed, defaultSeed);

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

    const sharedRefTag = `Ref:${clientEmail}`;

    const trySanaei = async () => {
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
        sanaeiErr = null;
        console.log(`[MultiPanel] Created Sanaei client: ${clientEmail}`);
      } catch (err: any) {
        sanaeiErr = err.message || 'خطا در اتصال به پنل سنایی';
        console.error(`[MultiPanel Error] Sanaei creation failed for ${clientEmail}:`, sanaeiErr);
      }
    };

    const tryRebecca = async () => {
      try {
        const note = `${sharedRefTag} | User:${user.chatId} | ${user.username || 'NoUser'} | ${product.name || 'Custom'}`;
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
        rebeccaErr = null;
        console.log(`[MultiPanel] Created Rebecca client: ${rebeccaClient.username || clientEmail}`);
      } catch (err: any) {
        rebeccaErr = err.message || 'خطا در اتصال به پنل ربکا';
        console.error(`[MultiPanel Error] Rebecca creation failed for ${clientEmail}:`, rebeccaErr);
      }
    };

    const tryMrOcean = async () => {
      try {
        const note = `${sharedRefTag} | ChatID:${user.chatId} | ${user.username ? '@' + user.username : 'NoUser'} | ${product.name || 'Custom'}`;
        const mroceanClient = await mrocean.addClient({
          username: clientEmail,
          volumeGb: volGb,
          durationDays: durDays,
          note
        });
        mroceanSubUrl = mroceanClient.subUrl || '';
        mroceanPortalUrl = mroceanClient.portalUrl || '';
        mroceanDetails = mroceanClient;
        mroceanErr = null;
        console.log(`[MultiPanel] Created Mr Ocean client: ${mroceanClient.username || clientEmail}`);
      } catch (err: any) {
        mroceanErr = err.message || 'خطا در اتصال به پنل مستر اوشن';
        console.error(`[MultiPanel Error] Mr Ocean creation failed for ${clientEmail}:`, mroceanErr);
      }
    };

    const tryPanel4 = async () => {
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
        panel4Err = null;
        console.log(`[MultiPanel] Created Panel 4 client: ${p4Client.email || p4Client.id || clientEmail}`);
      } catch (err: any) {
        panel4Err = err.message || 'خطا در اتصال به پنل ۴';
        console.error(`[MultiPanel Error] Panel 4 creation failed for ${clientEmail}:`, panel4Err);
      }
    };

    const tryPanel5 = async () => {
      try {
        const p5Client = await panel5.addClient({
          clientEmail,
          volumeGb: isPAYG ? 0 : volGb,
          durationDays: isPAYG ? 0 : durDays,
          targetInboundIds: selectedPanel5Inbounds,
          limitIp: product.limitIp || 0,
          chatId: String(user.chatId),
          sellerGroupName,
          note: sharedRefTag
        });
        panel5SubUrl = p5Client.subUrl || '';
        panel5Details = p5Client;
        panel5Err = null;
        console.log(`[MultiPanel] Created Panel 5 (PasarGuard) client: ${p5Client.username || clientEmail}`);
      } catch (err: any) {
        panel5Err = err.message || 'خطا در اتصال به پنل ۵ (پاسارگاد)';
        console.error(`[MultiPanel Error] Panel 5 creation failed for ${clientEmail}:`, panel5Err);
      }
    };

    if (useSanaei) await trySanaei();
    if (useRebecca) await tryRebecca();
    if (useMrOcean) await tryMrOcean();
    if (usePanel4) await tryPanel4();
    if (usePanel5) await tryPanel5();

    const isMultiPanel = [useSanaei, useRebecca, useMrOcean, usePanel4, usePanel5].filter(Boolean).length > 1;

    // Single-panel strict throws
    if (!isMultiPanel) {
      if (useSanaei && !sanaeiSubUrl) throw new Error(`خطا در ایجاد سرویس در پنل سنایی: ${sanaeiErr || 'لینک تولید نشد'}`);
      if (useRebecca && !rebeccaSubUrl) throw new Error(`خطا در ایجاد سرویس در پنل ربکا: ${rebeccaErr || 'لینک تولید نشد'}`);
      if (useMrOcean && !mroceanSubUrl && !mroceanPortalUrl) throw new Error(`خطا در ایجاد سرویس در پنل مستر اوشن: ${mroceanErr || 'لینک تولید نشد'}`);
      if (usePanel4 && !panel4SubUrl) throw new Error(`خطا در ایجاد سرویس در پنل ۴: ${panel4Err || 'لینک تولید نشد'}`);
      if (usePanel5 && !panel5SubUrl) throw new Error(`خطا در ایجاد سرویس در پنل ۵ (پاسارگاد): ${panel5Err || 'لینک تولید نشد'}`);
    } else {
      // Multi-panel combo: retry any failed panel once automatically before aborting/rolling back
      const needRetrySanaei = useSanaei && !sanaeiSubUrl;
      const needRetryRebecca = useRebecca && !rebeccaSubUrl;
      const needRetryMrOcean = useMrOcean && !mroceanSubUrl && !mroceanPortalUrl;
      const needRetryPanel4 = usePanel4 && !panel4SubUrl;
      const needRetryPanel5 = usePanel5 && !panel5SubUrl;

      if (needRetrySanaei || needRetryRebecca || needRetryMrOcean || needRetryPanel4 || needRetryPanel5) {
        await new Promise(r => setTimeout(r, 500));
        if (needRetrySanaei) await trySanaei();
        if (needRetryRebecca) await tryRebecca();
        if (needRetryMrOcean) await tryMrOcean();
        if (needRetryPanel4) await tryPanel4();
        if (needRetryPanel5) await tryPanel5();
      }

      const missingDetails: string[] = [];
      if (useSanaei && !sanaeiSubUrl) missingDetails.push(`• سنایی: ${sanaeiErr || 'عدم ایجاد کاربر'}`);
      if (useRebecca && !rebeccaSubUrl) missingDetails.push(`• ربکا: ${rebeccaErr || 'عدم ایجاد کاربر'}`);
      if (useMrOcean && !mroceanSubUrl && !mroceanPortalUrl) missingDetails.push(`• مستر اوشن: ${mroceanErr || 'عدم ایجاد کاربر'}`);
      if (usePanel4 && !panel4SubUrl) missingDetails.push(`• پنل ۴: ${panel4Err || 'عدم ایجاد کاربر'}`);
      if (usePanel5 && !panel5SubUrl) missingDetails.push(`• پنل ۵ (پاسارگاد): ${panel5Err || 'عدم ایجاد کاربر'}`);

      if (missingDetails.length > 0) {
        // Roll back partial creations on the other panels so no orphan accounts remain
        const rollbackTasks: Promise<any>[] = [];
        if (sanaeiSubUrl) {
          rollbackTasks.push((async () => {
            try {
              const targetName = sanaeiDetails?.email || clientEmail;
              const inboundsList = await xui.getInbounds().catch(() => []);
              for (const ib of inboundsList) {
                const p = typeof ib.settings === 'string' ? JSON.parse(ib.settings) : ib.settings;
                const cl = p?.clients?.find((c: any) => c.email?.toLowerCase() === targetName.toLowerCase());
                if (cl) {
                  await xui.delClient(ib.id, cl.id);
                  break;
                }
              }
            } catch {}
          })());
        }
        if (rebeccaSubUrl) rollbackTasks.push(rebecca.delClient(rebeccaDetails?.username || clientEmail).catch(() => {}));
        if (mroceanSubUrl || mroceanPortalUrl) rollbackTasks.push(mrocean.delClient(mroceanDetails?.username || clientEmail).catch(() => {}));
        if (panel4SubUrl) rollbackTasks.push(panel4.delClient(panel4Details?.username || panel4Details?.email || clientEmail).catch(() => {}));
        if (panel5SubUrl) rollbackTasks.push(panel5.delClient(panel5Details?.username || panel5Details?.email || clientEmail).catch(() => {}));
        await Promise.allSettled(rollbackTasks);

        throw new Error(`خطا در ساخت اکانت ترکیبی — همه پنل‌های انتخابی تکمیل نشدند (موارد ناموفق):\n${missingDetails.join('\n')}`);
      }
    }

    const panelUsernames: Partial<Record<PanelKey, string>> = {};
    if (sanaeiSubUrl) panelUsernames.sanaei = String(sanaeiDetails?.email || clientEmail);
    if (rebeccaSubUrl) panelUsernames.rebecca = String(rebeccaDetails?.username || clientEmail);
    if (mroceanSubUrl || mroceanPortalUrl) panelUsernames.mrocean = String(mroceanDetails?.username || clientEmail);
    if (panel4SubUrl) panelUsernames.panel4 = String(panel4Details?.username || panel4Details?.email || clientEmail);
    if (panel5SubUrl) panelUsernames.panel5 = String(panel5Details?.username || panel5Details?.email || clientEmail);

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
    const mroceanSubId = panelUsernames.mrocean || clientEmail;
    const panel4SubId = panel4Details?.subId || panelUsernames.panel4 || '';
    const panel5SubId = panel5Details?.subId || panelUsernames.panel5 || '';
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
      panel5Details,
      panelUsernames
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

      const panelSpecificName = purchase.panelUsernames?.[cl.panel]
        ? String(purchase.panelUsernames[cl.panel]).trim().toLowerCase()
        : '';

      const matchesEmailOrId =
        (cleanPId.length >= 4 && (clEmail === cleanPId || clId === cleanPId)) ||
        (panelSpecificName.length >= 3 && (clEmail === panelSpecificName || clId === panelSpecificName || clSubId === panelSpecificName));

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
      panelUrls.map(({ url }) => this.fetchSubProxyLines(url, 5500))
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
   * Fetches and decodes V2Ray proxy URI lines from any panel subscription URL
   */
  public async fetchSubProxyLines(url: string, timeoutMs: number = 4000): Promise<string[]> {
    const rawUrl = String(url || '').trim();
    if (!rawUrl || (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://'))) {
      return [];
    }
    const cleanUrl = rawUrl.includes('/sub/sub/') ? rawUrl.replace(/\/sub\/sub\//g, '/sub/') : rawUrl;
    try {
      const res = await axios.get(cleanUrl, {
        headers: { 'User-Agent': 'v2rayNG/1.8.5' },
        httpsAgent: subFetchHttpsAgent,
        timeout: timeoutMs,
        responseType: 'text',
        validateStatus: () => true
      });
      if (res.status < 200 || res.status >= 300 || !res.data) return [];
      let body = String(res.data).trim();
      if (!body) return [];
      const hasScheme = /^(vless|vmess|trojan|ss|ssr|hy2|hysteria|hysteria2|tuic|wireguard|socks|http):\/\//im.test(body);
      if (!hasScheme && /^[A-Za-z0-9+/=_\r\n-]+$/.test(body)) {
        try {
          const normalizedB64 = body.replace(/-/g, '+').replace(/_/g, '/');
          const decoded = Buffer.from(normalizedB64, 'base64').toString('utf8').trim();
          if (/^(vless|vmess|trojan|ss|ssr|hy2|hysteria|hysteria2|tuic|wireguard|socks|http):\/\//im.test(decoded)) {
            body = decoded;
          }
        } catch {}
      }
      const lines = body
        .split(/\r?\n/)
        .map(l => l.trim())
        .filter(l => /^(vless|vmess|trojan|ss|ssr|hy2|hysteria|hysteria2|tuic|wireguard|socks|http):\/\//i.test(l));
      const nonDummy = lines.filter(l => !l.includes('00000000-0000-0000-0000-000000000000@127.0.0.1'));
      return nonDummy.length > 0 ? nonDummy : lines;
    } catch {
      return [];
    }
  }

  /**
   * Collects every active panel's subscription URL for a purchase and fetches 1 representative direct config URI per panel
   */
  public async extractPanelLinksAndSampleConfigs(purchase: Partial<Purchase>): Promise<Array<{
    panel: PanelKey | 'primary';
    label: string;
    icon: string;
    subUrl: string;
    sampleConfig: string;
    allConfigs: string[];
  }>> {
    if (!purchase) return [];

    const items: Array<{ panel: PanelKey | 'primary'; label: string; icon: string; subUrl: string }> = [];
    if (purchase.sanaeiSubUrl) {
      items.push({ panel: 'sanaei', label: 'سرور سنایی', icon: '🔵', subUrl: purchase.sanaeiSubUrl });
    }
    if (purchase.rebeccaSubUrl) {
      items.push({ panel: 'rebecca', label: 'سرور ربکا', icon: '🟣', subUrl: purchase.rebeccaSubUrl });
    }
    if (purchase.mroceanSubUrl || purchase.mroceanPortalUrl) {
      items.push({ panel: 'mrocean', label: 'مستر اوشن', icon: '🌊', subUrl: purchase.mroceanSubUrl || purchase.mroceanPortalUrl || '' });
    }
    if (purchase.panel4SubUrl) {
      items.push({ panel: 'panel4', label: 'پنل ۴', icon: '🔸', subUrl: purchase.panel4SubUrl });
    }
    if (purchase.panel5SubUrl) {
      items.push({ panel: 'panel5', label: 'پاسارگاد (پنل ۵)', icon: '🛡️', subUrl: purchase.panel5SubUrl });
    }

    if (items.length === 0 && purchase.subUrl && purchase.subUrl !== purchase.unifiedSubUrl) {
      const pType = String(purchase.panelType || '').toLowerCase();
      const fallbackMap: Record<string, { panel: PanelKey | 'primary'; label: string; icon: string }> = {
        sanaei: { panel: 'sanaei', label: 'سرور سنایی', icon: '🔵' },
        xui: { panel: 'sanaei', label: 'سرور سنایی', icon: '🔵' },
        rebecca: { panel: 'rebecca', label: 'سرور ربکا', icon: '🟣' },
        mrocean: { panel: 'mrocean', label: 'مستر اوشن', icon: '🌊' },
        panel4: { panel: 'panel4', label: 'پنل ۴', icon: '🔸' },
        panel5: { panel: 'panel5', label: 'پاسارگاد (پنل ۵)', icon: '🛡️' }
      };
      const meta = fallbackMap[pType] || { panel: 'primary', label: 'سرور اصلی', icon: '🔗' };
      items.push({ ...meta, subUrl: purchase.subUrl });
    }

    if (items.length === 0) return [];

    const fetched = await Promise.all(
      items.map(async item => {
        let lines = await this.fetchSubProxyLines(item.subUrl, 3800);
        if (lines.length === 0 && item.panel === 'rebecca') {
          try {
            const rebLines = await this.withTimeout(rebecca.getDirectConfigs(item.subUrl), 3000, []);
            if (Array.isArray(rebLines) && rebLines.length > 0) {
              lines = rebLines.filter(l => /^(vless|vmess|trojan|ss|ssr|hy2|hysteria|hysteria2|tuic|wireguard):\/\//i.test(String(l).trim()));
            }
          } catch {}
        }
        return {
          ...item,
          sampleConfig: lines[0] || '',
          allConfigs: lines
        };
      })
    );

    return fetched;
  }

  /**
   * Disables or enables client across all associated panels simultaneously
   */
  public async updateClientEnable(purchase: Purchase, enable: boolean): Promise<void> {
    const pType = purchase.panelType || 'sanaei';
    const baseEmail = purchase.id;
    const tasks: Promise<void>[] = [];

    if (isSanaeiPanel(pType) || purchase.sanaeiSubUrl) {
      const target = purchase.panelUsernames?.sanaei || baseEmail;
      tasks.push((async () => {
        try {
          const inboundsList = await xui.getInbounds().catch(() => []);
          for (const ib of inboundsList) {
            if (ib.settings) {
              const p = typeof ib.settings === 'string' ? JSON.parse(ib.settings) : ib.settings;
              if (p && p.clients) {
                const clientObj = p.clients.find((cl: any) =>
                  (cl.email && cl.email.toLowerCase() === target.toLowerCase()) ||
                  (cl.id && cl.id.toLowerCase() === target.toLowerCase())
                );
                if (clientObj) {
                  clientObj.enable = enable;
                  await xui.updateClient(ib.id, clientObj.id, clientObj);
                }
              }
            }
          }
        } catch (e: any) {
          console.error(`[MultiPanel] updateClientEnable error Sanaei for ${target}:`, e.message);
        }
      })());
    }

    if (isRebeccaPanel(pType) || purchase.rebeccaSubUrl) {
      const target = purchase.panelUsernames?.rebecca || baseEmail;
      tasks.push(
        rebecca.updateClientEnable(target, enable).then(() => undefined).catch((e: any) => {
          console.error(`[MultiPanel] updateClientEnable error Rebecca for ${target}:`, e.message);
        })
      );
    }

    if (isMrOceanPanel(pType) || purchase.mroceanSubUrl || purchase.mroceanPortalUrl) {
      const target = purchase.panelUsernames?.mrocean || baseEmail;
      tasks.push(
        mrocean.updateClientEnable(target, enable).catch((e: any) => {
          console.error(`[MultiPanel] updateClientEnable error Mr Ocean for ${target}:`, e.message);
        })
      );
    }

    if (isPanel4(pType) || purchase.panel4SubUrl) {
      const target = purchase.panelUsernames?.panel4 || purchase.panel4Details?.username || baseEmail;
      tasks.push(
        panel4.updateClientEnable(target, enable).catch((e: any) => {
          console.error(`[MultiPanel] updateClientEnable error Panel 4 for ${target}:`, e.message);
        })
      );
    }

    if (isPanel5(pType) || purchase.panel5SubUrl) {
      const target = purchase.panelUsernames?.panel5 || purchase.panel5Details?.username || baseEmail;
      tasks.push(
        panel5.updateClientEnable(target, enable).catch((e: any) => {
          console.error(`[MultiPanel] updateClientEnable error Panel 5 for ${target}:`, e.message);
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
    const baseEmail = purchase.id;
    let anySuccess = false;

    if (isSanaeiPanel(pType) || purchase.sanaeiSubUrl) {
      const target = purchase.panelUsernames?.sanaei || baseEmail;
      try {
        await xui.renewClient(target, volumeGb, durationDays);
        anySuccess = true;
      } catch (e: any) {
        console.error(`[MultiPanel] renewClient error Sanaei for ${target}:`, e.message);
        if (pType === 'sanaei') throw e;
      }
    }

    if (isRebeccaPanel(pType) || purchase.rebeccaSubUrl) {
      const target = purchase.panelUsernames?.rebecca || baseEmail;
      try {
        await rebecca.renewClient(target, volumeGb, durationDays);
        anySuccess = true;
      } catch (e: any) {
        console.error(`[MultiPanel] renewClient error Rebecca for ${target}:`, e.message);
        if (pType === 'rebecca') throw e;
      }
    }

    if (isMrOceanPanel(pType) || purchase.mroceanSubUrl || purchase.mroceanPortalUrl) {
      const target = purchase.panelUsernames?.mrocean || baseEmail;
      try {
        await mrocean.renewClient(target, volumeGb, durationDays);
        anySuccess = true;
      } catch (e: any) {
        console.error(`[MultiPanel] renewClient error Mr Ocean for ${target}:`, e.message);
        if (pType === 'mrocean') throw e;
      }
    }

    if (isPanel4(pType) || purchase.panel4SubUrl) {
      const target = purchase.panelUsernames?.panel4 || purchase.panel4Details?.username || baseEmail;
      try {
        await panel4.renewClient(target, volumeGb, durationDays);
        anySuccess = true;
      } catch (e: any) {
        console.error(`[MultiPanel] renewClient error Panel 4 for ${target}:`, e.message);
        if (pType === 'panel4') throw e;
      }
    }

    if (isPanel5(pType) || purchase.panel5SubUrl) {
      const target = purchase.panelUsernames?.panel5 || purchase.panel5Details?.username || baseEmail;
      try {
        await panel5.renewClient(target, volumeGb, durationDays);
        anySuccess = true;
      } catch (e: any) {
        console.error(`[MultiPanel] renewClient error Panel 5 for ${target}:`, e.message);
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
    const baseEmail = purchase.id;

    if (isSanaeiPanel(pType) || purchase.sanaeiSubUrl) {
      const target = purchase.panelUsernames?.sanaei || baseEmail;
      try {
        const inboundsList = await xui.getInbounds().catch(() => []);
        for (const ib of inboundsList) {
          if (ib.settings) {
            const p = typeof ib.settings === 'string' ? JSON.parse(ib.settings) : ib.settings;
            if (p && p.clients) {
              const clientObj = p.clients.find((cl: any) =>
                (cl.email && cl.email.toLowerCase() === target.toLowerCase()) ||
                (cl.id && cl.id.toLowerCase() === target.toLowerCase())
              );
              if (clientObj) {
                await xui.delClient(ib.id, clientObj.id);
                break;
              }
            }
          }
        }
      } catch (e: any) {
        console.error(`[MultiPanel] delClient error Sanaei for ${target}:`, e.message);
      }
    }

    if (isRebeccaPanel(pType) || purchase.rebeccaSubUrl) {
      const target = purchase.panelUsernames?.rebecca || baseEmail;
      try {
        await rebecca.delClient(target);
      } catch (e: any) {
        console.error(`[MultiPanel] delClient error Rebecca for ${target}:`, e.message);
      }
    }

    if (isMrOceanPanel(pType) || purchase.mroceanSubUrl || purchase.mroceanPortalUrl) {
      const target = purchase.panelUsernames?.mrocean || baseEmail;
      try {
        await mrocean.delClient(target);
      } catch (e: any) {
        console.error(`[MultiPanel] delClient error Mr Ocean for ${target}:`, e.message);
      }
    }

    if (isPanel4(pType) || purchase.panel4SubUrl) {
      const target = purchase.panelUsernames?.panel4 || purchase.panel4Details?.username || baseEmail;
      try {
        await panel4.delClient(target);
      } catch (e: any) {
        console.error(`[MultiPanel] delClient error Panel 4 for ${target}:`, e.message);
      }
    }

    if (isPanel5(pType) || purchase.panel5SubUrl) {
      const target = purchase.panelUsernames?.panel5 || purchase.panel5Details?.username || baseEmail;
      try {
        await panel5.delClient(target);
      } catch (e: any) {
        console.error(`[MultiPanel] delClient error Panel 5 for ${target}:`, e.message);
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

function escapeHtmlSafe(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export async function formatPurchaseLinksAndConfigsHtml(
  purchase: Partial<Purchase>,
  options?: { cleanLabels?: boolean }
): Promise<{
  linksText: string;
  sampleConfigsText: string;
  combinedText: string;
  panelItems: Array<{ panel: PanelKey | 'primary'; label: string; icon: string; subUrl: string; sampleConfig: string; allConfigs: string[] }>;
}> {
  const cleanLabels = Boolean(options?.cleanLabels);
  const cleanLabelMap: Record<string, string> = {
    sanaei: 'سرور ۱',
    rebecca: 'سرور ۲',
    mrocean: 'سرور ۳',
    panel4: 'سرور ۴',
    panel5: 'سرور ۵',
    primary: 'سرور اصلی'
  };

  const panelItems = await multiPanel.extractPanelLinksAndSampleConfigs(purchase);

  let linksText = '';
  if (purchase.unifiedSubUrl) {
    linksText += `🌐 <b>لینک سابسکریپشن یکپارچه (ترکیبی):</b>\n<code>${escapeHtmlSafe(purchase.unifiedSubUrl)}</code>\n\n`;
  }

  for (const item of panelItems) {
    const lbl = cleanLabels ? (cleanLabelMap[item.panel] || item.label) : item.label;
    linksText += `${item.icon} <b>لینک سابسکریپشن ${lbl}:</b>\n<code>${escapeHtmlSafe(item.subUrl)}</code>\n\n`;
  }

  if (!linksText && purchase.subUrl) {
    linksText = `🔗 <b>لینک اختصاصی سابسکریپشن:</b>\n<code>${escapeHtmlSafe(purchase.subUrl)}</code>\n\n`;
  }

  let sampleConfigsText = '';
  const itemsWithSample = panelItems.filter(it => Boolean(it.sampleConfig));
  if (itemsWithSample.length > 0) {
    sampleConfigsText += `⚙️ <b>یک کانفیگ مستقیم از هر پنل:</b>\n\n`;
    for (const item of itemsWithSample) {
      const lbl = cleanLabels ? (cleanLabelMap[item.panel] || item.label) : item.label;
      sampleConfigsText += `${item.icon} <b>کانفیگ ${lbl}:</b>\n<code>${escapeHtmlSafe(item.sampleConfig)}</code>\n\n`;
    }
  }

  return {
    linksText,
    sampleConfigsText,
    combinedText: linksText + sampleConfigsText,
    panelItems
  };
}

export function splitTelegramHtmlChunks(text: string, maxLen: number = 3850): string[] {
  const src = String(text || '');
  if (src.length <= maxLen) return [src];

  const blocks = src.split('\n\n');
  const chunks: string[] = [];
  let current = '';

  for (const block of blocks) {
    const candidate = current ? `${current}\n\n${block}` : block;
    if (candidate.length <= maxLen) {
      current = candidate;
    } else {
      if (current) {
        chunks.push(current);
        current = '';
      }
      if (block.length <= maxLen) {
        current = block;
      } else {
        // Rare single block > maxLen (e.g., gigantic vmess URI)
        const lines = block.split('\n');
        for (const line of lines) {
          const lineCand = current ? `${current}\n${line}` : line;
          if (lineCand.length <= maxLen) {
            current = lineCand;
          } else {
            if (current) chunks.push(current);
            current = line.slice(0, maxLen);
          }
        }
      }
    }
  }
  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [src.slice(0, maxLen)];
}

