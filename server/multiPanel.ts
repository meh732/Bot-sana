import crypto from 'crypto';
import https from 'https';
import axios from 'axios';
import { xui } from './xui.js';
import { rebecca } from './rebecca.js';
import { mrocean } from './mrocean.js';
import { panel4 } from './panel4.js';
import { panel5 } from './panel5.js';
import { panel6 } from './panel6.js';
import { db, User, Product, Purchase, PanelType, ComboSubMode } from './db.js';

const subFetchHttpsAgent = new https.Agent({ rejectUnauthorized: false });

export type PanelKey = 'sanaei' | 'rebecca' | 'mrocean' | 'panel4' | 'panel5' | 'panel6';

function getPanelTokens(panelType?: PanelType | string): Set<string> {
  const raw = String(panelType || '').trim().toLowerCase();
  if (!raw) return new Set();
  const tokens = new Set(raw.split(/[_\s+,|]+/).filter(Boolean));
  if (tokens.has('xui')) tokens.add('sanaei');
  return tokens;
}

export function isSanaeiPanel(panelType?: PanelType | string): boolean {
  const raw = String(panelType || '').toLowerCase();
  const tokens = getPanelTokens(panelType);
  return tokens.has('sanaei') || tokens.has('xui') || tokens.has('both') || tokens.has('all') || raw.includes('سنایی') || raw.includes('xui');
}

export function isRebeccaPanel(panelType?: PanelType | string): boolean {
  const raw = String(panelType || '').toLowerCase();
  const tokens = getPanelTokens(panelType);
  return tokens.has('rebecca') || tokens.has('both') || tokens.has('all') || raw.includes('ربکا') || raw.includes('rebecca');
}

export function isMrOceanPanel(panelType?: PanelType | string): boolean {
  const raw = String(panelType || '').toLowerCase();
  const tokens = getPanelTokens(panelType);
  return tokens.has('mrocean') || tokens.has('ocean') || tokens.has('all') || raw.includes('mrocean') || raw.includes('ocean') || raw.includes('مستر') || raw.includes('اوشن');
}

export function isPanel4(panelType?: PanelType | string): boolean {
  const raw = String(panelType || '').toLowerCase();
  const tokens = getPanelTokens(panelType);
  return tokens.has('panel4') || tokens.has('panel_4') || tokens.has('all') || raw.includes('panel4') || raw.includes('پنل ۴') || raw.includes('پنل4');
}

export function isPanel5(panelType?: PanelType | string): boolean {
  const raw = String(panelType || '').toLowerCase();
  const tokens = getPanelTokens(panelType);
  if (tokens.has('panel5') || tokens.has('panel_5') || tokens.has('parsian') || tokens.has('پارسیان') || tokens.has('all') || raw.includes('panel5') || raw.includes('پارسیان') || raw.includes('parsian')) {
    return true;
  }
  const withoutP6 = raw
    .replace(/پاسارگاد\s*[2۲]/g, '')
    .replace(/pasarguard\s*[2۲]/g, '')
    .replace(/panel[\s_]*6/g, '');
  return withoutP6.includes('پاسارگاد') || withoutP6.includes('pasarguard');
}

export function isPanel6(panelType?: PanelType | string): boolean {
  const raw = String(panelType || '').toLowerCase();
  const tokens = getPanelTokens(panelType);
  return (
    tokens.has('panel6') ||
    tokens.has('panel_6') ||
    tokens.has('pasarguard2') ||
    tokens.has('all') ||
    raw.includes('panel6') ||
    raw.includes('panel_6') ||
    raw.includes('pasarguard2') ||
    raw.includes('pasarguard 2') ||
    /پاسارگاد\s*[2۲]/.test(raw)
  );
}

export function getActivePanelsForType(panelType?: PanelType | string): PanelKey[] {
  const list: PanelKey[] = [];
  if (isSanaeiPanel(panelType)) list.push('sanaei');
  if (isRebeccaPanel(panelType)) list.push('rebecca');
  if (isMrOceanPanel(panelType)) list.push('mrocean');
  if (isPanel4(panelType)) list.push('panel4');
  if (isPanel5(panelType)) list.push('panel5');
  if (isPanel6(panelType)) list.push('panel6');
  return list;
}

export function isComboPanelType(panelType?: PanelType | string): boolean {
  return getActivePanelsForType(panelType).length > 1;
}

