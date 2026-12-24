import "dotenv/config";
import express from "express";
import path from "path";
import cors from "cors";
import fs from "fs";
import zlib from "zlib";
import { v4 as uuidv4 } from "uuid";
import QRCode from "qrcode";
import { execSync } from "child_process";
import { db, recordUserTransaction, ensureSellerApiKey, generateSellerApiKey } from "./server/db.js";
import { initBot, sendBroadcast, checkPaygReactivation, sendDirectMessage, syncAllUsersAndSellersFinancials, applyPaygSettlementToUser, settleSinglePaygPurchase, parseAmountInput, isSellerUnlimitedLimit, executeSellerPortalPurchase, executeSellerCustomVolumePurchase, getSellerDiscountForProduct, cancelSellerPurchase, getPurchaseLiveUsedBytes, isValidTelegramBotToken, resolveEffectiveBotToken, isBotPollingActive, getActiveBotToken } from "./server/bot.js";
import { getUserAccountingReport, getSystemAccountingReport, getPeriodTimeRange, formatShamsiDate } from "./server/accounting.js";
import { generateUserStatementPdf, parseShamsiDateToTimestamp, extractShamsiDateRange, PdfRangeOptions } from "./server/pdfGenerator.js";
import { xui } from "./server/xui.js";
import { rebecca } from "./server/rebecca.js";
import { mrocean } from "./server/mrocean.js";
import { panel4 } from "./server/panel4.js";
import { panel5 } from "./server/panel5.js";
import { panel6 } from "./server/panel6.js";
import { multiPanel, formatPurchaseLinksAndConfigsHtml } from "./server/multiPanel.js";
import { encryptData, decryptData } from "./server/crypto.js";
import { resellerBotManager } from "./server/resellerBotManager.js";
import {
  getEffectiveFreeTestOptions,
  getUserTestQuotaInfo,
  getSellerBotFreeTestUsage,
  incrementUserTestCount,
  formatPanelsLabel
} from "./server/freeTestHelper.js";
import {
  CUSTOM_VOLUME_PANEL_KEYS,
  getNormalizedCustomVolumePanelSettings,
  getEnabledCustomVolumePanels,
  getCustomVolumeDefaultPanelKey,
  resolveCustomVolumePanelPricing,
  sanitizeCustomVolumePanelSettingsInput
} from "./server/customVolumeHelper.js";
import type { CustomVolumePanelKey } from "./server/db.js";

const currentDir = typeof __dirname !== 'undefined' ? __dirname : process.cwd();

// Global crash protection to keep web panel and Telegram bots online 24/7
process.on('uncaughtException', (err: any) => {
  console.error('[Process UncaughtException - Prevented Crash]:', err?.message || err);
});
process.on('unhandledRejection', (reason: any) => {
  console.error('[Process UnhandledRejection - Prevented Crash]:', reason?.message || reason);
});

// Helpers to parse inbound IDs dynamically (supports string tags like "d1" or numbers like 1)
function parseInboundId(val: any): string | number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  const num = Number(val);
  return isNaN(num) ? String(val).trim() : num;
}

