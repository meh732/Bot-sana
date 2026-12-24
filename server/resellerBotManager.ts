import TelegramBot from 'node-telegram-bot-api';
import axios from 'axios';
import https from 'https';
import QRCode from 'qrcode';
import { db, User, SellerBotConfig, SellerBotOrder, CustomVolumePanelKey, recordUserTransaction } from './db.js';
import {
  executeSellerPortalPurchase,
  executeSellerCustomVolumePurchase,
  cancelSellerPurchase,
  getSellerDiscountForProduct,
  isSellerUnlimitedLimit,
  sanitizeCustomConfigName,
  parseAmountInput,
  getBot,
  enhanceBotForSpeedAndColoredButtons,
  isValidTelegramBotToken,
  isConfirmedTelegramTokenRejected
} from './bot.js';
import { getTehranShamsiDayRange } from './accounting.js';
import { multiPanel, isComboPurchase, formatPurchaseLinksAndConfigsHtml, splitTelegramHtmlChunks } from './multiPanel.js';
import { rebecca } from './rebecca.js';
import { xui } from './xui.js';
import { panel5 } from './panel5.js';
import { panel6 } from './panel6.js';
import {
  getEffectiveFreeTestOptions,
  getBuyerTestQuotaInfo,
  getUserTestQuotaInfo,
  getSellerBotFreeTestUsage,
  getUsedTestCount,
  incrementUserTestCount,
  formatQuotaSummaryFa
} from './freeTestHelper.js';
import {
  getEnabledCustomVolumePanels,
  resolveCustomVolumePanelPricing,
  isCustomVolumePanelKey
} from './customVolumeHelper.js';

interface ActiveBotRecord {
  bot: TelegramBot;
  token: string;
  username: string;
  botFirstName?: string;
  sellerChatId: number;
  startedAt: number;
  lastPollingAttemptAt: number;
  lastPollingActivityAt: number;
  consecutivePollingErrors: number;
  watchdogRestarting?: boolean;
  lastWatchdogRecoveryAt?: number;
}

