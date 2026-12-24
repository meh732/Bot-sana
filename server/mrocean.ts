import axios, { AxiosInstance } from 'axios';
import https from 'https';
import { db } from './db.js';

export interface MrOceanDashboardUser {
  username: string;
  status: 'active' | 'suspended' | 'expired' | 'disabled' | string;
  statusText?: string;
  serviceName?: string;
  usedTraffic?: number;
  lifetimeUsedTraffic?: number;
  dataLimit?: number;
  expire?: number;
  online?: boolean;
  subscriptionUrl?: string;
  portalUrl?: string;
  dataResetStrategy?: string;
  note?: string;
  telegramId?: string;
  contactNumber?: string;
  createdAt?: string;
  lastOnline?: string;
}

export interface MrOceanDashboardData {
  serviceId: number;
  title: string;
  status: string;
  statusText?: string;
  usersLimit: number;
  maxUserDataGb?: number;
  usersTotal: number;
  activeTotal: number;
  onlineTotal?: number;
  usageTotal: number;
  expiresAt?: number;
  expiresAtText?: string;
  trafficUnlimited?: boolean;
  statusBreakdown?: Record<string, number>;
  users: MrOceanDashboardUser[];
}

export class MrOceanClient {
  private client: AxiosInstance;
  private sessionCookie: string = '';
  private csrfToken: string = '';
  private serviceId: number | string = '';
  private apiBase: string = '';
  private sessionExpiryTime: number = 0;
  private lastPanelUrl: string = '';
  private lastPanelUser: string = '';
  private lastPanelPass: string = '';
  private inflightAuthPromise: Promise<{
    baseURL: string;
    cookie: string;
    csrfToken: string;
    apiBase: string;
    serviceId: number | string;
  }> | null = null;
  private cachedDashboard: MrOceanDashboardData | null = null;
  private cachedDashboardTime: number = 0;
  private inflightDashboardPromise: Promise<MrOceanDashboardData> | null = null;
  private failureCooldownUntil: number = 0;

