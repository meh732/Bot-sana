import axios, { AxiosInstance, AxiosRequestConfig, AxiosResponse } from 'axios';
import https from 'https';
import { v4 as uuidv4 } from 'uuid';
import { db } from './db.js';

export interface Panel6ClientDetails {
  id: string;
  email: string;
  username: string;
  uuid: string;
  subId: string;
  subUrl: string;
  inboundId?: number | string;
  inboundIds?: (number | string)[];
  groupIds?: number[];
  totalBytes: number;
  expiryTime: number;
  limitIp: number;
  enable: boolean;
  links?: string[];
}

export interface Panel6OnlineUser {
  email: string;
  inboundId?: number | string;
  ip?: string;
  lastOnline?: string;
}

export interface Panel6AdminInfo {
  id?: number;
  username: string;
  is_sudo?: boolean;
  total_users?: number;
  used_traffic?: number;
  data_limit?: number | null;
  sub_domain?: string | null;
  status?: string;
}

export interface Panel6SystemStats {
  total_user?: number;
  online_users?: number;
  active_users?: number;
  on_hold_users?: number;
  disabled_users?: number;
  expired_users?: number;
  limited_users?: number;
  incoming_bandwidth?: number;
  outgoing_bandwidth?: number;
  version?: string;
}

export class Panel6Client {
  private client: AxiosInstance;
  private jwtToken: string = '';
  private tokenExpiryTime: number = 0;
  private lastPanelUrl: string = '';
  private lastPanelUser: string = '';
  private lastPanelPass: string = '';
  private lastPanelApiKey: string = '';
  private inflightAuthPromise: Promise<{ baseURL: string; headers: Record<string, string>; apiKey: string; username: string; password: string }> | null = null;
  private cachedInbounds: any[] | null = null;
  private cachedInboundsTime: number = 0;
  private inflightInboundsPromise: Promise<any[]> | null = null;
  private failureCooldownUntil: number = 0;
  private resolvedBaseUrlMap: Map<string, string> = new Map();
  private cachedClients: any[] | null = null;
  private cachedClientsTime: number = 0;
  private inflightClientsPromise: Promise<any[]> | null = null;