function withTimeoutSafe<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Operation timed out after ${ms}ms`)), ms);
  });
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    timeout
  ]);
}

function escapeHtml(text: string): string {
  return (text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function normalizeDigitsToEnglish(str: string): string {
  if (!str) return '';
  return str
    .replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d).toString())
    .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧۸۹'.indexOf(d).toString());
}

const subHttpsAgent = new https.Agent({ rejectUnauthorized: false });

async function fetchSubscriptionLiveInfo(subUrl: string): Promise<{
  upload: number;
  download: number;
  totalUsed: number;
  total: number;
  expiryTime: number;
} | null> {
  if (!subUrl || (!subUrl.startsWith('http://') && !subUrl.startsWith('https://'))) {
    return null;
  }
  try {
    const res = await axios.get(subUrl, {
      headers: { 'User-Agent': 'v2rayNG/1.8.5' },
      httpsAgent: subHttpsAgent,
      timeout: 3000,
      validateStatus: () => true
    });
    const userInfoHeader = res.headers['subscription-userinfo'] || res.headers['Subscription-Userinfo'];
    if (userInfoHeader && typeof userInfoHeader === 'string') {
      const parts = userInfoHeader.split(';').map(p => p.trim());
      let upload = 0;
      let download = 0;
      let total = 0;
      let expire = 0;
      for (const part of parts) {
        const [k, v] = part.split('=').map(s => (s ? s.trim().toLowerCase() : ''));
        if (k === 'upload') upload = Number(v) || 0;
        else if (k === 'download') download = Number(v) || 0;
        else if (k === 'total') total = Number(v) || 0;
        else if (k === 'expire') expire = Number(v) || 0;
      }
      const totalUsed = upload + download;
      const expiryMs = expire > 10000000000 ? expire : expire > 0 ? expire * 1000 : 0;
      return { upload, download, totalUsed, total, expiryTime: expiryMs };
    }
  } catch (err) {
    // Ignore and fallback to panel API
  }
  return null;
}

async function extractDirectConfigsFromSubUrl(subUrl: string): Promise<string[]> {
  if (!subUrl || (!subUrl.startsWith('http://') && !subUrl.startsWith('https://'))) {
    return [];
  }
  try {
    const res = await axios.get(subUrl, {
      headers: { 'User-Agent': 'v2rayNG/1.8.5' },
      httpsAgent: subHttpsAgent,
      timeout: 6000,
      responseType: 'text',
      validateStatus: () => true
    });
    if (!res.data || typeof res.data !== 'string') return [];
    let raw = res.data.trim();
    if (!raw.includes('://')) {
      try {
        const decoded = Buffer.from(raw, 'base64').toString('utf-8');
        if (decoded.includes('://')) raw = decoded;
      } catch (e) {}
    }
    const lines = raw
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(l => /^(vless|vmess|trojan|ss|ssr|hysteria|hysteria2|hy2|tuic|wireguard):\/\//i.test(l));
    return lines;
  } catch (e) {
    return [];
  }
}

class ResellerBotManager {
  private activeBots: Map<number, ActiveBotRecord> = new Map();
  private fallbackBots: Map<string, TelegramBot> = new Map();
  private userSessionStates: Map<string, { action: string; data?: any }> = new Map();
  private forceJoinCache: Map<string, number> = new Map();
  private watchdogTimer: NodeJS.Timeout | null = null;

  private getNonPollingBot(token?: string): TelegramBot | null {
    const clean = (token || '').trim();
    if (!clean || !isValidTelegramBotToken(clean)) return null;
    let cached = this.fallbackBots.get(clean);
    if (!cached) {
      if (this.fallbackBots.size > 50) {
        this.fallbackBots.clear();
      }
      cached = new TelegramBot(clean, {
        polling: false,
        request: { forever: true, pool: { maxSockets: 5 }, timeout: 25000 } as any
      });
      this.fallbackBots.set(clean, cached);
    }
    return cached;
  }

  private ensureWatchdogRunning() {
    if (this.watchdogTimer) return;
    this.watchdogTimer = setInterval(async () => {
      const now = Date.now();
      for (const [k, ts] of this.forceJoinCache.entries()) {
        if (now - ts > 5 * 60 * 1000) {
          this.forceJoinCache.delete(k);
        }
      }
      if (this.userSessionStates.size > 1000) {
        const excess = this.userSessionStates.size - 800;
        let i = 0;
        for (const k of this.userSessionStates.keys()) {
          this.userSessionStates.delete(k);
          if (++i >= excess) break;
        }
      }

      for (const [sellerChatId, rec] of this.activeBots.entries()) {
        if (rec.watchdogRestarting) continue;
        try {
          const pObj = (rec.bot as any)?._polling;
          const pollingActive = typeof (rec.bot as any).isPolling === 'function'
            ? (rec.bot as any).isPolling()
            : Boolean(pObj?._lastRequest);
          const lastActivity = Math.max(rec.lastPollingActivityAt, Number(pObj?._lastUpdate || 0));
          const idleMs = now - lastActivity;
          const lastRecovery = rec.lastWatchdogRecoveryAt || rec.startedAt || 0;

          if (now - lastRecovery >= 90000 && (!pollingActive || (rec.lastPollingAttemptAt > 0 && idleMs > 120000))) {
            rec.watchdogRestarting = true;
            rec.lastWatchdogRecoveryAt = now;
            console.warn(`[ResellerBot @${sellerChatId}] Watchdog recovering stalled polling (active=${pollingActive}, idle=${Math.round(idleMs / 1000)}s) via clean restart...`);
            try {
              if (pObj) {
                pObj._abort = true;
                if (pObj._pollingTimeout) {
                  clearTimeout(pObj._pollingTimeout);
                  pObj._pollingTimeout = null;
                }
              }
              await this.startResellerBot(sellerChatId);
            } finally {
              rec.watchdogRestarting = false;
            }
          }
        } catch (err: any) {
          rec.watchdogRestarting = false;
        }
      }
    }, 45 * 1000);
  }

  public getEffectiveBotName(seller: User): string {
    const botCfg = seller.sellerBot || ({} as SellerBotConfig);
    const rec = this.activeBots.get(seller.chatId);
    const rawName = (botCfg.botName || '').trim();
    const isSellerIdentity =
      !rawName ||
      rawName === seller.username ||
      rawName === `@${seller.username}` ||
      rawName === seller.name ||
      rawName === seller.portalUsername ||
      rawName === String(seller.chatId) ||
      rawName === `Seller_${seller.chatId}` ||
      rawName === `فروشگاه ${seller.chatId}` ||
      rawName === 'فروشگاه اختصاصی';

    if (!isSellerIdentity) {
      return rawName;
    }
    if (botCfg.botFirstName && botCfg.botFirstName.trim()) {
      return botCfg.botFirstName.trim();
    }
    if (rec?.botFirstName && rec.botFirstName.trim()) {
      return rec.botFirstName.trim();
    }
    if (botCfg.botUsername && botCfg.botUsername.trim()) {
      return `@${botCfg.botUsername.replace(/^@/, '').trim()}`;
    }
    return 'ربات فروشگاهی';
  }

  /**
   * Initialize all active reseller bots from database (staggered to avoid startup bursts)
   */
  public async initAllResellerBots(): Promise<void> {
    console.log('[ResellerBotManager] Initializing all active reseller bots...');
    this.ensureWatchdogRunning();
    const state = db.getState();
    const sellers = (state.users || []).filter(u => {
      if (!u || !u.isSeller || !u.sellerBot || !u.sellerBot.botToken) return false;
      if (!isValidTelegramBotToken(u.sellerBot.botToken)) return false;
      // Auto-enable reseller bot if token is valid and enabled wasn't explicitly set to false
      if (u.sellerBot.enabled === undefined) {
        u.sellerBot.enabled = true;
        db.saveUser(u);
      }
      return !!u.sellerBot.enabled;
    });

    for (let i = 0; i < sellers.length; i++) {
      const seller = sellers[i];
      if (i > 0) {
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      try {
        await this.startResellerBot(seller.chatId);
      } catch (err: any) {
        console.error(`[ResellerBotManager] Failed to start bot for seller ${seller.chatId}:`, err?.message || err);
      }
    }
    console.log(`[ResellerBotManager] ${this.activeBots.size} reseller bot(s) currently online.`);
  }

  /**
   * Start or restart a specific reseller bot
   */
  public async startResellerBot(sellerChatId: number): Promise<{ success: boolean; username?: string; message: string }> {
    await this.stopResellerBot(sellerChatId);

    const user = db.getUser(sellerChatId);
    if (!user || !user.isSeller || !user.sellerBot || !user.sellerBot.enabled) {
      return { success: false, message: 'ربات اختصاصی برای این همکار فعال نشده است.' };
    }

    const token = (user.sellerBot.botToken || '').trim();
    if (!isValidTelegramBotToken(token)) {
      return { success: false, message: 'فرمت یا مقدار توکن ربات تلگرام نامعتبر است. لطفاً توکن صحیح را از @BotFather دریافت نمایید.' };
    }

    const state = db.getState();
    const mainToken = (state.botToken || process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim();
    if (mainToken && token === mainToken) {
      return {
        success: false,
        message: 'این توکن متعلق به ربات مادر (اصلی) است! لطفاً در @BotFather یک ربات جدید بسازید و توکن ربات دوم را وارد نمایید.'
      };
    }

    const duplicateSeller = (state.users || []).find(
      u => u.chatId !== sellerChatId && u.isSeller && u.sellerBot?.enabled && (u.sellerBot?.botToken || '').trim() === token
    );
    if (duplicateSeller) {
      return {
        success: false,
        message: 'این توکن قبلاً برای همکار دیگری ثبت شده است. لطفاً توکن اختصاصی ربات خودتان را وارد نمایید.'
      };
    }

    this.ensureWatchdogRunning();
    let bot: TelegramBot | null = null;
    try {
      bot = new TelegramBot(token, {
        polling: {
          interval: 400,
          autoStart: false,
          params: {
            timeout: 20,
            allowed_updates: ['message', 'callback_query']
          }
        },
        request: {
          forever: true,
          pool: { maxSockets: 10 },
          timeout: 45000
        } as any
      });

      enhanceBotForSpeedAndColoredButtons(bot);
      this.attachBotHandlers(bot, sellerChatId);

      const recInit: ActiveBotRecord = {
        bot,
        token,
        username: (user.sellerBot?.botUsername || '').trim(),
        botFirstName: (user.sellerBot?.botFirstName || '').trim(),
        sellerChatId,
        startedAt: Date.now(),
        lastPollingAttemptAt: Date.now(),
        lastPollingActivityAt: Date.now(),
        consecutivePollingErrors: 0
      };
      this.activeBots.set(sellerChatId, recInit);

      const pObj = (bot as any)._polling;
      if (pObj && typeof pObj._getUpdates === 'function') {
        const origGetUpdates = pObj._getUpdates.bind(pObj);
        pObj._getUpdates = () => {
          recInit.lastPollingAttemptAt = Date.now();
          return origGetUpdates().then((res: any) => {
            recInit.lastPollingActivityAt = Date.now();
            if (recInit.consecutivePollingErrors > 0) {
              recInit.consecutivePollingErrors = 0;
              if (pObj.options) pObj.options.interval = 400;
            }
            return res;
          });
        };
      }

      (bot as any).deleteWebHook({ drop_pending_updates: false }).catch(() => {});

      bot.startPolling().catch((pollErr: any) => {
        console.warn(`[ResellerBot @${sellerChatId}] Initial startPolling warning:`, pollErr?.message || pollErr);
      });

      bot.setMyCommands([
        { command: '/start', description: 'منوی اصلی فروشگاه' },
        { command: '/admin', description: 'پنل مدیریت ربات (ویژه مدیر فروشگاه)' }
      ]).catch(() => {});

      let botUsername = (user.sellerBot?.botUsername || '').trim();
      let botFirstName = (user.sellerBot?.botFirstName || '').trim();

      const applyBotIdentityFromMe = (u: User, me: TelegramBot.User) => {
        if (!u.sellerBot) return;
        if (me.username) {
          u.sellerBot.botUsername = me.username;
        }
        if (me.first_name) {
          u.sellerBot.botFirstName = me.first_name;
          const curName = (u.sellerBot.botName || '').trim();
          const isSellerIdentity =
            !curName ||
            curName === u.username ||
            curName === `@${u.username}` ||
            curName === u.name ||
            curName === u.portalUsername ||
            curName === String(u.chatId) ||
            curName === `Seller_${u.chatId}` ||
            curName === `فروشگاه ${u.chatId}` ||
            curName === 'فروشگاه اختصاصی';
          if (isSellerIdentity) {
            u.sellerBot.botName = me.first_name;
          }
        }
      };

      try {
        const me = await Promise.race([
          bot.getMe(),
          new Promise<null>(resolve => setTimeout(() => resolve(null), 3000))
        ]);
        if (me) {
          if (me.username) botUsername = me.username;
          if (me.first_name) botFirstName = me.first_name;
          applyBotIdentityFromMe(user, me);
          db.saveUser(user);
          db.saveImmediate();
        }
      } catch (quickErr: any) {
        console.warn(`[ResellerBot @${sellerChatId}] Quick getMe warning:`, quickErr?.message || quickErr);
      }

      if (!botUsername || !botFirstName) {
        bot.getMe().then(me => {
          if (me) {
            const u = db.getUser(sellerChatId);
            if (u && u.sellerBot) {
              applyBotIdentityFromMe(u, me);
              db.saveUser(u);
              db.saveImmediate();
              const rec = this.activeBots.get(sellerChatId);
              if (rec) {
                if (me.username) rec.username = me.username;
                if (me.first_name) rec.botFirstName = me.first_name;
              }
            }
          }
        }).catch(() => {});
      }

      const currentRec = this.activeBots.get(sellerChatId);
      if (currentRec && currentRec.bot === bot) {
        currentRec.username = botUsername;
        currentRec.botFirstName = botFirstName;
      }

      return {
        success: true,
        username: botUsername,
        message: botUsername
          ? `ربات اختصاصی شما (@${botUsername}) با موفقیت روشن شد و هم‌اکنون آنلاین است.`
          : 'تنظیمات ربات اختصاصی شما با موفقیت ذخیره شد و ربات در وضعیت آنلاین قرار گرفت.'
      };
    } catch (err: any) {
      this.activeBots.delete(sellerChatId);
      if (bot) {
        try {
          bot.removeAllListeners('message');
          bot.removeAllListeners('callback_query');
          bot.on('error', () => {});
          bot.on('polling_error', () => {});
          const pObj = (bot as any)?._polling;
          if (pObj) {
            pObj._abort = true;
            if (pObj._pollingTimeout) {
              clearTimeout(pObj._pollingTimeout);
              pObj._pollingTimeout = null;
            }
          }
          await (bot as any).stopPolling({ cancel: true }).catch(() => {});
        } catch (e) {}
      }
      return {
        success: false,
        message: 'خطا در اتصال به تلگرام با توکن ارسالی: ' + (err?.message || String(err))
      };
    }
  }

  /**
   * Stop an active reseller bot
   */
  public async stopResellerBot(sellerChatId: number): Promise<boolean> {
    const record = this.activeBots.get(sellerChatId);
    if (record) {
      this.activeBots.delete(sellerChatId);
      try {
        record.bot.removeAllListeners('message');
        record.bot.removeAllListeners('callback_query');
        record.bot.on('error', () => {});
        record.bot.on('polling_error', () => {});
        const pObj = (record.bot as any)?._polling;
        if (pObj) {
          pObj._abort = true;
          if (pObj._pollingTimeout) {
            clearTimeout(pObj._pollingTimeout);
            pObj._pollingTimeout = null;
          }
        }
        await (record.bot as any).stopPolling({ cancel: true }).catch(() => {});
      } catch (e) {}
      return true;
    }
    return false;
  }

  public isBotRunning(sellerChatId: number): boolean {
    return this.activeBots.has(sellerChatId);
  }

  public getBotStatus(sellerChatId: number) {
    const isOnline = this.activeBots.has(sellerChatId);
    const user = db.getUser(sellerChatId);
    const config = user?.sellerBot;

    return {
      isOnline,
      botUsername: config?.botUsername || '',
      botName: user ? this.getEffectiveBotName(user) : 'ربات فروشگاهی',
      buyersCount: (config?.buyers || []).length,
      ordersCount: (config?.orders || []).length,
      pendingOrdersCount: (config?.orders || []).filter(o => o.status === 'pending').length,
      totalRevenue: config?.totalRevenueToman || 0,
      totalProfit: config?.totalProfitToman || 0
    };
  }

  /**
   * Helper: Calculate wholesale price (charged to Seller's debt in Bot 1)
   * and retail price (charged to Buyer in Bot 2, exclusively configured by Seller)
   */
  private getProductPricesForSeller(seller: User, product: any): { wholesalePrice: number; retailPrice: number } {
    const isPAYG = !!product.isPayAsYouGo;
    const basePrice = Number(product.price) || 0;
    const discount = getSellerDiscountForProduct(seller, product);
    const wholesalePrice = isPAYG ? 0 : Math.max(0, Math.round(basePrice * (1 - discount / 100)));

    const botCfg = seller.sellerBot || ({} as SellerBotConfig);
    let retailPrice = basePrice;
    if (botCfg.customRetailPrices && botCfg.customRetailPrices[product.id] !== undefined) {
      retailPrice = Number(botCfg.customRetailPrices[product.id]);
    } else if (seller.customDisplayPrices && seller.customDisplayPrices[product.id] !== undefined) {
      retailPrice = Number(seller.customDisplayPrices[product.id]);
    }
    return { wholesalePrice, retailPrice: Math.max(0, retailPrice) };
  }

  private getCustomVolumePricesForSeller(
    seller: User,
    panelType?: string
  ): {
    wholesalePricePerGb: number;
    retailPricePerGb: number;
    panelKey?: CustomVolumePanelKey;
    panelLabel: string;
    targetPanel: string;
    isPanelEnabled: boolean;
  } {
    const state = db.getState();
    const discount = getSellerDiscountForProduct(seller);
    const pricing = resolveCustomVolumePanelPricing(state, seller, discount, panelType);
    const wholesalePricePerGb = pricing.finalRatePerGb;

    const botCfg = seller.sellerBot || ({} as SellerBotConfig);
    const perPanelRetail = pricing.panelKey && botCfg.customVolumePanelRetailPrices
      ? Number(botCfg.customVolumePanelRetailPrices[pricing.panelKey])
      : NaN;

    let retailPricePerGb: number;
    if (Number.isFinite(perPanelRetail) && perPanelRetail > 0) {
      retailPricePerGb = Math.round(perPanelRetail);
    } else if (
      botCfg.customVolumeRetailPricePerGb !== undefined &&
      Number(botCfg.customVolumeRetailPricePerGb) > 0 &&
      Number(botCfg.customVolumeRetailPricePerGb) >= wholesalePricePerGb
    ) {
      retailPricePerGb = Math.round(Number(botCfg.customVolumeRetailPricePerGb));
    } else {
      retailPricePerGb = Math.max(pricing.rawRatePerGb, Math.round(wholesalePricePerGb * 1.25));
    }

    return {
      wholesalePricePerGb,
      retailPricePerGb,
      panelKey: pricing.panelKey,
      panelLabel: pricing.panelLabel,
      targetPanel: String(pricing.targetPanel),
      isPanelEnabled: pricing.isPanelEnabled
    };
  }

  private async sendBuyerCustomVolumeStart(
    bot: TelegramBot,
    seller: User,
    buyerChatId: number,
    sessionKey: string,
    selectedPanel?: string
  ) {
    const state = db.getState();
    if (state.customVolumeEnabled === false) {
      await bot.sendMessage(buyerChatId, '⚠️ خرید حجم دلخواه در حال حاضر غیرفعال است.');
      return;
    }

    const discount = getSellerDiscountForProduct(seller);
    const enabledPanels = getEnabledCustomVolumePanels(state, seller, discount);
    if (enabledPanels.length === 0) {
      await bot.sendMessage(buyerChatId, '⚠️ در حال حاضر هیچ سروری برای خرید حجم دلخواه فعال نیست.');
      return;
    }

    const defaultDays = Math.max(1, Number(state.customVolumeDefaultDays) || 30);
    const minGb = Math.max(1, Number(state.customVolumeMinGb) || 1);

    if (!selectedPanel && enabledPanels.length > 1) {
      const lines = enabledPanels.map(p => {
        const prices = this.getCustomVolumePricesForSeller(seller, p.id);
        return `• <b>${escapeHtml(p.name)}</b>: <b>${prices.retailPricePerGb.toLocaleString()} تومان</b> / هر گیگ`;
      });
      const inline_keyboard = enabledPanels.map(p => {
        const prices = this.getCustomVolumePricesForSeller(seller, p.id);
        return [
          {
            text: `${p.name} — ${prices.retailPricePerGb.toLocaleString()} ت/گیگ`,
            callback_data: `buyer_cvol_panel_${p.id}`,
            style: 'primary' as const
          }
        ];
      });

      await bot.sendMessage(
        buyerChatId,
        `⚡ <b>خرید سرویس با حجم انتخابی شما:</b>\n\n` +
          `🏢 <b>نرخ هر گیگابایت به تفکیک سرور (اعتبار ${defaultDays} روزه):</b>\n` +
          `${lines.join('\n')}\n\n` +
          `👇 لطفاً ابتدا <b>سرور / پنل مورد نظر</b> خود را انتخاب نمایید:`,
        {
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard } as any
        }
      );
      return;
    }

    const targetKey = selectedPanel && isCustomVolumePanelKey(selectedPanel)
      ? selectedPanel
      : enabledPanels[0].id;
    const prices = this.getCustomVolumePricesForSeller(seller, targetKey);
    if (!prices.isPanelEnabled) {
      await bot.sendMessage(buyerChatId, `⚠️ فروش حجم دلخواه روی «${escapeHtml(prices.panelLabel)}» غیرفعال است.`, { parse_mode: 'HTML' });
      return;
    }

    this.userSessionStates.set(sessionKey, {
      action: 'awaiting_custom_volume_gb',
      data: { panelType: targetKey }
    });

    await bot.sendMessage(
      buyerChatId,
      `⚡ <b>خرید سرویس با حجم انتخابی شما:</b>\n\n` +
        `🏢 سرور انتخابی: <b>${escapeHtml(prices.panelLabel)}</b>\n` +
        `💰 نرخ هر گیگابایت: <b>${prices.retailPricePerGb.toLocaleString()} تومان</b> (مدت اعتبار: ${defaultDays} روز | حداقل: ${minGb} گیگ)\n\n` +
        `لطفاً میزان حجم درخواستی خود را به <b>عدد گیگابایت</b> (مثلاً: 15 یا 30 یا 50) ارسال نمایید:`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
          resize_keyboard: true
        }
      }
    );
  }

  private async sendSellerDirectCustomVolumeStart(
    bot: TelegramBot,
    seller: User,
    buyerChatId: number,
    sessionKey: string,
    selectedPanel?: string
  ) {
    const state = db.getState();
    if (state.customVolumeEnabled === false) {
      await bot.sendMessage(buyerChatId, '⚠️ خرید حجم دلخواه در حال حاضر غیرفعال است.');
      return;
    }

    const discount = getSellerDiscountForProduct(seller);
    const enabledPanels = getEnabledCustomVolumePanels(state, seller, discount);
    if (enabledPanels.length === 0) {
      await bot.sendMessage(buyerChatId, '⚠️ هیچ پنلی برای سفارش حجم دلخواه فعال نیست.');
      return;
    }

    if (!selectedPanel && enabledPanels.length > 1) {
      const inline_keyboard: any[][] = enabledPanels.map(p => [
        {
          text: `${p.name} — ${p.finalPricePerGb.toLocaleString()} ت/گیگ`,
          callback_data: `seller_direct_cvol_panel_${p.id}`,
          style: 'success'
        }
      ]);
      inline_keyboard.push([
        { text: '🔙 بازگشت به پنل مدیریت', callback_data: 'admin_panel_main', style: 'danger' }
      ]);

      await bot.sendMessage(
        buyerChatId,
        `⚡ <b>صدور مستقیم کانفیگ با حجم دلخواه (نرخ همکاری):</b>\n\n` +
          `👇 لطفاً ابتدا <b>پنل مورد نظر</b> خود را جهت صدور مستقیم انتخاب نمایید:`,
        {
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard } as any
        }
      );
      return;
    }

    const targetKey = selectedPanel && isCustomVolumePanelKey(selectedPanel)
      ? selectedPanel
      : enabledPanels[0].id;
    const { wholesalePricePerGb, panelLabel } = this.getCustomVolumePricesForSeller(seller, targetKey);
    this.userSessionStates.set(sessionKey, {
      action: 'seller_direct_cvol_gb',
      data: { panelType: targetKey }
    });
    await bot.sendMessage(
      buyerChatId,
      `⚡ <b>صدور مستقیم کانفیگ با حجم دلخواه (نرخ همکاری):</b>\n\n` +
        `🏢 پنل انتخابی: <b>${escapeHtml(panelLabel)}</b>\n` +
        `💰 نرخ همکاری هر گیگابایت برای شما: <b>${wholesalePricePerGb.toLocaleString()} تومان</b>\n\n` +
        `لطفاً حجم مورد نظر خود را به <b>گیگابایت</b> (مثلاً: <code>30</code> یا <code>100</code>) ارسال نمایید:`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
          resize_keyboard: true
        }
      }
    );
  }

  private getProductBadge(p: any): string {
    if (!p) return '';
    if (p.panelType === 'all') return '🚀 ';
    if (
      p.panelType === 'both' ||
      p.panelType === 'sanaei_rebecca' ||
      p.panelType === 'sanaei_mrocean' ||
      p.panelType === 'rebecca_mrocean' ||
      p.panelType === 'sanaei_panel4' ||
      p.panelType === 'rebecca_panel4' ||
      p.panelType === 'mrocean_panel4' ||
      p.panelType === 'sanaei_panel5' ||
      p.panelType === 'rebecca_panel5' ||
      p.panelType === 'mrocean_panel5' ||
      p.panelType === 'panel4_panel5' ||
      p.panelType === 'sanaei_panel6' ||
      p.panelType === 'rebecca_panel6' ||
      p.panelType === 'mrocean_panel6' ||
      p.panelType === 'panel4_panel6' ||
      p.panelType === 'panel5_panel6' ||
      (typeof p.panelType === 'string' && p.panelType.includes('_'))
    ) {
      return '⚡️ ';
    }
    if (p.panelType === 'panel6') return '🛡️ ';
    if (p.panelType === 'panel5') return '🛡️ ';
    if (p.panelType === 'panel4') return '🔸 ';
    if (p.panelType === 'mrocean') return '🌊 ';
    if (p.panelType === 'rebecca') return '🟣 ';
    if (p.panelType === 'sanaei') return '🔵 ';
    return '💎 ';
  }

  private getResellerProductButtonLabel(seller: User, p: any): string {
    const badge = this.getProductBadge(p);
    const { retailPrice } = this.getProductPricesForSeller(seller, p);
    const unit = p.isPayAsYouGo ? 'تومان/گیگ' : 'تومان';
    return `${badge}${p.name} - ${retailPrice.toLocaleString()} ${unit}`;
  }

  /**
   * Send live service status, traffic, expiry, subscription link, QR code and action buttons to buyer or admin in Bot 2
   */
  public async sendBuyerServiceInfo(
    bot: TelegramBot,
    seller: User,
    targetChatId: number,
    orderOrPurchase: { order?: SellerBotOrder; purchase?: any }
  ) {
    await bot.sendMessage(targetChatId, '⏳ در حال دریافت اطلاعات دقیق، حجم، زمان و لینک ساب از سرور...').catch(() => {});

    try {
      const order = orderOrPurchase.order;
      let purchase = orderOrPurchase.purchase;

      if (!purchase && order) {
        const allSellerPurchases = seller.purchases || [];
        purchase = allSellerPurchases.find(
          (p: any) =>
            (order.deliveredPurchaseId && (p.id === order.deliveredPurchaseId || p.subId === order.deliveredPurchaseId)) ||
            (order.deliveredSubUrl &&
              (p.subUrl === order.deliveredSubUrl ||
                p.sanaeiSubUrl === order.deliveredSubUrl ||
                p.rebeccaSubUrl === order.deliveredSubUrl ||
                p.mroceanSubUrl === order.deliveredSubUrl ||
                p.panel4SubUrl === order.deliveredSubUrl ||
                p.panel5SubUrl === order.deliveredSubUrl ||
                p.panel6SubUrl === order.deliveredSubUrl))
        );
      }

      if (!purchase && order) {
        purchase = {
          id: order.deliveredPurchaseId || order.id,
          name: order.customName || order.productName || 'سرویس اختصاصی',
          price: order.wholesalePrice || 0,
          subUrl: order.deliveredSubUrl || '',
          volumeGb: order.volumeGb || 0,
          durationDays: order.durationDays || 30,
          createdAt: order.approvedAt || order.createdAt
        };
      }

      if (!purchase) {
        await bot.sendMessage(targetChatId, '❌ اطلاعات این سرویس در سرور یافت نشد.');
        return;
      }

      let clientObj: any = null;

      const cleanPId = purchase.id ? String(purchase.id).trim().toLowerCase() : '';
      const targetSubId =
        (purchase.subId ? String(purchase.subId).trim().toLowerCase() : null) ||
        rebecca.extractSubToken(purchase.subUrl) ||
        rebecca.extractSubToken(purchase.sanaeiSubUrl) ||
        rebecca.extractSubToken(purchase.rebeccaSubUrl);

      let effectiveSubUrl = (
        purchase.subUrl ||
        purchase.sanaeiSubUrl ||
        purchase.rebeccaSubUrl ||
        purchase.mroceanSubUrl ||
        purchase.panel4SubUrl ||
        purchase.panel5SubUrl ||
        purchase.panel6SubUrl ||
        order?.deliveredSubUrl ||
        ''
      ).trim();

      if (effectiveSubUrl.includes('/sub/sub/')) {
        effectiveSubUrl = effectiveSubUrl.replace(/\/sub\/sub\//g, '/sub/');
      }

      const isCombo = isComboPurchase(purchase);

      // 1. Live subscription header inquiry FIRST for single-panel purchases
      if (effectiveSubUrl && !isCombo) {
        try {
          const liveSub = await fetchSubscriptionLiveInfo(effectiveSubUrl);
          if (liveSub) {
            clientObj = {
              id: purchase.id || targetSubId,
              subId: targetSubId || purchase.id,
              up: liveSub.upload,
              down: liveSub.download,
              totalUsed: liveSub.totalUsed,
              total: liveSub.total,
              expiryTime: liveSub.expiryTime,
              enable: !purchase.disabled && !purchase.comboQuotaStopped,
              fromLiveSub: true
            };
          }
        } catch (e) {}
      }

      // 2. Query multiPanel for combo aggregation or if live subscription header missed
      let allClients: any[] = [];
      if (!clientObj) {
        try {
          allClients = await multiPanel.getAllClientsWithTraffic();
        } catch (e) {}
      }

      if (!clientObj && allClients && allClients.length > 0) {
        const agg = multiPanel.aggregatePurchaseTraffic(purchase, allClients);
        if (agg.matchedClients.length > 0) {
          const volGbNum = Number(order?.volumeGb || purchase.volumeGb || 0);
          clientObj = {
            id: purchase.id || targetSubId,
            subId: targetSubId || purchase.id,
            up: agg.totalUp,
            down: agg.totalDown,
            totalUsed: agg.totalUsed,
            total: (!purchase.isPayAsYouGo && volGbNum > 0) ? Math.round(volGbNum * 1024 * 1024 * 1024) : agg.maxTotalLimit,
            expiryTime: agg.minExpiryTime,
            enable: agg.anyEnabled && !purchase.disabled && !purchase.comboQuotaStopped
          };
          if (isCombo) {
            purchase.perPanelUsedBytes = agg.perPanelUsedBytes;
          }
        }
      }

      if (!clientObj && isCombo && purchase.unifiedSubUrl) {
        try {
          const liveSub = await fetchSubscriptionLiveInfo(purchase.unifiedSubUrl);
          if (liveSub) {
            clientObj = {
              id: purchase.id || targetSubId,
              subId: targetSubId || purchase.id,
              up: liveSub.upload,
              down: liveSub.download,
              totalUsed: liveSub.totalUsed,
              total: liveSub.total,
              expiryTime: liveSub.expiryTime,
              enable: !purchase.disabled && !purchase.comboQuotaStopped,
              fromLiveSub: true
            };
          }
        } catch (e) {}
      }

      if (!clientObj && (purchase.panel5Details?.username || purchase.panel5SubUrl || purchase.panelType === 'panel5')) {
        try {
          const p5Name = purchase.panel5Details?.username || purchase.id;
          if (p5Name) {
            const p5Cl = await panel5.getClient(p5Name);
            if (p5Cl) {
              clientObj = {
                id: p5Cl.username || p5Cl.id,
                up: p5Cl.up || 0,
                down: p5Cl.down || 0,
                totalUsed: p5Cl.totalUsed || 0,
                total: p5Cl.total || 0,
                expiryTime: p5Cl.expiryTime || 0,
                enable: p5Cl.enable
              };
            }
          }
        } catch (e) {}
      }

      if (!clientObj && (purchase.panel6Details?.username || purchase.panel6SubUrl || purchase.panelType === 'panel6')) {
        try {
          const p6Name = purchase.panel6Details?.username || purchase.id;
          if (p6Name) {
            const p6Cl = await panel6.getClient(p6Name);
            if (p6Cl) {
              clientObj = {
                id: p6Cl.username || p6Cl.id,
                up: p6Cl.up || 0,
                down: p6Cl.down || 0,
                totalUsed: p6Cl.totalUsed || 0,
                total: p6Cl.total || 0,
                expiryTime: p6Cl.expiryTime || 0,
                enable: p6Cl.enable
              };
            }
          }
        } catch (e) {}
      }

      // Update stored usage on seller's purchase if available
      if (clientObj && seller.purchases) {
        const currentUsed = clientObj.totalUsed || (clientObj.up || 0) + (clientObj.down || 0);
        const foundP = seller.purchases.find((p: any) => p.id === purchase.id);
        if (foundP) {
          foundP.lastUsedBytes = currentUsed;
          db.saveUser(seller);
        }
      }

      // Volume calculation
      let totalVolStr = '';
      let usedVolStr = '';
      let remainingVolStr = '';
      let progressBar = '';
      let isExpired = false;

      let totalBytes = 0;
      const volGbNum = Number(order?.volumeGb || purchase.volumeGb || 0);
      if (volGbNum > 0) {
        totalBytes = volGbNum * 1024 * 1024 * 1024;
      } else if (clientObj && clientObj.total > 0) {
        totalBytes = clientObj.total;
      }

      if (totalBytes > 0) {
        const totalGb = (totalBytes / (1024 * 1024 * 1024)).toFixed(2);
        totalVolStr = `${totalGb} گیگابایت`;

        const usedBytes = clientObj
          ? clientObj.totalUsed || (clientObj.up || 0) + (clientObj.down || 0)
          : purchase.lastUsedBytes || 0;

        let usedDisplay = '';
        if (usedBytes >= 1024 * 1024 * 1024) {
          usedDisplay = `${(usedBytes / (1024 * 1024 * 1024)).toFixed(2)} گیگابایت`;
        } else {
          usedDisplay = `${(usedBytes / (1024 * 1024)).toFixed(1)} مگابایت`;
        }

        let upDownStr = '';
        if (clientObj) {
          const upMb = ((clientObj.up || 0) / (1024 * 1024)).toFixed(1);
          const downMb = ((clientObj.down || 0) / (1024 * 1024)).toFixed(1);
          upDownStr = `(⬇️ ${downMb} MB | ⬆️ ${upMb} MB)`;
        }
        usedVolStr = `${usedDisplay} ${upDownStr}`.trim();

        const remBytes = Math.max(0, totalBytes - usedBytes);
        const remGb = (remBytes / (1024 * 1024 * 1024)).toFixed(2);
        const pctUsed = Math.min(100, Math.max(0, Math.round((usedBytes / totalBytes) * 100)));
        const pctRem = 100 - pctUsed;

        if (remBytes <= 0) {
          remainingVolStr = '❌ ۰ گیگابایت (حجم پایان یافته)';
          isExpired = true;
        } else {
          remainingVolStr = `${remGb} گیگابایت (${pctRem}٪ باقیمانده)`;
        }

        const filledBlocks = Math.min(10, Math.max(0, Math.round(pctUsed / 10)));
        const emptyBlocks = 10 - filledBlocks;
        progressBar = `▫️ <b>وضعیت مصرف:</b> [${'🔴'.repeat(filledBlocks)}${'🟢'.repeat(emptyBlocks)}] (${pctUsed}٪ مصرف شده)`;
      } else {
        totalVolStr = volGbNum ? `${volGbNum} گیگابایت` : 'نامحدود';
        usedVolStr = '۰ مگابایت';
        remainingVolStr = totalVolStr;
      }

      // Time / Expiry calculation
      let remainingTimeStr = '';
      let expiryDateStr = '';
      let expTime = Number(clientObj && clientObj.expiryTime !== undefined ? clientObj.expiryTime : 0);
      if (expTime > 0 && expTime < 10000000000) {
        expTime = expTime * 1000;
      }

      if (expTime > 0) {
        const remainingMs = expTime - Date.now();
        if (remainingMs <= 0) {
          remainingTimeStr = '❌ منقضی شده';
          isExpired = true;
        } else {
          const days = Math.floor(remainingMs / 86400000);
          const hours = Math.floor((remainingMs % 86400000) / 3600000);
          const mins = Math.floor((remainingMs % 3600000) / 60000);
          if (days > 0) remainingTimeStr = `${days} روز و ${hours} ساعت باقیمانده`;
          else if (hours > 0) remainingTimeStr = `${hours} ساعت و ${mins} دقیقه باقیمانده`;
          else remainingTimeStr = `${mins} دقیقه باقیمانده`;
        }
        const expDate = new Date(expTime);
        expiryDateStr = `${expDate.toLocaleDateString('fa-IR')} (ساعت ${expDate.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })})`;
      } else if (expTime < 0) {
        let days = Math.abs(expTime) > 86400000 ? Math.round(Math.abs(expTime) / 86400000) : Math.round(Math.abs(expTime) / 86400);
        if (days <= 0) days = order?.durationDays || purchase.durationDays || 30;
        remainingTimeStr = `${days} روز (شروع شمارش پس از اولین اتصال)`;
        expiryDateStr = 'پس از اولین اتصال فعال می‌شود';
      } else {
        const durDays = Number(order?.durationDays || purchase.durationDays || 0);
        const baseDateStr = purchase.expiryDate || order?.approvedAt || purchase.createdAt || order?.createdAt;
        if (purchase.expiryDate) {
          const pExp = new Date(purchase.expiryDate).getTime();
          const remMs = pExp - Date.now();
          if (remMs <= 0) {
            remainingTimeStr = '❌ منقضی شده';
            isExpired = true;
          } else {
            const days = Math.floor(remMs / 86400000);
            const hours = Math.floor((remMs % 86400000) / 3600000);
            remainingTimeStr = `${days} روز و ${hours} ساعت باقیمانده`;
          }
          const expDate = new Date(pExp);
          expiryDateStr = `${expDate.toLocaleDateString('fa-IR')}`;
        } else if (durDays > 0 && baseDateStr) {
          const createTime = new Date(baseDateStr).getTime();
          const calcExp = createTime + durDays * 86400000;
          const remMs = calcExp - Date.now();
          if (remMs <= 0) {
            remainingTimeStr = '❌ منقضی شده';
            isExpired = true;
          } else {
            const days = Math.floor(remMs / 86400000);
            const hours = Math.floor((remMs % 86400000) / 3600000);
            remainingTimeStr = `${days} روز و ${hours} ساعت باقیمانده`;
          }
          const expDate = new Date(calcExp);
          expiryDateStr = `${expDate.toLocaleDateString('fa-IR')}`;
        } else {
          remainingTimeStr = 'نامحدود';
          expiryDateStr = 'همیشگی';
        }
      }

      let statusText = '🟢 فعال و متصل';
      if (purchase.comboQuotaStopped) {
        statusText = '🔴 متوقف شده (اتمام حجم تجمیعی)';
      } else if (clientObj && clientObj.enable === false) {
        statusText = '🔴 غیرفعال';
      } else if (isExpired) {
        statusText = '⚠️ نیاز به تمدید (حجم یا زمان پایان یافته)';
      }

      const { combinedText: linksAndSamplesText } = await formatPurchaseLinksAndConfigsHtml(purchase, { cleanLabels: true });
      if (purchase.unifiedSubUrl && purchase.comboSubMode !== 'all_separate') {
        effectiveSubUrl = purchase.unifiedSubUrl;
      }
      const linksText = linksAndSamplesText || (effectiveSubUrl
        ? `🔗 <b>لینک اختصاصی سابسکریپشن:</b>\n<code>${escapeHtml(effectiveSubUrl)}</code>\n\n`
        : '');

      const displayTitle = order?.customName || purchase.customName || order?.productName || purchase.name || 'سرویس اختصاصی';
      const refKey = order ? order.id : purchase.id;

      const headerStats =
        `🔑 <b>اطلاعات کامل سرویس (${escapeHtml(displayTitle)})</b>\n\n` +
        `📋 <b>شناسه سرویس:</b> <code>${escapeHtml(String(purchase.id || refKey))}</code>\n` +
        `🔰 <b>وضعیت اکانت:</b> ${statusText}\n\n` +
        `📊 <b>اطلاعات حجم سرویس:</b>\n` +
        `▫️ <b>کل حجم:</b> ${totalVolStr}\n` +
        `▫️ <b>حجم مصرف شده:</b> ${usedVolStr}\n` +
        `▫️ <b>حجم باقیمانده:</b> <b>${remainingVolStr}</b>\n` +
        (progressBar ? `${progressBar}\n\n` : '\n') +
        `⏳ <b>اطلاعات زمان و انقضا:</b>\n` +
        `▫️ <b>زمان باقیمانده:</b> <b>${remainingTimeStr}</b>\n` +
        `▫️ <b>تاریخ انقضا:</b> ${expiryDateStr}\n\n`;

      const footerGuide =
        `💡 <i>با لمس هر لینک یا کانفیگ بالا، به صورت خودکار در حافظه کپی می‌شود.</i>\n\n` +
        `📱 <b>راهنمای اتصال:</b>\n` +
        `۱. بارکد QR بالا را اسکن کرده یا لینک‌های سابسکریپشن / کانفیگ‌های مستقیم را کپی و اضافه نمایید.\n` +
        `۲. در نرم‌افزار (V2rayNG / Streisand / V2rayN / Sing-box / Shadowrocket) گزینه <b>Update Subscription</b> را بزنید.`;

      const caption = headerStats + linksText + footerGuide;

      const isViewerSellerAdmin =
        targetChatId === seller.chatId ||
        (seller.sellerBot?.adminChatId && targetChatId === Number(seller.sellerBot.adminChatId));

      const inlineButtons: any[][] = [
        [
          { text: '🔄 بروزرسانی وضعیت لحظه‌ای', callback_data: `refresh_srv_${refKey}`, style: 'primary' },
          { text: '⚙️ دریافت کانفیگ مستقیم', callback_data: `direct_srv_${refKey}`, style: 'primary' }
        ],
        [
          { text: '♻️ تمدید همین سرویس (شارژ مجدد حجم و زمان)', callback_data: `renew_srv_${refKey}`, style: 'success' }
        ]
      ];

      if (isViewerSellerAdmin) {
        inlineButtons.push([
          { text: '👑 تمدید مستقیم همکار (با نرخ عمده)', callback_data: `admin_direct_renew_${refKey}`, style: 'primary' },
          { text: '🚫 ابطال و توقف سرویس (<1GB رایگان)', callback_data: `admin_cancel_srv_${refKey}`, style: 'danger' }
        ]);
      }

      inlineButtons.push([
        { text: '📋 بازگشت به لیست سرویس‌های من', callback_data: 'my_services_list', style: 'danger' }
      ]);

      let fullDeliveredViaPhoto = false;
      if (effectiveSubUrl) {
        try {
          const buffer = await QRCode.toBuffer(effectiveSubUrl, { width: 450, margin: 2 });
          if (caption.length <= 1024) {
            await bot.sendPhoto(targetChatId, buffer, {
              caption,
              parse_mode: 'HTML',
              reply_markup: { inline_keyboard: inlineButtons }
            });
            fullDeliveredViaPhoto = true;
          } else {
            const qrShortCaption = `${headerStats}📱 <i>لینک‌های سرویس و کانفیگ‌های مستقیم در پیام بعدی ارسال شد 👇</i>`;
            await bot.sendPhoto(targetChatId, buffer, {
              caption: qrShortCaption.length <= 1024 ? qrShortCaption : `🔑 <b>${escapeHtml(displayTitle)}</b>\n📱 <i>لینک‌ها و کانفیگ‌ها در پیام زیر ارسال شد 👇</i>`,
              parse_mode: 'HTML'
            });
          }
        } catch (err) {}
      }

      if (!fullDeliveredViaPhoto) {
        const chunks = splitTelegramHtmlChunks(caption, 3850);
        for (let i = 0; i < chunks.length; i++) {
          const isLast = i === chunks.length - 1;
          await bot.sendMessage(targetChatId, chunks[i], {
            parse_mode: 'HTML',
            disable_web_page_preview: true,
            ...(isLast ? { reply_markup: { inline_keyboard: inlineButtons } } : {})
          });
        }
      }
    } catch (err: any) {
      await bot.sendMessage(targetChatId, `❌ خطا در استعلام وضعیت سرویس: ${err?.message || err}`).catch(() => {});
    }
  }

  /**
   * Attach handlers to a Reseller Child Bot instance
   */
  private attachBotHandlers(bot: TelegramBot, sellerChatId: number) {
    const getSessionKey = (buyerChatId: number) => `${sellerChatId}_${buyerChatId}`;

    const getMainKeyboard = (seller: User, isUserAdmin: boolean = false) => {
      const cfg = seller.sellerBot || ({} as SellerBotConfig);
      const keyboard: any[][] = [];

      const firstRow: any[] = [];
      if (cfg.freeTestEnabled !== false) {
        firstRow.push({ text: '🎁 تست رایگان', style: 'primary' });
      }
      firstRow.push({ text: '🛒 خرید سرویس', style: 'success' });
      keyboard.push(firstRow);

      keyboard.push([
        { text: '⚡ خرید حجم دلخواه', style: 'success' },
        { text: '📋 لیست خریدهای من', style: 'primary' }
      ]);

      keyboard.push([
        { text: '👤 پروفایل و موجودی', style: 'primary' },
        { text: '💳 افزایش موجودی', style: 'success' }
      ]);

      keyboard.push([
        { text: '🔗 زیرمجموعه‌گیری', style: 'success' },
        { text: '📞 پشتیبانی و راهنما', style: 'success' }
      ]);

      if (isUserAdmin) {
        keyboard.push([{ text: '👑 پنل مدیریت ربات و پنل همکار (ویژه شما)', style: 'danger' }]);
      }

      return {
        keyboard,
        resize_keyboard: true
      };
    };

    const getAvailableProductsForReseller = (seller: User) => {
      const state = db.getState();
      const allCategories = state.categories || [];
      const activeCategories = allCategories.filter(c => c && !c.disabled);
      const hasCategories = allCategories.length > 0;

      const activeProducts = (state.products || []).filter(p => {
        if (!p || p.disabled) return false;
        if (p.categoryId) {
          const cat = activeCategories.find(
            c =>
              String(c.id).trim().toLowerCase() === String(p.categoryId).trim().toLowerCase() ||
              String(c.name).trim().toLowerCase() === String(p.categoryId).trim().toLowerCase()
          );
          return !!cat;
        }
        // If categories exist in the main bot, uncategorized ("سایر محصولات") products are hidden
        if (hasCategories) return false;
        return true;
      });
      if (seller.showCustomPricesOnly) {
        return activeProducts.filter(
          p =>
            (seller.sellerBot?.customRetailPrices && seller.sellerBot.customRetailPrices[p.id] !== undefined) ||
            (seller.customDisplayPrices && seller.customDisplayPrices[p.id] !== undefined)
        );
      }
      return activeProducts;
    };

    const sendCategoriesOrProductsMenu = async (buyerChatId: number, seller: User, editMsgId?: number) => {
      const state = db.getState();
      const botCfg = seller.sellerBot || ({} as SellerBotConfig);
      const activeProducts = getAvailableProductsForReseller(seller);

      if (activeProducts.length === 0) {
        const emptyText = '⚠️ در حال حاضر محصول فعالی در فروشگاه تعریف نشده است.';
        if (editMsgId) {
          await bot.editMessageText(emptyText, { chat_id: buyerChatId, message_id: editMsgId }).catch(() => {});
        } else {
          await bot.sendMessage(buyerChatId, emptyText);
        }
        return;
      }

      const categories = (state.categories || []).filter(c => c && !c.disabled);
      const activeCatList = categories.filter(c =>
        activeProducts.some(
          p =>
            String(p.categoryId || '').trim().toLowerCase() === String(c.id).trim().toLowerCase() ||
            String(p.categoryId || '').trim().toLowerCase() === String(c.name).trim().toLowerCase()
        )
      );

      if (activeCatList.length > 0) {
        const inline_keyboard: any[][] = activeCatList.map(c => [
          {
            text: `📁 ${c.name}`,
            callback_data: `cat_${c.id}`,
            style: 'primary'
          }
        ]);

        if (state.customVolumeEnabled !== false) {
          inline_keyboard.push([
            {
              text: '⚡ خرید با حجم دلخواه (انتخاب گیگابایت دلخواه)',
              callback_data: 'open_cvol',
              style: 'success'
            }
          ]);
        }

        const menuText = `🛍 <b>منوی خرید اشتراک ${escapeHtml(this.getEffectiveBotName(seller))}</b>\n\nلطفاً دسته‌بندی سرور یا سرویس مورد نظر خود را انتخاب کنید:`;
        if (editMsgId) {
          await bot
            .editMessageText(menuText, {
              chat_id: buyerChatId,
              message_id: editMsgId,
              parse_mode: 'HTML',
              reply_markup: { inline_keyboard }
            })
            .catch(async () => {
              await bot.sendMessage(buyerChatId, menuText, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
            });
        } else {
          await bot.sendMessage(buyerChatId, menuText, {
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard }
          });
        }
      } else {
        const inline_keyboard: any[][] = activeProducts.map(p => [
          {
            text: this.getResellerProductButtonLabel(seller, p),
            callback_data: `select_prod_${p.id}`,
            style: 'success'
          }
        ]);

        if (state.customVolumeEnabled !== false) {
          inline_keyboard.push([
            {
              text: '⚡ خرید با حجم دلخواه (انتخاب گیگابایت دلخواه)',
              callback_data: 'open_cvol',
              style: 'success'
            }
          ]);
        }

        const menuText = `🛍 <b>لیست سرویس‌های فعال ${escapeHtml(this.getEffectiveBotName(seller))}:</b>\n\nلطفاً سرویس مورد نظر خود را جهت خرید انتخاب کنید:`;
        if (editMsgId) {
          await bot
            .editMessageText(menuText, {
              chat_id: buyerChatId,
              message_id: editMsgId,
              parse_mode: 'HTML',
              reply_markup: { inline_keyboard }
            })
            .catch(async () => {
              await bot.sendMessage(buyerChatId, menuText, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
            });
        } else {
          await bot.sendMessage(buyerChatId, menuText, {
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard }
          });
        }
      }
    };

    const getEffectiveForceJoinChannels = (seller: User): { id: string; name: string; url: string }[] => {
      const botCfg = seller.sellerBot || ({} as SellerBotConfig);
      const list = [...(botCfg.forceJoinChannels || [])];
      if (list.length === 0 && botCfg.channelUsername) {
        const cleanCh = botCfg.channelUsername
          .replace(/^https?:\/\/t\.me\//i, '')
          .replace(/^@/, '')
          .trim();
        if (cleanCh) {
          list.push({
            id: `@${cleanCh}`,
            name: `📢 عضویت در کانال ${this.getEffectiveBotName(seller)}`,
            url: `https://t.me/${cleanCh}`
          });
        }
      }
      return list;
    };

    const checkBuyerForceJoin = async (buyerChatId: number, seller: User): Promise<boolean> => {
      const botCfg = seller.sellerBot || ({} as SellerBotConfig);
      if (!botCfg.forceJoinEnabled) return true;
      const channels = getEffectiveForceJoinChannels(seller);
      if (channels.length === 0) return true;

      const cacheKey = `${sellerChatId}_${buyerChatId}`;
      const cachedAt = this.forceJoinCache.get(cacheKey);
      if (cachedAt && Date.now() - cachedAt < 2 * 60 * 1000) {
        return true;
      }

      const notJoined: { id: string; name: string; url: string }[] = [];
      for (const ch of channels) {
        let chId = (ch.id || '').trim();
        if (!chId) continue;
        if (!chId.startsWith('@') && !chId.startsWith('-100') && isNaN(Number(chId))) {
          chId = '@' + chId;
        }
        try {
          const member = await withTimeoutSafe(bot.getChatMember(chId, buyerChatId), 3500);
          if (['left', 'kicked'].includes(member.status)) {
            notJoined.push(ch);
          }
        } catch (err: any) {
          console.warn(`[ResellerBot @${sellerChatId}] ForceJoin check error on channel ${chId}:`, err?.message || err);
        }
      }

      if (notJoined.length > 0) {
        const inline_keyboard: any[][] = notJoined.map(c => [
          {
            text: `📢 ${c.name || 'عضویت در کانال'}`,
            url: c.url,
            style: 'primary'
          }
        ]);
        inline_keyboard.push([
          {
            text: '✅ عضو شدم (بررسی عضویت)',
            callback_data: 'check_reseller_fj',
            style: 'success'
          }
        ]);

        await bot
          .sendMessage(
            buyerChatId,
            `⚠️ <b>کاربر گرامی، برای استفاده از خدمات ربات «${escapeHtml(this.getEffectiveBotName(seller))}»، ابتدا در کانال زیر عضو شوید:</b>\n\n` +
              `پس از عضویت در کانال، روی دکمه شیشه‌ای <b>«✅ عضو شدم (بررسی عضویت)»</b> کلیک نمایید:`,
            {
              parse_mode: 'HTML',
              reply_markup: { inline_keyboard }
            }
          )
          .catch(() => {});
        return false;
      }

      this.forceJoinCache.set(cacheKey, Date.now());
      return true;
    };

    const sendForceJoinMenu = async (adminChatId: number, seller: User, editMsgId?: number) => {
      const botCfg = seller.sellerBot || ({} as SellerBotConfig);
      const channels = getEffectiveForceJoinChannels(seller);
      const isEnabled = !!botCfg.forceJoinEnabled;
      const botUserDisplay = botCfg.botUsername ? `@${botCfg.botUsername}` : 'ربات خودتان';

      let msg =
        `🔐 <b>تنظیمات عضویت اجباری کانال (ادد اجباری) در ربات شما</b>\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `📌 <b>وضعیت فعلی قفل کانال:</b> ${isEnabled ? '🟢 <b>فعال</b>' : '🔴 <b>غیرفعال</b>'}\n` +
        `📢 <b>تعداد کانال‌های ثبت‌شده:</b> <b>${channels.length} کانال</b>\n\n`;

      if (channels.length > 0) {
        msg += `📋 <b>لیست کانال‌های عضویت اجباری شما:</b>\n`;
        channels.forEach((ch, idx) => {
          msg += `${idx + 1}. <b>${escapeHtml(ch.name)}</b> (<code>${escapeHtml(ch.id)}</code>)\n🔗 ${escapeHtml(ch.url)}\n`;
        });
        msg += `\n`;
      } else {
        msg += `ℹ️ <i>هنوز کانالی برای عضویت اجباری ثبت نکرده‌اید.</i>\n\n`;
      }

      msg +=
        `⚠️ <b>نکته بسیار مهم:</b>\n` +
        `برای اینکه ربات بتواند عضو بودن مشتریان در کانال شما را بررسی کند، حتماً باید <b>${escapeHtml(botUserDisplay)}</b> را در کانال تلگرام خودتان <b>Admin (مدیر)</b> کنید.`;

      const inline_keyboard: any[][] = [
        [
          {
            text: isEnabled ? '🔴 غیرفعال کردن عضویت اجباری' : '🟢 فعال کردن عضویت اجباری',
            callback_data: 'admin_toggle_fj',
            style: isEnabled ? 'danger' : 'success'
          }
        ],
        [
          {
            text: '➕ افزودن کانال جدید به عضویت اجباری',
            callback_data: 'admin_add_fj_start',
            style: 'primary'
          }
        ]
      ];

      channels.forEach((ch, idx) => {
        inline_keyboard.push([
          {
            text: `🗑 حذف کانال: ${ch.name} (${ch.id})`,
            callback_data: `admin_del_fj_${idx}`,
            style: 'danger'
          }
        ]);
      });

      inline_keyboard.push([
        { text: '🔙 بازگشت به پنل مدیریت', callback_data: 'admin_main', style: 'primary' }
      ]);

      if (editMsgId) {
        await bot
          .editMessageText(msg, {
            chat_id: adminChatId,
            message_id: editMsgId,
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard }
          })
          .catch(async () => {
            await bot.sendMessage(adminChatId, msg, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
          });
      } else {
        await bot.sendMessage(adminChatId, msg, {
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard }
        });
      }
    };

    const sendMyServicesList = async (buyerChatId: number, seller: User, page: number = 0, editMsgId?: number) => {
      try {
        const botCfg = seller.sellerBot || ({} as SellerBotConfig);
        // Combine unique services by deliveredPurchaseId or deliveredSubUrl so renewed services don't duplicate
        const approvedOrders = (botCfg.orders || []).filter(
          o => o.buyerChatId === buyerChatId && o.status === 'approved' && o.type !== 'deposit' && (o.deliveredSubUrl || o.deliveredPurchaseId)
        );

        if (approvedOrders.length === 0) {
          await bot.sendMessage(buyerChatId, '❌ شما تاکنون هیچ سرویس فعالی خریداری نکرده‌اید.');
          return;
        }

        // Deduplicate by deliveredPurchaseId or deliveredSubUrl (keep latest order metadata)
        const uniqueMap = new Map<string, SellerBotOrder>();
        for (const ord of approvedOrders) {
          const key = ord.deliveredPurchaseId || ord.deliveredSubUrl || ord.id;
          uniqueMap.set(key, ord);
        }
        const myOrders = Array.from(uniqueMap.values()).sort((a, b) => {
          const ta = a?.createdAt ? new Date(a.createdAt).getTime() : 0;
          const tb = b?.createdAt ? new Date(b.createdAt).getTime() : 0;
          return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
        });

        const pageSize = 6;
        const totalPages = Math.max(1, Math.ceil(myOrders.length / pageSize));
        const safePage = Math.max(0, Math.min(Number(page) || 0, totalPages - 1));
        const start = safePage * pageSize;
        const slice = myOrders.slice(start, start + pageSize);

        let msgText = `📋 <b>لیست سرویس‌های فعال شما</b> (${myOrders.length} سرویس | صفحه ${safePage + 1} از ${totalPages}):\n\nبرای مشاهده جزئیات لحظه‌ای حجم، زمان باقیمانده، لینک سابسکریپشن و تمدید هر سرویس، روی دکمه آن کلیک کنید:\n\n`;
        const inline_keyboard: any[][] = [];

        slice.forEach((ord, idx) => {
          const num = start + idx + 1;
          const rawTitle = ord.customName || ord.productName || `سرویس ${num}`;
          const title = rawTitle.length > 36 ? rawTitle.slice(0, 36) + '…' : rawTitle;
          let dateStr = 'نامشخص';
          if (ord.createdAt) {
            const d = new Date(ord.createdAt);
            if (!isNaN(d.getTime())) {
              try { dateStr = d.toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran' }); } catch { dateStr = d.toLocaleDateString('fa-IR'); }
            }
          }
          msgText += `🔹 <b>${num}- ${escapeHtml(title)}</b>\n💰 مبلغ: ${(ord.retailPrice || 0).toLocaleString()} تومان | 📅 تاریخ: ${dateStr}\n──────────────\n`;
          inline_keyboard.push([
            {
              text: `🔍 جزئیات و تمدید (${num})`,
              callback_data: `view_srv_${ord.id}`,
              style: 'primary'
            }
          ]);
        });

        if (totalPages > 1) {
          const navRow: any[] = [];
          if (safePage > 0) navRow.push({ text: '◀️ صفحه قبل', callback_data: `my_services_page_${safePage - 1}` });
          navRow.push({ text: `صفحه ${safePage + 1} از ${totalPages}`, callback_data: `my_services_page_${safePage}` });
          if (safePage < totalPages - 1) navRow.push({ text: 'صفحه بعد ▶️', callback_data: `my_services_page_${safePage + 1}` });
          inline_keyboard.push(navRow);
        }

        const opts: any = {
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard }
        };
        if (editMsgId) {
          try {
            await bot.editMessageText(msgText, { chat_id: buyerChatId, message_id: editMsgId, ...opts });
            return;
          } catch {}
        }
        await bot.sendMessage(buyerChatId, msgText, opts);
      } catch (err: any) {
        console.error('[ResellerBot] sendMyServicesList error:', err?.message || err);
        await bot.sendMessage(buyerChatId, '❌ خطا در نمایش لیست سرویس‌ها. لطفاً مجدداً تلاش کنید.').catch(() => {});
      }
    };

    const getMergedBuyersList = (seller: User) => {
      const botCfg = seller.sellerBot || ({} as SellerBotConfig);
      const map = new Map<number, any>();

      for (const b of botCfg.buyers || []) {
        const cid = Number(b.chatId);
        if (!cid || isNaN(cid)) continue;
        map.set(cid, {
          chatId: cid,
          name: b.name || 'کاربر',
          username: b.username || '',
          balance: Number(b.balance) || 0,
          joinedAt: b.joinedAt || '',
          testUsed: !!b.testUsed,
          referralCount: b.referralCount || 0,
          referralEarnings: b.referralEarnings || 0,
          ordersCount: 0,
          approvedServicesCount: 0,
          totalSpentToman: 0,
          lastOrderAt: b.joinedAt || ''
        });
      }

      for (const o of botCfg.orders || []) {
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
            testUsed: o.type === 'free_test',
            referralCount: 0,
            referralEarnings: 0,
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

    const resolveTargetBuyer = (seller: User, rawInput: string): { chatId: number; buyer: any | null } | null => {
      const cleaned = normalizeDigitsToEnglish(String(rawInput || '')).trim();
      if (!cleaned) return null;
      const merged = getMergedBuyersList(seller);
      const digitsOnly = cleaned.replace(/\s+/g, '');
      if (/^\d+$/.test(digitsOnly)) {
        const targetId = Number(digitsOnly);
        if (!targetId || isNaN(targetId) || targetId <= 0) return null;
        const found = merged.find(b => Number(b.chatId) === targetId) || null;
        return { chatId: targetId, buyer: found };
      }
      const handle = cleaned.replace(/^@/, '').trim().toLowerCase();
      if (!handle) return null;
      const byUsername = merged.find(b => String(b.username || '').replace(/^@/, '').trim().toLowerCase() === handle);
      if (byUsername) {
        return { chatId: Number(byUsername.chatId), buyer: byUsername };
      }
      return null;
    };

    const sendAdminBuyersMenu = async (adminChatId: number, seller: User, page = 0, editMsgId?: number) => {
      const merged = getMergedBuyersList(seller);
      const pageSize = 12;
      const totalPages = Math.max(1, Math.ceil(merged.length / pageSize));
      const safePage = Math.max(0, Math.min(page, totalPages - 1));
      const slice = merged.slice(safePage * pageSize, (safePage + 1) * pageSize);

      let textOut = `👥 <b>مدیریت مشتریان و استعلام سوابق (${merged.length} نفر):</b>\n\n`;
      if (merged.length === 0) {
        textOut += `ℹ️ هنوز هیچ کاربری در این ربات ثبت نشده است.\nمی‌توانید از دکمه‌های زیر با وارد کردن <b>آیدی عددی</b> کاربر، موجودی کیف پولش را شارژ کنید، پیام بفرستید یا سوابق را بررسی نمایید:`;
      } else {
        textOut += `صفحه <b>${safePage + 1}</b> از <b>${totalPages}</b>\nبرای مشاهده <b>تمامی خریدهای قبلی</b>، <b>ارسال پیام مستقیم</b> یا <b>شارژ موجودی پول</b>، مشتری را انتخاب کنید یا آیدی/یوزرنیم او را جستجو نمایید:`;
      }

      const inline_keyboard: any[][] = [
        [
          { text: '🔍 جستجو و سوابق با آیدی/یوزرنیم', callback_data: 'admin_search_buyer_by_id', style: 'success' },
          { text: '💳 شارژ مستقیم کاربر خاص', callback_data: 'admin_quick_charge_by_id', style: 'primary' }
        ],
        [
          { text: '✉️ ارسال پیام به کاربر خاص', callback_data: 'admin_dm_buyer_start', style: 'primary' },
          { text: '🎁 شارژ موجودی کل کاربران', callback_data: 'admin_charge_all_buyers_start', style: 'success' }
        ]
      ];

      slice.forEach(b => {
        const namePart = b.name && b.name !== 'کاربر' ? b.name : (b.username ? `@${b.username}` : 'کاربر');
        const label = `👤 ${namePart} | ${b.chatId} | ${(b.balance || 0).toLocaleString()} ت (${b.ordersCount} خرید)`;
        inline_keyboard.push([
          { text: label.slice(0, 62), callback_data: `admin_buyer_${b.chatId}`, style: 'primary' }
        ]);
      });

      if (totalPages > 1) {
        const navRow: any[] = [];
        if (safePage > 0) navRow.push({ text: '◀️ صفحه قبل', callback_data: `admin_buyers_page_${safePage - 1}`, style: 'primary' });
        if (safePage < totalPages - 1) navRow.push({ text: 'صفحه بعد ▶️', callback_data: `admin_buyers_page_${safePage + 1}`, style: 'primary' });
        if (navRow.length > 0) inline_keyboard.push(navRow);
      }

      inline_keyboard.push([{ text: '🔙 بازگشت به پنل مدیریت', callback_data: 'admin_main', style: 'danger' }]);

      if (editMsgId) {
        await bot.editMessageText(textOut, {
          chat_id: adminChatId,
          message_id: editMsgId,
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard }
        }).catch(async () => {
          await bot.sendMessage(adminChatId, textOut, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
        });
      } else {
        await bot.sendMessage(adminChatId, textOut, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
      }
    };

    const sendBuyerDetailByChatId = async (adminChatId: number, seller: User, targetId: number, page = 0, editMsgId?: number) => {
      const botCfg = seller.sellerBot || ({} as SellerBotConfig);
      const b = (botCfg.buyers || []).find(item => Number(item.chatId) === targetId);
      const allOrders = (botCfg.orders || [])
        .filter(o => Number(o.buyerChatId) === targetId)
        .sort((a, z) => new Date(z.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

      const linkedPurchaseIds = new Set(allOrders.map(o => o.deliveredPurchaseId).filter(Boolean));
      const linkedSubUrls = new Set(allOrders.map(o => o.deliveredSubUrl).filter(Boolean));
      const extraPurchases = (seller.purchases || []).filter((p: any) => {
        if (!p || p.isDeleted) return false;
        if (linkedPurchaseIds.has(p.id)) return false;
        const pSub = p.subUrl || p.mroceanSubUrl || p.sanaeiSubUrl || p.rebeccaSubUrl || p.panel4SubUrl || p.panel5SubUrl || p.panel6SubUrl;
        if (pSub && linkedSubUrls.has(pSub)) return false;
        const hay = `${p.customName || ''} ${p.name || ''} ${p.id || ''}`;
        return hay.includes(String(targetId));
      });

      type HistoryEntry = {
        kind: 'order' | 'purchase';
        id: string;
        title: string;
        typeLabel: string;
        statusLabel: string;
        status: string;
        price: number;
        volumeGb: number;
        createdAt: string;
        hasService: boolean;
        order?: SellerBotOrder;
      };

      const history: HistoryEntry[] = [];
      for (const ord of allOrders) {
        const typeMap: Record<string, string> = {
          product: 'خرید سرویس',
          custom_volume: 'حجم دلخواه',
          renew: 'تمدید سرویس',
          free_test: 'تست رایگان',
          deposit: 'شارژ کیف پول'
        };
        const statusMap: Record<string, string> = {
          approved: '✅ موفق',
          pending: '⏳ در انتظار تایید',
          rejected: '❌ رد شده'
        };
        history.push({
          kind: 'order',
          id: ord.id,
          title: ord.customName || ord.productName || typeMap[ord.type] || ord.id,
          typeLabel: typeMap[ord.type] || ord.type,
          statusLabel: statusMap[ord.status] || ord.status,
          status: ord.status,
          price: Number(ord.retailPrice) || 0,
          volumeGb: Number(ord.volumeGb) || 0,
          createdAt: ord.createdAt || '',
          hasService: ord.type !== 'deposit' && !!(ord.deliveredPurchaseId || ord.deliveredSubUrl),
          order: ord
        });
      }
      for (const p of extraPurchases) {
        history.push({
          kind: 'purchase',
          id: p.id,
          title: p.customName || p.name || p.id,
          typeLabel: 'سرویس پنل همکار',
          statusLabel: p.isCancelled ? '🚫 ابطال‌شده' : (p.disabled ? '🛑 قطع‌شده' : '✅ فعال'),
          status: 'approved',
          price: Number(p.price) || 0,
          volumeGb: Number(p.volumeGb) || 0,
          createdAt: p.createdAt || '',
          hasService: true
        });
      }

      history.sort((a, z) => new Date(z.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

      const displayName = b?.name || allOrders.find(o => o.buyerName)?.buyerName || 'کاربر';
      const displayUser = b?.username || allOrders.find(o => o.buyerUsername)?.buyerUsername || '';
      const walletBalance = Number(b?.balance) || 0;
      const totalApprovedCount = history.filter(h => h.status === 'approved' && h.kind === 'order' && h.order?.type !== 'deposit').length + extraPurchases.length;
      const totalSpent = allOrders.filter(o => o.status === 'approved').reduce((acc, o) => acc + (Number(o.retailPrice) || 0), 0);

      const pageSize = 8;
      const totalPages = Math.max(1, Math.ceil(history.length / pageSize));
      const safePage = Math.max(0, Math.min(page, totalPages - 1));
      const slice = history.slice(safePage * pageSize, (safePage + 1) * pageSize);

      let info =
        `👤 <b>پرونده کامل مشتری (با آیدی عددی):</b>\n\n` +
        `🆔 شناسه عددی: <code>${targetId}</code>\n` +
        `👤 نام: <b>${escapeHtml(displayName)}</b> ${displayUser ? `(@${escapeHtml(displayUser)})` : ''}\n` +
        `💰 موجودی کیف پول فعلی: <b>${walletBalance.toLocaleString()} تومان</b>\n` +
        `🧾 کل سوابق و خریدهای ثبت‌شده: <b>${history.length} مورد</b> (${totalApprovedCount} سرویس)\n` +
        `💵 جمع کل پرداختی‌های تاییدشده: <b>${totalSpent.toLocaleString()} تومان</b>\n` +
        (!b ? `ℹ️ <i>این شناسه هنوز استارت نزده یا قبلاً در لیست مشتریان ثبت نشده بود؛ با زدن دکمه شارژ، حسابش به صورت خودکار ایجاد و شارژ می‌شود.</i>\n` : '') +
        `\n📜 <b>سوابق خریدها (صفحه ${safePage + 1} از ${totalPages}):</b>\n`;

      if (slice.length === 0) {
        info += `<i>هیچ خرید یا تراکنشی برای این آیدی عددی ثبت نشده است.</i>`;
      } else {
        slice.forEach((h, idx) => {
          const num = safePage * pageSize + idx + 1;
          const dateStr = h.createdAt ? new Date(h.createdAt).toLocaleDateString('fa-IR') : '—';
          info += `\n${num}. <b>${escapeHtml(h.title)}</b> [${h.statusLabel}]\n   💳 ${h.price.toLocaleString()} ت | 📅 ${dateStr} | 🆔 <code>${escapeHtml(h.id)}</code>`;
        });
      }

      const inline_keyboard: any[][] = [
        [
          { text: '➕ شارژ موجودی کیف پول', callback_data: `admin_charge_add_${targetId}`, style: 'success' },
          { text: '➖ کسر از کیف پول', callback_data: `admin_charge_sub_${targetId}`, style: 'danger' }
        ],
        [
          { text: '✉️ ارسال پیام به این کاربر', callback_data: `admin_dm_buyer_${targetId}`, style: 'primary' }
        ]
      ];

      slice.forEach(h => {
        if (h.hasService) {
          inline_keyboard.push([
            {
              text: `🔍 مشاهده/تمدید: ${h.title}`.slice(0, 56),
              callback_data: `view_srv_${h.id}`,
              style: 'primary'
            }
          ]);
        } else if (h.kind === 'order' && h.status === 'pending') {
          inline_keyboard.push([
            { text: `✅ تایید (${h.title.slice(0, 22)})`, callback_data: `child_approve_${h.id}`, style: 'success' },
            { text: `❌ رد`, callback_data: `child_reject_${h.id}`, style: 'danger' }
          ]);
        }
      });

      if (totalPages > 1) {
        const navRow: any[] = [];
        if (safePage > 0) navRow.push({ text: '◀️ صفحه قبل', callback_data: `admin_buyer_page_${targetId}_${safePage - 1}`, style: 'primary' });
        if (safePage < totalPages - 1) navRow.push({ text: 'صفحه بعد ▶️', callback_data: `admin_buyer_page_${targetId}_${safePage + 1}`, style: 'primary' });
        if (navRow.length > 0) inline_keyboard.push(navRow);
      }

      inline_keyboard.push([
        { text: '🔍 جستجوی آیدی عددی دیگر', callback_data: 'admin_search_buyer_by_id', style: 'primary' },
        { text: '🔙 لیست مشتریان', callback_data: 'admin_buyers_menu', style: 'danger' }
      ]);

      if (editMsgId) {
        await bot.editMessageText(info, {
          chat_id: adminChatId,
          message_id: editMsgId,
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard }
        }).catch(async () => {
          await bot.sendMessage(adminChatId, info, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
        });
      } else {
        await bot.sendMessage(adminChatId, info, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
      }
    };

    const sendAllConfigsMenu = async (adminChatId: number, seller: User, page = 0, editMsgId?: number) => {
      const botCfg = seller.sellerBot || ({} as SellerBotConfig);
      const purchases = (seller.purchases || []).filter((p: any) => !p.isDeleted).slice().reverse();
      if (purchases.length === 0) {
        const emptyMsg = 'ℹ️ هنوز هیچ کانفیگی ثبت نشده است.';
        const kbd: any = {
          inline_keyboard: [
            [{ text: '🔍 جستجوی سوابق خرید با آیدی عددی', callback_data: 'admin_search_buyer_by_id', style: 'success' }],
            [{ text: '🔙 بازگشت به پنل مدیریت', callback_data: 'admin_main', style: 'danger' }]
          ]
        };
        if (editMsgId) {
          await bot.editMessageText(emptyMsg, { chat_id: adminChatId, message_id: editMsgId, reply_markup: kbd }).catch(async () => {
            await bot.sendMessage(adminChatId, emptyMsg, { reply_markup: kbd });
          });
        } else {
          await bot.sendMessage(adminChatId, emptyMsg, { reply_markup: kbd });
        }
        return;
      }

      const ordersByPurchaseId = new Map<string, SellerBotOrder>();
      for (const o of botCfg.orders || []) {
        if (o.deliveredPurchaseId) ordersByPurchaseId.set(o.deliveredPurchaseId, o);
      }

      const pageSize = 12;
      const totalPages = Math.max(1, Math.ceil(purchases.length / pageSize));
      const safePage = Math.max(0, Math.min(page, totalPages - 1));
      const slice = purchases.slice(safePage * pageSize, (safePage + 1) * pageSize);

      const msg =
        `📋 <b>کل کانفیگ‌ها و خریدهای ثبت‌شده (${purchases.length} مورد):</b>\n` +
        `صفحه <b>${safePage + 1}</b> از <b>${totalPages}</b>\n\n` +
        `جهت مشاهده لینک، بارکد، حجم مصرفی و تمدید روی هر مورد کلیک کنید یا با آیدی عددی مشتری جستجو نمایید:`;

      const inline_keyboard: any[][] = [
        [{ text: '🔍 جستجو و سوابق کامل با آیدی عددی مشتری', callback_data: 'admin_search_buyer_by_id', style: 'success' }]
      ];

      slice.forEach((p: any) => {
        const linkedOrd = ordersByPurchaseId.get(p.id);
        const buyerTag = linkedOrd ? ` | ID:${linkedOrd.buyerChatId}` : '';
        inline_keyboard.push([
          {
            text: `🔑 ${p.customName || p.name || p.id} (${p.volumeGb || 0}GB${buyerTag})`.slice(0, 60),
            callback_data: `view_srv_${p.id}`,
            style: 'primary'
          }
        ]);
      });

      if (totalPages > 1) {
        const navRow: any[] = [];
        if (safePage > 0) navRow.push({ text: '◀️ صفحه قبل', callback_data: `admin_all_configs_page_${safePage - 1}`, style: 'primary' });
        if (safePage < totalPages - 1) navRow.push({ text: 'صفحه بعد ▶️', callback_data: `admin_all_configs_page_${safePage + 1}`, style: 'primary' });
        if (navRow.length > 0) inline_keyboard.push(navRow);
      }

      inline_keyboard.push([{ text: '🔙 بازگشت به پنل مدیریت', callback_data: 'admin_main', style: 'danger' }]);

      if (editMsgId) {
        await bot.editMessageText(msg, {
          chat_id: adminChatId,
          message_id: editMsgId,
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard }
        }).catch(async () => {
          await bot.sendMessage(adminChatId, msg, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
        });
      } else {
        await bot.sendMessage(adminChatId, msg, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
      }
    };

    const sendAdminPanelMenu = async (adminChatId: number, seller: User, editMsgId?: number) => {
      const botCfg = seller.sellerBot || ({} as SellerBotConfig);
      const pendingOrders = (botCfg.orders || []).filter(o => o.status === 'pending');
      const totalBuyers = getMergedBuyersList(seller).length;
      const totalOrders = (botCfg.orders || []).filter(o => o.type !== 'deposit' && o.status === 'approved').length;

      const isUnlimited = isSellerUnlimitedLimit(seller);
      const debtVal = seller.debt || 0;
      const limitVal = seller.debtLimit !== undefined && seller.debtLimit > 0 ? seller.debtLimit : 1000000;
      const remainingCredit = isUnlimited ? null : Math.max(0, limitVal - debtVal);
      const creditDisplay = isUnlimited
        ? 'سقف آزاد (نامحدود)'
        : `${(remainingCredit || 0).toLocaleString()} تومان (از سقف ${limitVal.toLocaleString()})`;

      const cardInfo = botCfg.cardNumber
        ? `<code>${escapeHtml(botCfg.cardNumber)}</code> (${escapeHtml(botCfg.cardHolder || 'بدون نام')})`
        : '❌ ثبت نشده (الزامی)';

      const effectiveBotName = this.getEffectiveBotName(seller);
      const fjChannelsCount = getEffectiveForceJoinChannels(seller).length;
      const adminMsg =
        `👑 <b>پنل مدیریت ربات دوم شما و پنل همکار (${escapeHtml(effectiveBotName)})</b>\n\n` +
        `🤖 <b>نام نمایشی ربات:</b> <b>${escapeHtml(effectiveBotName)}</b> ${botCfg.botUsername ? `(@${escapeHtml(botCfg.botUsername)})` : ''}\n` +
        `👤 <b>شناسه همکار (شما):</b> <code>${adminChatId}</code>\n` +
        `👥 <b>کل مشتریان ربات شما:</b> <b>${totalBuyers.toLocaleString()} نفر</b>\n` +
        `📦 <b>سرویس‌های تحویل‌شده در این ربات:</b> <b>${totalOrders.toLocaleString()} عدد</b>\n` +
        `⏳ <b>فیش‌های منتظر تایید شما:</b> <b>${pendingOrders.length} مورد</b>\n` +
        `💳 <b>کارت بانکی شما در ربات دوم:</b> ${cardInfo}\n` +
        `🔐 <b>عضویت اجباری کانال شما:</b> <b>${botCfg.forceJoinEnabled ? `🟢 فعال (${fjChannelsCount} کانال)` : '🔴 غیرفعال'}</b>\n` +
        `⚡ <b>تحویل آنی خودکار:</b> <b>${botCfg.autoDeliverAfterPayment ? '✅ فعال' : '❌ غیرفعال (تایید دستی فیش)'}</b>\n\n` +
        `💰 <b>تراز مالی شما با مشتریان ربات دوم:</b>\n` +
        `• کل دریافتی از مشتریان: <b>${(botCfg.totalRevenueToman || 0).toLocaleString()} تومان</b>\n` +
        `• هزینه عمده ثبت‌شده: <b>${(botCfg.totalWholesaleCostToman || 0).toLocaleString()} تومان</b>\n` +
        `• 💎 <b>سود خالص شما: ${(botCfg.totalProfitToman || 0).toLocaleString()} تومان</b>\n\n` +
        `🏦 <b>وضعیت حساب همکار شما:</b>\n` +
        `• 📉 <b>بدهی فعلی همکار: ${debtVal.toLocaleString()} تومان</b>\n` +
        `• 🔋 <b>اعتبار خرید باقیمانده: ${creditDisplay}</b>\n\n` +
        `از دکمه‌های شیشه‌ای زیر جهت مدیریت مشتریان ربات دوم، استعلام سوابق با آیدی عددی، شارژ کیف پول، پیام همگانی، قفل کانال، قیمت‌گذاری و امکانات کامل پنل همکار خود استفاده کنید:`;

      const inline_keyboard: any[][] = [];
      if (pendingOrders.length > 0) {
        inline_keyboard.push([
          {
            text: `🔔 بررسی ${pendingOrders.length} فیش و سفارش منتظر تایید مشتریان`,
            callback_data: 'admin_view_pending',
            style: 'success'
          }
        ]);
      }

      // Section 1: Bot 2 Storefront, Customers, Messaging, Bulk Charge & Force Join Management
      inline_keyboard.push([
        { text: '👥 مدیریت مشتریان و شارژ دستی', callback_data: 'admin_buyers_menu', style: 'primary' },
        { text: '📋 کل خریدها و کانفیگ‌ها', callback_data: 'admin_all_configs', style: 'primary' }
      ]);

      inline_keyboard.push([
        { text: '🔍 سوابق و شارژ کاربر خاص', callback_data: 'admin_search_buyer_by_id', style: 'success' },
        { text: '🎁 شارژ موجودی کل کاربران', callback_data: 'admin_charge_all_buyers_start', style: 'success' }
      ]);

      inline_keyboard.push([
        { text: '📢 ارسال پیام همگانی به کاربران', callback_data: 'admin_broadcast_start', style: 'primary' },
        { text: '✉️ ارسال پیام به کاربر خاص', callback_data: 'admin_dm_buyer_start', style: 'primary' }
      ]);

      inline_keyboard.push([
        { text: '🔐 عضویت اجباری کانال (ادد اجباری)', callback_data: 'admin_force_join_menu', style: 'primary' }
      ]);

      inline_keyboard.push([
        { text: '🎫 مدیریت کدهای تخفیف و هدیه', callback_data: 'admin_coupons_menu', style: 'success' },
        { text: '🔗 پاداش زیرمجموعه‌گیری', callback_data: 'admin_referral_settings', style: 'primary' }
      ]);

      inline_keyboard.push([
        { text: '💰 تعیین قیمت فروش محصولات', callback_data: 'admin_price_settings', style: 'success' },
        { text: '💳 تنظیم شماره کارت بانکی من', callback_data: 'admin_card_settings', style: 'success' }
      ]);

      // Section 2: Reseller's Own Seller Panel Capabilities (پنل همکار)
      inline_keyboard.push([
        { text: '🛒 صدور مستقیم کانفیگ همکار (قیمت همکاری)', callback_data: 'seller_direct_issue_menu', style: 'success' }
      ]);

      inline_keyboard.push([
        { text: '📉 وضعیت بدهی و اعتبار همکار', callback_data: 'seller_credit_status', style: 'primary' },
        { text: '💳 پرداخت بدهی همکار (ثبت فیش)', callback_data: 'seller_pay_debt_start', style: 'success' }
      ]);

      inline_keyboard.push([
        { text: '📊 گزارش فروش امروز، ماهانه و صورتحساب من', callback_data: 'seller_sales_report', style: 'primary' }
      ]);

      inline_keyboard.push([
        { text: '⚙️ تنظیمات نام بات، خوش‌آمدگویی و تست', callback_data: 'admin_brand_settings', style: 'primary' },
        { text: '🔄 بروزرسانی آمار پنل', callback_data: 'admin_refresh_stats', style: 'primary' }
      ]);

      if (editMsgId) {
        await bot
          .editMessageText(adminMsg, {
            chat_id: adminChatId,
            message_id: editMsgId,
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard }
          })
          .catch(async () => {
            await bot.sendMessage(adminChatId, adminMsg, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
          });
      } else {
        await bot.sendMessage(adminChatId, adminMsg, {
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard }
        });
      }
    };

    const sendBuyerReferralMenu = async (buyerChatId: number, seller: User) => {
      const botCfg = seller.sellerBot || ({} as SellerBotConfig);
      const effectiveBotName = this.getEffectiveBotName(seller);
      const rec = this.activeBots.get(seller.chatId);
      const botUsername = (botCfg.botUsername || rec?.username || '').replace(/^@/, '').trim();
      const buyerRec = (botCfg.buyers || []).find(b => b.chatId === buyerChatId);
      const refCount = buyerRec?.referralCount || 0;
      const refEarnings = buyerRec?.referralEarnings || 0;
      const rewardPerUser = Number(botCfg.referralRewardToman) || 0;
      const refLink = botUsername
        ? `https://t.me/${botUsername}?start=${buyerChatId}`
        : `شناسه معرف شما: ${buyerChatId}`;

      const msgText =
        `🔗 <b>سیستم زیرمجموعه‌گیری و کسب درآمد (${escapeHtml(effectiveBotName)})</b>\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `با دعوت از دوستان خود از طریق لینک اختصاصی زیر، با استارت ربات توسط هر دوست جدید، کیف پول شما به صورت آنی شارژ می‌شود و می‌توانید از آن برای خرید یا تمدید رایگان سرویس استفاده کنید!\n\n` +
        `🎁 <b>پاداش معرفی هر نفر:</b> <b>${rewardPerUser > 0 ? `${rewardPerUser.toLocaleString()} تومان` : 'توسط مدیر تعیین نشده'}</b>\n` +
        `👥 <b>تعداد زیرمجموعه‌های شما:</b> <b>${refCount.toLocaleString()} نفر</b>\n` +
        `💰 <b>کل پاداش دریافتی شما:</b> <b>${refEarnings.toLocaleString()} تومان</b>\n\n` +
        `🔗 <b>لینک اختصاصی دعوت شما (لمس کنید تا کپی شود):</b>\n` +
        `<code>${escapeHtml(refLink)}</code>`;

      const shareText = encodeURIComponent(
        `🚀 فیلترشکن پرسرعت و بدون قطعی ${effectiveBotName} با تست رایگان!\nهمین الان از طریق لینک زیر استارت کن:\n${refLink}`
      );
      const inline_keyboard: any[][] = [];
      if (botUsername) {
        inline_keyboard.push([
          {
            text: '📤 اشتراک‌گذاری و ارسال لینک دعوت به دوستان',
            url: `https://t.me/share/url?url=${encodeURIComponent(refLink)}&text=${shareText}`,
            style: 'success'
          }
        ]);
      }

      await bot.sendMessage(buyerChatId, msgText, {
        parse_mode: 'HTML',
        reply_markup: inline_keyboard.length > 0 ? { inline_keyboard } : undefined
      });
    };

    const sendAdminReferralSettingsMenu = async (adminChatId: number, seller: User, editMsgId?: number) => {
      const botCfg = seller.sellerBot || ({} as SellerBotConfig);
      const currentReward = Number(botCfg.referralRewardToman) || 0;
      const totalReferrals = (botCfg.buyers || []).reduce((sum, b) => sum + (b.referralCount || 0), 0);
      const totalPaidRewards = (botCfg.buyers || []).reduce((sum, b) => sum + (b.referralEarnings || 0), 0);

      const msg =
        `🔗 <b>تنظیمات پاداش زیرمجموعه‌گیری ربات شما</b>\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `🎁 <b>پاداش فعلی به ازای هر دعوت موفق:</b> <b>${currentReward > 0 ? `${currentReward.toLocaleString()} تومان` : 'غیرفعال (۰ تومان)'}</b>\n` +
        `👥 <b>کل زیرمجموعه‌های جذب‌شده توسط کاربران:</b> <b>${totalReferrals.toLocaleString()} نفر</b>\n` +
        `💰 <b>مجموع پاداش واریزشده به کیف پول کاربران:</b> <b>${totalPaidRewards.toLocaleString()} تومان</b>\n\n` +
        `💡 <i>زمانی که کاربری لینک اختصاصی خود را برای دوستانش بفرستد و کاربر جدید برای اولین بار وارد ربات شود (و در صورت فعال بودن قفل کانال، در کانال عضو شود)، مبلغ پاداش به صورت خودکار به کیف پول معرف در ربات شما اضافه می‌گردد.</i>\n\n` +
        `لطفاً مبلغ پاداش هر زیرمجموعه را انتخاب یا وارد نمایید:`;

      const inline_keyboard: any[][] = [
        [
          { text: '🔴 غیرفعال (۰ تومان)', callback_data: 'admin_ref_preset_0', style: 'danger' },
          { text: '🎁 ۲,۰۰۰ تومان', callback_data: 'admin_ref_preset_2000', style: 'success' }
        ],
        [
          { text: '🎁 ۵,۰۰۰ تومان', callback_data: 'admin_ref_preset_5000', style: 'success' },
          { text: '🎁 ۱۰,۰۰۰ تومان', callback_data: 'admin_ref_preset_10000', style: 'success' }
        ],
        [
          { text: '✍️ وارد کردن مبلغ دلخواه پاداش (تومان)', callback_data: 'admin_ref_custom_input', style: 'primary' }
        ],
        [
          { text: '🔙 بازگشت به پنل مدیریت', callback_data: 'admin_main', style: 'primary' }
        ]
      ];

      if (editMsgId) {
        await bot
          .editMessageText(msg, { chat_id: adminChatId, message_id: editMsgId, parse_mode: 'HTML', reply_markup: { inline_keyboard } })
          .catch(async () => {
            await bot.sendMessage(adminChatId, msg, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
          });
      } else {
        await bot.sendMessage(adminChatId, msg, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
      }
    };

    const sendAdminCouponsMenu = async (adminChatId: number, seller: User, editMsgId?: number) => {
      const botCfg = seller.sellerBot || ({} as SellerBotConfig);
      const coupons = botCfg.coupons || [];

      let msg =
        `🎫 <b>مدیریت کدهای تخفیف و کدهای هدیه در ربات شما</b>\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `شما می‌توانید برای جذب مشتری در ربات خودتان دو نوع کد تعریف کنید:\n` +
        `1️⃣ <b>کد تخفیف درصدی خرید:</b> مثلاً <code>OFF20</code> با ۲۰٪ تخفیف روی قیمت فروش شما به مشتری.\n` +
        `2️⃣ <b>کد هدیه شارژ کیف پول:</b> مثلاً <code>GIFT10</code> که کیف پول مشتری را در ربات شما شارژ می‌کند.\n\n`;

      if (coupons.length > 0) {
        msg += `📋 <b>لیست کدهای فعال فعلی (${coupons.length} مورد):</b>\n`;
        coupons.forEach((c, i) => {
          const typeStr = c.giftAmount && c.giftAmount > 0
            ? `🎁 هدیه ${c.giftAmount.toLocaleString()} تومان`
            : `🏷 تخفیف ${c.discountPercent || 0}%`;
          const usageStr = `${c.usedCount || 0}/${c.maxUsage || 100} بار`;
          msg += `${i + 1}. <code>${escapeHtml(c.code)}</code> ⬅️ ${typeStr} (استفاده: ${usageStr})\n`;
        });
      } else {
        msg += `ℹ️ <i>هنوز هیچ کد تخفیف یا کد هدیه‌ای تعریف نکرده‌اید.</i>\n`;
      }

      const inline_keyboard: any[][] = [
        [
          { text: '➕ ساخت کد تخفیف درصدی (روی خرید)', callback_data: 'admin_add_discount_coupon', style: 'success' }
        ],
        [
          { text: '🎁 ساخت کد هدیه (شارژ کیف پول)', callback_data: 'admin_add_gift_coupon', style: 'primary' }
        ]
      ];

      coupons.forEach((c, idx) => {
        inline_keyboard.push([
          {
            text: `🗑 حذف کد ${c.code} (${c.giftAmount ? `${c.giftAmount.toLocaleString()} ت` : `${c.discountPercent}%`})`,
            callback_data: `admin_del_coupon_${idx}`,
            style: 'danger'
          }
        ]);
      });

      inline_keyboard.push([
        { text: '🔙 بازگشت به پنل مدیریت', callback_data: 'admin_main', style: 'primary' }
      ]);

      if (editMsgId) {
        await bot
          .editMessageText(msg, { chat_id: adminChatId, message_id: editMsgId, parse_mode: 'HTML', reply_markup: { inline_keyboard } })
          .catch(async () => {
            await bot.sendMessage(adminChatId, msg, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
          });
      } else {
        await bot.sendMessage(adminChatId, msg, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
      }
    };

    const processPendingReferralReward = async (buyerChatId: number, seller: User) => {
      const botCfg = seller.sellerBot;
      if (!botCfg || !botCfg.buyers) return;
      const buyerRec = botCfg.buyers.find(b => b.chatId === buyerChatId);
      if (!buyerRec || buyerRec.referralRewarded || !buyerRec.referredBy || buyerRec.referredBy === buyerChatId) return;

      const referrer = botCfg.buyers.find(b => b.chatId === buyerRec.referredBy);
      buyerRec.referralRewarded = true;
      if (!referrer) {
        db.saveUser(seller);
        return;
      }

      referrer.referralCount = (referrer.referralCount || 0) + 1;
      const reward = Math.max(0, Number(botCfg.referralRewardToman) || 0);
      if (reward > 0) {
        referrer.balance = (referrer.balance || 0) + reward;
        referrer.referralEarnings = (referrer.referralEarnings || 0) + reward;
      }
      db.saveUser(seller);

      const notifyText =
        `🎉 <b>تبریک! یک کاربر جدید (${escapeHtml(buyerRec.name || 'کاربر')}) با لینک دعوت اختصاصی شما وارد ربات شد!</b>\n\n` +
        `👥 <b>تعداد کل زیرمجموعه‌های شما:</b> <b>${referrer.referralCount} نفر</b>\n` +
        (reward > 0
          ? `🎁 <b>پاداش واریزشده به کیف پول شما:</b> <b>${reward.toLocaleString()} تومان</b>\n💰 <b>موجودی فعلی کیف پول:</b> <b>${(referrer.balance || 0).toLocaleString()} تومان</b>`
          : '');
      await bot.sendMessage(referrer.chatId, notifyText, { parse_mode: 'HTML' }).catch(() => {});
    };

    const startProductInvoiceOrWalletFlow = async (
      buyerChatId: number,
      seller: User,
      product: any,
      customName?: string
    ) => {
      const botCfg = seller.sellerBot || ({} as SellerBotConfig);
      const { wholesalePrice, retailPrice: baseRetailPrice } = this.getProductPricesForSeller(seller, product);
      const buyerRecord = (botCfg.buyers || []).find(b => b.chatId === buyerChatId);
      const buyerBalance = buyerRecord?.balance || 0;
      const sessionKey = getSessionKey(buyerChatId);
      const existingSession = this.userSessionStates.get(sessionKey);
      const appliedCouponCode = existingSession?.data?.appliedCouponCode as string | undefined;

      let retailPrice = baseRetailPrice;
      let appliedDiscountPct = 0;

      if (appliedCouponCode && Array.isArray(botCfg.coupons)) {
        const matchedCoupon = botCfg.coupons.find(
          c => c.code.toUpperCase() === appliedCouponCode.toUpperCase() && (c.discountPercent || 0) > 0
        );
        if (
          matchedCoupon &&
          (matchedCoupon.usedCount || 0) < (matchedCoupon.maxUsage || 100000) &&
          !(matchedCoupon.usedBy && matchedCoupon.usedBy[String(buyerChatId)])
        ) {
          appliedDiscountPct = Math.min(100, Math.max(0, Number(matchedCoupon.discountPercent) || 0));
          retailPrice = Math.max(0, Math.round(baseRetailPrice * (1 - appliedDiscountPct / 100)));
          matchedCoupon.usedCount = (matchedCoupon.usedCount || 0) + 1;
          if (!matchedCoupon.usedBy) matchedCoupon.usedBy = {};
          matchedCoupon.usedBy[String(buyerChatId)] = 1;
          db.saveUser(seller);
        }
      }

      // If buyer has enough balance in Bot 2 wallet (or 100% coupon makes retailPrice === 0), fulfill immediately!
      if ((buyerBalance >= retailPrice && retailPrice > 0) || (retailPrice === 0 && appliedDiscountPct === 100)) {
        if (buyerRecord && retailPrice > 0) {
          buyerRecord.balance = Math.max(0, buyerBalance - retailPrice);
        }
        const orderId = `ord_${Date.now()}_${Math.floor(100 + Math.random() * 899)}`;
        const newOrder: SellerBotOrder = {
          id: orderId,
          buyerChatId,
          buyerUsername: buyerRecord?.username || '',
          buyerName: buyerRecord?.name || 'مشتری',
          type: 'product',
          productId: product.id,
          productName: product.name,
          volumeGb: product.volumeGb,
          durationDays: product.durationDays,
          retailPrice,
          wholesalePrice,
          profit: Math.max(0, retailPrice - wholesalePrice),
          customName,
          status: 'pending',
          createdAt: new Date().toISOString()
        };
        if (!botCfg.orders) botCfg.orders = [];
        botCfg.orders.push(newOrder);
        db.saveUser(seller);

        await bot.sendMessage(
          buyerChatId,
          `⏳ مبلغ <b>${retailPrice.toLocaleString()} تومان</b> از کیف پول شما کسر شد. در حال ساخت و تحویل آنی کانفیگ...`,
          { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, buyerChatId === sellerChatId) }
        );

        const res = await this.fulfillResellerOrder(sellerChatId, orderId);
        if (!res.success) {
          // Refund buyer wallet on error
          const freshSeller = db.getUser(sellerChatId);
          const freshBuyer = freshSeller?.sellerBot?.buyers?.find(b => b.chatId === buyerChatId);
          if (freshBuyer && freshSeller) {
            freshBuyer.balance = (freshBuyer.balance || 0) + retailPrice;
            db.saveUser(freshSeller);
          }
          await bot.sendMessage(buyerChatId, `❌ خطا در صدور سرویس: ${res.message}\nمبلغ به کیف پول شما بازگردانده شد.`);
        }
        return;
      }

      const payableAmount = Math.max(0, retailPrice - buyerBalance);

      this.userSessionStates.set(sessionKey, {
        action: 'awaiting_receipt',
        data: {
          type: 'product',
          productId: product.id,
          productName: product.name,
          volumeGb: product.volumeGb,
          durationDays: product.durationDays,
          retailPrice,
          payableAmount,
          usedWalletAmount: buyerBalance > 0 ? buyerBalance : 0,
          wholesalePrice,
          customName
        }
      });

      const cardNum = (botCfg.cardNumber || '').trim() || 'شماره کارت توسط مدیر فروشگاه ثبت نشده است';
      const cardHolder = (botCfg.cardHolder || '').trim() || 'مدیر فروشگاه';

      const paymentMsg =
        `💳 <b>فاکتور خرید ${escapeHtml(product.name)}:</b>\n\n` +
        (customName ? `🏷 <b>نام انتخابی کانفیگ:</b> <code>${escapeHtml(customName)}</code>\n` : '') +
        `📊 <b>حجم:</b> ${product.volumeGb} گیگابایت\n` +
        `⏳ <b>مدت اعتبار:</b> ${product.durationDays || 'نامحدود'} روز\n` +
        `💰 <b>قیمت سرویس:</b> ${retailPrice.toLocaleString()} تومان\n` +
        (buyerBalance > 0
          ? `👛 <b>کسر از موجودی کیف پول شما:</b> ${buyerBalance.toLocaleString()} تومان\n💵 <b>مبلغ باقیمانده جهت واریز:</b> <b>${payableAmount.toLocaleString()} تومان</b>\n\n`
          : `💵 <b>مبلغ قابل پرداخت:</b> <b>${payableAmount.toLocaleString()} تومان</b>\n\n`) +
        `🏦 <b>شماره کارت جهت واریز:</b>\n` +
        `<code>${escapeHtml(cardNum)}</code>\n` +
        `👤 <b>به نام:</b> <b>${escapeHtml(cardHolder)}</b>\n\n` +
        `📸 لطفاً پس از واریز مبلغ، <b>عکس فیش واریزی</b> را همینجا در ربات ارسال فرمایید تا کانفیگ شما صادر شود.`;

      await bot.sendMessage(buyerChatId, paymentMsg, {
        parse_mode: 'HTML',
        reply_markup: {
          keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
          resize_keyboard: true
        }
      });
    };

    // Error safety for polling with backoff & safe token rejection check
    bot.on('polling_error', (error: any) => {
      const rec = this.activeBots.get(sellerChatId);
      if (rec) {
        rec.lastPollingActivityAt = Date.now();
      }
      if (isConfirmedTelegramTokenRejected(error)) {
        console.warn(`[ResellerBot @${sellerChatId}] Token confirmed invalid/revoked by Telegram (401). Stopping bot.`);
        this.stopResellerBot(sellerChatId).catch(() => {});
        return;
      }
      if (rec) {
        rec.consecutivePollingErrors++;
        const pObj = (bot as any)?._polling;
        if (pObj && pObj.options) {
          pObj.options.interval = Math.min(10000, 600 * Math.pow(2, Math.min(4, rec.consecutivePollingErrors - 1)));
        }
      }
    });

    bot.on('error', () => {});

    // Handle incoming messages
    bot.on('message', async msg => {
      try {
        if (!msg.from || !msg.chat) return;
        const buyerChatId = msg.chat.id;
        const text = (msg.text || '').trim();
        const sessionKey = getSessionKey(buyerChatId);

        const seller = db.getUser(sellerChatId);
        if (!seller || !seller.sellerBot || !seller.sellerBot.enabled) {
          return;
        }
        const botCfg = seller.sellerBot;
        const targetAdminChatId = botCfg.adminChatId ? Number(botCfg.adminChatId) : sellerChatId;
        const isUserAdmin = buyerChatId === targetAdminChatId || buyerChatId === sellerChatId;

        // Track buyer in reseller's buyers list & parse /start referral payload
        if (!botCfg.buyers) botCfg.buyers = [];
        let buyerRecord = botCfg.buyers.find(b => b.chatId === buyerChatId);
        let parsedRefId: number | undefined;
        if (text.startsWith('/start')) {
          const rawParam = text.replace(/^\/start\s*/i, '').replace(/^ref_/i, '').trim();
          const numRef = parseInt(rawParam, 10);
          if (!isNaN(numRef) && numRef > 0 && numRef !== buyerChatId) {
            parsedRefId = numRef;
          }
        }

        if (!buyerRecord) {
          buyerRecord = {
            chatId: buyerChatId,
            username: msg.from.username || '',
            name: [msg.from.first_name, msg.from.last_name].filter(Boolean).join(' ') || 'کاربر',
            joinedAt: new Date().toISOString(),
            balance: 0,
            referredBy: parsedRefId,
            referralRewarded: false,
            referralCount: 0,
            referralEarnings: 0
          };
          botCfg.buyers.push(buyerRecord);
          db.saveUser(seller);
        } else {
          if (msg.from.username && buyerRecord.username !== msg.from.username) {
            buyerRecord.username = msg.from.username;
            db.saveUser(seller);
          }
        }

        // Enforce Force Join for non-admin buyers
        if (!isUserAdmin) {
          if (text === '✅ عضو شدم' || text === 'بررسی عضویت') {
            this.forceJoinCache.delete(`${sellerChatId}_${buyerChatId}`);
          }
          const isJoined = await checkBuyerForceJoin(buyerChatId, seller);
          if (!isJoined) return;
        }

        // Process referral reward once buyer has passed Force Join
        if (buyerRecord.referredBy && !buyerRecord.referralRewarded) {
          await processPendingReferralReward(buyerChatId, seller);
        }

        const effectiveBotName = this.getEffectiveBotName(seller);

        // Handle /start or Main Menu return
        if (
          text.startsWith('/start') ||
          text === '✅ عضو شدم' ||
          text === 'بازگشت به منوی اصلی' ||
          text === '🔙 بازگشت به منوی اصلی' ||
          text === 'منوی اصلی' ||
          text === '/menu' ||
          text === '/cancel'
        ) {
          this.userSessionStates.delete(sessionKey);
          const customWelcome = (botCfg.welcomeMessage || '').trim();
          let welcome = customWelcome
            ? `${customWelcome}\n\n🆔 شناسه کاربری شما: <code>${buyerChatId}</code>\n💰 موجودی کیف پول: <b>${(buyerRecord.balance || 0).toLocaleString()} تومان</b>`
            : `👋 سلام <b>${escapeHtml(msg.from.first_name || 'کاربر گرامی')}</b> عزیز،\nبه ربات رسمی فروش اشتراک‌های پرسرعت <b>${escapeHtml(effectiveBotName)}</b> خوش آمدید! 🚀\n\n🆔 شناسه کاربری شما: <code>${buyerChatId}</code>\n💰 موجودی کیف پول: <b>${(buyerRecord.balance || 0).toLocaleString()} تومان</b>\n\nلطفاً یکی از گزینه‌های منوی زیر را انتخاب نمایید:`;

          if (isUserAdmin) {
            welcome += `\n\n👑 <i>(شما مدیر این ربات هستید. دکمه «👑 پنل مدیریت ربات» برای مدیریت کامل مشتریان، پیام همگانی، عضویت اجباری، قیمت‌ها و پنل همکار فعال است.)</i>`;
          }

          if (botCfg.logoUrl && /^https?:\/\//i.test(botCfg.logoUrl)) {
            try {
              await bot.sendPhoto(buyerChatId, botCfg.logoUrl, {
                caption: welcome,
                parse_mode: 'HTML',
                reply_markup: getMainKeyboard(seller, isUserAdmin)
              });
              return;
            } catch (e) {}
          }

          await bot.sendMessage(buyerChatId, welcome, {
            parse_mode: 'HTML',
            reply_markup: getMainKeyboard(seller, isUserAdmin)
          });
          return;
        }

        // Handle Admin Panel
        if (
          (text === '👑 پنل مدیریت ربات و پنل همکار (ویژه شما)' ||
            text === '👑 پنل مدیریت ربات (ویژه شما)' ||
            text === '👑 پنل مدیریت ربات' ||
            text === '👑 پنل همکار' ||
            text === '/admin' ||
            text === '/panel' ||
            text === 'مدیریت') &&
          isUserAdmin
        ) {
          this.userSessionStates.delete(sessionKey);
          await sendAdminPanelMenu(buyerChatId, seller);
          return;
        }

        // Handle Buy Service Menu (Grouped by Category just like Bot 1)
        if (
          text === '🛒 خرید سرویس' ||
          text === '🛍 خرید اشتراک وی‌پی‌ان' ||
          text === '/buy' ||
          text === 'خرید اشتراک'
        ) {
          this.userSessionStates.delete(sessionKey);
          await sendCategoriesOrProductsMenu(buyerChatId, seller);
          return;
        }

        // Handle Custom Volume Purchase
        if (text === '⚡ خرید حجم دلخواه') {
          this.userSessionStates.delete(sessionKey);
          await this.sendBuyerCustomVolumeStart(bot, seller, buyerChatId, sessionKey);
          return;
        }

        const issueBuyerFreeTest = async (
          targetBuyerChatId: number,
          targetSeller: User,
          targetBuyerRecord: any,
          targetIsAdmin: boolean,
          optionId?: string
        ) => {
          const targetBotCfg = targetSeller.sellerBot!;
          const state = db.getState();

          if (state.freeTestEnabled === false || targetBotCfg.freeTestEnabled === false) {
            await bot.sendMessage(targetBuyerChatId, '⚠️ اکانت تست رایگان در حال حاضر غیرفعال می‌باشد.');
            return;
          }

          const quotaCheck = getBuyerTestQuotaInfo(targetBuyerRecord, targetBotCfg, targetSeller, state);
          if (!targetIsAdmin && !quotaCheck.canTake) {
            await bot.sendMessage(
              targetBuyerChatId,
              quotaCheck.reason || '⚠️ سهمیه تست رایگان شما به پایان رسیده است. لطفاً از منوی «🛒 خرید سرویس» اقدام نمایید.'
            );
            return;
          }
          if (targetIsAdmin && (quotaCheck.sellerQuota.blocked || !quotaCheck.sellerQuota.canTake)) {
            await bot.sendMessage(
              targetBuyerChatId,
              quotaCheck.sellerQuota.blocked
                ? '❌ دسترسی صدور تست رایگان برای حساب همکار شما توسط مدیریت غیرفعال شده است.'
                : `❌ سقف مجاز تست رایگان حساب همکار شما (${quotaCheck.sellerQuota.used} از ${quotaCheck.sellerQuota.limit}) به پایان رسیده است.`
            );
            return;
          }

          const options = getEffectiveFreeTestOptions(state, targetBotCfg.freeTestAllowedOptionIds);
          if (!optionId && options.length > 1) {
            const inline_keyboard = options.map(opt => ([
              {
                text: `🎁 ${opt.name} (${opt.volumeGb}GB • ${opt.durationDays} روز) — ${opt.panelLabel}`,
                callback_data: `buyer_free_test_opt_${opt.id}`,
                style: 'primary' as const
              }
            ]));
            const remainingTxt = targetIsAdmin
              ? 'مدیر ربات'
              : quotaCheck.buyerLimit === 0
                ? 'نامحدود'
                : `${quotaCheck.buyerRemaining} از ${quotaCheck.buyerLimit} بار`;

            await bot.sendMessage(
              targetBuyerChatId,
              `🎁 <b>انتخاب گروه / سرور اکانت تست رایگان</b>\n\n` +
                `🔢 سهمیه باقی‌مانده شما: <b>${escapeHtml(remainingTxt)}</b>\n\n` +
                `لطفاً یکی از گروه‌های تست فعال زیر را انتخاب نمایید:`,
              { parse_mode: 'HTML', reply_markup: { inline_keyboard } }
            );
            return;
          }

          const selectedOption = (optionId ? options.find(o => o.id === optionId) : null) || options[0];
          const volGb = selectedOption.isDefaultFallback
            ? (targetBotCfg.freeTestVolumeGb || selectedOption.volumeGb || 1)
            : selectedOption.volumeGb;
          const durDays = selectedOption.isDefaultFallback
            ? (targetBotCfg.freeTestDurationDays || selectedOption.durationDays || 1)
            : selectedOption.durationDays;

          await bot.sendMessage(targetBuyerChatId, `⏳ در حال ساخت اکانت تست «${selectedOption.name}» شما در سرور...`);

          try {
            const cleanCustom = `test_${targetBuyerChatId}_${Date.now().toString().slice(-4)}`;
            const optionTitle = selectedOption.isDefaultFallback
              ? `تست رایگان (${volGb}GB - ${durDays} روز)`
              : `تست ${selectedOption.name} (${volGb}GB - ${durDays} روز)`;

            const testInboundIds = (selectedOption.inboundIds && selectedOption.inboundIds.length > 0)
              ? selectedOption.inboundIds
              : (state.freeTestInboundId ? [state.freeTestInboundId] : undefined);

            const clientResult = await multiPanel.createClientConfig({
              user: targetSeller,
              product: {
                name: optionTitle,
                volumeGb: volGb,
                durationDays: durDays,
                panelType: selectedOption.panelType || 'sanaei',
                inboundIds: testInboundIds,
                rebeccaInboundTags: selectedOption.rebeccaInboundTags,
                panel4InboundIds: selectedOption.panel4InboundIds,
                panel5InboundIds: selectedOption.panel5InboundIds,
                panel6InboundIds: selectedOption.panel6InboundIds,
                limitIp: 1
              },
              customName: cleanCustom
            });

            const nextBuyerCount = getUsedTestCount(targetBuyerRecord) + 1;
            targetBuyerRecord.testCount = nextBuyerCount;
            const buyerCap = targetBotCfg.freeTestMaxPerBuyer !== undefined ? Number(targetBotCfg.freeTestMaxPerBuyer) : 1;
            targetBuyerRecord.testUsed = buyerCap > 0 ? nextBuyerCount >= buyerCap : true;

            incrementUserTestCount(targetSeller, state);

            const mainSub =
              clientResult.subUrl ||
              clientResult.sanaeiSubUrl ||
              clientResult.rebeccaSubUrl ||
              clientResult.mroceanSubUrl ||
              clientResult.panel4SubUrl ||
              clientResult.panel5SubUrl ||
              clientResult.panel6SubUrl ||
              '';

            const testPurchase: any = {
              id: clientResult.clientEmail,
              name: optionTitle,
              price: 0,
              subId: clientResult.subId,
              subUrl: mainSub,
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

            targetSeller.purchases = targetSeller.purchases || [];
            targetSeller.purchases.push(testPurchase);

            const testOrder: SellerBotOrder = {
              id: `ord_test_${Date.now()}`,
              buyerChatId: targetBuyerChatId,
              buyerUsername: targetBuyerRecord.username,
              buyerName: targetBuyerRecord.name,
              type: 'free_test',
              productName: testPurchase.name,
              volumeGb: volGb,
              durationDays: durDays,
              retailPrice: 0,
              wholesalePrice: 0,
              profit: 0,
              status: 'approved',
              createdAt: testPurchase.createdAt,
              approvedAt: testPurchase.createdAt,
              deliveredPurchaseId: testPurchase.id,
              deliveredSubUrl: mainSub
            };
            if (!targetBotCfg.orders) targetBotCfg.orders = [];
            targetBotCfg.orders.push(testOrder);
            db.saveUser(targetSeller);

            await this.sendBuyerServiceInfo(bot, targetSeller, targetBuyerChatId, { order: testOrder, purchase: testPurchase });
          } catch (testErr: any) {
            await bot.sendMessage(targetBuyerChatId, '❌ خطا در صدور اکانت تست. لطفاً با پشتیبانی در ارتباط باشید.');
          }
        };

        // Handle Free Test Account
        if (text === '🎁 تست رایگان' || text === '🎁 دریافت اکانت تست رایگان') {
          this.userSessionStates.delete(sessionKey);
          await issueBuyerFreeTest(buyerChatId, seller, buyerRecord, isUserAdmin);
          return;
        }

        // Handle My Services / Purchases List
        if (
          text === '📋 لیست خریدهای من' ||
          text === '👤 سرویس‌های من' ||
          text.includes('لیست خرید') ||
          text.includes('خریدهای من') ||
          text.includes('سرویس‌های من') ||
          text.includes('سرویس های من') ||
          text === 'سرویسها' ||
          text === 'سرویس‌ها'
        ) {
          this.userSessionStates.delete(sessionKey);
          await sendMyServicesList(buyerChatId, seller, 0);
          return;
        }

        // Handle Referral Menu
        if (text === '🔗 زیرمجموعه‌گیری' || text === '🎁 زیرمجموعه‌گیری') {
          this.userSessionStates.delete(sessionKey);
          await sendBuyerReferralMenu(buyerChatId, seller);
          return;
        }

        // Handle Profile & Balance
        if (text === '👤 پروفایل و موجودی') {
          this.userSessionStates.delete(sessionKey);
          const myApprovedOrders = (botCfg.orders || []).filter(
            o => o.buyerChatId === buyerChatId && o.status === 'approved' && o.type !== 'deposit'
          );
          const profileMsg =
            `👤 <b>پروفایل کاربری شما در ${escapeHtml(effectiveBotName)}:</b>\n\n` +
            `🆔 <b>شناسه عددی شما:</b> <code>${buyerChatId}</code>\n` +
            `👤 <b>نام:</b> ${escapeHtml(buyerRecord.name || 'کاربر')}\n` +
            `💰 <b>موجودی کیف پول:</b> <b>${(buyerRecord.balance || 0).toLocaleString()} تومان</b>\n` +
            `📦 <b>تعداد سرویس‌های خریداری‌شده:</b> <b>${myApprovedOrders.length} عدد</b>\n` +
            `👥 <b>زیرمجموعه‌های دعوت‌شده:</b> <b>${(buyerRecord.referralCount || 0).toLocaleString()} نفر</b>\n\n` +
            `شما می‌توانید از طریق دکمه‌های زیر موجودی کیف پول خود را شارژ نمایید، کد هدیه ثبت کنید یا لینک دعوت دریافت نمایید:`;

          await bot.sendMessage(buyerChatId, profileMsg, {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [{ text: '💳 افزایش موجودی کیف پول (کارت به کارت)', callback_data: 'buyer_deposit_start', style: 'success' }],
                [
                  { text: '🎁 ثبت کد هدیه / تخفیف', callback_data: 'buyer_redeem_gift_code', style: 'success' },
                  { text: '🔗 زیرمجموعه‌گیری', callback_data: 'buyer_referral_menu', style: 'primary' }
                ],
                [{ text: '📋 مشاهده سرویس‌های من', callback_data: 'my_services_list', style: 'primary' }]
              ]
            }
          });
          return;
        }

        // Handle Deposit / Charge Balance
        if (text === '💳 افزایش موجودی' || text === '💳 راهنمای پرداخت') {
          this.userSessionStates.delete(sessionKey);
          this.userSessionStates.set(sessionKey, { action: 'awaiting_deposit_amount' });
          await bot.sendMessage(
            buyerChatId,
            `💳 <b>افزایش موجودی کیف پول</b>\n\n` +
              `💰 موجودی فعلی شما: <b>${(buyerRecord.balance || 0).toLocaleString()} تومان</b>\n\n` +
              `لطفاً مبلغی که می‌خواهید کیف پول خود را شارژ کنید به <b>تومان</b> (مثلاً: <code>100000</code> یا <code>۱۰۰ هزار</code>) وارد نمایید:`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        // Handle Support
        if (text === '📞 پشتیبانی و راهنما' || text === '📞 پشتیبانی') {
          this.userSessionStates.delete(sessionKey);
          const supRaw = (botCfg.supportUsername || seller.username || '').replace(/^@/, '').trim();
          const supDisplay = supRaw ? `@${supRaw}` : 'از طریق ارسال پیام در همین ربات';
          const chRaw = (botCfg.channelUsername || '').replace(/^@/, '').trim();

          await bot.sendMessage(
            buyerChatId,
            `📞 <b>ارتباط با پشتیبانی ${escapeHtml(effectiveBotName)}:</b>\n\n` +
              `👤 <b>پشتیبانی تلگرام:</b> ${supDisplay}\n` +
              (chRaw ? `📢 <b>کانال اطلاع‌رسانی:</b> @${chRaw}\n` : '') +
              `\nدر صورت داشتن هرگونه سوال در خصوص خرید، تمدید یا اتصال سرویس‌ها با پشتیبانی در ارتباط باشید.`,
            { parse_mode: 'HTML' }
          );
          return;
        }

        // ====================================================================
        // SESSION STATE HANDLERS (Buyer & Reseller Admin)
        // ====================================================================
        const session = this.userSessionStates.get(sessionKey);

        // 1. Admin Session States (Reseller configuring their bot or charging buyers)
        if (session && isUserAdmin) {
          if (session.action === 'admin_set_card_number') {
            botCfg.cardNumber = text.trim();
            db.saveUser(seller);
            this.userSessionStates.set(sessionKey, { action: 'admin_set_card_holder' });
            await bot.sendMessage(
              buyerChatId,
              `✅ شماره کارت <code>${escapeHtml(botCfg.cardNumber)}</code> ثبت شد.\n\n👤 اکنون <b>نام و نام خانوادگی صاحب کارت</b> را ارسال نمایید:`,
              { parse_mode: 'HTML' }
            );
            return;
          }

          if (session.action === 'admin_set_card_holder') {
            botCfg.cardHolder = text.trim();
            db.saveUser(seller);
            this.userSessionStates.delete(sessionKey);
            await bot.sendMessage(
              buyerChatId,
              `✅ اطلاعات کارت بانکی اختصاصی شما با موفقیت ذخیره شد:\n💳 <code>${escapeHtml(botCfg.cardNumber || '')}</code>\n👤 به نام: <b>${escapeHtml(botCfg.cardHolder)}</b>`,
              { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, true) }
            );
            await sendAdminPanelMenu(buyerChatId, seller);
            return;
          }

          if (session.action === 'admin_set_prod_price' && session.data?.productId) {
            const parsed = parseAmountInput(text);
            if (parsed === null || parsed < 0) {
              await bot.sendMessage(buyerChatId, '❌ لطفاً یک مبلغ معتبر به تومان وارد کنید (مثلاً 85000):');
              return;
            }
            const prodId = session.data.productId;
            if (!botCfg.customRetailPrices) botCfg.customRetailPrices = {};
            botCfg.customRetailPrices[prodId] = parsed;
            if (!seller.customDisplayPrices) seller.customDisplayPrices = {};
            seller.customDisplayPrices[prodId] = parsed;
            db.saveUser(seller);
            this.userSessionStates.delete(sessionKey);

            await bot.sendMessage(
              buyerChatId,
              `✅ قیمت فروش محصول در ربات شما به <b>${parsed.toLocaleString()} تومان</b> تغییر یافت.`,
              { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, true) }
            );
            return;
          }

          if (session.action === 'admin_set_cvol_price') {
            const parsed = parseAmountInput(text);
            if (parsed === null || parsed <= 0) {
              await bot.sendMessage(buyerChatId, '❌ لطفاً نرخ هر گیگابایت را به تومان وارد کنید (مثلاً 4500):');
              return;
            }
            const panelKey = session.data?.panelKey as CustomVolumePanelKey | undefined;
            if (panelKey && isCustomVolumePanelKey(panelKey)) {
              botCfg.customVolumePanelRetailPrices = {
                ...(botCfg.customVolumePanelRetailPrices || {}),
                [panelKey]: parsed
              };
              db.saveUser(seller);
              this.userSessionStates.delete(sessionKey);
              const { panelLabel } = this.getCustomVolumePricesForSeller(seller, panelKey);
              await bot.sendMessage(
                buyerChatId,
                `✅ نرخ فروش هر گیگابایت حجم دلخواه برای پنل <b>${escapeHtml(panelLabel)}</b> به <b>${parsed.toLocaleString()} تومان</b> تغییر یافت.`,
                { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, true) }
              );
            } else {
              botCfg.customVolumeRetailPricePerGb = parsed;
              db.saveUser(seller);
              this.userSessionStates.delete(sessionKey);
              await bot.sendMessage(
                buyerChatId,
                `✅ نرخ فروش هر گیگابایت حجم دلخواه در ربات شما به <b>${parsed.toLocaleString()} تومان</b> تغییر یافت.`,
                { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, true) }
              );
            }
            return;
          }

          if (session.action === 'admin_set_support_id') {
            botCfg.supportUsername = text.replace(/^@/, '').trim();
            db.saveUser(seller);
            this.userSessionStates.delete(sessionKey);
            await bot.sendMessage(
              buyerChatId,
              `✅ آیدی پشتیبانی ربات شما به @${escapeHtml(botCfg.supportUsername)} تغییر یافت.`,
              { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, true) }
            );
            return;
          }

          if (session.action === 'admin_set_bot_name') {
            botCfg.botName = text.trim();
            db.saveUser(seller);
            this.userSessionStates.delete(sessionKey);
            await bot.sendMessage(
              buyerChatId,
              `✅ نام نمایشی ربات و فروشگاه شما به <b>${escapeHtml(this.getEffectiveBotName(seller))}</b> تغییر یافت.`,
              { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, true) }
            );
            return;
          }

          if (session.action === 'admin_set_welcome_msg') {
            botCfg.welcomeMessage = text === '/clear' || text === 'حذف' || text === 'پیشفرض' ? '' : text.trim();
            db.saveUser(seller);
            this.userSessionStates.delete(sessionKey);
            await bot.sendMessage(
              buyerChatId,
              botCfg.welcomeMessage
                ? `✅ متن خوش‌آمدگویی سفارشی استارت ربات شما با موفقیت ذخیره شد.`
                : `✅ متن خوش‌آمدگویی به حالت پیش‌فرض (با نام ربات <b>${escapeHtml(this.getEffectiveBotName(seller))}</b>) بازگردانده شد.`,
              { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, true) }
            );
            await sendAdminPanelMenu(buyerChatId, seller);
            return;
          }

          if (session.action === 'admin_set_freetest_per_buyer') {
            const norm = text
              .replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1728))
              .replace(/[٠-٩]/g, d => String.fromCharCode(d.charCodeAt(0) - 1632))
              .trim();
            const parsed = parseInt(norm, 10);
            if (isNaN(parsed) || parsed < 0) {
              await bot.sendMessage(buyerChatId, '❌ لطفاً یک عدد صحیح نامنفی ارسال کنید (مثلاً <code>1</code>، <code>2</code> یا <code>0</code> برای نامحدود):', { parse_mode: 'HTML' });
              return;
            }
            botCfg.freeTestMaxPerBuyer = parsed;
            db.saveUser(seller);
            db.saveImmediate();
            this.userSessionStates.delete(sessionKey);
            await bot.sendMessage(
              buyerChatId,
              `✅ تعداد دفعات مجاز دریافت تست رایگان برای هر کاربر در ربات شما به <b>${parsed === 0 ? 'نامحدود' : `${parsed} بار`}</b> تنظیم شد.`,
              { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, true) }
            );
            await sendAdminPanelMenu(buyerChatId, seller);
            return;
          }

          if (session.action === 'admin_set_freetest_total_limit') {
            const norm = text
              .replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1728))
              .replace(/[٠-٩]/g, d => String.fromCharCode(d.charCodeAt(0) - 1632))
              .trim();
            const parsed = parseInt(norm, 10);
            if (isNaN(parsed) || parsed < 0) {
              await bot.sendMessage(buyerChatId, '❌ لطفاً یک عدد صحیح نامنفی ارسال کنید (مثلاً <code>20</code> یا <code>0</code> برای بدون محدودیت داخلی):', { parse_mode: 'HTML' });
              return;
            }
            botCfg.freeTestTotalLimit = parsed;
            db.saveUser(seller);
            db.saveImmediate();
            this.userSessionStates.delete(sessionKey);
            await bot.sendMessage(
              buyerChatId,
              `✅ سقف کل صدور اکانت تست در ربات شما به <b>${parsed === 0 ? 'نامحدود (تا سقف سهمیه اصلی همکار)' : `${parsed} عدد`}</b> تنظیم شد.`,
              { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, true) }
            );
            await sendAdminPanelMenu(buyerChatId, seller);
            return;
          }

          if (session.action === 'admin_add_fj_channel') {
            const rawInput = text.trim();
            if (!rawInput) {
              await bot.sendMessage(buyerChatId, '❌ لطفاً آیدی کانال (مثلاً <code>@MyChannel</code>) را ارسال کنید:', { parse_mode: 'HTML' });
              return;
            }
            const parts = rawInput.split(/[,\n|]/).map(s => s.trim()).filter(Boolean);
            let chId = parts[0];
            let chName = parts[1] || `کانال رسمی ${this.getEffectiveBotName(seller)}`;
            let chUrl = parts[2] || '';

            if (chId.startsWith('https://t.me/') || chId.startsWith('http://t.me/')) {
              const slug = chId.replace(/^https?:\/\/t\.me\//i, '').replace(/\/.*$/, '').trim();
              if (!slug.startsWith('+')) {
                chId = `@${slug}`;
                if (!chUrl) chUrl = `https://t.me/${slug}`;
              } else {
                if (!chUrl) chUrl = parts[0];
              }
            } else if (!chId.startsWith('@') && !chId.startsWith('-100') && isNaN(Number(chId))) {
              chId = `@${chId}`;
            }

            if (!chUrl) {
              const cleanUsername = chId.replace(/^@/, '');
              chUrl = `https://t.me/${cleanUsername}`;
            }

            if (!botCfg.forceJoinChannels) botCfg.forceJoinChannels = [];
            botCfg.forceJoinChannels.push({ id: chId, name: chName, url: chUrl });
            botCfg.forceJoinEnabled = true;
            this.forceJoinCache.clear();
            db.saveUser(seller);
            this.userSessionStates.delete(sessionKey);

            await bot.sendMessage(
              buyerChatId,
              `✅ <b>کانال <code>${escapeHtml(chId)}</code> با موفقیت به عضویت اجباری ربات شما اضافه و فعال شد!</b>\n\n` +
                `⚠️ <b>یادآوری مهم:</b> حتماً ربات خودتان (${botCfg.botUsername ? `@${escapeHtml(botCfg.botUsername)}` : 'ربات'}) را در کانال <code>${escapeHtml(chId)}</code> <b>Admin (مدیر)</b> کنید تا ربات بتواند عضویت کاربران را تشخیص دهد.`,
              { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, true) }
            );
            await sendForceJoinMenu(buyerChatId, seller);
            return;
          }

          if (session.action === 'admin_broadcast_msg') {
            const hasPhoto = !!(msg.photo && msg.photo.length > 0);
            const hasVideo = !!msg.video;
            const hasDocument = !!msg.document;
            const hasVoice = !!msg.voice;
            const hasAudio = !!msg.audio;
            if (!text && !hasPhoto && !hasVideo && !hasDocument && !hasVoice && !hasAudio) {
              await bot.sendMessage(buyerChatId, '❌ لطفاً متن پیام، عکس، ویدیو، فایل یا ویس مورد نظر خود را ارسال نمایید:');
              return;
            }
            this.userSessionStates.delete(sessionKey);
            const mergedBuyers = getMergedBuyersList(seller);
            const targets = mergedBuyers.map(b => Number(b.chatId)).filter(id => id > 0);
            if (targets.length === 0) {
              await bot.sendMessage(buyerChatId, 'ℹ️ هنوز هیچ کاربری در ربات شما ثبت نشده است.', {
                reply_markup: getMainKeyboard(seller, true)
              });
              return;
            }

            await bot.sendMessage(
              buyerChatId,
              `⏳ در حال ارسال پیام همگانی به <b>${targets.length} کاربر</b> ربات شما... لطفاً چند لحظه صبر کنید.`,
              { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, true) }
            );

            let successCount = 0;
            let failCount = 0;
            const largestPhoto = hasPhoto ? msg.photo![msg.photo!.length - 1] : null;
            const botDisplayName = escapeHtml(this.getEffectiveBotName(seller));
            const broadcastHeader = `📢 <b>اطلاعیه ${botDisplayName}:</b>\n\n`;
            const captionText = msg.caption ? `${broadcastHeader}${escapeHtml(msg.caption)}` : `📢 <b>اطلاعیه ${botDisplayName}</b>`;

            for (const targetId of targets) {
              try {
                if (hasPhoto && largestPhoto) {
                  await bot.sendPhoto(targetId, largestPhoto.file_id, {
                    caption: captionText.slice(0, 1024),
                    parse_mode: 'HTML'
                  });
                } else if (hasVideo && msg.video) {
                  await bot.sendVideo(targetId, msg.video.file_id, {
                    caption: captionText.slice(0, 1024),
                    parse_mode: 'HTML'
                  });
                } else if (hasDocument && msg.document) {
                  await bot.sendDocument(targetId, msg.document.file_id, {
                    caption: captionText.slice(0, 1024),
                    parse_mode: 'HTML'
                  });
                } else if (hasVoice && msg.voice) {
                  await bot.sendVoice(targetId, msg.voice.file_id, {
                    caption: captionText.slice(0, 1024),
                    parse_mode: 'HTML'
                  });
                } else if (hasAudio && msg.audio) {
                  await bot.sendAudio(targetId, msg.audio.file_id, {
                    caption: captionText.slice(0, 1024),
                    parse_mode: 'HTML'
                  });
                } else {
                  await bot.sendMessage(targetId, `${broadcastHeader}${escapeHtml(text)}`, {
                    parse_mode: 'HTML'
                  });
                }
                successCount++;
              } catch (e) {
                failCount++;
              }
              await new Promise(r => setTimeout(r, 35));
            }

            await bot.sendMessage(
              buyerChatId,
              `✅ <b>ارسال پیام همگانی به پایان رسید!</b>\n\n` +
                `🟢 ارسال موفق: <b>${successCount} نفر</b>\n` +
                `🔴 ناموفق (بلاک یا حذف ربات): <b>${failCount} نفر</b>`,
              { parse_mode: 'HTML' }
            );
            await sendAdminPanelMenu(buyerChatId, seller);
            return;
          }

          if (session.action === 'admin_dm_buyer_target') {
            const resolved = resolveTargetBuyer(seller, text);
            if (!resolved) {
              await bot.sendMessage(
                buyerChatId,
                '❌ کاربر یافت نشد یا فرمت نامعتبر است!\nلطفاً <b>آیدی عددی معتبر تلگرام</b> (مثلاً <code>123456789</code>) یا <b>@یوزرنیم</b> یکی از کاربران ربات خود را ارسال نمایید:',
                { parse_mode: 'HTML' }
              );
              return;
            }
            const buyerInfo = resolved.buyer;
            this.userSessionStates.set(sessionKey, {
              action: 'admin_dm_buyer_msg',
              data: {
                targetBuyerChatId: resolved.chatId,
                targetName: buyerInfo?.name || 'کاربر',
                targetUsername: buyerInfo?.username || ''
              }
            });
            await bot.sendMessage(
              buyerChatId,
              `✉️ <b>ارسال پیام مستقیم به کاربر:</b>\n\n` +
                `🆔 شناسه: <code>${resolved.chatId}</code>\n` +
                (buyerInfo ? `👤 نام: <b>${escapeHtml(buyerInfo.name || 'کاربر')}</b> ${buyerInfo.username ? `(@${escapeHtml(buyerInfo.username)})` : ''}\n` : '') +
                `\nلطفاً <b>متن پیام</b> (یا عکس/ویدیو/فایل/ویس) خود را همینجا ارسال نمایید تا مستقیماً به این کاربر تحویل داده شود:`,
              { parse_mode: 'HTML' }
            );
            return;
          }

          if (session.action === 'admin_dm_buyer_msg' && session.data?.targetBuyerChatId) {
            const targetId = Number(session.data.targetBuyerChatId);
            const hasPhoto = !!(msg.photo && msg.photo.length > 0);
            const hasVideo = !!msg.video;
            const hasDocument = !!msg.document;
            const hasVoice = !!msg.voice;
            const hasAudio = !!msg.audio;
            if (!text && !hasPhoto && !hasVideo && !hasDocument && !hasVoice && !hasAudio) {
              await bot.sendMessage(buyerChatId, '❌ لطفاً متن پیام، عکس، ویدیو، فایل یا ویس خود را ارسال کنید:');
              return;
            }
            this.userSessionStates.delete(sessionKey);
            const largestPhoto = hasPhoto ? msg.photo![msg.photo!.length - 1] : null;
            const botDisplayName = escapeHtml(this.getEffectiveBotName(seller));
            const dmHeader = `📩 <b>پیام از طرف مدیریت ${botDisplayName}:</b>\n\n`;
            const captionText = msg.caption ? `${dmHeader}${escapeHtml(msg.caption)}` : `📩 <b>پیام از طرف مدیریت ${botDisplayName}</b>`;

            try {
              if (hasPhoto && largestPhoto) {
                await bot.sendPhoto(targetId, largestPhoto.file_id, {
                  caption: captionText.slice(0, 1024),
                  parse_mode: 'HTML'
                });
              } else if (hasVideo && msg.video) {
                await bot.sendVideo(targetId, msg.video.file_id, {
                  caption: captionText.slice(0, 1024),
                  parse_mode: 'HTML'
                });
              } else if (hasDocument && msg.document) {
                await bot.sendDocument(targetId, msg.document.file_id, {
                  caption: captionText.slice(0, 1024),
                  parse_mode: 'HTML'
                });
              } else if (hasVoice && msg.voice) {
                await bot.sendVoice(targetId, msg.voice.file_id, {
                  caption: captionText.slice(0, 1024),
                  parse_mode: 'HTML'
                });
              } else if (hasAudio && msg.audio) {
                await bot.sendAudio(targetId, msg.audio.file_id, {
                  caption: captionText.slice(0, 1024),
                  parse_mode: 'HTML'
                });
              } else {
                await bot.sendMessage(targetId, `${dmHeader}${escapeHtml(text)}`, {
                  parse_mode: 'HTML'
                });
              }
              await bot.sendMessage(
                buyerChatId,
                `✅ پیام شما با موفقیت برای کاربر <code>${targetId}</code> ارسال شد.`,
                { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, true) }
              );
            } catch (e: any) {
              const errMsg = e?.response?.body?.description || e?.message || 'کاربر ربات را استارت نزده یا ربات را مسدود کرده است.';
              await bot.sendMessage(
                buyerChatId,
                `❌ ارسال پیام به کاربر <code>${targetId}</code> ناموفق بود.\n📝 علت: <i>${escapeHtml(errMsg)}</i>`,
                { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, true) }
              );
            }
            await sendAdminPanelMenu(buyerChatId, seller);
            return;
          }

          if (session.action === 'admin_search_buyer_by_id') {
            const resolved = resolveTargetBuyer(seller, text);
            if (!resolved) {
              await bot.sendMessage(buyerChatId, '❌ لطفاً یک <b>آیدی عددی معتبر تلگرام</b> (مثلاً <code>123456789</code>) یا <b>@یوزرنیم</b> یکی از کاربران ربات وارد نمایید:', {
                parse_mode: 'HTML'
              });
              return;
            }
            this.userSessionStates.delete(sessionKey);
            await bot.sendMessage(buyerChatId, `🔍 پرونده مشتری <code>${resolved.chatId}</code> بارگذاری شد:`, {
              parse_mode: 'HTML',
              reply_markup: getMainKeyboard(seller, true)
            });
            await sendBuyerDetailByChatId(buyerChatId, seller, resolved.chatId, 0);
            return;
          }

          if (session.action === 'admin_quick_charge_buyer_id') {
            const resolved = resolveTargetBuyer(seller, text);
            if (!resolved) {
              await bot.sendMessage(buyerChatId, '❌ لطفاً یک <b>آیدی عددی معتبر تلگرام</b> (مثلاً <code>123456789</code>) یا <b>@یوزرنیم</b> یکی از کاربران ربات وارد نمایید:', {
                parse_mode: 'HTML'
              });
              return;
            }
            const targetId = resolved.chatId;
            const existingBuyer = resolved.buyer;
            this.userSessionStates.set(sessionKey, {
              action: 'admin_charge_buyer_amount',
              data: { targetBuyerChatId: targetId, mode: 'add' }
            });
            await bot.sendMessage(
              buyerChatId,
              `💳 <b>شارژ موجودی کیف پول مشتری <code>${targetId}</code></b>\n` +
                (existingBuyer ? `👤 نام: <b>${escapeHtml(existingBuyer.name || 'کاربر')}</b> | موجودی فعلی: <b>${(existingBuyer.balance || 0).toLocaleString()} تومان</b>\n\n` : 'ℹ️ <i>این کاربر در صورت نبودن، به صورت خودکار ایجاد و شارژ می‌شود.</i>\n\n') +
                `➕ لطفاً مبلغ افزایش موجودی را به <b>تومان</b> وارد نمایید:`,
              { parse_mode: 'HTML' }
            );
            return;
          }

          if (session.action === 'admin_charge_buyer_amount' && session.data?.targetBuyerChatId) {
            const targetId = Number(session.data.targetBuyerChatId);
            const mode: 'add' | 'sub' = session.data.mode || 'add';
            const amount = parseAmountInput(normalizeDigitsToEnglish(text));
            if (amount === null || amount <= 0) {
              await bot.sendMessage(buyerChatId, '❌ لطفاً مبلغ معتبر به تومان وارد نمایید:');
              return;
            }
            const chargeRes = await this.chargeBuyerWallet(sellerChatId, targetId, amount, mode);
            if (!chargeRes.success || !chargeRes.buyer) {
              this.userSessionStates.delete(sessionKey);
              await bot.sendMessage(buyerChatId, `❌ ${chargeRes.message || 'خطا در شارژ موجودی مشتری.'}`);
              return;
            }
            this.userSessionStates.delete(sessionKey);
            const freshSeller = db.getUser(sellerChatId) || seller;

            await bot.sendMessage(
              buyerChatId,
              `✅ موجودی کیف پول مشتری <code>${targetId}</code> (${escapeHtml(chargeRes.buyer.name || '')}) با موفقیت به <b>${(chargeRes.buyer.balance || 0).toLocaleString()} تومان</b> بروزرسانی شد.`,
              { parse_mode: 'HTML', reply_markup: getMainKeyboard(freshSeller, true) }
            );
            await sendBuyerDetailByChatId(buyerChatId, freshSeller, targetId, 0);
            return;
          }

          if (session.action === 'admin_charge_all_amount') {
            const amount = parseAmountInput(normalizeDigitsToEnglish(text));
            if (amount === null || amount <= 0) {
              await bot.sendMessage(buyerChatId, '❌ لطفاً مبلغ معتبر بزرگتر از صفر به <b>تومان</b> وارد نمایید (مثلاً <code>50000</code>):', {
                parse_mode: 'HTML'
              });
              return;
            }
            const totalBuyers = getMergedBuyersList(seller).length;
            this.userSessionStates.delete(sessionKey);
            if (totalBuyers === 0) {
              await bot.sendMessage(buyerChatId, 'ℹ️ هنوز هیچ کاربری در ربات شما ثبت نشده است.', {
                reply_markup: getMainKeyboard(seller, true)
              });
              return;
            }
            const totalImpact = totalBuyers * amount;
            await bot.sendMessage(
              buyerChatId,
              `🎁 <b>تایید شارژ یا کسر همگانی موجودی کل کاربران ربات:</b>\n\n` +
                `👥 تعداد کل کاربران هدف: <b>${totalBuyers.toLocaleString()} نفر</b>\n` +
                `💵 مبلغ برای هر کاربر: <b>${amount.toLocaleString()} تومان</b>\n` +
                `📊 جمع کل تغییر اعتبار: <b>${totalImpact.toLocaleString()} تومان</b>\n\n` +
                `لطفاً عملیات مورد نظر خود را تایید کنید (پیام اطلاع‌رسانی نیز برای کاربران ارسال خواهد شد):`,
              {
                parse_mode: 'HTML',
                reply_markup: {
                  inline_keyboard: [
                    [
                      {
                        text: `✅ تایید و شارژ ${totalBuyers} کاربر (+${amount.toLocaleString()} ت)`,
                        callback_data: `admin_charge_all_confirm_add_${amount}`,
                        style: 'success'
                      }
                    ],
                    [
                      {
                        text: `➖ تایید و کسر از ${totalBuyers} کاربر (-${amount.toLocaleString()} ت)`,
                        callback_data: `admin_charge_all_confirm_sub_${amount}`,
                        style: 'danger'
                      }
                    ],
                    [{ text: '❌ انصراف و بازگشت به پنل مدیریت', callback_data: 'admin_main', style: 'primary' }]
                  ]
                }
              }
            );
            return;
          }

          if (session.action === 'seller_pay_debt_amount') {
            const amount = parseAmountInput(text);
            if (amount === null || amount < 10000) {
              await bot.sendMessage(buyerChatId, '❌ لطفاً مبلغ تسویه بدهی را به تومان (حداقل ۱۰,۰۰۰ تومان) وارد فرمایید:');
              return;
            }
            const state = db.getState();
            const masterCard = (state.cardNumber || '').trim() || 'شماره کارت مدیریت ثبت نشده است';
            const masterHolder = (state.cardHolder || '').trim() || 'مدیریت اصلی';

            this.userSessionStates.set(sessionKey, {
              action: 'seller_pay_debt_receipt',
              data: { amount }
            });

            await bot.sendMessage(
              buyerChatId,
              `💳 <b>تسویه بدهی حساب همکاری شما:</b>\n\n` +
                `💰 <b>مبلغ تسویه:</b> <b>${amount.toLocaleString()} تومان</b>\n` +
                `📉 <b>بدهی فعلی شما:</b> <b>${(seller.debt || 0).toLocaleString()} تومان</b>\n\n` +
                `🏦 <b>شماره کارت جهت واریز وجه تسویه:</b>\n` +
                `<code>${escapeHtml(masterCard)}</code>\n` +
                `👤 <b>به نام:</b> <b>${escapeHtml(masterHolder)}</b>\n\n` +
                `📸 لطفاً پس از واریز، <b>تصویر فیش واریزی</b> را همینجا ارسال نمایید تا پس از تایید، از بدهی همکاری شما کسر و سقف اعتبارتان آزاد شود:`,
              {
                parse_mode: 'HTML',
                reply_markup: {
                  keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                  resize_keyboard: true
                }
              }
            );
            return;
          }

          if (session.action === 'seller_direct_cvol_gb') {
            const gb = parseInt(
              text
                .replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1728))
                .replace(/[٠-٩]/g, d => String.fromCharCode(d.charCodeAt(0) - 1632))
            );
            if (isNaN(gb) || gb <= 0 || gb > 1000) {
              await bot.sendMessage(buyerChatId, '❌ لطفاً یک عدد معتبر بین ۱ تا ۱۰۰۰ گیگابایت وارد فرمایید:');
              return;
            }
            const chosenPanel = session.data?.panelType;
            this.userSessionStates.delete(sessionKey);
            await bot.sendMessage(buyerChatId, `⏳ در حال صدور مستقیم کانفیگ حجم دلخواه ${gb} گیگابایت با نرخ همکاری شما...`, {
              reply_markup: getMainKeyboard(seller, true)
            });

            try {
              const purchase = await executeSellerCustomVolumePurchase({
                sellerChatId,
                volumeGb: gb,
                panelType: chosenPanel,
                source: 'portal'
              });
              const updatedSeller = db.getUser(sellerChatId) || seller;
              await this.sendBuyerServiceInfo(bot, updatedSeller, buyerChatId, { purchase });
              await bot.sendMessage(
                buyerChatId,
                `✅ <b>کانفیگ مستقیم همکار (${gb} گیگابایت) صادر شد!</b>\n` +
                  `📉 مبلغ همکاری (<b>${(purchase.price || 0).toLocaleString()} تومان</b>) به لیست بدهی شما اضافه گردید.\n` +
                  `💰 بدهی فعلی شما: <b>${(updatedSeller.debt || 0).toLocaleString()} تومان</b>`,
                { parse_mode: 'HTML' }
              );
            } catch (err: any) {
              await bot.sendMessage(buyerChatId, `❌ خطا در صدور مستقیم کانفیگ: ${err?.message || String(err)}`);
            }
            return;
          }
          if (session.action === 'admin_set_referral_reward') {
            const parsed = parseAmountInput(text);
            if (parsed === null || parsed < 0) {
              await bot.sendMessage(buyerChatId, '❌ لطفاً مبلغ پاداش هر زیرمجموعه را به تومان وارد کنید (مثلاً 5000 یا 0 برای غیرفعال‌سازی):');
              return;
            }
            botCfg.referralRewardToman = parsed;
            db.saveUser(seller);
            this.userSessionStates.delete(sessionKey);
            await bot.sendMessage(
              buyerChatId,
              `✅ پاداش زیرمجموعه‌گیری ربات شما روی <b>${parsed > 0 ? `${parsed.toLocaleString()} تومان` : 'غیرفعال (۰ تومان)'}</b> تنظیم گردید.`,
              { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, true) }
            );
            await sendAdminReferralSettingsMenu(buyerChatId, seller);
            return;
          }

          if (session.action === 'admin_create_discount_coupon' || session.action === 'admin_create_gift_coupon') {
            const isGift = session.action === 'admin_create_gift_coupon';
            const normalizedText = normalizeDigitsToEnglish(text).trim();
            const parts = normalizedText.split(/[,\s|]+/).map(s => s.trim()).filter(Boolean);
            
            // If user typed only the code name, switch to step-by-step wizard
            if (parts.length === 1) {
              const code = parts[0].toUpperCase().replace(/[^A-Z0-9_-]/g, '');
              if (!code) {
                await bot.sendMessage(buyerChatId, '❌ نام کد باید شامل حروف و اعداد انگلیسی باشد. لطفاً مجدداً ارسال کنید:');
                return;
              }
              this.userSessionStates.set(sessionKey, {
                action: isGift ? 'admin_coupon_enter_gift_val' : 'admin_coupon_enter_percent',
                data: { code, isGift }
              });
              await bot.sendMessage(
                buyerChatId,
                isGift
                  ? `✅ کد هدیه <code>${escapeHtml(code)}</code> ثبت شد.\n\nلطفاً <b>مبلغ هدیه به تومان</b> را وارد کنید (مثلاً: <code>10000</code> یا ۱۰ هزار):`
                  : `✅ کد تخفیف <code>${escapeHtml(code)}</code> ثبت شد.\n\nلطفاً <b>درصد تخفیف</b> را وارد کنید (عددی بین ۱ تا ۱۰۰، مثلاً: <code>20</code>):`,
                { parse_mode: 'HTML' }
              );
              return;
            }

            const code = parts[0].toUpperCase().replace(/[^A-Z0-9_-]/g, '');
            const val = parseAmountInput(parts[1]) ?? parseInt(parts[1], 10);
            const maxUsage = parts[2] ? (parseInt(parts[2], 10) || 100) : 100;

            if (!code || isNaN(val) || val <= 0 || (!isGift && val > 100)) {
              await bot.sendMessage(
                buyerChatId,
                isGift
                  ? '❌ مبلغ هدیه باید عددی بزرگتر از صفر باشد.\nنمونه صحیح: <code>GIFT10 10000 50</code>'
                  : '❌ درصد تخفیف باید عددی بین 1 تا 100 باشد.\nنمونه صحیح: <code>OFF20 20 100</code>',
                { parse_mode: 'HTML' }
              );
              return;
            }

            if (!botCfg.coupons) botCfg.coupons = [];
            botCfg.coupons = botCfg.coupons.filter(c => c.code.toUpperCase() !== code);
            botCfg.coupons.push({
              code,
              discountPercent: isGift ? 0 : val,
              giftAmount: isGift ? val : 0,
              maxUsage,
              usedCount: 0,
              usedBy: {}
            });
            db.saveUser(seller);
            db.saveImmediate();
            this.userSessionStates.delete(sessionKey);

            await bot.sendMessage(
              buyerChatId,
              isGift
                ? `✅ <b>کد هدیه <code>${escapeHtml(code)}</code> به مبلغ ${val.toLocaleString()} تومان (ظرفیت: ${maxUsage} بار) با موفقیت ساخته شد!</b>\n\n💡 <i>مشتریان شما با وارد کردن این کد در ربات، کیف پولشان شارژ می‌شود.</i>`
                : `✅ <b>کد تخفیف <code>${escapeHtml(code)}</code> با ${val}% تخفیف خرید (ظرفیت: ${maxUsage} بار) با موفقیت ساخته شد!</b>\n\n💡 <i>این تخفیف فقط روی قیمت فروش شما به مشتری اعمال شده و از سود شما کسر می‌گردد؛ هزینه عمده و بدهی شما به سیستم تغییری نخواهد کرد.</i>`,
              { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, true) }
            );
            await sendAdminCouponsMenu(buyerChatId, seller);
            return;
          }

          if (session.action === 'admin_coupon_enter_percent' || session.action === 'admin_coupon_enter_gift_val') {
            const isGift = session.action === 'admin_coupon_enter_gift_val';
            const code = session.data?.code;
            const parsedVal = parseAmountInput(normalizeDigitsToEnglish(text)) ?? parseInt(normalizeDigitsToEnglish(text), 10);
            if (isNaN(parsedVal) || parsedVal <= 0 || (!isGift && parsedVal > 100)) {
              await bot.sendMessage(
                buyerChatId,
                isGift
                  ? '❌ لطفاً مبلغ معتبر به تومان وارد کنید (مثلاً: 10000):'
                  : '❌ لطفاً درصدی بین 1 تا 100 وارد کنید (مثلاً: 20):'
              );
              return;
            }
            this.userSessionStates.set(sessionKey, {
              action: 'admin_coupon_enter_max_usage',
              data: { code, val: parsedVal, isGift }
            });
            await bot.sendMessage(
              buyerChatId,
              `✅ مقدار ${isGift ? `${parsedVal.toLocaleString()} تومان` : `${parsedVal}%`} تایید شد.\n\nاکنون <b>حداکثر دفعات مجاز استفاده</b> را وارد کنید (مثلاً <code>50</code> یا <code>100</code>، یا عدد <code>0</code> برای نامحدود):`,
              { parse_mode: 'HTML' }
            );
            return;
          }

          if (session.action === 'admin_coupon_enter_max_usage') {
            const { code, val, isGift } = session.data || {};
            const rawMax = parseInt(normalizeDigitsToEnglish(text), 10);
            const maxUsage = isNaN(rawMax) || rawMax <= 0 ? 100000 : rawMax;

            if (!botCfg.coupons) botCfg.coupons = [];
            botCfg.coupons = botCfg.coupons.filter(c => c.code.toUpperCase() !== code);
            botCfg.coupons.push({
              code,
              discountPercent: isGift ? 0 : val,
              giftAmount: isGift ? val : 0,
              maxUsage,
              usedCount: 0,
              usedBy: {}
            });
            db.saveUser(seller);
            db.saveImmediate();
            this.userSessionStates.delete(sessionKey);

            await bot.sendMessage(
              buyerChatId,
              isGift
                ? `✅ <b>کد هدیه <code>${escapeHtml(code)}</code> به مبلغ ${val.toLocaleString()} تومان (ظرفیت: ${maxUsage >= 100000 ? 'نامحدود' : `${maxUsage} بار`}) با موفقیت ایجاد گردید!</b>`
                : `✅ <b>کد تخفیف <code>${escapeHtml(code)}</code> با ${val}% تخفیف ویژه مشتریان (ظرفیت: ${maxUsage >= 100000 ? 'نامحدود' : `${maxUsage} بار`}) با موفقیت فعال شد!</b>\n\n💡 <i>توجه: تخفیف از سود شما به مشتری داده می‌شود و بدهی عمده شما به سیستم مادر به قیمت همکار بدون تغییر باقی می‌ماند.</i>`,
              { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, true) }
            );
            await sendAdminCouponsMenu(buyerChatId, seller);
            return;
          }
        }

        // 1.5 Buyer Session: Entering Gift Code or Product Discount Coupon
        if (session && session.action === 'buyer_enter_gift_code') {
          const codeInput = text.trim().toUpperCase();
          this.userSessionStates.delete(sessionKey);
          const coupons = botCfg.coupons || [];
          const found = coupons.find(c => c.code.toUpperCase() === codeInput);
          if (!found) {
            await bot.sendMessage(buyerChatId, '❌ کد وارد شده معتبر نیست یا منقضی شده است.', {
              reply_markup: getMainKeyboard(seller, isUserAdmin)
            });
            return;
          }
          if ((found.usedCount || 0) >= (found.maxUsage || 100000)) {
            await bot.sendMessage(buyerChatId, '❌ ظرفیت استفاده از این کد به پایان رسیده است.', {
              reply_markup: getMainKeyboard(seller, isUserAdmin)
            });
            return;
          }
          if (found.usedBy && found.usedBy[String(buyerChatId)]) {
            await bot.sendMessage(buyerChatId, '⚠️ شما قبلاً از این کد استفاده کرده‌اید.', {
              reply_markup: getMainKeyboard(seller, isUserAdmin)
            });
            return;
          }

          if (found.giftAmount && found.giftAmount > 0) {
            buyerRecord.balance = (buyerRecord.balance || 0) + found.giftAmount;
            found.usedCount = (found.usedCount || 0) + 1;
            if (!found.usedBy) found.usedBy = {};
            found.usedBy[String(buyerChatId)] = 1;
            db.saveUser(seller);
            await bot.sendMessage(
              buyerChatId,
              `🎉 <b>تبریک! کد هدیه <code>${escapeHtml(found.code)}</code> با موفقیت اعمال شد!</b>\n\n` +
                `🎁 مبلغ هدیه: <b>${found.giftAmount.toLocaleString()} تومان</b>\n` +
                `💰 موجودی جدید کیف پول شما: <b>${(buyerRecord.balance || 0).toLocaleString()} تومان</b>`,
              { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, isUserAdmin) }
            );
            return;
          } else if (found.discountPercent && found.discountPercent > 0) {
            await bot.sendMessage(
              buyerChatId,
              `✅ کد <code>${escapeHtml(found.code)}</code> شامل <b>${found.discountPercent}% تخفیف خرید سرویس</b> است!\n` +
                `لطفاً از منوی «🛒 خرید سرویس» محصول مورد نظر خود را انتخاب کرده و روی دکمه <b>«🎫 ثبت کد تخفیف روی این خرید»</b> کلیک نمایید.`,
              { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, isUserAdmin) }
            );
            return;
          }
        }

        if (session && session.action === 'buyer_enter_prod_coupon' && session.data?.productId) {
          const prodId = session.data.productId;
          const codeInput = text.trim().toUpperCase();
          const product = getAvailableProductsForReseller(seller).find(p => p.id === prodId);
          if (!product) {
            this.userSessionStates.delete(sessionKey);
            await bot.sendMessage(buyerChatId, '❌ محصول یافت نشد.', {
              reply_markup: getMainKeyboard(seller, isUserAdmin)
            });
            return;
          }

          const coupons = botCfg.coupons || [];
          const found = coupons.find(c => c.code.toUpperCase() === codeInput && (c.discountPercent || 0) > 0);
          if (!found) {
            await bot.sendMessage(buyerChatId, '❌ کد تخفیف وارد شده معتبر نیست. لطفاً مجدداً بررسی کنید یا از دکمه بازگشت استفاده نمایید:');
            return;
          }
          if ((found.usedCount || 0) >= (found.maxUsage || 100000)) {
            await bot.sendMessage(buyerChatId, '❌ ظرفیت استفاده از این کد تخفیف تمام شده است.');
            return;
          }
          if (found.usedBy && found.usedBy[String(buyerChatId)]) {
            await bot.sendMessage(buyerChatId, '⚠️ شما قبلاً از این کد تخفیف استفاده کرده‌اید.');
            return;
          }

          const { retailPrice: origRetail } = this.getProductPricesForSeller(seller, product);
          const discPct = Math.min(100, Math.max(0, Number(found.discountPercent) || 0));
          const discountedPrice = Math.max(0, Math.round(origRetail * (1 - discPct / 100)));
          const buyerBal = buyerRecord.balance || 0;

          this.userSessionStates.set(sessionKey, {
            action: 'coupon_ready',
            data: { productId: product.id, appliedCouponCode: found.code }
          });

          const detailMsg =
            `🎉 <b>کد تخفیف <code>${escapeHtml(found.code)}</code> (${discPct}%) اعمال شد!</b>\n\n` +
            `📦 <b>نام سرویس:</b> ${escapeHtml(product.name)}\n` +
            `📊 <b>حجم ترافیک:</b> ${product.volumeGb} گیگابایت\n` +
            `💰 <b>قیمت اصلی:</b> <s>${origRetail.toLocaleString()} تومان</s>\n` +
            `🟢 <b>قیمت با تخفیف ویژه:</b> <b>${discountedPrice.toLocaleString()} تومان</b>\n` +
            `👛 <b>موجودی کیف پول شما:</b> ${buyerBal.toLocaleString()} تومان\n\n` +
            `اکنون جهت تکمیل خرید با قیمت تخفیف‌خورده، یکی از دکمه‌های زیر را انتخاب نمایید:`;

          await bot.sendMessage(buyerChatId, detailMsg, {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [
                  {
                    text:
                      buyerBal >= discountedPrice || discountedPrice === 0
                        ? '⚡ خرید آنی با تخفیف (نام خودکار)'
                        : '🛒 تایید خرید با تخفیف و دریافت کارت (نام خودکار)',
                    callback_data: `confirm_buy_${product.id}`,
                    style: 'success'
                  }
                ],
                [
                  {
                    text: '✏️ انتخاب نام دلخواه برای کانفیگ (با تخفیف)',
                    callback_data: `custom_name_prod_${product.id}`,
                    style: 'primary'
                  }
                ]
              ]
            }
          });
          return;
        }

        // 2. Buyer Session: Entering custom config name
        if (session && session.action === 'awaiting_custom_name' && session.data?.productId) {
          const cleanName = sanitizeCustomConfigName(text);
          if (!cleanName || cleanName.length < 3) {
            await bot.sendMessage(
              buyerChatId,
              '❌ نام وارد شده معتبر نیست. لطفاً یک نام با حروف انگلیسی و اعداد (مثلاً <code>ali_vpn</code>) ارسال کنید:',
              { parse_mode: 'HTML' }
            );
            return;
          }
          const state = db.getState();
          const product = (state.products || []).find(p => p.id === session.data.productId);
          if (!product) {
            this.userSessionStates.delete(sessionKey);
            await bot.sendMessage(buyerChatId, '❌ محصول یافت نشد.');
            return;
          }
          await startProductInvoiceOrWalletFlow(buyerChatId, seller, product, cleanName);
          return;
        }

        // 3. Buyer Session: Entering deposit amount
        if (session && session.action === 'awaiting_deposit_amount') {
          const amount = parseAmountInput(text);
          if (amount === null || amount < 5000) {
            await bot.sendMessage(buyerChatId, '❌ لطفاً یک مبلغ معتبر (حداقل ۵,۰۰۰ تومان) وارد فرمایید:');
            return;
          }

          this.userSessionStates.set(sessionKey, {
            action: 'awaiting_receipt',
            data: {
              type: 'deposit',
              productName: `شارژ کیف پول (${amount.toLocaleString()} تومان)`,
              retailPrice: amount,
              payableAmount: amount,
              wholesalePrice: 0
            }
          });

          const cardNum = (botCfg.cardNumber || '').trim() || 'شماره کارت توسط مدیر فروشگاه ثبت نشده است';
          const cardHolder = (botCfg.cardHolder || '').trim() || 'مدیر فروشگاه';

          await bot.sendMessage(
            buyerChatId,
            `💳 <b>فاکتور افزایش موجودی کیف پول:</b>\n\n` +
              `💰 <b>مبلغ شارژ:</b> <b>${amount.toLocaleString()} تومان</b>\n\n` +
              `🏦 <b>شماره کارت جهت واریز:</b>\n` +
              `<code>${escapeHtml(cardNum)}</code>\n` +
              `👤 <b>به نام:</b> <b>${escapeHtml(cardHolder)}</b>\n\n` +
              `📸 لطفاً پس از واریز، <b>عکس فیش واریزی</b> را همینجا ارسال نمایید تا پس از تایید، موجودی شما شارژ شود:`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        // 4. Buyer Session: Custom Volume GB Input
        if (session && session.action === 'awaiting_custom_volume_gb') {
          const state = db.getState();
          const minGb = Math.max(1, Number(state.customVolumeMinGb) || 1);
          const defaultDays = Math.max(1, Number(state.customVolumeDefaultDays) || 30);
          const gb = parseInt(
            text
              .replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1728))
              .replace(/[٠-٩]/g, d => String.fromCharCode(d.charCodeAt(0) - 1632))
          );
          if (isNaN(gb) || gb < minGb || gb > 1000) {
            await bot.sendMessage(buyerChatId, `❌ لطفاً یک عدد معتبر بین ${minGb} تا ۱۰۰۰ گیگابایت وارد فرمایید:`);
            return;
          }

          const selectedPanelType = session.data?.panelType;
          const cvolPrices = this.getCustomVolumePricesForSeller(seller, selectedPanelType);
          if (!cvolPrices.isPanelEnabled) {
            this.userSessionStates.delete(sessionKey);
            await bot.sendMessage(buyerChatId, `⚠️ فروش حجم دلخواه روی «${escapeHtml(cvolPrices.panelLabel)}» غیرفعال شده است.`, {
              parse_mode: 'HTML',
              reply_markup: getMainKeyboard(seller, isUserAdmin)
            });
            return;
          }

          const { wholesalePricePerGb, retailPricePerGb, panelLabel, targetPanel } = cvolPrices;
          const totalRetailPrice = gb * retailPricePerGb;
          const totalWholesalePrice = gb * wholesalePricePerGb;
          const buyerBalance = buyerRecord.balance || 0;

          if (buyerBalance >= totalRetailPrice && totalRetailPrice > 0) {
            buyerRecord.balance = Math.max(0, buyerBalance - totalRetailPrice);
            const orderId = `ord_${Date.now()}_${Math.floor(100 + Math.random() * 899)}`;
            const newOrder: SellerBotOrder = {
              id: orderId,
              buyerChatId,
              buyerUsername: buyerRecord.username || '',
              buyerName: buyerRecord.name || 'مشتری',
              type: 'custom_volume',
              panelType: targetPanel,
              volumeGb: gb,
              durationDays: defaultDays,
              retailPrice: totalRetailPrice,
              wholesalePrice: totalWholesalePrice,
              profit: Math.max(0, totalRetailPrice - totalWholesalePrice),
              productName: `سرویس حجم دلخواه ${gb} گیگابایت (${panelLabel})`,
              status: 'pending',
              createdAt: new Date().toISOString()
            };
            if (!botCfg.orders) botCfg.orders = [];
            botCfg.orders.push(newOrder);
            db.saveUser(seller);
            this.userSessionStates.delete(sessionKey);

            await bot.sendMessage(
              buyerChatId,
              `⏳ مبلغ <b>${totalRetailPrice.toLocaleString()} تومان</b> از کیف پول شما کسر شد. در حال ساخت سرویس ${gb} گیگابایت روی <b>${escapeHtml(panelLabel)}</b>...`,
              { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, isUserAdmin) }
            );
            await this.fulfillResellerOrder(sellerChatId, orderId);
            return;
          }

          const payableAmount = Math.max(0, totalRetailPrice - buyerBalance);
          this.userSessionStates.set(sessionKey, {
            action: 'awaiting_receipt',
            data: {
              type: 'custom_volume',
              panelType: targetPanel,
              volumeGb: gb,
              durationDays: defaultDays,
              retailPrice: totalRetailPrice,
              payableAmount,
              usedWalletAmount: buyerBalance > 0 ? buyerBalance : 0,
              wholesalePrice: totalWholesalePrice,
              productName: `سرویس سفارشی ${gb} گیگابایت (${panelLabel})`
            }
          });

          const cardNum = (botCfg.cardNumber || '').trim() || 'شماره کارت توسط مدیر فروشگاه ثبت نشده است';
          const cardHolder = (botCfg.cardHolder || '').trim() || 'مدیر فروشگاه';

          await bot.sendMessage(
            buyerChatId,
            `✅ <b>سفارش حجم دلخواه ${gb} گیگابایت (${defaultDays} روزه) آماده پرداخت است:</b>\n\n` +
              `🏢 سرور انتخابی: <b>${escapeHtml(panelLabel)}</b>\n` +
              `🏷 نرخ هر گیگ: <b>${retailPricePerGb.toLocaleString()} تومان</b>\n` +
              `💰 قیمت کل: <b>${totalRetailPrice.toLocaleString()} تومان</b>\n` +
              (buyerBalance > 0
                ? `👛 کسر از کیف پول: <b>${buyerBalance.toLocaleString()} تومان</b>\n💵 مبلغ قابل واریز: <b>${payableAmount.toLocaleString()} تومان</b>\n\n`
                : `💵 مبلغ قابل واریز: <b>${payableAmount.toLocaleString()} تومان</b>\n\n`) +
              `💳 <b>شماره کارت جهت واریز:</b>\n` +
              `<code>${escapeHtml(cardNum)}</code>\n` +
              `👤 به نام: <b>${escapeHtml(cardHolder)}</b>\n\n` +
              `📸 لطفاً پس از واریز، <b>عکس فیش واریزی</b> را همینجا ارسال نمایید:`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        // 5. Handle Photo Uploads (Receipt for Pending Order / Renewal / Wallet Deposit / Seller Debt Settlement)
        if (msg.photo && msg.photo.length > 0) {
          if (isUserAdmin && session?.action === 'seller_pay_debt_receipt' && session.data?.amount) {
            const amount = Number(session.data.amount) || 0;
            const largestPhoto = msg.photo[msg.photo.length - 1];
            const payId = `pay_${Date.now()}_${Math.floor(100 + Math.random() * 899)}`;
            const state = db.getState();
            state.pendingPayments = state.pendingPayments || [];
            state.pendingPayments.push({
              id: payId,
              chatId: sellerChatId,
              amount,
              fileId: largestPhoto.file_id,
              timestamp: Date.now(),
              pendingPurchase: {
                isSellerDebtPayment: true
              }
            });
            db.updateState({ pendingPayments: state.pendingPayments });
            this.userSessionStates.delete(sessionKey);

            // Forward receipt photo to main bot admins for 1-click debt settlement approval
            try {
              const masterBot = getBot();
              if (masterBot) {
                const fileUrl = await bot.getFileLink(largestPhoto.file_id);
                const imgRes = await axios.get(fileUrl, { responseType: 'arraybuffer', timeout: 15000 });
                const photoBuffer = Buffer.from(imgRes.data);
                const caption =
                  `💳 <b>فیش تسویه بدهی همکار (ارسال شده از ربات اختصاصی همکار)</b>\n\n` +
                  `👤 همکار: <b>${escapeHtml(seller.name || '')}</b> (<code>${sellerChatId}</code>)\n` +
                  `💰 مبلغ اعلامی واریزشده: <b>${amount.toLocaleString()} تومان</b>\n` +
                  `📉 بدهی فعلی همکار: <b>${(seller.debt || 0).toLocaleString()} تومان</b>`;

                for (const adminId of state.adminIds || []) {
                  await masterBot
                    .sendPhoto(adminId, photoBuffer, {
                      caption,
                      parse_mode: 'HTML',
                      reply_markup: {
                        inline_keyboard: [
                          [
                            { text: '✅ تایید و کسر از بدهی همکار', callback_data: `approve_pay_${payId}`, style: 'success' } as any,
                            { text: '❌ رد فیش', callback_data: `reject_pay_${payId}`, style: 'danger' } as any
                          ]
                        ]
                      }
                    })
                    .catch(() => {});
                }
              }
            } catch (err) {}

            await bot.sendMessage(
              buyerChatId,
              `✅ <b>تصویر فیش تسویه بدهی شما به مبلغ ${amount.toLocaleString()} تومان با موفقیت ثبت و برای تایید ارسال شد.</b>\n` +
                `⏳ به محض تایید فیش، مبلغ از بدهی همکاری شما کسر خواهد شد.`,
              { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, true) }
            );
            return;
          }

          if (!session || session.action !== 'awaiting_receipt' || !session.data) {
            await bot.sendMessage(
              buyerChatId,
              'ℹ️ تصویر فیش دریافت شد، اما سفارش فعالی در جریان نیست. لطفاً ابتدا از منوی «🛒 خرید سرویس» یا «💳 افزایش موجودی» اقدام نمایید.'
            );
            return;
          }

          const orderData = session.data;
          const largestPhoto = msg.photo[msg.photo.length - 1];
          const orderId = `ord_${Date.now()}_${Math.floor(100 + Math.random() * 899)}`;
          const profit =
            orderData.type === 'deposit'
              ? 0
              : Math.max(0, (orderData.retailPrice || 0) - (orderData.wholesalePrice || 0));

          const newOrder: SellerBotOrder = {
            id: orderId,
            buyerChatId,
            buyerUsername: msg.from.username || '',
            buyerName: [msg.from.first_name, msg.from.last_name].filter(Boolean).join(' ') || 'مشتری',
            type: orderData.type || 'product',
            productId: orderData.productId,
            productName: orderData.productName,
            panelType: orderData.panelType,
            volumeGb: orderData.volumeGb,
            durationDays: orderData.durationDays,
            retailPrice: orderData.retailPrice,
            wholesalePrice: orderData.wholesalePrice || 0,
            profit,
            customName: orderData.customName,
            targetOrderId: orderData.targetOrderId,
            deliveredPurchaseId: orderData.deliveredPurchaseId,
            deliveredSubUrl: orderData.deliveredSubUrl,
            receiptFileId: largestPhoto.file_id,
            status: 'pending',
            createdAt: new Date().toISOString()
          };

          if (!botCfg.orders) botCfg.orders = [];
          botCfg.orders.push(newOrder);
          db.saveUser(seller);
          this.userSessionStates.delete(sessionKey);

          // If autoDeliverAfterPayment is enabled (for product/custom_volume/renew)
          if (botCfg.autoDeliverAfterPayment && newOrder.type !== 'deposit') {
            const fulfillRes = await this.fulfillResellerOrder(sellerChatId, orderId);
            if (!fulfillRes.success) {
              await bot.sendMessage(
                buyerChatId,
                `⚠️ فیش شما ثبت شد و در صف بررسی مدیر قرار گرفت: ${fulfillRes.message}`,
                { reply_markup: getMainKeyboard(seller, isUserAdmin) }
              );
            }
            return;
          }

          await bot.sendMessage(
            buyerChatId,
            `✅ <b>رسید پرداخت شما با موفقیت ثبت شد!</b>\n\n` +
              `📋 شناسه سفارش: <code>${orderId}</code>\n` +
              `📦 عنوان: <b>${escapeHtml(newOrder.productName || 'سفارش')}</b>\n` +
              `⏳ فیش شما برای مدیریت فروشگاه ارسال گردید و بلافاصله پس از تایید، نتیجه به صورت خودکار در همین ربات برای شما ارسال خواهد شد. 🙏`,
            {
              parse_mode: 'HTML',
              reply_markup: getMainKeyboard(seller, isUserAdmin)
            }
          );

          // Send Receipt Notification to the Reseller Admin in Bot 2
          try {
            const typeBadge =
              newOrder.type === 'renew'
                ? '♻️ تمدید سرویس'
                : newOrder.type === 'deposit'
                ? '💳 شارژ کیف پول مشتری'
                : '🛍 خرید سرویس جدید';

            const childAdminMsg =
              `🔔 <b>فیش واریزی جدید در ربات شما (${typeBadge})!</b>\n\n` +
              `🆔 شناسه سفارش: <code>${newOrder.id}</code>\n` +
              `👤 مشتری: <b>${escapeHtml(newOrder.buyerName || '')}</b> (@${escapeHtml(newOrder.buyerUsername || 'بدون_آیدی')})\n` +
              `🔢 آیدی عددی مشتری: <code>${newOrder.buyerChatId}</code>\n` +
              `📦 عنوان: <b>${escapeHtml(newOrder.productName || '')}</b>\n` +
              `💵 مبلغ واریزی مشتری به کارت شما: <b>${newOrder.retailPrice.toLocaleString()} تومان</b>\n` +
              (newOrder.type !== 'deposit'
                ? `📉 هزینه عمده (ثبت در بدهی شما): <b>${newOrder.wholesalePrice.toLocaleString()} تومان</b>\n💎 <b>سود خالص شما: ${newOrder.profit.toLocaleString()} تومان</b>\n\n`
                : `\n`) +
              `جهت تایید فیش و انجام خودکار عملیات برای مشتری، روی دکمه شیشه‌ای زیر کلیک نمایید:`;

            const adminInlineKeyboard: any = {
              inline_keyboard: [
                [
                  {
                    text:
                      newOrder.type === 'deposit'
                        ? '✅ تایید فیش و شارژ کیف پول مشتری'
                        : newOrder.type === 'renew'
                        ? '✅ تایید فیش و تمدید آنی سرویس'
                        : '✅ تایید فیش و صدور آنی کانفیگ',
                    callback_data: `child_approve_${orderId}`,
                    style: 'success'
                  }
                ],
                [
                  {
                    text: '❌ رد فیش واریزی',
                    callback_data: `child_reject_${orderId}`,
                    style: 'danger'
                  }
                ]
              ]
            };

            await bot.sendPhoto(targetAdminChatId, largestPhoto.file_id, {
              caption: childAdminMsg,
              parse_mode: 'HTML',
              reply_markup: adminInlineKeyboard
            });
          } catch (childAdminErr) {
            console.warn('[Reseller Bot Direct Admin Notify Error]', childAdminErr);
          }
          return;
        }
      } catch (msgErr: any) {
        console.error(`[ResellerBot @${sellerChatId} Message Handler Error]:`, msgErr?.message || msgErr);
      }
    });

    // ========================================================================
    // CALLBACK QUERY HANDLERS (Inline Buttons in Reseller Bot)
    // ========================================================================
    bot.on('callback_query', async query => {
      try {
        if (!query.message || !query.data) return;
        const buyerChatId = query.message.chat.id;
        const msgId = query.message.message_id;
        const data = query.data;
        const sessionKey = getSessionKey(buyerChatId);

        const seller = db.getUser(sellerChatId);
        if (!seller || !seller.sellerBot) return;
        const botCfg = seller.sellerBot;
        const targetAdminChatId = botCfg.adminChatId ? Number(botCfg.adminChatId) : sellerChatId;
        const isFromAdmin =
          buyerChatId === targetAdminChatId ||
          buyerChatId === sellerChatId ||
          Number(query.from.id) === targetAdminChatId ||
          Number(query.from.id) === sellerChatId;

        if (data === 'check_reseller_fj') {
          this.forceJoinCache.delete(`${sellerChatId}_${buyerChatId}`);
          const joined = await checkBuyerForceJoin(buyerChatId, seller);
          if (joined) {
            await bot.answerCallbackQuery(query.id, { text: '✅ عضویت شما در کانال تایید شد! خوش آمدید.', show_alert: true }).catch(() => {});
            await bot.deleteMessage(buyerChatId, msgId).catch(() => {});
            const effectiveBotName = this.getEffectiveBotName(seller);
            const buyerRec = (botCfg.buyers || []).find(b => b.chatId === buyerChatId);
            if (buyerRec?.referredBy && !buyerRec.referralRewarded) {
              await processPendingReferralReward(buyerChatId, seller);
            }
            const customWelcome = (botCfg.welcomeMessage || '').trim();
            const welcome = customWelcome
              ? `${customWelcome}\n\n🆔 شناسه کاربری شما: <code>${buyerChatId}</code>\n💰 موجودی کیف پول: <b>${(buyerRec?.balance || 0).toLocaleString()} تومان</b>`
              : `👋 سلام <b>${escapeHtml(query.from.first_name || 'کاربر گرامی')}</b> عزیز،\nبه ربات رسمی فروش اشتراک‌های پرسرعت <b>${escapeHtml(effectiveBotName)}</b> خوش آمدید! 🚀\n\n🆔 شناسه کاربری شما: <code>${buyerChatId}</code>\n💰 موجودی کیف پول: <b>${(buyerRec?.balance || 0).toLocaleString()} تومان</b>\n\nلطفاً یکی از گزینه‌های منوی زیر را انتخاب نمایید:`;

            await bot.sendMessage(buyerChatId, welcome, {
              parse_mode: 'HTML',
              reply_markup: getMainKeyboard(seller, isFromAdmin)
            });
          } else {
            await bot.answerCallbackQuery(query.id, { text: '❌ شما هنوز در کانال عضو نشده‌اید! ابتدا عضو شوید و سپس این دکمه را بزنید.', show_alert: true }).catch(() => {});
          }
          return;
        }

        // Enforce Force Join on all buyer callback actions
        if (!isFromAdmin) {
          const isJoined = await checkBuyerForceJoin(buyerChatId, seller);
          if (!isJoined) {
            await bot.answerCallbackQuery(query.id, { text: '⚠️ لطفاً ابتدا در کانال فروشگاه عضو شوید.', show_alert: true }).catch(() => {});
            return;
          }
        }

        if (data.startsWith('buyer_free_test_opt_')) {
          const optId = data.replace('buyer_free_test_opt_', '').trim();
          await bot.answerCallbackQuery(query.id, { text: '⏳ در حال بررسی و ساخت اکانت تست...' }).catch(() => {});
          if (!botCfg.buyers) botCfg.buyers = [];
          let buyerRec = botCfg.buyers.find(b => b.chatId === buyerChatId);
          if (!buyerRec) {
            buyerRec = {
              chatId: buyerChatId,
              username: query.from?.username,
              name: [query.from?.first_name, query.from?.last_name].filter(Boolean).join(' ') || 'کاربر',
              joinedAt: new Date().toISOString(),
              testUsed: false,
              testCount: 0,
              balance: 0
            };
            botCfg.buyers.push(buyerRec);
          }
          const state = db.getState();
          if (state.freeTestEnabled === false || botCfg.freeTestEnabled === false) {
            await bot.sendMessage(buyerChatId, '⚠️ اکانت تست رایگان در حال حاضر غیرفعال می‌باشد.');
            return;
          }
          const quotaCheck = getBuyerTestQuotaInfo(buyerRec, botCfg, seller, state);
          if (!isFromAdmin && !quotaCheck.canTake) {
            await bot.sendMessage(
              buyerChatId,
              quotaCheck.reason || '⚠️ سهمیه تست رایگان شما به پایان رسیده است.'
            );
            return;
          }
          if (isFromAdmin && (quotaCheck.sellerQuota.blocked || !quotaCheck.sellerQuota.canTake)) {
            await bot.sendMessage(
              buyerChatId,
              quotaCheck.sellerQuota.blocked
                ? '❌ دسترسی صدور تست رایگان برای حساب همکار شما توسط مدیریت غیرفعال شده است.'
                : `❌ سقف مجاز تست رایگان حساب همکار شما (${quotaCheck.sellerQuota.used} از ${quotaCheck.sellerQuota.limit}) به پایان رسیده است.`
            );
            return;
          }

          const options = getEffectiveFreeTestOptions(state, botCfg.freeTestAllowedOptionIds);
          const selectedOption = options.find(o => o.id === optId) || options[0];
          if (!selectedOption) {
            await bot.sendMessage(buyerChatId, '❌ گزینه تست انتخاب‌شده معتبر نیست.');
            return;
          }
          const volGb = selectedOption.isDefaultFallback
            ? (botCfg.freeTestVolumeGb || selectedOption.volumeGb || 1)
            : selectedOption.volumeGb;
          const durDays = selectedOption.isDefaultFallback
            ? (botCfg.freeTestDurationDays || selectedOption.durationDays || 1)
            : selectedOption.durationDays;

          await bot.sendMessage(buyerChatId, `⏳ در حال ساخت اکانت تست «${selectedOption.name}» شما در سرور...`);
          try {
            const cleanCustom = `test_${buyerChatId}_${Date.now().toString().slice(-4)}`;
            const optionTitle = selectedOption.isDefaultFallback
              ? `تست رایگان (${volGb}GB - ${durDays} روز)`
              : `تست ${selectedOption.name} (${volGb}GB - ${durDays} روز)`;
            const testInboundIds = (selectedOption.inboundIds && selectedOption.inboundIds.length > 0)
              ? selectedOption.inboundIds
              : (state.freeTestInboundId ? [state.freeTestInboundId] : undefined);

            const clientResult = await multiPanel.createClientConfig({
              user: seller,
              product: {
                name: optionTitle,
                volumeGb: volGb,
                durationDays: durDays,
                panelType: selectedOption.panelType || 'sanaei',
                inboundIds: testInboundIds,
                rebeccaInboundTags: selectedOption.rebeccaInboundTags,
                panel4InboundIds: selectedOption.panel4InboundIds,
                panel5InboundIds: selectedOption.panel5InboundIds,
                panel6InboundIds: selectedOption.panel6InboundIds,
                limitIp: 1
              },
              customName: cleanCustom
            });

            const nextBuyerCount = getUsedTestCount(buyerRec) + 1;
            buyerRec.testCount = nextBuyerCount;
            const buyerCap = botCfg.freeTestMaxPerBuyer !== undefined ? Number(botCfg.freeTestMaxPerBuyer) : 1;
            buyerRec.testUsed = buyerCap > 0 ? nextBuyerCount >= buyerCap : true;
            incrementUserTestCount(seller, state);

            const mainSub =
              clientResult.subUrl ||
              clientResult.sanaeiSubUrl ||
              clientResult.rebeccaSubUrl ||
              clientResult.mroceanSubUrl ||
              clientResult.panel4SubUrl ||
              clientResult.panel5SubUrl ||
              clientResult.panel6SubUrl ||
              '';

            const testPurchase: any = {
              id: clientResult.clientEmail,
              name: optionTitle,
              price: 0,
              subId: clientResult.subId,
              subUrl: mainSub,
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

            seller.purchases = seller.purchases || [];
            seller.purchases.push(testPurchase);

            const testOrder: SellerBotOrder = {
              id: `ord_test_${Date.now()}`,
              buyerChatId,
              buyerUsername: buyerRec.username,
              buyerName: buyerRec.name,
              type: 'free_test',
              productName: testPurchase.name,
              volumeGb: volGb,
              durationDays: durDays,
              retailPrice: 0,
              wholesalePrice: 0,
              profit: 0,
              status: 'approved',
              createdAt: testPurchase.createdAt,
              approvedAt: testPurchase.createdAt,
              deliveredPurchaseId: testPurchase.id,
              deliveredSubUrl: mainSub
            };
            if (!botCfg.orders) botCfg.orders = [];
            botCfg.orders.push(testOrder);
            db.saveUser(seller);

            await this.sendBuyerServiceInfo(bot, seller, buyerChatId, { order: testOrder, purchase: testPurchase });
          } catch (testErr: any) {
            await bot.sendMessage(buyerChatId, '❌ خطا در صدور اکانت تست. لطفاً با پشتیبانی در ارتباط باشید.');
          }
          return;
        }

        // --------------------------------------------------------------------
        // 1. BUYER CATEGORY & PRODUCT NAVIGATION (Identical to Main Bot)
        // --------------------------------------------------------------------
        if (data === 'back_to_categories') {
          await bot.answerCallbackQuery(query.id).catch(() => {});
          await sendCategoriesOrProductsMenu(buyerChatId, seller, msgId);
          return;
        }

        if (data.startsWith('cat_')) {
          const catId = data.replace('cat_', '');
          const state = db.getState();
          const categories = (state.categories || []).filter(c => c && !c.disabled);
          const activeProducts = getAvailableProductsForReseller(seller);

          const cat = categories.find(
            c =>
              String(c.id).trim().toLowerCase() === String(catId).trim().toLowerCase() ||
              String(c.name).trim().toLowerCase() === String(catId).trim().toLowerCase()
          );
          if (!cat) {
            await bot.answerCallbackQuery(query.id, { text: '❌ این دسته‌بندی غیرفعال یا حذف شده است.' });
            return;
          }
          const catName = cat.name;
          const prods = activeProducts.filter(
            p =>
              String(p.categoryId || '').trim().toLowerCase() === String(cat.id).trim().toLowerCase() ||
              String(p.categoryId || '').trim().toLowerCase() === String(cat.name).trim().toLowerCase()
          );

          if (prods.length === 0) {
            await bot.answerCallbackQuery(query.id, { text: '❌ محصول فعالی در این دسته وجود ندارد.' });
            return;
          }

          const inline_keyboard: any[][] = prods.map(p => [
            {
              text: this.getResellerProductButtonLabel(seller, p),
              callback_data: `select_prod_${p.id}`,
              style: 'success'
            }
          ]);

          inline_keyboard.push([
            {
              text: '🔙 بازگشت به لیست دسته‌ها',
              callback_data: 'back_to_categories',
              style: 'danger'
            }
          ]);

          await bot.answerCallbackQuery(query.id).catch(() => {});
          const textMsg = `📁 <b>دسته‌بندی: ${escapeHtml(catName)}</b>\n\nلطفاً سرویس مورد نظر خود را جهت مشاهده جزئیات و خرید انتخاب کنید:`;
          await bot
            .editMessageText(textMsg, {
              chat_id: buyerChatId,
              message_id: msgId,
              parse_mode: 'HTML',
              reply_markup: { inline_keyboard }
            })
            .catch(async () => {
              await bot.sendMessage(buyerChatId, textMsg, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
            });
          return;
        }

        if (data === 'open_cvol') {
          await bot.answerCallbackQuery(query.id).catch(() => {});
          await this.sendBuyerCustomVolumeStart(bot, seller, buyerChatId, sessionKey);
          return;
        }

        if (data.startsWith('buyer_cvol_panel_')) {
          const panelKey = data.replace('buyer_cvol_panel_', '');
          await bot.answerCallbackQuery(query.id).catch(() => {});
          await this.sendBuyerCustomVolumeStart(bot, seller, buyerChatId, sessionKey, panelKey);
          return;
        }

        if (data.startsWith('select_prod_') || data.startsWith('buy_prod_')) {
          const prodId = data.replace(/^select_prod_|^buy_prod_/, '');
          const product = getAvailableProductsForReseller(seller).find(p => p.id === prodId);
          if (!product) {
            await bot.answerCallbackQuery(query.id, { text: '❌ این محصول یا دسته‌بندی آن غیرفعال است.' });
            return;
          }

          const { retailPrice } = this.getProductPricesForSeller(seller, product);
          const buyerRec = (botCfg.buyers || []).find(b => b.chatId === buyerChatId);
          const buyerBal = buyerRec?.balance || 0;

          const detailMsg =
            `🛍 <b>مشخصات سرویس انتخابی:</b>\n\n` +
            `📦 <b>نام سرویس:</b> ${escapeHtml(product.name)}\n` +
            `📊 <b>حجم ترافیک:</b> ${product.volumeGb} گیگابایت\n` +
            `⏳ <b>مدت اعتبار:</b> ${product.durationDays || 'نامحدود'} روز\n` +
            `💰 <b>قیمت سرویس:</b> <b>${retailPrice.toLocaleString()} تومان</b>\n` +
            `👛 <b>موجودی کیف پول شما:</b> ${buyerBal.toLocaleString()} تومان\n\n` +
            `لطفاً نحوه ثبت سفارش و نام‌گذاری کانفیگ خود را انتخاب کنید:`;

          const backCallback = product.categoryId ? `cat_${product.categoryId}` : 'back_to_categories';

          const inline_keyboard: any[][] = [
            [
              {
                text:
                  buyerBal >= retailPrice
                    ? '⚡ خرید آنی با کسر از کیف پول (نام خودکار)'
                    : '🛒 تایید خرید و دریافت شماره کارت (نام خودکار)',
                callback_data: `confirm_buy_${product.id}`,
                style: 'success'
              }
            ],
            [
              {
                text: '✏️ انتخاب نام دلخواه برای کانفیگ',
                callback_data: `custom_name_prod_${product.id}`,
                style: 'primary'
              }
            ],
            [
              {
                text: '🎫 ثبت کد تخفیف روی این خرید',
                callback_data: `apply_coupon_prod_${product.id}`,
                style: 'primary'
              }
            ],
            [
              {
                text: '🔙 بازگشت به لیست محصولات',
                callback_data: backCallback,
                style: 'danger'
              }
            ]
          ];

          await bot.answerCallbackQuery(query.id).catch(() => {});
          await bot
            .editMessageText(detailMsg, {
              chat_id: buyerChatId,
              message_id: msgId,
              parse_mode: 'HTML',
              reply_markup: { inline_keyboard }
            })
            .catch(async () => {
              await bot.sendMessage(buyerChatId, detailMsg, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
            });
          return;
        }

        if (data.startsWith('apply_coupon_prod_')) {
          const prodId = data.replace('apply_coupon_prod_', '');
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, {
            action: 'buyer_enter_prod_coupon',
            data: { productId: prodId }
          });
          await bot.sendMessage(
            buyerChatId,
            `🎫 لطفاً <b>کد تخفیف</b> خود را ارسال نمایید:`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        if (data.startsWith('custom_name_prod_')) {
          const prodId = data.replace('custom_name_prod_', '');
          await bot.answerCallbackQuery(query.id).catch(() => {});
          const prevCoupon = this.userSessionStates.get(sessionKey)?.data?.appliedCouponCode;
          this.userSessionStates.set(sessionKey, {
            action: 'awaiting_custom_name',
            data: { productId: prodId, appliedCouponCode: prevCoupon }
          });
          await bot.sendMessage(
            buyerChatId,
            `✏️ لطفاً <b>نام دلخواه</b> خود را برای این کانفیگ با حروف انگلیسی ارسال نمایید (مثلاً: <code>reza_vip</code>):`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        if (data.startsWith('confirm_buy_')) {
          const prodId = data.replace('confirm_buy_', '');
          const product = getAvailableProductsForReseller(seller).find(p => p.id === prodId);
          if (!product) {
            await bot.answerCallbackQuery(query.id, { text: '❌ این محصول یا دسته‌بندی آن غیرفعال است.' });
            return;
          }
          await bot.answerCallbackQuery(query.id).catch(() => {});
          await startProductInvoiceOrWalletFlow(buyerChatId, seller, product);
          return;
        }

        // --------------------------------------------------------------------
        // 2. BUYER SERVICES, LIVE STATUS, DIRECT CONFIGS & RENEWAL
        // --------------------------------------------------------------------
        if (data === 'my_services_list' || data === 'user_purchases_list') {
          await bot.answerCallbackQuery(query.id).catch(() => {});
          await sendMyServicesList(buyerChatId, seller, 0);
          return;
        }

        if (data && data.startsWith('my_services_page_')) {
          const pNum = parseInt(data.replace('my_services_page_', ''), 10) || 0;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          await sendMyServicesList(buyerChatId, seller, pNum, query.message?.message_id);
          return;
        }

        if (data === 'buyer_referral_menu') {
          await bot.answerCallbackQuery(query.id).catch(() => {});
          await sendBuyerReferralMenu(buyerChatId, seller);
          return;
        }

        if (data === 'buyer_redeem_gift_code') {
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, { action: 'buyer_enter_gift_code' });
          await bot.sendMessage(
            buyerChatId,
            `🎁 لطفاً <b>کد هدیه</b> یا <b>کد تخفیف</b> خود را ارسال نمایید:`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        if (data === 'buyer_deposit_start') {
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, { action: 'awaiting_deposit_amount' });
          await bot.sendMessage(
            buyerChatId,
            `💳 لطفاً مبلغ مورد نظر جهت شارژ کیف پول را به <b>تومان</b> (مثلاً <code>100000</code>) ارسال نمایید:`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        if (data.startsWith('view_srv_') || data.startsWith('refresh_srv_')) {
          const refKey = data.replace(/^view_srv_|^refresh_srv_/, '');
          await bot.answerCallbackQuery(query.id, { text: '⏳ در حال استعلام لحظه‌ای از سرور...' }).catch(() => {});
          const ord = (botCfg.orders || []).find(o => o.id === refKey || o.deliveredPurchaseId === refKey);
          const purchase = (seller.purchases || []).find((p: any) => p.id === refKey || (ord && p.id === ord.deliveredPurchaseId));
          await this.sendBuyerServiceInfo(bot, seller, buyerChatId, { order: ord, purchase });
          return;
        }

        if (data.startsWith('direct_srv_')) {
          const refKey = data.replace('direct_srv_', '');
          await bot.answerCallbackQuery(query.id, { text: '⏳ در حال استخراج کانفیگ‌های مستقیم از همه پنل‌ها...' }).catch(() => {});
          const ord = (botCfg.orders || []).find(o => o.id === refKey || o.deliveredPurchaseId === refKey);
          const purchase = (seller.purchases || []).find((p: any) => p.id === refKey || (ord && p.id === ord.deliveredPurchaseId));
          const subUrl =
            purchase?.unifiedSubUrl ||
            purchase?.subUrl ||
            purchase?.sanaeiSubUrl ||
            purchase?.rebeccaSubUrl ||
            purchase?.mroceanSubUrl ||
            purchase?.panel4SubUrl ||
            purchase?.panel5SubUrl ||
            purchase?.panel6SubUrl ||
            ord?.deliveredSubUrl ||
            '';

          if (!subUrl) {
            await bot.sendMessage(buyerChatId, '❌ لینک سابسکریپشن برای این سرویس یافت نشد.');
            return;
          }

          const panelItems = purchase
            ? await multiPanel.extractPanelLinksAndSampleConfigs(purchase)
            : [{ panel: 'primary' as const, label: 'سرور اصلی', icon: '🔗', subUrl, sampleConfig: '', allConfigs: await extractDirectConfigsFromSubUrl(subUrl) }];

          const sections: string[] = [];
          for (const item of panelItems) {
            const list = item.allConfigs && item.allConfigs.length > 0
              ? item.allConfigs
              : await extractDirectConfigsFromSubUrl(item.subUrl);
            if (list.length > 0) {
              const cleanLblMap: Record<string, string> = { sanaei: 'سرور ۱', rebecca: 'سرور ۲', mrocean: 'سرور ۳', panel4: 'سرور ۴', panel5: 'سرور ۵', panel6: 'سرور ۶', primary: 'سرور اصلی' };
              const lbl = cleanLblMap[item.panel] || item.label;
              const topLines = list.slice(0, 6).map(c => `<code>${escapeHtml(c)}</code>`).join('\n');
              sections.push(`${item.icon} <b>${lbl}:</b>\n${topLines}`);
            }
          }

          if (sections.length === 0) {
            await bot.sendMessage(
              buyerChatId,
              `ℹ️ کانفیگ تکی از لینک ساب استخراج نشد. لطفاً مستقیماً از لینک سابسکریپشن استفاده نمایید:\n\n<code>${escapeHtml(subUrl)}</code>`,
              { parse_mode: 'HTML' }
            );
            return;
          }

          const out = `⚙️ <b>کانفیگ‌های مستقیم سرویس شما (از همه پنل‌ها):</b>\n\n${sections.join('\n\n')}\n\n💡 <i>با لمس هر خط، کانفیگ مربوطه کپی می‌شود.</i>`;
          const chunks = splitTelegramHtmlChunks(out, 3850);
          for (const ch of chunks) {
            await bot.sendMessage(buyerChatId, ch, { parse_mode: 'HTML', disable_web_page_preview: true });
          }
          return;
        }

        if (data.startsWith('renew_srv_')) {
          const refKey = data.replace('renew_srv_', '');
          await bot.answerCallbackQuery(query.id).catch(() => {});

          const ord = (botCfg.orders || []).find(o => o.id === refKey || o.deliveredPurchaseId === refKey);
          const purchase = (seller.purchases || []).find((p: any) => p.id === refKey || (ord && p.id === ord.deliveredPurchaseId));

          if (!ord && !purchase) {
            await bot.sendMessage(buyerChatId, '❌ سرویس مورد نظر جهت تمدید یافت نشد.');
            return;
          }

          const state = db.getState();
          const prodId = ord?.productId || purchase?.productId;
          const product = prodId ? (state.products || []).find(p => p.id === prodId) : null;

          const volGb = Number(product?.volumeGb || ord?.volumeGb || purchase?.volumeGb || 10);
          const durDays = Number(product?.durationDays || ord?.durationDays || purchase?.durationDays || 30);

          let wholesalePrice = 0;
          let retailPrice = 0;

          if (product) {
            const prices = this.getProductPricesForSeller(seller, product);
            wholesalePrice = prices.wholesalePrice;
            retailPrice = prices.retailPrice;
          } else {
            const cvol = this.getCustomVolumePricesForSeller(seller, purchase?.panelType || ord?.panelType);
            wholesalePrice = Math.round(volGb * cvol.wholesalePricePerGb);
            retailPrice = ord?.retailPrice && ord.retailPrice > 0 ? ord.retailPrice : Math.round(volGb * cvol.retailPricePerGb);
          }

          const buyerRec = (botCfg.buyers || []).find(b => b.chatId === buyerChatId);
          const buyerBal = buyerRec?.balance || 0;
          const srvName = ord?.customName || purchase?.customName || ord?.productName || purchase?.name || 'سرویس اختصاصی';

          const renewMsg =
            `♻️ <b>تایید تمدید سرویس (${escapeHtml(srvName)})</b>\n\n` +
            `🆔 <b>شناسه کانفیگ:</b> <code>${escapeHtml(String(purchase?.id || ord?.deliveredPurchaseId || refKey))}</code>\n` +
            `📊 <b>حجم شارژ مجدد:</b> ${volGb} گیگابایت (مصرف قبلی صفر می‌شود)\n` +
            `⏳ <b>مدت اعتبار جدید:</b> ${durDays} روز\n` +
            `💰 <b>هزینه تمدید:</b> <b>${retailPrice.toLocaleString()} تومان</b>\n` +
            `👛 <b>موجودی کیف پول شما:</b> ${buyerBal.toLocaleString()} تومان\n\n` +
            `⚠️ <i>با تمدید سرویس، لینک سابسکریپشن و کانفیگ شما بدون تغییر باقی می‌ماند و نیازی به تعویض لینک در گوشی نیست.</i>`;

          const inline_keyboard: any[][] = [
            [
              {
                text:
                  buyerBal >= retailPrice
                    ? '⚡ تایید و تمدید آنی با کسر از کیف پول'
                    : '💳 تایید تمدید و دریافت شماره کارت',
                callback_data: `confirm_renew_${refKey}`,
                style: 'success'
              }
            ]
          ];

          if (isFromAdmin) {
            inline_keyboard.push([
              {
                text: '👑 تمدید مستقیم توسط شما (ادمین همکار)',
                callback_data: `admin_direct_renew_${refKey}`,
                style: 'primary'
              }
            ]);
          }

          inline_keyboard.push([
            {
              text: '🔙 انصراف و بازگشت',
              callback_data: `view_srv_${refKey}`,
              style: 'danger'
            }
          ]);

          await bot.sendMessage(buyerChatId, renewMsg, {
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard }
          });
          return;
        }

        if (data.startsWith('confirm_renew_')) {
          const refKey = data.replace('confirm_renew_', '');
          await bot.answerCallbackQuery(query.id).catch(() => {});

          const ord = (botCfg.orders || []).find(o => o.id === refKey || o.deliveredPurchaseId === refKey);
          const purchase = (seller.purchases || []).find((p: any) => p.id === refKey || (ord && p.id === ord.deliveredPurchaseId));
          if (!ord && !purchase) {
            await bot.sendMessage(buyerChatId, '❌ سرویس مورد نظر یافت نشد.');
            return;
          }

          const state = db.getState();
          const prodId = ord?.productId || purchase?.productId;
          const product = prodId ? (state.products || []).find(p => p.id === prodId) : null;

          const volGb = Number(product?.volumeGb || ord?.volumeGb || purchase?.volumeGb || 10);
          const durDays = Number(product?.durationDays || ord?.durationDays || purchase?.durationDays || 30);

          let wholesalePrice = 0;
          let retailPrice = 0;

          if (product) {
            const prices = this.getProductPricesForSeller(seller, product);
            wholesalePrice = prices.wholesalePrice;
            retailPrice = prices.retailPrice;
          } else {
            const cvol = this.getCustomVolumePricesForSeller(seller, purchase?.panelType || ord?.panelType);
            wholesalePrice = Math.round(volGb * cvol.wholesalePricePerGb);
            retailPrice = ord?.retailPrice && ord.retailPrice > 0 ? ord.retailPrice : Math.round(volGb * cvol.retailPricePerGb);
          }

          const buyerRec = (botCfg.buyers || []).find(b => b.chatId === buyerChatId);
          const buyerBal = buyerRec?.balance || 0;
          const srvName = ord?.customName || purchase?.customName || ord?.productName || purchase?.name || 'سرویس اختصاصی';
          const targetPurchaseId = purchase?.id || ord?.deliveredPurchaseId;
          const targetSubUrl = purchase?.subUrl || ord?.deliveredSubUrl;

          // If buyer has enough balance in Bot 2 wallet -> Instant renewal!
          if (buyerBal >= retailPrice && retailPrice > 0 && buyerRec) {
            buyerRec.balance = Math.max(0, buyerBal - retailPrice);
            const renewOrderId = `ord_ren_${Date.now()}_${Math.floor(100 + Math.random() * 899)}`;
            const renewOrder: SellerBotOrder = {
              id: renewOrderId,
              buyerChatId,
              buyerUsername: buyerRec.username || '',
              buyerName: buyerRec.name || 'مشتری',
              type: 'renew',
              productId: prodId,
              productName: `تمدید ${srvName}`,
              volumeGb: volGb,
              durationDays: durDays,
              retailPrice,
              wholesalePrice,
              profit: Math.max(0, retailPrice - wholesalePrice),
              targetOrderId: ord?.id,
              deliveredPurchaseId: targetPurchaseId,
              deliveredSubUrl: targetSubUrl,
              status: 'pending',
              createdAt: new Date().toISOString()
            };
            if (!botCfg.orders) botCfg.orders = [];
            botCfg.orders.push(renewOrder);
            db.saveUser(seller);

            await bot.sendMessage(
              buyerChatId,
              `⏳ مبلغ <b>${retailPrice.toLocaleString()} تومان</b> از کیف پول شما کسر شد. در حال تمدید آنی سرویس در سرور...`,
              { parse_mode: 'HTML' }
            );

            const res = await this.fulfillResellerOrder(sellerChatId, renewOrderId);
            if (!res.success) {
              const freshSeller = db.getUser(sellerChatId);
              const freshBuyer = freshSeller?.sellerBot?.buyers?.find(b => b.chatId === buyerChatId);
              if (freshBuyer && freshSeller) {
                freshBuyer.balance = (freshBuyer.balance || 0) + retailPrice;
                db.saveUser(freshSeller);
              }
              await bot.sendMessage(buyerChatId, `❌ خطا در تمدید سرویس: ${res.message}\nمبلغ به کیف پول شما بازگردانده شد.`);
            }
            return;
          }

          const payableAmount = Math.max(0, retailPrice - buyerBal);
          this.userSessionStates.set(sessionKey, {
            action: 'awaiting_receipt',
            data: {
              type: 'renew',
              productId: prodId,
              productName: `تمدید ${srvName}`,
              volumeGb: volGb,
              durationDays: durDays,
              retailPrice,
              payableAmount,
              usedWalletAmount: buyerBal > 0 ? buyerBal : 0,
              wholesalePrice,
              targetOrderId: ord?.id,
              deliveredPurchaseId: targetPurchaseId,
              deliveredSubUrl: targetSubUrl
            }
          });

          const cardNum = (botCfg.cardNumber || '').trim() || 'شماره کارت توسط مدیر فروشگاه ثبت نشده است';
          const cardHolder = (botCfg.cardHolder || '').trim() || 'مدیر فروشگاه';

          await bot.sendMessage(
            buyerChatId,
            `💳 <b>فاکتور تمدید سرویس (${escapeHtml(srvName)}):</b>\n\n` +
              `📊 <b>حجم مجدد:</b> ${volGb} گیگابایت\n` +
              `⏳ <b>مدت اعتبار:</b> ${durDays} روز\n` +
              `💰 <b>هزینه تمدید:</b> ${retailPrice.toLocaleString()} تومان\n` +
              (buyerBal > 0
                ? `👛 <b>کسر از کیف پول:</b> ${buyerBal.toLocaleString()} تومان\n💵 <b>مبلغ قابل واریز:</b> <b>${payableAmount.toLocaleString()} تومان</b>\n\n`
                : `💵 <b>مبلغ قابل واریز:</b> <b>${payableAmount.toLocaleString()} تومان</b>\n\n`) +
              `🏦 <b>شماره کارت جهت واریز:</b>\n` +
              `<code>${escapeHtml(cardNum)}</code>\n` +
              `👤 <b>به نام:</b> <b>${escapeHtml(cardHolder)}</b>\n\n` +
              `📸 لطفاً پس از واریز، <b>عکس فیش واریزی</b> را همینجا ارسال فرمایید تا سرویس شما بلافاصله تمدید شود:`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        // --------------------------------------------------------------------
        // 3. RESELLER ADMIN CALLBACKS (Order Approval, Buyers, Prices, Card)
        // --------------------------------------------------------------------
        if (data === 'admin_refresh_stats' || data === 'admin_main' || data === 'admin_panel_main') {
          if (!isFromAdmin) {
            await bot.answerCallbackQuery(query.id, { text: '⛔ عدم دسترسی.' });
            return;
          }
          await bot.answerCallbackQuery(query.id, { text: '✅ بروزرسانی شد.' }).catch(() => {});
          await sendAdminPanelMenu(buyerChatId, seller, msgId);
          return;
        }

        if (data === 'admin_broadcast_start') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          const totalBuyers = getMergedBuyersList(seller).length;
          this.userSessionStates.set(sessionKey, { action: 'admin_broadcast_msg' });
          await bot.sendMessage(
            buyerChatId,
            `📢 <b>ارسال پیام همگانی به تمامی کاربران ربات شما (${totalBuyers} نفر):</b>\n\n` +
              `لطفاً <b>متن پیام</b> یا <b>عکس / ویدیو / فایل / ویس</b> مورد نظر خود را همینجا ارسال نمایید تا بلافاصله برای تمام کاربران ربات شما ارسال شود:\n\n` +
              `💡 <i>برای انصراف، روی دکمه «بازگشت به منوی اصلی» بزنید.</i>`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        if (data === 'admin_dm_buyer_start') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, { action: 'admin_dm_buyer_target' });
          await bot.sendMessage(
            buyerChatId,
            `✉️ <b>ارسال پیام به یک کاربر خاص:</b>\n\n` +
              `لطفاً <b>آیدی عددی تلگرام کاربر</b> (مثلاً <code>123456789</code>) یا <b>@یوزرنیم</b> او را ارسال نمایید:\n\n` +
              `💡 <i>همچنین می‌توانید از بخش «مدیریت مشتریان» وارد پرونده کاربر شده و مستقیم دکمه پیام را بزنید.</i>`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        if (data.startsWith('admin_dm_buyer_')) {
          if (!isFromAdmin) return;
          const targetId = Number(data.replace('admin_dm_buyer_', ''));
          if (!targetId || isNaN(targetId) || targetId <= 0) {
            await bot.answerCallbackQuery(query.id, { text: 'آیدی کاربر نامعتبر است.' });
            return;
          }
          await bot.answerCallbackQuery(query.id).catch(() => {});
          const existingBuyer = getMergedBuyersList(seller).find(b => Number(b.chatId) === targetId);
          this.userSessionStates.set(sessionKey, {
            action: 'admin_dm_buyer_msg',
            data: {
              targetBuyerChatId: targetId,
              targetName: existingBuyer?.name || 'کاربر',
              targetUsername: existingBuyer?.username || ''
            }
          });
          await bot.sendMessage(
            buyerChatId,
            `✉️ <b>ارسال پیام مستقیم به کاربر <code>${targetId}</code></b>\n` +
              (existingBuyer ? `👤 نام: <b>${escapeHtml(existingBuyer.name || 'کاربر')}</b> ${existingBuyer.username ? `(@${escapeHtml(existingBuyer.username)})` : ''}\n` : '') +
              `\nلطفاً <b>متن پیام</b> (یا عکس/ویدیو/فایل/ویس) مورد نظر خود را ارسال کنید:`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        if (data === 'admin_charge_all_buyers_start') {
          if (!isFromAdmin) return;
          const totalBuyers = getMergedBuyersList(seller).length;
          if (totalBuyers === 0) {
            await bot.answerCallbackQuery(query.id, {
              text: 'ℹ️ هنوز هیچ کاربری در ربات شما ثبت نشده است.',
              show_alert: true
            }).catch(() => {});
            return;
          }
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, { action: 'admin_charge_all_amount' });
          await bot.sendMessage(
            buyerChatId,
            `🎁 <b>شارژ موجودی کیف پول کل کاربران ربات (${totalBuyers} نفر):</b>\n\n` +
              `لطفاً مبلغی که می‌خواهید به کیف پول <b>همه کاربران</b> اضافه (یا از همه کسر) شود را به <b>تومان</b> وارد نمایید (مثلاً <code>50000</code>):\n\n` +
              `💡 <i>در مرحله بعد قبل از اعمال نهایی، تاییدیه نمایش داده می‌شود.</i>`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        if (data.startsWith('admin_charge_all_confirm_add_') || data.startsWith('admin_charge_all_confirm_sub_')) {
          if (!isFromAdmin) return;
          const mode: 'add' | 'sub' = data.startsWith('admin_charge_all_confirm_sub_') ? 'sub' : 'add';
          const amount = Number(data.replace(/^admin_charge_all_confirm_(add|sub)_/, ''));
          if (!amount || isNaN(amount) || amount <= 0) {
            await bot.answerCallbackQuery(query.id, { text: 'مبلغ نامعتبر است.' });
            return;
          }
          await bot.answerCallbackQuery(query.id, { text: '⏳ در حال اعمال بر روی کل کاربران...' }).catch(() => {});
          await bot
            .editMessageText(
              `⏳ در حال ${mode === 'add' ? 'شارژ' : 'کسر'} مبلغ <b>${amount.toLocaleString()} تومان</b> برای کل کاربران ربات شما... لطفاً صبر کنید.`,
              {
                chat_id: buyerChatId,
                message_id: msgId,
                parse_mode: 'HTML'
              }
            )
            .catch(() => {});

          const resBulk = await this.chargeAllBuyersWallet(sellerChatId, amount, mode);
          const freshSeller = db.getUser(sellerChatId) || seller;
          if (!resBulk.success) {
            await bot.sendMessage(buyerChatId, `❌ ${resBulk.message}`, {
              reply_markup: getMainKeyboard(freshSeller, true)
            });
            return;
          }

          await bot.sendMessage(
            buyerChatId,
            `✅ <b>${mode === 'add' ? 'شارژ همگانی موجودی کل کاربران' : 'کسر همگانی موجودی کل کاربران'} با موفقیت انجام شد!</b>\n\n` +
              `👥 تعداد کاربران بروزرسانی‌شده: <b>${resBulk.count} نفر</b>\n` +
              `💵 مبلغ هر کاربر: <b>${amount.toLocaleString()} تومان</b>\n` +
              `📊 جمع کل تغییر اعتبار: <b>${(resBulk.totalAmountDelta || 0).toLocaleString()} تومان</b>\n` +
              `🟢 اطلاع‌رسانی موفق به کاربران: <b>${resBulk.notifiedCount} نفر</b>\n` +
              `🔴 عدم دریافت پیام (بلاک/حذف): <b>${resBulk.failedNotifyCount} نفر</b>`,
            { parse_mode: 'HTML', reply_markup: getMainKeyboard(freshSeller, true) }
          );
          await sendAdminPanelMenu(buyerChatId, freshSeller);
          return;
        }

        if (data === 'admin_force_join_menu') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          await sendForceJoinMenu(buyerChatId, seller, msgId);
          return;
        }

        if (data === 'admin_toggle_fj') {
          if (!isFromAdmin) return;
          const channels = getEffectiveForceJoinChannels(seller);
          if (!botCfg.forceJoinEnabled && channels.length === 0) {
            await bot.answerCallbackQuery(query.id, {
              text: '⚠️ ابتدا حداقل یک کانال اضافه کنید تا قفل عضویت اجباری فعال شود.',
              show_alert: true
            }).catch(() => {});
            return;
          }
          botCfg.forceJoinEnabled = !botCfg.forceJoinEnabled;
          this.forceJoinCache.clear();
          db.saveUser(seller);
          await bot.answerCallbackQuery(query.id, {
            text: botCfg.forceJoinEnabled ? '🟢 عضویت اجباری کانال فعال شد.' : '🔴 عضویت اجباری کانال غیرفعال شد.'
          }).catch(() => {});
          await sendForceJoinMenu(buyerChatId, seller, msgId);
          return;
        }

        if (data === 'admin_add_fj_start') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, { action: 'admin_add_fj_channel' });
          await bot.sendMessage(
            buyerChatId,
            `➕ <b>افزودن کانال به عضویت اجباری (ادد اجباری) ربات شما:</b>\n\n` +
              `لطفاً آیدی کانال عمومی خود را با <code>@</code> ارسال نمایید:\n` +
              `مثال ساده: <code>@MyVpnChannel</code>\n\n` +
              `یا اگر می‌خواهید نام دکمه شیشه‌ای را هم خودتان تعیین کنید با ویرگول جدا کنید:\n` +
              `مثال: <code>@MyVpnChannel, کانال اطلاع‌رسانی ما</code>\n\n` +
              `⚠️ <b>فراموش نکنید:</b> حتماً ربات خودتان (${botCfg.botUsername ? `@${escapeHtml(botCfg.botUsername)}` : 'ربات'}) را در آن کانال <b>Admin (مدیر)</b> کنید.`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        if (data.startsWith('admin_del_fj_')) {
          if (!isFromAdmin) return;
          const idx = parseInt(data.replace('admin_del_fj_', ''), 10);
          const list = getEffectiveForceJoinChannels(seller);
          if (!isNaN(idx) && idx >= 0 && idx < list.length) {
            list.splice(idx, 1);
            botCfg.forceJoinChannels = list;
            if (list.length === 0) {
              botCfg.channelUsername = '';
              botCfg.forceJoinEnabled = false;
            }
            this.forceJoinCache.clear();
            db.saveUser(seller);
            await bot.answerCallbackQuery(query.id, { text: '🗑 کانال حذف شد.' }).catch(() => {});
          }
          await sendForceJoinMenu(buyerChatId, seller, msgId);
          return;
        }

        if (data === 'admin_referral_settings') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          await sendAdminReferralSettingsMenu(buyerChatId, seller, msgId);
          return;
        }

        if (data.startsWith('admin_ref_preset_')) {
          if (!isFromAdmin) return;
          const amount = parseInt(data.replace('admin_ref_preset_', ''), 10);
          if (!isNaN(amount) && amount >= 0) {
            botCfg.referralRewardToman = amount;
            db.saveUser(seller);
            await bot.answerCallbackQuery(query.id, {
              text: amount > 0 ? `✅ پاداش زیرمجموعه‌گیری روی ${amount.toLocaleString()} تومان تنظیم شد.` : '🔴 پاداش زیرمجموعه‌گیری غیرفعال شد.'
            }).catch(() => {});
          }
          await sendAdminReferralSettingsMenu(buyerChatId, seller, msgId);
          return;
        }

        if (data === 'admin_ref_custom_input') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, { action: 'admin_set_referral_reward' });
          await bot.sendMessage(
            buyerChatId,
            `🎁 لطفاً مبلغ پاداش معرفی هر زیرمجموعه را به <b>تومان</b> وارد نمایید (مثلاً <code>5000</code> یا برای غیرفعال‌سازی <code>0</code>):`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        if (data === 'admin_coupons_menu') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          await sendAdminCouponsMenu(buyerChatId, seller, msgId);
          return;
        }

        if (data === 'admin_add_discount_coupon') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, { action: 'admin_create_discount_coupon' });
          await bot.sendMessage(
            buyerChatId,
            `🏷 <b>ساخت کد تخفیف درصدی خرید برای مشتریان ربات شما:</b>\n\n` +
              `لطفاً <b>نام کد</b>، <b>درصد تخفیف (۱ تا ۱۰۰)</b> و <b>تعداد دفعات مجاز</b> را با فاصله ارسال نمایید:\n\n` +
              `📌 مثال (کد OFF20 با ۲۰٪ تخفیف برای ۱۰۰ نفر):\n` +
              `<code>OFF20 20 100</code>`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        if (data === 'admin_add_gift_coupon') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, { action: 'admin_create_gift_coupon' });
          await bot.sendMessage(
            buyerChatId,
            `🎁 <b>ساخت کد هدیه شارژ کیف پول برای مشتریان ربات شما:</b>\n\n` +
              `لطفاً <b>نام کد</b>، <b>مبلغ هدیه (تومان)</b> و <b>تعداد دفعات مجاز</b> را با فاصله ارسال نمایید:\n\n` +
              `📌 مثال (کد GIFT10 به مبلغ ۱۰,۰۰۰ تومان برای ۵۰ نفر):\n` +
              `<code>GIFT10 10000 50</code>`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        if (data.startsWith('admin_del_coupon_')) {
          if (!isFromAdmin) return;
          const idx = parseInt(data.replace('admin_del_coupon_', ''), 10);
          if (Array.isArray(botCfg.coupons) && !isNaN(idx) && idx >= 0 && idx < botCfg.coupons.length) {
            botCfg.coupons.splice(idx, 1);
            db.saveUser(seller);
            await bot.answerCallbackQuery(query.id, { text: '🗑 کد حذف شد.' }).catch(() => {});
          }
          await sendAdminCouponsMenu(buyerChatId, seller, msgId);
          return;
        }

        if (data.startsWith('admin_direct_renew_')) {
          if (!isFromAdmin) {
            await bot.answerCallbackQuery(query.id, { text: '⛔ عدم دسترسی.' });
            return;
          }
          const refKey = data.replace('admin_direct_renew_', '');
          await bot.answerCallbackQuery(query.id, { text: '⏳ در حال تمدید مستقیم سرویس...' }).catch(() => {});

          const ord = (botCfg.orders || []).find(o => o.id === refKey || o.deliveredPurchaseId === refKey);
          const purchase = (seller.purchases || []).find((p: any) => p.id === refKey || (ord && p.id === ord.deliveredPurchaseId));
          if (!purchase) {
            await bot.sendMessage(buyerChatId, '❌ کانفیگ مورد نظر در لیست خریدهای شما یافت نشد.');
            return;
          }

          const state = db.getState();
          const prodId = ord?.productId || purchase?.productId;
          const product = prodId ? (state.products || []).find(p => p.id === prodId) : null;
          const volGb = Number(product?.volumeGb || ord?.volumeGb || purchase?.volumeGb || 10);
          const durDays = Number(product?.durationDays || ord?.durationDays || purchase?.durationDays || 30);

          let wholesalePrice = 0;
          let retailPrice = 0;
          if (product) {
            const prices = this.getProductPricesForSeller(seller, product);
            wholesalePrice = prices.wholesalePrice;
            retailPrice = prices.retailPrice;
          } else {
            const cvol = this.getCustomVolumePricesForSeller(seller, purchase?.panelType || ord?.panelType);
            wholesalePrice = Math.round(volGb * cvol.wholesalePricePerGb);
            retailPrice = ord?.retailPrice || Math.round(volGb * cvol.retailPricePerGb);
          }

          const renewOrderId = `ord_admren_${Date.now()}`;
          const renewOrder: SellerBotOrder = {
            id: renewOrderId,
            buyerChatId: ord?.buyerChatId || buyerChatId,
            buyerUsername: ord?.buyerUsername || '',
            buyerName: ord?.buyerName || 'تمدید مستقیم ادمین',
            type: 'renew',
            productId: prodId,
            productName: `تمدید ${purchase.name || 'سرویس'}`,
            volumeGb: volGb,
            durationDays: durDays,
            retailPrice,
            wholesalePrice,
            profit: Math.max(0, retailPrice - wholesalePrice),
            targetOrderId: ord?.id,
            deliveredPurchaseId: purchase.id,
            deliveredSubUrl: purchase.subUrl,
            status: 'pending',
            createdAt: new Date().toISOString()
          };
          if (!botCfg.orders) botCfg.orders = [];
          botCfg.orders.push(renewOrder);
          db.saveUser(seller);

          const res = await this.fulfillResellerOrder(sellerChatId, renewOrderId);
          if (res.success) {
            await bot.sendMessage(
              buyerChatId,
              `✅ سرویس <code>${escapeHtml(purchase.id)}</code> با موفقیت تمدید شد و مبلغ عمده (<b>${wholesalePrice.toLocaleString()} تومان</b>) در لیست بدهی شما منظور گردید.`,
              { parse_mode: 'HTML' }
            );
          } else {
            await bot.sendMessage(buyerChatId, `❌ خطا در تمدید: ${res.message}`);
          }
          return;
        }

        // Reseller Admin: Cancel / Revoke Service (<1GB refund rule)
        if (data.startsWith('admin_cancel_srv_')) {
          if (!isFromAdmin) return;
          const refKey = data.replace('admin_cancel_srv_', '');
          const order = (botCfg.orders || []).find(o => o.id === refKey);
          const purchaseId = order?.deliveredPurchaseId || refKey;
          await bot.answerCallbackQuery(query.id, { text: '⏳ در حال بررسی مصرف و ابطال کانفیگ در سرور...' }).catch(() => {});

          const cancelRes = await cancelSellerPurchase(sellerChatId, purchaseId);
          if (cancelRes.success) {
            if (order) {
              const updatedSeller = db.getUser(sellerChatId) || seller;
              const matchingOrder = (updatedSeller.sellerBot?.orders || []).find(o => o.id === order.id);
              if (matchingOrder) {
                matchingOrder.status = 'rejected';
                matchingOrder.rejectReason = 'ابطال شده توسط مدیر فروشگاه';
                db.saveUser(updatedSeller);
              }
            }
            await bot.sendMessage(buyerChatId, cancelRes.message, { parse_mode: 'HTML' });
          } else {
            await bot.sendMessage(buyerChatId, cancelRes.message, { parse_mode: 'HTML' });
          }
          return;
        }

        // Seller Panel in Bot 2: Credit & Debt Status
        if (data === 'seller_credit_status') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          const currentSeller = db.getUser(sellerChatId) || seller;
          const debt = currentSeller.debt || 0;
          const limit = currentSeller.debtLimit || 0;
          const remainingCredit = currentSeller.isUnlimitedLimit ? -1 : Math.max(0, limit - debt);
          const discount = currentSeller.sellerDiscount || 0;

          const msgText =
            `📉 <b>وضعیت بدهی و اعتبار پنل همکاری شما:</b>\n` +
            `━━━━━━━━━━━━━━━━━━\n` +
            `👤 <b>نام همکار:</b> <b>${escapeHtml(currentSeller.name || '')}</b>\n` +
            `💳 <b>بدهی فعلی شما:</b> <b>${debt.toLocaleString()} تومان</b>\n` +
            `🏦 <b>سقف مجاز بدهی (اعتبار):</b> <b>${currentSeller.isUnlimitedLimit ? 'نامحدود' : `${limit.toLocaleString()} تومان`}</b>\n` +
            `🟢 <b>اعتبار باقی‌مانده جهت صدور آنی:</b> <b>${remainingCredit === -1 ? 'نامحدود' : `${remainingCredit.toLocaleString()} تومان`}</b>\n` +
            (discount > 0 ? `🎁 <b>تخفیف همکاری شما:</b> <b>${discount}%</b>\n` : '') +
            `📦 <b>تعداد کل کانفیگ‌های صادر شده:</b> <b>${(currentSeller.purchases || []).length} عدد</b>\n` +
            `💰 <b>مجموع خرید همکاری:</b> <b>${(currentSeller.totalSales || 0).toLocaleString()} تومان</b>\n` +
            `💵 <b>مجموع تسویه شده تا امروز:</b> <b>${(currentSeller.totalPayments || 0).toLocaleString()} تومان</b>\n` +
            `━━━━━━━━━━━━━━━━━━\n` +
            `💡 <i>در هر زمان می‌توانید از طریق دکمه زیر فیش واریزی تسویه بدهی خود را ثبت نمایید:</i>`;

          await bot.sendMessage(buyerChatId, msgText, {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [{ text: '💳 پرداخت بدهی همکار (ثبت فیش تسویه)', callback_data: 'seller_pay_debt_start', style: 'success' }],
                [{ text: '🔙 بازگشت به پنل مدیریت', callback_data: 'admin_panel_main', style: 'primary' }]
              ]
            }
          });
          return;
        }

        // Seller Panel in Bot 2: Pay Debt Start
        if (data === 'seller_pay_debt_start') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          const currentSeller = db.getUser(sellerChatId) || seller;
          this.userSessionStates.set(sessionKey, { action: 'seller_pay_debt_amount' });

          await bot.sendMessage(
            buyerChatId,
            `💳 <b>تسویه حساب و پرداخت بدهی همکاری</b>\n\n` +
              `📉 بدهی فعلی شما: <b>${(currentSeller.debt || 0).toLocaleString()} تومان</b>\n` +
              `🏦 سقف اعتبار شما: <b>${currentSeller.isUnlimitedLimit ? 'نامحدود' : `${(currentSeller.debtLimit || 0).toLocaleString()} تومان`}</b>\n\n` +
              `لطفاً <b>مبلغی که می‌خواهید تسویه کنید</b> را به <b>تومان</b> (مثلاً: <code>500000</code>) ارسال نمایید:`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        // Seller Panel in Bot 2: Today & Monthly Sales Report
        if (data === 'seller_sales_report') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          const currentSeller = db.getUser(sellerChatId) || seller;
          const orders = (currentSeller.sellerBot?.orders || []).filter(
            o => o.status === 'approved' && o.type !== 'deposit' && o.type !== 'free_test'
          );

          const { startMs: todayStartMs, todayFa: todayLabel } = getTehranShamsiDayRange();
          const monthStartMs = Date.now() - 30 * 24 * 60 * 60 * 1000;

          let todayCount = 0;
          let todayRetail = 0;
          let todayWholesale = 0;
          let todayProfit = 0;

          let monthCount = 0;
          let monthRetail = 0;
          let monthWholesale = 0;
          let monthProfit = 0;

          for (const ord of orders) {
            const ts = Date.parse(ord.approvedAt || ord.createdAt || '');
            if (isNaN(ts)) continue;
            const rPrice = ord.retailPrice || 0;
            const wPrice = ord.wholesalePrice || 0;
            const prof = ord.profit ?? Math.max(0, rPrice - wPrice);

            if (ts >= todayStartMs) {
              todayCount++;
              todayRetail += rPrice;
              todayWholesale += wPrice;
              todayProfit += prof;
            }
            if (ts >= monthStartMs) {
              monthCount++;
              monthRetail += rPrice;
              monthWholesale += wPrice;
              monthProfit += prof;
            }
          }

          const reportMsg =
            `📊 <b>گزارش فروش و صورتحساب ربات و پنل همکاری شما</b>\n` +
            `📅 تاریخ امروز: <b>${todayLabel}</b>\n` +
            `━━━━━━━━━━━━━━━━━━\n` +
            `☀️ <b>آمار فروش امروز ربات شما:</b>\n` +
            `• تعداد فروش امروز: <b>${todayCount} سرویس</b>\n` +
            `• کل دریافتی از مشتریان: <b>${todayRetail.toLocaleString()} تومان</b>\n` +
            `• هزینه همکاری (منظور در بدهی): <b>${todayWholesale.toLocaleString()} تومان</b>\n` +
            `• سود خالص امروز شما: <b>${todayProfit.toLocaleString()} تومان</b>\n` +
            `━━━━━━━━━━━━━━━━━━\n` +
            `📆 <b>آمار فروش ۳۰ روز اخیر ربات شما:</b>\n` +
            `• تعداد فروش ماهانه: <b>${monthCount} سرویس</b>\n` +
            `• کل فروش به مشتریان: <b>${monthRetail.toLocaleString()} تومان</b>\n` +
            `• کل هزینه همکاری: <b>${monthWholesale.toLocaleString()} تومان</b>\n` +
            `• سود خالص ۳۰ روز اخیر: <b>${monthProfit.toLocaleString()} تومان</b>\n` +
            `━━━━━━━━━━━━━━━━━━\n` +
            `📉 <b>وضعیت حساب همکاری شما:</b>\n` +
            `• بدهی فعلی شما: <b>${(currentSeller.debt || 0).toLocaleString()} تومان</b>\n` +
            `• سقف اعتبار شما: <b>${currentSeller.isUnlimitedLimit ? 'نامحدود' : `${(currentSeller.debtLimit || 0).toLocaleString()} تومان`}</b>`;

          await bot.sendMessage(buyerChatId, reportMsg, {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [{ text: '💳 پرداخت بدهی همکار (ثبت فیش)', callback_data: 'seller_pay_debt_start', style: 'success' }],
                [{ text: '🔙 بازگشت به پنل مدیریت', callback_data: 'admin_panel_main', style: 'primary' }]
              ]
            }
          });
          return;
        }

        // Seller Panel in Bot 2: Direct Wholesale Config Issuance Menu
        if (data === 'seller_direct_issue_menu') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          const state = db.getState();
          const products = getAvailableProductsForReseller(seller);
          const inline_keyboard: any[][] = [];

          for (const prod of products) {
            const { wholesalePrice } = this.getProductPricesForSeller(seller, prod);
            inline_keyboard.push([
              {
                text: `⚡ ${prod.name} (${prod.volumeGb}GB) | نرخ شما: ${wholesalePrice.toLocaleString()} ت`,
                callback_data: `seller_direct_prod_${prod.id}`,
                style: 'primary'
              }
            ]);
          }

          if (state.customVolumeEnabled !== false) {
            const { wholesalePricePerGb } = this.getCustomVolumePricesForSeller(seller);
            inline_keyboard.push([
              {
                text: `⚡ صدور حجم دلخواه (هر گیگ ${wholesalePricePerGb.toLocaleString()} تومان)`,
                callback_data: 'seller_direct_cvol',
                style: 'success'
              }
            ]);
          }

          inline_keyboard.push([
            { text: '🔙 بازگشت به پنل مدیریت', callback_data: 'admin_panel_main', style: 'danger' }
          ]);

          await bot.sendMessage(
            buyerChatId,
            `🛒 <b>صدور مستقیم کانفیگ همکار (با نرخ عمده همکاری شما):</b>\n\n` +
              `با انتخاب هر یک از محصولات زیر، کانفیگ بلافاصله صادر شده و لینک اشتراک و QR Code آن به شما تحویل داده می‌شود و فقط <b>نرخ همکاری شما</b> در لیست بدهی منظوره می‌گردد:`,
            {
              parse_mode: 'HTML',
              reply_markup: { inline_keyboard }
            }
          );
          return;
        }

        if (data.startsWith('seller_direct_prod_')) {
          if (!isFromAdmin) return;
          const prodId = data.replace('seller_direct_prod_', '');
          await bot.answerCallbackQuery(query.id, { text: '⏳ در حال صدور مستقیم کانفیگ همکار...' }).catch(() => {});
          try {
            const purchase = await executeSellerPortalPurchase(sellerChatId, prodId, undefined, 'portal');
            const updatedSeller = db.getUser(sellerChatId) || seller;
            await this.sendBuyerServiceInfo(bot, updatedSeller, buyerChatId, { purchase });
            await bot.sendMessage(
              buyerChatId,
              `✅ <b>کانفیگ مستقیم همکار با موفقیت صادر شد!</b>\n` +
                `📉 مبلغ همکاری: <b>${(purchase.price || 0).toLocaleString()} تومان</b> در بدهی شما ثبت گردید.\n` +
                `💰 بدهی فعلی شما: <b>${(updatedSeller.debt || 0).toLocaleString()} تومان</b>`,
              { parse_mode: 'HTML' }
            );
          } catch (err: any) {
            await bot.sendMessage(buyerChatId, `❌ خطا در صدور مستقیم کانفیگ: ${err?.message || String(err)}`);
          }
          return;
        }

        if (data === 'seller_direct_cvol') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          await this.sendSellerDirectCustomVolumeStart(bot, seller, buyerChatId, sessionKey);
          return;
        }

        if (data.startsWith('seller_direct_cvol_panel_')) {
          if (!isFromAdmin) return;
          const panelKey = data.replace('seller_direct_cvol_panel_', '');
          await bot.answerCallbackQuery(query.id).catch(() => {});
          await this.sendSellerDirectCustomVolumeStart(bot, seller, buyerChatId, sessionKey, panelKey);
          return;
        }

        if (data.startsWith('child_approve_')) {
          if (!isFromAdmin) {
            await bot.answerCallbackQuery(query.id, { text: '⛔ شما دسترسی مدیریت این ربات را ندارید.' });
            return;
          }
          const orderId = data.replace('child_approve_', '');
          await bot.answerCallbackQuery(query.id, { text: '⏳ در حال انجام عملیات و تحویل به مشتری...' }).catch(() => {});
          const fulfillRes = await this.fulfillResellerOrder(sellerChatId, orderId);
          if (fulfillRes.success) {
            await bot.sendMessage(
              buyerChatId,
              `✅ <b>سفارش <code>${orderId}</code> با موفقیت تایید و انجام شد!</b>\n${fulfillRes.message}`,
              { parse_mode: 'HTML' }
            );
          } else {
            await bot.sendMessage(buyerChatId, `⚠️ <b>خطا در تایید سفارش:</b> ${fulfillRes.message}`, { parse_mode: 'HTML' });
          }
          return;
        }

        if (data.startsWith('child_reject_')) {
          if (!isFromAdmin) {
            await bot.answerCallbackQuery(query.id, { text: '⛔ شما دسترسی مدیریت این ربات را ندارید.' });
            return;
          }
          const orderId = data.replace('child_reject_', '');
          await bot.answerCallbackQuery(query.id, { text: '❌ سفارش رد شد.' }).catch(() => {});
          await this.rejectResellerOrder(sellerChatId, orderId, 'فیش واریزی توسط مدیریت فروشگاه تایید نشد.');
          await bot.sendMessage(buyerChatId, `❌ سفارش <code>${orderId}</code> رد شد و به مشتری اطلاع‌رسانی گردید.`, {
            parse_mode: 'HTML'
          });
          return;
        }

        if (data === 'admin_view_pending') {
          if (!isFromAdmin) return;
          const pendings = (botCfg.orders || []).filter(o => o.status === 'pending');
          if (pendings.length === 0) {
            await bot.answerCallbackQuery(query.id, { text: '✅ هیچ سفارش معلقی وجود ندارد.' });
            return;
          }
          await bot.answerCallbackQuery(query.id).catch(() => {});
          for (const p of pendings.slice(0, 8)) {
            const pMsg =
              `⏳ <b>سفارش منتظر تایید:</b>\n` +
              `🆔 شناسه: <code>${p.id}</code>\n` +
              `👤 مشتری: ${escapeHtml(p.buyerName || '')} (<code>${p.buyerChatId}</code>)\n` +
              `📦 عنوان: <b>${escapeHtml(p.productName || '')}</b>\n` +
              `💵 مبلغ فیش: <b>${(p.retailPrice || 0).toLocaleString()} تومان</b>\n` +
              (p.type !== 'deposit' ? `💎 سود شما: <b>${(p.profit || 0).toLocaleString()} تومان</b>` : '');
            const kbd: any = {
              inline_keyboard: [
                [
                  { text: '✅ تایید و انجام آنی', callback_data: `child_approve_${p.id}`, style: 'success' },
                  { text: '❌ رد سفارش', callback_data: `child_reject_${p.id}`, style: 'danger' }
                ]
              ]
            };
            if (p.receiptFileId) {
              await bot.sendPhoto(buyerChatId, p.receiptFileId, { caption: pMsg, parse_mode: 'HTML', reply_markup: kbd }).catch(() => {});
            } else {
              await bot.sendMessage(buyerChatId, pMsg, { parse_mode: 'HTML', reply_markup: kbd }).catch(() => {});
            }
          }
          return;
        }

        // Admin: Manage Buyers & Manual Balance Charge + History by Numeric ID
        if (data === 'admin_buyers_menu' || data.startsWith('admin_buyers_page_')) {
          if (!isFromAdmin) return;
          const page = data.startsWith('admin_buyers_page_') ? Math.max(0, parseInt(data.replace('admin_buyers_page_', ''), 10) || 0) : 0;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          await sendAdminBuyersMenu(buyerChatId, seller, page, data.startsWith('admin_buyers_page_') ? msgId : undefined);
          return;
        }

        if (data === 'admin_search_buyer_by_id') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, { action: 'admin_search_buyer_by_id' });
          await bot.sendMessage(
            buyerChatId,
            `🔍 <b>جستجو و مشاهده کل خریدهای قبلی و شارژ مشتری با آیدی عددی یا یوزرنیم:</b>\n\n` +
              `لطفاً <b>آیدی عددی تلگرام مشتری</b> (مثلاً <code>123456789</code>) یا <b>@یوزرنیم</b> او را ارسال نمایید:`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        if (data === 'admin_quick_charge_by_id') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, { action: 'admin_quick_charge_buyer_id' });
          await bot.sendMessage(
            buyerChatId,
            `💳 <b>شارژ مستقیم کیف پول مشتری خاص:</b>\n\n` +
              `لطفاً <b>آیدی عددی تلگرام مشتری</b> (مثلاً <code>123456789</code>) یا <b>@یوزرنیم</b> او را ارسال نمایید:`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        if (data.startsWith('admin_buyer_page_')) {
          if (!isFromAdmin) return;
          const rest = data.replace('admin_buyer_page_', '');
          const parts = rest.split('_');
          const targetId = Number(parts[0]);
          const page = Math.max(0, parseInt(parts[1] || '0', 10) || 0);
          await bot.answerCallbackQuery(query.id).catch(() => {});
          await sendBuyerDetailByChatId(buyerChatId, seller, targetId, page, msgId);
          return;
        }

        if (data.startsWith('admin_buyer_')) {
          if (!isFromAdmin) return;
          const targetId = Number(data.replace('admin_buyer_', ''));
          if (!targetId || isNaN(targetId)) {
            await bot.answerCallbackQuery(query.id, { text: 'آیدی نامعتبر است.' });
            return;
          }
          await bot.answerCallbackQuery(query.id).catch(() => {});
          await sendBuyerDetailByChatId(buyerChatId, seller, targetId, 0);
          return;
        }

        if (data.startsWith('admin_charge_add_') || data.startsWith('admin_charge_sub_')) {
          if (!isFromAdmin) return;
          const isAdd = data.startsWith('admin_charge_add_');
          const targetId = Number(data.replace(/^admin_charge_add_|^admin_charge_sub_/, ''));
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, {
            action: 'admin_charge_buyer_amount',
            data: { targetBuyerChatId: targetId, mode: isAdd ? 'add' : 'sub' }
          });
          await bot.sendMessage(
            buyerChatId,
            isAdd
              ? `➕ لطفاً مبلغی که می‌خواهید به کیف پول مشتری <code>${targetId}</code> <b>اضافه</b> شود را به تومان وارد نمایید:`
              : `➖ لطفاً مبلغی که می‌خواهید از کیف پول مشتری <code>${targetId}</code> <b>کسر</b> شود را به تومان وارد نمایید:`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        // Admin: View & Manage All Sold Configs (Paginated)
        if (data === 'admin_all_configs' || data.startsWith('admin_all_configs_page_')) {
          if (!isFromAdmin) return;
          const page = data.startsWith('admin_all_configs_page_')
            ? Math.max(0, parseInt(data.replace('admin_all_configs_page_', ''), 10) || 0)
            : 0;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          await sendAllConfigsMenu(buyerChatId, seller, page, data.startsWith('admin_all_configs_page_') ? msgId : undefined);
          return;
        }

        // Admin: Card Settings inside Telegram
        if (data === 'admin_card_settings') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, { action: 'admin_set_card_number' });
          await bot.sendMessage(
            buyerChatId,
            `💳 <b>تنظیم شماره کارت بانکی اختصاصی شما:</b>\n\n` +
              `شماره کارت فعلی: <code>${escapeHtml(botCfg.cardNumber || 'ثبت نشده')}</code>\n` +
              `صاحب حساب فعلی: <b>${escapeHtml(botCfg.cardHolder || 'ثبت نشده')}</b>\n\n` +
              `لطفاً <b>شماره کارت ۱۶ رقمی</b> خودتان را ارسال نمایید:`,
            { parse_mode: 'HTML' }
          );
          return;
        }

        // Admin: Retail Price Settings inside Telegram
        if (data === 'admin_price_settings') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          const products = getAvailableProductsForReseller(seller);
          const { wholesalePricePerGb, retailPricePerGb } = this.getCustomVolumePricesForSeller(seller);

          let msg =
            `💰 <b>تعیین قیمت فروش محصولات در ربات اختصاصی شما:</b>\n\n` +
            `ℹ️ <i>توجه: هنگام خرید مشتری در این ربات، «قیمت فروش شما» از مشتری دریافت می‌شود و «قیمت خرید عمده شما» در لیست بدهکاری شما در ربات مادر ثبت می‌گردد.</i>\n\n` +
            `برای تغییر قیمت هر محصول، روی دکمه آن کلیک کنید:`;

          const inline_keyboard: any[][] = [];
          for (const p of products.slice(0, 25)) {
            const { wholesalePrice, retailPrice } = this.getProductPricesForSeller(seller, p);
            inline_keyboard.push([
              {
                text: `✏️ ${p.name} | خرید شما: ${wholesalePrice.toLocaleString()} | فروش: ${retailPrice.toLocaleString()} ت`,
                callback_data: `admin_edit_price_${p.id}`,
                style: 'primary'
              }
            ]);
          }

          const enabledCvolPanels = getEnabledCustomVolumePanels(db.getState(), seller, getSellerDiscountForProduct(seller));
          if (enabledCvolPanels.length > 0) {
            for (const p of enabledCvolPanels) {
              const pRates = this.getCustomVolumePricesForSeller(seller, p.id);
              inline_keyboard.push([
                {
                  text: `⚡ ${p.shortName} (هر گیگ) | خرید: ${pRates.wholesalePricePerGb.toLocaleString()} | فروش: ${pRates.retailPricePerGb.toLocaleString()} ت`,
                  callback_data: `admin_edit_cvol_panel_${p.id}`,
                  style: 'success'
                }
              ]);
            }
          } else {
            inline_keyboard.push([
              {
                text: `⚡ نرخ هر گیگ حجم دلخواه | خرید: ${wholesalePricePerGb.toLocaleString()} | فروش: ${retailPricePerGb.toLocaleString()} ت`,
                callback_data: 'admin_edit_cvol_price',
                style: 'success'
              }
            ]);
          }

          inline_keyboard.push([{ text: '🔙 بازگشت به پنل مدیریت', callback_data: 'admin_main', style: 'danger' }]);

          await bot.sendMessage(buyerChatId, msg, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
          return;
        }

        if (data.startsWith('admin_edit_price_')) {
          if (!isFromAdmin) return;
          const prodId = data.replace('admin_edit_price_', '');
          const state = db.getState();
          const product = (state.products || []).find(p => p.id === prodId);
          if (!product) return;
          const { wholesalePrice, retailPrice } = this.getProductPricesForSeller(seller, product);
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, { action: 'admin_set_prod_price', data: { productId: prodId } });
          await bot.sendMessage(
            buyerChatId,
            `✏️ <b>تغییر قیمت فروش «${escapeHtml(product.name)}»</b>\n\n` +
              `📉 قیمت خرید عمده شما (کسر از بدهی): <b>${wholesalePrice.toLocaleString()} تومان</b>\n` +
              `💵 قیمت فروش فعلی به مشتری: <b>${retailPrice.toLocaleString()} تومان</b>\n\n` +
              `لطفاً قیمت فروش جدید به مشتری را به <b>تومان</b> ارسال نمایید:`,
            { parse_mode: 'HTML' }
          );
          return;
        }

        if (data === 'admin_edit_cvol_price' || data.startsWith('admin_edit_cvol_panel_')) {
          if (!isFromAdmin) return;
          const panelKey = data.startsWith('admin_edit_cvol_panel_') ? data.replace('admin_edit_cvol_panel_', '') : undefined;
          const { wholesalePricePerGb, retailPricePerGb, panelLabel } = this.getCustomVolumePricesForSeller(seller, panelKey);
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, {
            action: 'admin_set_cvol_price',
            data: panelKey ? { panelKey } : undefined
          });
          await bot.sendMessage(
            buyerChatId,
            `⚡ <b>تغییر نرخ فروش هر گیگابایت حجم دلخواه${panelKey ? ` (${escapeHtml(panelLabel)})` : ''}:</b>\n\n` +
              `📉 نرخ خرید عمده شما: <b>${wholesalePricePerGb.toLocaleString()} تومان</b>\n` +
              `💵 نرخ فروش فعلی به مشتری: <b>${retailPricePerGb.toLocaleString()} تومان</b>\n\n` +
              `لطفاً نرخ فروش جدید هر گیگابایت به مشتری را به <b>تومان</b> ارسال نمایید:`,
            { parse_mode: 'HTML' }
          );
          return;
        }

        // Admin: Brand, Support, Auto-Deliver & Free Test Settings
        if (data === 'admin_brand_settings') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          const effectiveBotName = this.getEffectiveBotName(seller);
          const state = db.getState();
          const sellerQuota = getUserTestQuotaInfo(seller, state);
          const botUsed = getSellerBotFreeTestUsage(seller);
          const perBuyerMax = botCfg.freeTestMaxPerBuyer !== undefined ? Number(botCfg.freeTestMaxPerBuyer) : 1;
          const botTotalCap = botCfg.freeTestTotalLimit !== undefined ? Number(botCfg.freeTestTotalLimit) : 0;

          const msg =
            `⚙️ <b>تنظیمات نام ربات، متن خوش‌آمدگویی، پشتیبانی و تست:</b>\n\n` +
            `🤖 <b>نام نمایشی در پیام خوش‌آمدگویی:</b> <b>${escapeHtml(effectiveBotName)}</b>\n` +
            `📝 <b>متن خوش‌آمدگویی استارت:</b> ${botCfg.welcomeMessage ? `سفارشی (${escapeHtml(botCfg.welcomeMessage.slice(0, 60))}...)` : `پیش‌فرض (خوش‌آمدگویی با نام بات «${escapeHtml(effectiveBotName)}»)`}\n` +
            `📞 <b>آیدی پشتیبانی:</b> @${escapeHtml((botCfg.supportUsername || seller.username || '').replace(/^@/, ''))}\n` +
            `⚡ <b>تحویل آنی پس از ارسال فیش:</b> ${botCfg.autoDeliverAfterPayment ? '✅ فعال' : '❌ غیرفعال'}\n` +
            `🎁 <b>تست رایگان برای مشتریان:</b> ${botCfg.freeTestEnabled !== false ? '✅ فعال' : '❌ غیرفعال'}\n` +
            `🔢 <b>تعداد تست مجاز برای هر کاربر:</b> <b>${perBuyerMax === 0 ? 'نامحدود' : perBuyerMax < 0 ? 'غیرفعال' : `${perBuyerMax} بار`}</b>\n` +
            `📊 <b>سقف کل تست در این ربات:</b> <b>${botUsed} از ${botTotalCap === 0 ? 'نامحدود' : `${botTotalCap} عدد`}</b>\n` +
            `🏦 <b>سهمیه کل همکار شما (از پنل اصلی):</b> <b>${escapeHtml(formatQuotaSummaryFa(sellerQuota))}</b>`;

          const inline_keyboard: any[][] = [
            [
              { text: '🏷 تغییر نام نمایشی ربات', callback_data: 'admin_set_name_btn', style: 'primary' },
              { text: '🔄 استفاده از نام اصلی بات تلگرام', callback_data: 'admin_reset_bot_name', style: 'primary' }
            ],
            [
              { text: '📝 ویرایش متن خوش‌آمدگویی استارت', callback_data: 'admin_set_welcome_btn', style: 'primary' },
              { text: '📞 تغییر آیدی پشتیبانی', callback_data: 'admin_set_sup_btn', style: 'primary' }
            ],
            [
              {
                text: botCfg.autoDeliverAfterPayment ? '🔴 غیرفعال کردن تحویل خودکار' : '🟢 فعال کردن تحویل خودکار',
                callback_data: 'admin_toggle_autodeliver',
                style: botCfg.autoDeliverAfterPayment ? 'danger' : 'success'
              }
            ],
            [
              {
                text: botCfg.freeTestEnabled !== false ? '🔴 غیرفعال کردن تست رایگان' : '🟢 فعال کردن تست رایگان',
                callback_data: 'admin_toggle_freetest',
                style: botCfg.freeTestEnabled !== false ? 'danger' : 'success'
              }
            ],
            [
              { text: '🔢 تعداد تست هر کاربر', callback_data: 'admin_set_freetest_per_buyer', style: 'primary' },
              { text: '📊 سقف کل تست ربات', callback_data: 'admin_set_freetest_total_limit', style: 'primary' }
            ],
            [{ text: '🔙 بازگشت به پنل مدیریت', callback_data: 'admin_main', style: 'danger' }]
          ];

          await bot.sendMessage(buyerChatId, msg, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
          return;
        }

        if (data === 'admin_set_freetest_per_buyer') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, { action: 'admin_set_freetest_per_buyer' });
          const current = botCfg.freeTestMaxPerBuyer !== undefined ? Number(botCfg.freeTestMaxPerBuyer) : 1;
          await bot.sendMessage(
            buyerChatId,
            `🔢 <b>تنظیم تعداد دفعات مجاز تست رایگان برای هر کاربر:</b>\n\n` +
              `مقدار فعلی: <b>${current === 0 ? 'نامحدود' : `${current} بار`}</b>\n\n` +
              `لطفاً عدد جدید را ارسال کنید (مثلاً <code>1</code> یا <code>2</code> یا <code>3</code>؛ و عدد <code>0</code> برای نامحدود):`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        if (data === 'admin_set_freetest_total_limit') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, { action: 'admin_set_freetest_total_limit' });
          const current = botCfg.freeTestTotalLimit !== undefined ? Number(botCfg.freeTestTotalLimit) : 0;
          await bot.sendMessage(
            buyerChatId,
            `📊 <b>تنظیم سقف کل صدور اکانت تست در ربات شما:</b>\n\n` +
              `مقدار فعلی: <b>${current === 0 ? 'نامحدود (تا سقف سهمیه اصلی همکار)' : `${current} عدد`}</b>\n\n` +
              `لطفاً سقف کل مورد نظر را به عدد ارسال کنید (مثلاً <code>20</code> یا <code>50</code>؛ و عدد <code>0</code> برای بدون محدودیت داخلی):`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        if (data === 'admin_reset_bot_name') {
          if (!isFromAdmin) return;
          botCfg.botName = botCfg.botFirstName || '';
          db.saveUser(seller);
          await bot.answerCallbackQuery(query.id, {
            text: `✅ نام ربات روی «${this.getEffectiveBotName(seller)}» تنظیم شد.`,
            show_alert: true
          }).catch(() => {});
          await sendAdminPanelMenu(buyerChatId, seller, msgId);
          return;
        }

        if (data === 'admin_set_welcome_btn') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, { action: 'admin_set_welcome_msg' });
          await bot.sendMessage(
            buyerChatId,
            `📝 <b>تنظیم متن خوش‌آمدگویی استارت ربات:</b>\n\n` +
              `لطفاً متن خوش‌آمدگویی دلخواه خود را ارسال کنید.\n` +
              `💡 <i>اگر می‌خواهید از متن استاندارد پیش‌فرض با نام ربات (<b>${escapeHtml(this.getEffectiveBotName(seller))}</b>) استفاده شود، کلمه <code>پیشفرض</code> را ارسال نمایید:</i>`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                keyboard: [[{ text: 'بازگشت به منوی اصلی', style: 'danger' } as any]],
                resize_keyboard: true
              }
            }
          );
          return;
        }

        if (data === 'admin_toggle_autodeliver') {
          if (!isFromAdmin) return;
          botCfg.autoDeliverAfterPayment = !botCfg.autoDeliverAfterPayment;
          db.saveUser(seller);
          await bot.answerCallbackQuery(query.id, { text: '✅ وضعیت تحویل خودکار تغییر کرد.' });
          await sendAdminPanelMenu(buyerChatId, seller, msgId);
          return;
        }

        if (data === 'admin_toggle_freetest') {
          if (!isFromAdmin) return;
          botCfg.freeTestEnabled = !(botCfg.freeTestEnabled !== false);
          db.saveUser(seller);
          await bot.answerCallbackQuery(query.id, { text: '✅ وضعیت تست رایگان تغییر کرد.' });
          await sendAdminPanelMenu(buyerChatId, seller, msgId);
          return;
        }

        if (data === 'admin_set_sup_btn') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, { action: 'admin_set_support_id' });
          await bot.sendMessage(buyerChatId, '📞 لطفاً آیدی تلگرام پشتیبانی خود را ارسال نمایید (مثلاً <code>@MySupport</code>):', {
            parse_mode: 'HTML'
          });
          return;
        }

        if (data === 'admin_set_name_btn') {
          if (!isFromAdmin) return;
          await bot.answerCallbackQuery(query.id).catch(() => {});
          this.userSessionStates.set(sessionKey, { action: 'admin_set_bot_name' });
          await bot.sendMessage(buyerChatId, '🏷 لطفاً نام جدید ربات / فروشگاه خود را ارسال نمایید:');
          return;
        }

        if (data === 'back_main') {
          this.userSessionStates.delete(sessionKey);
          await bot.deleteMessage(buyerChatId, msgId).catch(() => {});
          await bot.sendMessage(
            buyerChatId,
            `به منوی اصلی ${escapeHtml(this.getEffectiveBotName(seller))} بازگشتید. لطفاً گزینه مورد نظر را انتخاب نمایید:`,
            { parse_mode: 'HTML', reply_markup: getMainKeyboard(seller, isFromAdmin) }
          );
          return;
        }
      } catch (cbErr: any) {
        console.error(`[ResellerBot @${sellerChatId} Callback Handler Error]:`, cbErr?.message || cbErr);
      }
    });
  }

  /**
   * Fulfill and deliver a pending order (Product Purchase, Custom Volume, Service Renewal, or Wallet Deposit)
   */
  public async fulfillResellerOrder(
    sellerChatId: number,
    orderId: string
  ): Promise<{ success: boolean; message: string; subUrl?: string }> {
    const seller = db.getUser(sellerChatId);
    if (!seller || !seller.sellerBot) {
      return { success: false, message: 'همکار یا ربات یافت نشد.' };
    }

    const order = (seller.sellerBot.orders || []).find(o => o.id === orderId);
    if (!order) {
      return { success: false, message: 'سفارش یافت نشد.' };
    }

    if (order.status === 'approved') {
      return { success: true, message: 'این سفارش قبلاً تایید و انجام شده است.', subUrl: order.deliveredSubUrl };
    }

    const record = this.activeBots.get(sellerChatId);
    const childBot = record?.bot || this.getNonPollingBot(seller.sellerBot?.botToken);

    try {
      // CASE 1: WALLET DEPOSIT IN BOT 2
      if (order.type === 'deposit') {
        if (!seller.sellerBot.buyers) seller.sellerBot.buyers = [];
        let buyerRec = seller.sellerBot.buyers.find(b => b.chatId === order.buyerChatId);
        if (!buyerRec) {
          buyerRec = {
            chatId: order.buyerChatId,
            username: order.buyerUsername || '',
            name: order.buyerName || 'مشتری',
            balance: 0,
            joinedAt: new Date().toISOString()
          };
          seller.sellerBot.buyers.push(buyerRec);
        }
        buyerRec.balance = (buyerRec.balance || 0) + (order.retailPrice || 0);
        order.status = 'approved';
        order.approvedAt = new Date().toISOString();
        seller.sellerBot.totalRevenueToman = (seller.sellerBot.totalRevenueToman || 0) + (order.retailPrice || 0);

        db.saveUser(seller);
        db.saveImmediate();

        if (childBot) {
          await childBot
            .sendMessage(
              order.buyerChatId,
              `🎉 <b>فیش واریزی شما تایید شد و کیف پول شما به مبلغ ${(order.retailPrice || 0).toLocaleString()} تومان شارژ گردید!</b>\n\n` +
                `💰 <b>موجودی فعلی کیف پول شما:</b> <b>${(buyerRec?.balance || 0).toLocaleString()} تومان</b>\n\n` +
                `هم‌اکنون می‌توانید از منوی «🛒 خرید سرویس» یا «📋 لیست خریدهای من» به صورت آنی خرید یا تمدید نمایید.`,
              { parse_mode: 'HTML' }
            )
            .catch(() => {});
        }

        return {
          success: true,
          message: `کیف پول مشتری با موفقیت به مبلغ ${(order.retailPrice || 0).toLocaleString()} تومان شارژ شد.`
        };
      }

      // CASE 2: SERVICE RENEWAL IN BOT 2 (Charges Wholesale Cost to Seller's Debt in Bot 1)
      if (order.type === 'renew') {
        const allPurchases = seller.purchases || [];
        let purchase = allPurchases.find(
          (p: any) =>
            (order.deliveredPurchaseId && (p.id === order.deliveredPurchaseId || p.subId === order.deliveredPurchaseId)) ||
            (order.deliveredSubUrl &&
              (p.subUrl === order.deliveredSubUrl ||
                p.sanaeiSubUrl === order.deliveredSubUrl ||
                p.rebeccaSubUrl === order.deliveredSubUrl ||
                p.mroceanSubUrl === order.deliveredSubUrl ||
                p.panel4SubUrl === order.deliveredSubUrl ||
                p.panel5SubUrl === order.deliveredSubUrl ||
                p.panel6SubUrl === order.deliveredSubUrl)) ||
            (order.productId && (p.id === order.productId || p.subId === order.productId))
        );

        if (!purchase && order.targetOrderId) {
          const origOrder = (seller.sellerBot?.orders || []).find(o => o.id === order.targetOrderId);
          if (origOrder && origOrder.deliveredPurchaseId) {
            purchase = allPurchases.find((p: any) => p.id === origOrder.deliveredPurchaseId || p.subId === origOrder.deliveredPurchaseId);
          }
        }

        if (!purchase) {
          throw new Error('کانفیگ اولیه جهت تمدید در لیست خریدهای همکار یافت نشد.');
        }

        const wholesaleCost = Number(order.wholesalePrice || 0);
        const volGb = Number(order.volumeGb || purchase.volumeGb || 10);
        const durDays = Number(order.durationDays || purchase.durationDays || 30);

        if (!isSellerUnlimitedLimit(seller)) {
          const currentDebt = seller.debt || 0;
          const limit = seller.debtLimit !== undefined && seller.debtLimit > 0 ? seller.debtLimit : 1000000;
          if (currentDebt + wholesaleCost > limit) {
            throw new Error(
              `سقف اعتبار مجاز شما در ربات مادر پر شده است! (بدهی فعلی: ${currentDebt.toLocaleString()} / سقف: ${limit.toLocaleString()} تومان)`
            );
          }
        }

        await multiPanel.renewClient(purchase, volGb, durDays);

        // Charge wholesale price to Seller's debt in Bot 1
        seller.debt = (seller.debt || 0) + wholesaleCost;
        seller.debtVolume = (seller.debtVolume || 0) + volGb;
        seller.totalSales = (seller.debt || 0) + (seller.totalPayments || 0);

        purchase.lastUsedBytes = 0;
        purchase.warnedData = false;
        purchase.warnedTime = false;
        purchase.disabled = false;
        purchase.comboQuotaStopped = false;
        purchase.comboQuotaStoppedAt = undefined;
        purchase.expiredAt = undefined;
        purchase.perPanelUsedBytes = undefined;
        purchase.volumeGb = volGb;
        purchase.durationDays = durDays;
        purchase.expiryDate = new Date(Date.now() + durDays * 86400000).toISOString();

        recordUserTransaction(seller, {
          type: 'purchase',
          amount: wholesaleCost,
          direction: 'debit',
          description: `تمدید سرویس مشتری در ربات اختصاصی (${purchase.name} - ${volGb}GB / ${durDays} روز)`,
          configName: purchase.name,
          volumeGb: volGb,
          balanceAfter: seller.balance,
          debtAfter: seller.debt,
          createdAt: new Date().toISOString()
        });

        order.status = 'approved';
        order.approvedAt = new Date().toISOString();
        order.deliveredPurchaseId = purchase.id;
        order.deliveredSubUrl =
          purchase.subUrl ||
          purchase.sanaeiSubUrl ||
          purchase.rebeccaSubUrl ||
          purchase.mroceanSubUrl ||
          purchase.panel4SubUrl ||
          purchase.panel5SubUrl ||
          purchase.panel6SubUrl ||
          '';

        seller.sellerBot.totalRevenueToman = (seller.sellerBot.totalRevenueToman || 0) + (order.retailPrice || 0);
        seller.sellerBot.totalWholesaleCostToman = (seller.sellerBot.totalWholesaleCostToman || 0) + wholesaleCost;
        seller.sellerBot.totalProfitToman = (seller.sellerBot.totalProfitToman || 0) + (order.profit || 0);

        db.saveUser(seller);
        db.saveImmediate();

        // Notify Seller in Master Bot about debt addition
        const masterBot = getBot();
        if (masterBot) {
          masterBot
            .sendMessage(
              sellerChatId,
              `♻️ <b>تمدید سرویس در ربات اختصاصی شما انجام شد</b>\n\n` +
                `📦 سرویس: <b>${escapeHtml(purchase.name)}</b>\n` +
                `💵 دریافتی شما از مشتری: <b>${(order.retailPrice || 0).toLocaleString()} تومان</b>\n` +
                `📉 هزینه عمده ثبت‌شده در بدهی شما: <b>${wholesaleCost.toLocaleString()} تومان</b>\n` +
                `💎 سود خالص شما: <b>${(order.profit || 0).toLocaleString()} تومان</b>\n` +
                `📊 بدهی کل فعلی شما: <b>${(seller.debt || 0).toLocaleString()} تومان</b>`,
              { parse_mode: 'HTML' }
            )
            .catch(() => {});
        }

        if (childBot) {
          await childBot
            .sendMessage(
              order.buyerChatId,
              `✅ <b>تمدید سرویس شما با موفقیت انجام شد!</b>\n\n` +
                `حجم مصرفی شما صفر شد و <b>${volGb} گیگابایت</b> حجم جدید به همراه <b>${durDays} روز</b> اعتبار به همان لینک قبلی شما اضافه گردید. نیازی به تغییر لینک در برنامه ندارید و کافیست یک‌بار Update Subscription بزنید.`,
              { parse_mode: 'HTML' }
            )
            .catch(() => {});
          await this.sendBuyerServiceInfo(childBot, seller, order.buyerChatId, { order, purchase });
        }

        return {
          success: true,
          message: 'سرویس مشتری با موفقیت تمدید شد و هزینه عمده در لیست بدهی شما ثبت گردید.',
          subUrl: order.deliveredSubUrl
        };
      }

      // CASE 3: NEW PRODUCT OR CUSTOM VOLUME PURCHASE
      let purchase: any;
      const cleanCustomName =
        order.customName || `${order.buyerUsername || 'vip'}_${order.buyerChatId.toString().slice(-4)}`;

      if (order.type === 'custom_volume' && order.volumeGb) {
        purchase = await executeSellerCustomVolumePurchase({
          sellerChatId,
          volumeGb: order.volumeGb,
          durationDays: order.durationDays || 30,
          customName: cleanCustomName,
          panelType: order.panelType as any,
          source: 'api'
        });
      } else if (order.productId || order.type === 'product') {
        try {
          purchase = await executeSellerPortalPurchase(sellerChatId, order.productId || order.productName || '', cleanCustomName, 'api');
        } catch (prodErr: any) {
          if (order.volumeGb && order.volumeGb > 0) {
            purchase = await executeSellerCustomVolumePurchase({
              sellerChatId,
              volumeGb: order.volumeGb,
              durationDays: order.durationDays || 30,
              customName: cleanCustomName,
              panelType: order.panelType as any,
              source: 'api'
            });
          } else {
            throw prodErr;
          }
        }
      } else if (order.volumeGb && order.volumeGb > 0) {
        purchase = await executeSellerCustomVolumePurchase({
          sellerChatId,
          volumeGb: order.volumeGb,
          durationDays: order.durationDays || 30,
          customName: cleanCustomName,
          panelType: order.panelType as any,
          source: 'api'
        });
      } else {
        throw new Error('نوع سفارش نامشخص است یا اطلاعات محصول معتبر نیست.');
      }

      // Re-fetch seller because executeSellerPortalPurchase updated seller.debt & seller.purchases in db!
      const updatedSeller = db.getUser(sellerChatId) || seller;
      const updatedOrder = (updatedSeller.sellerBot?.orders || []).find(o => o.id === orderId) || order;

      const configLink =
        purchase.subUrl ||
        purchase.panel4SubUrl ||
        purchase.panel5SubUrl ||
        purchase.panel6SubUrl ||
        purchase.mroceanSubUrl ||
        purchase.sanaeiSubUrl ||
        purchase.rebeccaSubUrl ||
        '';

      updatedOrder.status = 'approved';
      updatedOrder.approvedAt = new Date().toISOString();
      updatedOrder.deliveredPurchaseId = purchase.id;
      updatedOrder.deliveredSubUrl = configLink;

      if (updatedSeller.sellerBot) {
        updatedSeller.sellerBot.totalRevenueToman =
          (updatedSeller.sellerBot.totalRevenueToman || 0) + (updatedOrder.retailPrice || 0);
        updatedSeller.sellerBot.totalWholesaleCostToman =
          (updatedSeller.sellerBot.totalWholesaleCostToman || 0) + (updatedOrder.wholesalePrice || 0);
        updatedSeller.sellerBot.totalProfitToman =
          (updatedSeller.sellerBot.totalProfitToman || 0) + (updatedOrder.profit || 0);
      }

      db.saveUser(updatedSeller);
      db.saveImmediate();

      if (childBot) {
        await childBot
          .sendMessage(
            updatedOrder.buyerChatId,
            `🎉 <b>خرید شما با موفقیت انجام و سرویس شما فعال شد!</b>`,
            { parse_mode: 'HTML' }
          )
          .catch(() => {});
        await this.sendBuyerServiceInfo(childBot, updatedSeller, updatedOrder.buyerChatId, {
          order: updatedOrder,
          purchase
        });
      }

      return {
        success: true,
        message: 'کانفیگ روی سرور ساخته شد، به خریدار تحویل گردید و مبلغ عمده در لیست بدهی همکار منظور شد.',
        subUrl: configLink
      };
    } catch (e: any) {
      console.error('[Fulfill Reseller Order Error]', e);
      return { success: false, message: 'خطا در صدور یا تمدید کانفیگ: ' + (e.message || String(e)) };
    }
  }

  /**
   * Reject a pending order
   */
  public async rejectResellerOrder(
    sellerChatId: number,
    orderId: string,
    reason?: string
  ): Promise<{ success: boolean; message: string }> {
    const seller = db.getUser(sellerChatId);
    if (!seller || !seller.sellerBot) {
      return { success: false, message: 'همکار یا ربات یافت نشد.' };
    }

    const order = (seller.sellerBot.orders || []).find(o => o.id === orderId);
    if (!order) {
      return { success: false, message: 'سفارش یافت نشد.' };
    }

    order.status = 'rejected';
    order.rejectReason = reason || 'فیش واریزی معتبر نیست یا پرداخت تایید نشد.';
    db.saveUser(seller);

    const record = this.activeBots.get(sellerChatId);
    if (record?.bot) {
      try {
        await record.bot.sendMessage(
          order.buyerChatId,
          `❌ <b>سفارش شما تایید نشد:</b>\n\n` +
            `📦 عنوان: ${escapeHtml(order.productName || 'سفارش')}\n` +
            `📝 علت: ${escapeHtml(order.rejectReason)}\n\n` +
            `لطفاً در صورت نیاز با پشتیبانی فروشگاه در ارتباط باشید.`,
          { parse_mode: 'HTML' }
        );
      } catch (e) {}
    }

    return { success: true, message: 'سفارش با موفقیت رد شد و به خریدار اطلاع داده شد.' };
  }

  /**
   * Charge or deduct a Bot 2 customer's wallet balance by numeric ID (auto-creating buyer record if absent)
   */
  public async chargeBuyerWallet(
    sellerChatId: number,
    buyerChatId: number,
    amount: number,
    mode: 'add' | 'sub' = 'add'
  ): Promise<{ success: boolean; message: string; buyer?: any }> {
    const seller = db.getUser(sellerChatId);
    if (!seller || !seller.isSeller) {
      return { success: false, message: 'حساب همکار معتبر نیست.' };
    }
    const cleanBuyerId = Number(buyerChatId);
    const cleanAmount = Math.round(Number(amount));
    if (!cleanBuyerId || isNaN(cleanBuyerId) || cleanBuyerId <= 0) {
      return { success: false, message: 'آیدی عددی مشتری نامعتبر است.' };
    }
    if (!cleanAmount || isNaN(cleanAmount) || cleanAmount <= 0) {
      return { success: false, message: 'مبلغ باید عددی بزرگتر از صفر (به تومان) باشد.' };
    }

    if (!seller.sellerBot) {
      seller.sellerBot = { enabled: false, botToken: '', botName: '' } as SellerBotConfig;
    }
    if (!Array.isArray(seller.sellerBot.buyers)) {
      seller.sellerBot.buyers = [];
    }

    let buyer = seller.sellerBot.buyers.find(b => Number(b.chatId) === cleanBuyerId);
    if (!buyer) {
      const prevOrder = (seller.sellerBot.orders || []).find(o => Number(o.buyerChatId) === cleanBuyerId);
      buyer = {
        chatId: cleanBuyerId,
        username: prevOrder?.buyerUsername || '',
        name: prevOrder?.buyerName || 'کاربر',
        joinedAt: prevOrder?.createdAt || new Date().toISOString(),
        balance: 0,
        referralCount: 0,
        referralEarnings: 0
      };
      seller.sellerBot.buyers.push(buyer);
    }

    if (mode === 'add') {
      buyer.balance = (Number(buyer.balance) || 0) + cleanAmount;
    } else {
      buyer.balance = Math.max(0, (Number(buyer.balance) || 0) - cleanAmount);
    }

    db.saveUser(seller);
    db.saveImmediate();

    const notifyMsg =
      mode === 'add'
        ? `🎉 <b>حساب کیف پول شما توسط مدیریت فروشگاه به مبلغ ${cleanAmount.toLocaleString()} تومان شارژ شد!</b>\n💰 موجودی جدید شما: <b>${(buyer.balance || 0).toLocaleString()} تومان</b>`
        : `ℹ️ مبلغ ${cleanAmount.toLocaleString()} تومان از موجودی کیف پول شما کسر گردید.\n💰 موجودی فعلی: <b>${(buyer.balance || 0).toLocaleString()} تومان</b>`;

    const record = this.activeBots.get(sellerChatId);
    const notifyBot = record?.bot || this.getNonPollingBot(seller.sellerBot.botToken);
    if (notifyBot) {
      await notifyBot.sendMessage(cleanBuyerId, notifyMsg, { parse_mode: 'HTML' }).catch(() => {});
    }

    return {
      success: true,
      message:
        mode === 'add'
          ? `کیف پول مشتری ${cleanBuyerId} به مبلغ ${cleanAmount.toLocaleString()} تومان شارژ شد. موجودی فعلی: ${(buyer.balance || 0).toLocaleString()} تومان.`
          : `مبلغ ${cleanAmount.toLocaleString()} تومان از کیف پول مشتری ${cleanBuyerId} کسر شد. موجودی فعلی: ${(buyer.balance || 0).toLocaleString()} تومان.`,
      buyer
    };
  }

  /**
   * Charge or deduct wallet balance for ALL registered/ordered buyers of a reseller's Bot 2
   */
  public async chargeAllBuyersWallet(
    sellerChatId: number,
    amount: number,
    mode: 'add' | 'sub' = 'add',
    note?: string
  ): Promise<{
    success: boolean;
    message: string;
    count: number;
    notifiedCount: number;
    failedNotifyCount: number;
    totalAmountDelta: number;
  }> {
    const seller = db.getUser(sellerChatId);
    if (!seller || !seller.isSeller) {
      return {
        success: false,
        message: 'حساب همکار معتبر نیست.',
        count: 0,
        notifiedCount: 0,
        failedNotifyCount: 0,
        totalAmountDelta: 0
      };
    }

    const cleanAmount = Math.round(Number(amount));
    if (!cleanAmount || isNaN(cleanAmount) || cleanAmount <= 0) {
      return {
        success: false,
        message: 'مبلغ باید عددی بزرگتر از صفر (به تومان) باشد.',
        count: 0,
        notifiedCount: 0,
        failedNotifyCount: 0,
        totalAmountDelta: 0
      };
    }

    if (!seller.sellerBot) {
      seller.sellerBot = { enabled: false, botToken: '', botName: '' } as SellerBotConfig;
    }
    if (!Array.isArray(seller.sellerBot.buyers)) {
      seller.sellerBot.buyers = [];
    }

    const buyerMap = new Map<number, any>();
    for (const b of seller.sellerBot.buyers) {
      const cid = Number(b.chatId);
      if (cid > 0 && !isNaN(cid)) {
        buyerMap.set(cid, b);
      }
    }
    for (const o of seller.sellerBot.orders || []) {
      const cid = Number(o.buyerChatId);
      if (cid > 0 && !isNaN(cid) && !buyerMap.has(cid)) {
        const createdBuyer = {
          chatId: cid,
          username: o.buyerUsername || '',
          name: o.buyerName || 'کاربر',
          joinedAt: o.createdAt || new Date().toISOString(),
          balance: 0,
          referralCount: 0,
          referralEarnings: 0
        };
        seller.sellerBot.buyers.push(createdBuyer);
        buyerMap.set(cid, createdBuyer);
      }
    }

    const buyersList = Array.from(buyerMap.values());
    if (buyersList.length === 0) {
      return {
        success: false,
        message: 'هنوز هیچ کاربری در ربات شما ثبت نشده است.',
        count: 0,
        notifiedCount: 0,
        failedNotifyCount: 0,
        totalAmountDelta: 0
      };
    }

    for (const buyer of buyersList) {
      if (mode === 'add') {
        buyer.balance = (Number(buyer.balance) || 0) + cleanAmount;
      } else {
        buyer.balance = Math.max(0, (Number(buyer.balance) || 0) - cleanAmount);
      }
    }

    db.saveUser(seller);
    db.saveImmediate();

    const record = this.activeBots.get(sellerChatId);
    const notifyBot = record?.bot || (seller.sellerBot.botToken ? this.getNonPollingBot(seller.sellerBot.botToken) : null);
    const effectiveBotName = escapeHtml(this.getEffectiveBotName(seller));
    const cleanNote = String(note || '').trim();

    let notifiedCount = 0;
    let failedNotifyCount = 0;

    if (notifyBot) {
      for (const buyer of buyersList) {
        const notifyMsg =
          mode === 'add'
            ? `🎁 <b>هدیه و شارژ همگانی کیف پول!</b>\n\n` +
              `💰 حساب کاربری شما در <b>${effectiveBotName}</b> به مبلغ <b>${cleanAmount.toLocaleString()} تومان</b> شارژ شد.\n` +
              `💳 موجودی فعلی شما: <b>${(buyer.balance || 0).toLocaleString()} تومان</b>` +
              (cleanNote ? `\n\n📝 پیام مدیریت: ${escapeHtml(cleanNote)}` : '')
            : `ℹ️ مبلغ <b>${cleanAmount.toLocaleString()} تومان</b> از موجودی کیف پول شما در <b>${effectiveBotName}</b> کسر گردید.\n` +
              `💳 موجودی فعلی شما: <b>${(buyer.balance || 0).toLocaleString()} تومان</b>` +
              (cleanNote ? `\n\n📝 پیام مدیریت: ${escapeHtml(cleanNote)}` : '');

        try {
          await notifyBot.sendMessage(Number(buyer.chatId), notifyMsg, { parse_mode: 'HTML' });
          notifiedCount++;
        } catch (e) {
          failedNotifyCount++;
        }
        await new Promise(r => setTimeout(r, 35));
      }
    } else {
      failedNotifyCount = buyersList.length;
    }

    const totalAmountDelta = buyersList.length * cleanAmount;
    return {
      success: true,
      count: buyersList.length,
      notifiedCount,
      failedNotifyCount,
      totalAmountDelta,
      message:
        mode === 'add'
          ? `کیف پول تمامی ${buyersList.length} کاربر ربات به مبلغ ${cleanAmount.toLocaleString()} تومان شارژ شد (اطلاع‌رسانی موفق: ${notifiedCount} نفر).`
          : `مبلغ ${cleanAmount.toLocaleString()} تومان از کیف پول تمامی ${buyersList.length} کاربر ربات کسر شد (اطلاع‌رسانی موفق: ${notifiedCount} نفر).`
    };
  }

  /**
   * Send a direct text message to a specific Bot 2 customer
   */
  public async sendDirectMessageToBuyer(
    sellerChatId: number,
    buyerChatId: number,
    messageText: string
  ): Promise<{ success: boolean; message: string }> {
    const seller = db.getUser(sellerChatId);
    if (!seller || !seller.isSeller || !seller.sellerBot) {
      return { success: false, message: 'حساب همکار یا ربات اختصاصی معتبر نیست.' };
    }
    const cleanBuyerId = Number(buyerChatId);
    if (!cleanBuyerId || isNaN(cleanBuyerId) || cleanBuyerId <= 0) {
      return { success: false, message: 'آیدی عددی مشتری نامعتبر است.' };
    }
    const cleanText = String(messageText || '').trim();
    if (!cleanText) {
      return { success: false, message: 'متن پیام نمی‌تواند خالی باشد.' };
    }

    const record = this.activeBots.get(sellerChatId);
    const bot = record?.bot || (seller.sellerBot.botToken ? this.getNonPollingBot(seller.sellerBot.botToken) : null);
    if (!bot) {
      return { success: false, message: 'توکن ربات تنظیم نشده یا ربات در دسترس نیست.' };
    }

    const botDisplayName = escapeHtml(this.getEffectiveBotName(seller));
    try {
      await bot.sendMessage(
        cleanBuyerId,
        `📩 <b>پیام از طرف مدیریت ${botDisplayName}:</b>\n\n${escapeHtml(cleanText)}`,
        { parse_mode: 'HTML' }
      );
      return { success: true, message: `پیام با موفقیت برای کاربر ${cleanBuyerId} ارسال شد.` };
    } catch (e: any) {
      const reason = e?.response?.body?.description || e?.message || 'کاربر ربات را استارت نزده یا ربات را بلاک کرده است.';
      return { success: false, message: `ارسال پیام ناموفق بود: ${reason}` };
    }
  }

  /**
   * Broadcast a text announcement to all Bot 2 buyers & order users
   */
  public async sendBroadcastToBuyers(
    sellerChatId: number,
    messageText: string
  ): Promise<{ success: boolean; message: string; total: number; successCount: number; failCount: number }> {
    const seller = db.getUser(sellerChatId);
    if (!seller || !seller.isSeller || !seller.sellerBot) {
      return { success: false, message: 'حساب همکار یا ربات اختصاصی معتبر نیست.', total: 0, successCount: 0, failCount: 0 };
    }
    const cleanText = String(messageText || '').trim();
    if (!cleanText) {
      return { success: false, message: 'متن پیام همگانی نمی‌تواند خالی باشد.', total: 0, successCount: 0, failCount: 0 };
    }

    const record = this.activeBots.get(sellerChatId);
    const bot = record?.bot || (seller.sellerBot.botToken ? this.getNonPollingBot(seller.sellerBot.botToken) : null);
    if (!bot) {
      return { success: false, message: 'توکن ربات تنظیم نشده یا ربات در دسترس نیست.', total: 0, successCount: 0, failCount: 0 };
    }

    const targetIds = new Set<number>();
    for (const b of seller.sellerBot.buyers || []) {
      const cid = Number(b.chatId);
      if (cid > 0 && !isNaN(cid)) targetIds.add(cid);
    }
    for (const o of seller.sellerBot.orders || []) {
      const cid = Number(o.buyerChatId);
      if (cid > 0 && !isNaN(cid)) targetIds.add(cid);
    }

    const targets = Array.from(targetIds);
    if (targets.length === 0) {
      return { success: false, message: 'هنوز هیچ کاربری در ربات شما ثبت نشده است.', total: 0, successCount: 0, failCount: 0 };
    }

    const botDisplayName = escapeHtml(this.getEffectiveBotName(seller));
    const formatted = `📢 <b>اطلاعیه ${botDisplayName}:</b>\n\n${escapeHtml(cleanText)}`;

    let successCount = 0;
    let failCount = 0;
    for (const targetId of targets) {
      try {
        await bot.sendMessage(targetId, formatted, { parse_mode: 'HTML' });
        successCount++;
      } catch (e) {
        failCount++;
      }
      await new Promise(r => setTimeout(r, 35));
    }

    return {
      success: true,
      total: targets.length,
      successCount,
      failCount,
      message: `ارسال پیام همگانی به پایان رسید: ${successCount} موفق و ${failCount} ناموفق (از مجموع ${targets.length} کاربر).`
    };
  }
}

export const resellerBotManager = new ResellerBotManager();