  constructor() {
    this.client = axios.create({
      timeout: 10000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'application/json, text/plain, */*',
        'Connection': 'close'
      },
      httpsAgent: new https.Agent({
        rejectUnauthorized: false,
        keepAlive: false,
        maxSockets: 15,
        timeout: 10000
      })
    });
  }

  public invalidateCaches() {
    this.cachedDashboard = null;
    this.cachedDashboardTime = 0;
    this.failureCooldownUntil = 0;
    this.sessionCookie = '';
    this.csrfToken = '';
    this.sessionExpiryTime = 0;
  }

  private isNetworkTimeoutOrRefused(err: any): boolean {
    const code = String(err?.code || '');
    const msg = String(err?.message || '').toLowerCase();
    return ['ECONNREFUSED', 'ETIMEDOUT', 'ECONNABORTED', 'ECONNRESET', 'EPIPE', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN'].includes(code) ||
      msg.includes('timeout') || msg.includes('econnrefused') || msg.includes('etimedout') || msg.includes('socket hang up');
  }

  private isTransientGatewayStatus(status?: number): boolean {
    if (!status) return false;
    return [500, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526].includes(status);
  }

  private isAuthExpiredStatus(status?: number): boolean {
    return status === 401 || status === 403 || status === 419;
  }

  private formatGatewayOrJsonError(res: any, fallbackPrefix: string): string {
    const status = res?.status;
    if (status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 526)) {
      return `سرور اصلی پنل مستر اوشن موقتاً از دسترس خارج است (خطای ${status} در سمت سرور مستر اوشن)`;
    }
    const data = res?.data;
    if (data && typeof data === 'object') {
      const msg = data.error || data.message || data.detail;
      if (msg) return String(msg);
    }
    return `${fallbackPrefix}: ${status ?? 'نامشخص'}`;
  }

  private formatBaseUrl(rawUrl?: string): string {
    if (!rawUrl) return 'https://panel.mrocean.ir';
    let formatted = rawUrl.trim().replace(/\s/g, '');
    if (!formatted.startsWith('http://') && !formatted.startsWith('https://')) {
      formatted = 'https://' + formatted;
    }
    return formatted.endsWith('/') ? formatted.slice(0, -1) : formatted;
  }

  private extractCookieHeader(rawCookies: string[] | string | undefined): string {
    if (!rawCookies) return '';
    if (Array.isArray(rawCookies)) {
      return rawCookies.map(c => c.split(';')[0].trim()).join('; ');
    }
    return String(rawCookies).split(';')[0].trim();
  }

  public async authenticate(overrideConfig?: any, forceRefresh: boolean = false): Promise<{
    baseURL: string;
    cookie: string;
    csrfToken: string;
    apiBase: string;
    serviceId: number | string;
  }> {
    const state = db.getState();
    const config = overrideConfig || state.mroceanPanel || {};
    const baseURL = this.formatBaseUrl(config.url);
    const username = config.username || '';
    const password = config.password || '';

    // If panel credentials changed, clear session cache
    if (
      baseURL !== this.lastPanelUrl ||
      username !== this.lastPanelUser ||
      password !== this.lastPanelPass
    ) {
      this.sessionCookie = '';
      this.csrfToken = '';
      this.sessionExpiryTime = 0;
      this.lastPanelUrl = baseURL;
      this.lastPanelUser = username;
      this.lastPanelPass = password;
    }

    const now = Date.now();
    // 1. Check in-memory cache
    if (!forceRefresh && this.sessionCookie && this.csrfToken && now < this.sessionExpiryTime) {
      return {
        baseURL,
        cookie: this.sessionCookie,
        csrfToken: this.csrfToken,
        apiBase: this.apiBase || `${baseURL}/api/reseller-panel/service/${this.serviceId || config.serviceId || 347}`,
        serviceId: this.serviceId || config.serviceId || 347
      };
    }

    // 2. Check persisted state cache
    if (!forceRefresh && config._sessionCookie && config._csrfToken && config._sessionExpiryTime && now < config._sessionExpiryTime) {
      this.sessionCookie = config._sessionCookie;
      this.csrfToken = config._csrfToken;
      this.sessionExpiryTime = config._sessionExpiryTime;
      this.serviceId = config._serviceId || config.serviceId || 347;
      this.apiBase = config._apiBase || `${baseURL}/api/reseller-panel/service/${this.serviceId}`;
      return {
        baseURL,
        cookie: this.sessionCookie,
        csrfToken: this.csrfToken,
        apiBase: this.apiBase,
        serviceId: this.serviceId
      };
    }

    if (!username || !password) {
      throw new Error('مشخصات پنل نمایندگی مستر اوشن کامل نیست. نام کاربری و رمز عبور را در تنظیمات وارد نمایید.');
    }

    if (!forceRefresh && this.inflightAuthPromise) {
      return this.inflightAuthPromise;
    }

    const runAuth = async () => {
      console.log(`[MrOcean] Authenticating with reseller panel at ${baseURL}/api/reseller-panel/login...`);
      let loginRes: any = null;
      let lastErr: any = null;

      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt > 0) {
          await new Promise(r => setTimeout(r, 600 * attempt));
        }
        try {
          loginRes = await this.client.post(`${baseURL}/api/reseller-panel/login`, {
            username,
            password
          }, {
            headers: { 'Content-Type': 'application/json', 'Connection': 'close' },
            validateStatus: () => true,
            timeout: 10000
          });
          if (!this.isTransientGatewayStatus(loginRes?.status)) {
            break;
          }
          console.warn(`[MrOcean] Transient HTTP ${loginRes.status} on login attempt ${attempt + 1}/3`);
        } catch (err: any) {
          lastErr = err;
          if (!this.isNetworkTimeoutOrRefused(err) || attempt === 2) {
            throw err;
          }
          console.warn(`[MrOcean] Network retry (${attempt + 1}/3) on login: ${err?.message}`);
        }
      }

      if (!loginRes && lastErr) {
        throw lastErr;
      }

      if (loginRes.status === 429) {
        throw new Error('تعداد تلاش‌های ورود به پنل مستر اوشن بیش از حد مجاز است. لطفاً چند دقیقه صبر کنید.');
      }

      if (loginRes.status !== 200 || loginRes.data?.ok === false) {
        const errMsg = this.formatGatewayOrJsonError(loginRes, 'کد پاسخ ورود');
        throw new Error(`خطا در ورود به پنل مستر اوشن: ${errMsg}`);
      }

      // Extract set-cookie
      const rawCookies = loginRes.headers['set-cookie'];
      const cookieHeader = this.extractCookieHeader(rawCookies);
      if (!cookieHeader) {
        throw new Error('کوکی ورود از پنل مستر اوشن دریافت نشد.');
      }

      // Extract CSRF token and serviceId by fetching main dashboard HTML (best effort; fallback decodes cookie JWT)
      let htmlRes: any = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt > 0) await new Promise(r => setTimeout(r, 400));
        try {
          htmlRes = await this.client.get(`${baseURL}/`, {
            headers: { 'Cookie': cookieHeader, 'Connection': 'close' },
            validateStatus: () => true,
            timeout: 8000
          });
          if (htmlRes.status === 200) break;
        } catch {}
      }

      let extractedCsrf = '';
      let extractedServiceId: number | string = config.serviceId || '';
      let extractedApiBase = '';

      if (htmlRes?.status === 200 && typeof htmlRes.data === 'string') {
        const configMatch = htmlRes.data.match(/<script[^>]*id="mrocean-reseller-config"[^>]*>([\s\S]*?)<\/script>/i);
        if (configMatch) {
          try {
            const parsedConfig = JSON.parse(configMatch[1]);
            if (parsedConfig.csrfToken) extractedCsrf = parsedConfig.csrfToken;
            if (parsedConfig.serviceId) extractedServiceId = parsedConfig.serviceId;
            if (parsedConfig.apiBase) extractedApiBase = `${baseURL}${parsedConfig.apiBase}`;
          } catch (err) {
            console.error('[MrOcean] Failed parsing reseller-config JSON script tag:', err);
          }
        }
      }

      // Fallback CSRF token extraction from cookie JWT payload
      if (!extractedCsrf && cookieHeader.includes('__Host-mrocean_reseller=')) {
        try {
          const cookieVal = cookieHeader.split('__Host-mrocean_reseller=')[1].split(';')[0].split('.')[0];
          const decoded = JSON.parse(Buffer.from(cookieVal, 'base64').toString('utf-8'));
          if (decoded.csrf_token) extractedCsrf = decoded.csrf_token;
          if (decoded.service_id && !extractedServiceId) extractedServiceId = decoded.service_id;
        } catch (e) {}
      }

      if (!extractedServiceId) {
        extractedServiceId = config.serviceId || 347;
      }
      if (!extractedApiBase) {
        extractedApiBase = `${baseURL}/api/reseller-panel/service/${extractedServiceId}`;
      }

      this.sessionCookie = cookieHeader;
      this.csrfToken = extractedCsrf;
      this.serviceId = extractedServiceId;
      this.apiBase = extractedApiBase;
      // Valid for 7 hours (panel cookie max-age is 8h)
      this.sessionExpiryTime = Date.now() + 7 * 60 * 60 * 1000;

      // Save to state so it persists across restarts
      try {
        const currentState = db.getState();
        db.updateState({
          mroceanPanel: {
            ...(currentState.mroceanPanel || {}),
            _sessionCookie: this.sessionCookie,
            _csrfToken: this.csrfToken,
            _sessionExpiryTime: this.sessionExpiryTime,
            _serviceId: this.serviceId,
            _apiBase: this.apiBase
          }
        });
      } catch (e) {}

      console.log(`[MrOcean Success] Logged in successfully. Service ID: ${extractedServiceId}, CSRF Token acquired.`);
      return {
        baseURL,
        cookie: this.sessionCookie,
        csrfToken: this.csrfToken,
        apiBase: this.apiBase,
        serviceId: this.serviceId
      };
    };

    const promise = runAuth().finally(() => {
      if (this.inflightAuthPromise === promise) {
        this.inflightAuthPromise = null;
      }
    });
    this.inflightAuthPromise = promise;
    return promise;
  }

  public async getDashboard(overrideConfig?: any, forceRefresh: boolean = false): Promise<MrOceanDashboardData> {
    const now = Date.now();
    if (!overrideConfig && !forceRefresh && this.cachedDashboard && (now - this.cachedDashboardTime < 20000)) {
      return this.cachedDashboard;
    }
    if (!overrideConfig && !forceRefresh && now < this.failureCooldownUntil && this.cachedDashboard) {
      return this.cachedDashboard;
    }
    if (!overrideConfig && !forceRefresh && this.inflightDashboardPromise) {
      return this.inflightDashboardPromise;
    }

    const runFetch = async (): Promise<MrOceanDashboardData> => {
      try {
        let auth = await this.authenticate(overrideConfig);
        const fetchDash = async (a: typeof auth) => this.client.get(`${a.apiBase}`, {
          headers: {
            'Cookie': a.cookie,
            'Accept': 'application/json',
            'Connection': 'close'
          },
          validateStatus: () => true,
          timeout: 8000
        });

        let dashRes = await fetchDash(auth);
        if (this.isAuthExpiredStatus(dashRes.status)) {
          console.log(`[MrOcean] Auth status ${dashRes.status} on dashboard fetch. Re-authenticating...`);
          auth = await this.authenticate(overrideConfig, true);
          dashRes = await fetchDash(auth);
        } else if (this.isTransientGatewayStatus(dashRes.status)) {
          await new Promise(r => setTimeout(r, 600));
          dashRes = await fetchDash(auth);
        }

        if (dashRes.status !== 200) {
          throw new Error(this.formatGatewayOrJsonError(dashRes, 'خطا در بازخوانی داشبورد مستر اوشن: کد'));
        }
        const finalData: MrOceanDashboardData = dashRes.data?.dashboard || dashRes.data;

        if (!overrideConfig && finalData) {
          this.cachedDashboard = finalData;
          this.cachedDashboardTime = Date.now();
          this.failureCooldownUntil = 0;
        }
        return finalData;
      } catch (err: any) {
        if (this.isNetworkTimeoutOrRefused(err) || String(err?.message || '').includes('502')) {
          this.failureCooldownUntil = Date.now() + 25000;
        }
        throw err;
      }
    };

    if (!overrideConfig && !forceRefresh) {
      this.inflightDashboardPromise = runFetch().finally(() => {
        this.inflightDashboardPromise = null;
      });
      return this.inflightDashboardPromise;
    }
    return runFetch();
  }

  public async testConnection(overrideConfig?: any): Promise<{
    success: boolean;
    message: string;
    dashboard?: MrOceanDashboardData;
  }> {
    this.failureCooldownUntil = 0;
    this.cachedDashboard = null;
    try {
      const auth = await this.authenticate(overrideConfig, true);
      const dashboard = await this.getDashboard(overrideConfig, true);

      const title = dashboard.title || `سرویس نمایندگی شناسه ${dashboard.serviceId || auth.serviceId}`;
      const totalUsers = dashboard.usersTotal !== undefined ? dashboard.usersTotal : (dashboard.users?.length || 0);
      const limitUsers = dashboard.usersLimit || 50;
      const activeUsers = dashboard.activeTotal !== undefined ? dashboard.activeTotal : 0;
      const usageGb = (dashboard.usageTotal / (1024 * 1024 * 1024)).toFixed(2);
      const maxUserGb = dashboard.maxUserDataGb ? `${dashboard.maxUserDataGb} گیگابایت` : 'نامحدود';

      return {
        success: true,
        message: `✅ اتصال به پنل نمایندگی مستر اوشن با موفقیت برقرار شد!\n\n` +
          `🏢 <b>عنوان سرویس:</b> ${title}\n` +
          `🆔 <b>شناسه سرویس:</b> ${dashboard.serviceId || auth.serviceId}\n` +
          `👥 <b>تعداد کاربران:</b> ${totalUsers} از ${limitUsers} نفر (فعال: ${activeUsers})\n` +
          `📊 <b>کل مصرف ثبت‌شده:</b> ${usageGb} GB\n` +
          `⚡ <b>حداکثر حجم هر کاربر:</b> ${maxUserGb}\n` +
          `⏳ <b>اعتبار سرویس:</b> ${dashboard.expiresAtText || 'فعال'}`,
        dashboard
      };
    } catch (err: any) {
      console.error('[MrOcean Test Connection Error]:', err.message);
      return {
        success: false,
        message: `خطا در اتصال به پنل مستر اوشن: ${err.message}`
      };
    }
  }

  public async addClient(
    usernameOrOptions: string | { username: string; totalGB?: number; volumeGb?: number; expiryDays?: number; durationDays?: number; note?: string; limitIp?: number },
    volumeGbParam?: number,
    durationDaysParam?: number,
    noteParam?: string
  ): Promise<{
    username: string;
    subUrl: string;
    portalUrl: string;
    expire: number;
    dataLimit: number;
    raw?: any;
  }> {
    let username = '';
    let volumeGb = 0;
    let durationDays = 0;
    let note = '';

    if (typeof usernameOrOptions === 'object' && usernameOrOptions !== null) {
      username = usernameOrOptions.username || '';
      volumeGb = usernameOrOptions.volumeGb ?? usernameOrOptions.totalGB ?? 0;
      durationDays = usernameOrOptions.durationDays ?? usernameOrOptions.expiryDays ?? 0;
      note = usernameOrOptions.note || '';
    } else {
      username = String(usernameOrOptions || '');
      volumeGb = volumeGbParam ?? 0;
      durationDays = durationDaysParam ?? 0;
      note = noteParam || '';
    }

    let auth = await this.authenticate();
    const cleanUsername = (username || '').trim().replace(/[^a-zA-Z0-9_]/g, '_');
    const isUnlimitedData = volumeGb <= 0;
    const isUnlimitedExpire = durationDays <= 0;
    const dataLimitGb = isUnlimitedData ? 0 : Number(volumeGb);
    const expireAt = isUnlimitedExpire ? 0 : Math.floor((Date.now() + durationDays * 86400000) / 1000);

    const payload = {
      username: cleanUsername,
      status: 'active',
      dataLimitGb,
      unlimitedData: isUnlimitedData,
      expireAt,
      unlimitedExpire: isUnlimitedExpire,
      dataResetStrategy: 'no_reset',
      onHoldDays: durationDays > 0 ? durationDays : 30,
      note: note || ''
    };

    const sendCreate = async (a: typeof auth) => this.client.post(`${a.apiBase}/users`, payload, {
      headers: {
        'Content-Type': 'application/json',
        'Cookie': a.cookie,
        'X-CSRF-Token': a.csrfToken,
        'Connection': 'close'
      },
      validateStatus: () => true,
      timeout: 12000
    });

    console.log(`[MrOcean] Creating user ${cleanUsername} (${volumeGb}GB, ${durationDays}d)...`);
    let createRes: any = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) {
        await new Promise(r => setTimeout(r, 600 * attempt));
      }
      try {
        createRes = await sendCreate(auth);
        if (this.isAuthExpiredStatus(createRes.status)) {
          console.log(`[MrOcean] Status ${createRes.status} on user creation. Re-authenticating...`);
          auth = await this.authenticate(undefined, true);
          createRes = await sendCreate(auth);
        }
        if (!this.isTransientGatewayStatus(createRes.status)) {
          break;
        }
        console.warn(`[MrOcean] Transient HTTP ${createRes.status} creating user ${cleanUsername} (attempt ${attempt + 1}/3)`);
      } catch (err: any) {
        if (!this.isNetworkTimeoutOrRefused(err) || attempt === 2) {
          throw err;
        }
        console.warn(`[MrOcean] Network retry (${attempt + 1}/3) creating user ${cleanUsername}: ${err?.message}`);
      }
    }

    if (!createRes || createRes.status < 200 || createRes.status >= 300 || (createRes.data && createRes.data.ok === false)) {
      const errMsg = this.formatGatewayOrJsonError(createRes, 'کد وضعیت');
      throw new Error(`خطا در ایجاد کاربر در مستر اوشن: ${errMsg}`);
    }

    const createdUser = createRes.data?.user || createRes.data;
    const subscriptionUrl = String(createdUser?.subscriptionUrl || '').trim();
    const portalUrl = String(createdUser?.portalUrl || '').trim();
    const subUrl = subscriptionUrl || portalUrl;

    if (!subUrl) {
      // If direct response lacked link, re-fetch from dashboard
      try {
        const dash = await this.getDashboard();
        const found = dash.users?.find(u => u.username === cleanUsername);
        if (found && (found.subscriptionUrl || found.portalUrl)) {
          return {
            username: cleanUsername,
            subUrl: found.subscriptionUrl || found.portalUrl || '',
            portalUrl: found.portalUrl || '',
            expire: found.expire || expireAt,
            dataLimit: found.dataLimit || (dataLimitGb * 1024 * 1024 * 1024),
            raw: found
          };
        }
      } catch (e) {}
    }

    return {
      username: cleanUsername,
      subUrl,
      portalUrl,
      expire: createdUser?.expire || expireAt,
      dataLimit: createdUser?.dataLimit || (dataLimitGb * 1024 * 1024 * 1024),
      raw: createdUser
    };
  }

  public async renewClient(username: string, volumeGb: number, durationDays: number): Promise<void> {
    let auth = await this.authenticate();
    const cleanUsername = String(username || '').trim();
    if (!cleanUsername) throw new Error('نام کاربری سرویس در مستر اوشن نامعتبر است.');

    const safeVolume = Number(volumeGb) > 0 ? Number(volumeGb) : 10;
    const safeDays = Number(durationDays) > 0 ? Number(durationDays) : 30;
    const expireAt = Math.floor((Date.now() + safeDays * 86400000) / 1000);

    const makeHeaders = (a: typeof auth) => ({
      'Content-Type': 'application/json',
      'Cookie': a.cookie,
      'X-CSRF-Token': a.csrfToken,
      'Connection': 'close'
    });

    const postWithRetry = async (urlBuilder: (a: typeof auth) => string, body: any) => {
      let lastRes: any = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt > 0) await new Promise(r => setTimeout(r, 500));
        try {
          lastRes = await this.client.post(urlBuilder(auth), body, {
            headers: makeHeaders(auth),
            validateStatus: () => true,
            timeout: 10000
          });
          if (this.isAuthExpiredStatus(lastRes.status)) {
            auth = await this.authenticate(undefined, true);
            lastRes = await this.client.post(urlBuilder(auth), body, {
              headers: makeHeaders(auth),
              validateStatus: () => true,
              timeout: 10000
            });
          }
          if (!this.isTransientGatewayStatus(lastRes.status)) break;
        } catch (err: any) {
          if (!this.isNetworkTimeoutOrRefused(err) || attempt === 1) throw err;
        }
      }
      return lastRes;
    };

    try {
      // 1. Reset traffic usage so volume starts fresh
      let resetOk = false;
      const resetCandidates = [
        { url: (a: typeof auth) => `${a.apiBase}/users/${encodeURIComponent(cleanUsername)}/reset`, body: {} },
        { url: (a: typeof auth) => `${a.apiBase}/users/${encodeURIComponent(cleanUsername)}/reset-traffic`, body: {} },
        { url: (a: typeof auth) => `${a.apiBase}/bulk`, body: { action: 'reset_traffic', users: [cleanUsername] } },
        { url: (a: typeof auth) => `${a.apiBase}/bulk`, body: { action: 'reset', users: [cleanUsername] } }
      ];
      for (const cand of resetCandidates) {
        try {
          const r = await postWithRetry(cand.url, cand.body);
          if (r && r.status >= 200 && r.status < 300 && r.data?.ok !== false) {
            resetOk = true;
            break;
          }
        } catch {}
      }

      // 2. Try direct user update (PUT / PATCH) to set exact volume & fresh expiry from now
      let updatedDirect = false;
      const updatePayload = {
        status: 'active',
        dataLimitGb: safeVolume,
        unlimitedData: false,
        expireAt,
        unlimitedExpire: false
      };
      for (const method of ['put', 'patch'] as const) {
        try {
          const res = await this.client[method](`${auth.apiBase}/users/${encodeURIComponent(cleanUsername)}`, updatePayload, {
            headers: makeHeaders(auth),
            validateStatus: () => true,
            timeout: 10000
          });
          if (this.isAuthExpiredStatus(res.status)) {
            auth = await this.authenticate(undefined, true);
            const retryRes = await this.client[method](`${auth.apiBase}/users/${encodeURIComponent(cleanUsername)}`, updatePayload, {
              headers: makeHeaders(auth),
              validateStatus: () => true,
              timeout: 10000
            });
            if (retryRes.status >= 200 && retryRes.status < 300 && retryRes.data?.ok !== false) {
              updatedDirect = true;
              break;
            }
          } else if (res.status >= 200 && res.status < 300 && res.data?.ok !== false) {
            updatedDirect = true;
            break;
          }
        } catch {}
      }

      let bulkOk = false;
      let lastErrMsg = '';
      if (!updatedDirect) {
        // Fallback: bulk endpoints to extend duration and set/increase traffic
        const extRes = await postWithRetry((a) => `${a.apiBase}/bulk`, {
          action: 'extend_expire',
          users: [cleanUsername],
          days: safeDays
        });
        const extOk = extRes && extRes.status >= 200 && extRes.status < 300 && extRes.data?.ok !== false;
        if (!extOk) {
          lastErrMsg = this.formatGatewayOrJsonError(extRes, 'کد وضعیت تمدید زمان');
        }

        const incRes = await postWithRetry((a) => `${a.apiBase}/bulk`, {
          action: 'increase_traffic',
          users: [cleanUsername],
          dataLimitGb: safeVolume
        });
        const incOk = incRes && incRes.status >= 200 && incRes.status < 300 && incRes.data?.ok !== false;
        if (!incOk && !lastErrMsg) {
          lastErrMsg = this.formatGatewayOrJsonError(incRes, 'کد وضعیت تمدید حجم');
        }

        bulkOk = Boolean(extOk || incOk);
      }

      // 3. Always re-activate in case account was suspended (e.g. combo quota auto-stop)
      await this.updateClientEnable(cleanUsername, true).catch(() => null);

      if (!updatedDirect && !bulkOk) {
        throw new Error(`خطا در تمدید سرویس در مستر اوشن: ${lastErrMsg || 'سرور پاسخ معتبر نداد'}`);
      }

      console.log(`[MrOcean] Renewed client ${cleanUsername} (reset=${resetOk}, direct=${updatedDirect}, bulk=${bulkOk}, ${safeVolume}GB, ${safeDays}d)`);
    } catch (err: any) {
      console.error(`[MrOcean Renew Error for ${cleanUsername}]:`, err.message);
      throw err;
    }
  }

  public async updateClientEnable(username: string, enable: boolean): Promise<void> {
    let auth = await this.authenticate();
    const cleanUsername = username.trim();
    const action = enable ? 'active' : 'suspend';

    const sendReq = async (a: typeof auth) => this.client.post(`${a.apiBase}/users/${encodeURIComponent(cleanUsername)}/${action}`, {}, {
      headers: {
        'Content-Type': 'application/json',
        'Cookie': a.cookie,
        'X-CSRF-Token': a.csrfToken,
        'Connection': 'close'
      },
      validateStatus: () => true,
      timeout: 8000
    });

    let res = await sendReq(auth);
    if (this.isAuthExpiredStatus(res.status)) {
      auth = await this.authenticate(undefined, true);
      res = await sendReq(auth);
    } else if (this.isTransientGatewayStatus(res.status)) {
      await new Promise(r => setTimeout(r, 600));
      res = await sendReq(auth);
    }

    console.log(`[MrOcean] updateClientEnable ${cleanUsername} -> ${action} (Status: ${res.status})`);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`MrOcean ${action} failed for ${cleanUsername}: HTTP ${res.status}`);
    }
  }

  public async delClient(username: string): Promise<void> {
    const auth = await this.authenticate();
    const cleanUsername = username.trim();

    try {
      const res = await this.client.delete(`${auth.apiBase}/users/${encodeURIComponent(cleanUsername)}`, {
        headers: {
          'Cookie': auth.cookie,
          'X-CSRF-Token': auth.csrfToken
        },
        validateStatus: () => true
      });
      console.log(`[MrOcean] delClient ${cleanUsername} (Status: ${res.status})`);
    } catch (err: any) {
      console.error(`[MrOcean delClient Error for ${cleanUsername}]:`, err.message);
    }
  }

  public async getOnlineUsers(): Promise<{
    onlineCount: number;
    totalUsers: number;
    users: Array<{
      username: string;
      usedTrafficGb: number;
      dataLimitGb: number;
      lastOnline?: string;
      status: string;
    }>;
  }> {
    try {
      const state = db.getState();
      if (!state.mroceanPanel?.url && !state.mroceanPanel?.username) {
        return { onlineCount: 0, totalUsers: 0, users: [] };
      }
      const dashboard = await this.getDashboard();
      if (!dashboard || !Array.isArray(dashboard.users)) {
        return { onlineCount: 0, totalUsers: 0, users: [] };
      }

      const allUsers = dashboard.users;
      const onlineList = allUsers.filter(u => {
        return u.online === true || String(u.online) === 'true' || (u.lastOnline && u.lastOnline.includes('دقیقه'));
      });

      const onlineUsers = (onlineList.length > 0 ? onlineList : allUsers.filter(u => u.status === 'active')).map(u => ({
        username: u.username,
        usedTrafficGb: Number(((u.usedTraffic || 0) / (1024 * 1024 * 1024)).toFixed(2)),
        dataLimitGb: Number(((u.dataLimit || 0) / (1024 * 1024 * 1024)).toFixed(2)),
        lastOnline: u.lastOnline || (u.online ? 'هم‌اکنون متصل' : 'فعال'),
        status: u.status || 'active'
      }));

      const onlineCount = dashboard.onlineTotal !== undefined ? dashboard.onlineTotal : onlineList.length;

      return {
        onlineCount,
        totalUsers: dashboard.usersTotal !== undefined ? dashboard.usersTotal : allUsers.length,
        users: onlineUsers
      };
    } catch (err: any) {
      console.error('[MrOcean] getOnlineUsers error:', err.message);
      return { onlineCount: 0, totalUsers: 0, users: [] };
    }
  }

  public async getAllClientsWithTraffic(): Promise<any[]> {
    try {
      const state = db.getState();
      if (!state.mroceanPanel?.url && !state.mroceanPanel?.username) {
        return [];
      }
      if (Date.now() < this.failureCooldownUntil) {
        return [];
      }
      const dashboard = await this.getDashboard();
      if (!dashboard || !Array.isArray(dashboard.users)) {
        return [];
      }

      return dashboard.users.map(u => {
        const rawExp = u.expire || (u as any).expire_at || (u as any).expiresAt;
        let expMs = 0;
        if (rawExp) {
          const num = Number(rawExp);
          if (!isNaN(num) && num > 0) {
            expMs = num < 10000000000 ? num * 1000 : num;
          } else if (typeof rawExp === 'string') {
            const parsed = new Date(rawExp).getTime();
            if (!isNaN(parsed) && parsed > 0) expMs = parsed;
          }
        }

        return {
          id: u.username,
          email: u.username,
          username: u.username,
          subUrl: u.subscriptionUrl || u.portalUrl || '',
          portalUrl: u.portalUrl || '',
          up: 0,
          down: u.usedTraffic || 0,
          totalUsed: u.usedTraffic || 0,
          total: u.dataLimit || 0,
          expiryTime: expMs,
          enable: u.status === 'active',
          online: u.online === true || String(u.online) === 'true',
          lastOnline: u.lastOnline,
          panel: 'mrocean' as const
        };
      });
    } catch (err: any) {
      console.error('[MrOcean] getAllClientsWithTraffic error:', err.message);
      return [];
    }
  }

  public async getServices(): Promise<any[]> {
    try {
      const dash = await this.getDashboard();
      if (!dash) return [];
      return [{
        id: dash.serviceId,
        name: dash.title || `سرویس نمایندگی ${dash.serviceId}`,
        user_count: dash.usersTotal !== undefined ? dash.usersTotal : (dash.users?.length || 0),
        max_users: dash.usersLimit || 50,
        status: dash.status || 'active',
        usage_gb: ((dash.usageTotal || 0) / (1024 * 1024 * 1024)).toFixed(2),
        expires_at: dash.expiresAtText
      }];
    } catch (err: any) {
      console.error('[MrOcean] getServices error:', err.message);
      return [];
    }
  }

  public async getInbounds(): Promise<any[]> {
    try {
      const services = await this.getServices();
      return services.map(s => ({
        id: s.id,
        tag: `mrocean-service-${s.id}`,
        remark: s.name,
        protocol: 'V2Ray/Sub',
        port: s.id,
        enable: s.status === 'active'
      }));
    } catch (err: any) {
      console.error('[MrOcean] getInbounds error:', err.message);
      return [];
    }
  }
}

export const mrocean = new MrOceanClient();