  constructor() {
    this.client = axios.create({
      timeout: 10000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'application/json, text/plain, */*'
      },
      httpsAgent: new https.Agent({
        rejectUnauthorized: false,
        keepAlive: true,
        maxSockets: 15,
        maxFreeSockets: 5,
        timeout: 10000
      }),
    });
  }

  public invalidateCaches() {
    this.cachedInbounds = null;
    this.cachedInboundsTime = 0;
    this.failureCooldownUntil = 0;
    this.jwtToken = '';
    this.tokenExpiryTime = 0;
    this.resolvedBaseUrlMap.clear();
    this.cachedClients = null;
    this.cachedClientsTime = 0;
  }

  private isNetworkTimeoutOrRefused(err: any): boolean {
    const code = String(err?.code || '');
    const msg = String(err?.message || '');
    return ['ECONNREFUSED', 'ETIMEDOUT', 'ECONNABORTED', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN'].includes(code) ||
      msg.includes('timeout') || msg.includes('ECONNREFUSED') || msg.includes('ETIMEDOUT');
  }

  public sanitizeUsername(rawInput: any): string {
    let clean = String(rawInput || '')
      .trim()
      .replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1728))
      .replace(/[٠-٩]/g, d => String.fromCharCode(d.charCodeAt(0) - 1632))
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '');

    if (!/[a-z]/.test(clean) || !/^[a-z]/.test(clean)) {
      clean = clean ? `u_${clean}` : `u_${Date.now().toString().slice(-6)}`;
      clean = clean.replace(/_+/g, '_');
    }

    if (clean.length > 24) {
      clean = clean.slice(0, 24).replace(/_+$/g, '');
    }

    if (!/[0-9]/.test(clean)) {
      const randDigits = Math.floor(10 + Math.random() * 89);
      clean = `${clean}_${randDigits}`;
    }

    if (clean.length < 3) {
      const suffix = Math.floor(100 + Math.random() * 899);
      clean = `${clean}_${suffix}`;
    }

    if (clean.length > 30) {
      clean = clean.slice(0, 30).replace(/_+$/g, '');
      if (!/[0-9]/.test(clean)) {
        const randDigits = Math.floor(10 + Math.random() * 89);
        clean = `${clean.slice(0, 27).replace(/_+$/g, '')}_${randDigits}`;
      }
    }

    return clean;
  }

  public formatBaseUrl(rawUrl: string): string {
    let formattedUrl = String(rawUrl || '').trim().replace(/\s/g, '');
    if (!formattedUrl) return '';
    if (!formattedUrl.startsWith('http://') && !formattedUrl.startsWith('https://')) {
      formattedUrl = 'https://' + formattedUrl;
    }

    // Drop query string and hash fragment if pasted from browser
    formattedUrl = formattedUrl.split('?')[0].split('#')[0];

    let baseURL = formattedUrl.endsWith('/') ? formattedUrl.slice(0, -1) : formattedUrl;

    const commonSuffixes = [
      '/panel/api',
      '/api',
      '/panel',
      '/dashboard',
      '/subscriptions',
      '/login',
      '/docs/index.html',
      '/docs',
      '/statics'
    ];
    let changed = true;
    while (changed) {
      changed = false;
      for (const suffix of commonSuffixes) {
        if (baseURL.toLowerCase().endsWith(suffix)) {
          baseURL = baseURL.slice(0, -suffix.length);
          if (baseURL.endsWith('/')) baseURL = baseURL.slice(0, -1);
          changed = true;
        }
      }
    }
    return baseURL;
  }

  private getOriginUrl(url: string): string {
    try {
      return new URL(url).origin;
    } catch {
      return url;
    }
  }

  private isHtmlOrNotFound(res: AxiosResponse): boolean {
    if (!res) return true;
    if (res.status === 404 || res.status === 405) return true;
    const ct = String(res.headers?.['content-type'] || '').toLowerCase();
    if (ct.includes('text/html')) return true;
    if (typeof res.data === 'string') {
      const trimmed = res.data.trim().toLowerCase();
      if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html') || trimmed.includes('<head>')) {
        return true;
      }
    }
    return false;
  }

  public resolveSubUrl(rawSubUrl: string, baseURL: string, subUrlBase?: string, username?: string): string {
    const cleanRaw = String(rawSubUrl || '').trim();
    const cleanBase = baseURL ? baseURL.replace(/\/+$/, '') : '';
    let customBase = subUrlBase ? subUrlBase.trim().replace(/\/+$/, '') : '';
    if (customBase && !customBase.startsWith('http://') && !customBase.startsWith('https://')) {
      customBase = 'https://' + customBase;
    }

    if (cleanRaw.startsWith('http://') || cleanRaw.startsWith('https://')) {
      if (customBase) {
        try {
          const parsed = new URL(cleanRaw);
          return this.resolveSubUrl(parsed.pathname + parsed.search, baseURL, customBase, username);
        } catch {
          return cleanRaw;
        }
      }
      return cleanRaw;
    }

    if (cleanRaw.startsWith('/')) {
      if (customBase) {
        if (customBase.toLowerCase().endsWith('/sub') && cleanRaw.toLowerCase().startsWith('/sub/')) {
          return `${customBase}${cleanRaw.slice(4)}`;
        }
        try {
          const parsedCustom = new URL(customBase);
          return `${parsedCustom.origin}${cleanRaw}`;
        } catch {
          return `${customBase}${cleanRaw}`;
        }
      }
      return cleanBase ? `${cleanBase}${cleanRaw}` : cleanRaw;
    }

    if (cleanRaw) {
      const targetBase = customBase || (cleanBase ? `${cleanBase}/sub` : '');
      if (!targetBase) return cleanRaw;
      return targetBase.toLowerCase().endsWith('/sub')
        ? `${targetBase}/${cleanRaw}`
        : `${targetBase}/sub/${cleanRaw}`;
    }

    if (username) {
      if (customBase) {
        return customBase.toLowerCase().endsWith('/sub')
          ? `${customBase}/${username}`
          : `${customBase}/sub/${username}`;
      }
      if (cleanBase) {
        return `${cleanBase}/sub/${username}`;
      }
    }

    return '';
  }

  private extractJwtExpiryMs(token: string): number {
    try {
      const parts = token.split('.');
      if (parts.length === 3) {
        const payload = JSON.parse(Buffer.from(parts[1], 'base64').toString('utf8'));
        if (payload && typeof payload.exp === 'number') {
          return (payload.exp * 1000) - 300000;
        }
      }
    } catch {}
    return Date.now() + 12 * 3600 * 1000;
  }

  private getEffectivePanelConfig(panelOverride?: any) {
    const state = db.getState();
    const savedPanel = state.panel6 || {};
    const panel = panelOverride ? { ...savedPanel, ...panelOverride } : { ...savedPanel };

    // Resolve masked placeholders from web UI back to stored secrets
    if (panel.password === '********' || !panel.password) {
      panel.password = (savedPanel.password && savedPanel.password !== '********')
        ? savedPanel.password
        : (process.env.PANEL6_PASSWORD || '');
    }
    if (panel.apiKey === '********' || !panel.apiKey) {
      panel.apiKey = (savedPanel.apiKey && savedPanel.apiKey !== '********')
        ? savedPanel.apiKey
        : (process.env.PANEL6_API_KEY || '');
    }
    if (!panel.url || String(panel.url).trim() === '') {
      panel.url = process.env.PANEL6_URL || '';
    }
    if (!panel.username || String(panel.username).trim() === '') {
      panel.username = process.env.PANEL6_USERNAME || '';
    }
    if (!panel.subUrlBase || String(panel.subUrlBase).trim() === '') {
      panel.subUrlBase = process.env.PANEL6_SUB_URL_BASE || '';
    }
    return panel;
  }

  private async loginWithPassword(baseURL: string, username: string, password: string, cacheKey?: string): Promise<{ token: string; baseURL: string }> {
    const params = new URLSearchParams();
    params.append('grant_type', 'password');
    params.append('username', username);
    params.append('password', password);

    const candidates = [baseURL];
    const origin = this.getOriginUrl(baseURL);
    if (origin && origin !== baseURL) candidates.push(origin);

    let lastDetail = '';
    for (const candidateBase of candidates) {
      const res = await this.client.post(`${candidateBase}/api/admin/token`, params, {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        validateStatus: () => true,
        timeout: 8000
      });

      if (res.status >= 200 && res.status < 300 && res.data?.access_token) {
        const tok = String(res.data.access_token).trim();
        this.jwtToken = tok;
        this.tokenExpiryTime = this.extractJwtExpiryMs(tok);
        if (cacheKey) this.resolvedBaseUrlMap.set(cacheKey, candidateBase);
        return { token: tok, baseURL: candidateBase };
      }

      if (this.isHtmlOrNotFound(res) && candidateBase !== origin) {
        lastDetail = `کد وضعیت ${res.status}`;
        continue;
      }

      lastDetail = (res.data && typeof res.data === 'object' ? (res.data.detail || res.data.message) : '') || `کد وضعیت ${res.status}`;
      break;
    }

    throw new Error(`عدم موفقیت در ورود به پنل ۶ (پاسارگاد ۲): ${lastDetail}`);
  }

  private async getAuthOptions(
    panelOverride?: any,
    forceRefreshJwt: boolean = false
  ): Promise<{ baseURL: string; headers: Record<string, string>; apiKey: string; username: string; password: string }> {
    const panel = this.getEffectivePanelConfig(panelOverride);

    const normUrl = String(panel.url || '').trim();
    const normUser = String(panel.username || '').trim();
    const normPass = String(panel.password || '').trim();
    const normApiKey = String(panel.apiKey || '').trim();

    const hasApiKey = normApiKey !== '';
    const hasUserPass = normUser !== '' && normPass !== '';

    if (!normUrl || (!hasApiKey && !hasUserPass)) {
      throw new Error('مشخصات پنل ۶ (پاسارگاد ۲) کامل نیست. لطفاً آدرس پنل به همراه کلید API یا نام کاربری و رمز عبور را وارد کنید.');
    }

    if (
      normUrl !== this.lastPanelUrl ||
      normUser !== this.lastPanelUser ||
      normPass !== this.lastPanelPass ||
      normApiKey !== this.lastPanelApiKey
    ) {
      this.jwtToken = '';
      this.tokenExpiryTime = 0;
      this.resolvedBaseUrlMap.delete(this.lastPanelUrl);
      this.lastPanelUrl = normUrl;
      this.lastPanelUser = normUser;
      this.lastPanelPass = normPass;
      this.lastPanelApiKey = normApiKey;
    }

    const formattedBase = this.formatBaseUrl(normUrl);
    const baseURL = this.resolvedBaseUrlMap.get(normUrl) || formattedBase;
    const now = Date.now();

    // 1. Prefer API Key header (x-api-key) unless JWT refresh was explicitly forced
    if (hasApiKey && !forceRefreshJwt) {
      return {
        baseURL,
        headers: {
          'x-api-key': normApiKey,
          'Accept': 'application/json'
        },
        apiKey: normApiKey,
        username: normUser,
        password: normPass
      };
    }

    // 2. Username/Password JWT token via POST /api/admin/token
    if (hasUserPass) {
      const isExpired = !this.jwtToken || (this.tokenExpiryTime > 0 && now >= this.tokenExpiryTime);
      if (forceRefreshJwt || isExpired) {
        const doLogin = async () => {
          const loginResult = await this.loginWithPassword(baseURL, normUser, normPass, normUrl);
          return {
            baseURL: loginResult.baseURL,
            headers: {
              'Authorization': `Bearer ${loginResult.token}`,
              'Accept': 'application/json'
            },
            apiKey: normApiKey,
            username: normUser,
            password: normPass
          };
        };

        if (!forceRefreshJwt) {
          if (!this.inflightAuthPromise) {
            this.inflightAuthPromise = doLogin().finally(() => {
              this.inflightAuthPromise = null;
            });
          }
          return this.inflightAuthPromise;
        }
        return doLogin();
      }

      return {
        baseURL,
        headers: {
          'Authorization': `Bearer ${this.jwtToken}`,
          'Accept': 'application/json'
        },
        apiKey: normApiKey,
        username: normUser,
        password: normPass
      };
    }

    if (hasApiKey) {
      return {
        baseURL,
        headers: {
          'x-api-key': normApiKey,
          'Accept': 'application/json'
        },
        apiKey: normApiKey,
        username: normUser,
        password: normPass
      };
    }

    throw new Error('مشخصات احراز هویت پنل ۶ تعریف نشده است.');
  }

  private async requestWithRetry(
    configBuilder: (auth: { baseURL: string; headers: Record<string, string> }) => AxiosRequestConfig,
    panelOverride?: any
  ): Promise<{ res: AxiosResponse; baseURL: string }> {
    let auth = await this.getAuthOptions(panelOverride, false);
    const panelCfg = this.getEffectivePanelConfig(panelOverride);
    const cacheKey = String(panelCfg.url || '').trim();
    let effectiveBaseURL = auth.baseURL;

    let res = await this.client.request({
      ...configBuilder(auth),
      validateStatus: () => true
    });

    // If a custom dashboard subpath (e.g. /djpanel88/) returned 404 or HTML, retry against origin
    const origin = this.getOriginUrl(effectiveBaseURL);
    if (this.isHtmlOrNotFound(res) && origin && origin !== effectiveBaseURL) {
      const originAuth = { ...auth, baseURL: origin };
      const originRes = await this.client.request({
        ...configBuilder(originAuth),
        validateStatus: () => true
      });
      if (!this.isHtmlOrNotFound(originRes)) {
        res = originRes;
        auth = originAuth;
        effectiveBaseURL = origin;
        if (cacheKey) this.resolvedBaseUrlMap.set(cacheKey, origin);
      }
    }

    // If x-api-key or stale JWT fails with 401/403, try refreshing JWT with username/password (or vice-versa)
    if (res.status === 401 || res.status === 403) {
      if (auth.username && auth.password) {
        try {
          const jwtAuth = await this.getAuthOptions(panelOverride, true);
          const jwtRes = await this.client.request({
            ...configBuilder(jwtAuth),
            validateStatus: () => true
          });
          if (jwtRes.status < 400 || (jwtRes.status !== 401 && jwtRes.status !== 403)) {
            return { res: jwtRes, baseURL: jwtAuth.baseURL };
          }
          res = jwtRes;
          effectiveBaseURL = jwtAuth.baseURL;
        } catch {}
      }
      if ((res.status === 401 || res.status === 403) && auth.apiKey) {
        const keyAuth = {
          baseURL: effectiveBaseURL,
          headers: {
            'x-api-key': auth.apiKey,
            'Accept': 'application/json'
          }
        };
        res = await this.client.request({
          ...configBuilder(keyAuth),
          validateStatus: () => true
        });
      }
    }

    return { res, baseURL: effectiveBaseURL };
  }

  public async getAdminInfo(panelOverride?: any): Promise<Panel6AdminInfo | null> {
    try {
      const { res } = await this.requestWithRetry((auth) => ({
        method: 'GET',
        url: `${auth.baseURL}/api/admin`,
        headers: auth.headers,
        timeout: 8000
      }), panelOverride);

      if (res.status === 200 && res.data && typeof res.data === 'object') {
        return res.data as Panel6AdminInfo;
      }
    } catch {}
    return null;
  }

  public async getSystemStats(panelOverride?: any): Promise<Panel6SystemStats | null> {
    try {
      const { res } = await this.requestWithRetry((auth) => ({
        method: 'GET',
        url: `${auth.baseURL}/api/system`,
        headers: auth.headers,
        timeout: 8000
      }), panelOverride);

      if (res.status === 200 && res.data && typeof res.data === 'object') {
        return res.data as Panel6SystemStats;
      }
    } catch {}
    return null;
  }

  public async testConnection(panelOverride?: any): Promise<{
    success: boolean;
    message: string;
    inboundsCount?: number;
    inbounds?: any[];
    adminInfo?: Panel6AdminInfo | null;
    systemStats?: Panel6SystemStats | null;
  }> {
    this.failureCooldownUntil = 0;
    this.cachedInbounds = null;
    try {
      const inbounds = await this.getInbounds(panelOverride, true);
      const [adminInfo, systemStats] = await Promise.all([
        this.getAdminInfo(panelOverride),
        this.getSystemStats(panelOverride)
      ]);

      if (!inbounds || inbounds.length === 0) {
        if (!adminInfo) {
          return {
            success: false,
            message: 'خطا در دسترسی به API پنل ۶ (پاسارگاد ۲). لطفاً آدرس پنل و کلید API یا نام کاربری و رمز عبور را بررسی کنید.',
            adminInfo,
            systemStats
          };
        }
        return {
          success: false,
          message: 'اتصال به پنل ۶ برقرار شد اما هیچ گروه/سرویس فعالی یافت نشد. لطفاً دسترسی گروه‌ها را بررسی کنید.',
          adminInfo,
          systemStats
        };
      }

      const usedGb = typeof adminInfo?.used_traffic === 'number' && !Number.isNaN(adminInfo.used_traffic)
        ? (adminInfo.used_traffic / (1024 ** 3)).toFixed(2)
        : null;
      const limitGb = typeof adminInfo?.data_limit === 'number' && adminInfo.data_limit > 0
        ? (adminInfo.data_limit / (1024 ** 3)).toFixed(2)
        : null;
      const quotaNote = limitGb && usedGb !== null ? ` | سهمیه مصرفی: ${usedGb} از ${limitGb} گیگ` : '';

      return {
        success: true,
        message: `اتصال به پنل ۶ (پاسارگاد ۲) با موفقیت برقرار شد. (${inbounds.length} گروه فعال${quotaNote})`,
        inboundsCount: inbounds.length,
        inbounds,
        adminInfo,
        systemStats
      };
    } catch (err: any) {
      return {
        success: false,
        message: err.message || 'خطا در برقراری ارتباط با پنل ۶ (پاسارگاد ۲)'
      };
    }
  }

  public async getInbounds(panelOverride?: any, forceRefreshAuth: boolean = false): Promise<any[]> {
    const now = Date.now();
    if (!panelOverride && !forceRefreshAuth && this.cachedInbounds && (now - this.cachedInboundsTime < 25000)) {
      return this.cachedInbounds;
    }
    if (!panelOverride && !forceRefreshAuth && now < this.failureCooldownUntil) {
      return this.cachedInbounds || [];
    }
    if (!panelOverride && !forceRefreshAuth && this.inflightInboundsPromise) {
      return this.inflightInboundsPromise;
    }

    const runFetch = async (): Promise<any[]> => {
      try {
        const panel = this.getEffectivePanelConfig(panelOverride);
        const urlToUse = String(panel.url || '').trim();
        if (!urlToUse || panel.enabled === false) return [];

        if (forceRefreshAuth) {
          await this.getAuthOptions(panelOverride, false);
        }

        const inboundsList: any[] = [];

        // PasarGuard 2 v5.6+: GET /api/groups/simple works for both operators and sudo admins;
        // fallback to /api/groups for full admins if needed.
        const groupPaths = ['/api/groups/simple', '/api/groups'];
        for (const gp of groupPaths) {
          try {
            const { res } = await this.requestWithRetry((auth) => ({
              method: 'GET',
              url: `${auth.baseURL}${gp}`,
              headers: auth.headers,
              timeout: 8000
            }), panelOverride);

            if (res.status === 200 && res.data && typeof res.data === 'object') {
              const items = Array.isArray(res.data)
                ? res.data
                : (res.data.groups || res.data.items || res.data.data || []);

              if (Array.isArray(items) && items.length > 0) {
                for (const g of items) {
                  const id = g.id;
                  if (id === undefined || id === null) continue;
                  if (g.is_disabled === true) continue;
                  const name = String(g.name || g.remark || `Group #${id}`).trim();
                  if (!inboundsList.some(existing => String(existing.id) === String(id))) {
                    inboundsList.push({
                      id: Number(id) || id,
                      remark: name,
                      name,
                      protocol: 'Group',
                      enable: true,
                      ...g
                    });
                  }
                }
                if (inboundsList.length > 0) {
                  if (!panelOverride) {
                    this.cachedInbounds = inboundsList;
                    this.cachedInboundsTime = Date.now();
                    this.failureCooldownUntil = 0;
                  }
                  return inboundsList;
                }
              }
            }
          } catch (e: any) {
            if (this.isNetworkTimeoutOrRefused(e)) {
              this.failureCooldownUntil = Date.now() + 25000;
            }
          }
        }

        // Configured fallback IDs if API temporarily failed
        if (Array.isArray(panel.inboundIds) && panel.inboundIds.length > 0) {
          return panel.inboundIds.map((id: any) => ({
            id: Number(id) || id,
            remark: `Group #${id}`,
            name: `Group #${id}`,
            protocol: 'Group',
            enable: true
          }));
        }
        if (panel.inboundId !== undefined && panel.inboundId !== null && String(panel.inboundId) !== '') {
          return [{
            id: Number(panel.inboundId) || panel.inboundId,
            remark: `Group #${panel.inboundId}`,
            name: `Group #${panel.inboundId}`,
            protocol: 'Group',
            enable: true
          }];
        }

        return inboundsList;
      } catch (e: any) {
        console.warn('[Panel6] getInbounds note:', e.message);
        if (this.isNetworkTimeoutOrRefused(e)) {
          this.failureCooldownUntil = Date.now() + 25000;
        }
        return this.cachedInbounds || [];
      }
    };

    if (!panelOverride && !forceRefreshAuth) {
      this.inflightInboundsPromise = runFetch().finally(() => {
        this.inflightInboundsPromise = null;
      });
      return this.inflightInboundsPromise;
    }
    return runFetch();
  }

  public async addClient(
    emailOrOptions: string | {
      clientEmail?: string;
      email?: string;
      volumeGb?: number;
      totalGB?: number;
      durationDays?: number;
      expiryDays?: number;
      targetInboundIds?: (number | string)[];
      inboundIds?: (number | string)[];
      inboundId?: number | string;
      limitIp?: number;
      chatId?: string;
      sellerGroupName?: string;
      note?: string;
    },
    posVolumeGb?: number,
    posDurationDays?: number,
    posTargetInboundIds?: (number | string)[],
    posLimitIp: number = 0,
    posChatId?: string,
    posSellerGroupName?: string
  ): Promise<Panel6ClientDetails> {
    const panel = this.getEffectivePanelConfig();

    const rawEmail = typeof emailOrOptions === 'object' ? (emailOrOptions.clientEmail || emailOrOptions.email || '') : emailOrOptions;
    const rawVol = typeof emailOrOptions === 'object' ? (emailOrOptions.volumeGb ?? emailOrOptions.totalGB ?? 0) : (posVolumeGb ?? 0);
    const rawDays = typeof emailOrOptions === 'object' ? (emailOrOptions.durationDays ?? emailOrOptions.expiryDays ?? 0) : (posDurationDays ?? 0);
    const targetInboundIds = typeof emailOrOptions === 'object'
      ? (emailOrOptions.targetInboundIds || emailOrOptions.inboundIds || (emailOrOptions.inboundId ? [emailOrOptions.inboundId] : []))
      : posTargetInboundIds;
    const limitIp = typeof emailOrOptions === 'object' ? (emailOrOptions.limitIp ?? 0) : (posLimitIp ?? 0);
    const chatId = typeof emailOrOptions === 'object' ? emailOrOptions.chatId : posChatId;
    const sellerGroupName = typeof emailOrOptions === 'object' ? emailOrOptions.sellerGroupName : posSellerGroupName;
    const customNote = typeof emailOrOptions === 'object' ? emailOrOptions.note : undefined;

    // Fetch available PasarGuard 2 groups
    let inbounds = await this.getInbounds();
    if (!inbounds || inbounds.length === 0) {
      inbounds = await this.getInbounds(undefined, true);
    }
    const availableGroupIds = inbounds.map((ib: any) => Number(ib.id)).filter(id => !isNaN(id) && id > 0);

    let matchedGroups: number[] = [];
    if (targetInboundIds && targetInboundIds.length > 0) {
      matchedGroups = targetInboundIds
        .map(Number)
        .filter(id => !isNaN(id) && id > 0 && (availableGroupIds.length === 0 || availableGroupIds.includes(id)));
    }
    if (matchedGroups.length === 0 && Array.isArray(panel.inboundIds) && panel.inboundIds.length > 0) {
      matchedGroups = panel.inboundIds
        .map(Number)
        .filter((id: number) => !isNaN(id) && id > 0 && (availableGroupIds.length === 0 || availableGroupIds.includes(id)));
    }
    if (matchedGroups.length === 0 && panel.inboundId) {
      const pid = Number(panel.inboundId);
      if (!isNaN(pid) && pid > 0) matchedGroups = [pid];
    }
    if (matchedGroups.length === 0 && availableGroupIds.length > 0) {
      matchedGroups = [availableGroupIds[0]];
    }

    if (matchedGroups.length === 0) {
      throw new Error('هیچ گروه فعالی در پنل ۶ (پاسارگاد ۲) یافت نشد. لطفاً گروه‌های پنل ۶ را بررسی کنید.');
    }

    const volumeGb = Number(rawVol) > 0 ? Number(rawVol) : 0;
    const durationDays = Number(rawDays) > 0 ? Number(rawDays) : 0;
    const totalBytes = volumeGb > 0 ? Math.round(volumeGb * 1024 * 1024 * 1024) : 0;
    const onHoldDurationSec = durationDays > 0 ? Math.round(durationDays * 86400) : 0;
    const expiryTime = durationDays > 0 ? (Date.now() + Math.round(durationDays * 86400000)) : 0;

    let cleanEmail = this.sanitizeUsername(rawEmail);
    const uuid = uuidv4();
    const noteParts = [
      customNote ? String(customNote).trim() : '',
      sellerGroupName ? String(sellerGroupName).trim() : '',
      chatId ? `tg:${chatId}` : ''
    ].filter(Boolean);
    const note = noteParts.join(' | ').slice(0, 120);

    const attemptCreate = async (uname: string, opts?: { forceActive?: boolean; groupOverride?: number[]; omitNote?: boolean }) => {
      const useActive = Boolean(opts?.forceActive);
      const groupsToUse = (opts?.groupOverride && opts.groupOverride.length > 0) ? opts.groupOverride : matchedGroups;
      const payload: Record<string, any> = {
        username: uname,
        group_ids: groupsToUse,
        data_limit: totalBytes,
        data_limit_reset_strategy: 'no_reset',
        status: (!useActive && durationDays > 0) ? 'on_hold' : 'active'
      };
      if (durationDays > 0) {
        if (useActive) {
          payload.expire = Math.floor(expiryTime / 1000);
        } else {
          payload.on_hold_expire_duration = onHoldDurationSec;
        }
      }
      if (note && !opts?.omitNote) {
        payload.note = note;
      }

      return this.requestWithRetry((auth) => ({
        method: 'POST',
        url: `${auth.baseURL}/api/user`,
        headers: auth.headers,
        data: payload,
        timeout: 12000
      }));
    };

    const formatErr = (res: any) => {
      const errorData = res?.data;
      const msg =
        errorData?.detail?.[0]?.msg ||
        (typeof errorData?.detail === 'string' ? errorData.detail : (Array.isArray(errorData?.detail) ? JSON.stringify(errorData.detail) : null)) ||
        errorData?.message ||
        JSON.stringify(errorData);
      return msg ? String(msg) : `کد وضعیت HTTP ${res?.status}`;
    };

    let createdUser: any = null;
    let resolvedBaseUrl = '';
    let lastErrorMsg = '';

    try {
      let attempt = await attemptCreate(cleanEmail);
      let res = attempt.res;
      resolvedBaseUrl = attempt.baseURL;

      let retries = 0;
      while (
        retries < 3 &&
        (res.status === 409 ||
          (res.data && JSON.stringify(res.data).toLowerCase().includes('already exists')) ||
          (res.status === 400 && res.data && JSON.stringify(res.data).toLowerCase().includes('username')))
      ) {
        retries++;
        const uniqueSuffix = `_${Math.floor(100 + Math.random() * 899)}`;
        const basePart = cleanEmail.replace(/_[0-9]+$/, '').slice(0, 30 - uniqueSuffix.length).replace(/_+$/g, '') || 'user';
        cleanEmail = this.sanitizeUsername(`${basePart}${uniqueSuffix}`);
        attempt = await attemptCreate(cleanEmail);
        res = attempt.res;
        resolvedBaseUrl = attempt.baseURL;
      }

      // If non-conflict validation error (e.g., on_hold / expire / note / group_ids mismatch), retry safe fallback payloads
      if (res.status >= 400 && res.status !== 409) {
        console.warn(`[Panel6] Primary POST /api/user failed for ${cleanEmail} (${res.status}): ${formatErr(res)}. Trying fallbacks...`);

        if (durationDays > 0) {
          const activeAttempt = await attemptCreate(cleanEmail, { forceActive: true });
          if (activeAttempt.res.status >= 200 && activeAttempt.res.status < 300 && activeAttempt.res.data) {
            res = activeAttempt.res;
            resolvedBaseUrl = activeAttempt.baseURL;
          } else {
            res = activeAttempt.res;
          }
        }

        if ((res.status >= 400 && res.status !== 409) && availableGroupIds.length > 0) {
          const groupAttempt = await attemptCreate(cleanEmail, {
            forceActive: durationDays > 0,
            groupOverride: [availableGroupIds[0]],
            omitNote: true
          });
          if (groupAttempt.res.status >= 200 && groupAttempt.res.status < 300 && groupAttempt.res.data) {
            res = groupAttempt.res;
            resolvedBaseUrl = groupAttempt.baseURL;
          } else {
            res = groupAttempt.res;
          }
        }
      }

      if (res.status >= 200 && res.status < 300 && res.data) {
        createdUser = res.data;
        if (createdUser.username) {
          cleanEmail = String(createdUser.username);
        }
      } else {
        lastErrorMsg = formatErr(res);
        console.error(`[Panel6] addClient failed for ${cleanEmail} (${res.status}): ${lastErrorMsg}`);
      }
    } catch (e: any) {
      lastErrorMsg = e.message;
      console.error(`[Panel6] addClient exception for ${cleanEmail}:`, e.message);
    }

    if (!createdUser) {
      throw new Error(`خطا در ایجاد سرویس در پنل ۶ (پاسارگاد ۲): ${lastErrorMsg || 'عدم پاسخ معتبر از سرور'}`);
    }

    let rawSub = String(createdUser.subscription_url || '').trim();
    let rawLinks: string[] = Array.isArray(createdUser.links)
      ? createdUser.links.map((l: any) => String(l || '').trim()).filter((l: string) => l.includes('://') && !this.isDummyProxyLine(l))
      : [];

    const tryPopulateFromApiAndSub = async (candidateSubUrl: string) => {
      try {
        const lookup = await this.requestWithRetry((auth) => ({
          method: 'GET',
          url: `${auth.baseURL}/api/user/${encodeURIComponent(cleanEmail)}`,
          headers: auth.headers,
          timeout: 6000
        }));
        if (lookup.res.status === 200 && lookup.res.data) {
          if (!rawSub && lookup.res.data.subscription_url) {
            rawSub = String(lookup.res.data.subscription_url).trim();
            resolvedBaseUrl = lookup.baseURL;
          }
          if (rawLinks.length === 0 && Array.isArray(lookup.res.data.links)) {
            rawLinks = lookup.res.data.links
              .map((l: any) => String(l || '').trim())
              .filter((l: string) => l.includes('://') && !this.isDummyProxyLine(l));
          }
        }
      } catch {}

      if (rawLinks.length === 0) {
        try {
          const linksLookup = await this.requestWithRetry((auth) => ({
            method: 'GET',
            url: `${auth.baseURL}/api/user/${encodeURIComponent(cleanEmail)}/links`,
            headers: auth.headers,
            timeout: 5000
          }));
          if (linksLookup.res.status === 200 && linksLookup.res.data) {
            rawLinks = this.parseProxyLinesFromText(linksLookup.res.data).filter(l => !this.isDummyProxyLine(l));
          }
        } catch {}
      }

      if (rawLinks.length === 0) {
        const urlsToTry = Array.from(new Set([
          this.resolveSubUrl(rawSub, resolvedBaseUrl, undefined, cleanEmail),
          candidateSubUrl
        ].filter(u => Boolean(u && (u.startsWith('http://') || u.startsWith('https://'))))));

        for (const u of urlsToTry) {
          const fetched = await this.fetchSubLinesWithUAs(u, 3500);
          if (fetched.length > 0) {
            rawLinks = fetched;
            break;
          }
        }
      }
    };

    let subUrl = this.resolveSubUrl(rawSub, resolvedBaseUrl, panel.subUrlBase, cleanEmail);
    if (!rawSub || rawLinks.length === 0) {
      await tryPopulateFromApiAndSub(subUrl);
      subUrl = this.resolveSubUrl(rawSub, resolvedBaseUrl, panel.subUrlBase, cleanEmail);
    }

    // Some PasarGuard 2 setups omit configs for on_hold users until status becomes active
    if (rawLinks.length === 0 && (String(createdUser.status || '').toLowerCase() === 'on_hold' || durationDays > 0)) {
      try {
        const activatePayload: Record<string, any> = { status: 'active' };
        if (durationDays > 0) {
          activatePayload.expire = Math.floor(expiryTime / 1000);
        }
        const actRes = await this.requestWithRetry((auth) => ({
          method: 'PUT',
          url: `${auth.baseURL}/api/user/${encodeURIComponent(cleanEmail)}`,
          headers: auth.headers,
          data: activatePayload,
          timeout: 7000
        }));
        if (actRes.res.status >= 200 && actRes.res.status < 300) {
          if (Array.isArray(actRes.res.data?.links)) {
            rawLinks = actRes.res.data.links
              .map((l: any) => String(l || '').trim())
              .filter((l: string) => l.includes('://') && !this.isDummyProxyLine(l));
          }
          if (rawLinks.length === 0) {
            await tryPopulateFromApiAndSub(subUrl);
          }
        }
      } catch {}
    }

    return {
      id: cleanEmail,
      email: cleanEmail,
      username: cleanEmail,
      uuid,
      subId: cleanEmail,
      subUrl,
      inboundIds: matchedGroups,
      groupIds: matchedGroups,
      totalBytes,
      expiryTime,
      limitIp,
      enable: true,
      ...(rawLinks.length > 0 ? { links: rawLinks } : {})
    };
  }

  private mapPasarGuard2User(u: any, baseURL: string, subUrlBase?: string) {
    const username = String(u.username || u.email || u.id || '');
    const usedBytes = Number(u.used_traffic || 0);
    const limitBytes = Number(u.data_limit || 0);

    let expiryTime = 0;
    if (u.expire !== null && u.expire !== undefined && u.expire !== '') {
      if (typeof u.expire === 'number') {
        expiryTime = u.expire < 10000000000 ? u.expire * 1000 : u.expire;
      } else if (/^\d+$/.test(String(u.expire))) {
        const num = Number(u.expire);
        expiryTime = num < 10000000000 ? num * 1000 : num;
      } else {
        const parsed = Date.parse(String(u.expire));
        if (!isNaN(parsed)) expiryTime = parsed;
      }
    } else if (u.status === 'on_hold' && u.on_hold_expire_duration) {
      // Negative milliseconds signals an unstarted on-hold duration to formatters
      expiryTime = -Math.round(Number(u.on_hold_expire_duration) * 1000);
    }

    const status = String(u.status || 'active').toLowerCase();
    const isEnabled = status !== 'disabled' && status !== 'disabled_by_admin' && u.disabled !== true;

    return {
      id: username,
      email: username,
      username,
      subId: username,
      subUrl: this.resolveSubUrl(u.subscription_url || '', baseURL, subUrlBase, username),
      up: 0,
      down: usedBytes,
      totalUsed: usedBytes,
      total: limitBytes,
      expiryTime,
      enable: isEnabled,
      status,
      onlineAt: u.online_at || null,
      groupIds: Array.isArray(u.group_ids) ? u.group_ids : [],
      panel: 'panel6' as const
    };
  }

  public async getClient(username: string) {
    try {
      const panel = this.getEffectivePanelConfig();
      if (!panel.url || panel.enabled === false) return null;
      const cleanName = String(username || '').trim();
      if (!cleanName) return null;

      const { res, baseURL } = await this.requestWithRetry((auth) => ({
        method: 'GET',
        url: `${auth.baseURL}/api/user/${encodeURIComponent(cleanName)}`,
        headers: auth.headers,
        timeout: 8000
      }));

      if (res.status === 200 && res.data && typeof res.data === 'object') {
        return this.mapPasarGuard2User(res.data, baseURL, panel.subUrlBase);
      }
      return null;
    } catch {
      return null;
    }
  }

  public async renewClient(username: string, volumeGb: number, durationDays: number): Promise<void> {
    const cleanName = String(username || '').trim();
    if (!cleanName) throw new Error('نام کاربری سرویس نامعتبر است.');

    const safeVolume = Number(volumeGb) > 0 ? Number(volumeGb) : 10;
    const safeDays = Number(durationDays) > 0 ? Number(durationDays) : 30;
    const totalBytes = Math.round(safeVolume * 1024 * 1024 * 1024);

    // 1. Reset traffic usage first
    const resetAttempt = await this.requestWithRetry((auth) => ({
      method: 'POST',
      url: `${auth.baseURL}/api/user/${encodeURIComponent(cleanName)}/reset`,
      headers: auth.headers,
      timeout: 10000
    }));

    if (resetAttempt.res.status === 404) {
      throw new Error(`سرویس «${cleanName}» در پنل ۶ یافت نشد.`);
    }

    // 2. Ensure enabled in case user was manually disabled
    await this.requestWithRetry((auth) => ({
      method: 'PUT',
      url: `${auth.baseURL}/api/user/${encodeURIComponent(cleanName)}/disabled`,
      headers: auth.headers,
      data: { disabled: false },
      timeout: 8000
    })).catch(() => null);

    // 3. Apply new data_limit, active status & fresh expiry duration from now
    const nowSec = Math.floor(Date.now() / 1000);
    const updatePayload: Record<string, any> = {
      data_limit: totalBytes,
      status: 'active',
      data_limit_reset_strategy: 'no_reset',
      expire: safeDays > 0 ? nowSec + Math.round(safeDays * 86400) : null
    };

    const updateAttempt = await this.requestWithRetry((auth) => ({
      method: 'PUT',
      url: `${auth.baseURL}/api/user/${encodeURIComponent(cleanName)}`,
      headers: auth.headers,
      data: updatePayload,
      timeout: 10000
    }));

    if (updateAttempt.res.status < 200 || updateAttempt.res.status >= 300) {
      const errDetail = updateAttempt.res.data?.detail || updateAttempt.res.data?.message || `کد وضعیت ${updateAttempt.res.status}`;
      throw new Error(`خطا در تمدید سرویس در پنل ۶: ${typeof errDetail === 'string' ? errDetail : JSON.stringify(errDetail)}`);
    }
  }

  public async updateClientEnable(username: string, enable: boolean): Promise<void> {
    const cleanName = String(username || '').trim();
    if (!cleanName) return;

    const { res } = await this.requestWithRetry((auth) => ({
      method: 'PUT',
      url: `${auth.baseURL}/api/user/${encodeURIComponent(cleanName)}/disabled`,
      headers: auth.headers,
      data: { disabled: !enable },
      timeout: 8000
    }));

    if (res.status < 200 || res.status >= 300) {
      const errDetail = res.data?.detail || res.data?.message || `HTTP ${res.status}`;
      console.warn(`[Panel6] updateClientEnable warning for ${cleanName}:`, errDetail);
    }
  }

  public async delClient(username: string): Promise<void> {
    const cleanName = String(username || '').trim();
    if (!cleanName) return;

    const { res } = await this.requestWithRetry((auth) => ({
      method: 'DELETE',
      url: `${auth.baseURL}/api/user/${encodeURIComponent(cleanName)}`,
      headers: auth.headers,
      timeout: 10000
    }));

    if (res.status !== 204 && res.status !== 200 && res.status !== 404) {
      const errDetail = res.data?.detail || res.data?.message || `HTTP ${res.status}`;
      console.warn(`[Panel6] delClient warning for ${cleanName}:`, errDetail);
    }
  }

  public async revokeSub(username: string): Promise<{ subUrl?: string; success: boolean }> {
    const panel = this.getEffectivePanelConfig();
    const cleanName = String(username || '').trim();
    const { res, baseURL } = await this.requestWithRetry((auth) => ({
      method: 'POST',
      url: `${auth.baseURL}/api/user/${encodeURIComponent(cleanName)}/revoke_sub`,
      headers: auth.headers,
      timeout: 10000
    }));
    if (res.status >= 200 && res.status < 300 && res.data) {
      return {
        success: true,
        subUrl: this.resolveSubUrl(res.data.subscription_url || '', baseURL, panel.subUrlBase, cleanName)
      };
    }
    throw new Error(res.data?.detail || res.data?.message || `خطا در تغییر لینک اتصال (کد ${res.status})`);
  }

  public async resetUsage(username: string): Promise<void> {
    const cleanName = String(username || '').trim();
    const { res } = await this.requestWithRetry((auth) => ({
      method: 'POST',
      url: `${auth.baseURL}/api/user/${encodeURIComponent(cleanName)}/reset`,
      headers: auth.headers,
      timeout: 10000
    }));
    if (res.status < 200 || res.status >= 300) {
      throw new Error(res.data?.detail || res.data?.message || `خطا در ریست حجم (کد ${res.status})`);
    }
  }

  public async getAllClientsWithTraffic(): Promise<any[]> {
    const now = Date.now();
    if (this.cachedClients && (now - this.cachedClientsTime < 35000)) {
      return this.cachedClients;
    }
    if (this.inflightClientsPromise) {
      return this.inflightClientsPromise;
    }

    this.inflightClientsPromise = (async () => {
      try {
        const panel = this.getEffectivePanelConfig();
        const urlToUse = String(panel.url || '').trim();
        if (!urlToUse || panel.enabled === false) return [];

        const results: any[] = [];
        const limit = 100;
        let offset = 0;
        let total = 0;
        let pageCount = 0;
        const deadline = Date.now() + 4500;

        do {
          if (Date.now() >= deadline) break;
          const remainingMs = Math.max(1500, Math.min(3500, deadline - Date.now()));
          const { res, baseURL } = await this.requestWithRetry((auth) => ({
            method: 'GET',
            url: `${auth.baseURL}/api/users?offset=${offset}&limit=${limit}`,
            headers: auth.headers,
            timeout: remainingMs
          }));

          if (res.status !== 200 || !res.data || typeof res.data !== 'object') {
            break;
          }

          total = Number(res.data.total || 0);
          const users = Array.isArray(res.data.users)
            ? res.data.users
            : (Array.isArray(res.data) ? res.data : (res.data.items || []));

          if (!Array.isArray(users) || users.length === 0) {
            break;
          }

          for (const u of users) {
            if (!u?.username && !u?.email && !u?.id) continue;
            results.push(this.mapPasarGuard2User(u, baseURL, panel.subUrlBase));
          }

          offset += users.length;
          pageCount++;
          if (users.length < limit) break;
        } while (offset < total && pageCount < 10);

        if (results.length > 0) {
          this.cachedClients = results;
          this.cachedClientsTime = Date.now();
        }
        return results;
      } catch (e: any) {
        console.warn('[Panel6] getAllClientsWithTraffic note:', e.message);
        return this.cachedClients || [];
      } finally {
        this.inflightClientsPromise = null;
      }
    })();

    return this.inflightClientsPromise;
  }

  public async getOnlineUsers(): Promise<{ onlineCount: number; totalUsers: number; users: Panel6OnlineUser[] }> {
    try {
      const [allClients, sysStats] = await Promise.all([
        this.getAllClientsWithTraffic(),
        this.getSystemStats()
      ]);

      const now = Date.now();
      const onlineList: Panel6OnlineUser[] = [];

      for (const cl of allClients) {
        if (cl.onlineAt) {
          const t = Date.parse(String(cl.onlineAt));
          if (!isNaN(t) && now - t < 180000) {
            onlineList.push({
              email: cl.email,
              lastOnline: new Date(t).toLocaleTimeString('fa-IR', { timeZone: 'Asia/Tehran' })
            });
          }
        }
      }

      const totalUsers = typeof sysStats?.total_user === 'number' ? sysStats.total_user : allClients.length;
      const onlineCount =
        typeof sysStats?.online_users === 'number' && sysStats.online_users > onlineList.length
          ? sysStats.online_users
          : onlineList.length;

      return {
        onlineCount,
        totalUsers,
        users: onlineList
      };
    } catch {
      return {
        onlineCount: 0,
        totalUsers: 0,
        users: []
      };
    }
  }
  private isDummyProxyLine(line: string): boolean {
    return /00000000-0000-0000-0000-000000000000@|@127\.0\.0\.1:|@0\.0\.0\.0:|@x\.x\.x\.x:|#no[%20\s]*connection$|#⛔/i.test(String(line || ''));
  }

  private async fetchSubLinesWithUAs(url: string, timeoutMs: number = 3200): Promise<string[]> {
    const cleanUrl = String(url || '').trim();
    if (!cleanUrl || (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://'))) {
      return [];
    }
    for (const ua of ['v2rayNG/1.8.5', 'v2rayN/6.33', 'HiddifyNext/2.0.5', 'Streisand/1.6.1']) {
      try {
        const subRes = await this.client.get(cleanUrl, {
          headers: {
            'User-Agent': ua,
            'Accept': 'text/plain, */*'
          },
          timeout: timeoutMs,
          responseType: 'text',
          validateStatus: () => true
        });
        if (subRes.status >= 200 && subRes.status < 300 && subRes.data) {
          const parsed = this.parseProxyLinesFromText(subRes.data);
          const nonDummy = parsed.filter(l => !this.isDummyProxyLine(l));
          if (nonDummy.length > 0) {
            return nonDummy;
          }
        }
      } catch {}
    }
    return [];
  }

  private parseProxyLinesFromText(rawText: any): string[] {
    if (!rawText) return [];
    if (Array.isArray(rawText)) {
      return rawText
        .map(l => String(l || '').trim())
        .filter(l => /^(vless|vmess|trojan|ss|ssr|hy2|hysteria|hysteria2|tuic|wireguard|socks|http):\/\//i.test(l));
    }
    if (typeof rawText === 'object') {
      if (Array.isArray(rawText.links)) {
        return this.parseProxyLinesFromText(rawText.links);
      }
      if (Array.isArray(rawText.data)) {
        return this.parseProxyLinesFromText(rawText.data);
      }
      return [];
    }
    let body = String(rawText).replace(/^\uFEFF/, '').trim();
    if (!body) return [];

    // Try JSON string containing links array
    if (body.startsWith('{') || body.startsWith('[')) {
      try {
        const parsed = JSON.parse(body);
        const jsonLinks = this.parseProxyLinesFromText(parsed);
        if (jsonLinks.length > 0) return jsonLinks;
      } catch {}
    }

    const schemeRegex = /^(vless|vmess|trojan|ss|ssr|hy2|hysteria|hysteria2|tuic|wireguard|socks|http):\/\//im;
    if (!schemeRegex.test(body)) {
      // Strip header comment lines (e.g. #profile-title:...) and whitespace before base64 decode
      const b64Candidate = body
        .split(/\r?\n/)
        .map(l => l.trim())
        .filter(l => l && !l.startsWith('#') && !l.startsWith('//'))
        .join('');
      if (/^[A-Za-z0-9+/=_-]+$/.test(b64Candidate) && b64Candidate.length >= 16) {
        try {
          const normalizedB64 = b64Candidate.replace(/-/g, '+').replace(/_/g, '/');
          const decoded = Buffer.from(normalizedB64, 'base64').toString('utf8').replace(/^\uFEFF/, '').trim();
          if (schemeRegex.test(decoded)) {
            body = decoded;
          }
        } catch {}
      }
    }

    const lines = body
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(l => /^(vless|vmess|trojan|ss|ssr|hy2|hysteria|hysteria2|tuic|wireguard|socks|http):\/\//i.test(l));
    const nonDummy = lines.filter(l => !this.isDummyProxyLine(l));
    return nonDummy.length > 0 ? nonDummy : lines;
  }

  private async fetchSubLinesWithAuth(url: string, timeoutMs: number = 4000): Promise<string[]> {
    const cleanUrl = String(url || '').trim();
    if (!cleanUrl || (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://'))) {
      return [];
    }
    try {
      const { res } = await this.requestWithRetry((auth) => ({
        method: 'GET',
        url: cleanUrl,
        headers: {
          ...auth.headers,
          'Accept': 'text/plain, */*'
        },
        timeout: timeoutMs,
        responseType: 'text',
        validateStatus: () => true
      }));
      if (res.status >= 200 && res.status < 300 && res.data) {
        const parsed = this.parseProxyLinesFromText(res.data);
        const nonDummy = parsed.filter(l => !this.isDummyProxyLine(l));
        if (nonDummy.length > 0) return nonDummy;
      }
    } catch {}
    return this.fetchSubLinesWithUAs(cleanUrl, timeoutMs);
  }

  public async getDirectConfigs(usernameOrSubUrl: string, subUrlHint?: string, cachedLinks?: string[]): Promise<string[]> {
    const panel = this.getEffectivePanelConfig();
    const directCandidates: string[] = [];
    const fallbackCandidates: string[] = [];
    const pushUnique = (list: string[], u?: string) => {
      const clean = String(u || '').trim();
      if (clean && (clean.startsWith('http://') || clean.startsWith('https://')) && !directCandidates.includes(clean) && !fallbackCandidates.includes(clean)) {
        list.push(clean);
      }
    };

    const rawArg = String(usernameOrSubUrl || '').trim();
    const hintUrl = String(subUrlHint || '').trim();
    pushUnique(fallbackCandidates, hintUrl);
    if (rawArg && (rawArg.startsWith('http://') || rawArg.startsWith('https://'))) {
      pushUnique(fallbackCandidates, rawArg);
    }

    const username = (rawArg && !rawArg.startsWith('http://') && !rawArg.startsWith('https://')) ? rawArg : '';

    // 1. Try PasarGuard 2 Admin API GET /api/user/{username}
    if (username && panel.url && panel.enabled !== false) {
      try {
        const { res, baseURL } = await this.requestWithRetry((auth) => ({
          method: 'GET',
          url: `${auth.baseURL}/api/user/${encodeURIComponent(username)}`,
          headers: auth.headers,
          timeout: 4500
        }));

        if (res.status === 200 && res.data && typeof res.data === 'object') {
          const directLinks = this.parseProxyLinesFromText(res.data.links).filter(l => !this.isDummyProxyLine(l));
          if (directLinks.length > 0) {
            return directLinks;
          }

          if (res.data.subscription_url) {
            // Prioritize direct panel origin subscription URL first so broken/slow custom subUrlBase never starves it
            const directPanelSub = this.resolveSubUrl(res.data.subscription_url, baseURL, undefined, username);
            pushUnique(directCandidates, directPanelSub);
            const resolved = this.resolveSubUrl(res.data.subscription_url, baseURL, panel.subUrlBase, username);
            pushUnique(fallbackCandidates, resolved);
          }
        }
      } catch {}

      // Try /api/user/{username}/links endpoint
      try {
        const { res } = await this.requestWithRetry((auth) => ({
          method: 'GET',
          url: `${auth.baseURL}/api/user/${encodeURIComponent(username)}/links`,
          headers: auth.headers,
          timeout: 3500
        }));
        if (res.status === 200 && res.data) {
          const nonDummy = this.parseProxyLinesFromText(res.data).filter(l => !this.isDummyProxyLine(l));
          if (nonDummy.length > 0) {
            return nonDummy;
          }
        }
      } catch {}

      // Fallback: search users list
      try {
        const allClients = await this.getAllClientsWithTraffic();
        const matched = allClients.find(c =>
          c.username?.toLowerCase() === username.toLowerCase() ||
          c.email?.toLowerCase() === username.toLowerCase() ||
          c.id?.toLowerCase() === username.toLowerCase()
        );
        if (matched && matched.subUrl) {
          pushUnique(fallbackCandidates, matched.subUrl);
        }
      } catch {}
    }

    // 2. Fetch candidate subscription URLs (authenticated admin request first)
    for (const url of [...directCandidates, ...fallbackCandidates]) {
      const fetched = await this.fetchSubLinesWithAuth(url, 4000);
      if (fetched.length > 0) {
        return fetched;
      }
    }

    // 3. Fallback to cached links stored at creation time
    if (Array.isArray(cachedLinks) && cachedLinks.length > 0) {
      const parsedCached = this.parseProxyLinesFromText(cachedLinks).filter(l => !this.isDummyProxyLine(l));
      if (parsedCached.length > 0) return parsedCached;
    }

    return [];
  }
}

export const panel6 = new Panel6Client();