function parseInboundIds(vals: any): (string | number)[] {
  if (!Array.isArray(vals)) return [];
  return vals
    .map(val => {
      if (val === undefined || val === null || val === '') return null;
      const num = Number(val);
      return isNaN(num) ? String(val).trim() : num;
    })
    .filter((val): val is string | number => val !== null && val !== '');
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(cors());
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ limit: '50mb', extended: true }));

  // Optional Basic Auth for Admin routes (excluding seller-portal)
  if (process.env.PANEL_USERNAME && process.env.PANEL_PASSWORD) {
    app.use('/api', (req, res, next) => {
      // Exclude seller portal, external reseller/provider API endpoints, and any request with API key from admin basic auth
      const hasApiKey = !!(
        req.query.key || req.query.api_key || req.query.apiKey || req.query.token || req.query.code ||
        req.headers['x-api-key'] || req.headers['api-key'] || req.headers['apikey'] ||
        req.headers['token'] || req.headers['Token' as any] || req.headers['auth'] ||
        (req.headers.authorization && !req.headers.authorization.toLowerCase().startsWith('basic '))
      );

      if (
        hasApiKey ||
        req.path.startsWith('/seller-portal') ||
        req.path.startsWith('/v1') ||
        req.path.startsWith('/provider') ||
        req.path.startsWith('/reseller') ||
        req.path.startsWith('/products') ||
        req.path.startsWith('/services')
      ) {
        return next();
      }
      const b64auth = (req.headers.authorization || '').split(' ')[1] || '';
      const [login, password] = Buffer.from(b64auth, 'base64').toString().split(':');

      if (login === process.env.PANEL_USERNAME && password === process.env.PANEL_PASSWORD) {
        return next();
      }

      res.set('WWW-Authenticate', 'Basic realm="Admin Panel"');
      res.status(401).send('Authentication required.');
    });
  }

  // Note: Telegram Bot & Reseller Bots are initialized inside app.listen() after port binding succeeds
  // to prevent duplicate instances from hijacking Telegram polling if port is already bound.

  // ----- Admin API ----- //
  const api = express.Router();

  api.get("/health", (req, res) => {
    const mem = process.memoryUsage();
    res.json({
      ok: true,
      botPolling: isBotPollingActive(),
      uptimeSec: Math.round(process.uptime()),
      rssMb: Math.round(mem.rss / (1024 * 1024)),
      heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024))
    });
  });

  const sendCompressedJson = (req: express.Request, res: express.Response, payload: any) => {
    const jsonStr = JSON.stringify(payload);
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    // Only gzip very large payloads (>256KB) so transparent HTTP proxies/VPNs on port 2020 never choke on compressed responses
    if (jsonStr.length > 262144 && /\bgzip\b/i.test(acceptEnc)) {
      zlib.gzip(Buffer.from(jsonStr, 'utf8'), { level: 4 }, (err, gz) => {
        if (err || !gz) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          return res.send(jsonStr);
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        return res.send(gz);
      });
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.send(jsonStr);
  };

  // Dedicated ultra-lightweight endpoint for UsersView (omits heavy transactions, purchases, sellerBot orders/buyers)
  api.get("/admin/users", (req, res) => {
    try {
      const state = db.getState();
      const lightUsers = (state.users || []).map((u: any) => ({
        chatId: u.chatId,
        username: u.username || '',
        name: u.name || '',
        isSeller: !!u.isSeller,
        balance: Number(u.balance) || 0,
        debt: Number(u.debt) || 0,
        totalSales: Number(u.totalSales) || 0,
        registeredAt: u.registeredAt || '',
        testUsed: !!u.testUsed,
        testCount: typeof u.testCount === 'number' ? u.testCount : (u.testUsed ? 1 : 0),
        freeTestLimit: u.freeTestLimit !== undefined ? u.freeTestLimit : null
      }));
      return sendCompressedJson(req, res, { success: true, users: lightUsers, total: lightUsers.length });
    } catch (e: any) {
      console.error('[/api/admin/users Error]:', e?.message || e);
      return res.status(500).json({ success: false, message: e?.message || 'خطا در دریافت لیست مشتریان' });
    }
  });

  // Dedicated ultra-lightweight endpoint for SellersView (returns only sellers with summary purchases + products/categories)
  api.get("/admin/sellers", (req, res) => {
    try {
      const state = db.getState();
      let sellerKeyUpdated = false;
      const sellersList = (state.users || [])
        .filter((u: any) => !!u?.isSeller)
        .map((u: any) => {
          if (!u.apiKey) {
            ensureSellerApiKey(u, false);
            sellerKeyUpdated = true;
          }
          const lightPurchases = Array.isArray(u.purchases)
            ? u.purchases.map((p: any) => ({
                id: p.id,
                name: p.name,
                price: p.price,
                originalPrice: p.originalPrice,
                pricePerGb: p.pricePerGb,
                originalPricePerGb: p.originalPricePerGb,
                discountPercent: p.discountPercent,
                volume: p.volume,
                disabled: !!p.disabled,
                paygDisabled: !!p.paygDisabled,
                isPayAsYouGo: !!p.isPayAsYouGo,
                isDeleted: !!p.isDeleted,
                isCancelled: !!p.isCancelled,
                purchasedAt: p.purchasedAt,
                lastUsedBytes: Number(p.lastUsedBytes) || 0,
                baseSettledBytes: Number(p.baseSettledBytes) || 0,
                panelType: p.panelType
              }))
            : [];
          return {
            chatId: u.chatId,
            username: u.username || '',
            name: u.name || '',
            isSeller: true,
            debt: Number(u.debt) || 0,
            debtLimit: u.debtLimit,
            isUnlimitedLimit: !!u.isUnlimitedLimit,
            debtVolume: Number(u.debtVolume) || 0,
            totalSales: Number(u.totalSales) || 0,
            totalPayments: Number(u.totalPayments) || 0,
            sellerDiscount: Number(u.sellerDiscount) || 0,
            sellerDiscounts: Array.isArray(u.sellerDiscounts) ? u.sellerDiscounts : [],
            portalUsername: u.portalUsername || '',
            portalPassword: u.portalPassword || '',
            apiKey: u.apiKey || '',
            apiEnabled: u.apiEnabled !== false,
            testUsed: !!u.testUsed,
            testCount: typeof u.testCount === 'number' ? u.testCount : (u.testUsed ? 1 : 0),
            freeTestLimit: u.freeTestLimit !== undefined ? u.freeTestLimit : null,
            registeredAt: u.registeredAt || '',
            purchases: lightPurchases
          };
        });
      if (sellerKeyUpdated) {
        db.updateState({ users: state.users });
      }
      return sendCompressedJson(req, res, {
        success: true,
        users: sellersList,
        products: state.products || [],
        categories: state.categories || []
      });
    } catch (e: any) {
      console.error('[/api/admin/sellers Error]:', e?.message || e);
      return res.status(500).json({ success: false, message: e?.message || 'خطا در دریافت لیست همکاران' });
    }
  });

  api.get("/state", (req, res) => {
    try {
      const state = db.getState();
      const isSlim = req.query.slim === '1' || req.query.slim === 'true';

      if (!isSlim) {
        let sellerKeyUpdated = false;
        (state.users || []).forEach(u => {
          if (u.isSeller && !u.apiKey) {
            ensureSellerApiKey(u, false);
            sellerKeyUpdated = true;
          }
        });
        if (sellerKeyUpdated) {
          db.updateState({ users: state.users });
        }
      }

      // Hide passwords in UI and avoid transferring multi-MB receiptBase64 blobs over /api/state
      const baseSafeState: any = {
        ...state,
        panel: state.panel ? {
          ...state.panel,
          password: state.panel.password ? '********' : ''
        } : { url: '', username: '', password: '', inboundId: 1, subUrlBase: '' },
        rebeccaPanel: state.rebeccaPanel ? {
          ...state.rebeccaPanel,
          password: state.rebeccaPanel.password ? '********' : ''
        } : undefined,
        mroceanPanel: state.mroceanPanel ? {
          ...state.mroceanPanel,
          password: state.mroceanPanel.password ? '********' : ''
        } : undefined,
        panel4: state.panel4 ? {
          ...state.panel4,
          password: state.panel4.password ? '********' : ''
        } : undefined,
        panel5: state.panel5 ? {
          ...state.panel5,
          password: state.panel5.password ? '********' : '',
          apiKey: state.panel5.apiKey ? '********' : ''
        } : undefined,
        panel6: state.panel6 ? {
          ...state.panel6,
          password: state.panel6.password ? '********' : '',
          apiKey: state.panel6.apiKey ? '********' : ''
        } : undefined,
        customVolumePanelSettings: getNormalizedCustomVolumePanelSettings(state)
      };

      if (isSlim) {
        // Slim mode for Settings & Products views: omit users & pendingPayments so payload stays tiny (~5KB) and instant
        baseSafeState.users = [];
        baseSafeState.pendingPayments = [];
        baseSafeState.usersCount = (state.users || []).length;
        return sendCompressedJson(req, res, baseSafeState);
      }

      // Full mode (Users / Sellers tabs fallback): strip heavy receiptBase64 blobs from HTTP response while preserving all records
      if (Array.isArray(state.pendingPayments)) {
        baseSafeState.pendingPayments = state.pendingPayments.map((p: any) => {
          if (p && p.receiptBase64) {
            const { receiptBase64: _rb, ...rest } = p;
            return rest;
          }
          return p;
        });
      }
      if (Array.isArray(state.users)) {
        baseSafeState.users = state.users.map((u: any) => {
          if (u?.sellerBot && Array.isArray(u.sellerBot.orders) && u.sellerBot.orders.some((o: any) => o?.receiptBase64)) {
            return {
              ...u,
              sellerBot: {
                ...u.sellerBot,
                orders: u.sellerBot.orders.map((o: any) => {
                  if (o && o.receiptBase64) {
                    const { receiptBase64: _rb, ...rest } = o;
                    return rest;
                  }
                  return o;
                })
              }
            };
          }
          return u;
        });
      }

      return sendCompressedJson(req, res, baseSafeState);
    } catch (e: any) {
      console.error('[/api/state Error]:', e?.message || e);
      return res.status(500).json({ success: false, message: e?.message || 'خطا در خواندن وضعیت سرور' });
    }
  });

  api.post("/update-settings", (req, res) => {
    const { 
      botToken, 
      freeTestVolumeGb, 
      freeTestDurationDays, 
      freeTestEnabled, 
      freeTestPanel,
      freeTestInboundId, 
      freeTestInboundIds,
      freeTestRebeccaInbounds,
      freeTestRebeccaTags,
      freeTestPanel4InboundIds,
      freeTestPanel5InboundIds,
      freeTestPanel6InboundIds,
      freeTestOptions,
      freeTestUseProductCategories,
      freeTestSplitPanels,
      freeTestMaxPerUser,
      freeTestDefaultSellerQuota,
      referralRewardToman, 
      adminIds, 
      cardNumber, 
      cardHolder, 
      supportUsername, 
      coupons,
      autoBackupIntervalHours,
      autoBackupPassword,
      forceJoinEnabled,
      forceJoinChannels,
      customVolumePricePerGb,
      customVolumeMinGb,
      customVolumeDefaultDays,
      customVolumePanelType,
      customVolumeEnabled,
      customVolumePanelSettings,
      portalDomain,
      unifiedSubDomain
    } = req.body;
    
    const prevEffectiveToken = resolveEffectiveBotToken();
    const updates: any = {};
    if (botToken !== undefined && botToken !== '********') updates.botToken = typeof botToken === 'string' ? botToken.trim() : botToken;
    if (portalDomain !== undefined) updates.portalDomain = portalDomain ? String(portalDomain).trim() : '';
    if (unifiedSubDomain !== undefined) updates.unifiedSubDomain = unifiedSubDomain ? String(unifiedSubDomain).trim() : '';
    if (freeTestVolumeGb !== undefined) updates.freeTestVolumeGb = Number(freeTestVolumeGb) || 0;
    if (freeTestDurationDays !== undefined) updates.freeTestDurationDays = Number(freeTestDurationDays) || 0;
    if (freeTestEnabled !== undefined) updates.freeTestEnabled = Boolean(freeTestEnabled);
    if (freeTestPanel !== undefined) updates.freeTestPanel = freeTestPanel || 'sanaei';
    if (referralRewardToman !== undefined) updates.referralRewardToman = Number(referralRewardToman) || 0;

    if (cardNumber !== undefined) updates.cardNumber = cardNumber;
    if (cardHolder !== undefined) updates.cardHolder = cardHolder;
    if (supportUsername !== undefined) updates.supportUsername = supportUsername;
    if (coupons !== undefined) updates.coupons = coupons;
    if (autoBackupIntervalHours !== undefined) updates.autoBackupIntervalHours = Number(autoBackupIntervalHours);
    if (autoBackupPassword !== undefined) updates.autoBackupPassword = autoBackupPassword;
    if (forceJoinEnabled !== undefined) updates.forceJoinEnabled = Boolean(forceJoinEnabled);
    if (forceJoinChannels !== undefined) updates.forceJoinChannels = forceJoinChannels;
    if (customVolumePricePerGb !== undefined) updates.customVolumePricePerGb = Number(customVolumePricePerGb);
    if (customVolumeMinGb !== undefined) updates.customVolumeMinGb = Number(customVolumeMinGb);
    if (customVolumeDefaultDays !== undefined) updates.customVolumeDefaultDays = Number(customVolumeDefaultDays);
    if (customVolumePanelType !== undefined) updates.customVolumePanelType = customVolumePanelType;
    if (customVolumeEnabled !== undefined) updates.customVolumeEnabled = Boolean(customVolumeEnabled);
    if (customVolumePanelSettings !== undefined && typeof customVolumePanelSettings === 'object' && customVolumePanelSettings !== null) {
      const fallbackRate = updates.customVolumePricePerGb !== undefined
        ? updates.customVolumePricePerGb
        : (db.getState().customVolumePricePerGb || 3000);
      updates.customVolumePanelSettings = sanitizeCustomVolumePanelSettingsInput(customVolumePanelSettings, fallbackRate);
    }
    if (freeTestRebeccaInbounds !== undefined) updates.freeTestRebeccaInbounds = freeTestRebeccaInbounds;
    if (freeTestRebeccaTags !== undefined) updates.freeTestRebeccaTags = freeTestRebeccaTags;
    if (freeTestInboundId !== undefined) {
      updates.freeTestInboundId = parseInboundId(freeTestInboundId);
    }
    if (freeTestInboundIds !== undefined) {
      updates.freeTestInboundIds = parseInboundIds(freeTestInboundIds);
    }
    if (freeTestPanel4InboundIds !== undefined) {
      updates.freeTestPanel4InboundIds = parseInboundIds(freeTestPanel4InboundIds);
    }
    if (freeTestPanel5InboundIds !== undefined) {
      updates.freeTestPanel5InboundIds = parseInboundIds(freeTestPanel5InboundIds);
    }
    if (freeTestPanel6InboundIds !== undefined) {
      updates.freeTestPanel6InboundIds = parseInboundIds(freeTestPanel6InboundIds);
    }
    if (freeTestUseProductCategories !== undefined) {
      updates.freeTestUseProductCategories = Boolean(freeTestUseProductCategories);
    }
    if (freeTestSplitPanels !== undefined) {
      updates.freeTestSplitPanels = Boolean(freeTestSplitPanels);
    }
    if (freeTestMaxPerUser !== undefined && freeTestMaxPerUser !== '') {
      updates.freeTestMaxPerUser = Math.max(-1, Math.floor(Number(freeTestMaxPerUser) || 0));
    }
    if (freeTestDefaultSellerQuota !== undefined && freeTestDefaultSellerQuota !== '') {
      updates.freeTestDefaultSellerQuota = Math.max(-1, Math.floor(Number(freeTestDefaultSellerQuota) || 0));
    }
    if (Array.isArray(freeTestOptions)) {
      updates.freeTestOptions = freeTestOptions
        .filter((opt: any) => opt && String(opt.name || '').trim() !== '')
        .map((opt: any, idx: number) => ({
          id: opt.id ? String(opt.id) : `ft_${Date.now()}_${idx}`,
          name: String(opt.name).trim(),
          categoryId: opt.categoryId ? String(opt.categoryId) : undefined,
          panelType: String(opt.panelType || 'sanaei').trim(),
          volumeGb: Math.max(0.05, Number(opt.volumeGb) || 1),
          durationDays: Math.max(1, Number(opt.durationDays) || 1),
          inboundIds: Array.isArray(opt.inboundIds) ? parseInboundIds(opt.inboundIds) : undefined,
          rebeccaInboundTags: Array.isArray(opt.rebeccaInboundTags)
            ? opt.rebeccaInboundTags.map((t: any) => String(t).trim()).filter(Boolean)
            : undefined,
          panel4InboundIds: Array.isArray(opt.panel4InboundIds) ? parseInboundIds(opt.panel4InboundIds) : undefined,
          panel5InboundIds: Array.isArray(opt.panel5InboundIds) ? parseInboundIds(opt.panel5InboundIds) : undefined,
          panel6InboundIds: Array.isArray(opt.panel6InboundIds) ? parseInboundIds(opt.panel6InboundIds) : undefined,
          enabled: opt.enabled !== false,
        }));
    }

    if (adminIds !== undefined) {
      updates.adminIds = Array.isArray(adminIds)
        ? adminIds.map((id: any) => parseInt(id)).filter((id: number) => !isNaN(id))
        : [];
    }

    db.updateState(updates);

    // Only restart Telegram polling if the effective bot token actually changed or bot isn't polling yet
    const nextEffectiveToken = resolveEffectiveBotToken();
    const tokenChanged = nextEffectiveToken !== prevEffectiveToken || (nextEffectiveToken !== '' && nextEffectiveToken !== getActiveBotToken());
    const needsBotStart = nextEffectiveToken !== '' && !isBotPollingActive();
    if (tokenChanged || needsBotStart) {
      console.log(`[Bot] Triggering initBot from settings update endpoint (tokenChanged=${tokenChanged}, needsBotStart=${needsBotStart}).`);
      initBot();
    }
    res.json({ success: true, botRestarted: Boolean(tokenChanged || needsBotStart) });
  });

  api.post("/update-panel", async (req, res) => {
    const { url, username, password, inboundId, inboundIds, apiKey, subUrlBase } = req.body;
    const currentState = db.getState();
    
    const newPanel = { ...currentState.panel };
    if (url !== undefined) newPanel.url = url;
    if (username !== undefined) newPanel.username = username;
    if (password && password !== '********') newPanel.password = password;
    if (inboundId !== undefined) newPanel.inboundId = parseInboundId(inboundId);
    if (inboundIds !== undefined) {
      newPanel.inboundIds = parseInboundIds(inboundIds);
    }
    if (apiKey !== undefined && apiKey !== '********') newPanel.apiKey = apiKey;
    if (subUrlBase !== undefined) newPanel.subUrlBase = subUrlBase;

    db.updateState({ panel: newPanel });
    xui.invalidateCaches();
    res.json({ success: true });
  });

  api.post("/update-rebecca-panel", async (req, res) => {
    const { url, username, password, apiKey, inboundTags, subUrlBase, enabled } = req.body;
    const currentState = db.getState();
    
    const newRebecca = { ...(currentState.rebeccaPanel || {}) };
    if (url !== undefined) newRebecca.url = url;
    if (username !== undefined) newRebecca.username = username;
    if (password && password !== '********') newRebecca.password = password;
    if (apiKey !== undefined && apiKey !== '********') newRebecca.apiKey = apiKey;
    if (inboundTags !== undefined) newRebecca.inboundTags = Array.isArray(inboundTags) ? inboundTags : [];
    if (subUrlBase !== undefined) newRebecca.subUrlBase = subUrlBase;
    if (enabled !== undefined) newRebecca.enabled = Boolean(enabled);

    db.updateState({ rebeccaPanel: newRebecca });
    rebecca.invalidateCaches();
    res.json({ success: true });
  });

  api.get("/rebecca-inbounds", async (req, res) => {
    try {
      const inbounds = await rebecca.getInbounds();
      res.json({ success: true, inbounds: inbounds || [] });
    } catch (e: any) {
      res.json({ success: false, message: e.message, inbounds: [] });
    }
  });

  api.post("/test-rebecca-connection", async (req, res) => {
    try {
      const { url, username, password, apiKey } = req.body;
      const savedReb = db.getState().rebeccaPanel || {};
      const resolvedPassword = (!password || password === '********') ? savedReb.password : password;
      const resolvedApiKey = (apiKey === '********') ? savedReb.apiKey : apiKey;
      let result;
      if (url) {
        result = await rebecca.testConnection({ url, username, password: resolvedPassword, apiKey: resolvedApiKey });
      } else {
        result = await rebecca.testConnection();
      }
      res.json(result);
    } catch (e: any) {
      res.json({ success: false, message: e.message });
    }
  });

  api.post("/update-mrocean-panel", async (req, res) => {
    const { url, username, password, apiKey, serviceId, subUrlBase, enabled } = req.body;
    const currentState = db.getState();
    
    const newMrOcean = { ...(currentState.mroceanPanel || {}) };
    if (url !== undefined) newMrOcean.url = url;
    if (username !== undefined) newMrOcean.username = username;
    if (password && password !== '********') newMrOcean.password = password;
    if (apiKey !== undefined && apiKey !== '********') newMrOcean.apiKey = apiKey;
    if (serviceId !== undefined) newMrOcean.serviceId = serviceId;
    if (subUrlBase !== undefined) newMrOcean.subUrlBase = subUrlBase;
    if (enabled !== undefined) newMrOcean.enabled = Boolean(enabled);

    db.updateState({ mroceanPanel: newMrOcean });
    mrocean.invalidateCaches();
    res.json({ success: true });
  });

  api.post("/test-mrocean-connection", async (req, res) => {
    try {
      const { url, username, password, apiKey, serviceId } = req.body;
      const savedOcean = db.getState().mroceanPanel || {};
      const resolvedPassword = (!password || password === '********') ? savedOcean.password : password;
      const resolvedApiKey = (apiKey === '********') ? savedOcean.apiKey : apiKey;
      let result;
      if (url && (username || resolvedApiKey)) {
        result = await mrocean.testConnection({
          url,
          username: username || savedOcean.username,
          password: resolvedPassword,
          apiKey: resolvedApiKey,
          serviceId: serviceId || savedOcean.serviceId
        });
      } else {
        result = await mrocean.testConnection();
      }
      res.json(result);
    } catch (e: any) {
      res.json({ success: false, message: e.message });
    }
  });

  api.get("/mrocean-dashboard", async (req, res) => {
    try {
      const dash = await mrocean.getDashboard();
      res.json({ success: true, dashboard: dash });
    } catch (e: any) {
      res.json({ success: false, message: e.message });
    }
  });

  api.get("/mrocean-services", async (req, res) => {
    try {
      const services = await mrocean.getServices();
      res.json({ success: true, services });
    } catch (e: any) {
      res.json({ success: false, message: e.message, services: [] });
    }
  });

  api.get("/mrocean-inbounds", async (req, res) => {
    try {
      const inbounds = await mrocean.getInbounds();
      res.json({ success: true, inbounds });
    } catch (e: any) {
      res.json({ success: false, message: e.message, inbounds: [] });
    }
  });

  // ----- Panel 4 Endpoints ----- //
  api.post("/update-panel4", async (req, res) => {
    const { url, username, password, apiKey, inboundId, inboundIds, subUrlBase, enabled, panelType } = req.body;
    const currentState = db.getState();
    const newPanel4 = { ...(currentState.panel4 || {}) };
    if (url !== undefined) newPanel4.url = url;
    if (username !== undefined) newPanel4.username = username;
    if (password && password !== '********') newPanel4.password = password;
    if (apiKey !== undefined && apiKey !== '********') newPanel4.apiKey = apiKey;
    if (subUrlBase !== undefined) newPanel4.subUrlBase = subUrlBase;
    if (enabled !== undefined) newPanel4.enabled = Boolean(enabled);
    if (panelType !== undefined) newPanel4.panelType = panelType;
    if (inboundId !== undefined) newPanel4.inboundId = parseInboundId(inboundId);
    if (inboundIds !== undefined) newPanel4.inboundIds = parseInboundIds(inboundIds);

    db.updateState({ panel4: newPanel4 });
    panel4.invalidateCaches();
    res.json({ success: true });
  });

  api.post("/test-panel4-connection", async (req, res) => {
    try {
      const { url, username, password, apiKey } = req.body;
      const savedP4 = db.getState().panel4 || {};
      const resolvedPassword = (!password || password === '********') ? savedP4.password : password;
      const resolvedApiKey = (!apiKey || apiKey === '********') ? savedP4.apiKey : apiKey;
      let result;
      if (url && (username || resolvedApiKey)) {
        result = await panel4.testConnection({ url, username, password: resolvedPassword, apiKey: resolvedApiKey });
      } else {
        result = await panel4.testConnection();
      }
      res.json(result);
    } catch (e: any) {
      res.json({ success: false, message: e.message });
    }
  });

  api.get("/panel4-inbounds", async (req, res) => {
    try {
      const inbounds = await panel4.getInbounds();
      res.json({ success: true, inbounds: inbounds || [] });
    } catch (e: any) {
      res.json({ success: false, message: e.message, inbounds: [] });
    }
  });

  api.get("/panel4-online", async (req, res) => {
    try {
      const stats = await panel4.getOnlineUsers();
      res.json({ success: true, ...stats });
    } catch (e: any) {
      res.json({ success: false, message: e.message, onlineCount: 0, totalUsers: 0, users: [] });
    }
  });

  api.get("/panel4-actions/preview", async (req, res) => {
    try {
      const preview = await panel4.getActionsPreview();
      res.json({ success: true, preview });
    } catch (e: any) {
      res.status(400).json({ success: false, message: e.message });
    }
  });

  api.post("/panel4-actions/expire", async (req, res) => {
    try {
      const { days, action, includeExpired, includeOnHold } = req.body;
      const numDays = parseInt(days);
      if (isNaN(numDays) || numDays <= 0) {
        return res.status(400).json({ success: false, message: 'تعداد روز باید یک عدد صحیح بزرگتر از صفر باشد.' });
      }
      const mode = action === 'subtract' ? 'remove' : 'add';
      const result = await panel4.bulkModifyExpire(
        numDays, 
        mode, 
        Boolean(includeExpired),
        Boolean(includeOnHold)
      );
      res.json({ success: true, ...result });
    } catch (e: any) {
      res.status(400).json({ success: false, message: e.message });
    }
  });

  api.post("/panel4-actions/usage", async (req, res) => {
    try {
      const { gb, action, includeLimited } = req.body;
      const numGb = parseInt(gb);
      if (isNaN(numGb) || numGb <= 0) {
        return res.status(400).json({ success: false, message: 'مقدار حجم (گیگابایت) باید یک عدد صحیح بزرگتر از صفر باشد.' });
      }
      const mode = action === 'subtract' ? 'remove' : 'add';
      const result = await panel4.bulkModifyUsage(numGb, mode, Boolean(includeLimited));
      res.json({ success: true, ...result });
    } catch (e: any) {
      res.status(400).json({ success: false, message: e.message });
    }
  });

  api.post("/panel4-actions/service", async (req, res) => {
    try {
      const { serviceId, action, targetId } = req.body;
      const numServiceId = parseInt(serviceId);
      if (isNaN(numServiceId) || numServiceId <= 0) {
        return res.status(400).json({ success: false, message: 'شناسه سرویس معتبر نیست.' });
      }
      const mode = action === 'remove' ? 'remove' : (action === 'migrate' ? 'migrate' : 'add');
      const result = await panel4.bulkModifyService(numServiceId, mode, targetId ? parseInt(targetId) : undefined);
      res.json({ success: true, ...result });
    } catch (e: any) {
      res.status(400).json({ success: false, message: e.message });
    }
  });

  // ----- Panel 5 (PasarGuard) Endpoints ----- //
  api.post("/update-panel5", async (req, res) => {
    const { url, username, password, apiKey, inboundId, inboundIds, subUrlBase, enabled } = req.body;
    const currentState = db.getState();
    const newPanel5 = { ...(currentState.panel5 || {}) };
    if (url !== undefined) newPanel5.url = String(url).trim();
    if (username !== undefined) newPanel5.username = String(username).trim();
    if (password && password !== '********') newPanel5.password = String(password).trim();
    if (apiKey !== undefined && apiKey !== '********') newPanel5.apiKey = String(apiKey).trim();
    if (subUrlBase !== undefined) newPanel5.subUrlBase = String(subUrlBase).trim();
    if (enabled !== undefined) newPanel5.enabled = Boolean(enabled);
    if (inboundId !== undefined) newPanel5.inboundId = parseInboundId(inboundId);
    if (inboundIds !== undefined) newPanel5.inboundIds = parseInboundIds(inboundIds);

    db.updateState({ panel5: newPanel5 });
    panel5.invalidateCaches();
    res.json({ success: true });
  });

  api.post("/test-panel5-connection", async (req, res) => {
    try {
      const { url, username, password, apiKey, subUrlBase } = req.body || {};
      const savedP5 = db.getState().panel5 || {};
      const effectiveUrl = (url && String(url).trim()) ? String(url).trim() : savedP5.url;
      const effectiveUsername = (username !== undefined && String(username).trim()) ? String(username).trim() : savedP5.username;
      const resolvedPassword = (!password || password === '********') ? savedP5.password : String(password).trim();
      const resolvedApiKey = (!apiKey || apiKey === '********') ? savedP5.apiKey : String(apiKey).trim();
      const effectiveSubBase = (subUrlBase !== undefined && String(subUrlBase).trim()) ? String(subUrlBase).trim() : savedP5.subUrlBase;
      const result = await panel5.testConnection({
        ...savedP5,
        url: effectiveUrl,
        username: effectiveUsername,
        password: resolvedPassword,
        apiKey: resolvedApiKey,
        subUrlBase: effectiveSubBase,
        enabled: true
      });
      res.json(result);
    } catch (e: any) {
      res.json({ success: false, message: e.message || 'خطا در تست اتصال پنل ۵' });
    }
  });

  api.get("/panel5-inbounds", async (req, res) => {
    try {
      const inbounds = await panel5.getInbounds();
      res.json({ success: true, inbounds: inbounds || [] });
    } catch (e: any) {
      res.json({ success: false, message: e.message, inbounds: [] });
    }
  });

  api.get("/panel5-online", async (req, res) => {
    try {
      const stats = await panel5.getOnlineUsers();
      res.json({ success: true, ...stats });
    } catch (e: any) {
      res.json({ success: false, message: e.message, onlineCount: 0, totalUsers: 0, users: [] });
    }
  });

  api.get("/panel5-info", async (req, res) => {
    try {
      const [adminInfo, systemStats] = await Promise.all([
        panel5.getAdminInfo(),
        panel5.getSystemStats()
      ]);
      if (!adminInfo && !systemStats) {
        return res.json({
          success: false,
          message: 'امکان دریافت آمار نماینده از پنل ۵ وجود ندارد. ابتدا اتصال پنل ۵ را بررسی و ذخیره کنید.'
        });
      }
      res.json({ success: true, adminInfo, systemStats });
    } catch (e: any) {
      res.json({ success: false, message: e.message || 'خطا در دریافت آمار پنل ۵' });
    }
  });

  api.post("/panel5/revoke/:username", async (req, res) => {
    try {
      const result = await panel5.revokeSub(req.params.username);
      res.json(result);
    } catch (e: any) {
      res.status(400).json({ success: false, message: e.message });
    }
  });

  api.post("/panel5/reset/:username", async (req, res) => {
    try {
      await panel5.resetUsage(req.params.username);
      res.json({ success: true });
    } catch (e: any) {
      res.status(400).json({ success: false, message: e.message });
    }
  });

  // ----- Panel 6 (PasarGuard 2) Endpoints ----- //
  api.post("/update-panel6", async (req, res) => {
    const { url, username, password, apiKey, inboundId, inboundIds, subUrlBase, enabled } = req.body;
    const currentState = db.getState();
    const newPanel6 = { ...(currentState.panel6 || {}) };
    if (url !== undefined) newPanel6.url = String(url).trim();
    if (username !== undefined) newPanel6.username = String(username).trim();
    if (password && password !== '********') newPanel6.password = String(password).trim();
    if (apiKey !== undefined && apiKey !== '********') newPanel6.apiKey = String(apiKey).trim();
    if (subUrlBase !== undefined) newPanel6.subUrlBase = String(subUrlBase).trim();
    if (enabled !== undefined) newPanel6.enabled = Boolean(enabled);
    if (inboundId !== undefined) newPanel6.inboundId = parseInboundId(inboundId);
    if (inboundIds !== undefined) newPanel6.inboundIds = parseInboundIds(inboundIds);

    db.updateState({ panel6: newPanel6 });
    panel6.invalidateCaches();
    res.json({ success: true });
  });

  api.post("/test-panel6-connection", async (req, res) => {
    try {
      const { url, username, password, apiKey, subUrlBase } = req.body || {};
      const savedP6 = db.getState().panel6 || {};
      const effectiveUrl = (url && String(url).trim()) ? String(url).trim() : savedP6.url;
      const effectiveUsername = (username !== undefined && String(username).trim()) ? String(username).trim() : savedP6.username;
      const resolvedPassword = (!password || password === '********') ? savedP6.password : String(password).trim();
      const resolvedApiKey = (!apiKey || apiKey === '********') ? savedP6.apiKey : String(apiKey).trim();
      const effectiveSubBase = (subUrlBase !== undefined && String(subUrlBase).trim()) ? String(subUrlBase).trim() : savedP6.subUrlBase;
      const result = await panel6.testConnection({
        ...savedP6,
        url: effectiveUrl,
        username: effectiveUsername,
        password: resolvedPassword,
        apiKey: resolvedApiKey,
        subUrlBase: effectiveSubBase,
        enabled: true
      });
      res.json(result);
    } catch (e: any) {
      res.json({ success: false, message: e.message || 'خطا در تست اتصال پنل ۶ (پاسارگاد ۲)' });
    }
  });

  api.get("/panel6-inbounds", async (req, res) => {
    try {
      const inbounds = await panel6.getInbounds();
      res.json({ success: true, inbounds: inbounds || [] });
    } catch (e: any) {
      res.json({ success: false, message: e.message, inbounds: [] });
    }
  });

  api.get("/panel6-online", async (req, res) => {
    try {
      const stats = await panel6.getOnlineUsers();
      res.json({ success: true, ...stats });
    } catch (e: any) {
      res.json({ success: false, message: e.message, onlineCount: 0, totalUsers: 0, users: [] });
    }
  });

  api.get("/panel6-info", async (req, res) => {
    try {
      const [adminInfo, systemStats] = await Promise.all([
        panel6.getAdminInfo(),
        panel6.getSystemStats()
      ]);
      if (!adminInfo && !systemStats) {
        return res.json({
          success: false,
          message: 'امکان دریافت آمار نماینده از پنل ۶ (پاسارگاد ۲) وجود ندارد. ابتدا اتصال پنل ۶ را بررسی و ذخیره کنید.'
        });
      }
      res.json({ success: true, adminInfo, systemStats });
    } catch (e: any) {
      res.json({ success: false, message: e.message || 'خطا در دریافت آمار پنل ۶ (پاسارگاد ۲)' });
    }
  });

  api.post("/panel6/revoke/:username", async (req, res) => {
    try {
      const result = await panel6.revokeSub(req.params.username);
      res.json(result);
    } catch (e: any) {
      res.status(400).json({ success: false, message: e.message });
    }
  });

  api.post("/panel6/reset/:username", async (req, res) => {
    try {
      await panel6.resetUsage(req.params.username);
      res.json({ success: true });
    } catch (e: any) {
      res.status(400).json({ success: false, message: e.message });
    }
  });

  api.post("/broadcast", async (req, res) => {
    const { message } = req.body;
    if (!message) {
      return res.status(400).json({ success: false, message: 'متن پیام الزامی است.' });
    }
    try {
      const stats = await sendBroadcast(message);
      res.json({ success: true, ...stats });
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message || 'خطا در ارسال پیام همگانی.' });
    }
  });

  api.get("/xui-inbounds", async (req, res) => {
    try {
      const inbounds = await xui.getInbounds();
      res.json({ success: true, inbounds: inbounds || [] });
    } catch (e: any) {
      // Still good to have a backup catch although xui.getInbounds now suppresses most errors
      res.json({ success: false, message: e.message, inbounds: [] });
    }
  });

  api.post("/test-panel-connection", async (req, res) => {
    try {
      const { url, username, password, apiKey, panelType } = req.body;
      const savedPanel = db.getState().panel || {};
      const resolvedPassword = (!password || password === '********') ? savedPanel.password : password;
      const resolvedApiKey = (apiKey === '********') ? savedPanel.apiKey : apiKey;
      let result;
      
      if (url) {
        console.log(`[X-UI Test] Running test with provided credentials for url: ${url}`);
        result = await (xui as any).testConnection({
          url,
          username: username || savedPanel.username,
          password: resolvedPassword,
          apiKey: resolvedApiKey,
          panelType: panelType || savedPanel.panelType
        });
      } else {
        result = await xui.testConnection();
      }
      res.json(result);
    } catch (e: any) {
       res.json({ success: false, message: e.message });
    }
  });

  api.get("/backup/plain-download", (req, res) => {
    try {
      db.saveImmediate();
      const dbPath = db.getDbPath();
      if (!fs.existsSync(dbPath)) {
        return res.status(404).json({ success: false, message: 'فایل دیتابیس یافت نشد.' });
      }
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename=backup_plain_${Date.now()}.json`);
      const fileStream = fs.createReadStream(dbPath);
      fileStream.pipe(res);
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message || 'خطا در دانلود بکاپ.' });
    }
  });

  api.post("/backup", (req, res) => {
    try {
      const { password } = req.body;
      if (!password) {
        return res.status(400).json({ success: false, message: 'رمز عبور برای رمزگذاری فایل بکاپ الزامی است.' });
      }
      
      db.saveImmediate();
      const dbPath = db.getDbPath();
      if (!fs.existsSync(dbPath)) {
        return res.status(404).json({ success: false, message: 'فایل دیتابیس یافت نشد.' });
      }
      
      const rawData = fs.readFileSync(dbPath, 'utf8');
      const encryptedPayload = encryptData(rawData, password);
      
      res.json({ success: true, payload: encryptedPayload });
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message || 'خطا در ایجاد بکاپ.' });
    }
  });

  api.post("/restore", (req, res) => {
    try {
      const { payload, password } = req.body;
      if (!payload) {
        return res.status(400).json({ success: false, message: 'محتوای فایل پشتیبان ارسال نشده است.' });
      }
      
      let parsed: any = null;
      let rawData: any = payload;

      // Unpack string if passed as string
      if (typeof rawData === 'string') {
        const trimmed = rawData.trim();
        try {
          rawData = JSON.parse(trimmed);
        } catch (e) {
          rawData = trimmed;
        }
      }

      // Check if this is an encrypted payload
      let isEncrypted = false;
      if (rawData && typeof rawData === 'object' && rawData.type === 'sanaei_bot_secured_backup') {
        isEncrypted = true;
      } else if (typeof rawData === 'string' && rawData.includes('sanaei_bot_secured_backup')) {
        isEncrypted = true;
      }

      if (isEncrypted) {
        if (!password || password.trim() === '') {
          return res.status(400).json({ success: false, message: 'این فایل پشتیبان با رمز عبور محافظت شده است. لطفاً رمز عبور بکاپ را وارد فرمایید.' });
        }
        try {
          const decryptedData = decryptData(rawData, password.trim());
          parsed = JSON.parse(decryptedData);
        } catch (decryptErr: any) {
          return res.status(400).json({ success: false, message: 'رمز عبور پشتیبان اشتباه است یا ساختار فایل پشتیبان مخدوش می‌باشد.' });
        }
      } else {
        // Plain JSON backup
        if (typeof rawData === 'object' && rawData !== null) {
          parsed = rawData;
        } else {
          try {
            parsed = JSON.parse(String(rawData).trim());
          } catch (e: any) {
            return res.status(400).json({ success: false, message: 'ساختار فایل ارسالی یک JSON معتبر نیست: ' + e.message });
          }
        }
      }
      
      if (!parsed || (typeof parsed !== 'object')) {
        return res.status(400).json({ success: false, message: 'فایل پشتیبان نامعتبر است.' });
      }

      // Ensure basic data structures exist
      if (!parsed.users) parsed.users = [];
      if (!parsed.products) parsed.products = [];
      
      // Smart Merging: Prevent wiping critical connection parameters with empty values from the backup
      const currentDbState = db.getState();
      
      if ((!parsed.botToken || parsed.botToken.trim() === '') && currentDbState.botToken) {
        parsed.botToken = currentDbState.botToken;
      }
      
      if ((!parsed.adminIds || parsed.adminIds.length === 0) && currentDbState.adminIds && currentDbState.adminIds.length > 0) {
        parsed.adminIds = currentDbState.adminIds;
      }
      
      if ((!parsed.panel || !parsed.panel.url) && currentDbState.panel && currentDbState.panel.url) {
        parsed.panel = { ...currentDbState.panel, ...parsed.panel };
      }
      
      if ((!parsed.rebeccaPanel || !parsed.rebeccaPanel.url) && currentDbState.rebeccaPanel && currentDbState.rebeccaPanel.url) {
        parsed.rebeccaPanel = { ...currentDbState.rebeccaPanel, ...parsed.rebeccaPanel };
      }

      if ((!parsed.mroceanPanel || !parsed.mroceanPanel.url) && currentDbState.mroceanPanel && currentDbState.mroceanPanel.url) {
        parsed.mroceanPanel = { ...currentDbState.mroceanPanel, ...parsed.mroceanPanel };
      }

      if ((!parsed.panel4 || !parsed.panel4.url) && currentDbState.panel4 && currentDbState.panel4.url) {
        parsed.panel4 = { ...currentDbState.panel4, ...parsed.panel4 };
      }

      if ((!parsed.panel5 || !parsed.panel5.url) && currentDbState.panel5 && currentDbState.panel5.url) {
        parsed.panel5 = { ...currentDbState.panel5, ...parsed.panel5 };
      }

      if ((!parsed.panel6 || !parsed.panel6.url) && currentDbState.panel6 && currentDbState.panel6.url) {
        parsed.panel6 = { ...currentDbState.panel6, ...parsed.panel6 };
      }
      
      if (Array.isArray(parsed.users)) {
        for (const u of parsed.users) {
          if (u && u.isSeller && u.sellerBot && u.sellerBot.botToken && isValidTelegramBotToken(u.sellerBot.botToken)) {
            if (u.sellerBot.enabled === undefined) u.sellerBot.enabled = true;
          }
        }
      }

      // Atomically sanitize, persist to disk, and update memory state
      db.restoreFullState(parsed);
      
      // Re-initialize the Telegram bot and all reseller bots automatically
      initBot();
      resellerBotManager.initAllResellerBots().catch(console.error);
      
      res.json({ success: true, message: 'موفقیت‌آمیز: کل دیتابیس، تنظیمات و ربات‌های همکاران با موفقیت بازیابی و به صورت خودکار فعال شدند.' });
    } catch (e: any) {
      res.status(400).json({ success: false, message: e.message || 'خطا در رمزگشایی یا بازیابی دیتابیس.' });
    }
  });

  api.get("/backup/local-list", (req, res) => {
    try {
      const BACKUPS_DIR = path.join(db.getAppRoot(), 'backups');
      if (!fs.existsSync(BACKUPS_DIR)) {
        fs.mkdirSync(BACKUPS_DIR, { recursive: true });
      }
      
      const files = fs.readdirSync(BACKUPS_DIR)
        .filter(f => f.startsWith('backup_') && f.endsWith('.json'))
        .map(f => {
          const filePath = path.join(BACKUPS_DIR, f);
          const stat = fs.statSync(filePath);
          return {
            filename: f,
            createdAt: stat.mtime.toISOString(),
            sizeBytes: stat.size,
            type: f.startsWith('backup_manual_') ? 'manual' : 'auto'
          };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)); // Newest first

      res.json({ success: true, files });
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message || 'خطا در بازخوانی لیست نقاط بازیابی.' });
    }
  });

  api.post("/backup/create-local", (req, res) => {
    try {
      const filename = db.createManualBackup();
      res.json({ success: true, filename });
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message || 'خطا در ایجاد نقطه بازیابی جدید.' });
    }
  });

  api.post("/backup/restore-local", (req, res) => {
    try {
      const { filename, password } = req.body;
      if (!filename) {
        return res.status(400).json({ success: false, message: 'نام فایل پشتیبان الزامی است.' });
      }

      const BACKUPS_DIR = path.join(db.getAppRoot(), 'backups');
      const backupPath = path.join(BACKUPS_DIR, filename);

      // Simple security check (prevent directory traversal)
      if (!filename.startsWith('backup_') || !filename.endsWith('.json') || filename.includes('/') || filename.includes('..')) {
        return res.status(400).json({ success: false, message: 'نام فایل معتبر نیست.' });
      }

      if (!fs.existsSync(backupPath)) {
        return res.status(404).json({ success: false, message: 'فایل نقطه پشتیبان یافت نشد.' });
      }

      const rawData = fs.readFileSync(backupPath, 'utf8');
      let parsed: any = null;

      try {
        parsed = JSON.parse(rawData);
      } catch (e) {
        if (!password) {
          return res.status(400).json({ success: false, message: 'این فایل پشتیبان رمزگذاری شده است. لطفاً رمز عبور بکاپ را وارد کنید.' });
        }
        try {
          const decrypted = decryptData(rawData, password);
          parsed = JSON.parse(decrypted);
        } catch (decryptErr) {
          return res.status(400).json({ success: false, message: 'رمز عبور وارد شده نامعتبر است یا فایل مخدوش می‌باشد.' });
        }
      }

      if (!parsed || !parsed.panel || !parsed.users) {
        return res.status(400).json({ success: false, message: 'ساختار فایل پشتیبان معتبر نیست.' });
      }

      const currentDbState = db.getState();
      if ((!parsed.panel4 || !parsed.panel4.url) && currentDbState.panel4 && currentDbState.panel4.url) {
        parsed.panel4 = { ...currentDbState.panel4, ...parsed.panel4 };
      }
      if ((!parsed.panel5 || !parsed.panel5.url) && currentDbState.panel5 && currentDbState.panel5.url) {
        parsed.panel5 = { ...currentDbState.panel5, ...parsed.panel5 };
      }
      if ((!parsed.panel6 || !parsed.panel6.url) && currentDbState.panel6 && currentDbState.panel6.url) {
        parsed.panel6 = { ...currentDbState.panel6, ...parsed.panel6 };
      }

      if (Array.isArray(parsed.users)) {
        for (const u of parsed.users) {
          if (u && u.isSeller && u.sellerBot && u.sellerBot.botToken && isValidTelegramBotToken(u.sellerBot.botToken)) {
            if (u.sellerBot.enabled === undefined) u.sellerBot.enabled = true;
          }
        }
      }

      // Atomically sanitize, persist, and update DB state
      db.restoreFullState(parsed);

      // Re-initialize main bot and all reseller bots automatically
      initBot();
      resellerBotManager.initAllResellerBots().catch(console.error);

      res.json({ success: true, message: 'موفقیت‌آمیز: کل دیتابیس و ربات‌های همکاران با موفقیت به این نقطه بازیابی بازگردانده و فعال شدند.' });
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message || 'خطا در بازیابی اطلاعات با فایل نقطه‌ای.' });
    }
  });

  api.delete("/backup/delete-local/:filename", (req, res) => {
    try {
      const { filename } = req.params;
      if (!filename) {
        return res.status(400).json({ success: false, message: 'نام فایل الزامی است.' });
      }

      const BACKUPS_DIR = path.join(db.getAppRoot(), 'backups');
      const backupPath = path.join(BACKUPS_DIR, filename);

      // Security check (prevent directory traversal)
      if (!filename.startsWith('backup_') || !filename.endsWith('.json') || filename.includes('/') || filename.includes('..')) {
        return res.status(400).json({ success: false, message: 'نام فایل معتبر نیست.' });
      }

      if (fs.existsSync(backupPath)) {
        fs.unlinkSync(backupPath);
        res.json({ success: true });
      } else {
        res.status(404).json({ success: false, message: 'فایل پیدا نشد.' });
      }
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message || 'خطا در حذف فایل پشتیبان.' });
    }
  });

  api.get("/backup/plain-download", (req, res) => {
    try {
      const dbPath = path.join(process.cwd(), 'db.json');
      if (!fs.existsSync(dbPath)) {
        return res.status(404).json({ success: false, message: 'فایل دیتابیس اصلی یافت نشد.' });
      }
      const rawData = fs.readFileSync(dbPath, 'utf8');
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename=sanaei_bot_plain_backup_${Date.now()}.json`);
      res.send(rawData);
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message || 'خطا در دانلود دیتابیس.' });
    }
  });

  api.post("/categories", (req, res) => {
    try {
      const category = req.body && typeof req.body === 'object' ? { ...req.body } : null;
      if (!category || !String(category.name || '').trim()) {
        return res.status(400).json({ success: false, message: 'نام دسته‌بندی الزامی است.' });
      }
      category.name = String(category.name).trim();
      if (!category.id) {
        category.id = uuidv4();
      } else {
        category.id = String(category.id);
      }
      const state = db.getState();
      const existingIndex = (state.categories || []).findIndex(c => String(c.id) === category.id);
      const newCategories = [...(state.categories || [])];
      if (existingIndex >= 0) {
        newCategories[existingIndex] = { ...newCategories[existingIndex], ...category };
      } else {
        newCategories.push(category);
      }
      db.updateState({ categories: newCategories });
      res.json({ success: true, categories: newCategories });
    } catch (e: any) {
      res.status(500).json({ success: false, message: e?.message || 'خطا در ذخیره دسته‌بندی' });
    }
  });

  api.delete("/categories/:id", (req, res) => {
    try {
      const state = db.getState();
      const targetId = String(req.params.id);
      const newCategories = (state.categories || []).filter(c => String(c.id) !== targetId);
      db.updateState({ categories: newCategories });
      res.json({ success: true, categories: newCategories });
    } catch (e: any) {
      res.status(500).json({ success: false, message: e?.message || 'خطا در حذف دسته‌بندی' });
    }
  });

  api.post("/products", (req, res) => {
    try {
      const product = req.body && typeof req.body === 'object' ? { ...req.body } : null;
      if (!product || !String(product.name || '').trim()) {
        return res.status(400).json({ success: false, message: 'نام محصول الزامی است.' });
      }
      product.name = String(product.name).trim();
      if (!product.id) {
        product.id = uuidv4();
      } else {
        product.id = String(product.id);
      }

      if (product.inboundId !== undefined) {
        product.inboundId = parseInboundId(product.inboundId);
      }

      if (product.limitIp !== undefined) {
        product.limitIp = parseInt(product.limitIp) || 0;
      }

      if (product.inboundIds !== undefined) {
        product.inboundIds = parseInboundIds(product.inboundIds);
      }

      if (product.panel4InboundId !== undefined) {
        product.panel4InboundId = parseInboundId(product.panel4InboundId);
      }

      if (product.panel4InboundIds !== undefined) {
        product.panel4InboundIds = parseInboundIds(product.panel4InboundIds);
      }

      if (product.panel5InboundId !== undefined) {
        product.panel5InboundId = parseInboundId(product.panel5InboundId);
      }

      if (product.panel5InboundIds !== undefined) {
        product.panel5InboundIds = parseInboundIds(product.panel5InboundIds);
      }

      if (product.panel6InboundId !== undefined) {
        product.panel6InboundId = parseInboundId(product.panel6InboundId);
      }

      if (product.panel6InboundIds !== undefined) {
        product.panel6InboundIds = parseInboundIds(product.panel6InboundIds);
      }

      if (product.rebeccaInboundTags !== undefined) {
        product.rebeccaInboundTags = Array.isArray(product.rebeccaInboundTags) ? product.rebeccaInboundTags : [];
      }

      if (!product.panelType) {
        product.panelType = 'sanaei';
      }

      if (product.comboSubMode !== undefined) {
        product.comboSubMode = String(product.comboSubMode || '').trim() || undefined;
      }
      if (product.comboSubDomain !== undefined) {
        product.comboSubDomain = String(product.comboSubDomain || '').trim() || undefined;
      }

      const state = db.getState();
      const existingIndex = (state.products || []).findIndex(p => String(p.id) === product.id);
      const newProducts = [...(state.products || [])];
      if (existingIndex >= 0) {
        newProducts[existingIndex] = { ...newProducts[existingIndex], ...product };
      } else {
        newProducts.push(product);
      }
      db.updateState({ products: newProducts });
      res.json({ success: true, products: newProducts });
    } catch (e: any) {
      res.status(500).json({ success: false, message: e?.message || 'خطا در ذخیره محصول' });
    }
  });

  api.post("/products/bulk-update-inbounds", (req, res) => {
    try {
      const { productIds, inboundIds, inboundId, panelType, comboSubMode, comboSubDomain, rebeccaInboundTags, panel4InboundIds, panel5InboundIds, panel6InboundIds } = req.body || {};
      if (!Array.isArray(productIds) || productIds.length === 0) {
        return res.status(400).json({ success: false, message: 'لیست محصولات جهت ویرایش گروهی الزامی است.' });
      }

      const parsedInboundId = inboundId !== undefined ? parseInboundId(inboundId) : undefined;
      const parsedInboundIds = inboundIds !== undefined ? parseInboundIds(inboundIds) : undefined;
      const parsedPanel4Inbounds = panel4InboundIds !== undefined ? parseInboundIds(panel4InboundIds) : undefined;
      const parsedPanel5Inbounds = panel5InboundIds !== undefined ? parseInboundIds(panel5InboundIds) : undefined;
      const parsedPanel6Inbounds = panel6InboundIds !== undefined ? parseInboundIds(panel6InboundIds) : undefined;
      const parsedRebeccaInbounds = rebeccaInboundTags !== undefined ? (Array.isArray(rebeccaInboundTags) ? rebeccaInboundTags : []) : undefined;

      const state = db.getState();
      const newProducts = (state.products || []).map(p => {
        if (productIds.includes(p.id)) {
          const updated: any = { ...p };
          if (parsedInboundId !== undefined) updated.inboundId = parsedInboundId;
          if (parsedInboundIds !== undefined) updated.inboundIds = parsedInboundIds;
          if (parsedPanel4Inbounds !== undefined) updated.panel4InboundIds = parsedPanel4Inbounds;
          if (parsedPanel5Inbounds !== undefined) updated.panel5InboundIds = parsedPanel5Inbounds;
          if (parsedPanel6Inbounds !== undefined) updated.panel6InboundIds = parsedPanel6Inbounds;
          if (parsedRebeccaInbounds !== undefined) updated.rebeccaInboundTags = parsedRebeccaInbounds;
          if (panelType !== undefined) updated.panelType = panelType;
          if (comboSubMode !== undefined) updated.comboSubMode = String(comboSubMode || '').trim() || undefined;
          if (comboSubDomain !== undefined) updated.comboSubDomain = String(comboSubDomain || '').trim() || undefined;
          return updated;
        }
        return p;
      });

      db.updateState({ products: newProducts });
      res.json({ success: true, products: newProducts });
    } catch (e: any) {
      res.status(500).json({ success: false, message: e?.message || 'خطا در ویرایش گروهی محصولات' });
    }
  });

  api.delete("/products/:id", (req, res) => {
    try {
      const state = db.getState();
      const targetId = String(req.params.id);
      const newProducts = (state.products || []).filter(p => String(p.id) !== targetId);
      db.updateState({ products: newProducts });
      res.json({ success: true, products: newProducts });
    } catch (e: any) {
      res.status(500).json({ success: false, message: e?.message || 'خطا در حذف محصول' });
    }
  });

  api.post("/users/:chatId/charge", (req, res) => {
    const { amount } = req.body;
    const user = db.getUser(parseInt(req.params.chatId));
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    const parsedAmount = parseInt(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({ success: false, message: 'مبلغ نامعتبر است' });
    }

    if (user.isSeller) {
      user.totalPayments = (user.totalPayments || 0) + parsedAmount;
      user.debt = Math.max(0, (user.debt || 0) - parsedAmount);
      applyPaygSettlementToUser(user, parsedAmount, user.debt === 0);
      db.saveUser(user);
      checkPaygReactivation(user).catch(console.error);

      const sellerMsg = `🎉 <b>مبلغ ${parsedAmount.toLocaleString()} تومان توسط مدیریت به حساب واریزی‌ها/پرداخت‌های شما ثبت شد.</b>\n\n` +
        `▫️ کل واریزی‌ها و تسویه‌ها: <b>${(user.totalPayments || 0).toLocaleString()}</b> تومان\n` +
        `▫️ بدهی باقیمانده به مدیریت: <b>${(user.debt || 0).toLocaleString()}</b> تومان`;
      sendDirectMessage(user.chatId, sellerMsg).catch(console.error);

      return res.json({ success: true, balance: user.balance, debt: user.debt, totalPayments: user.totalPayments });
    }

    user.balance = (user.balance || 0) + parsedAmount;
    db.saveUser(user);
    checkPaygReactivation(user).catch(console.error);

    // Notify user of charge
    const manualChargeMsg = `🎉 <b>حساب کاربری شما توسط مدیریت مبلغ ${parsedAmount.toLocaleString()} تومان شارژ شد!</b>\n\n` +
      `💰 موجودی جدید حساب شما: <b>${user.balance.toLocaleString()}</b> تومان\n\n` +
      `🛒 <b>هم‌اکنون با زدن دکمه زیر می‌توانید محصول یا سرویس مورد نظر خود را خریداری کنید:</b>`;
    sendDirectMessage(user.chatId, manualChargeMsg, {
      inline_keyboard: [
        [{ text: '🛍 خرید و ثبت سفارش', callback_data: 'buy_service_now' }]
      ]
    }).catch(console.error);

    res.json({ success: true, balance: user.balance });
  });

  api.post("/users/:chatId/role", (req, res) => {
    const { isSeller } = req.body;
    const user = db.getUser(parseInt(req.params.chatId));
    if (!user) return res.status(404).json({ success: false });
    user.isSeller = Boolean(isSeller);
    if (user.isSeller) {
      if (user.debt === undefined) user.debt = 0;
      if (user.debtVolume === undefined) user.debtVolume = 0;
      if (user.debtLimit === undefined) user.debtLimit = 1000000; // Default 1M Toman Limit
      if (user.totalSales === undefined) user.totalSales = 0;
      if (!user.portalUsername) user.portalUsername = user.username || `seller_${user.chatId}`;
      if (!user.portalPassword) user.portalPassword = Math.floor(100000 + Math.random() * 900000).toString();
      ensureSellerApiKey(user, false);
    } else {
      // Clear portal credentials when reseller access is revoked
      user.portalUsername = undefined;
      user.portalPassword = undefined;
      user.customDisplayPrices = undefined;
      user.apiEnabled = false;
    }
    db.saveUser(user);
    res.json({ success: true, user, users: db.getState().users });
  });

  api.post("/users/:chatId/reset-test", (req, res) => {
    const { testUsed, testCount, freeTestLimit } = req.body;
    const user = db.getUser(parseInt(req.params.chatId));
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    if (freeTestLimit !== undefined) {
      if (freeTestLimit === null || freeTestLimit === '') {
        delete user.freeTestLimit;
      } else {
        const parsedLimit = Math.floor(Number(freeTestLimit));
        if (!isNaN(parsedLimit)) {
          user.freeTestLimit = Math.max(-1, parsedLimit);
        }
      }
    }

    if (testCount !== undefined && testCount !== null && testCount !== '') {
      const parsedCount = Math.max(0, Math.floor(Number(testCount) || 0));
      user.testCount = parsedCount;
      user.testUsed = parsedCount > 0 && testUsed !== false;
    } else if (testUsed !== undefined) {
      user.testUsed = !!testUsed;
      if (!testUsed) {
        user.testCount = 0;
      } else if (!user.testCount || user.testCount < 1) {
        user.testCount = 1;
      }
    }

    db.saveUser(user);
    const quota = getUserTestQuotaInfo(user, db.getState());
    res.json({
      success: true,
      testUsed: user.testUsed,
      testCount: user.testCount || 0,
      freeTestLimit: user.freeTestLimit ?? null,
      quota,
      user
    });
  });

  api.post("/users/:chatId/seller-limits", async (req, res) => {
    const { debtLimit, debtVolume, debt, sellerDiscount, sellerDiscounts, isUnlimitedLimit, freeTestLimit, resetTestCount } = req.body;
    const user = db.getUser(parseInt(req.params.chatId));
    if (!user) return res.status(404).json({ success: false, message: 'کاربر پیدا نشد' });
    
    if (debtLimit !== undefined) {
      const parsed = parseAmountInput(debtLimit);
      if (parsed !== null) {
        user.debtLimit = parsed;
        user.isUnlimitedLimit = parsed <= 0;
      }
    }
    if (isUnlimitedLimit !== undefined) {
      user.isUnlimitedLimit = !!isUnlimitedLimit;
      if (user.isUnlimitedLimit) {
        user.debtLimit = 0;
      }
    }
    if (debtVolume !== undefined) user.debtVolume = Number(debtVolume) || 0;
    if (debt !== undefined) {
      const parsedDebt = parseAmountInput(debt);
      const newDebt = parsedDebt !== null ? Math.max(0, parsedDebt) : Math.max(0, Number(debt) || 0);
      const oldDebt = user.debt || 0;
      user.debt = newDebt;
      // Baseline-settle existing PAYG usage up to current lastUsedBytes so sync doesn't re-add old usage on top of manual debt
      applyPaygSettlementToUser(user, undefined, true);
      user.totalPayments = Math.max(0, (user.totalSales || 0) - newDebt);
      if (newDebt < oldDebt) {
        recordUserTransaction(user, {
          type: 'settlement',
          direction: 'credit',
          amount: oldDebt - newDebt,
          description: 'کاهش و اصلاح دستی بدهی همکار توسط مدیریت'
        });
      } else if (newDebt > oldDebt) {
        recordUserTransaction(user, {
          type: 'manual_debit',
          direction: 'debit',
          amount: newDebt - oldDebt,
          description: 'افزایش و اصلاح دستی بدهی همکار توسط مدیریت'
        });
      }
    }
    if (sellerDiscount !== undefined) user.sellerDiscount = Number(sellerDiscount) || 0;
    if (sellerDiscounts !== undefined) user.sellerDiscounts = sellerDiscounts;
    if (freeTestLimit !== undefined) {
      if (freeTestLimit === null || freeTestLimit === '') {
        delete user.freeTestLimit;
      } else {
        const parsedFt = Math.floor(Number(freeTestLimit));
        if (!isNaN(parsedFt)) user.freeTestLimit = Math.max(-1, parsedFt);
      }
    }
    if (resetTestCount === true) {
      user.testCount = 0;
      user.testUsed = false;
    }
    if (req.body.portalUsername !== undefined) user.portalUsername = String(req.body.portalUsername).trim();
    if (req.body.portalPassword !== undefined) user.portalPassword = String(req.body.portalPassword).trim();
    
    db.saveUser(user);
    await syncAllUsersAndSellersFinancials();
    const updatedUser = db.getUser(user.chatId) || user;
    await checkPaygReactivation(updatedUser).catch(console.error);
    res.json({ success: true, user: updatedUser, users: db.getState().users });
  });

  api.post("/users/add-seller", async (req, res) => {
    const { chatId, username, debtLimit, isUnlimitedLimit, portalUsername, portalPassword } = req.body;
    if (!chatId) {
      return res.status(400).json({ success: false, message: 'شناسه عددی کاربری الزاماً باید فرستاده شود.' });
    }
    const numChatId = parseInt(chatId);
    if (isNaN(numChatId)) {
      return res.status(400).json({ success: false, message: 'شناسه عددی وارد شده معتبر نمی‌باشد.' });
    }

    const parsedLimit = parseAmountInput(debtLimit);
    const unlim = isUnlimitedLimit === true || (parsedLimit !== null && parsedLimit <= 0);
    const finalLimit = unlim ? 0 : (parsedLimit === null ? 1000000 : parsedLimit);

    let user = db.getUser(numChatId);
    if (!user) {
      user = {
        chatId: numChatId,
        username: username || '',
        portalUsername: portalUsername || username || `seller_${numChatId}`,
        portalPassword: portalPassword || Math.floor(100000 + Math.random() * 900000).toString(),
        balance: 0,
        testUsed: false,
        registeredAt: new Date().toISOString(),
        isSeller: true,
        debt: 0,
        debtVolume: 0,
        debtLimit: finalLimit,
        isUnlimitedLimit: unlim,
        totalSales: 0,
        totalPayments: 0,
        sellerDiscount: 0,
        sellerDiscounts: [],
        purchases: []
      };
    } else {
      user.isSeller = true;
      if (username) user.username = username;
      if (portalUsername) user.portalUsername = portalUsername;
      if (portalPassword) user.portalPassword = portalPassword;
      else if (!user.portalPassword) user.portalPassword = Math.floor(100000 + Math.random() * 900000).toString();
      user.debtLimit = finalLimit;
      user.isUnlimitedLimit = unlim;
    }
    ensureSellerApiKey(user, false);
    db.saveUser(user);
    await syncAllUsersAndSellersFinancials();
    const updated = db.getUser(numChatId) || user;
    await checkPaygReactivation(updated).catch(console.error);
    res.json({ success: true, user: updated, users: db.getState().users });
  });

  api.post("/users/:chatId/regenerate-api-key", (req, res) => {
    const user = db.getUser(parseInt(req.params.chatId));
    if (!user || !user.isSeller) {
      return res.status(404).json({ success: false, message: 'همکار پیدا نشد.' });
    }
    user.apiKey = generateSellerApiKey(user.chatId);
    user.apiEnabled = true;
    db.saveUser(user);
    res.json({ success: true, apiKey: user.apiKey, apiEnabled: user.apiEnabled, user, users: db.getState().users });
  });

  api.post("/users/:chatId/toggle-api-access", (req, res) => {
    const user = db.getUser(parseInt(req.params.chatId));
    if (!user || !user.isSeller) {
      return res.status(404).json({ success: false, message: 'همکار پیدا نشد.' });
    }
    ensureSellerApiKey(user, false);
    user.apiEnabled = req.body.apiEnabled !== undefined ? Boolean(req.body.apiEnabled) : !(user.apiEnabled !== false);
    db.saveUser(user);
    res.json({ success: true, apiKey: user.apiKey, apiEnabled: user.apiEnabled, user, users: db.getState().users });
  });

  api.post("/users/:chatId/portal-credentials", (req, res) => {
    const { portalUsername, portalPassword } = req.body;
    const user = db.getUser(parseInt(req.params.chatId));
    if (!user) return res.status(404).json({ success: false, message: 'همکار یافت نشد' });

    if (portalUsername !== undefined) user.portalUsername = String(portalUsername).trim();
    if (portalPassword !== undefined) user.portalPassword = String(portalPassword).trim();

    db.saveUser(user);
    res.json({
      success: true,
      portalUsername: user.portalUsername,
      portalPassword: user.portalPassword,
      users: db.getState().users
    });
  });

  api.delete("/sellers/:chatId", (req, res) => {
    const user = db.getUser(parseInt(req.params.chatId));
    if (!user) return res.status(404).json({ success: false, message: 'همکار پیدا نشد.' });

    user.isSeller = false;
    user.portalUsername = undefined;
    user.portalPassword = undefined;
    user.customDisplayPrices = undefined;
    user.sellerDiscount = 0;
    user.sellerDiscounts = [];

    db.saveUser(user);
    res.json({ success: true, message: 'همکار با موفقیت حذف گردید و دسترسی پورتال غیرفعال گردید.', users: db.getState().users });
  });

  api.post("/users/:chatId/settle", (req, res) => {
    const user = db.getUser(parseInt(req.params.chatId));
    if (!user) return res.status(404).json({ success: false });
    const settledAmount = user.debt || 0;
    user.totalPayments = Math.max((user.totalPayments || 0) + settledAmount, user.totalSales || 0);
    user.debt = 0;
    user.debtVolume = 0; // Reset active package volume debt too
    applyPaygSettlementToUser(user, settledAmount, true);
    if (settledAmount > 0) {
      recordUserTransaction(user, {
        type: 'settlement',
        direction: 'credit',
        amount: settledAmount,
        description: 'تسویه کامل حساب بدهی همکار توسط مدیریت'
      });
    }
    db.saveUser(user);

    const settleMsg = `💵 <b>حساب بدهی شما توسط مدیریت تسویه گردید.</b>\n\n` +
      `▫️ مبلغ تسویه شده: <b>${settledAmount.toLocaleString()}</b> تومان\n` +
      `▫️ بدهی فعلی: <b>0</b> تومان\n` +
      `▫️ مجموع کل پرداخت‌ها و تسویه‌ها: <b>${(user.totalPayments || 0).toLocaleString()}</b> تومان\n\n` +
      `⚡ کلیه کانفیگ‌های مصرف آزاد (PAYG) تا حجم مصرفی فعلی تسویه و محاسبه جدید از این به بعد اعمال می‌گردد.`;
    sendDirectMessage(user.chatId, settleMsg).catch(console.error);

    res.json({ success: true, debt: user.debt, debtVolume: user.debtVolume, totalPayments: user.totalPayments, user });
  });

  api.post("/users/:chatId/purchases/:purchaseId/settle-payg", async (req, res) => {
    const user = db.getUser(parseInt(req.params.chatId));
    if (!user) return res.status(404).json({ success: false, message: 'کاربر پیدا نشد' });
    const result = settleSinglePaygPurchase(user, req.params.purchaseId);
    if (!result.success) return res.status(400).json(result);
    await syncAllUsersAndSellersFinancials();
    const updated = db.getUser(parseInt(req.params.chatId));
    res.json({ success: true, message: result.message, user: updated, users: db.getState().users });
  });

  api.post("/users/:chatId/purchases/:purchaseId/set-base-volume", async (req, res) => {
    const { baseGb } = req.body;
    const user = db.getUser(parseInt(req.params.chatId));
    if (!user) return res.status(404).json({ success: false, message: 'کاربر پیدا نشد' });
    const parsedGb = parseFloat(baseGb);
    if (isNaN(parsedGb) || parsedGb < 0) {
      return res.status(400).json({ success: false, message: 'مقدار گیگابایت نامعتبر است' });
    }
    const baseBytes = Math.round(parsedGb * 1024 * 1024 * 1024);
    const result = settleSinglePaygPurchase(user, req.params.purchaseId, baseBytes);
    if (!result.success) return res.status(400).json(result);
    await syncAllUsersAndSellersFinancials();
    const updated = db.getUser(parseInt(req.params.chatId));
    res.json({ success: true, message: result.message, user: updated, users: db.getState().users });
  });

  api.post("/settings/portal-domain", (req, res) => {
    const { portalDomain } = req.body;
    const domainStr = portalDomain ? String(portalDomain).trim() : '';
    db.updateState({ portalDomain: domainStr });
    res.json({ success: true, portalDomain: domainStr, state: db.getState() });
  });

  api.post("/settings/unified-sub-domain", (req, res) => {
    const { unifiedSubDomain } = req.body;
    const domainStr = unifiedSubDomain ? String(unifiedSubDomain).trim() : '';
    db.updateState({ unifiedSubDomain: domainStr });
    res.json({ success: true, unifiedSubDomain: domainStr, state: db.getState() });
  });

  api.post("/users/:chatId/purchases/:purchaseId/toggle-enable", async (req, res) => {
    try {
      const chatId = parseInt(req.params.chatId);
      const user = db.getUser(chatId);
      if (!user) return res.status(404).json({ success: false, message: 'کاربر پیدا نشد' });

      const purchaseId = req.params.purchaseId;
      const purchases = user.purchases || [];
      const purchase = purchases.find((p: any) => 
        p.id === purchaseId || 
        p.subId === purchaseId || 
        (p.id && String(p.id).toLowerCase() === String(purchaseId).toLowerCase())
      );

      if (!purchase) {
        return res.status(404).json({ success: false, message: 'کانفیگ پیدا نشد' });
      }

      const { enable } = req.body;
      const targetEnable = enable !== undefined ? !!enable : !!purchase.disabled;

      // Call MultiPanel service to enable/disable on servers
      await multiPanel.updateClientEnable(purchase, targetEnable);

      purchase.disabled = !targetEnable;
      if (targetEnable) {
        purchase.comboQuotaStopped = false;
        purchase.expiredAt = undefined;
      }
      db.saveUser(user);

      res.json({
        success: true,
        enable: targetEnable,
        message: targetEnable ? 'کانفیگ با موفقیت در سرورها فعال شد.' : 'کانفیگ با موفقیت در سرورها غیرفعال شد.',
        purchase,
        user,
        users: db.getState().users
      });
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message || 'خطا در تغییر وضعیت کانفیگ' });
    }
  });

  api.post("/users/:chatId/recalculate", async (req, res) => {
    const user = db.getUser(parseInt(req.params.chatId));
    if (!user) return res.status(404).json({ success: false, message: 'کاربر پیدا نشد' });
    await syncAllUsersAndSellersFinancials();
    const updated = db.getUser(parseInt(req.params.chatId));
    res.json({ success: true, user: updated, users: db.getState().users });
  });

  api.post("/sellers/sync-financials", async (req, res) => {
    const result = await syncAllUsersAndSellersFinancials();
    res.json({ success: true, updatedCount: result.updatedCount, users: db.getState().users });
  });

  // --- Seller Storefront Web Portal API Endpoints ---
  api.post("/seller-portal/login", (req, res) => {
    try {
      const { username, password, chatId } = req.body;
      const state = db.getState();
      const allUsers = state.users || [];

      let targetSeller: any = null;
      const cleanUsername = username ? String(username).trim().toLowerCase() : '';
      const cleanChatId = chatId ? String(chatId).trim().toLowerCase() : '';

      if (cleanChatId && /^\d+$/.test(cleanChatId)) {
        targetSeller = allUsers.find((u: any) => String(u.chatId) === cleanChatId);
      }
      if (!targetSeller && (cleanUsername || cleanChatId)) {
        const queryTerm = cleanUsername || cleanChatId;
        targetSeller = allUsers.find((u: any) => 
          (u.portalUsername && String(u.portalUsername).toLowerCase() === queryTerm) ||
          (u.username && String(u.username).toLowerCase() === queryTerm) ||
          (String(u.chatId) === queryTerm)
        );
      }

      if (!targetSeller) {
        return res.status(404).json({ success: false, message: 'همکار فروشنده‌ای با این مشخصات یافت نشد.' });
      }

      if (!targetSeller.isSeller) {
        return res.status(403).json({ success: false, message: 'دسترسی همکار شما توسط مدیریت لغو گردیده است و امکان ورود به پورتال وجود ندارد.' });
      }

      if (targetSeller.portalPassword) {
        if (!password || String(password).trim() !== String(targetSeller.portalPassword).trim()) {
          return res.status(401).json({ success: false, message: 'کلمه عبور وارد شده اشتباه است.' });
        }
      }

      res.json({
        success: true,
        seller: {
          chatId: targetSeller.chatId,
          username: targetSeller.username,
          portalUsername: targetSeller.portalUsername || targetSeller.username || `seller_${targetSeller.chatId}`,
          name: targetSeller.name || targetSeller.username || `همکار ${targetSeller.chatId}`,
          debt: targetSeller.debt || 0,
          debtLimit: targetSeller.debtLimit || 0,
          isUnlimitedLimit: !!targetSeller.isUnlimitedLimit,
          customDisplayPrices: targetSeller.customDisplayPrices || {},
          showCustomPricesOnly: targetSeller.showCustomPricesOnly ?? true
        }
      });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message || 'خطا در ورود به پورتال.' });
    }
  });

  function resolveSeller(param: any): any {
    if (!param) return null;
    const str = String(param).trim().replace(/^@/, '');
    const state = db.getState();
    const allUsers = state.users || [];

    if (/^\d+$/.test(str)) {
      const u = db.getUser(parseInt(str, 10));
      if (u && u.isSeller) return u;
    }

    const lower = str.toLowerCase();
    const found = allUsers.find((u: any) => 
      u.isSeller && (
        (u.portalUsername && String(u.portalUsername).toLowerCase() === lower) ||
        (u.username && String(u.username).toLowerCase() === lower) ||
        (String(u.chatId) === lower) ||
        (u.name && String(u.name).toLowerCase() === lower)
      )
    );
    return found || null;
  }

  api.get("/seller-portal/info/:identifier", (req, res) => {
    try {
      const identifier = req.params.identifier;
      const user = resolveSeller(identifier);

      if (!user) {
        return res.status(404).json({ success: false, message: 'پنل همکار یافت نشد یا دسترسی غیرمجاز است.' });
      }
      const state = db.getState();

      const allCategories = state.categories || [];
      const categories = allCategories.filter((c: any) => c && !c.disabled);
      const hasCategories = allCategories.length > 0;
      const activeCategoryKeys = new Set(
        categories.flatMap((c: any) => [
          String(c.id).trim().toLowerCase(),
          String(c.name).trim().toLowerCase()
        ])
      );

      const products = (state.products || [])
        .filter((p: any) => {
          if (!p || p.disabled === true || p.enabled === false) return false;
          if (p.categoryId) {
            if (!activeCategoryKeys.has(String(p.categoryId).trim().toLowerCase())) return false;
          } else if (hasCategories) {
            return false;
          }
          const isReady = !!p.isPayAsYouGo || (Number(p.volumeGb || 0) > 0 && Number(p.durationDays || 0) > 0) || Number(p.price || 0) > 0;
          return isReady;
        })
        .map((p: any) => {
          const isPAYG = !!p.isPayAsYouGo;
          const sellerDiscount = getSellerDiscountForProduct(user, p);
          let realWholesalePrice = isPAYG ? 0 : p.price;
          if (sellerDiscount > 0 && !isPAYG) {
            realWholesalePrice = Math.max(0, Math.round(p.price * (1 - sellerDiscount / 100)));
          }

          const customPrice = user.customDisplayPrices?.[p.id];

          return {
            id: p.id,
            name: p.name,
            volumeGb: p.volumeGb,
            durationDays: p.durationDays,
            categoryId: p.categoryId,
            isPayAsYouGo: !!p.isPayAsYouGo,
            panelType: p.panelType,
            originalPrice: p.price,
            realWholesalePrice,
            sellerDiscount,
            customDisplayPrice: customPrice !== undefined ? customPrice : null
          };
        });

      const productCatIds = new Set(products.map((p: any) => String(p.categoryId)).filter(Boolean));
      const activeCategories = categories.filter((c: any) => productCatIds.has(String(c.id)));

      const reportToday = getUserAccountingReport(user, 'today');
      const reportMonthly = getUserAccountingReport(user, 'monthly');
      const reportAll = getUserAccountingReport(user, 'all');

      const sellerApiKey = ensureSellerApiKey(user, true);

      const botOrdersByPurchaseId = new Map<string, any>();
      const botOrdersBySubUrl = new Map<string, any>();
      for (const ord of user.sellerBot?.orders || []) {
        if (ord.deliveredPurchaseId) botOrdersByPurchaseId.set(ord.deliveredPurchaseId, ord);
        if (ord.deliveredSubUrl) botOrdersBySubUrl.set(ord.deliveredSubUrl, ord);
      }

      const enrichedPurchases = (user.purchases || [])
        .filter((p: any) => !p.isDeleted)
        .map((p: any) => {
          const pSub = p.subUrl || p.mroceanSubUrl || p.sanaeiSubUrl || p.rebeccaSubUrl || p.panel4SubUrl || p.panel5SubUrl || p.panel6SubUrl;
          const matchedOrd = botOrdersByPurchaseId.get(p.id) || (pSub ? botOrdersBySubUrl.get(pSub) : undefined);
          return {
            ...p,
            buyerChatId: matchedOrd?.buyerChatId ?? (p as any).buyerChatId ?? undefined,
            buyerName: matchedOrd?.buyerName ?? undefined,
            buyerUsername: matchedOrd?.buyerUsername ?? undefined,
            orderId: matchedOrd?.id ?? undefined,
            retailPrice: matchedOrd?.retailPrice ?? undefined
          };
        });

      res.json({
        success: true,
        seller: {
          chatId: user.chatId,
          username: user.username,
          portalUsername: user.portalUsername || user.username || `seller_${user.chatId}`,
          name: user.name || user.username || `همکار ${user.chatId}`,
          apiKey: sellerApiKey,
          apiEnabled: user.apiEnabled !== false,
          debt: user.debt || 0,
          debtLimit: user.debtLimit || 0,
          isUnlimitedLimit: isSellerUnlimitedLimit(user),
          debtVolume: user.debtVolume || 0,
          totalSales: user.totalSales || 0,
          totalPayments: user.totalPayments || 0,
          sellerDiscount: user.sellerDiscount || 0,
          customDisplayPrices: user.customDisplayPrices || {},
          showCustomPricesOnly: user.showCustomPricesOnly ?? true,
          purchases: enrichedPurchases,
          transactions: user.transactions || []
        },
        accounting: {
          today: reportToday,
          monthly: reportMonthly,
          all: reportAll
        },
        bankInfo: {
          cardNumber: state.cardNumber || '۶۰۳۷۹۹۷۹۱۲۳۴۵۶۷۸',
          cardHolder: state.cardHolder || 'مدیریت حساب'
        },
        freeTest: (() => {
          const sellerQuota = getUserTestQuotaInfo(user, state);
          const ftOptions = getEffectiveFreeTestOptions(state);
          return {
            enabled: state.freeTestEnabled !== false && !sellerQuota.blocked,
            volumeGb: ftOptions[0]?.volumeGb ?? (state.freeTestVolumeGb !== undefined ? Number(state.freeTestVolumeGb) : 1),
            durationDays: ftOptions[0]?.durationDays ?? (state.freeTestDurationDays !== undefined ? Number(state.freeTestDurationDays) : 3),
            usedCount: sellerQuota.used,
            limit: sellerQuota.limit,
            remaining: sellerQuota.remaining,
            blocked: sellerQuota.blocked,
            canTake: state.freeTestEnabled !== false && sellerQuota.canTake,
            options: ftOptions.map(opt => ({
              id: opt.id,
              name: opt.name,
              categoryId: opt.categoryId,
              categoryName: opt.categoryName,
              panelType: opt.panelType,
              panelLabel: opt.panelLabel,
              volumeGb: opt.volumeGb,
              durationDays: opt.durationDays
            }))
          };
        })(),
        customVolume: (() => {
          const sellerDiscount = getSellerDiscountForProduct(user);
          const availablePanels = getEnabledCustomVolumePanels(state, user, sellerDiscount);
          const defaultPanel = availablePanels.some(p => p.id === state.customVolumePanelType)
            ? String(state.customVolumePanelType)
            : (availablePanels[0]?.id || getCustomVolumeDefaultPanelKey(state));
          const defaultPricing = resolveCustomVolumePanelPricing(state, user, sellerDiscount, defaultPanel);
          return {
            enabled: state.customVolumeEnabled !== false && availablePanels.length > 0,
            pricePerGb: defaultPricing.rawRatePerGb,
            sellerDiscount,
            finalPricePerGb: defaultPricing.finalRatePerGb,
            minGb: state.customVolumeMinGb || 1,
            defaultDays: state.customVolumeDefaultDays || 30,
            defaultPanel,
            availablePanels
          };
        })(),
        categories: activeCategories,
        products
      });
    } catch (err: any) {
      console.error('[Seller Portal Info Error]', err);
      res.status(500).json({ success: false, message: 'خطا در بارگذاری اطلاعات پورتال همکار: ' + (err.message || String(err)) });
    }
  });

  api.get("/seller-portal/download-pdf/:chatId", async (req, res) => {
    try {
      const chatId = parseInt(req.params.chatId);
      const user = db.getUser(chatId);
      if (!user) {
        return res.status(404).send("User not found");
      }

      const { startMs, endMs, startDateStr, endDateStr, shamsiStart, shamsiEnd, period } = req.query;

      let options: PdfRangeOptions = {};

      if (startMs && endMs) {
        options.startMs = Number(startMs);
        options.endMs = Number(endMs);
        options.startDateStr = startDateStr ? String(startDateStr) : formatShamsiDate(new Date(Number(startMs)));
        options.endDateStr = endDateStr ? String(endDateStr) : formatShamsiDate(new Date(Number(endMs)));
      } else if (shamsiStart || shamsiEnd) {
        const combinedStr = `${shamsiStart || ''} تا ${shamsiEnd || ''}`.trim();
        const extracted = extractShamsiDateRange(combinedStr);
        if (extracted) {
          options.startMs = shamsiStart ? extracted.startMs : 0;
          options.endMs = shamsiEnd ? extracted.endMs : (shamsiStart && !shamsiEnd ? extracted.endMs : Date.now());
          options.startDateStr = extracted.startDateStr;
          options.endDateStr = extracted.endDateStr;
        } else {
          const sMs = shamsiStart ? parseShamsiDateToTimestamp(String(shamsiStart), false) : undefined;
          const eMs = shamsiEnd ? parseShamsiDateToTimestamp(String(shamsiEnd), true) : undefined;
          if (sMs || eMs) {
            options.startMs = sMs || 0;
            options.endMs = eMs || Date.now();
            options.startDateStr = sMs ? formatShamsiDate(new Date(sMs)) : 'ابتدا';
            options.endDateStr = eMs ? formatShamsiDate(new Date(eMs)) : formatShamsiDate(new Date());
          }
        }
      } else if (period === 'today' || period === 'monthly') {
        const pRange = getPeriodTimeRange(period);
        options.startMs = pRange.startMs;
        options.endMs = pRange.endMs;
        options.startDateStr = formatShamsiDate(new Date(pRange.startMs));
        options.endDateStr = formatShamsiDate(new Date(pRange.endMs));
      }

      const pdfBuffer = await generateUserStatementPdf(user, options);

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename=Statement_${user.chatId}.pdf`);
      res.send(pdfBuffer);
    } catch (e: any) {
      console.error("[PDF Download Route Error]", e);
      res.status(500).send("Error generating PDF: " + e.message);
    }
  });

  api.post("/seller-portal/submit-debt-payment/:chatId", async (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) {
        return res.status(404).json({ success: false, message: 'همکار یافت نشد' });
      }
      const chatId = user.chatId;

      const { amount, receiptBase64 } = req.body;
      const parsedAmount = parseInt(amount);
      if (isNaN(parsedAmount) || parsedAmount <= 0) {
        return res.status(400).json({ success: false, message: 'مبلغ وارد شده معتبر نمی‌باشد.' });
      }

      const state = db.getState();
      const payId = Math.random().toString(36).substring(2, 10);
      let currentPending = state.pendingPayments || [];

      currentPending.push({
        id: payId,
        chatId,
        amount: parsedAmount,
        receiptBase64: receiptBase64 || undefined,
        timestamp: Date.now(),
        pendingPurchase: { isSellerDebtPayment: true } as any
      });
      db.updateState({ pendingPayments: currentPending });

      const uName = user.username ? `@${user.username}` : `همکار ${user.chatId}`;
      const notifyAdminsMsg = `🔔 <b>درخواست پرداخت بدهی همکار (ثبت شده از پورتال وب)</b>\n\n` +
        `👤 همکار: <b>${uName}</b>\n` +
        `🆔 شناسه کاربری: <code>${chatId}</code>\n` +
        `💰 مبلغ اعلامی فیش: <b>${parsedAmount.toLocaleString()}</b> تومان\n` +
        `📉 بدهی فعلی: <b>${(user.debt || 0).toLocaleString()}</b> تومان\n\n` +
        `جهت بررسی و تایید می‌توانید از پنل مدیریت استفاده نمایید.`;

      // Broadcast to admins
      if (state.adminIds && state.adminIds.length > 0) {
        state.adminIds.forEach((adminId: number) => {
          sendDirectMessage(adminId, notifyAdminsMsg, {
            inline_keyboard: [
              [
                { text: '✅ تایید و کسر از بدهی', callback_data: `approve_pay_${payId}` },
                { text: '❌ رد فیش', callback_data: `reject_pay_${payId}` }
              ]
            ]
          });
        });
      }

      res.json({
        success: true,
        message: `رسید پرداخت مبلغ ${parsedAmount.toLocaleString()} تومان با موفقیت ثبت شد و در انتظار تایید مدیریت قرار گرفت.`
      });
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message || 'خطا در ثبت پرداخت' });
    }
  });

  api.post("/seller-portal/save-prices/:chatId", (req, res) => {
    const user = resolveSeller(req.params.chatId);
    if (!user || !user.isSeller) {
      return res.status(404).json({ success: false, message: 'همکار پیدا نشد.' });
    }

    const { customDisplayPrices, showCustomPricesOnly } = req.body;
    if (customDisplayPrices !== undefined) {
      user.customDisplayPrices = customDisplayPrices;
    }
    if (showCustomPricesOnly !== undefined) {
      user.showCustomPricesOnly = !!showCustomPricesOnly;
    }
    db.saveUser(user);
    res.json({ success: true, customDisplayPrices: user.customDisplayPrices, showCustomPricesOnly: user.showCustomPricesOnly });
  });

  api.post("/seller-portal/buy/:chatId", async (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) return res.status(404).json({ success: false, message: 'همکار پیدا نشد.' });
      const chatId = user.chatId;
      const { productId, customName } = req.body;
      if (!productId) {
        return res.status(400).json({ success: false, message: 'انتخاب محصول الزامی است.' });
      }

      const purchase = await executeSellerPortalPurchase(chatId, productId, customName);

      let qrCodeDataUrl = '';
      const mainSub = purchase.subUrl || purchase.panel6SubUrl || purchase.panel5SubUrl || purchase.panel4SubUrl || purchase.mroceanSubUrl || purchase.sanaeiSubUrl || purchase.rebeccaSubUrl || '';
      if (mainSub) {
        try {
          qrCodeDataUrl = await QRCode.toDataURL(mainSub, { width: 400, margin: 2 });
        } catch (e) {}
      }

      const volStr = purchase.isPayAsYouGo ? 'نامحدود (مصرف آزاد)' : `${purchase.volumeGb || 0} گیگابایت`;
      const durStr = purchase.isPayAsYouGo ? 'نامحدود' : `${purchase.durationDays || 0} روز`;

      const { combinedText: linksAndSamples } = await formatPurchaseLinksAndConfigsHtml(purchase, { cleanLabels: true });

      let cleanMessage = `🚀 <b>سرویس اختصاصی شما آماده استفاده است</b>\n\n` +
        `👤 <b>عنوان سرویس:</b> <code>${customName || purchase.name}</code>\n` +
        `📊 <b>حجم کل:</b> ${volStr}\n` +
        `⏳ <b>مدت اعتبار:</b> ${durStr}\n\n` +
        (linksAndSamples || (purchase.subUrl ? `🔗 <b>لینک اتصال:</b>\n<code>${purchase.subUrl}</code>\n\n` : '')) +
        `⚡ <i>جهت اتصال کافیست لینک‌ها یا کانفیگ‌های فوق را کپی و در نرم‌افزار V2Ray / Mahsa / Shadowrocket / Nekobox وارد نمایید.</i>`;

      res.json({
        success: true,
        purchase,
        qrCodeDataUrl,
        cleanMessage
      });
    } catch (e: any) {
      res.status(400).json({ success: false, message: e.message || 'خطا در ثبت سفارش پورتال' });
    }
  });

  api.post("/seller-portal/buy-custom-volume/:chatId", async (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) return res.status(404).json({ success: false, message: 'همکار پیدا نشد.' });
      const chatId = user.chatId;
      const { volumeGb, durationDays, customName, panelType, categoryId } = req.body;
      const volNum = Number(volumeGb);
      if (isNaN(volNum) || volNum <= 0) {
        return res.status(400).json({ success: false, message: 'لطفاً میزان حجم معتبری به گیگابایت وارد فرمایید.' });
      }

      const purchase = await executeSellerCustomVolumePurchase({
        sellerChatId: chatId,
        volumeGb: volNum,
        durationDays: durationDays ? Number(durationDays) : 30,
        customName: customName ? String(customName).trim() : undefined,
        panelType: panelType || undefined,
        categoryId: categoryId ? String(categoryId) : undefined
      });

      let qrCodeDataUrl = '';
      const mainSub = purchase.panel6SubUrl || purchase.panel5SubUrl || purchase.panel4SubUrl || purchase.mroceanSubUrl || purchase.subUrl || purchase.sanaeiSubUrl || purchase.rebeccaSubUrl || '';
      if (mainSub) {
        try {
          qrCodeDataUrl = await QRCode.toDataURL(mainSub, { width: 400, margin: 2 });
        } catch (e) {}
      }

      const volStr = `${purchase.volumeGb || volNum} گیگابایت`;
      const durStr = `${purchase.durationDays || 30} روز`;

      const { combinedText: linksAndSamples } = await formatPurchaseLinksAndConfigsHtml(purchase, { cleanLabels: true });

      let cleanMessage = `🚀 <b>سرویس اختصاصی شما با حجم انتخابی آماده است</b>\n\n` +
        `👤 <b>عنوان سرویس:</b> <code>${customName || purchase.name}</code>\n` +
        `📊 <b>حجم کل:</b> ${volStr}\n` +
        `⏳ <b>مدت اعتبار:</b> ${durStr}\n\n` +
        (linksAndSamples || (purchase.subUrl ? `🔗 <b>لینک اتصال:</b>\n<code>${purchase.subUrl}</code>\n\n` : '')) +
        `⚡ <i>جهت اتصال کافیست لینک‌ها یا کانفیگ‌های فوق را کپی و در نرم‌افزار V2Ray / Mahsa / Shadowrocket / Nekobox وارد نمایید.</i>`;

      res.json({
        success: true,
        purchase,
        qrCodeDataUrl,
        cleanMessage,
        message: 'کانفیگ با حجم دلخواه با موفقیت ساخته شد.'
      });
    } catch (e: any) {
      res.status(400).json({ success: false, message: e.message || 'خطا در ثبت سفارش با حجم دلخواه' });
    }
  });

  api.post("/seller-portal/purchases/:chatId/:purchaseId/renew", async (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) {
        return res.status(404).json({ success: false, message: 'همکار معتبر نیست.' });
      }
      const chatId = user.chatId;

      const purchaseId = req.params.purchaseId;
      const purchases = user.purchases || [];
      const purchase = purchases.find((p: any) => 
        p.id === purchaseId || 
        p.subId === purchaseId || 
        (p.id && String(p.id).toLowerCase() === String(purchaseId).toLowerCase())
      );

      if (!purchase) {
        return res.status(404).json({ success: false, message: 'کانفیگ یافت نشد.' });
      }

      const finalPrice = Number(purchase.price || 0);
      if (!isSellerUnlimitedLimit(user)) {
        const debtLimit = user.debtLimit !== undefined && user.debtLimit > 0 ? user.debtLimit : 1000000;
        if ((user.debt || 0) + finalPrice > debtLimit) {
          return res.status(400).json({
            success: false,
            message: `سقف اعتبار شما برای تمدید این سرویس کافی نیست. (بدهی فعلی: ${(user.debt || 0).toLocaleString()} تومان / سقف: ${debtLimit.toLocaleString()} تومان)`
          });
        }
      }

      const volGb = Number(purchase.volumeGb || 0);
      const durDays = Number(purchase.durationDays || 0);

      // Call multiPanel renew
      await multiPanel.renewClient(purchase, volGb, durDays);

      user.debt = (user.debt || 0) + finalPrice;
      user.debtVolume = (user.debtVolume || 0) + volGb;
      user.totalSales = (user.totalSales || 0) + finalPrice;

      purchase.createdAt = new Date().toISOString();
      purchase.lastUsedBytes = 0;
      purchase.baseSettledBytes = 0;
      if (durDays > 0) {
        purchase.expiryDate = new Date(Date.now() + durDays * 86400000).toISOString();
      }
      purchase.disabled = false;
      purchase.comboQuotaStopped = false;
      purchase.comboQuotaStoppedAt = undefined;
      purchase.expiredAt = undefined;
      purchase.warnedData = false;
      purchase.warnedTime = false;
      purchase.perPanelUsedBytes = undefined;

      recordUserTransaction(user, {
        type: 'purchase',
        amount: finalPrice,
        direction: 'debit',
        description: `تمدید سرویس ${purchase.name} (${volGb} GB / ${durDays} روز) از پورتال وب`,
        configName: purchase.name,
        volumeGb: volGb,
        balanceAfter: user.balance,
        debtAfter: user.debt,
        createdAt: purchase.createdAt
      });

      db.saveUser(user);

      res.json({
        success: true,
        message: `سرویس «${purchase.name}» با موفقیت تمدید گردید و حجم و زمان آن مجدداً تنظیم شد.`,
        purchase,
        debt: user.debt,
        debtVolume: user.debtVolume
      });
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message || 'خطا در تمدید سرویس' });
    }
  });

  api.post("/seller-portal/purchases/:chatId/:purchaseId/toggle-enable", async (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) return res.status(404).json({ success: false, message: 'همکار معتبر نیست.' });
      const chatId = user.chatId;

      const purchaseId = req.params.purchaseId;
      const purchases = user.purchases || [];
      const purchase = purchases.find((p: any) => 
        p.id === purchaseId || 
        p.subId === purchaseId || 
        (p.id && String(p.id).toLowerCase() === String(purchaseId).toLowerCase())
      );

      if (!purchase) return res.status(404).json({ success: false, message: 'کانفیگ یافت نشد.' });

      const { enable } = req.body;
      const targetEnable = enable !== undefined ? !!enable : !!purchase.disabled;

      await multiPanel.updateClientEnable(purchase, targetEnable);
      purchase.disabled = !targetEnable;
      db.saveUser(user);

      res.json({
        success: true,
        enable: targetEnable,
        message: targetEnable ? 'کانفیگ با موفقیت در سرور فعال (متصل) شد.' : 'کانفیگ با موفقیت در سرور غیرفعال (قطع) شد.',
        purchase
      });
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message || 'خطا در تغییر وضعیت کانفیگ' });
    }
  });

  api.post("/seller-portal/purchases/:chatId/:purchaseId/rename", (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) return res.status(404).json({ success: false, message: 'همکار معتبر نیست.' });
      const chatId = user.chatId;

      const purchaseId = req.params.purchaseId;
      const purchases = user.purchases || [];
      const purchase = purchases.find((p: any) => 
        p.id === purchaseId || 
        p.subId === purchaseId || 
        (p.id && String(p.id).toLowerCase() === String(purchaseId).toLowerCase())
      );

      if (!purchase) return res.status(404).json({ success: false, message: 'کانفیگ یافت نشد.' });

      const { newName } = req.body;
      if (!newName || !newName.trim()) {
        return res.status(400).json({ success: false, message: 'نام جدید وارد نشده است.' });
      }

      purchase.name = newName.trim();
      db.saveUser(user);

      res.json({
        success: true,
        message: 'عنوان کانفیگ با موفقیت تغییر کرد.',
        purchase
      });
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message || 'خطا در تغییر نام' });
    }
  });

  api.get("/seller-portal/purchases/:chatId/:purchaseId/cancel-preview", async (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) return res.status(404).json({ success: false, message: 'همکار معتبر نیست.' });
      const chatId = user.chatId;

      const purchaseId = req.params.purchaseId;
      const purchases = user.purchases || [];
      const purchase = purchases.find((p: any) => 
        p.id === purchaseId || 
        p.subId === purchaseId || 
        (p.id && String(p.id).toLowerCase() === String(purchaseId).toLowerCase())
      );

      if (!purchase) return res.status(404).json({ success: false, message: 'کانفیگ یافت نشد.' });

      const usedBytes = await getPurchaseLiveUsedBytes(purchase);
      const ONE_GB_BYTES = 1024 * 1024 * 1024;
      const originalPrice = Number(purchase.price) || 0;
      const originalVolGb = Number(purchase.volumeGb) || 0;
      const state = db.getState();

      let ratePerGb = purchase.ratePerGb;
      if (!ratePerGb || ratePerGb <= 0) {
        if (originalVolGb > 0 && originalPrice > 0) {
          ratePerGb = Math.round(originalPrice / originalVolGb);
        } else {
          const baseRate = user.customVolumePricePerGb || state.customVolumePricePerGb || 3000;
          const discount = getSellerDiscountForProduct(user);
          ratePerGb = discount > 0 ? Math.max(1, Math.round(baseRate * (1 - discount / 100))) : baseRate;
        }
      }

      const rawUsedGb = usedBytes / ONE_GB_BYTES;
      const usedGb = Number(rawUsedGb.toFixed(2));
      const isUnderOneGb = usedBytes < ONE_GB_BYTES;

      const billedCost = isUnderOneGb ? 0 : Math.min(originalPrice > 0 ? originalPrice : Infinity, Math.round(rawUsedGb * ratePerGb));
      const refundAmount = isUnderOneGb ? originalPrice : Math.max(0, originalPrice - billedCost);

      res.json({
        success: true,
        usedBytes,
        usedGb,
        isUnderOneGb,
        originalPrice,
        ratePerGb,
        billedCost,
        refundAmount
      });
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message || 'خطا در پیش‌نمایش ابطال' });
    }
  });

  api.delete("/seller-portal/purchases/:chatId/:purchaseId", async (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) return res.status(404).json({ success: false, message: 'همکار معتبر نیست.' });
      const chatId = user.chatId;
      const purchaseId = req.params.purchaseId;
      const result = await cancelSellerPurchase(chatId, purchaseId);
      res.json(result);
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message || 'خطا در توقف و ابطال کانفیگ' });
    }
  });

  api.post("/seller-portal/purchases/:chatId/:purchaseId/cancel", async (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) return res.status(404).json({ success: false, message: 'همکار معتبر نیست.' });
      const chatId = user.chatId;
      const purchaseId = req.params.purchaseId;
      const result = await cancelSellerPurchase(chatId, purchaseId);
      res.json(result);
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message || 'خطا در توقف و ابطال کانفیگ' });
    }
  });

  api.post("/seller-portal/free-test/:chatId", async (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) return res.status(404).json({ success: false, message: 'همکار معتبر نیست.' });

      const state = db.getState();
      if (state.freeTestEnabled === false) {
        return res.status(400).json({ success: false, message: 'سرویس تست رایگان توسط مدیر غیرفعال است.' });
      }

      const sellerQuota = getUserTestQuotaInfo(user, state);
      if (sellerQuota.blocked) {
        return res.status(403).json({ success: false, message: 'دسترسی دریافت اکانت تست رایگان برای حساب شما توسط مدیریت غیرفعال شده است.' });
      }
      if (!sellerQuota.canTake) {
        return res.status(403).json({
          success: false,
          message: `سقف مجاز دریافت تست رایگان شما (${sellerQuota.used} از ${sellerQuota.limit} عدد) تکمیل شده است.`
        });
      }

      const { customName, optionId } = req.body;
      const options = getEffectiveFreeTestOptions(state);
      const selectedOption = (optionId ? options.find(o => o.id === String(optionId)) : null) || options[0];

      const volGb = selectedOption.volumeGb;
      const durDays = selectedOption.durationDays;
      const testInboundIds = (selectedOption.inboundIds && selectedOption.inboundIds.length > 0)
        ? selectedOption.inboundIds
        : (state.freeTestInboundId ? [state.freeTestInboundId] : undefined);

      const panelType = selectedOption.panelType || 'sanaei';
      const cleanCustom = String(customName || `test_${Date.now().toString().slice(-4)}`).trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
      const optionTitle = selectedOption.isDefaultFallback
        ? `تست رایگان (${volGb}GB - ${durDays} روز)`
        : `تست ${selectedOption.name} (${volGb}GB - ${durDays} روز)`;

      const clientResult = await multiPanel.createClientConfig({
        user,
        product: {
          name: optionTitle,
          volumeGb: volGb,
          durationDays: durDays,
          panelType,
          inboundIds: testInboundIds,
          rebeccaInboundTags: selectedOption.rebeccaInboundTags,
          panel4InboundIds: selectedOption.panel4InboundIds,
          panel5InboundIds: selectedOption.panel5InboundIds,
          panel6InboundIds: selectedOption.panel6InboundIds,
          limitIp: 1
        },
        customName: cleanCustom
      });

      const newPurchase: any = {
        id: clientResult.clientEmail,
        name: optionTitle,
        price: 0,
        subId: clientResult.subId,
        subUrl: clientResult.subUrl,
        unifiedSubToken: clientResult.unifiedSubToken,
        unifiedSubUrl: clientResult.unifiedSubUrl,
        comboSubMode: clientResult.comboSubMode,
        sanaeiSubUrl: clientResult.sanaeiSubUrl,
        rebeccaSubUrl: clientResult.rebeccaSubUrl,
        mroceanSubUrl: clientResult.mroceanSubUrl,
        mroceanPortalUrl: clientResult.mroceanPortalUrl,
        panel4SubUrl: clientResult.panel4SubUrl,
        panel4Details: clientResult.panel4Details,
        panel5SubUrl: clientResult.panel5SubUrl,
        panel5Details: clientResult.panel5Details,
        panel6SubUrl: clientResult.panel6SubUrl,
        panel6Details: clientResult.panel6Details,
        panelUsernames: clientResult.panelUsernames,
        panelType: clientResult.panelType,
        volumeGb: volGb,
        durationDays: durDays,
        createdAt: new Date().toISOString()
      };

      user.purchases = user.purchases || [];
      user.purchases.push(newPurchase);
      incrementUserTestCount(user, state);
      db.saveUser(user);

      let qrCodeDataUrl = '';
      const mainSub = newPurchase.subUrl || newPurchase.sanaeiSubUrl || newPurchase.rebeccaSubUrl || newPurchase.mroceanSubUrl || newPurchase.panel4SubUrl || newPurchase.panel5SubUrl || newPurchase.panel6SubUrl || '';
      if (mainSub) {
        try {
          qrCodeDataUrl = await QRCode.toDataURL(mainSub, { width: 400, margin: 2 });
        } catch (e) {}
      }

      const { combinedText: linksAndSamples } = await formatPurchaseLinksAndConfigsHtml(newPurchase, { cleanLabels: true });

      let cleanMessage = `🎁 <b>اکانت تست رایگان آماده استفاده است</b>\n\n` +
        `👤 <b>عنوان:</b> <code>${customName || newPurchase.name}</code>\n` +
        `🗂️ <b>گروه / سرور:</b> ${selectedOption.name} (${formatPanelsLabel(panelType)})\n` +
        `📊 <b>حجم تست:</b> ${volGb} گیگابایت\n` +
        `⏳ <b>مدت اعتبار:</b> ${durDays} روز\n\n` +
        (linksAndSamples || (newPurchase.subUrl ? `🔗 <b>لینک اتصال:</b>\n<code>${newPurchase.subUrl}</code>\n\n` : '')) +
        `⚡ <i>جهت اتصال لینک‌ها یا کانفیگ‌های فوق را در نرم‌افزار وارد نمایید.</i>`;

      const updatedQuota = getUserTestQuotaInfo(user, state);
      res.json({
        success: true,
        message: 'اکانت تست رایگان با موفقیت صادر شد.',
        purchase: newPurchase,
        qrCodeDataUrl,
        cleanMessage,
        freeTestQuota: updatedQuota
      });
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message || 'خطا در ایجاد اکانت تست' });
    }
  });

  api.post("/seller-portal/regenerate-api-key/:chatId", (req, res) => {
    const user = resolveSeller(req.params.chatId);
    if (!user || !user.isSeller) {
      return res.status(404).json({ success: false, message: 'همکار پیدا نشد.' });
    }
    user.apiKey = generateSellerApiKey(user.chatId);
    user.apiEnabled = true;
    db.saveUser(user);
    res.json({ success: true, apiKey: user.apiKey, apiEnabled: user.apiEnabled });
  });

  // ============================================================================
  // WHITE-LABEL RESELLER TELEGRAM BOT ENDPOINTS (مدیریت ربات اختصاصی همکار)
  // ============================================================================

  api.get("/seller-portal/bot-config/:chatId", (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) {
        return res.status(404).json({ success: false, message: 'حساب همکار معتبر نیست.' });
      }
      const chatId = user.chatId;

      const status = resellerBotManager.getBotStatus(chatId);
      const state = db.getState();
      const allCategories = state.categories || [];
      const activeCategories = allCategories.filter((c: any) => c && !c.disabled);
      const hasCategories = allCategories.length > 0;
      const activeCategoryKeys = new Set(
        activeCategories.flatMap((c: any) => [
          String(c.id).trim().toLowerCase(),
          String(c.name).trim().toLowerCase()
        ])
      );
      const products = (state.products || [])
        .filter(p => {
          if (!p || p.disabled) return false;
          if (p.categoryId) {
            return activeCategoryKeys.has(String(p.categoryId).trim().toLowerCase());
          }
          return !hasCategories;
        })
        .map(p => {
          const wholesalePrice = Math.max(0, Math.round(p.price * (1 - getSellerDiscountForProduct(user, p) / 100)));
          const retailPrice = user.sellerBot?.customRetailPrices?.[p.id] !== undefined
            ? user.sellerBot.customRetailPrices[p.id]
            : (user.customDisplayPrices?.[p.id] !== undefined ? user.customDisplayPrices[p.id] : p.price);
          return {
            id: p.id,
            name: p.name,
            volumeGb: p.volumeGb,
            durationDays: p.durationDays,
            wholesalePrice,
            retailPrice,
            profit: Math.max(0, retailPrice - wholesalePrice)
          };
        });

      const sellerCvolDiscount = getSellerDiscountForProduct(user);
      const enabledCvolPanels = getEnabledCustomVolumePanels(state, user, sellerCvolDiscount);
      const defaultCvolKey = getCustomVolumeDefaultPanelKey(state);
      const defaultCvolPricing = resolveCustomVolumePanelPricing(state, user, sellerCvolDiscount, defaultCvolKey);
      const wholesaleVolGbPrice = defaultCvolPricing.finalRatePerGb;
      const retailVolGbPrice = user.sellerBot?.customVolumeRetailPricePerGb !== undefined && user.sellerBot.customVolumeRetailPricePerGb > 0
        ? user.sellerBot.customVolumeRetailPricePerGb
        : Math.round(wholesaleVolGbPrice * 1.3);

      const perPanelCustomVolume = enabledCvolPanels.map(p => {
        const savedRetail = user.sellerBot?.customVolumePanelRetailPrices?.[p.id];
        const retailRate = savedRetail !== undefined && Number(savedRetail) > 0
          ? Math.round(Number(savedRetail))
          : (user.sellerBot?.customVolumeRetailPricePerGb && user.sellerBot.customVolumeRetailPricePerGb >= p.finalPricePerGb
              ? Math.round(Number(user.sellerBot.customVolumeRetailPricePerGb))
              : Math.max(p.basePricePerGb, Math.round(p.finalPricePerGb * 1.25)));
        return {
          id: p.id,
          name: p.name,
          shortName: p.shortName,
          emoji: p.emoji,
          basePricePerGb: p.basePricePerGb,
          wholesalePricePerGb: p.finalPricePerGb,
          retailPricePerGb: retailRate,
          profitPerGb: Math.max(0, retailRate - p.finalPricePerGb)
        };
      });

      const rawSavedBotName = (user.sellerBot?.botName || '').trim();
      const isSellerIdentityName =
        !rawSavedBotName ||
        rawSavedBotName === user.username ||
        rawSavedBotName === `@${user.username}` ||
        rawSavedBotName === user.name ||
        rawSavedBotName === user.portalUsername ||
        rawSavedBotName === String(chatId) ||
        rawSavedBotName === `Seller_${chatId}` ||
        rawSavedBotName === `فروشگاه ${chatId}`;
      const cleanBotName = isSellerIdentityName ? (user.sellerBot?.botFirstName || '') : rawSavedBotName;

      const buildMergedBuyers = () => {
        const map = new Map<number, any>();
        for (const b of user.sellerBot?.buyers || []) {
          const cid = Number(b.chatId);
          if (!cid || isNaN(cid)) continue;
          map.set(cid, {
            ...b,
            chatId: cid,
            balance: Number(b.balance) || 0,
            ordersCount: 0,
            approvedServicesCount: 0,
            totalSpentToman: 0,
            lastOrderAt: b.joinedAt || ''
          });
        }
        for (const o of user.sellerBot?.orders || []) {
          const cid = Number(o.buyerChatId);
          if (!cid || isNaN(cid)) continue;
          let entry = map.get(cid);
          if (!entry) {
            entry = {
              chatId: cid,
              name: o.buyerName || 'کاربر',
              username: o.buyerUsername || '',
              balance: 0,
              joinedAt: o.createdAt || '',
              ordersCount: 0,
              approvedServicesCount: 0,
              totalSpentToman: 0,
              lastOrderAt: o.createdAt || ''
            };
            map.set(cid, entry);
          } else {
            if ((!entry.name || entry.name === 'کاربر') && o.buyerName) entry.name = o.buyerName;
            if (!entry.username && o.buyerUsername) entry.username = o.buyerUsername;
          }
          entry.ordersCount += 1;
          if (o.status === 'approved') {
            if (o.type !== 'deposit') entry.approvedServicesCount += 1;
            entry.totalSpentToman += Number(o.retailPrice) || 0;
          }
          if (o.createdAt && (!entry.lastOrderAt || new Date(o.createdAt).getTime() > new Date(entry.lastOrderAt).getTime())) {
            entry.lastOrderAt = o.createdAt;
          }
        }
        return Array.from(map.values()).sort((a, b) => {
          const ta = a.lastOrderAt ? new Date(a.lastOrderAt).getTime() : 0;
          const tb = b.lastOrderAt ? new Date(b.lastOrderAt).getTime() : 0;
          return tb - ta;
        });
      };

      const mergedBuyers = buildMergedBuyers();
      const sortedOrders = [...(user.sellerBot?.orders || [])].sort(
        (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
      );

      const availableFreeTestOptions = getEffectiveFreeTestOptions(state).map(opt => ({
        id: opt.id,
        name: opt.name,
        categoryId: opt.categoryId,
        categoryName: opt.categoryName,
        panelType: opt.panelType,
        panelLabel: opt.panelLabel,
        volumeGb: opt.volumeGb,
        durationDays: opt.durationDays
      }));
      const sellerFreeTestQuota = getUserTestQuotaInfo(user, state);
      const botFreeTestUsed = getSellerBotFreeTestUsage(user);

      res.json({
        success: true,
        sellerBot: user.sellerBot
          ? {
              ...user.sellerBot,
              botName: cleanBotName,
              customVolumePanelRetailPrices: user.sellerBot.customVolumePanelRetailPrices || {},
              freeTestMaxPerBuyer: user.sellerBot.freeTestMaxPerBuyer !== undefined ? user.sellerBot.freeTestMaxPerBuyer : 1,
              freeTestTotalLimit: user.sellerBot.freeTestTotalLimit !== undefined ? user.sellerBot.freeTestTotalLimit : 0,
              freeTestAllowedOptionIds: Array.isArray(user.sellerBot.freeTestAllowedOptionIds) ? user.sellerBot.freeTestAllowedOptionIds : [],
              orders: sortedOrders,
              buyers: mergedBuyers
            }
          : {
              enabled: false,
              botToken: '',
              botName: '',
              adminChatId: chatId,
              welcomeMessage: '',
              supportUsername: user.username || '',
              channelUsername: '',
              forceJoinEnabled: false,
              forceJoinChannels: [],
              cardNumber: '',
              cardHolder: '',
              autoDeliverAfterPayment: false,
              customVolumePanelRetailPrices: {},
              freeTestEnabled: true,
              freeTestMaxPerBuyer: 1,
              freeTestTotalLimit: 0,
              freeTestAllowedOptionIds: [],
              orders: [],
              buyers: []
            },
        status,
        products,
        availableFreeTestOptions,
        sellerFreeTestQuota,
        botFreeTestUsed,
        customVolume: {
          wholesalePricePerGb: wholesaleVolGbPrice,
          retailPricePerGb: retailVolGbPrice,
          profitPerGb: Math.max(0, retailVolGbPrice - wholesaleVolGbPrice),
          panels: perPanelCustomVolume
        }
      });
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message });
    }
  });

  api.post("/seller-portal/bot-config/:chatId", async (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) {
        return res.status(404).json({ success: false, message: 'حساب همکار معتبر نیست.' });
      }
      const chatId = user.chatId;

      const {
        enabled,
        botToken,
        botName,
        adminChatId,
        logoUrl,
        welcomeMessage,
        supportUsername,
        channelUsername,
        forceJoinEnabled,
        forceJoinChannels,
        cardNumber,
        cardHolder,
        autoDeliverAfterPayment,
        customRetailPrices,
        customVolumeRetailPricePerGb,
        customVolumePanelRetailPrices,
        freeTestEnabled,
        freeTestVolumeGb,
        freeTestDurationDays,
        freeTestMaxPerBuyer,
        freeTestTotalLimit,
        freeTestAllowedOptionIds,
        referralRewardToman,
        coupons
      } = req.body;

      const currentBot = user.sellerBot || ({} as any);
      const sanitizedPanelRetailPrices: Partial<Record<CustomVolumePanelKey, number>> = {
        ...(currentBot.customVolumePanelRetailPrices || {})
      };
      if (customVolumePanelRetailPrices && typeof customVolumePanelRetailPrices === 'object') {
        for (const k of CUSTOM_VOLUME_PANEL_KEYS) {
          if (customVolumePanelRetailPrices[k] !== undefined) {
            const num = Number(customVolumePanelRetailPrices[k]);
            if (Number.isFinite(num) && num > 0) {
              sanitizedPanelRetailPrices[k] = Math.round(num);
            } else {
              delete sanitizedPanelRetailPrices[k];
            }
          }
        }
      }
      const incomingBotName = botName !== undefined ? String(botName).trim() : (currentBot.botName || '');
      const isIncomingSellerIdentity =
        incomingBotName === user.username ||
        incomingBotName === `@${user.username}` ||
        incomingBotName === user.portalUsername ||
        incomingBotName === String(chatId) ||
        incomingBotName === `Seller_${chatId}` ||
        incomingBotName === `فروشگاه ${chatId}`;

      user.sellerBot = {
        ...currentBot,
        enabled: enabled !== undefined ? !!enabled : !!currentBot.enabled,
        botToken: botToken !== undefined ? String(botToken).trim() : (currentBot.botToken || ''),
        botName: isIncomingSellerIdentity ? (currentBot.botFirstName || '') : incomingBotName,
        adminChatId: adminChatId !== undefined ? (String(adminChatId).trim() ? (isNaN(Number(adminChatId)) ? String(adminChatId).trim() : Number(adminChatId)) : user.chatId) : (currentBot.adminChatId || user.chatId),
        logoUrl: logoUrl !== undefined ? String(logoUrl).trim() : currentBot.logoUrl,
        welcomeMessage: welcomeMessage !== undefined ? String(welcomeMessage) : currentBot.welcomeMessage,
        supportUsername: supportUsername !== undefined ? String(supportUsername).trim() : currentBot.supportUsername,
        channelUsername: channelUsername !== undefined ? String(channelUsername).trim() : currentBot.channelUsername,
        forceJoinEnabled: forceJoinEnabled !== undefined ? !!forceJoinEnabled : !!currentBot.forceJoinEnabled,
        forceJoinChannels: Array.isArray(forceJoinChannels) ? forceJoinChannels : (currentBot.forceJoinChannels || []),
        cardNumber: cardNumber !== undefined ? String(cardNumber).trim() : currentBot.cardNumber,
        cardHolder: cardHolder !== undefined ? String(cardHolder).trim() : currentBot.cardHolder,
        autoDeliverAfterPayment: autoDeliverAfterPayment !== undefined ? !!autoDeliverAfterPayment : !!currentBot.autoDeliverAfterPayment,
        customRetailPrices: customRetailPrices || currentBot.customRetailPrices || {},
        customVolumeRetailPricePerGb: customVolumeRetailPricePerGb !== undefined ? Number(customVolumeRetailPricePerGb) : currentBot.customVolumeRetailPricePerGb,
        customVolumePanelRetailPrices: sanitizedPanelRetailPrices,
        freeTestEnabled: freeTestEnabled !== undefined ? !!freeTestEnabled : currentBot.freeTestEnabled !== false,
        freeTestVolumeGb: freeTestVolumeGb ? Number(freeTestVolumeGb) : currentBot.freeTestVolumeGb,
        freeTestDurationDays: freeTestDurationDays ? Number(freeTestDurationDays) : currentBot.freeTestDurationDays,
        freeTestMaxPerBuyer:
          freeTestMaxPerBuyer !== undefined && freeTestMaxPerBuyer !== ''
            ? Math.max(-1, Math.floor(Number(freeTestMaxPerBuyer) || 0))
            : (currentBot.freeTestMaxPerBuyer !== undefined ? currentBot.freeTestMaxPerBuyer : 1),
        freeTestTotalLimit:
          freeTestTotalLimit !== undefined && freeTestTotalLimit !== ''
            ? Math.max(-1, Math.floor(Number(freeTestTotalLimit) || 0))
            : (currentBot.freeTestTotalLimit !== undefined ? currentBot.freeTestTotalLimit : 0),
        freeTestAllowedOptionIds: Array.isArray(freeTestAllowedOptionIds)
          ? freeTestAllowedOptionIds.map((id: any) => String(id)).filter(Boolean)
          : (Array.isArray(currentBot.freeTestAllowedOptionIds) ? currentBot.freeTestAllowedOptionIds : []),
        referralRewardToman: referralRewardToman !== undefined ? Math.max(0, Number(referralRewardToman) || 0) : (currentBot.referralRewardToman || 0),
        coupons: Array.isArray(coupons) ? coupons : (currentBot.coupons || []),
        orders: currentBot.orders || [],
        buyers: currentBot.buyers || [],
        totalRevenueToman: currentBot.totalRevenueToman || 0,
        totalWholesaleCostToman: currentBot.totalWholesaleCostToman || 0,
        totalProfitToman: currentBot.totalProfitToman || 0
      };

      db.saveUser(user);
      db.saveImmediate();

      let botStartResult: any = { success: true, message: 'تنظیمات ربات اختصاصی با موفقیت ذخیره شد.' };
      if (user.sellerBot.enabled && user.sellerBot.botToken) {
        botStartResult = await resellerBotManager.startResellerBot(chatId);
        if (!botStartResult.success) {
          user.sellerBot.enabled = false;
          db.saveUser(user);
          db.saveImmediate();
        }
      } else {
        await resellerBotManager.stopResellerBot(chatId);
        if (user.sellerBot.enabled && !user.sellerBot.botToken) {
          user.sellerBot.enabled = false;
          db.saveUser(user);
          db.saveImmediate();
          botStartResult = {
            success: false,
            message: 'لطفاً ابتدا توکن ربات تلگرام (Bot Token دریافتی از @BotFather) را در کادر مربوطه وارد نمایید.'
          };
        }
      }

      const status = resellerBotManager.getBotStatus(chatId);
      res.json({
        success: botStartResult.success !== false,
        message: botStartResult.message || 'تنظیمات ربات اختصاصی با موفقیت ذخیره شد.',
        botUsername: user.sellerBot.botUsername,
        status,
        sellerBot: user.sellerBot
      });
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message || 'خطا در ذخیره تنظیمات ربات' });
    }
  });

  // Dedicated endpoints for Reseller Bot Discount & Gift Coupon Management
  api.post("/seller-portal/coupons/:chatId", (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) return res.status(404).json({ success: false, message: 'حساب همکار معتبر نیست.' });
      
      const { code, discountPercent, giftAmount, maxUsage } = req.body;
      const cleanCode = String(code || '').trim().replace(/\s+/g, '').toUpperCase();
      if (!cleanCode) {
        return res.status(400).json({ success: false, message: 'لطفاً نام کد تخفیف را وارد نمایید.' });
      }

      const discPct = discountPercent !== undefined ? Number(discountPercent) : 0;
      const giftVal = giftAmount !== undefined ? Number(giftAmount) : 0;
      const maxUse = maxUsage !== undefined && Number(maxUsage) > 0 ? Number(maxUsage) : 100;

      if (discPct <= 0 && giftVal <= 0) {
        return res.status(400).json({ success: false, message: 'باید حداقل درصد تخفیف (۱ تا ۱۰۰) یا مبلغ هدیه تعیین شود.' });
      }
      if (discPct > 100) {
        return res.status(400).json({ success: false, message: 'درصد تخفیف نمی‌تواند بیش از ۱۰۰٪ باشد.' });
      }

      if (!user.sellerBot) {
        user.sellerBot = { enabled: false, botToken: '' } as any;
      }
      if (!Array.isArray(user.sellerBot.coupons)) {
        user.sellerBot.coupons = [];
      }

      // Remove previous code with same name if exists
      user.sellerBot.coupons = user.sellerBot.coupons.filter(c => c.code.toUpperCase() !== cleanCode);
      user.sellerBot.coupons.push({
        code: cleanCode,
        discountPercent: discPct > 0 ? discPct : 0,
        giftAmount: giftVal > 0 ? giftVal : 0,
        maxUsage: maxUse,
        usedCount: 0,
        usedBy: {}
      });

      db.saveUser(user);
      db.saveImmediate();

      res.json({
        success: true,
        message: discPct > 0 
          ? `کد تخفیف ${cleanCode} با ${discPct}% تخفیف روی قیمت فروش به مشتری با موفقیت ذخیره شد.`
          : `کد هدیه ${cleanCode} به مبلغ ${giftVal.toLocaleString()} تومان با موفقیت ذخیره شد.`,
        coupons: user.sellerBot.coupons
      });
    } catch (e: any) {
      res.status(500).json({ success: false, message: 'خطا در ثبت کد تخفیف: ' + (e.message || String(e)) });
    }
  });

  api.delete("/seller-portal/coupons/:chatId/:code", (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) return res.status(404).json({ success: false, message: 'حساب همکار معتبر نیست.' });
      
      const targetCode = String(req.params.code || '').trim().toUpperCase();
      if (!user.sellerBot || !Array.isArray(user.sellerBot.coupons)) {
        return res.json({ success: true, coupons: [] });
      }

      user.sellerBot.coupons = user.sellerBot.coupons.filter(c => c.code.toUpperCase() !== targetCode);
      db.saveUser(user);
      db.saveImmediate();

      res.json({
        success: true,
        message: `کد تخفیف ${targetCode} با موفقیت حذف گردید.`,
        coupons: user.sellerBot.coupons
      });
    } catch (e: any) {
      res.status(500).json({ success: false, message: 'خطا در حذف کد: ' + (e.message || String(e)) });
    }
  });

  api.post("/seller-portal/bot-order-action/:chatId", async (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) return res.status(404).json({ success: false, message: 'همکار معتبر نیست.' });
      const chatId = user.chatId;
      const { orderId, action, reason } = req.body;
      if (!orderId || !action) {
        return res.status(400).json({ success: false, message: 'شناسه سفارش و نوع عملیات الزامی است.' });
      }

      if (action === 'approve') {
        const result = await resellerBotManager.fulfillResellerOrder(chatId, orderId);
        return res.json(result);
      } else if (action === 'reject') {
        const result = await resellerBotManager.rejectResellerOrder(chatId, orderId, reason);
        return res.json(result);
      } else {
        return res.status(400).json({ success: false, message: 'عملیات نامعتبر است.' });
      }
    } catch (e: any) {
      res.status(500).json({ success: false, message: e.message });
    }
  });

  api.get("/seller-portal/bot-buyer-lookup/:chatId/:buyerChatId", (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) {
        return res.status(404).json({ success: false, message: 'حساب همکار معتبر نیست.' });
      }
      const rawQuery = String(req.params.buyerChatId || '')
        .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
        .trim();

      let buyerChatId = 0;
      if (/^\d+$/.test(rawQuery)) {
        buyerChatId = Number(rawQuery);
      } else if (rawQuery) {
        const handle = rawQuery.replace(/^@/, '').trim().toLowerCase();
        const foundBuyer = (user.sellerBot?.buyers || []).find(
          (b: any) => String(b.username || '').replace(/^@/, '').trim().toLowerCase() === handle
        );
        if (foundBuyer?.chatId) {
          buyerChatId = Number(foundBuyer.chatId);
        } else {
          const foundOrder = (user.sellerBot?.orders || []).find(
            (o: any) => String(o.buyerUsername || '').replace(/^@/, '').trim().toLowerCase() === handle
          );
          if (foundOrder?.buyerChatId) {
            buyerChatId = Number(foundOrder.buyerChatId);
          }
        }
      }

      if (!buyerChatId || isNaN(buyerChatId) || buyerChatId <= 0) {
        return res.status(400).json({ success: false, message: 'مشتری با این آیدی عددی یا یوزرنیم یافت نشد.' });
      }

      const botOrders = (user.sellerBot?.orders || [])
        .filter(o => Number(o.buyerChatId) === buyerChatId)
        .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

      const existingBuyer = (user.sellerBot?.buyers || []).find(b => Number(b.chatId) === buyerChatId);

      const linkedPurchaseIds = new Set(botOrders.map(o => o.deliveredPurchaseId).filter(Boolean));
      const linkedSubUrls = new Set(botOrders.map(o => o.deliveredSubUrl).filter(Boolean));
      const matchedPurchases = (user.purchases || [])
        .filter((p: any) => {
          if (!p || p.isDeleted) return false;
          if (linkedPurchaseIds.has(p.id)) return false;
          const pSub = p.subUrl || p.mroceanSubUrl || p.sanaeiSubUrl || p.rebeccaSubUrl || p.panel4SubUrl || p.panel5SubUrl || p.panel6SubUrl;
          if (pSub && linkedSubUrls.has(pSub)) return false;
          const hay = `${p.customName || ''} ${p.name || ''} ${p.id || ''}`;
          return hay.includes(String(buyerChatId));
        })
        .sort((a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

      const totalSpentToman = botOrders
        .filter(o => o.status === 'approved')
        .reduce((acc, o) => acc + (Number(o.retailPrice) || 0), 0);
      const approvedServicesCount =
        botOrders.filter(o => o.status === 'approved' && o.type !== 'deposit').length + matchedPurchases.length;

      res.json({
        success: true,
        buyer: {
          chatId: buyerChatId,
          name: existingBuyer?.name || botOrders.find(o => o.buyerName)?.buyerName || 'کاربر',
          username: existingBuyer?.username || botOrders.find(o => o.buyerUsername)?.buyerUsername || '',
          balance: Number(existingBuyer?.balance) || 0,
          joinedAt: existingBuyer?.joinedAt || botOrders[botOrders.length - 1]?.createdAt || '',
          inBuyersList: !!existingBuyer,
          referralCount: existingBuyer?.referralCount || 0,
          referralEarnings: existingBuyer?.referralEarnings || 0
        },
        orders: botOrders,
        matchedPurchases,
        summary: {
          totalOrdersCount: botOrders.length + matchedPurchases.length,
          approvedServicesCount,
          totalSpentToman
        }
      });
    } catch (e: any) {
      res.status(500).json({ success: false, message: 'خطا در استعلام پرونده مشتری: ' + (e.message || String(e)) });
    }
  });

  api.post("/seller-portal/bot-buyer-charge/:chatId", async (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) {
        return res.status(404).json({ success: false, message: 'حساب همکار معتبر نیست.' });
      }
      const rawBuyerId = String(req.body?.buyerChatId ?? '')
        .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[^0-9]/g, '');
      const buyerChatId = Number(rawBuyerId);
      const rawAmount = String(req.body?.amount ?? '')
        .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[^0-9]/g, '');
      const amount = Number(rawAmount);
      const mode: 'add' | 'sub' = req.body?.mode === 'sub' ? 'sub' : 'add';

      const result = await resellerBotManager.chargeBuyerWallet(user.chatId, buyerChatId, amount, mode);
      if (!result.success) {
        return res.status(400).json(result);
      }

      const freshUser = db.getUser(user.chatId);
      return res.json({
        success: true,
        message: result.message,
        buyer: result.buyer,
        buyers: freshUser?.sellerBot?.buyers || []
      });
    } catch (e: any) {
      res.status(500).json({ success: false, message: 'خطا در شارژ موجودی مشتری: ' + (e.message || String(e)) });
    }
  });

  api.post("/seller-portal/bot-buyers-charge-all/:chatId", async (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) {
        return res.status(404).json({ success: false, message: 'حساب همکار معتبر نیست.' });
      }
      const rawAmount = String(req.body?.amount ?? '')
        .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
        .replace(/[^0-9]/g, '');
      const amount = Number(rawAmount);
      const mode: 'add' | 'sub' = req.body?.mode === 'sub' ? 'sub' : 'add';
      const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';

      const result = await resellerBotManager.chargeAllBuyersWallet(user.chatId, amount, mode, note);
      if (!result.success) {
        return res.status(400).json(result);
      }

      const freshUser = db.getUser(user.chatId);
      return res.json({
        success: true,
        message: result.message,
        count: result.count,
        notifiedCount: result.notifiedCount,
        failedNotifyCount: result.failedNotifyCount,
        buyers: freshUser?.sellerBot?.buyers || []
      });
    } catch (e: any) {
      res.status(500).json({ success: false, message: 'خطا در شارژ همگانی کاربران: ' + (e.message || String(e)) });
    }
  });

  api.post("/seller-portal/bot-buyer-message/:chatId", async (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) {
        return res.status(404).json({ success: false, message: 'حساب همکار معتبر نیست.' });
      }
      const rawBuyerId = String(req.body?.buyerChatId ?? '')
        .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
        .trim();

      let buyerChatId = 0;
      if (/^\d+$/.test(rawBuyerId)) {
        buyerChatId = Number(rawBuyerId);
      } else if (rawBuyerId) {
        const handle = rawBuyerId.replace(/^@/, '').trim().toLowerCase();
        const foundBuyer = (user.sellerBot?.buyers || []).find(
          (b: any) => String(b.username || '').replace(/^@/, '').trim().toLowerCase() === handle
        );
        if (foundBuyer?.chatId) {
          buyerChatId = Number(foundBuyer.chatId);
        } else {
          const foundOrder = (user.sellerBot?.orders || []).find(
            (o: any) => String(o.buyerUsername || '').replace(/^@/, '').trim().toLowerCase() === handle
          );
          if (foundOrder?.buyerChatId) {
            buyerChatId = Number(foundOrder.buyerChatId);
          }
        }
      }

      const messageText = String(req.body?.message ?? '').trim();
      if (!buyerChatId || isNaN(buyerChatId) || buyerChatId <= 0) {
        return res.status(400).json({ success: false, message: 'آیدی عددی یا یوزرنیم مشتری نامعتبر است یا در ربات یافت نشد.' });
      }
      if (!messageText) {
        return res.status(400).json({ success: false, message: 'متن پیام نمی‌تواند خالی باشد.' });
      }

      const result = await resellerBotManager.sendDirectMessageToBuyer(user.chatId, buyerChatId, messageText);
      if (!result.success) {
        return res.status(400).json(result);
      }
      return res.json(result);
    } catch (e: any) {
      res.status(500).json({ success: false, message: 'خطا در ارسال پیام به مشتری: ' + (e.message || String(e)) });
    }
  });

  api.post("/seller-portal/bot-broadcast/:chatId", async (req, res) => {
    try {
      const user = resolveSeller(req.params.chatId);
      if (!user || !user.isSeller) {
        return res.status(404).json({ success: false, message: 'حساب همکار معتبر نیست.' });
      }
      const messageText = String(req.body?.message ?? '').trim();
      if (!messageText) {
        return res.status(400).json({ success: false, message: 'متن پیام همگانی نمی‌تواند خالی باشد.' });
      }

      const result = await resellerBotManager.sendBroadcastToBuyers(user.chatId, messageText);
      if (!result.success) {
        return res.status(400).json(result);
      }
      return res.json(result);
    } catch (e: any) {
      res.status(500).json({ success: false, message: 'خطا در ارسال پیام همگانی: ' + (e.message || String(e)) });
    }
  });

  // ============================================================================
  // EXTERNAL RESELLER / PROVIDER BOT API (وب‌سرویس ارائه‌دهنده همکار برای اتصال ربات فروشگاهی)
  // Supports:
  //   - /api/v1/reseller/*  and  /api/provider/*
  //   - /api/v1/reseller/key/:apiKey/*  and  /api/provider/key/:apiKey/*
  //   - Single-endpoint action queries (?action=products, ?action=buy, ?action=balance, etc.)
  //   - Returns ALL products in a SINGLE request with full details:
  //     price (قیمت), description (توضیحات), name (نام محصول), category / category_name (نام دسته‌بندی)
  // ============================================================================

  const extractResellerApiKey = (req: express.Request): string => {
    // 1. Route params
    const paramKey = (req.params as any)?.apiKey || (req.params as any)?.key || (req.params as any)?.token;
    if (paramKey) return String(paramKey).trim().replace(/^['"]|['"]$/g, '');

    // 2. Custom & standard headers (case-insensitive in Express, but check common aliases)
    const headers = req.headers || {};
    const headerCandidates = [
      headers['x-api-key'],
      headers['apikey'],
      headers['api-key'],
      headers['token'],
      headers['Token' as any],
      headers['x-token'],
      headers['auth-token'],
      headers['api_token'],
      headers['api_key'],
      headers['key'],
      headers['secret'],
      headers['auth'],
      headers['reseller_token'],
      headers['reseller-token'],
      headers['reseller_key'],
      headers['reseller-key']
    ];
    for (const h of headerCandidates) {
      if (h && typeof h === 'string' && h.trim()) {
        return h.trim().replace(/^['"]|['"]$/g, '');
      }
    }

    // 3. Authorization header variations
    const authHeader = headers['authorization'];
    if (authHeader && typeof authHeader === 'string') {
      const trimmed = authHeader.trim();
      const lower = trimmed.toLowerCase();
      if (lower.startsWith('bearer ')) {
        return trimmed.slice(7).trim().replace(/^['"]|['"]$/g, '');
      }
      if (lower.startsWith('apikey ') || lower.startsWith('api-key ')) {
        return trimmed.slice(lower.indexOf(' ') + 1).trim().replace(/^['"]|['"]$/g, '');
      }
      if (lower.startsWith('token ')) {
        return trimmed.slice(6).trim().replace(/^['"]|['"]$/g, '');
      }
      if (!lower.startsWith('basic ')) {
        return trimmed.replace(/^['"]|['"]$/g, '');
      }
    }

    // 4. Query params
    const q = (req.query || {}) as any;
    const queryCandidate =
      q?.apiKey || q?.api_key || q?.key || q?.token || q?.apiToken || q?.api_token ||
      q?.code || q?.auth || q?.secret || q?.password;
    if (queryCandidate) return String(queryCandidate).trim().replace(/^['"]|['"]$/g, '');

    // 5. Body params (JSON or urlencoded)
    const b = (req.body || {}) as any;
    const bodyCandidate =
      b?.apiKey || b?.api_key || b?.key || b?.token || b?.apiToken || b?.api_token ||
      b?.code || b?.auth || b?.secret || b?.password || b?.api;
    if (bodyCandidate) return String(bodyCandidate).trim().replace(/^['"]|['"]$/g, '');

    return '';
  };

  const authenticateSellerApi = (req: express.Request, res: express.Response) => {
    const apiKey = extractResellerApiKey(req);
    if (!apiKey) {
      res.status(401).json({
        success: false,
        status: false,
        error: 'MISSING_API_KEY',
        message: 'کلید وب‌سرویس (API Key) ارسال نشده است. آن را در هدر x-api-key یا پارامتر ?key=YOUR_KEY ارسال نمایید.'
      });
      return null;
    }

    const state = db.getState();
    // Ensure all sellers have an apiKey initialized before lookup
    for (const u of state.users || []) {
      if (u.isSeller && !u.apiKey) {
        ensureSellerApiKey(u, true);
      }
    }

    let seller = (state.users || []).find(
      (u) => u.isSeller && u.apiKey && u.apiKey.trim() === apiKey.trim()
    );

    // Smart Fallback: If not matched directly by exact string, check if apiKey contains the seller's chatId
    if (!seller && apiKey.startsWith('sk_seller_')) {
      const parts = apiKey.split('_');
      const chatIdNum = parseInt(parts[2]);
      if (!isNaN(chatIdNum)) {
        const candidate = (state.users || []).find((u) => u.chatId === chatIdNum && u.isSeller);
        if (candidate) {
          console.log(`[Seller API] Matched seller ${chatIdNum} via chatId in key format, syncing apiKey...`);
          candidate.apiKey = apiKey.trim();
          candidate.apiEnabled = true;
          db.saveUser(candidate);
          seller = candidate;
        }
      }
    }

    if (!seller) {
      res.status(401).json({
        success: false,
        status: false,
        error: 'INVALID_API_KEY',
        message: 'کلید وب‌سرویس (API Key) نامعتبر است یا حساب همکار یافت نشد.'
      });
      return null;
    }

    if (seller.apiEnabled === false) {
      res.status(403).json({
        success: false,
        status: false,
        error: 'API_DISABLED',
        message: 'دسترسی وب‌سرویس (API) برای این حساب همکار توسط مدیریت غیرفعال شده است.'
      });
      return null;
    }

    return seller;
  };

  const buildProviderProductsPayload = (seller: any) => {
    const state = db.getState();
    const categories = (state.categories || []).filter((c: any) => !c.disabled && c.enabled !== false);
    const categoryMap = new Map<string, string>();
    categories.forEach((c: any) => {
      categoryMap.set(String(c.id), c.name || 'عمومی');
    });
    const activeCategoryIds = new Set(categories.map((c: any) => String(c.id)));

    const products = (state.products || [])
      .filter((p: any) => {
        if (!p || p.disabled === true || p.enabled === false) return false;
        if (p.categoryId && !activeCategoryIds.has(String(p.categoryId))) return false;
        const isReady = !!p.isPayAsYouGo || (Number(p.volumeGb || 0) > 0 && Number(p.durationDays || 0) > 0) || Number(p.price || 0) > 0;
        return isReady;
      })
      .map((p: any) => {
        const isPAYG = !!p.isPayAsYouGo;
        const sellerDiscount = getSellerDiscountForProduct(seller, p);
        let wholesalePrice = isPAYG ? 0 : Number(p.price || 0);
        if (sellerDiscount > 0 && !isPAYG) {
          wholesalePrice = Math.max(0, Math.round(wholesalePrice * (1 - sellerDiscount / 100)));
        }

        const categoryName = p.categoryId ? (categoryMap.get(String(p.categoryId)) || 'سرویس اختصاصی') : 'سرویس اختصاصی';
        const volumeGb = Number(p.volumeGb || 0);
        const durationDays = Number(p.durationDays || 0);
        const panelLabel =
          p.panelType === 'mrocean' ? 'سرور مستر اوشن (Mr Ocean)' :
          p.panelType === 'rebecca' ? 'سرور ربکا (Rebecca)' :
          p.panelType === 'panel4' ? 'سرور پنل ۴' :
          p.panelType === 'panel5' ? 'سرور پاسارگاد (پنل ۵)' :
          p.panelType === 'panel6' ? 'سرور پاسارگاد ۲ (پنل ۶)' :
          p.panelType === 'multi' ? 'مولتی سرور (ترکیبی)' :
          'سرور اختصاصی سنایی (X-UI)';

        const autoDescription = isPAYG
          ? `اشتراک پس‌پرداخت (PAYG) | دسته: ${categoryName} | محاسبه مصرفی | ${panelLabel}`
          : `حجم: ${volumeGb} گیگابایت | مدت اعتبار: ${durationDays} روز | دسته‌بندی: ${categoryName} | قیمت همکار: ${wholesalePrice.toLocaleString()} تومان | ${panelLabel}`;
        const finalDescription = p.description ? String(p.description) : autoDescription;

        return {
          // Standard & Multi-Bot Provider aliases so any Telegram shop bot recognizes all 4 mandatory fields:
          // 1. Product ID
          id: p.id,
          product_id: p.id,
          service: p.id,
          code: p.id,
          // 2. Product Name (نام محصول)
          name: p.name,
          title: p.name,
          product_name: p.name,
          productName: p.name,
          'نام محصول': p.name,
          'نام_محصول': p.name,
          'نام': p.name,
          // 3. Category Name (نام دسته‌بندی)
          category: categoryName,
          category_name: categoryName,
          categoryName: categoryName,
          category_title: categoryName,
          categoryId: p.categoryId || 'default',
          category_id: p.categoryId || 'default',
          'نام دسته بندی': categoryName,
          'نام دسته‌بندی': categoryName,
          'نام_دسته_بندی': categoryName,
          'دسته بندی': categoryName,
          'دسته‌بندی': categoryName,
          'دسته': categoryName,
          // 4. Price (قیمت)
          price: wholesalePrice,
          rate: wholesalePrice,
          amount: wholesalePrice,
          cost: wholesalePrice,
          fee: wholesalePrice,
          wholesale_price: wholesalePrice,
          original_price: Number(p.price || 0),
          discount_percent: sellerDiscount,
          'قیمت': wholesalePrice,
          'قیمت همکار': wholesalePrice,
          'قیمت_همکار': wholesalePrice,
          // 5. Description (توضیحات)
          description: finalDescription,
          desc: finalDescription,
          details: finalDescription,
          info: finalDescription,
          'توضیحات': finalDescription,
          'توضیح': finalDescription,
          // 6. Technical Specs
          volume: volumeGb,
          volume_gb: volumeGb,
          volumeGb: volumeGb,
          traffic: volumeGb,
          duration: durationDays,
          duration_days: durationDays,
          durationDays: durationDays,
          days: durationDays,
          isPayAsYouGo: isPAYG,
          panelType: p.panelType || 'sanaei',
          panel_type: p.panelType || 'sanaei',
          status: 'active',
          available: true
        };
      });

    const isUnlimited = isSellerUnlimitedLimit(seller);
    const currentDebt = seller.debt || 0;
    const debtLimit = seller.debtLimit || 0;
    const remainingCredit = isUnlimited ? 999999999 : Math.max(0, debtLimit - currentDebt);

    const customVolDiscount = getSellerDiscountForProduct(seller);
    const customVolPanels = getEnabledCustomVolumePanels(state, seller, customVolDiscount);
    const customVolDefaultPanel = customVolPanels.some(p => p.id === state.customVolumePanelType)
      ? String(state.customVolumePanelType)
      : (customVolPanels[0]?.id || getCustomVolumeDefaultPanelKey(state));
    const customVolDefaultPricing = resolveCustomVolumePanelPricing(state, seller, customVolDiscount, customVolDefaultPanel);
    const customVolBasePrice = customVolDefaultPricing.rawRatePerGb;
    const customVolFinalPrice = customVolDefaultPricing.finalRatePerGb;

    return {
      seller: {
        chatId: seller.chatId,
        name: seller.name || seller.username || `همکار ${seller.chatId}`,
        username: seller.username || '',
        debt: currentDebt,
        debtLimit: debtLimit,
        isUnlimitedLimit: isUnlimited,
        remainingCredit: remainingCredit,
        balance: remainingCredit, // Alias for bots that check provider "balance"
        currency: 'IRT'
      },
      categories: categories.map((c: any) => ({
        id: c.id,
        category_id: c.id,
        name: c.name,
        category_name: c.name,
        title: c.name
      })),
      products,
      customVolume: {
        enabled: state.customVolumeEnabled !== false && customVolPanels.length > 0,
        pricePerGb: customVolFinalPrice,
        basePricePerGb: customVolBasePrice,
        discountPercent: customVolDiscount,
        minGb: state.customVolumeMinGb || 1,
        defaultDays: state.customVolumeDefaultDays || 30,
        defaultPanel: customVolDefaultPanel,
        panels: customVolPanels.map(p => ({
          id: p.id,
          name: p.name,
          pricePerGb: p.finalPricePerGb,
          basePricePerGb: p.basePricePerGb,
          discountPercent: p.sellerDiscount
        }))
      }
    };
  };

  const handleProviderCategoriesRequest = (req: express.Request, res: express.Response) => {
    const seller = authenticateSellerApi(req, res);
    if (!seller) return;

    const payload = buildProviderProductsPayload(seller);
    const format = String(req.query.format || '').toLowerCase();
    if (format === 'array' || format === 'list') {
      return res.json(payload.categories);
    }

    return res.json({
      success: true,
      status: true,
      ok: true,
      code: 200,
      count: payload.categories.length,
      categories: payload.categories,
      data: payload.categories,
      result: payload.categories,
      list: payload.categories,
      items: payload.categories
    });
  };

  const handleProviderProductsRequest = (req: express.Request, res: express.Response) => {
    const params = { ...(req.query || {}), ...(req.body || {}) } as any;
    const action = String(params.action || params.method || params.type || '').toLowerCase().trim();
    if (
      action === 'buy' || action === 'purchase' || action === 'order' || action === 'create' || action === 'new' ||
      (req.method === 'POST' && (
        params.productId || params.product_id || params.product ||
        params.planId || params.plan_id || params.plan ||
        params.serviceId || params.service_id || params.service ||
        params.tariffId || params.tariff_id || params.tariff ||
        params.packageId || params.package_id || params.package ||
        params.itemId || params.item_id || params.item ||
        params.volumeGb || params.volume_gb || params.volume
      ))
    ) {
      return handleProviderPurchaseRequest(req, res);
    }

    const seller = authenticateSellerApi(req, res);
    if (!seller) return;

    const payload = buildProviderProductsPayload(seller);
    let filteredProducts = payload.products;
    const catFilter = String(
      req.query.category_id || req.query.categoryId || req.query.category || req.query.cat || (req.params as any)?.categoryId || ''
    ).trim();

    if (catFilter && catFilter !== 'all') {
      filteredProducts = payload.products.filter((p: any) => 
        String(p.categoryId) === catFilter ||
        String(p.category_id) === catFilter ||
        String(p.category).toLowerCase() === catFilter.toLowerCase() ||
        String(p.category_name).toLowerCase() === catFilter.toLowerCase()
      );
    }

    const format = String(req.query.format || '').toLowerCase();
    if (format === 'array' || format === 'list' || req.path.endsWith('/products-list')) {
      return res.json(filteredProducts);
    }

    return res.json({
      success: true,
      status: true,
      ok: true,
      code: 200,
      message: 'لیست کامل محصولات با جزئیات (قیمت، توضیحات، نام محصول، نام دسته‌بندی)',
      count: filteredProducts.length,
      seller: payload.seller,
      categories: payload.categories,
      products: filteredProducts,
      data: filteredProducts,
      result: filteredProducts,
      services: filteredProducts,
      plans: filteredProducts,
      items: filteredProducts,
      list: filteredProducts,
      customVolume: payload.customVolume
    });
  };

  const handleProviderMeRequest = (req: express.Request, res: express.Response) => {
    const seller = authenticateSellerApi(req, res);
    if (!seller) return;

    const payload = buildProviderProductsPayload(seller);
    return res.json({
      success: true,
      status: true,
      ok: true,
      code: 200,
      seller: payload.seller,
      balance: payload.seller.remainingCredit,
      debt: payload.seller.debt,
      debtLimit: payload.seller.debtLimit,
      remainingCredit: payload.seller.remainingCredit,
      isUnlimitedLimit: payload.seller.isUnlimitedLimit,
      currency: 'IRT'
    });
  };

  const handleProviderPurchaseRequest = async (req: express.Request, res: express.Response) => {
    try {
      const seller = authenticateSellerApi(req, res);
      if (!seller) return;

      const params = { ...(req.query || {}), ...(req.body || {}) } as any;
      const productId =
        params.productId || params.product_id || params.product ||
        params.planId || params.plan_id || params.plan ||
        params.serviceId || params.service_id || params.service ||
        params.tariffId || params.tariff_id || params.tariff ||
        params.packageId || params.package_id || params.package ||
        params.itemId || params.item_id || params.item ||
        params.id || params.code || params.name || params.title;

      const volumeGb = params.volumeGb || params.volume_gb || params.volume || params.traffic;
      const durationDays = params.durationDays || params.duration_days || params.duration || params.days || 30;
      const panelType = params.panelType || params.panel_type || params.panel;
      const customName =
        params.customName || params.custom_name || params.username || params.user ||
        params.name || params.remark || params.client_name || params.client ||
        params.customer || params.buyer || params.chat_id || params.chatId;

      let purchase: any;
      if (productId) {
        purchase = await executeSellerPortalPurchase(
          seller.chatId,
          String(productId),
          customName ? String(customName) : undefined,
          'api'
        );
      } else if (volumeGb !== undefined && Number(volumeGb) > 0) {
        purchase = await executeSellerCustomVolumePurchase({
          sellerChatId: seller.chatId,
          volumeGb: Number(volumeGb),
          durationDays: Number(durationDays) || 30,
          panelType: panelType ? (String(panelType) as any) : undefined,
          customName: customName ? String(customName) : undefined,
          source: 'api'
        });
      } else {
        return res.status(400).json({
          success: false,
          status: false,
          error: 'MISSING_PRODUCT_OR_VOLUME',
          message: 'ارسال شناسه محصول (productId / service / plan_id) یا حجم دلخواه (volumeGb) الزامی است.'
        });
      }

      const updatedSeller = db.getUser(seller.chatId) || seller;
      const isUnlimited = isSellerUnlimitedLimit(updatedSeller);
      const currentDebt = updatedSeller.debt || 0;
      const debtLimit = updatedSeller.debtLimit || 0;
      const remainingCredit = isUnlimited ? 999999999 : Math.max(0, debtLimit - currentDebt);
      const configLink = purchase.subUrl || purchase.panel6SubUrl || purchase.panel5SubUrl || purchase.panel4SubUrl || purchase.mroceanSubUrl || purchase.sanaeiSubUrl || purchase.rebeccaSubUrl || (Array.isArray(purchase.links) ? purchase.links[0] : '') || '';
      const clientUsername = purchase.email || purchase.username || purchase.id || purchase.clientEmail || purchase.customName || 'client';

      return res.json({
        success: true,
        status: true,
        ok: true,
        code: 200,
        msg: 'success',
        message: 'سرویس با موفقیت صادر شد و هزینه آن به حساب بدهی همکار منظور گردید.',
        // Top-level aliases for maximum compatibility with all Telegram shop bots
        order_id: purchase.id,
        orderId: purchase.id,
        id: purchase.id,
        client_name: clientUsername,
        username: clientUsername,
        user: clientUsername,
        client: clientUsername,
        config: configLink,
        link: configLink,
        url: configLink,
        sub_url: configLink,
        subUrl: configLink,
        subscription_url: configLink,
        subscriptionUrl: configLink,
        subscription: configLink,
        configs: configLink ? [configLink] : [],
        links: configLink ? [configLink] : [],
        token: purchase.subId || purchase.id,
        sub_id: purchase.subId || purchase.id,
        subId: purchase.subId || purchase.id,
        vless_link: purchase.vlessLink || configLink,
        price: purchase.price || 0,
        volume_gb: purchase.volumeGb || 0,
        duration_days: purchase.durationDays || 0,
        expires_at: purchase.expiresAt || null,
        data: {
          id: purchase.id,
          order_id: purchase.id,
          username: clientUsername,
          user: clientUsername,
          config: configLink,
          link: configLink,
          url: configLink,
          subUrl: configLink,
          sub_url: configLink,
          subscription_url: configLink,
          token: purchase.subId || purchase.id,
          price: purchase.price || 0,
          volumeGb: purchase.volumeGb,
          volume_gb: purchase.volumeGb,
          durationDays: purchase.durationDays,
          duration_days: purchase.durationDays,
          expiresAt: purchase.expiresAt
        },
        result: {
          id: purchase.id,
          order_id: purchase.id,
          username: clientUsername,
          config: configLink,
          link: configLink,
          url: configLink,
          sub_url: configLink,
          subUrl: configLink,
          subscription_url: configLink,
          token: purchase.subId || purchase.id,
          price: purchase.price || 0
        },
        purchase: {
          id: purchase.id,
          productId: purchase.productId,
          productName: purchase.productName,
          clientName: clientUsername,
          uuid: purchase.uuid,
          subUrl: configLink,
          vlessLink: purchase.vlessLink || configLink,
          links: purchase.links || (configLink ? [configLink] : []),
          volumeGb: purchase.volumeGb,
          durationDays: purchase.durationDays,
          priceChargedToSeller: purchase.price || 0,
          purchasedAt: purchase.purchasedAt,
          expiresAt: purchase.expiresAt,
          panelType: purchase.panelType
        },
        sellerFinancials: {
          chatId: updatedSeller.chatId,
          chargedAmount: purchase.price || 0,
          newDebt: currentDebt,
          debtLimit: debtLimit,
          isUnlimitedLimit: isUnlimited,
          remainingCredit: remainingCredit,
          totalSales: updatedSeller.totalSales || 0
        }
      });
    } catch (e: any) {
      return res.status(400).json({
        success: false,
        status: false,
        error: 'PURCHASE_FAILED',
        message: e.message || 'خطا در صدور سرویس از طریق وب‌سرویس همکار'
      });
    }
  };

  const handleProviderCancelRequest = async (req: express.Request, res: express.Response) => {
    try {
      const seller = authenticateSellerApi(req, res);
      if (!seller) return;

      const params = { ...(req.query || {}), ...(req.body || {}) } as any;
      const purchaseId = params.purchaseId || params.purchase_id || params.orderId || params.order_id || params.id || params.email || params.username;
      if (!purchaseId) {
        return res.status(400).json({
          success: false,
          status: false,
          message: 'ارسال شناسه خرید (purchaseId / order_id) یا نام کاربری کانفیگ (username) الزامی است.'
        });
      }

      // Support finding by either purchase.id or purchase.email (client username)
      let targetPurchaseId = String(purchaseId).trim();
      const matched = (seller.purchases || []).find(
        (p: any) => !p.isDeleted && (p.id === targetPurchaseId || p.email === targetPurchaseId)
      );
      if (matched) {
        targetPurchaseId = matched.id;
      }

      const result = await cancelSellerPurchase(seller.chatId, targetPurchaseId);
      const updatedSeller = db.getUser(seller.chatId) || seller;

      return res.json({
        success: true,
        status: true,
        ok: true,
        ...result,
        sellerFinancials: {
          chatId: updatedSeller.chatId,
          newDebt: updatedSeller.debt || 0,
          debtLimit: updatedSeller.debtLimit || 0,
          totalSales: updatedSeller.totalSales || 0
        }
      });
    } catch (e: any) {
      return res.status(400).json({
        success: false,
        status: false,
        message: e.message || 'خطا در ابطال و توقف کانفیگ'
      });
    }
  };

  const handleProviderStatusRequest = async (req: express.Request, res: express.Response) => {
    try {
      const seller = authenticateSellerApi(req, res);
      if (!seller) return;

      const params = { ...(req.query || {}), ...(req.body || {}), ...(req.params || {}) } as any;
      const targetId = params.purchaseId || params.purchase_id || params.orderId || params.order_id || params.id || params.username || params.email;
      if (!targetId) {
        return res.status(400).json({
          success: false,
          status: false,
          message: 'ارسال شناسه سفارش (purchaseId) یا نام کانفیگ (username) الزامی است.'
        });
      }

      const purchase = (seller.purchases || []).find(
        (p: any) => !p.isDeleted && (p.id === String(targetId).trim() || p.email === String(targetId).trim())
      );

      if (!purchase) {
        return res.status(404).json({
          success: false,
          status: false,
          message: 'کانفیگ مورد نظر در لیست خریدهای این همکار یافت نشد.'
        });
      }

      const liveBytes = await getPurchaseLiveUsedBytes(purchase);
      const usedBytes = liveBytes !== null ? liveBytes : Number(purchase.lastUsedBytes || 0);
      const usedGb = Number((usedBytes / (1024 * 1024 * 1024)).toFixed(3));

      const pAny = purchase as any;
      return res.json({
        success: true,
        status: true,
        ok: true,
        config: {
          id: pAny.id,
          username: pAny.email || pAny.customName || pAny.username || '',
          productName: pAny.productName || pAny.name || '',
          volumeGb: pAny.volumeGb,
          usedGb,
          usedBytes,
          remainingGb: Math.max(0, Number(((pAny.volumeGb || 0) - usedGb).toFixed(3))),
          durationDays: pAny.durationDays,
          purchasedAt: pAny.purchasedAt || pAny.date || '',
          expiresAt: pAny.expiresAt || pAny.expiredAt || '',
          isCanceledBySeller: !!pAny.isCanceledBySeller,
          disabled: !!pAny.disabled,
          subUrl: pAny.subUrl || '',
          price: pAny.price || 0
        }
      });
    } catch (e: any) {
      return res.status(500).json({
        success: false,
        status: false,
        message: e.message || 'خطا در استعلام وضعیت کانفیگ'
      });
    }
  };

  // Dispatcher for root /api/v1/reseller, /api/provider, /provider, /products, etc.
  const handleProviderRootDispatch = async (req: express.Request, res: express.Response) => {
    const params = { ...(req.query || {}), ...(req.body || {}) } as any;
    const action = String(params.action || params.method || params.type || '').toLowerCase().trim();

    console.log(`[Provider API Request] ${req.method} ${req.originalUrl} | action=${action || 'none'}`);

    if (
      action === 'buy' || action === 'purchase' || action === 'order' || action === 'create' || action === 'new' ||
      action === 'add' || action === 'add_user' || action === 'add_client' || action === 'get_config' ||
      (req.method === 'POST' && (
        params.productId || params.product_id || params.product ||
        params.planId || params.plan_id || params.plan ||
        params.serviceId || params.service_id || params.service ||
        params.tariffId || params.tariff_id || params.tariff ||
        params.packageId || params.package_id || params.package ||
        params.itemId || params.item_id || params.item ||
        params.volumeGb || params.volume_gb || params.volume
      ))
    ) {
      return handleProviderPurchaseRequest(req, res);
    }
    if (action === 'categories' || action === 'get_categories' || action === 'cats' || action === 'category') {
      return handleProviderCategoriesRequest(req, res);
    }
    if (action === 'me' || action === 'balance' || action === 'profile' || action === 'credit' || action === 'info') {
      return handleProviderMeRequest(req, res);
    }
    if (action === 'cancel' || action === 'stop' || action === 'revoke' || action === 'delete') {
      return handleProviderCancelRequest(req, res);
    }
    if (action === 'status' || action === 'check' || action === 'config') {
      return handleProviderStatusRequest(req, res);
    }
    // Default behavior (especially for provider validation in Telegram shop bots): return all products with full details in one request!
    return handleProviderProductsRequest(req, res);
  };

  // Register routes under all standard provider aliases: /provider, /reseller, /v1/reseller, /v1, and root
  const providerPrefixes = [
    '/v1/reseller', 
    '/provider', 
    '/reseller',
    '/v1',
    '',
    '/v1/reseller/key/:apiKey', 
    '/provider/key/:apiKey'
  ];
  for (const prefix of providerPrefixes) {
    api.all(`${prefix}`, handleProviderRootDispatch);
    api.all(`${prefix}/products`, handleProviderProductsRequest);
    api.all(`${prefix}/products/*`, handleProviderProductsRequest);
    api.all(`${prefix}/products-list`, handleProviderProductsRequest);
    api.all(`${prefix}/services`, handleProviderProductsRequest);
    api.all(`${prefix}/services/*`, handleProviderProductsRequest);
    api.all(`${prefix}/plans`, handleProviderProductsRequest);
    api.all(`${prefix}/packages`, handleProviderProductsRequest);
    api.all(`${prefix}/tariffs`, handleProviderProductsRequest);
    api.all(`${prefix}/categories`, handleProviderCategoriesRequest);
    api.all(`${prefix}/category`, handleProviderCategoriesRequest);
    api.all(`${prefix}/get_categories`, handleProviderCategoriesRequest);
    api.all(`${prefix}/category/:categoryId`, handleProviderProductsRequest);
    api.all(`${prefix}/categories/:categoryId`, handleProviderProductsRequest);
    api.all(`${prefix}/category/:categoryId/products`, handleProviderProductsRequest);
    api.all(`${prefix}/categories/:categoryId/products`, handleProviderProductsRequest);
    api.all(`${prefix}/me`, handleProviderMeRequest);
    api.all(`${prefix}/balance`, handleProviderMeRequest);
    api.all(`${prefix}/purchase`, handleProviderPurchaseRequest);
    api.all(`${prefix}/buy`, handleProviderPurchaseRequest);
    api.all(`${prefix}/order`, handleProviderPurchaseRequest);
    api.all(`${prefix}/create`, handleProviderPurchaseRequest);
    api.all(`${prefix}/new`, handleProviderPurchaseRequest);
    api.all(`${prefix}/add_user`, handleProviderPurchaseRequest);
    api.all(`${prefix}/add_client`, handleProviderPurchaseRequest);
    api.all(`${prefix}/create_user`, handleProviderPurchaseRequest);
    api.all(`${prefix}/create_client`, handleProviderPurchaseRequest);
    api.all(`${prefix}/get_config`, handleProviderPurchaseRequest);
    api.all(`${prefix}/cancel`, handleProviderCancelRequest);
    api.all(`${prefix}/status`, handleProviderStatusRequest);
    api.all(`${prefix}/config/:purchaseId`, handleProviderStatusRequest);
  }

  // Also mount directly on app for external bots that call without /api prefix (e.g. http://ip:port/provider or /v1/reseller)
  const rootProviderRouter = express.Router();
  const rootPrefixes = [
    '/provider', 
    '/v1/reseller', 
    '/reseller', 
    '/v1',
    '/v1/reseller/key/:apiKey',
    '/provider/key/:apiKey'
  ];
  for (const prefix of rootPrefixes) {
    rootProviderRouter.all(`${prefix}`, handleProviderRootDispatch);
    rootProviderRouter.all(`${prefix}/products`, handleProviderProductsRequest);
    rootProviderRouter.all(`${prefix}/products/*`, handleProviderProductsRequest);
    rootProviderRouter.all(`${prefix}/products-list`, handleProviderProductsRequest);
    rootProviderRouter.all(`${prefix}/services`, handleProviderProductsRequest);
    rootProviderRouter.all(`${prefix}/services/*`, handleProviderProductsRequest);
    rootProviderRouter.all(`${prefix}/plans`, handleProviderProductsRequest);
    rootProviderRouter.all(`${prefix}/packages`, handleProviderProductsRequest);
    rootProviderRouter.all(`${prefix}/tariffs`, handleProviderProductsRequest);
    rootProviderRouter.all(`${prefix}/categories`, handleProviderCategoriesRequest);
    rootProviderRouter.all(`${prefix}/category`, handleProviderCategoriesRequest);
    rootProviderRouter.all(`${prefix}/get_categories`, handleProviderCategoriesRequest);
    rootProviderRouter.all(`${prefix}/category/:categoryId`, handleProviderProductsRequest);
    rootProviderRouter.all(`${prefix}/categories/:categoryId`, handleProviderProductsRequest);
    rootProviderRouter.all(`${prefix}/category/:categoryId/products`, handleProviderProductsRequest);
    rootProviderRouter.all(`${prefix}/categories/:categoryId/products`, handleProviderProductsRequest);
    rootProviderRouter.all(`${prefix}/me`, handleProviderMeRequest);
    rootProviderRouter.all(`${prefix}/balance`, handleProviderMeRequest);
    rootProviderRouter.all(`${prefix}/purchase`, handleProviderPurchaseRequest);
    rootProviderRouter.all(`${prefix}/buy`, handleProviderPurchaseRequest);
    rootProviderRouter.all(`${prefix}/order`, handleProviderPurchaseRequest);
    rootProviderRouter.all(`${prefix}/create`, handleProviderPurchaseRequest);
    rootProviderRouter.all(`${prefix}/new`, handleProviderPurchaseRequest);
    rootProviderRouter.all(`${prefix}/add_user`, handleProviderPurchaseRequest);
    rootProviderRouter.all(`${prefix}/add_client`, handleProviderPurchaseRequest);
    rootProviderRouter.all(`${prefix}/create_user`, handleProviderPurchaseRequest);
    rootProviderRouter.all(`${prefix}/create_client`, handleProviderPurchaseRequest);
    rootProviderRouter.all(`${prefix}/get_config`, handleProviderPurchaseRequest);
    rootProviderRouter.all(`${prefix}/cancel`, handleProviderCancelRequest);
    rootProviderRouter.all(`${prefix}/status`, handleProviderStatusRequest);
    rootProviderRouter.all(`${prefix}/config/:purchaseId`, handleProviderStatusRequest);
  }
  // Standalone aliases directly at root
  rootProviderRouter.all('/products', handleProviderProductsRequest);
  rootProviderRouter.all('/products-list', handleProviderProductsRequest);
  rootProviderRouter.all('/services', handleProviderProductsRequest);
  rootProviderRouter.all('/plans', handleProviderProductsRequest);
  rootProviderRouter.all('/packages', handleProviderProductsRequest);
  rootProviderRouter.all('/categories', handleProviderCategoriesRequest);
  rootProviderRouter.all('/category', handleProviderCategoriesRequest);
  rootProviderRouter.all('/get_categories', handleProviderCategoriesRequest);
  rootProviderRouter.all('/purchase', handleProviderPurchaseRequest);
  rootProviderRouter.all('/buy', handleProviderPurchaseRequest);
  rootProviderRouter.all('/order', handleProviderPurchaseRequest);
  rootProviderRouter.all('/create', handleProviderPurchaseRequest);

  // Unified Combo Subscription endpoint (anti-filter domain /sub/TOKEN)
  app.get(['/sub/:token', '/sub/:token/*'], async (req, res) => {
    try {
      const rawToken = String(req.params.token || '').trim();
      if (!rawToken) {
        return res.status(404).type('text/plain').send('Subscription token missing');
      }
      const tokenLower = rawToken.toLowerCase();
      const state = db.getState();
      let matchedPurchase: any = null;

      for (const u of (state.users || [])) {
        for (const p of (u.purchases || [])) {
          if (!p) continue;
          if (
            (p.unifiedSubToken && String(p.unifiedSubToken).trim().toLowerCase() === tokenLower) ||
            (p.subId && String(p.subId).trim().toLowerCase() === tokenLower) ||
            (p.id && String(p.id).trim().toLowerCase() === tokenLower)
          ) {
            matchedPurchase = p;
            break;
          }
        }
        if (matchedPurchase) break;
      }

      if (!matchedPurchase) {
        return res.status(404).type('text/plain').send('Subscription not found');
      }

      const merged = await multiPanel.buildMergedUnifiedSubscription(matchedPurchase);
      const profileTitle = matchedPurchase.customName || matchedPurchase.name || 'Combo Subscription';
      const encodedTitle = `base64:${Buffer.from(String(profileTitle), 'utf8').toString('base64')}`;

      const reportedUpload = 0;
      const reportedDownload = Math.max(0, Math.round(merged.totalUsed));
      const reportedTotal = Math.max(0, Math.round(merged.totalLimitBytes));
      const reportedExpire = merged.isStopped ? 1 : Math.max(0, Math.round(merged.expireUnixSec));

      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Profile-Title', encodedTitle);
      res.setHeader('Profile-Update-Interval', '1');
      res.setHeader(
        'Subscription-Userinfo',
        `upload=${reportedUpload}; download=${reportedDownload}; total=${reportedTotal}; expire=${reportedExpire}`
      );

      if (merged.isStopped) {
        return res.status(200).send('');
      }

      const rawText = merged.lines.join('\n');
      const wantRaw = req.query.raw === '1' || req.query.format === 'raw';
      if (wantRaw) {
        return res.status(200).send(rawText);
      }
      return res.status(200).send(Buffer.from(rawText, 'utf8').toString('base64'));
    } catch (e: any) {
      console.error('[/sub/:token Error]:', e?.message || e);
      return res.status(500).type('text/plain').send('Internal subscription error');
    }
  });

  app.use('/', rootProviderRouter);
  app.use("/api", api);
  app.use('/api', (_req, res) => {
    res.status(404).json({ success: false, message: 'مسیر API مورد نظر یافت نشد.' });
  });
  app.use('/api', (err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[API Unhandled Error]:', err?.message || err);
    if (!res.headersSent) {
      res.status(err?.status || 500).json({ success: false, message: err?.message || 'خطای داخلی سرور' });
    }
  });

  // Dynamically resolve compiled static assets directory (never match raw source root containing /src/main.tsx)
  const isValidBuiltDir = (dir: string): boolean => {
    try {
      const idxPath = path.join(dir, 'index.html');
      const assetsDir = path.join(dir, 'assets');
      if (!fs.existsSync(idxPath) || !fs.existsSync(assetsDir)) return false;
      const html = fs.readFileSync(idxPath, 'utf8');
      if (html.includes('/src/main.tsx')) return false;
      return fs.existsSync(path.join(assetsDir, 'app.js')) || fs.readdirSync(assetsDir).some(f => f.endsWith('.js'));
    } catch {
      return false;
    }
  };

  const candidateDirs = [
    path.join(currentDir, 'dist'),
    path.join(process.cwd(), 'dist'),
    currentDir,
    path.join(currentDir, 'assets', 'prebuilt'),
    path.join(process.cwd(), 'assets', 'prebuilt'),
    path.resolve(currentDir, '..', 'dist'),
    path.resolve(process.cwd(), '..', 'dist'),
    path.resolve(currentDir, '..', 'assets', 'prebuilt')
  ];

  let resolvedDistDir: string | null = null;
  for (const dir of candidateDirs) {
    if (isValidBuiltDir(dir)) {
      resolvedDistDir = dir;
      break;
    }
  }

  const sendEmergencyHtml = (res: express.Response) => {
    if (res.headersSent) return;
    res.status(200).send(`<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="UTF-8">
  <title>پنل همکار | ارتباط با سرور</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    body { font-family: Tahoma, Arial, sans-serif; background: #0f172a; color: #f8fafc; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 1rem; }
    .card { background: #1e293b; padding: 2rem; border-radius: 1rem; border: 1px solid #334155; max-width: 450px; width: 100%; text-align: center; box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.5); }
    .icon { font-size: 3rem; margin-bottom: 1rem; }
    h2 { font-size: 1.25rem; margin: 0 0 0.75rem 0; color: #60a5fa; }
    p { font-size: 0.9rem; color: #94a3b8; line-height: 1.6; margin-bottom: 1.5rem; }
    .btn { display: inline-block; background: #3b82f6; color: white; padding: 0.75rem 1.5rem; border-radius: 0.5rem; text-decoration: none; font-weight: bold; border: none; cursor: pointer; transition: background 0.2s; }
    .btn:hover { background: #2563eb; }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">🔄</div>
    <h2>در حال آماده‌سازی پنل همکار...</h2>
    <p>فایل‌های برنامه در حال بارگذاری هستند. لطفاً روی دکمه زیر کلیک کرده یا صفحه را مجدداً بارگذاری فرمایید.</p>
    <button class="btn" onclick="location.reload()">بارگذاری مجدد صفحه</button>
  </div>
</body>
</html>`);
  };

  const sendSpaHtml = (req: express.Request, res: express.Response) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');

    if (resolvedDistDir) {
      const distIndex = path.join(resolvedDistDir, 'index.html');
      if (fs.existsSync(distIndex)) {
        return res.sendFile(distIndex, (err) => {
          if (err && !res.headersSent) {
            sendEmergencyHtml(res);
          }
        });
      }
    }

    sendEmergencyHtml(res);
  };

  const isBundledRuntime = path.basename(currentDir) === 'dist' || process.env.NODE_ENV === "production";

  // In production / compiled dist/server.cjs, serve prebuilt static bundle directly
  let useStaticProduction = isBundledRuntime;
  if (!useStaticProduction) {
    try {
      const { createServer: createViteServer } = await import("vite");
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          watch: {
            ignored: ['**/db.json', '**/db.json.bak', '**/*.json', '**/backups/**', '**/*.log', '**/auto_backup_*']
          }
        },
        appType: "spa",
      });
      app.use(vite.middlewares);

      app.use('*', async (req, res, next) => {
        if (req.originalUrl.startsWith('/api')) {
          return next();
        }
        const hasKey = !!extractResellerApiKey(req);
        const isProviderPath = /^\/(v1|provider|reseller|products|services)/i.test(req.path);
        if (hasKey || isProviderPath) {
          return handleProviderRootDispatch(req, res);
        }
        try {
          const indexPath = path.resolve(process.cwd(), 'index.html');
          let template = fs.readFileSync(indexPath, 'utf-8');
          template = await vite.transformIndexHtml(req.originalUrl, template);
          res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
        } catch (e: any) {
          vite.ssrFixStacktrace(e);
          next(e);
        }
      });
    } catch (viteErr: any) {
      console.warn('[Server] Vite dev middleware unavailable, falling back to static dist:', viteErr?.message);
      useStaticProduction = true;
    }
  }

  if (useStaticProduction) {
    // Explicit high-priority routes for Seller Portal
    app.get(['/seller', '/seller/*', '/portal', '/portal/*'], (req, res) => {
      return sendSpaHtml(req, res);
    });

    if (resolvedDistDir) {
      app.use(express.static(resolvedDistDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
          }
        }
      }));
    }

    app.get('*', (req, res, next) => {
      if (req.originalUrl.startsWith('/api')) {
        return next();
      }
      const hasKey = !!extractResellerApiKey(req);
      const isProviderPath = /^\/(v1|provider|reseller|products|services)/i.test(req.path);
      if (hasKey || isProviderPath) {
        return handleProviderRootDispatch(req, res);
      }
      return sendSpaHtml(req, res);
    });
  }

  const isExplicitPort = Boolean(process.env.PORT);
  let currentPort = PORT;
  let listenRetries = 0;
  let explicitPortRetries = 0;
  let activeHttpServer: any = null;
  let isShuttingDown = false;

  const handleGracefulShutdown = (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`[Server] Received ${signal}. Flushing database and closing HTTP server cleanly...`);
    try {
      db.saveImmediate();
    } catch {}
    if (activeHttpServer && typeof activeHttpServer.close === 'function') {
      try {
        activeHttpServer.close(() => process.exit(0));
      } catch {
        process.exit(0);
      }
      setTimeout(() => process.exit(0), 2500).unref();
    } else {
      process.exit(0);
    }
  };
  process.once('SIGTERM', () => handleGracefulShutdown('SIGTERM'));
  process.once('SIGINT', () => handleGracefulShutdown('SIGINT'));

  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    console.error('[Express Unhandled Error]:', err?.message || err);
    if (res.headersSent) return next(err);
    res.status(err?.status || 500).json({
      success: false,
      message: err?.message || 'خطای داخلی سرور'
    });
  });

  function startListening() {
    const httpServer = app.listen(currentPort, "0.0.0.0", () => {
      activeHttpServer = httpServer;
      console.log(`Server running on http://localhost:${currentPort}`);
      initBot();
      // Stagger heavy bot/panel startup tasks to keep CPU & RAM spikes low on VPS
      setTimeout(() => {
        resellerBotManager.initAllResellerBots().catch(console.error);
      }, 800);
      setTimeout(() => {
        syncAllUsersAndSellersFinancials().catch(err => {
          console.error('[Startup Financials Sync Error]', err.message);
        });
      }, 6000);
    });

    // Tune keepAliveTimeout below typical mobile VPN NAT idle timeouts so Chrome doesn't reuse half-open sockets
    httpServer.keepAliveTimeout = 15000;
    httpServer.headersTimeout = 16000;
    httpServer.requestTimeout = 120000;

    httpServer.on('error', (err: any) => {
      if (err && err.code === 'EADDRINUSE') {
        if (isExplicitPort) {
          if (explicitPortRetries < 4) {
            explicitPortRetries++;
            console.warn(`[Server Warning] Port ${currentPort} is temporarily in use (attempt ${explicitPortRetries}/4). Retrying in 1.5s...`);
            setTimeout(() => startListening(), 1500);
            return;
          }
          console.error(`[Server Error] Port ${currentPort} specified in PORT environment variable is already in use by another service on this server.`);
          process.exit(1);
        }
        console.warn(`[Server Warning] Port ${currentPort} is already in use by another service on this server.`);
        if (listenRetries < 5) {
          listenRetries++;
          currentPort++;
          console.log(`[Server] Attempting fallback port ${currentPort}...`);
          setTimeout(() => {
            startListening();
          }, 300);
          return;
        }
        console.error(`[Server Error] Unable to bind to any port between ${PORT} and ${currentPort}.`);
        process.exit(1);
      }
    });
  }

  startListening();
}

startServer();