export function isComboPurchase(purchase?: Partial<Purchase> | null): boolean {
  if (!purchase) return false;
  if (isComboPanelType(purchase.panelType)) return true;
  const p = purchase as any;
  const panelCount = [
    Boolean(purchase.sanaeiSubUrl || p.sanaeiDetails),
    Boolean(purchase.rebeccaSubUrl || p.rebeccaDetails),
    Boolean(purchase.mroceanSubUrl || purchase.mroceanPortalUrl || p.mroceanDetails),
    Boolean(purchase.panel4SubUrl || purchase.panel4Details),
    Boolean(purchase.panel5SubUrl || purchase.panel5Details),
    Boolean(purchase.panel6SubUrl || purchase.panel6Details)
  ].filter(Boolean).length;
  return panelCount > 1;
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
  panel6SubUrl?: string;
  sanaeiDetails?: any;
  rebeccaDetails?: any;
  mroceanDetails?: any;
  panel4Details?: any;
  panel5Details?: any;
  panel6Details?: any;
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
  panel: 'sanaei' | 'rebecca' | 'mrocean' | 'panel4' | 'panel5' | 'panel6';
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
      panel6InboundId?: number | string;
      panel6InboundIds?: (number | string)[];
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
    const usePanel6 = isPanel6(panelType);

    // Generate ONE canonical username compatible with ALL 6 panels (starts with [a-z], contains [0-9], [a-z0-9_], <= 22 chars)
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

    const selectedPanel6Inbounds = (product.panel6InboundIds && product.panel6InboundIds.length > 0)
      ? product.panel6InboundIds
      : (product.panel6InboundId ? [product.panel6InboundId] : undefined);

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
    let panel6SubUrl = '';
    let sanaeiDetails: any = null;
    let rebeccaDetails: any = null;
    let mroceanDetails: any = null;
    let panel4Details: any = null;
    let panel5Details: any = null;
    let panel6Details: any = null;

    let sanaeiErr: string | null = null;
    let rebeccaErr: string | null = null;
    let mroceanErr: string | null = null;
    let panel4Err: string | null = null;
    let panel5Err: string | null = null;
    let panel6Err: string | null = null;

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

    const tryPanel6 = async () => {
      try {
        const p6Client = await panel6.addClient({
          clientEmail,
          volumeGb: isPAYG ? 0 : volGb,
          durationDays: isPAYG ? 0 : durDays,
          targetInboundIds: selectedPanel6Inbounds,
          limitIp: product.limitIp || 0,
          chatId: String(user.chatId),
          sellerGroupName,
          note: sharedRefTag
        });
        panel6SubUrl = p6Client.subUrl || '';
        panel6Details = p6Client;
        panel6Err = null;
        console.log(`[MultiPanel] Created Panel 6 (PasarGuard 2) client: ${p6Client.username || clientEmail}`);
      } catch (err: any) {
        panel6Err = err.message || 'خطا در اتصال به پنل ۶ (پاسارگاد ۲)';
        console.error(`[MultiPanel Error] Panel 6 creation failed for ${clientEmail}:`, panel6Err);
      }
    };

    if (useSanaei) await trySanaei();
    if (useRebecca) await tryRebecca();
    if (useMrOcean) await tryMrOcean();
    if (usePanel4) await tryPanel4();
    if (usePanel5) await tryPanel5();
    if (usePanel6) await tryPanel6();

    const isMultiPanel = [useSanaei, useRebecca, useMrOcean, usePanel4, usePanel5, usePanel6].filter(Boolean).length > 1;

    // Single-panel strict throws
    if (!isMultiPanel) {
      if (useSanaei && !sanaeiSubUrl) throw new Error(`خطا در ایجاد سرویس در پنل سنایی: ${sanaeiErr || 'لینک تولید نشد'}`);
      if (useRebecca && !rebeccaSubUrl) throw new Error(`خطا در ایجاد سرویس در پنل ربکا: ${rebeccaErr || 'لینک تولید نشد'}`);
      if (useMrOcean && !mroceanSubUrl && !mroceanPortalUrl) throw new Error(`خطا در ایجاد سرویس در پنل مستر اوشن: ${mroceanErr || 'لینک تولید نشد'}`);
      if (usePanel4 && !panel4SubUrl) throw new Error(`خطا در ایجاد سرویس در پنل ۴: ${panel4Err || 'لینک تولید نشد'}`);
      if (usePanel5 && !panel5SubUrl) throw new Error(`خطا در ایجاد سرویس در پنل ۵ (پاسارگاد): ${panel5Err || 'لینک تولید نشد'}`);
      if (usePanel6 && !panel6SubUrl) throw new Error(`خطا در ایجاد سرویس در پنل ۶ (پاسارگاد ۲): ${panel6Err || 'لینک تولید نشد'}`);
    } else {
      // Multi-panel combo: retry any failed panel once automatically before aborting/rolling back
      const needRetrySanaei = useSanaei && !sanaeiSubUrl;
      const needRetryRebecca = useRebecca && !rebeccaSubUrl;
      const needRetryMrOcean = useMrOcean && !mroceanSubUrl && !mroceanPortalUrl;
      const needRetryPanel4 = usePanel4 && !panel4SubUrl;
      const needRetryPanel5 = usePanel5 && !panel5SubUrl;
      const needRetryPanel6 = usePanel6 && !panel6SubUrl;

      if (needRetrySanaei || needRetryRebecca || needRetryMrOcean || needRetryPanel4 || needRetryPanel5 || needRetryPanel6) {
        await new Promise(r => setTimeout(r, 500));
        if (needRetrySanaei) await trySanaei();
        if (needRetryRebecca) await tryRebecca();
        if (needRetryMrOcean) await tryMrOcean();
        if (needRetryPanel4) await tryPanel4();
        if (needRetryPanel5) await tryPanel5();
        if (needRetryPanel6) await tryPanel6();
      }

      const missingDetails: string[] = [];
      if (useSanaei && !sanaeiSubUrl) missingDetails.push(`• سنایی: ${sanaeiErr || 'عدم ایجاد کاربر'}`);
      if (useRebecca && !rebeccaSubUrl) missingDetails.push(`• ربکا: ${rebeccaErr || 'عدم ایجاد کاربر'}`);
      if (useMrOcean && !mroceanSubUrl && !mroceanPortalUrl) missingDetails.push(`• مستر اوشن: ${mroceanErr || 'عدم ایجاد کاربر'}`);
      if (usePanel4 && !panel4SubUrl) missingDetails.push(`• پنل ۴: ${panel4Err || 'عدم ایجاد کاربر'}`);
      if (usePanel5 && !panel5SubUrl) missingDetails.push(`• پنل ۵ (پاسارگاد): ${panel5Err || 'عدم ایجاد کاربر'}`);
      if (usePanel6 && !panel6SubUrl) missingDetails.push(`• پنل ۶ (پاسارگاد ۲): ${panel6Err || 'عدم ایجاد کاربر'}`);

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
        if (panel6SubUrl) rollbackTasks.push(panel6.delClient(panel6Details?.username || panel6Details?.email || clientEmail).catch(() => {}));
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
    if (panel6SubUrl) panelUsernames.panel6 = String(panel6Details?.username || panel6Details?.email || clientEmail);

    const fallbackPanelSubUrl = sanaeiSubUrl || rebeccaSubUrl || mroceanSubUrl || mroceanPortalUrl || panel4SubUrl || panel5SubUrl || panel6SubUrl;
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
    } else if (effectiveSubMode === 'panel6' && panel6SubUrl) {
      primarySubUrl = panel6SubUrl;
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
    const panel6SubId = panel6Details?.subId || panelUsernames.panel6 || '';
    const primarySubId = sanaeiSubId || rebeccaSubId || mroceanSubId || panel4SubId || panel5SubId || panel6SubId || '';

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
      panel6SubUrl: panel6SubUrl || undefined,
      sanaeiDetails,
      rebeccaDetails,
      mroceanDetails,
      panel4Details,
      panel5Details,
      panel6Details,
      panelUsernames
    };
  }

  private trafficCache: { data: UnifiedTrafficClient[]; timestamp: number } | null = null;
  private trafficCacheTtlMs = 45 * 1000; // 45 seconds TTL for responsive combo quota monitoring
  private inflightTrafficPromise: Promise<UnifiedTrafficClient[]> | null = null;
  private lastFailedPanels: Set<PanelKey> = new Set();

  public invalidateTrafficCache(): void {
    this.trafficCache = null;
  }

  private withTimeoutResult<T>(promise: Promise<T>, ms: number, fallback: T): Promise<{ ok: boolean; value: T }> {
    let timer: NodeJS.Timeout;
    return Promise.race([
      promise
        .then(value => ({ ok: true, value }))
        .catch(() => ({ ok: false, value: fallback }))
        .finally(() => clearTimeout(timer)),
      new Promise<{ ok: boolean; value: T }>(resolve => {
        timer = setTimeout(() => resolve({ ok: false, value: fallback }), ms);
      })
    ]);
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
        const nextFailedPanels = new Set<PanelKey>();

        const hasSanaei = !!(state.panel?.url && state.panel.url.trim() !== '' && state.panel.panelType !== 'rebecca');
        const hasRebecca = !!(state.rebeccaPanel?.url && state.rebeccaPanel?.enabled !== false);
        const hasMrOcean = !!(state.mroceanPanel?.url && state.mroceanPanel?.enabled !== false);
        const hasPanel4 = !!(state.panel4?.url && state.panel4?.enabled !== false);
        const hasPanel5 = !!(state.panel5?.url && state.panel5?.enabled !== false);
        const hasPanel6 = !!(state.panel6?.url && state.panel6?.enabled !== false);

        const [sanaeiRes, rebeccaRes, mroceanRes, p4Res, p5Res, p6Res] = await Promise.all([
          hasSanaei ? this.withTimeoutResult(xui.getXuiAllClientsWithTrafficDirect(), 5500, []) : Promise.resolve({ ok: true, value: [] }),
          hasRebecca ? this.withTimeoutResult(rebecca.getAllClientsWithTraffic(), 5500, []) : Promise.resolve({ ok: true, value: [] }),
          hasMrOcean ? this.withTimeoutResult(mrocean.getAllClientsWithTraffic(), 5500, []) : Promise.resolve({ ok: true, value: [] }),
          hasPanel4 ? this.withTimeoutResult(panel4.getAllClientsWithTraffic(), 5500, []) : Promise.resolve({ ok: true, value: [] }),
          hasPanel5 ? this.withTimeoutResult(panel5.getAllClientsWithTraffic(), 5500, []) : Promise.resolve({ ok: true, value: [] }),
          hasPanel6 ? this.withTimeoutResult(panel6.getAllClientsWithTraffic(), 5500, []) : Promise.resolve({ ok: true, value: [] })
        ]);

        if (hasSanaei && (!sanaeiRes.ok || !Array.isArray(sanaeiRes.value) || sanaeiRes.value.length === 0)) nextFailedPanels.add('sanaei');
        if (hasRebecca && (!rebeccaRes.ok || !Array.isArray(rebeccaRes.value) || rebeccaRes.value.length === 0)) nextFailedPanels.add('rebecca');
        if (hasMrOcean && (!mroceanRes.ok || !Array.isArray(mroceanRes.value) || mroceanRes.value.length === 0)) nextFailedPanels.add('mrocean');
        if (hasPanel4 && (!p4Res.ok || !Array.isArray(p4Res.value) || p4Res.value.length === 0)) nextFailedPanels.add('panel4');
        if (hasPanel5 && (!p5Res.ok || !Array.isArray(p5Res.value) || p5Res.value.length === 0)) nextFailedPanels.add('panel5');
        if (hasPanel6 && (!p6Res.ok || !Array.isArray(p6Res.value) || p6Res.value.length === 0)) nextFailedPanels.add('panel6');
        this.lastFailedPanels = nextFailedPanels;

        if (Array.isArray(sanaeiRes.value)) {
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

        if (Array.isArray(rebeccaRes.value)) {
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

        if (Array.isArray(mroceanRes.value)) {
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

        if (Array.isArray(p4Res.value)) {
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

        if (Array.isArray(p5Res.value)) {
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

        if (Array.isArray(p6Res.value)) {
          for (const cl of p6Res.value) {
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
              panel: 'panel6'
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
      purchase.panel5SubUrl,
      purchase.panel6SubUrl
    ];
    for (const u of urlCandidates) {
      const tok = rebecca.extractSubToken(u);
      if (tok && tok.length >= 4) subTokens.add(tok.toLowerCase());
    }

    const allowedPanels = new Set<string>();
    for (const p of getActivePanelsForType(purchase.panelType)) allowedPanels.add(p);
    const pAny = purchase as any;
    if (purchase.sanaeiSubUrl || pAny.sanaeiDetails) allowedPanels.add('sanaei');
    if (purchase.rebeccaSubUrl || pAny.rebeccaDetails) allowedPanels.add('rebecca');
    if (purchase.mroceanSubUrl || purchase.mroceanPortalUrl || pAny.mroceanDetails) allowedPanels.add('mrocean');
    if (purchase.panel4SubUrl || purchase.panel4Details) allowedPanels.add('panel4');
    if (purchase.panel5SubUrl || purchase.panel5Details) allowedPanels.add('panel5');
    if (purchase.panel6SubUrl || purchase.panel6Details) allowedPanels.add('panel6');

    const seenKeys = new Set<string>();
    const matched: UnifiedTrafficClient[] = [];

    for (const cl of allClients) {
      if (allowedPanels.size > 0 && !allowedPanels.has(cl.panel)) continue;

      const clEmail = cl.email ? String(cl.email).trim().toLowerCase() : '';
      const clId = cl.id ? String(cl.id).trim().toLowerCase() : '';
      const clSubId = cl.subId ? String(cl.subId).trim().toLowerCase() : '';
      const clToken = cl.token ? String(cl.token).trim().toLowerCase() : '';
      const clSubUrl = cl.subUrl ? String(cl.subUrl).trim().toLowerCase() : '';

      const panelDetailsObj = (purchase as any)[`${cl.panel}Details`];
      const candidateNames = new Set<string>();
      if (cleanPId.length >= 3) candidateNames.add(cleanPId);
      if (purchase.panelUsernames?.[cl.panel]) {
        candidateNames.add(String(purchase.panelUsernames[cl.panel]).trim().toLowerCase());
      }
      for (const field of ['username', 'email', 'id', 'subId']) {
        if (panelDetailsObj?.[field]) {
          candidateNames.add(String(panelDetailsObj[field]).trim().toLowerCase());
        }
      }

      const matchesEmailOrId =
        (clEmail && candidateNames.has(clEmail)) ||
        (clId && candidateNames.has(clId)) ||
        (clSubId && candidateNames.has(clSubId));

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

      const dedupeKey = `${cl.panel}:${clEmail || clId}:${clId || clEmail}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      matched.push(cl);
    }

    return matched;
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
    const matchedPanels = new Set<PanelKey>();

    for (const cl of matchedClients) {
      matchedPanels.add(cl.panel);
      const up = Number(cl.up) || 0;
      const down = Number(cl.down) || 0;
      const used = Math.max(Number(cl.totalUsed) || 0, up + down);
      totalUp += up;
      totalDown += down;
      totalUsed += used;
      perPanelUsedBytes[cl.panel] = (perPanelUsedBytes[cl.panel] || 0) + used;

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

    // Preserve last-known usage ONLY for panels whose traffic API timed out/failed on this poll
    if (purchase.perPanelUsedBytes && typeof purchase.perPanelUsedBytes === 'object') {
      for (const [pKey, prevBytes] of Object.entries(purchase.perPanelUsedBytes)) {
        const pk = pKey as PanelKey;
        const cachedBytes = Number(prevBytes) || 0;
        if (cachedBytes > 0 && !matchedPanels.has(pk) && this.lastFailedPanels.has(pk)) {
          perPanelUsedBytes[pk] = cachedBytes;
          totalUsed += cachedBytes;
          totalDown += cachedBytes;
        }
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
    if (purchase.panel6SubUrl) panelUrls.push({ panel: 'panel6', url: purchase.panel6SubUrl });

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

    const panelEntries: Array<{ panel: PanelKey; url: string }> = [];
    if (purchase.sanaeiSubUrl || isSanaeiPanel(purchase.panelType)) panelEntries.push({ panel: 'sanaei', url: purchase.sanaeiSubUrl || '' });
    if (purchase.rebeccaSubUrl || isRebeccaPanel(purchase.panelType)) panelEntries.push({ panel: 'rebecca', url: purchase.rebeccaSubUrl || '' });
    if (purchase.mroceanSubUrl || purchase.mroceanPortalUrl || isMrOceanPanel(purchase.panelType)) panelEntries.push({ panel: 'mrocean', url: purchase.mroceanSubUrl || purchase.mroceanPortalUrl || '' });
    if (purchase.panel4SubUrl || isPanel4(purchase.panelType)) panelEntries.push({ panel: 'panel4', url: purchase.panel4SubUrl || '' });
    if (purchase.panel5SubUrl || isPanel5(purchase.panelType)) panelEntries.push({ panel: 'panel5', url: purchase.panel5SubUrl || '' });
    if (purchase.panel6SubUrl || isPanel6(purchase.panelType)) panelEntries.push({ panel: 'panel6', url: purchase.panel6SubUrl || '' });

    const fetchResults = await Promise.allSettled(
      panelEntries.map(({ panel, url }) => this.fetchLinesForPanel(panel, url, purchase, 7500))
    );

    const allLines: string[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < fetchResults.length; i++) {
      const r = fetchResults[i];
      const pKey = panelEntries[i]?.panel;
      if (r.status === 'fulfilled' && Array.isArray(r.value)) {
        if (r.value.length === 0) {
          console.warn(`[UnifiedSub] Panel ${pKey} returned 0 configs for purchase ${purchase.id || 'unknown'} (url=${panelEntries[i]?.url || 'none'})`);
        }
        for (const line of r.value) {
          if (!seen.has(line)) {
            seen.add(line);
            allLines.push(line);
          }
        }
      } else if (r.status === 'rejected') {
        console.warn(`[UnifiedSub] Panel ${pKey} fetch rejected for purchase ${purchase.id || 'unknown'}:`, r.reason);
      }
    }

    const nonDummyLines = allLines.filter(l => !this.isDummyProxyLine(l));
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

  private isDummyProxyLine(line: string): boolean {
    const l = String(line || '');
    return /00000000-0000-0000-0000-000000000000@|@127\.0\.0\.1:|@0\.0\.0\.0:|@x\.x\.x\.x:|#no[%20\s]*connection$|#⛔/i.test(l);
  }

  private parseProxyLinesPayload(rawData: any): string[] {
    if (!rawData) return [];
    const schemeLineRegex = /^(vless|vmess|trojan|ss|ssr|hy2|hysteria|hysteria2|tuic|wireguard|socks|http):\/\//i;
    const schemeMultilineRegex = /^(vless|vmess|trojan|ss|ssr|hy2|hysteria|hysteria2|tuic|wireguard|socks|http):\/\//im;

    if (Array.isArray(rawData)) {
      return rawData.map(l => String(l || '').trim()).filter(l => schemeLineRegex.test(l));
    }
    if (typeof rawData === 'object') {
      if (Array.isArray(rawData.links)) {
        return this.parseProxyLinesPayload(rawData.links);
      }
      return [];
    }

    let body = String(rawData).replace(/^\uFEFF/, '').trim();
    if (!body) return [];

    if (body.startsWith('{') || body.startsWith('[')) {
      try {
        const parsed = JSON.parse(body);
        const jsonLines = this.parseProxyLinesPayload(parsed);
        if (jsonLines.length > 0) return jsonLines;
      } catch {}
    }

    if (!schemeMultilineRegex.test(body)) {
      const b64Candidate = body
        .split(/\r?\n/)
        .map(l => l.trim())
        .filter(l => l && !l.startsWith('#') && !l.startsWith('//'))
        .join('');
      if (/^[A-Za-z0-9+/=_-]+$/.test(b64Candidate) && b64Candidate.length >= 16) {
        try {
          const normalizedB64 = b64Candidate.replace(/-/g, '+').replace(/_/g, '/');
          const decoded = Buffer.from(normalizedB64, 'base64').toString('utf8').replace(/^\uFEFF/, '').trim();
          if (schemeMultilineRegex.test(decoded)) {
            body = decoded;
          }
        } catch {}
      }
    }

    const lines = body
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(l => schemeLineRegex.test(l));
    const nonDummy = lines.filter(l => !this.isDummyProxyLine(l));
    return nonDummy.length > 0 ? nonDummy : lines;
  }

  /**
   * Fetches and decodes V2Ray proxy URI lines from any panel subscription URL
   */
  public async fetchSubProxyLines(url: string, timeoutMs: number = 4500): Promise<string[]> {
    const rawUrl = String(url || '').trim();
    if (!rawUrl || (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://'))) {
      return [];
    }
    const cleanUrl = rawUrl.includes('/sub/sub/') ? rawUrl.replace(/\/sub\/sub\//g, '/sub/') : rawUrl;
    const perAttemptTimeout = Math.min(timeoutMs, 2600);
    for (const ua of ['v2rayNG/1.8.5', 'v2rayN/6.33', 'HiddifyNext/2.0.5']) {
      try {
        const res = await axios.get(cleanUrl, {
          headers: {
            'User-Agent': ua,
            'Accept': 'text/plain, */*'
          },
          httpsAgent: subFetchHttpsAgent,
          timeout: perAttemptTimeout,
          responseType: 'text',
          validateStatus: () => true
        });
        if (res.status < 200 || res.status >= 300 || !res.data) continue;
        const lines = this.parseProxyLinesPayload(res.data);
        if (lines.length > 0) return lines;
      } catch {}
    }
    return [];
  }

  /**
   * Fetches live proxy lines for a specific panel of a purchase with panel-specific Admin API fallbacks
   */
  public async fetchLinesForPanel(
    panel: PanelKey | 'primary',
    subUrl: string,
    purchase: Partial<Purchase>,
    timeoutMs: number = 4500
  ): Promise<string[]> {
    const effectiveIsPanel5 = panel === 'panel5' || (panel === 'primary' && isPanel5(purchase.panelType) && !isPanel6(purchase.panelType));
    const effectiveIsPanel6 = panel === 'panel6' || (panel === 'primary' && isPanel6(purchase.panelType));
    const effectiveIsRebecca = panel === 'rebecca' || (panel === 'primary' && isRebeccaPanel(purchase.panelType));
    const subAttemptTimeout = (effectiveIsPanel5 || effectiveIsPanel6 || effectiveIsRebecca) ? Math.min(timeoutMs, 2600) : timeoutMs;

    let lines = subUrl ? await this.fetchSubProxyLines(subUrl, subAttemptTimeout) : [];
    const realLines = lines.filter(l => !this.isDummyProxyLine(l));

    if (realLines.length > 0) {
      return realLines;
    }

    if (effectiveIsPanel5) {
      try {
        const targets = [
          purchase.panelUsernames?.panel5,
          purchase.panel5Details?.username,
          purchase.panel5Details?.email,
          purchase.customName,
          purchase.id
        ].filter(Boolean);

        let p5Lines: string[] = [];
        for (const t of targets) {
          p5Lines = await this.withTimeout(
            panel5.getDirectConfigs(String(t), subUrl || purchase.panel5SubUrl, purchase.panel5Details?.links),
            4000,
            []
          );
          if (p5Lines.filter(l => !this.isDummyProxyLine(l)).length > 0) break;
        }

        let realP5 = p5Lines.filter(l => !this.isDummyProxyLine(l));
        if (realP5.length === 0) {
          try {
            const volGb = Number(purchase.volumeGb) > 0 ? Number(purchase.volumeGb) : 25;
            const durDays = Number(purchase.durationDays) > 0 ? Number(purchase.durationDays) : 30;
            const fallbackUname = String(targets[0] || purchase.id || `u_${Date.now()}`);
            const createdP5 = await panel5.addClient({
              clientEmail: fallbackUname,
              volumeGb: volGb,
              durationDays: durDays,
              chatId: String(purchase.id || '')
            });
            if (createdP5 && createdP5.links) {
              purchase.panel5SubUrl = createdP5.subUrl || purchase.panel5SubUrl;
              purchase.panel5Details = createdP5;
              if (!purchase.panelUsernames) purchase.panelUsernames = {};
              purchase.panelUsernames.panel5 = createdP5.username || createdP5.email || fallbackUname;
              p5Lines = createdP5.links;
              realP5 = p5Lines.filter(l => !this.isDummyProxyLine(l));
            }
          } catch (e: any) {
            console.error('[Panel5 Auto-Heal Exception]:', e?.message || e);
          }
        }
        if (realP5.length > 0) return realP5;
        if (p5Lines.length > 0 && lines.length === 0) lines = p5Lines;
      } catch {}
    }

    if (effectiveIsPanel6) {
      try {
        const targets = [
          purchase.panelUsernames?.panel6,
          purchase.panel6Details?.username,
          purchase.panel6Details?.email,
          purchase.customName,
          purchase.id
        ].filter(Boolean);

        let p6Lines: string[] = [];
        for (const t of targets) {
          p6Lines = await this.withTimeout(
            panel6.getDirectConfigs(String(t), subUrl || purchase.panel6SubUrl, purchase.panel6Details?.links),
            4000,
            []
          );
          if (p6Lines.filter(l => !this.isDummyProxyLine(l)).length > 0) break;
        }

        let realP6 = p6Lines.filter(l => !this.isDummyProxyLine(l));
        if (realP6.length === 0) {
          try {
            const volGb = Number(purchase.volumeGb) > 0 ? Number(purchase.volumeGb) : 25;
            const durDays = Number(purchase.durationDays) > 0 ? Number(purchase.durationDays) : 30;
            const fallbackUname = String(targets[0] || purchase.id || `u_${Date.now()}`);
            const createdP6 = await panel6.addClient({
              clientEmail: fallbackUname,
              volumeGb: volGb,
              durationDays: durDays,
              chatId: String(purchase.id || '')
            });
            if (createdP6 && createdP6.links) {
              purchase.panel6SubUrl = createdP6.subUrl || purchase.panel6SubUrl;
              purchase.panel6Details = createdP6;
              if (!purchase.panelUsernames) purchase.panelUsernames = {};
              purchase.panelUsernames.panel6 = createdP6.username || createdP6.email || fallbackUname;
              p6Lines = createdP6.links;
              realP6 = p6Lines.filter(l => !this.isDummyProxyLine(l));
            }
          } catch (e: any) {
            console.error('[Panel6 Auto-Heal Exception]:', e?.message || e);
          }
        }
        if (realP6.length > 0) return realP6;
        if (p6Lines.length > 0 && lines.length === 0) lines = p6Lines;
      } catch {}
    }

    if (effectiveIsRebecca) {
      try {
        const rebTarget = subUrl || purchase.rebeccaSubUrl || purchase.panelUsernames?.rebecca || purchase.id || '';
        const rebLines = await this.withTimeout(rebecca.getDirectConfigs(String(rebTarget)), Math.max(timeoutMs, 5000), []);
        const validReb = Array.isArray(rebLines)
          ? rebLines.filter(l => /^(vless|vmess|trojan|ss|ssr|hy2|hysteria|hysteria2|tuic|wireguard):\/\//i.test(String(l).trim()))
          : [];
        const realReb = validReb.filter(l => !this.isDummyProxyLine(l));
        if (realReb.length > 0) return realReb;
        if (validReb.length > 0 && lines.length === 0) lines = validReb;
      } catch {}
    }

    return lines;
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
    if (purchase.sanaeiSubUrl || isSanaeiPanel(purchase.panelType)) {
      items.push({ panel: 'sanaei', label: 'سرور سنایی', icon: '🔵', subUrl: purchase.sanaeiSubUrl || '' });
    }
    if (purchase.rebeccaSubUrl || isRebeccaPanel(purchase.panelType)) {
      items.push({ panel: 'rebecca', label: 'سرور ربکا', icon: '🟣', subUrl: purchase.rebeccaSubUrl || '' });
    }
    if (purchase.mroceanSubUrl || purchase.mroceanPortalUrl || isMrOceanPanel(purchase.panelType)) {
      items.push({ panel: 'mrocean', label: 'مستر اوشن', icon: '🌊', subUrl: purchase.mroceanSubUrl || purchase.mroceanPortalUrl || '' });
    }
    if (purchase.panel4SubUrl || isPanel4(purchase.panelType)) {
      items.push({ panel: 'panel4', label: 'پنل ۴', icon: '🔸', subUrl: purchase.panel4SubUrl || '' });
    }
    if (purchase.panel5SubUrl || isPanel5(purchase.panelType)) {
      items.push({ panel: 'panel5', label: 'پاسارگاد (پنل ۵)', icon: '🛡️', subUrl: purchase.panel5SubUrl || '' });
    }
    if (purchase.panel6SubUrl || isPanel6(purchase.panelType)) {
      items.push({ panel: 'panel6', label: 'پاسارگاد ۲ (پنل ۶)', icon: '🛡️', subUrl: purchase.panel6SubUrl || '' });
    }

    if (items.length === 0 && purchase.subUrl && purchase.subUrl !== purchase.unifiedSubUrl) {
      const pType = String(purchase.panelType || '').toLowerCase();
      const fallbackMap: Record<string, { panel: PanelKey | 'primary'; label: string; icon: string }> = {
        sanaei: { panel: 'sanaei', label: 'سرور سنایی', icon: '🔵' },
        xui: { panel: 'sanaei', label: 'سرور سنایی', icon: '🔵' },
        rebecca: { panel: 'rebecca', label: 'سرور ربکا', icon: '🟣' },
        mrocean: { panel: 'mrocean', label: 'مستر اوشن', icon: '🌊' },
        panel4: { panel: 'panel4', label: 'پنل ۴', icon: '🔸' },
        panel5: { panel: 'panel5', label: 'پاسارگاد (پنل ۵)', icon: '🛡️' },
        panel6: { panel: 'panel6', label: 'پاسارگاد ۲ (پنل ۶)', icon: '🛡️' }
      };
      const meta = fallbackMap[pType] || { panel: 'primary', label: 'سرور اصلی', icon: '🔗' };
      items.push({ ...meta, subUrl: purchase.subUrl });
    }

    if (items.length === 0) return [];

    const fetched = await Promise.all(
      items.map(async item => {
        const lines = await this.fetchLinesForPanel(item.panel, item.subUrl, purchase, 6000);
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
    const pAny = purchase as any;
    const tasks: Promise<void>[] = [];

    if (isSanaeiPanel(pType) || purchase.sanaeiSubUrl || pAny.sanaeiDetails) {
      const sanaeiTargets = new Set<string>(
        [
          purchase.panelUsernames?.sanaei,
          pAny.sanaeiDetails?.email,
          pAny.sanaeiDetails?.username,
          pAny.sanaeiDetails?.id,
          pAny.sanaeiDetails?.subId,
          purchase.subId,
          baseEmail
        ]
          .filter(Boolean)
          .map(s => String(s).trim().toLowerCase())
      );

      tasks.push((async () => {
        try {
          const inboundsList = await xui.getInbounds();
          for (const ib of inboundsList) {
            if (!ib.settings) continue;
            const p = typeof ib.settings === 'string' ? JSON.parse(ib.settings) : ib.settings;
            if (!p || !Array.isArray(p.clients)) continue;
            const matchingClients = p.clients.filter((cl: any) => {
              const cEmail = cl.email ? String(cl.email).trim().toLowerCase() : '';
              const cId = cl.id ? String(cl.id).trim().toLowerCase() : '';
              const cSub = cl.subId ? String(cl.subId).trim().toLowerCase() : '';
              return (
                (cEmail && sanaeiTargets.has(cEmail)) ||
                (cId && sanaeiTargets.has(cId)) ||
                (cSub && sanaeiTargets.has(cSub))
              );
            });
            for (const clientObj of matchingClients) {
              try {
                clientObj.enable = enable;
                await xui.updateClient(ib.id, clientObj.id, clientObj);
              } catch (subErr: any) {
                console.error(`[MultiPanel] updateClientEnable Sanaei inbound ${ib.id} error:`, subErr.message);
              }
            }
          }
        } catch (e: any) {
          console.error(`[MultiPanel] updateClientEnable error Sanaei for ${Array.from(sanaeiTargets).join(',')}:`, e.message);
        }
      })());
    }

    if (isRebeccaPanel(pType) || purchase.rebeccaSubUrl || pAny.rebeccaDetails) {
      const target = purchase.panelUsernames?.rebecca || pAny.rebeccaDetails?.username || baseEmail;
      tasks.push(
        rebecca.updateClientEnable(target, enable).then((ok) => {
          if (!ok) {
            console.warn(`[MultiPanel] updateClientEnable Rebecca returned false for ${target}`);
          }
        }).catch((e: any) => {
          console.error(`[MultiPanel] updateClientEnable error Rebecca for ${target}:`, e.message);
        })
      );
    }

    if (isMrOceanPanel(pType) || purchase.mroceanSubUrl || purchase.mroceanPortalUrl || pAny.mroceanDetails) {
      const target = purchase.panelUsernames?.mrocean || pAny.mroceanDetails?.username || baseEmail;
      tasks.push(
        mrocean.updateClientEnable(target, enable).catch((e: any) => {
          console.error(`[MultiPanel] updateClientEnable error Mr Ocean for ${target}:`, e.message);
        })
      );
    }

    if (isPanel4(pType) || purchase.panel4SubUrl || purchase.panel4Details) {
      const target = purchase.panelUsernames?.panel4 || purchase.panel4Details?.username || (purchase.panel4Details as any)?.email || baseEmail;
      tasks.push(
        panel4.updateClientEnable(target, enable).catch((e: any) => {
          console.error(`[MultiPanel] updateClientEnable error Panel 4 for ${target}:`, e.message);
        })
      );
    }

    if (isPanel5(pType) || purchase.panel5SubUrl || purchase.panel5Details) {
      const target = purchase.panelUsernames?.panel5 || purchase.panel5Details?.username || (purchase.panel5Details as any)?.id || baseEmail;
      tasks.push(
        panel5.updateClientEnable(target, enable).catch((e: any) => {
          console.error(`[MultiPanel] updateClientEnable error Panel 5 for ${target}:`, e.message);
        })
      );
    }

    if (isPanel6(pType) || purchase.panel6SubUrl || purchase.panel6Details) {
      const target = purchase.panelUsernames?.panel6 || purchase.panel6Details?.username || (purchase.panel6Details as any)?.id || baseEmail;
      tasks.push(
        panel6.updateClientEnable(target, enable).catch((e: any) => {
          console.error(`[MultiPanel] updateClientEnable error Panel 6 for ${target}:`, e.message);
        })
      );
    }

    await Promise.allSettled(tasks);
    this.invalidateTrafficCache();
  }

  /**
   * Renews client traffic (reset to 0) and expiration on ALL connected panel(s) of a purchase.
   * For multi-panel combos, retries failed panels once and reports exact failures instead of silently skipping them.
   */
  public async renewClient(purchase: Purchase, volumeGb: number, durationDays: number): Promise<void> {
    const pType = purchase.panelType || 'sanaei';
    const baseEmail = purchase.id;
    const pAny = purchase as any;
    const safeVol = Number(volumeGb) > 0 ? Number(volumeGb) : (Number(purchase.volumeGb) > 0 ? Number(purchase.volumeGb) : 10);
    const safeDays = Number(durationDays) > 0 ? Number(durationDays) : (Number(purchase.durationDays) > 0 ? Number(purchase.durationDays) : 30);

    const targets: Array<{ key: PanelKey; label: string; run: () => Promise<void> }> = [];

    if (isSanaeiPanel(pType) || purchase.sanaeiSubUrl || pAny.sanaeiDetails) {
      const target = purchase.panelUsernames?.sanaei || pAny.sanaeiDetails?.email || baseEmail;
      targets.push({ key: 'sanaei', label: 'سنایی', run: async () => { await xui.renewClient(target, safeVol, safeDays); } });
    }
    if (isRebeccaPanel(pType) || purchase.rebeccaSubUrl || pAny.rebeccaDetails) {
      const target = purchase.panelUsernames?.rebecca || pAny.rebeccaDetails?.username || baseEmail;
      targets.push({ key: 'rebecca', label: 'ربکا', run: async () => {
        const ok = await rebecca.renewClient(target, safeVol, safeDays);
        if (ok === false) throw new Error('تمدید در پنل ربکا ناموفق بود');
      } });
    }
    if (isMrOceanPanel(pType) || purchase.mroceanSubUrl || purchase.mroceanPortalUrl || pAny.mroceanDetails) {
      const target = purchase.panelUsernames?.mrocean || pAny.mroceanDetails?.username || baseEmail;
      targets.push({ key: 'mrocean', label: 'مستر اوشن', run: async () => { await mrocean.renewClient(target, safeVol, safeDays); } });
    }
    if (isPanel4(pType) || purchase.panel4SubUrl || purchase.panel4Details) {
      const target = purchase.panelUsernames?.panel4 || purchase.panel4Details?.username || (purchase.panel4Details as any)?.email || baseEmail;
      targets.push({ key: 'panel4', label: 'پنل ۴', run: async () => { await panel4.renewClient(target, safeVol, safeDays); } });
    }
    if (isPanel5(pType) || purchase.panel5SubUrl || purchase.panel5Details) {
      const target = purchase.panelUsernames?.panel5 || purchase.panel5Details?.username || (purchase.panel5Details as any)?.email || baseEmail;
      targets.push({ key: 'panel5', label: 'پاسارگاد (پنل ۵)', run: async () => { await panel5.renewClient(target, safeVol, safeDays); } });
    }
    if (isPanel6(pType) || purchase.panel6SubUrl || purchase.panel6Details) {
      const target = purchase.panelUsernames?.panel6 || purchase.panel6Details?.username || (purchase.panel6Details as any)?.email || baseEmail;
      targets.push({ key: 'panel6', label: 'پاسارگاد ۲ (پنل ۶)', run: async () => { await panel6.renewClient(target, safeVol, safeDays); } });
    }

    if (targets.length === 0) {
      throw new Error('هیچ پنل متصلی برای تمدید این سرویس یافت نشد.');
    }

    const succeeded: string[] = [];
    const failed: Array<{ key: PanelKey; label: string; error: string }> = [];

    for (const t of targets) {
      let errMsg = '';
      let ok = false;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt > 0) await new Promise(r => setTimeout(r, 500));
        try {
          await t.run();
          ok = true;
          break;
        } catch (e: any) {
          errMsg = e?.message || 'خطای نامشخص';
          console.error(`[MultiPanel] renewClient attempt ${attempt + 1} error ${t.key} for ${baseEmail}:`, errMsg);
        }
      }
      if (ok) succeeded.push(t.label);
      else failed.push({ key: t.key, label: t.label, error: errMsg });
    }

    // Ensure re-enabled across all panels (especially combo quota stopped services)
    if (succeeded.length > 0) {
      await this.updateClientEnable(purchase, true).catch(() => null);
    }

    this.invalidateTrafficCache();

    if (failed.length > 0) {
      if (targets.length === 1) {
        throw new Error(failed[0].error || `تمدید سرویس در ${failed[0].label} با خطا مواجه شد.`);
      }
      const failLines = failed.map(f => `• ${f.label}: ${f.error}`).join('\n');
      const okLine = succeeded.length > 0 ? `\n\n✅ پنل‌های تمدیدشده: ${succeeded.join('، ')}` : '';
      throw new Error(`تمدید سرویس ترکیبی کامل انجام نشد:\n${failLines}${okLine}`);
    }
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

    if (isPanel6(pType) || purchase.panel6SubUrl) {
      const target = purchase.panelUsernames?.panel6 || purchase.panel6Details?.username || baseEmail;
      try {
        await panel6.delClient(target);
      } catch (e: any) {
        console.error(`[MultiPanel] delClient error Panel 6 for ${target}:`, e.message);
      }
    }
  }

  /**
   * Fetches real-time online statistics across Sanaei, Rebecca, Mr Ocean, Panel 4, Panel 5, and Panel 6 separately
   */
  public async getOnlineStats(): Promise<{
    sanaei: { onlineCount: number; totalClients: number; clients: any[] };
    rebecca: { onlineCount: number; totalUsers: number; users: any[] };
    mrocean: { onlineCount: number; totalUsers: number; users: any[] };
    panel4: { onlineCount: number; totalUsers: number; users: any[] };
    panel5: { onlineCount: number; totalUsers: number; users: any[] };
    panel6: { onlineCount: number; totalUsers: number; users: any[] };
    totalOnline: number;
    totalAll: number;
  }> {
    const [sanaeiRes, rebeccaRes, mroceanRes, panel4Res, panel5Res, panel6Res] = await Promise.allSettled([
      xui.getOnlineClients(),
      rebecca.getOnlineUsers(),
      mrocean.getOnlineUsers(),
      panel4.getOnlineUsers(),
      panel5.getOnlineUsers(),
      panel6.getOnlineUsers()
    ]);

    const sanaei = sanaeiRes.status === 'fulfilled' ? sanaeiRes.value : { onlineCount: 0, totalClients: 0, clients: [] };
    const reb = rebeccaRes.status === 'fulfilled' ? rebeccaRes.value : { onlineCount: 0, totalUsers: 0, users: [] };
    const mro = mroceanRes.status === 'fulfilled' ? mroceanRes.value : { onlineCount: 0, totalUsers: 0, users: [] };
    const p4 = panel4Res.status === 'fulfilled' ? panel4Res.value : { onlineCount: 0, totalUsers: 0, users: [] };
    const p5 = panel5Res.status === 'fulfilled' ? panel5Res.value : { onlineCount: 0, totalUsers: 0, users: [] };
    const p6 = panel6Res.status === 'fulfilled' ? panel6Res.value : { onlineCount: 0, totalUsers: 0, users: [] };

    const totalOnline = (sanaei.onlineCount || 0) + (reb.onlineCount || 0) + (mro.onlineCount || 0) + (p4.onlineCount || 0) + (p5.onlineCount || 0) + (p6.onlineCount || 0);
    const totalAll = (sanaei.totalClients || 0) + (reb.totalUsers || 0) + (mro.totalUsers || 0) + (p4.totalUsers || 0) + (p5.totalUsers || 0) + (p6.totalUsers || 0);

    return {
      sanaei,
      rebecca: reb,
      mrocean: mro,
      panel4: p4,
      panel5: p5,
      panel6: p6,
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
    panel6: 'سرور ۶',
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

