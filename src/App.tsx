import { useState, useEffect, useRef } from 'react';
import { Save, RefreshCw, Send, Plus, Trash2, BatteryCharging, Settings2, Users as UsersIcon, Box, Download, Upload, Zap, CheckCircle, Percent, X, Edit2, Package, Menu, PanelLeftClose, PanelLeftOpen, ChevronRight, ChevronLeft, Lock } from 'lucide-react';
import { SellerPortalView } from './SellerPortalView';

async function fetchWithRetry(url: string, init?: RequestInit, retries: number = 2): Promise<Response> {
  let lastErr: any;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fetch(url, {
        cache: 'no-store',
        ...init,
      });
    } catch (err: any) {
      lastErr = err;
      const msg = String(err?.message || '');
      const isTransient = err?.name === 'TypeError' || msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('Load failed');
      if (!isTransient || attempt >= retries) break;
      await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  throw lastErr;
}

const PANEL_DEFS = [
  { key: 'sanaei', label: 'پنل سنایی (X-UI)', short: 'سنایی', icon: '🔵', badgeBg: 'bg-blue-100 text-blue-800', activeCard: 'bg-blue-50 border-blue-500 text-blue-900', checkboxText: 'text-blue-600' },
  { key: 'rebecca', label: 'پنل ربکا (Rebecca)', short: 'ربکا', icon: '🟣', badgeBg: 'bg-purple-100 text-purple-800', activeCard: 'bg-purple-50 border-purple-500 text-purple-900', checkboxText: 'text-purple-600' },
  { key: 'mrocean', label: 'مستر اوشن (MR OCEAN)', short: 'مستر اوشن', icon: '🌊', badgeBg: 'bg-cyan-100 text-cyan-800', activeCard: 'bg-cyan-50 border-cyan-500 text-cyan-900', checkboxText: 'text-cyan-600' },
  { key: 'panel4', label: 'پنل ۴ (Panel 4)', short: 'پنل ۴', icon: '🔸', badgeBg: 'bg-amber-100 text-amber-800', activeCard: 'bg-amber-50 border-amber-500 text-amber-900', checkboxText: 'text-amber-600' },
  { key: 'panel5', label: 'پنل ۵ (پاسارگاد)', short: 'پاسارگاد', icon: '🛡️', badgeBg: 'bg-emerald-100 text-emerald-800', activeCard: 'bg-emerald-50 border-emerald-500 text-emerald-900', checkboxText: 'text-emerald-600' },
  { key: 'panel6', label: 'پنل ۶ (پاسارگاد ۲)', short: 'پاسارگاد ۲', icon: '🛡️', badgeBg: 'bg-lime-100 text-lime-800', activeCard: 'bg-lime-50 border-lime-500 text-lime-900', checkboxText: 'text-lime-600' },
] as const;

type PanelKeyType = typeof PANEL_DEFS[number]['key'];

function getActivePanelsFromType(panelType?: string): PanelKeyType[] {
  const raw = String(panelType || '').trim().toLowerCase();
  if (!raw) return ['sanaei'];
  const tokens = new Set(raw.split(/[_\s+,|]+/).filter(Boolean));
  if (tokens.has('xui')) tokens.add('sanaei');
  if (tokens.has('both')) { tokens.add('sanaei'); tokens.add('rebecca'); }
  if (tokens.has('all')) return PANEL_DEFS.map(d => d.key);
  const res = PANEL_DEFS.filter(d => tokens.has(d.key)).map(d => d.key);
  return res.length > 0 ? res : ['sanaei'];
}

function hasPanelToken(panelType: string | undefined, key: PanelKeyType): boolean {
  const raw = String(panelType || '').trim().toLowerCase();
  if (!raw) return key === 'sanaei';
  const tokens = new Set(raw.split(/[_\s+,|]+/).filter(Boolean));
  if (tokens.has('xui')) tokens.add('sanaei');
  if (tokens.has('all')) return true;
  if (tokens.has('both') && (key === 'sanaei' || key === 'rebecca')) return true;
  return tokens.has(key);
}

function buildPanelTypeFromList(keys: PanelKeyType[]): string {
  const ordered = PANEL_DEFS.map(d => d.key).filter(k => keys.includes(k));
  if (ordered.length === 0) return 'sanaei';
  if (ordered.length === PANEL_DEFS.length) return 'all';
  return ordered.join('_');
}

function formatPanelComboLabel(panelType?: string): string {
  const active = getActivePanelsFromType(panelType);
  if (active.length === PANEL_DEFS.length) return '🚀 هر ۶ پنل همزمان';
  return active.map(k => {
    const def = PANEL_DEFS.find(d => d.key === k);
    return def ? `${def.icon} ${def.short}` : k;
  }).join(' + ');
}

export default function App() {
  const [activeTab, setActiveTab] = useState<'settings' | 'products' | 'users' | 'sellers'>('settings');
  const [visitedTabs, setVisitedTabs] = useState<Record<string, boolean>>({ settings: true });
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('sidebar_collapsed');
      if (saved !== null) return saved === 'true';
      return typeof window !== 'undefined' && window.innerWidth < 768;
    } catch {
      return false;
    }
  });

  const isSellerPortalPath = typeof window !== 'undefined' && (
    window.location.pathname.includes('/seller') || 
    window.location.search.includes('id=') || 
    window.location.search.includes('seller=')
  );

  if (isSellerPortalPath) {
    return <SellerPortalView />;
  }

  const switchTab = (tab: 'settings' | 'products' | 'users' | 'sellers') => {
    setActiveTab(tab);
    setVisitedTabs(prev => (prev[tab] ? prev : { ...prev, [tab]: true }));
    if (typeof window !== 'undefined') {
      if (window.innerWidth < 768) {
        setSidebarCollapsed(true);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const toggleSidebar = () => {
    setSidebarCollapsed(prev => {
      const next = !prev;
      try {
        localStorage.setItem('sidebar_collapsed', String(next));
      } catch {}
      return next;
    });
  };

  return (
    <div className="w-full h-full min-h-screen bg-slate-50 flex flex-row" dir="rtl" style={{ fontFamily: "'Tahoma', 'Arial', sans-serif" }}>
      {/* Mobile Backdrop */}
      {!sidebarCollapsed && (
        <div
          className="fixed inset-0 bg-slate-900/50 z-20 md:hidden"
          onClick={toggleSidebar}
        />
      )}

      {/* Sidebar (hidden completely on mobile when collapsed so content uses 100% phone width) */}
      <div 
        className={`bg-slate-900 h-full min-h-screen flex flex-col shadow-xl sticky top-0 transition-all duration-300 ease-in-out z-30 ${
          sidebarCollapsed ? 'max-md:hidden w-14 sm:w-20' : 'w-64 max-md:fixed max-md:inset-y-0 max-md:right-0'
        }`}
      >
        {/* Sidebar Header */}
        <div className="p-3 sm:p-4 border-b border-slate-800 flex items-center justify-between">
          <div className={`flex items-center gap-3 overflow-hidden ${sidebarCollapsed ? 'justify-center w-full' : ''}`}>
            <div className="w-9 h-9 bg-gradient-to-br from-indigo-500 to-indigo-700 rounded-xl flex items-center justify-center text-white font-bold shadow-md shadow-indigo-900/50 flex-shrink-0">
              S
            </div>
            {!sidebarCollapsed && (
              <div className="flex flex-col whitespace-nowrap overflow-hidden">
                <span className="text-white font-bold text-base tracking-tight truncate">مدیریت پنل هوشمند</span>
                <span className="text-xs text-indigo-400 font-medium truncate">مدیریت ۶ پنل (سنایی، ربکا، اوشن، ۴، ۵ و ۶)</span>
              </div>
            )}
          </div>
          {!sidebarCollapsed && (
            <button
              onClick={toggleSidebar}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              title="بستن سایدبار"
            >
              <PanelLeftClose className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Navigation Tabs */}
        <nav className="flex-1 p-2 sm:p-3 space-y-2 overflow-y-auto">
          <TabBtn 
            active={activeTab === 'settings'} 
            onClick={() => switchTab('settings')} 
            icon={<Settings2 className="w-5 h-5 flex-shrink-0"/>}
            collapsed={sidebarCollapsed}
          >
            تنظیمات ربات و سرور
          </TabBtn>
          <TabBtn 
            active={activeTab === 'products'} 
            onClick={() => switchTab('products')} 
            icon={<Box className="w-5 h-5 flex-shrink-0"/>}
            collapsed={sidebarCollapsed}
          >
            لیست محصولات
          </TabBtn>
          <TabBtn 
            active={activeTab === 'users'} 
            onClick={() => switchTab('users')} 
            icon={<UsersIcon className="w-5 h-5 flex-shrink-0"/>}
            collapsed={sidebarCollapsed}
          >
            مشتریان عادی
          </TabBtn>
          <TabBtn 
            active={activeTab === 'sellers'} 
            onClick={() => switchTab('sellers')} 
            icon={<UsersIcon className="w-5 h-5 text-indigo-400 flex-shrink-0"/>}
            collapsed={sidebarCollapsed}
          >
            همکاران و نمایندگان
          </TabBtn>
        </nav>

        {/* Sidebar Footer & Toggle Button */}
        <div className="p-2 sm:p-3 mt-auto border-t border-slate-800 space-y-2">
          {sidebarCollapsed ? (
            <button
              onClick={toggleSidebar}
              className="w-full flex items-center justify-center p-2.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              title="باز کردن سایدبار"
            >
              <PanelLeftOpen className="w-5 h-5" />
            </button>
          ) : (
            <div className="bg-slate-800/80 rounded-xl p-3 border border-slate-700/50">
              <div className="flex justify-between items-center mb-1">
                <span className="text-xs font-medium text-slate-400">وضعیت سامانه</span>
                <span className="flex items-center gap-1.5 text-xs text-emerald-400 font-semibold">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                  آنلاین
                </span>
              </div>
              <p className="text-white text-xs font-mono" dir="ltr">Sanaei + Rebecca v3.0</p>
            </div>
          )}
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-h-screen min-w-0">
        {/* Header */}
        <header className="bg-white h-14 sm:h-16 border-b border-slate-200 px-3 sm:px-6 flex flex-shrink-0 items-center justify-between sticky top-0 z-20 w-full shadow-sm">
          <div className="flex items-center gap-2.5 sm:gap-4 min-w-0">
            <button
              onClick={toggleSidebar}
              className="p-2 rounded-xl text-slate-600 hover:text-indigo-600 hover:bg-slate-100 active:scale-95 transition-all flex-shrink-0"
              title={sidebarCollapsed ? "باز کردن سایدبار" : "بستن سایدبار"}
            >
              {sidebarCollapsed ? <Menu className="w-5 h-5" /> : <PanelLeftClose className="w-5 h-5" />}
            </button>
            <h2 className="text-slate-800 font-bold text-sm sm:text-lg md:text-xl truncate">
              {activeTab === 'settings' ? 'تنظیمات ربات و پنل‌ها' : activeTab === 'products' ? 'مدیریت محصولات و پکیج‌ها' : activeTab === 'users' ? 'مشتریان عادی' : 'همکاران و نمایندگان'}
            </h2>
          </div>

          <div className="flex items-center gap-2 sm:gap-4 flex-shrink-0">
            <div className="flex items-center gap-2.5 sm:gap-3">
              <div className="text-left hidden sm:block" dir="ltr">
                <p className="text-sm font-semibold text-slate-800">مدیریت کل</p>
                <p className="text-xs text-slate-500">Super Admin</p>
              </div>
              <div className="w-9 h-9 sm:w-10 sm:h-10 bg-indigo-50 rounded-xl border border-indigo-200 flex items-center justify-center font-bold text-indigo-600 shadow-sm text-sm">
                A
              </div>
            </div>
          </div>
        </header>

        <main className="p-2.5 sm:p-5 md:p-8 pb-24 md:pb-8 flex flex-col gap-4 sm:gap-6 flex-1 w-full" dir="ltr">
          {visitedTabs.settings && (
            <div className={activeTab === 'settings' ? 'block' : 'hidden'}>
              <SettingsView isActive={activeTab === 'settings'} />
            </div>
          )}
          {visitedTabs.products && (
            <div className={activeTab === 'products' ? 'block' : 'hidden'}>
              <ProductsView isActive={activeTab === 'products'} />
            </div>
          )}
          {visitedTabs.users && (
            <div className={activeTab === 'users' ? 'block' : 'hidden'}>
              <UsersView isActive={activeTab === 'users'} />
            </div>
          )}
          {visitedTabs.sellers && (
            <div className={activeTab === 'sellers' ? 'block' : 'hidden'}>
              <SellersView isActive={activeTab === 'sellers'} />
            </div>
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 px-1.5 pt-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))] shadow-[0_-4px_20px_rgba(15,23,42,0.08)]"
        dir="rtl"
      >
        <div className="grid grid-cols-4 gap-1">
          {[
            { key: 'settings' as const, label: 'تنظیمات', icon: <Settings2 className="w-5 h-5" /> },
            { key: 'products' as const, label: 'محصولات', icon: <Box className="w-5 h-5" /> },
            { key: 'users' as const, label: 'مشتریان', icon: <UsersIcon className="w-5 h-5" /> },
            { key: 'sellers' as const, label: 'همکاران', icon: <Package className="w-5 h-5" /> }
          ].map(item => {
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => switchTab(item.key)}
                className={`flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[11px] font-bold transition-all active:scale-95 ${
                  active
                    ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-600/30'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

function TabBtn({ active, onClick, children, icon, collapsed }: any) {
  return (
    <button 
      onClick={onClick}
      title={collapsed ? children : undefined}
      className={`w-full flex items-center gap-3 p-3 rounded-xl transition-all text-sm font-medium ${
        collapsed ? 'justify-center px-2' : 'justify-start'
      } ${
        active 
          ? 'bg-gradient-to-r from-indigo-600 to-indigo-700 text-white shadow-md shadow-indigo-900/30 font-semibold' 
          : 'text-slate-400 hover:text-white hover:bg-slate-800/70'
      }`}
    >
      {icon}
      {!collapsed && <span className="truncate">{children}</span>}
    </button>
  );
}

function SettingsView({ isActive = true }: { isActive?: boolean }) {
  const [state, setState] = useState<any>(null);
  const [loadError, setLoadError] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const settingsMountedRef = useRef(false);
  const settingsTopRef = useRef<HTMLDivElement>(null);
  const ftOptFormRef = useRef<HTMLDivElement>(null);
  const [activeSection, setActiveSection] = useState<'sanaei' | 'rebecca' | 'mrocean' | 'panel4' | 'panel5' | 'panel6' | 'general' | 'coupons' | 'backups'>('sanaei');
  const goSection = (sec: 'sanaei' | 'rebecca' | 'mrocean' | 'panel4' | 'panel5' | 'panel6' | 'general' | 'coupons' | 'backups') => {
    setActiveSection(sec);
    requestAnimationFrame(() => {
      if (settingsTopRef.current) {
        settingsTopRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  };
  const [inbounds, setInbounds] = useState<any[]>([]);
  const [rebeccaInbounds, setRebeccaInbounds] = useState<any[]>([]);
  const [rebeccaTesting, setRebeccaTesting] = useState(false);
  const [rebeccaSaving, setRebeccaSaving] = useState(false);
  const [mroceanTesting, setMroceanTesting] = useState(false);
  const [mroceanSaving, setMroceanSaving] = useState(false);
  const [mroceanDashboard, setMroceanDashboard] = useState<any>(null);
  const [mroceanLoadingDash, setMroceanLoadingDash] = useState(false);

  const [panel4Testing, setPanel4Testing] = useState(false);
  const [panel4Saving, setPanel4Saving] = useState(false);
  const [panel4Inbounds, setPanel4Inbounds] = useState<any[]>([]);
  const [panel4LoadingInbounds, setPanel4LoadingInbounds] = useState(false);
  const [panel4TestResult, setPanel4TestResult] = useState<any>(null);
  const [panel4Preview, setPanel4Preview] = useState<any>(null);
  const [panel4ActionBusy, setPanel4ActionBusy] = useState(false);
  const [panel4BulkDays, setPanel4BulkDays] = useState('5');
  const [panel4IncludeExpired, setPanel4IncludeExpired] = useState(false);
  const [panel4IncludeOnHold, setPanel4IncludeOnHold] = useState(false);
  const [panel4BulkGb, setPanel4BulkGb] = useState('5');
  const [panel4IncludeLimited, setPanel4IncludeLimited] = useState(false);
  const [panel4BulkServiceId, setPanel4BulkServiceId] = useState('4');
  const [panel4BulkTargetServiceId, setPanel4BulkTargetServiceId] = useState('');
  const [panel4BulkMsg, setPanel4BulkMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [panel5Testing, setPanel5Testing] = useState(false);
  const [panel5Saving, setPanel5Saving] = useState(false);
  const [panel5Inbounds, setPanel5Inbounds] = useState<any[]>([]);
  const [panel5LoadingInbounds, setPanel5LoadingInbounds] = useState(false);
  const [panel5TestResult, setPanel5TestResult] = useState<any>(null);
  const [panel5Info, setPanel5Info] = useState<any>(null);
  const [panel5LoadingInfo, setPanel5LoadingInfo] = useState(false);

  const [panel6Testing, setPanel6Testing] = useState(false);
  const [panel6Saving, setPanel6Saving] = useState(false);
  const [panel6Inbounds, setPanel6Inbounds] = useState<any[]>([]);
  const [panel6LoadingInbounds, setPanel6LoadingInbounds] = useState(false);
  const [panel6TestResult, setPanel6TestResult] = useState<any>(null);
  const [panel6Info, setPanel6Info] = useState<any>(null);
  const [panel6LoadingInfo, setPanel6LoadingInfo] = useState(false);
  const [adminIdsStr, setAdminIdsStr] = useState('');

  const [backupPassword, setBackupPassword] = useState('');
  const [restorePassword, setRestorePassword] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [actionLoading, setActionLoading] = useState(false);

  const [localBackups, setLocalBackups] = useState<any[]>([]);

  const [newCouponCode, setNewCouponCode] = useState('');
  const [newCouponPercent, setNewCouponPercent] = useState(20);
  const [newCouponType, setNewCouponType] = useState<'discount' | 'gift'>('discount');
  const [newCouponGiftAmount, setNewCouponGiftAmount] = useState('');
  const [newCouponMaxUsage, setNewCouponMaxUsage] = useState('');
  const [newCouponMaxUsagePerUser, setNewCouponMaxUsagePerUser] = useState('');
  const [newCouponExpirationDays, setNewCouponExpirationDays] = useState('');

  
  const [newFjId, setNewFjId] = useState('');
  const [newFjName, setNewFjName] = useState('');
  const [newFjUrl, setNewFjUrl] = useState('');

  // Multi-panel & Category/Group Free Test Options builder state
  const [editingFtOptId, setEditingFtOptId] = useState<string | null>(null);
  const [ftOptName, setFtOptName] = useState('');
  const [ftOptCategoryId, setFtOptCategoryId] = useState('');
  const [ftOptPanels, setFtOptPanels] = useState<string[]>(['sanaei']);
  const [ftOptVolGb, setFtOptVolGb] = useState('1');
  const [ftOptDays, setFtOptDays] = useState('1');
  const [ftOptSanaeiIds, setFtOptSanaeiIds] = useState('');
  const [ftOptRebeccaTags, setFtOptRebeccaTags] = useState('');
  const [ftOptPanel4Ids, setFtOptPanel4Ids] = useState('');
  const [ftOptPanel5Ids, setFtOptPanel5Ids] = useState('');
  const [ftOptPanel6Ids, setFtOptPanel6Ids] = useState('');

  const parsePanelTokensClient = (panelType?: string): string[] => {
    const raw = String(panelType || 'sanaei').trim().toLowerCase();
    const tokens = new Set(raw.split(/[_\s+,|]+/).filter(Boolean));
    if (tokens.has('xui')) tokens.add('sanaei');
    const out: string[] = [];
    if (tokens.has('sanaei') || tokens.has('both') || tokens.has('all')) out.push('sanaei');
    if (tokens.has('rebecca') || tokens.has('both') || tokens.has('all')) out.push('rebecca');
    if (tokens.has('mrocean') || tokens.has('all')) out.push('mrocean');
    if (tokens.has('panel4') || tokens.has('all')) out.push('panel4');
    if (tokens.has('panel5') || tokens.has('all')) out.push('panel5');
    if (tokens.has('panel6') || tokens.has('all')) out.push('panel6');
    return out.length > 0 ? out : ['sanaei'];
  };

  const buildPanelTypeClient = (panels: string[]): string => {
    const order = ['sanaei', 'rebecca', 'mrocean', 'panel4', 'panel5', 'panel6'];
    const unique = order.filter(p => panels.includes(p));
    if (unique.length === 0) return 'sanaei';
    if (unique.length === 6) return 'all';
    return unique.join('_');
  };

  const formatPanelTypeFaClient = (panelType?: string): string => {
    const labels: Record<string, string> = {
      sanaei: '🔵 سنایی',
      rebecca: '🟣 ربکا',
      mrocean: '🌊 مستر اوشن',
      panel4: '🔸 پنل ۴',
      panel5: '🛡️ پاسارگاد (پنل ۵)',
      panel6: '🛡️ پاسارگاد ۲ (پنل ۶)'
    };
    const panels = parsePanelTokensClient(panelType);
    return panels.map(p => labels[p] || p).join(' + ');
  };

  const persistFreeTestOptions = async (updatedOptions: any[]) => {
    const prevOptions = state?.freeTestOptions;
    setState((prev: any) => ({ ...prev, freeTestOptions: updatedOptions }));
    try {
      const res = await fetch('/api/update-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ freeTestOptions: updatedOptions })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setState((prev: any) => ({ ...prev, freeTestOptions: prevOptions }));
        alert('❌ خطا در ذخیره پلن‌های تست: ' + (data?.message || `کد ${res.status}`));
      }
    } catch (e: any) {
      setState((prev: any) => ({ ...prev, freeTestOptions: prevOptions }));
      console.error('Failed to persist freeTestOptions:', e);
      alert('❌ خطا در ارتباط با سرور هنگام ذخیره پلن‌های تست.');
    }
  };

  const resetFtOptForm = () => {
    setEditingFtOptId(null);
    setFtOptName('');
    setFtOptCategoryId('');
    setFtOptPanels(['sanaei']);
    setFtOptVolGb(String(state?.freeTestVolumeGb || 1));
    setFtOptDays(String(state?.freeTestDurationDays || 1));
    setFtOptSanaeiIds('');
    setFtOptRebeccaTags('');
    setFtOptPanel4Ids('');
    setFtOptPanel5Ids('');
    setFtOptPanel6Ids('');
  };

  const handleSaveFreeTestOption = async () => {
    const selectedCat = (state?.categories || []).find((c: any) => String(c.id) === String(ftOptCategoryId));
    const finalName = (ftOptName.trim() || selectedCat?.name || '').trim();
    if (!finalName) {
      alert('لطفاً نام گروه/پلن تست (مثلاً گروه اقتصادی یا VIP) را وارد کنید یا یک دسته‌بندی انتخاب نمایید.');
      return;
    }
    if (ftOptPanels.length === 0) {
      alert('حداقل یک پنل باید برای این پلن تست انتخاب شود.');
      return;
    }
    const vol = Math.max(0.05, Number(ftOptVolGb) || 1);
    const days = Math.max(1, Number(ftOptDays) || 1);
    const parsedSanaei = ftOptSanaeiIds.split(',').map(s => s.trim()).filter(Boolean).map(s => isNaN(Number(s)) ? s : Number(s));
    const parsedRebecca = ftOptRebeccaTags.split(',').map(s => s.trim()).filter(Boolean);
    const parsedP4 = ftOptPanel4Ids.split(',').map(s => s.trim()).filter(Boolean).map(s => isNaN(Number(s)) ? s : Number(s));
    const parsedP5 = ftOptPanel5Ids.split(',').map(s => s.trim()).filter(Boolean).map(s => Number(s)).filter(n => !isNaN(n));
    const parsedP6 = ftOptPanel6Ids.split(',').map(s => s.trim()).filter(Boolean).map(s => Number(s)).filter(n => !isNaN(n));

    const newOpt = {
      id: editingFtOptId || `ft_${Date.now()}`,
      name: finalName,
      categoryId: ftOptCategoryId || undefined,
      panelType: buildPanelTypeClient(ftOptPanels),
      volumeGb: vol,
      durationDays: days,
      inboundIds: parsedSanaei.length > 0 ? parsedSanaei : undefined,
      rebeccaInboundTags: parsedRebecca.length > 0 ? parsedRebecca : undefined,
      panel4InboundIds: parsedP4.length > 0 ? parsedP4 : undefined,
      panel5InboundIds: parsedP5.length > 0 ? parsedP5 : undefined,
      panel6InboundIds: parsedP6.length > 0 ? parsedP6 : undefined,
      enabled: true
    };

    const existing = Array.isArray(state?.freeTestOptions) ? [...state.freeTestOptions] : [];
    const updated = editingFtOptId
      ? existing.map((o: any) => (o.id === editingFtOptId ? { ...o, ...newOpt } : o))
      : [...existing, newOpt];

    await persistFreeTestOptions(updated);
    resetFtOptForm();
  };

  const handleEditFreeTestOption = (opt: any) => {
    setEditingFtOptId(opt.id);
    setFtOptName(opt.name || '');
    setFtOptCategoryId(opt.categoryId || '');
    setFtOptPanels(parsePanelTokensClient(opt.panelType));
    setFtOptVolGb(String(opt.volumeGb || 1));
    setFtOptDays(String(opt.durationDays || 1));
    setFtOptSanaeiIds(Array.isArray(opt.inboundIds) ? opt.inboundIds.join(', ') : '');
    setFtOptRebeccaTags(Array.isArray(opt.rebeccaInboundTags) ? opt.rebeccaInboundTags.join(', ') : '');
    setFtOptPanel4Ids(Array.isArray(opt.panel4InboundIds) ? opt.panel4InboundIds.join(', ') : '');
    setFtOptPanel5Ids(Array.isArray(opt.panel5InboundIds) ? opt.panel5InboundIds.join(', ') : '');
    setFtOptPanel6Ids(Array.isArray(opt.panel6InboundIds) ? opt.panel6InboundIds.join(', ') : '');
    setTimeout(() => {
      ftOptFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 30);
  };

  const handleToggleFreeTestOption = async (optId: string) => {
    const existing = Array.isArray(state?.freeTestOptions) ? state.freeTestOptions : [];
    const updated = existing.map((o: any) => (o.id === optId ? { ...o, enabled: o.enabled === false } : o));
    await persistFreeTestOptions(updated);
  };

  const handleDeleteFreeTestOption = async (optId: string) => {
    if (!confirm('آیا از حذف این پلن تست رایگان مطمئن هستید؟')) return;
    const existing = Array.isArray(state?.freeTestOptions) ? state.freeTestOptions : [];
    const updated = existing.filter((o: any) => o.id !== optId);
    if (editingFtOptId === optId) resetFtOptForm();
    await persistFreeTestOptions(updated);
  };

  const refreshAppState = async () => {
    try {
      const res = await fetch('/api/state?slim=1');
      if (!res.ok) return;
      const data = await res.json();
      setState(data);
      if (data.adminIds) {
        setAdminIdsStr(data.adminIds.join(', '));
      }
      fetchLocalBackups();
    } catch (e) {
      console.error('Error refreshing state:', e);
    }
  };

  const fetchLocalBackups = async () => {
    try {
      const res = await fetch('/api/backup/local-list');
      const data = await res.json();
      if (data.success) {
        setLocalBackups(data.files || []);
      }
    } catch (e) {
      console.error('Error fetching list of local restore points:', e);
    }
  };

  const handleCreateLocalBackup = async () => {
    setActionLoading(true);
    try {
      const res = await fetch('/api/backup/create-local', { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        alert('نقطه بازیابی دستی (Snapshot) با موفقیت روی حافظه سرور ایجاد شد.');
        fetchLocalBackups();
      } else {
        alert('خطا در ایجاد نقطه بازیابی: ' + data.message);
      }
    } catch (e: any) {
      alert('خطا در شبکه: ' + e.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleDownloadEncryptedBackup = async () => {
    if (!backupPassword || backupPassword.trim() === '') {
      alert('لطفاً ابتدا رمز عبور مد نظر برای رمزگذاری فایل بکاپ را وارد کنید.');
      return;
    }
    setActionLoading(true);
    try {
      const res = await fetch('/api/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: backupPassword.trim() })
      });
      const data = await res.json();
      if (data.success && data.payload) {
        const payloadText = typeof data.payload === 'string' ? data.payload : JSON.stringify(data.payload, null, 2);
        const blob = new Blob([payloadText], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `backup_secured_${Date.now()}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      } else {
        alert('خطا در ایجاد بکاپ: ' + (data.message || 'نامشخص'));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + e.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleRestoreBackup = async () => {
    if (!selectedFile) {
      alert('لطفاً ابتدا فایل پشتیبان (.json) را انتخاب کنید.');
      return;
    }
    if (!confirm('⚠️ آیا از بازگردانی کل دیتابیس با این فایل مطمئن هستید؟ تمام اطلاعات فعلی با اطلاعات فایل جایگزین خواهد شد.')) {
      return;
    }
    setActionLoading(true);
    try {
      const fileText = await selectedFile.text();
      let payload: any = fileText;
      try {
        payload = JSON.parse(fileText);
      } catch (e) {
        payload = fileText;
      }
      const res = await fetch('/api/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload, password: restorePassword.trim() })
      });
      const data = await res.json();
      if (data.success) {
        alert('✅ دیتابیس با موفقیت بازگردانی شد.');
        await refreshAppState();
      } else {
        alert('❌ خطا در بازگردانی دیتابیس: ' + data.message);
      }
    } catch (e: any) {
      alert('خطای پردازش فایل یا شبکه: ' + e.message);
    } finally {
      setActionLoading(false);
    }
  };

  const saveAutoBackupSettings = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/update-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          autoBackupIntervalHours: state.autoBackupIntervalHours !== undefined ? Number(state.autoBackupIntervalHours) : 0,
          autoBackupPassword: state.autoBackupPassword || ''
        })
      });
      const data = await res.json();
      if (data.success) {
        alert('✅ تنظیمات بکاپ خودکار تلگرام با موفقیت ذخیره شد.');
      } else {
        alert('خطا در ذخیره تنظیمات: ' + data.message);
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreLocalBackup = async (filename: string) => {
    if (!confirm(`⚠️ هشدار بسیار مهم:\nآیا مطمئن هستید که می‌خواهید کل اطلاعات دیتابیس ربات (مشتری‌ها، نمایندگان، کدهای تخفیف، تراکنش‌ها و...) را به تاریخچه فایل "${filename}" برگردانید؟ تمامی اطلاعات بعد از این تاریخ از بین خواهد رفت.`)) {
      return;
    }
    setActionLoading(true);
    try {
      const res = await fetch('/api/backup/restore-local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename })
      });
      const data = await res.json();
      if (data.success) {
        alert('✅ دیتابیس با موفقیت بازگردانی شد و ربات با اطلاعات قدیمی راه‌اندازی گردید.');
        await refreshAppState();
      } else {
        alert('در بازیابی خطا رخ داد: ' + data.message);
      }
    } catch (e: any) {
      alert('خطای اتصال به سرور: ' + e.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleUnlinkLocalBackup = async (filename: string) => {
    if (!confirm(`آیا از حذف برگشت‌ناپذیر فایل بکاپ "${filename}" مطمئن هستید؟`)) {
      return;
    }
    setActionLoading(true);
    try {
      const res = await fetch(`/api/backup/delete-local/${filename}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.success) {
        fetchLocalBackups();
      } else {
        alert('خطا در حذف بکاپ: ' + data.message);
      }
    } catch (e: any) {
      alert('خطا در شبکه: ' + e.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleAddCoupon = async () => {
    if (!newCouponCode) {
      alert('لطفا کد را وارد کنید.');
      return;
    }
    const code = newCouponCode.trim().toUpperCase();
    
    let percent = 0;
    let giftAmount: number | undefined = undefined;

    if (newCouponType === 'discount') {
      percent = Number(newCouponPercent);
      if (isNaN(percent) || percent <= 0 || percent > 100) {
        alert('درصد تخفیف معتبر نیست (باید بین ۱ تا ۱۰۰ باشد).');
        return;
      }
    } else {
      giftAmount = Number(newCouponGiftAmount);
      if (isNaN(giftAmount) || giftAmount <= 0) {
        alert('مبلغ هدیه معتبر نیست (باید بزرگتر از صفر باشد).');
        return;
      }
    }

    const currentCoupons = state.coupons || [];
    if (currentCoupons.some((c: any) => c.code === code)) {
      alert('این کد قبلاً تعریف شده است.');
      return;
    }

    const newCoupon: any = { 
      code, 
      maxUsage: newCouponMaxUsage ? parseInt(newCouponMaxUsage) : undefined,
      maxUsagePerUser: newCouponMaxUsagePerUser ? parseInt(newCouponMaxUsagePerUser) : undefined,
      expirationDate: newCouponExpirationDays ? new Date(Date.now() + parseInt(newCouponExpirationDays) * 24 * 60 * 60 * 1000).toISOString() : undefined,
      usedCount: 0,
      usedBy: {}
    };

    if (newCouponType === 'discount') {
      newCoupon.discountPercent = percent;
    } else {
      newCoupon.giftAmount = giftAmount;
      newCoupon.discountPercent = 0;
    }

    const updatedCoupons = [...currentCoupons, newCoupon];
    
    setSaving(true);
    try {
      const res = await fetch('/api/update-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          coupons: updatedCoupons
        })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setState((prev: any) => ({ ...prev, coupons: updatedCoupons }));
        setNewCouponCode('');
        setNewCouponGiftAmount('');
        setNewCouponMaxUsage('');
        setNewCouponMaxUsagePerUser('');
        setNewCouponExpirationDays('');
        alert('کد با موفقیت ایجاد شد.');
      } else {
        alert('❌ خطا در ثبت کد تخفیف: ' + (data?.message || `کد ${res.status}`));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + (e?.message || 'ارتباط برقرار نشد'));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCoupon = async (codeToDelete: string) => {
    if (!confirm(`آیا از حذف کد تخفیف ${codeToDelete} مطمئن هستید؟`)) return;
    const currentCoupons = state.coupons || [];
    const updatedCoupons = currentCoupons.filter((c: any) => c.code !== codeToDelete);

    setSaving(true);
    try {
      const res = await fetch('/api/update-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          coupons: updatedCoupons
        })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setState((prev: any) => ({ ...prev, coupons: updatedCoupons }));
        alert('کد تخفیف حذف شد.');
      } else {
        alert('❌ خطا در حذف کد تخفیف: ' + (data?.message || `کد ${res.status}`));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + (e?.message || 'ارتباط برقرار نشد'));
    } finally {
      setSaving(false);
    }
  };

  const handleAddForceJoin = () => {
    if(!newFjId || !newFjName || !newFjUrl) return alert('مشخصات کانال ناقص است');
    const channels = state.forceJoinChannels || [];
    setState({ ...state, forceJoinChannels: [...channels, { id: newFjId, name: newFjName, url: newFjUrl }] });
    setNewFjId(''); setNewFjName(''); setNewFjUrl('');
  };

  const handleDeleteForceJoin = (idx: number) => {
    const channels = state.forceJoinChannels || [];
    setState({ ...state, forceJoinChannels: channels.filter((_:any, i:number) => i !== idx) });
  };

  const loadInitialState = (attempt: number = 0) => {
    setLoadError('');
    fetch('/api/state?slim=1', { cache: 'no-store' })
      .then(async r => {
        if (!r.ok) {
          throw new Error(`HTTP ${r.status}`);
        }
        return r.json();
      })
      .then(data => {
        setState(data);
        if (data.adminIds) {
          setAdminIdsStr(data.adminIds.join(', '));
        }
      })
      .catch(err => {
        console.error('Error loading /api/state:', err);
        if (attempt < 2) {
          setTimeout(() => loadInitialState(attempt + 1), 1500);
          return;
        }
        setLoadError(err?.message || 'خطا در برقراری ارتباط با سرور');
      });
  };

  useEffect(() => {
    loadInitialState(0);

    const prefetchTimer = setTimeout(() => {
      settingsMountedRef.current = true;
      fetchLocalBackups();

      // Prefetch inbounds after lightweight settings state loads so they never compete on proxy/HTTP connections
      fetch('/api/xui-inbounds')
        .then(r => r.json())
        .then(data => {
          if (data.success) {
            setInbounds(data.inbounds || []);
          }
        })
        .catch(e => console.log('Could not prefetch panel inbounds:', e));

      fetch('/api/rebecca-inbounds')
        .then(r => r.json())
        .then(data => {
          if (data && data.success) {
            setRebeccaInbounds(data.inbounds || []);
          }
        })
        .catch(() => {});

      fetch('/api/panel5-inbounds')
        .then(r => r.json())
        .then(data => {
          if (data && data.success) {
            setPanel5Inbounds(data.inbounds || []);
          }
        })
        .catch(() => {});

      fetch('/api/panel6-inbounds')
        .then(r => r.json())
        .then(data => {
          if (data && data.success) {
            setPanel6Inbounds(data.inbounds || []);
          }
        })
        .catch(() => {});
    }, 350);

    return () => clearTimeout(prefetchTimer);
  }, []);

  useEffect(() => {
    if (!isActive || !settingsMountedRef.current) return;
    // Silently keep categories synced with ProductsView without overwriting unsaved form edits
    fetch('/api/state?slim=1', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(fresh => {
        if (fresh && Array.isArray(fresh.categories)) {
          setState((prev: any) => (prev ? { ...prev, categories: fresh.categories } : prev));
        }
      })
      .catch(() => {});
  }, [isActive]);

  if (!state) {
    if (loadError) {
      return (
        <div className="bg-white rounded-2xl border border-red-200 p-8 text-center max-w-md mx-auto my-8 shadow-sm" dir="rtl">
          <p className="text-red-600 font-bold mb-2">❌ خطا در بارگذاری اطلاعات پنل ({loadError})</p>
          <p className="text-slate-500 text-sm mb-3">لطفاً اتصال سرور یا وضعیت سرویس را بررسی کرده و دوباره تلاش کنید.</p>
          {loadError.includes('503') && (
            <p className="text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs leading-relaxed mb-4">
              نکته: خطای <b>HTTP 503</b> معمولاً به دلیل <b>روشن بودن فیلترشکن/پروکسی سیستم (مانند V2RayN)</b> یا <b>متوقف بودن سرویس روی سرور</b> رخ می‌دهد. یک‌بار بدون فیلترشکن تست کنید یا در سرور دستور <code dir="ltr" className="font-mono bg-amber-100 px-1 rounded">pm2 status sanaei-bot</code> را بررسی نمایید.
            </p>
          )}
          <button
            onClick={() => loadInitialState(0)}
            className="px-4 py-2 bg-indigo-600 text-white rounded-xl text-sm font-medium hover:bg-indigo-700"
          >
            تلاش مجدد
          </button>
        </div>
      );
    }
    return <div className="text-center p-8 text-slate-600">در حال بارگذاری پنل مدیریت...</div>;
  }

  const saveGeneral = async () => {
    setSaving(true);
    try {
      // Parse comma-separated IDs to array of numbers
      const parsedAdminIds = adminIdsStr
        .split(',')
        .map(s => s.trim())
        .filter(s => s !== '')
        .map(s => parseInt(s))
        .filter(id => !isNaN(id));

      const res = await fetch('/api/update-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          botToken: state.botToken,
          freeTestVolumeGb: Number(state.freeTestVolumeGb),
          freeTestDurationDays: Number(state.freeTestDurationDays),
          freeTestEnabled: state.freeTestEnabled !== false,
          freeTestPanel: state.freeTestPanel || 'sanaei',
          freeTestInboundId: state.freeTestInboundId ? Number(state.freeTestInboundId) : undefined,
          freeTestInboundIds: state.freeTestInboundIds || [],
          freeTestRebeccaInbounds: state.freeTestRebeccaTags || state.freeTestRebeccaInbounds || [],
          freeTestRebeccaTags: state.freeTestRebeccaTags || state.freeTestRebeccaInbounds || [],
          freeTestPanel4InboundIds: state.freeTestPanel4InboundIds || [],
          freeTestPanel5InboundIds: state.freeTestPanel5InboundIds || [],
          freeTestPanel6InboundIds: state.freeTestPanel6InboundIds || [],
          freeTestOptions: Array.isArray(state.freeTestOptions) ? state.freeTestOptions : [],
          freeTestUseProductCategories: state.freeTestUseProductCategories !== false,
          freeTestSplitPanels: Boolean(state.freeTestSplitPanels),
          freeTestMaxPerUser: state.freeTestMaxPerUser !== undefined ? Number(state.freeTestMaxPerUser) : 1,
          freeTestDefaultSellerQuota: state.freeTestDefaultSellerQuota !== undefined ? Number(state.freeTestDefaultSellerQuota) : 0,
          supportUsername: state.supportUsername,
          referralRewardToman: Number(state.referralRewardToman) || 0,
          cardNumber: state.cardNumber,
          cardHolder: state.cardHolder,
          adminIds: parsedAdminIds,
          coupons: state.coupons || [],
          autoBackupIntervalHours: state.autoBackupIntervalHours !== undefined ? Number(state.autoBackupIntervalHours) : 0,
          autoBackupPassword: state.autoBackupPassword || '',
          forceJoinEnabled: state.forceJoinEnabled || false,
          forceJoinChannels: state.forceJoinChannels || [],
          portalDomain: state.portalDomain || '',
          unifiedSubDomain: state.unifiedSubDomain || '',
          customVolumePricePerGb: state.customVolumePricePerGb !== undefined ? Number(state.customVolumePricePerGb) : 3000,
          customVolumeMinGb: state.customVolumeMinGb !== undefined ? Number(state.customVolumeMinGb) : 1,
          customVolumeDefaultDays: state.customVolumeDefaultDays !== undefined ? Number(state.customVolumeDefaultDays) : 30,
          customVolumePanelType: state.customVolumePanelType || 'mrocean',
          customVolumeEnabled: state.customVolumeEnabled !== false,
          customVolumePanelSettings: state.customVolumePanelSettings || undefined
        })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setState((prevState: any) => ({
          ...prevState,
          adminIds: parsedAdminIds
        }));
        alert(
          data.botRestarted
            ? '✅ تنظیمات عمومی ذخیره شد و ربات با توکن جدید راه‌اندازی گردید.'
            : '✅ تنظیمات عمومی با موفقیت ذخیره شد.'
        );
      } else {
        alert('❌ خطا در ذخیره تنظیمات عمومی: ' + (data?.message || `کد ${res.status}`));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + (e?.message || 'ارتباط با سرور برقرار نشد.'));
    } finally {
      setSaving(false);
    }
  };

  const savePanel = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/update-panel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state.panel)
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        alert('✅ اطلاعات پنل سنایی ذخیره شد.');
      } else {
        alert('❌ خطا در ذخیره پنل سنایی: ' + (data?.message || `کد ${res.status}`));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + (e?.message || 'ارتباط با سرور برقرار نشد.'));
    } finally {
      setSaving(false);
    }
  };

  const saveRebeccaPanel = async () => {
    setRebeccaSaving(true);
    try {
      const res = await fetch('/api/update-rebecca-panel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state.rebeccaPanel || {})
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        alert('✅ تنظیمات و اطلاعات اتصال پنل ربکا ذخیره شد.');
        const stateRes = await fetch('/api/state?slim=1', { cache: 'no-store' });
        if (stateRes.ok) {
          const updatedState = await stateRes.json().catch(() => null);
          if (updatedState && typeof updatedState === 'object' && updatedState.panel) {
            setState(updatedState);
          }
        }
      } else {
        alert('❌ خطا در ذخیره پنل ربکا: ' + (data?.message || `کد ${res.status}`));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + e.message);
    } finally {
      setRebeccaSaving(false);
    }
  };

  const loadInbounds = async () => {
    try {
      const res = await fetch('/api/xui-inbounds');
      const data = await res.json();
      if (data.success) {
        setInbounds(data.inbounds);
        alert(`✅ تعداد ${data.inbounds.length} اینباند از پنل سنایی با موفقیت دریافت شد.`);
      } else {
        alert('خطا در دریافت لیست اینباندها: ' + data.message);
      }
    } catch(e: any) {
      alert('خطا در ارتباط با پنل. مشخصات، آدرس و یا پورت و فایروال را بررسی کنید.');
    }
  };

  const loadRebeccaInbounds = async () => {
    try {
      const res = await fetch('/api/rebecca-inbounds');
      const data = await res.json();
      if (data.success) {
        setRebeccaInbounds(data.inbounds || []);
        alert(`✅ تعداد ${data.inbounds?.length || 0} پروتکل/اینباند از پنل ربکا دریافت شد.`);
      } else {
        alert('خطا در دریافت پروتکل‌های ربکا: ' + data.message);
      }
    } catch (e: any) {
      alert('خطا در ارتباط با پنل ربکا. آدرس و مشخصات ورود را بررسی کنید.');
    }
  };

  const testConnection = async () => {
    try {
      const res = await fetch('/api/test-panel-connection', { 
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state.panel)
      });
      const data = await res.json();
      if (data.success) {
        alert('✅ ' + data.message);
        loadInbounds();
      } else {
        alert('❌ خطا: ' + data.message);
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + e.message);
    }
  };

  const testRebeccaConnection = async () => {
    setRebeccaTesting(true);
    try {
      const res = await fetch('/api/test-rebecca-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state.rebeccaPanel || {})
      });
      const data = await res.json();
      if (data.success) {
        alert('✅ ' + data.message);
        loadRebeccaInbounds();
      } else {
        alert('❌ خطا در اتصال به ربکا: ' + data.message);
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + e.message);
    } finally {
      setRebeccaTesting(false);
    }
  };

  const saveMrOceanPanel = async () => {
    setMroceanSaving(true);
    try {
      const res = await fetch('/api/update-mrocean-panel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state.mroceanPanel || {})
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        alert('✅ تنظیمات پنل نمایندگی مستر اوشن با موفقیت ذخیره شد.');
        const stateRes = await fetch('/api/state?slim=1', { cache: 'no-store' });
        if (stateRes.ok) {
          const updatedState = await stateRes.json().catch(() => null);
          if (updatedState && typeof updatedState === 'object' && updatedState.panel) {
            setState(updatedState);
          }
        }
      } else {
        alert('❌ خطا در ذخیره پنل مستر اوشن: ' + (data?.message || `کد ${res.status}`));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + e.message);
    } finally {
      setMroceanSaving(false);
    }
  };

  const testMrOceanConnection = async () => {
    setMroceanTesting(true);
    try {
      const res = await fetch('/api/test-mrocean-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state.mroceanPanel || {})
      });
      const data = await res.json();
      if (data.success) {
        alert(data.message);
        loadMrOceanDashboard();
      } else {
        alert('❌ خطا: ' + data.message);
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + e.message);
    } finally {
      setMroceanTesting(false);
    }
  };

  const loadMrOceanDashboard = async () => {
    setMroceanLoadingDash(true);
    try {
      const res = await fetch('/api/mrocean-dashboard');
      const data = await res.json();
      if (data.success) {
        setMroceanDashboard(data.dashboard);
      } else {
        console.log('MrOcean dashboard fetch info:', data.message);
      }
    } catch (e) {
      console.error('Error fetching Mr Ocean dashboard:', e);
    } finally {
      setMroceanLoadingDash(false);
    }
  };

  const savePanel4Settings = async () => {
    setPanel4Saving(true);
    try {
      const res = await fetch('/api/update-panel4', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state.panel4 || {})
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        alert('✅ تنظیمات پنل ۴ با موفقیت ذخیره شد.');
        const stateRes = await fetch('/api/state?slim=1', { cache: 'no-store' });
        if (stateRes.ok) {
          const updatedState = await stateRes.json().catch(() => null);
          if (updatedState && typeof updatedState === 'object' && updatedState.panel) {
            setState(updatedState);
          }
        }
      } else {
        alert('❌ خطا در ذخیره پنل ۴: ' + (data?.message || `کد ${res.status}`));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + e.message);
    } finally {
      setPanel4Saving(false);
    }
  };

  const testPanel4Connection = async () => {
    setPanel4Testing(true);
    setPanel4TestResult(null);
    try {
      const res = await fetch('/api/test-panel4-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state.panel4 || {})
      });
      const data = await res.json();
      setPanel4TestResult(data);
      if (data.success) {
        if (data.inbounds) setPanel4Inbounds(data.inbounds);
        loadPanel4Inbounds();
      }
    } catch (e: any) {
      setPanel4TestResult({ success: false, message: 'خطای شبکه: ' + e.message });
    } finally {
      setPanel4Testing(false);
    }
  };

  const loadPanel4Inbounds = async () => {
    setPanel4LoadingInbounds(true);
    try {
      const res = await fetch('/api/panel4-inbounds');
      const data = await res.json();
      if (data.success) {
        setPanel4Inbounds(data.inbounds || []);
        if (!panel4TestResult) {
          setPanel4TestResult(data);
        }
      } else {
        console.log('Panel 4 inbounds fetch info:', data.message);
      }
    } catch (e) {
      console.error('Error fetching Panel 4 inbounds:', e);
    } finally {
      setPanel4LoadingInbounds(false);
    }
  };

  const loadPanel4ActionsPreview = async () => {
    setPanel4ActionBusy(true);
    setPanel4BulkMsg(null);
    try {
      const res = await fetch('/api/panel4-actions/preview');
      const data = await res.json();
      if (data.success) {
        setPanel4Preview(data.preview);
      } else {
        setPanel4BulkMsg({ ok: false, text: data.message || 'خطا در دریافت پیش‌نمایش اشتراک‌ها' });
      }
    } catch (e: any) {
      setPanel4BulkMsg({ ok: false, text: e.message || 'خطای شبکه' });
    } finally {
      setPanel4ActionBusy(false);
    }
  };

  const handlePanel4BulkExpire = async (action: 'add' | 'subtract') => {
    const days = parseInt(panel4BulkDays);
    if (isNaN(days) || days <= 0) {
      setPanel4BulkMsg({ ok: false, text: 'لطفاً تعداد روز معتبر (عدد بزرگتر از صفر) وارد نمایید.' });
      return;
    }
    setPanel4ActionBusy(true);
    setPanel4BulkMsg(null);
    try {
      const res = await fetch('/api/panel4-actions/expire', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          days,
          action,
          includeExpired: panel4IncludeExpired,
          includeOnHold: panel4IncludeOnHold
        })
      });
      const data = await res.json();
      if (data.success) {
        setPanel4BulkMsg({
          ok: true,
          text: `عملیات زمانی با موفقیت انجام شد (${data.affected ?? 0} اشتراک تغییر کرد) — ${data.message || ''}`
        });
        loadPanel4ActionsPreview();
      } else {
        setPanel4BulkMsg({ ok: false, text: data.message || 'خطا در اجرای عملیات زمانی' });
      }
    } catch (e: any) {
      setPanel4BulkMsg({ ok: false, text: e.message || 'خطای شبکه' });
    } finally {
      setPanel4ActionBusy(false);
    }
  };

  const handlePanel4BulkUsage = async (action: 'add' | 'subtract') => {
    const gb = parseInt(panel4BulkGb);
    if (isNaN(gb) || gb <= 0) {
      setPanel4BulkMsg({ ok: false, text: 'لطفاً مقدار گیگابایت معتبر (عدد بزرگتر از صفر) وارد نمایید.' });
      return;
    }
    setPanel4ActionBusy(true);
    setPanel4BulkMsg(null);
    try {
      const res = await fetch('/api/panel4-actions/usage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gb,
          action,
          includeLimited: panel4IncludeLimited
        })
      });
      const data = await res.json();
      if (data.success) {
        setPanel4BulkMsg({
          ok: true,
          text: `عملیات حجمی با موفقیت انجام شد (${data.affected ?? 0} اشتراک تغییر کرد) — ${data.message || ''}`
        });
        loadPanel4ActionsPreview();
      } else {
        setPanel4BulkMsg({ ok: false, text: data.message || 'خطا در اجرای عملیات حجمی' });
      }
    } catch (e: any) {
      setPanel4BulkMsg({ ok: false, text: e.message || 'خطای شبکه' });
    } finally {
      setPanel4ActionBusy(false);
    }
  };

  const handlePanel4BulkService = async (action: 'add' | 'remove' | 'migrate') => {
    const serviceId = parseInt(panel4BulkServiceId);
    const targetId = panel4BulkTargetServiceId ? parseInt(panel4BulkTargetServiceId) : undefined;
    if (isNaN(serviceId) || serviceId <= 0) {
      setPanel4BulkMsg({ ok: false, text: 'لطفاً شناسه سرویس معتبر وارد نمایید.' });
      return;
    }
    if (action === 'migrate' && (!targetId || isNaN(targetId) || targetId <= 0)) {
      setPanel4BulkMsg({ ok: false, text: 'برای انتقال سرویس، شناسه سرویس مقصد (Target Service ID) الزامی است.' });
      return;
    }
    setPanel4ActionBusy(true);
    setPanel4BulkMsg(null);
    try {
      const res = await fetch('/api/panel4-actions/service', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serviceId, action, targetId })
      });
      const data = await res.json();
      if (data.success) {
        setPanel4BulkMsg({
          ok: true,
          text: `عملیات سرویس همگانی انجام شد (${data.affected ?? 0} اشتراک تغییر کرد) — ${data.message || ''}`
        });
        loadPanel4ActionsPreview();
      } else {
        setPanel4BulkMsg({ ok: false, text: data.message || 'خطا در عملیات سرویس همگانی' });
      }
    } catch (e: any) {
      setPanel4BulkMsg({ ok: false, text: e.message || 'خطای شبکه' });
    } finally {
      setPanel4ActionBusy(false);
    }
  };

  const fetchPanel5JsonWithRetry = async (url: string, options?: RequestInit, retries: number = 2) => {
    let lastError: any = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await fetch(url, { cache: 'no-store', ...options });
        if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < retries) {
          await fetch('/api/health', { cache: 'no-store' }).catch(() => {});
          await new Promise(r => setTimeout(r, 700));
          continue;
        }
        const rawText = await res.text();
        let data: any = null;
        try {
          data = rawText ? JSON.parse(rawText) : null;
        } catch {
          data = null;
        }
        return { res, data, rawText };
      } catch (err: any) {
        lastError = err;
        if (attempt < retries) {
          await fetch('/api/health', { cache: 'no-store' }).catch(() => {});
          await new Promise(r => setTimeout(r, 700));
          continue;
        }
      }
    }
    throw lastError || new Error('ارتباط با سرور برقرار نشد');
  };

  const savePanel5Settings = async () => {
    setPanel5Saving(true);
    try {
      const { res, data } = await fetchPanel5JsonWithRetry('/api/update-panel5', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state.panel5 || {})
      });
      if (res.ok && data?.success) {
        alert('✅ تنظیمات پنل ۵ (پاسارگاد) با موفقیت ذخیره شد.');
        const stateRes = await fetch('/api/state?slim=1', { cache: 'no-store' });
        if (stateRes.ok) {
          const updatedState = await stateRes.json().catch(() => null);
          if (updatedState && typeof updatedState === 'object' && updatedState.panel) {
            setState(updatedState);
          }
        }
      } else {
        alert('❌ خطا در ذخیره پنل ۵: ' + (data?.message || `کد ${res.status}`));
      }
    } catch (e: any) {
      alert('خطای شبکه در ارتباط با سرور پنل: ' + (e?.message || 'Failed to fetch'));
    } finally {
      setPanel5Saving(false);
    }
  };

  const testPanel5Connection = async () => {
    setPanel5Testing(true);
    setPanel5TestResult(null);
    try {
      const { res, data } = await fetchPanel5JsonWithRetry('/api/test-panel5-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state.panel5 || {})
      });
      if (!data) {
        setPanel5TestResult({
          success: false,
          message: `پاسخ نامعتبر از سرور (${res.status}). اگر روی VPS هستید دستور bash update.sh را اجرا کنید.`
        });
        return;
      }
      setPanel5TestResult(data);
      if (data.success) {
        if (Array.isArray(data.inbounds)) setPanel5Inbounds(data.inbounds);
        else loadPanel5Inbounds();
        if (data.adminInfo || data.systemStats) {
          setPanel5Info({ adminInfo: data.adminInfo, systemStats: data.systemStats });
        } else {
          loadPanel5Info();
        }
      }
    } catch (e: any) {
      setPanel5TestResult({
        success: false,
        message: 'خطای شبکه در ارتباط با سرور ربات (' + (e?.message || 'Failed to fetch') + '). لطفاً اتصال اینترنت/VPN را بررسی کرده و دوباره امتحان کنید یا صفحه را رفرش نمایید.'
      });
    } finally {
      setPanel5Testing(false);
    }
  };

  const loadPanel5Inbounds = async () => {
    setPanel5LoadingInbounds(true);
    try {
      const { data } = await fetchPanel5JsonWithRetry('/api/panel5-inbounds');
      if (data?.success) {
        setPanel5Inbounds(data.inbounds || []);
      } else if (data?.message) {
        setPanel5TestResult({ success: false, message: data.message });
      }
    } catch (e: any) {
      console.error('Error fetching Panel 5 groups:', e);
      setPanel5TestResult({ success: false, message: 'خطای شبکه در دریافت گروه‌های پنل ۵: ' + (e?.message || 'Failed to fetch') });
    } finally {
      setPanel5LoadingInbounds(false);
    }
  };

  const loadPanel5Info = async () => {
    setPanel5LoadingInfo(true);
    try {
      const { data } = await fetchPanel5JsonWithRetry('/api/panel5-info');
      if (data?.success) {
        setPanel5Info(data);
      } else if (data?.message) {
        setPanel5TestResult({ success: false, message: data.message });
      }
    } catch (e: any) {
      console.error('Error fetching Panel 5 info:', e);
      setPanel5TestResult({ success: false, message: 'خطای شبکه در دریافت آمار پنل ۵: ' + (e?.message || 'Failed to fetch') });
    } finally {
      setPanel5LoadingInfo(false);
    }
  };

  const savePanel6Settings = async () => {
    setPanel6Saving(true);
    try {
      const { res, data } = await fetchPanel5JsonWithRetry('/api/update-panel6', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state.panel6 || {})
      });
      if (res.ok && data?.success) {
        alert('✅ تنظیمات پنل ۶ (پاسارگاد ۲) با موفقیت ذخیره شد.');
        const stateRes = await fetch('/api/state?slim=1', { cache: 'no-store' });
        if (stateRes.ok) {
          const updatedState = await stateRes.json().catch(() => null);
          if (updatedState && typeof updatedState === 'object' && updatedState.panel) {
            setState(updatedState);
          }
        }
      } else {
        alert('❌ خطا در ذخیره پنل ۶: ' + (data?.message || `کد ${res.status}`));
      }
    } catch (e: any) {
      alert('خطای شبکه در ارتباط با سرور پنل: ' + (e?.message || 'Failed to fetch'));
    } finally {
      setPanel6Saving(false);
    }
  };

  const testPanel6Connection = async () => {
    setPanel6Testing(true);
    setPanel6TestResult(null);
    try {
      const { res, data } = await fetchPanel5JsonWithRetry('/api/test-panel6-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state.panel6 || {})
      });
      if (!data) {
        setPanel6TestResult({
          success: false,
          message: `پاسخ نامعتبر از سرور (${res.status}). اگر روی VPS هستید دستور bash update.sh را اجرا کنید.`
        });
        return;
      }
      setPanel6TestResult(data);
      if (data.success) {
        if (Array.isArray(data.inbounds)) setPanel6Inbounds(data.inbounds);
        else loadPanel6Inbounds();
        if (data.adminInfo || data.systemStats) {
          setPanel6Info({ adminInfo: data.adminInfo, systemStats: data.systemStats });
        } else {
          loadPanel6Info();
        }
      }
    } catch (e: any) {
      setPanel6TestResult({
        success: false,
        message: 'خطای شبکه در ارتباط با سرور ربات (' + (e?.message || 'Failed to fetch') + '). لطفاً اتصال اینترنت/VPN را بررسی کرده و دوباره امتحان کنید یا صفحه را رفرش نمایید.'
      });
    } finally {
      setPanel6Testing(false);
    }
  };

  const loadPanel6Inbounds = async () => {
    setPanel6LoadingInbounds(true);
    try {
      const { data } = await fetchPanel5JsonWithRetry('/api/panel6-inbounds');
      if (data?.success) {
        setPanel6Inbounds(data.inbounds || []);
      } else if (data?.message) {
        setPanel6TestResult({ success: false, message: data.message });
      }
    } catch (e: any) {
      console.error('Error fetching Panel 6 groups:', e);
      setPanel6TestResult({ success: false, message: 'خطای شبکه در دریافت گروه‌های پنل ۶: ' + (e?.message || 'Failed to fetch') });
    } finally {
      setPanel6LoadingInbounds(false);
    }
  };

  const loadPanel6Info = async () => {
    setPanel6LoadingInfo(true);
    try {
      const { data } = await fetchPanel5JsonWithRetry('/api/panel6-info');
      if (data?.success) {
        setPanel6Info(data);
      } else if (data?.message) {
        setPanel6TestResult({ success: false, message: data.message });
      }
    } catch (e: any) {
      console.error('Error fetching Panel 6 info:', e);
      setPanel6TestResult({ success: false, message: 'خطای شبکه در دریافت آمار پنل ۶: ' + (e?.message || 'Failed to fetch') });
    } finally {
      setPanel6LoadingInfo(false);
    }
  };

  const rebeccaData = state.rebeccaPanel || {
    url: '',
    username: '',
    password: '',
    apiKey: '',
    subUrlBase: '',
    inboundTags: [],
    enabled: true
  };

  const mroceanData = state.mroceanPanel || {
    url: 'https://panel.mrocean.ir',
    username: '',
    password: '',
    apiKey: '',
    serviceId: 347,
    subUrlBase: '',
    enabled: true
  };

  const panel4Data = state.panel4 || {
    url: '',
    username: '',
    password: '',
    apiKey: '',
    subUrlBase: '',
    inboundIds: [],
    enabled: true
  };

  const panel5Data = state.panel5 || {
    url: '',
    username: '',
    password: '',
    apiKey: '',
    subUrlBase: '',
    inboundIds: [],
    enabled: true
  };

  const panel6Data = state.panel6 || {
    url: '',
    username: '',
    password: '',
    apiKey: '',
    subUrlBase: '',
    inboundIds: [],
    enabled: true
  };

  return (
    <div ref={settingsTopRef} className="space-y-4 sm:space-y-6 max-w-4xl mx-auto scroll-mt-16" dir="rtl">
      {/* Settings Subtabs Bar (sticky single-line scroll strip on mobile, wrapped on desktop) */}
      <div className="sticky top-14 md:static z-10 bg-white/95 backdrop-blur-md p-1.5 sm:p-2 rounded-2xl shadow-sm border border-slate-200 flex flex-nowrap overflow-x-auto no-scrollbar md:flex-wrap gap-1.5 sm:gap-2">
        <button
          onClick={() => goSection('sanaei')}
          className={`shrink-0 whitespace-nowrap md:flex-1 md:min-w-[130px] py-2 sm:py-2.5 px-3 sm:px-4 rounded-xl font-bold text-xs md:text-sm flex items-center justify-center gap-1.5 transition-all active:scale-95 ${
            activeSection === 'sanaei'
              ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md shadow-indigo-600/30'
              : 'text-slate-600 hover:bg-slate-100 bg-slate-50/70 md:bg-transparent'
          }`}
        >
          <span className="w-2 h-2 rounded-full bg-blue-300"></span>
          🔵 سنایی
        </button>

        <button
          onClick={() => goSection('rebecca')}
          className={`shrink-0 whitespace-nowrap md:flex-1 md:min-w-[130px] py-2 sm:py-2.5 px-3 sm:px-4 rounded-xl font-bold text-xs md:text-sm flex items-center justify-center gap-1.5 transition-all active:scale-95 ${
            activeSection === 'rebecca'
              ? 'bg-gradient-to-r from-purple-600 to-indigo-700 text-white shadow-md shadow-purple-600/30'
              : 'text-slate-600 hover:bg-slate-100 bg-slate-50/70 md:bg-transparent'
          }`}
        >
          <span className="w-2 h-2 rounded-full bg-purple-300"></span>
          🟣 ربکا
        </button>

        <button
          onClick={() => {
            goSection('mrocean');
            if (!mroceanDashboard) loadMrOceanDashboard();
          }}
          className={`shrink-0 whitespace-nowrap md:flex-1 md:min-w-[130px] py-2 sm:py-2.5 px-3 sm:px-4 rounded-xl font-bold text-xs md:text-sm flex items-center justify-center gap-1.5 transition-all active:scale-95 ${
            activeSection === 'mrocean'
              ? 'bg-gradient-to-r from-cyan-600 to-teal-700 text-white shadow-md shadow-cyan-600/30'
              : 'text-slate-600 hover:bg-slate-100 bg-slate-50/70 md:bg-transparent'
          }`}
        >
          <span className="w-2 h-2 rounded-full bg-cyan-300"></span>
          🌊 مستر اوشن
        </button>

        <button
          onClick={() => {
            goSection('panel4');
            loadPanel4Inbounds();
          }}
          className={`shrink-0 whitespace-nowrap md:flex-1 md:min-w-[130px] py-2 sm:py-2.5 px-3 sm:px-4 rounded-xl font-bold text-xs md:text-sm flex items-center justify-center gap-1.5 transition-all active:scale-95 ${
            activeSection === 'panel4'
              ? 'bg-gradient-to-r from-amber-600 to-orange-600 text-white shadow-md shadow-amber-600/30'
              : 'text-slate-600 hover:bg-slate-100 bg-slate-50/70 md:bg-transparent'
          }`}
        >
          <span className="w-2 h-2 rounded-full bg-amber-300"></span>
          🔸 پنل ۴
        </button>

        <button
          onClick={() => {
            goSection('panel5');
            loadPanel5Inbounds();
            loadPanel5Info();
          }}
          className={`shrink-0 whitespace-nowrap md:flex-1 md:min-w-[130px] py-2 sm:py-2.5 px-3 sm:px-4 rounded-xl font-bold text-xs md:text-sm flex items-center justify-center gap-1.5 transition-all active:scale-95 ${
            activeSection === 'panel5'
              ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-md shadow-emerald-600/30'
              : 'text-slate-600 hover:bg-slate-100 bg-slate-50/70 md:bg-transparent'
          }`}
        >
          <span className="w-2 h-2 rounded-full bg-emerald-300"></span>
          🛡️ پاسارگاد
        </button>

        <button
          onClick={() => {
            goSection('panel6');
            loadPanel6Inbounds();
            loadPanel6Info();
          }}
          className={`shrink-0 whitespace-nowrap md:flex-1 md:min-w-[130px] py-2 sm:py-2.5 px-3 sm:px-4 rounded-xl font-bold text-xs md:text-sm flex items-center justify-center gap-1.5 transition-all active:scale-95 ${
            activeSection === 'panel6'
              ? 'bg-gradient-to-r from-lime-600 to-emerald-600 text-white shadow-md shadow-lime-600/30'
              : 'text-slate-600 hover:bg-slate-100 bg-slate-50/70 md:bg-transparent'
          }`}
        >
          <span className="w-2 h-2 rounded-full bg-lime-300"></span>
          🛡️ پاسارگاد ۲
        </button>

        <button
          onClick={() => goSection('general')}
          className={`shrink-0 whitespace-nowrap md:flex-1 md:min-w-[130px] py-2 sm:py-2.5 px-3 sm:px-4 rounded-xl font-bold text-xs md:text-sm flex items-center justify-center gap-1.5 transition-all active:scale-95 ${
            activeSection === 'general'
              ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
              : 'text-slate-600 hover:bg-slate-100 bg-slate-50/70 md:bg-transparent'
          }`}
        >
          <Send className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          ربات و تست
        </button>

        <button
          onClick={() => goSection('coupons')}
          className={`shrink-0 whitespace-nowrap md:flex-1 md:min-w-[130px] py-2 sm:py-2.5 px-3 sm:px-4 rounded-xl font-bold text-xs md:text-sm flex items-center justify-center gap-1.5 transition-all active:scale-95 ${
            activeSection === 'coupons'
              ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
              : 'text-slate-600 hover:bg-slate-100 bg-slate-50/70 md:bg-transparent'
          }`}
        >
          <Percent className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          کد تخفیف
        </button>

        <button
          onClick={() => goSection('backups')}
          className={`shrink-0 whitespace-nowrap md:flex-1 md:min-w-[130px] py-2 sm:py-2.5 px-3 sm:px-4 rounded-xl font-bold text-xs md:text-sm flex items-center justify-center gap-1.5 transition-all active:scale-95 ${
            activeSection === 'backups'
              ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
              : 'text-slate-600 hover:bg-slate-100 bg-slate-50/70 md:bg-transparent'
          }`}
        >
          <Download className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          بکاپ و بازیابی
        </button>
      </div>

      {/* SECTION 1: Sanaei Panel */}
      {activeSection === 'sanaei' && (
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-6">
          <div className="flex items-center justify-between border-b pb-4 border-slate-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 font-bold">
                X
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-800">مشخصات و اتصال پنل سنایی (MHSanaei X-UI)</h2>
                <p className="text-xs text-slate-500">پیکربندی آدرس، پورت و کلید API پنل سنایی جهت ساخت و تمدید خودکار کانفیگ‌ها</p>
              </div>
            </div>
            <span className="bg-blue-50 text-blue-700 font-bold px-3 py-1 rounded-full text-xs border border-blue-200">
              X-UI Engine
            </span>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">آدرس کامل اتصال به پنل سنایی (X-UI URL)</label>
              <input 
                type="text" 
                value={state.panel?.url || ''} 
                onChange={e => setState({...state, panel: {...state.panel, url: e.target.value}})} 
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 text-left font-mono text-sm bg-slate-50/50" 
                dir="ltr" 
                placeholder="http://1.2.3.4:2053" 
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">نام کاربری ورود به پنل</label>
                <input 
                  type="text" 
                  value={state.panel?.username || ''} 
                  onChange={e => setState({...state, panel: {...state.panel, username: e.target.value}})} 
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 text-sm" 
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">رمز عبور ورود به پنل</label>
                <input 
                  type="password" 
                  value={state.panel?.password || ''} 
                  onChange={e => setState({...state, panel: {...state.panel, password: e.target.value}})} 
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 text-sm" 
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">کلید API Key اختصاصی سنایی (اختیاری جهت اتصال مستقیم و بدون سشن)</label>
              <input 
                type="text" 
                value={state.panel?.apiKey || ''} 
                onChange={e => setState({...state, panel: {...state.panel, apiKey: e.target.value}})} 
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 font-mono text-sm text-left bg-slate-50/50" 
                dir="ltr" 
                placeholder="vXg7hY..." 
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">دامنه اختصاصی لینک‌های سابسکریپشن سنایی (Subscription Base URL)</label>
              <input 
                type="text" 
                value={state.panel?.subUrlBase || ''} 
                onChange={e => setState({...state, panel: {...state.panel, subUrlBase: e.target.value}})} 
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 font-mono text-sm text-left bg-slate-50/50" 
                dir="ltr" 
                placeholder="https://sub.mydomain.com/" 
              />
              <p className="text-xs text-slate-400 mt-1">💡 اختیاری: اگر خالی باشد، لینک‌های سابسکریپشن مستقیماً بر اساس آدرس اصلی پنل ساخته می‌شوند.</p>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <button 
                onClick={testConnection} 
                className="flex-1 min-w-[180px] bg-slate-900 text-white px-4 py-2.5 rounded-xl hover:bg-slate-800 transition flex items-center justify-center font-bold text-sm shadow-sm"
              >
                <Zap className="w-4 h-4 ml-2 text-yellow-400" /> تست اتصال سنایی
              </button>
              <button 
                onClick={loadInbounds} 
                className="flex-1 min-w-[180px] bg-blue-600 text-white px-4 py-2.5 rounded-xl hover:bg-blue-700 transition flex items-center justify-center font-bold text-sm shadow-sm"
              >
                <RefreshCw className="w-4 h-4 ml-2" /> واکشی لیست اینباندها
              </button>
            </div>

            {/* Inbounds selection */}
            <div className="space-y-2 border-t pt-4">
              <label className="block text-sm font-bold text-slate-800">اینباندهای پیش‌فرض سنایی (Global Sanaei Inbounds):</label>
              <p className="text-xs text-slate-500">اینباندهایی که تیک می‌زنید به صورت رندوم یا پیش‌فرض برای فروش محصولات سنایی استفاده می‌شوند.</p>
              
              {inbounds.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 p-3.5 bg-slate-50 rounded-xl border border-slate-200 max-h-60 overflow-y-auto">
                  {inbounds.map((ib: any) => {
                    const isChecked = (state.panel?.inboundIds || []).includes(ib.id) || (state.panel?.inboundId === ib.id);
                    return (
                      <label key={ib.id} className="flex items-center gap-2.5 p-2.5 bg-white rounded-lg border border-slate-200 hover:border-blue-400 transition text-sm text-slate-700 cursor-pointer select-none shadow-xs">
                        <input 
                          type="checkbox" 
                          checked={isChecked}
                          onChange={e => {
                            let updatedIds = [...(state.panel?.inboundIds || [])];
                            if (state.panel?.inboundId && !updatedIds.includes(state.panel.inboundId)) {
                              updatedIds.push(state.panel.inboundId);
                            }
                            if (e.target.checked) {
                              if (!updatedIds.includes(ib.id)) updatedIds.push(ib.id);
                            } else {
                              updatedIds = updatedIds.filter(id => id !== ib.id);
                            }
                            setState({
                              ...state,
                              panel: {
                                ...state.panel,
                                inboundIds: updatedIds,
                                inboundId: updatedIds[0] || undefined
                              }
                            });
                          }}
                          className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 w-4 h-4"
                        />
                        <div className="flex flex-col overflow-hidden">
                          <span className="font-bold text-slate-800 truncate">{ib.remark}</span>
                          <span className="text-[10px] text-slate-500 font-mono">Port: {ib.port} | ID: {ib.id} ({ib.protocol})</span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <div className="p-6 border-2 border-dashed border-slate-200 rounded-xl flex flex-col items-center justify-center text-slate-400 bg-slate-50/50">
                  <Box className="w-8 h-8 mb-2 opacity-30" />
                  <p className="text-xs">هنوز لیستی از سنایی واکشی نشده است.</p>
                  <button onClick={loadInbounds} className="mt-2 text-blue-600 text-xs font-bold hover:underline">دریافت همین حالا</button>
                </div>
              )}
            </div>

            <div className="pt-2 border-t flex justify-end">
              <button 
                onClick={savePanel} 
                disabled={saving} 
                className="bg-emerald-600 hover:bg-emerald-700 text-white px-6 py-2.5 rounded-xl font-bold text-sm transition flex items-center shadow-md shadow-emerald-700/20"
              >
                <Save className="w-4 h-4 ml-2" /> ذخیره مشخصات پنل سنایی
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 2: Rebecca Panel */}
      {activeSection === 'rebecca' && (
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-6">
          <div className="flex items-center justify-between border-b pb-4 border-slate-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-purple-50 border border-purple-200 flex items-center justify-center text-purple-600 font-bold">
                R
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-800">مشخصات و اتصال پنل ربکا (Rebecca API)</h2>
                <p className="text-xs text-slate-500">پیکربندی آدرس API و توکن ادمین پنل ربکا جهت ساخت اکانت‌های پیشرفته و سابسکریپشن</p>
              </div>
            </div>
            <span className="bg-purple-50 text-purple-700 font-bold px-3 py-1 rounded-full text-xs border border-purple-200">
              Rebecca API Engine
            </span>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">آدرس کامل اتصال به پنل ربکا (Rebecca Panel URL)</label>
              <input 
                type="text" 
                value={rebeccaData.url || ''} 
                onChange={e => setState({
                  ...state, 
                  rebeccaPanel: { ...rebeccaData, url: e.target.value }
                })} 
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-purple-500 text-left font-mono text-sm bg-slate-50/50" 
                dir="ltr" 
                placeholder="https://rebecca.example.com:8000" 
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">نام کاربری ادمین ربکا (Admin Username)</label>
                <input 
                  type="text" 
                  value={rebeccaData.username || ''} 
                  onChange={e => setState({
                    ...state, 
                    rebeccaPanel: { ...rebeccaData, username: e.target.value }
                  })} 
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-purple-500 text-sm" 
                  placeholder="admin"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">رمز عبور ادمین ربکا (Admin Password)</label>
                <input 
                  type="password" 
                  value={rebeccaData.password || ''} 
                  onChange={e => setState({
                    ...state, 
                    rebeccaPanel: { ...rebeccaData, password: e.target.value }
                  })} 
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-purple-500 text-sm" 
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">کلید API Key یا توکن اختصاصی ربکا (API Key / Bearer Token - اختیاری جهت اتصال مستقیم)</label>
              <input 
                type="text" 
                value={rebeccaData.apiKey || ''} 
                onChange={e => setState({
                  ...state, 
                  rebeccaPanel: { ...rebeccaData, apiKey: e.target.value }
                })} 
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-purple-500 font-mono text-sm text-left bg-slate-50/50" 
                dir="ltr" 
                placeholder="Bearer eyJhbGciOi..." 
              />
              <p className="text-xs text-slate-400 mt-1">💡 در صورت وارد کردن توکن API، سیستم به صورت مستقیم با API Key احراز هویت می‌کند.</p>
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">دامنه یا بیس اختصاصی لینک‌های ساب ربکا (Base Subscription URL)</label>
              <input 
                type="text" 
                value={rebeccaData.subUrlBase || ''} 
                onChange={e => setState({
                  ...state, 
                  rebeccaPanel: { ...rebeccaData, subUrlBase: e.target.value }
                })} 
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-purple-500 font-mono text-sm text-left bg-slate-50/50" 
                dir="ltr" 
                placeholder="https://sub.rebeccasite.com/sub/" 
              />
              <p className="text-xs text-slate-400 mt-1">💡 اختیاری: اگر پر شود، لینک‌های سابسکریپشن ربکا با این دامنه برای کاربران ارسال می‌شود.</p>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <button 
                onClick={testRebeccaConnection} 
                disabled={rebeccaTesting}
                className="flex-1 min-w-[180px] bg-slate-900 text-white px-4 py-2.5 rounded-xl hover:bg-slate-800 transition flex items-center justify-center font-bold text-sm shadow-sm"
              >
                <Zap className="w-4 h-4 ml-2 text-yellow-400" /> {rebeccaTesting ? 'در حال تست...' : 'تست آنلاین اتصال ربکا'}
              </button>
              <button 
                onClick={loadRebeccaInbounds} 
                className="flex-1 min-w-[180px] bg-purple-600 text-white px-4 py-2.5 rounded-xl hover:bg-purple-700 transition flex items-center justify-center font-bold text-sm shadow-sm"
              >
                <RefreshCw className="w-4 h-4 ml-2" /> واکشی اینباندهای ربکا
              </button>
            </div>

            {/* Rebecca inbounds selection */}
            <div className="space-y-2 border-t pt-4">
              <label className="block text-sm font-bold text-slate-800">پروتکل‌ها و اینباندهای فعال در ربکا (Rebecca Inbounds):</label>
              <p className="text-xs text-slate-500">پروتکل‌هایی که تیک می‌زنید، هنگام ساخت اکانت در ربکا به کاربر اختصاص داده می‌شوند.</p>
              
              {rebeccaInbounds.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 p-3.5 bg-slate-50 rounded-xl border border-slate-200 max-h-60 overflow-y-auto">
                  {rebeccaInbounds.map((ib: any) => {
                    const tag = ib.tag || ib.remark || ib.name;
                    const isChecked = (rebeccaData.inboundTags || []).includes(tag);
                    return (
                      <label key={tag} className="flex items-center gap-2.5 p-2.5 bg-white rounded-lg border border-slate-200 hover:border-purple-400 transition text-sm text-slate-700 cursor-pointer select-none shadow-xs">
                        <input 
                          type="checkbox" 
                          checked={isChecked}
                          onChange={e => {
                            let updatedTags = [...(rebeccaData.inboundTags || [])];
                            if (e.target.checked) {
                              if (!updatedTags.includes(tag)) updatedTags.push(tag);
                            } else {
                              updatedTags = updatedTags.filter((t: string) => t !== tag);
                            }
                            setState({
                              ...state,
                              rebeccaPanel: {
                                ...rebeccaData,
                                inboundTags: updatedTags
                              }
                            });
                          }}
                          className="rounded border-slate-300 text-purple-600 focus:ring-purple-500 w-4 h-4"
                        />
                        <div className="flex flex-col overflow-hidden">
                          <span className="font-bold text-slate-800 truncate">{tag}</span>
                          <span className="text-[10px] text-slate-500 font-mono">{ib.protocol} / {ib.network || 'default'}</span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <div className="p-6 border-2 border-dashed border-slate-200 rounded-xl flex flex-col items-center justify-center text-slate-400 bg-slate-50/50">
                  <Box className="w-8 h-8 mb-2 opacity-30" />
                  <p className="text-xs">پروتکلی از پنل ربکا دریافت نشده است. روی دکمه واکشی بالا کلیک نمایید.</p>
                  <button onClick={loadRebeccaInbounds} className="mt-2 text-purple-600 text-xs font-bold hover:underline">واکشی اینباندهای ربکا</button>
                </div>
              )}
            </div>

            <div className="pt-2 border-t flex justify-end">
              <button 
                onClick={saveRebeccaPanel} 
                disabled={rebeccaSaving} 
                className="bg-purple-600 hover:bg-purple-700 text-white px-6 py-2.5 rounded-xl font-bold text-sm transition flex items-center shadow-md shadow-purple-700/20"
              >
                <Save className="w-4 h-4 ml-2" /> ذخیره مشخصات پنل ربکا
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SECTION: Mr Ocean Reseller Panel */}
      {activeSection === 'mrocean' && (
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-6">
          <div className="flex items-center justify-between border-b pb-4 border-slate-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-cyan-50 border border-cyan-200 flex items-center justify-center text-cyan-600 font-bold text-lg">
                🌊
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-800">مشخصات و اتصال پنل نمایندگی مستر اوشن (MR OCEAN)</h2>
                <p className="text-xs text-slate-500">پیکربندی آدرس، اکانت ریسلر و کلید API جهت ساخت و تمدید کاملاً خودکار اکانت‌ها و تحویل لینک ساب به مشتری</p>
              </div>
            </div>
            <span className="bg-cyan-50 text-cyan-800 font-bold px-3 py-1 rounded-full text-xs border border-cyan-200">
              Mr Ocean API Engine
            </span>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">آدرس کامل پنل نمایندگی مستر اوشن (Panel Base URL)</label>
              <input 
                type="text" 
                value={mroceanData.url || ''} 
                onChange={e => setState({
                  ...state, 
                  mroceanPanel: { ...mroceanData, url: e.target.value }
                })} 
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-cyan-500 text-left font-mono text-sm bg-slate-50/50" 
                dir="ltr" 
                placeholder="https://panel.mrocean.ir" 
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">نام کاربری نمایندگی (Reseller Username)</label>
                <input 
                  type="text" 
                  value={mroceanData.username || ''} 
                  onChange={e => setState({
                    ...state, 
                    mroceanPanel: { ...mroceanData, username: e.target.value }
                  })} 
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-cyan-500 font-mono text-sm text-left" 
                  placeholder="mo_78_347_misieoig7k-6"
                  dir="ltr"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">رمز عبور ورود به پنل نمایندگی</label>
                <input 
                  type="password" 
                  value={mroceanData.password || ''} 
                  onChange={e => setState({
                    ...state, 
                    mroceanPanel: { ...mroceanData, password: e.target.value }
                  })} 
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-cyan-500 text-sm" 
                  placeholder="Mo!RgElMrGlPlNIKFIQX8..."
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">کلید API Key یا Reseller Key مستر اوشن</label>
                <input 
                  type="text" 
                  value={mroceanData.apiKey || ''} 
                  onChange={e => setState({
                    ...state, 
                    mroceanPanel: { ...mroceanData, apiKey: e.target.value }
                  })} 
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-cyan-500 font-mono text-sm text-left bg-slate-50/50" 
                  dir="ltr" 
                  placeholder="rk_-itJXBc5_vWntoQxC9QflcAQ8jRIF9H6zULsm3KHJpI" 
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">شناسه سرویس نمایندگی (Service ID)</label>
                <input 
                  type="number" 
                  value={mroceanData.serviceId !== undefined ? mroceanData.serviceId : 347} 
                  onChange={e => setState({
                    ...state, 
                    mroceanPanel: { ...mroceanData, serviceId: parseInt(e.target.value) || 347 }
                  })} 
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-cyan-500 font-mono text-sm text-left bg-slate-50/50" 
                  dir="ltr" 
                  placeholder="347" 
                />
                <p className="text-[11px] text-slate-400 mt-1">شناسه سرویس عددی پنل نمایندگی شما در مستر اوشن (مثال: 347)</p>
              </div>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <button 
                onClick={testMrOceanConnection} 
                disabled={mroceanTesting}
                className="flex-1 min-w-[180px] bg-slate-900 text-white px-4 py-2.5 rounded-xl hover:bg-slate-800 transition flex items-center justify-center font-bold text-sm shadow-sm"
              >
                <Zap className="w-4 h-4 ml-2 text-yellow-400" /> {mroceanTesting ? 'در حال تست...' : 'تست آنلاین اتصال و لاگین مستر اوشن'}
              </button>
              <button 
                onClick={loadMrOceanDashboard} 
                disabled={mroceanLoadingDash}
                className="flex-1 min-w-[180px] bg-cyan-600 text-white px-4 py-2.5 rounded-xl hover:bg-cyan-700 transition flex items-center justify-center font-bold text-sm shadow-sm"
              >
                <RefreshCw className={`w-4 h-4 ml-2 ${mroceanLoadingDash ? 'animate-spin' : ''}`} /> واکشی آمار زنده داشبورد
              </button>
            </div>

            {/* Live Dashboard Stats Card */}
            {mroceanDashboard && (
              <div className="p-4 bg-gradient-to-br from-cyan-50 to-teal-50 rounded-xl border border-cyan-200 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-cyan-950 flex items-center gap-2">
                    <span>📊</span> آمار زنده داشبورد نمایندگی ({mroceanDashboard.title || `سرویس ${mroceanDashboard.serviceId}`})
                  </h3>
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold border border-emerald-300">
                    {mroceanDashboard.status || 'Active'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                  <div className="bg-white p-3 rounded-lg border border-cyan-100 shadow-xs">
                    <p className="text-[11px] text-slate-500">کاربران ساخته شده</p>
                    <p className="text-base font-bold text-cyan-800 font-mono mt-1">
                      {mroceanDashboard.usersTotal || mroceanDashboard.users?.length || 0} / {mroceanDashboard.usersLimit || 50}
                    </p>
                  </div>

                  <div className="bg-white p-3 rounded-lg border border-cyan-100 shadow-xs">
                    <p className="text-[11px] text-slate-500">کاربران فعال</p>
                    <p className="text-base font-bold text-emerald-600 font-mono mt-1">
                      {mroceanDashboard.activeTotal !== undefined ? mroceanDashboard.activeTotal : 0}
                    </p>
                  </div>

                  <div className="bg-white p-3 rounded-lg border border-cyan-100 shadow-xs">
                    <p className="text-[11px] text-slate-500">آنلاین‌های اخیر</p>
                    <p className="text-base font-bold text-blue-600 font-mono mt-1">
                      {mroceanDashboard.onlineTotal !== undefined ? mroceanDashboard.onlineTotal : 0}
                    </p>
                  </div>

                  <div className="bg-white p-3 rounded-lg border border-cyan-100 shadow-xs">
                    <p className="text-[11px] text-slate-500">کل ترافیک مصرفی</p>
                    <p className="text-base font-bold text-indigo-700 font-mono mt-1">
                      {((mroceanDashboard.usageTotal || 0) / (1024 * 1024 * 1024)).toFixed(2)} GB
                    </p>
                  </div>
                </div>
              </div>
            )}

            <div className="pt-2 border-t flex justify-end">
              <button 
                onClick={saveMrOceanPanel} 
                disabled={mroceanSaving} 
                className="bg-cyan-700 hover:bg-cyan-800 text-white px-6 py-2.5 rounded-xl font-bold text-sm transition flex items-center shadow-md shadow-cyan-800/20"
              >
                <Save className="w-4 h-4 ml-2" /> ذخیره مشخصات پنل مستر اوشن
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 4: Panel 4 */}
      {activeSection === 'panel4' && (
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-6">
          <div className="flex items-center justify-between border-b pb-4 border-slate-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 font-bold">
                P4
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-800">مشخصات و اتصال پنل ۴ (Panel 4)</h2>
                <p className="text-xs text-slate-500">پیکربندی کامل آدرس، نام کاربری، رمز ورود، کلید API و اینباندهای پنل ۴</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer bg-slate-100 px-3 py-1.5 rounded-xl">
                <input 
                  type="checkbox" 
                  checked={panel4Data.enabled !== false} 
                  onChange={e => setState({
                    ...state, 
                    panel4: { ...panel4Data, enabled: e.target.checked }
                  })}
                  className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                />
                فعال بودن پنل ۴
              </label>
              <span className="bg-amber-50 text-amber-700 font-bold px-3 py-1 rounded-full text-xs border border-amber-200">
                Panel 4 Engine
              </span>
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">آدرس کامل اتصال به پنل ۴ (URL)</label>
              <input 
                type="text" 
                value={panel4Data.url || ''} 
                onChange={e => setState({
                  ...state, 
                  panel4: { ...panel4Data, url: e.target.value }
                })} 
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-amber-500 font-mono text-sm text-left bg-slate-50/50" 
                dir="ltr" 
                placeholder="https://panel4.domain.com:2053" 
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">نام کاربری ورود به پنل ۴</label>
                <input 
                  type="text" 
                  value={panel4Data.username || ''} 
                  onChange={e => setState({
                    ...state, 
                    panel4: { ...panel4Data, username: e.target.value }
                  })} 
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-amber-500 text-sm font-mono text-left" 
                  placeholder="admin"
                  dir="ltr"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">رمز عبور ورود به پنل ۴</label>
                <input 
                  type="password" 
                  value={panel4Data.password || ''} 
                  onChange={e => setState({
                    ...state, 
                    panel4: { ...panel4Data, password: e.target.value }
                  })} 
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-amber-500 text-sm" 
                  placeholder="••••••••"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">کلید API Key پنل ۴ (اختیاری جهت احراز هویت توکن)</label>
                <input 
                  type="text" 
                  value={panel4Data.apiKey || ''} 
                  onChange={e => setState({
                    ...state, 
                    panel4: { ...panel4Data, apiKey: e.target.value }
                  })} 
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-amber-500 font-mono text-sm text-left bg-slate-50/50" 
                  dir="ltr" 
                  placeholder="api_key_or_token" 
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">آدرس دامنه پایه لینک‌های سابسکریپشن (اختیاری)</label>
                <input 
                  type="text" 
                  value={panel4Data.subUrlBase || ''} 
                  onChange={e => setState({
                    ...state, 
                    panel4: { ...panel4Data, subUrlBase: e.target.value }
                  })} 
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-amber-500 font-mono text-sm text-left bg-slate-50/50" 
                  dir="ltr" 
                  placeholder="https://sub.domain.com/sub/" 
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <button 
                onClick={testPanel4Connection} 
                disabled={panel4Testing}
                className="flex-1 min-w-[180px] bg-slate-900 text-white px-4 py-2.5 rounded-xl hover:bg-slate-800 transition flex items-center justify-center font-bold text-sm shadow-sm"
              >
                <Zap className="w-4 h-4 ml-2 text-amber-400" /> {panel4Testing ? 'در حال تست...' : 'تست آنلاین اتصال پنل ۴'}
              </button>
              <button 
                onClick={loadPanel4Inbounds} 
                disabled={panel4LoadingInbounds}
                className="flex-1 min-w-[180px] bg-amber-600 text-white px-4 py-2.5 rounded-xl hover:bg-amber-700 transition flex items-center justify-center font-bold text-sm shadow-sm"
              >
                <RefreshCw className={`w-4 h-4 ml-2 ${panel4LoadingInbounds ? 'animate-spin' : ''}`} /> دریافت اینباندهای پنل ۴
              </button>
            </div>

            {/* Response Output Card */}
            {panel4TestResult && (
              <div className={`p-4 rounded-xl border space-y-2.5 transition ${panel4TestResult.success ? 'bg-emerald-50/70 border-emerald-300 text-emerald-950' : 'bg-rose-50/70 border-rose-300 text-rose-950'}`}>
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-sm flex items-center gap-2">
                    <span>{panel4TestResult.success ? '✅' : '❌'}</span>
                    <span>پاسخ خروجی دریافتی از پنل ۴ (Panel 4 Response Output):</span>
                  </h4>
                  <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${panel4TestResult.success ? 'bg-emerald-200 text-emerald-900' : 'bg-rose-200 text-rose-900'}`}>
                    {panel4TestResult.success ? 'اتصال موفق' : 'خطا در اتصال'}
                  </span>
                </div>
                <p className="text-xs font-semibold">{panel4TestResult.message}</p>

                {/* Formatted JSON Output */}
                <div className="mt-2 bg-slate-900 text-slate-100 p-3 rounded-lg overflow-x-auto text-xs font-mono max-h-60 border border-slate-700">
                  <p className="text-[10px] text-amber-400 font-bold mb-1">// خروجی خام دریافت شده از API پنل ۴:</p>
                  <pre className="whitespace-pre-wrap leading-relaxed">
                    {JSON.stringify(panel4TestResult, null, 2)}
                  </pre>
                </div>
              </div>
            )}

            {/* Inbounds List */}
            {panel4Inbounds.length > 0 && (
              <div className="p-4 bg-amber-50/60 rounded-xl border border-amber-200 space-y-3">
                <h3 className="text-sm font-bold text-amber-950 flex items-center gap-2">
                  <span>📡</span> اینباندهای فعال در پنل ۴ ({panel4Inbounds.length} مورد)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                  {panel4Inbounds.map((ib: any) => (
                    <div key={ib.id} className="p-2.5 bg-white rounded-lg border border-amber-200 text-xs flex items-center justify-between shadow-xs">
                      <div>
                        <p className="font-bold text-slate-800">{ib.remark || ib.tag || ib.name || `Inbound #${ib.id}`}</p>
                        <p className="text-[11px] text-slate-500 font-mono">Port: {ib.port || 'Auto'} | {ib.protocol || 'VLESS'}</p>
                      </div>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                        ID: {ib.id}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Bulk Actions Section (/api/actions/*) */}
            <div className="p-5 bg-slate-50 rounded-2xl border border-slate-200 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                    <span>⚡</span> عملیات گروهی روی کل اشتراک‌های پنل ۴ (Bulk Actions API)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    افزودن یا کسر همگانی زمان (روز)، حجم (گیگابایت) و مدیریت سرویس متصل به تمامی اشتراک‌های پنل ۴
                  </p>
                </div>
                <button
                  onClick={loadPanel4ActionsPreview}
                  disabled={panel4ActionBusy}
                  className="bg-slate-800 hover:bg-slate-900 text-white px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${panel4ActionBusy ? 'animate-spin' : ''}`} />
                  پیش‌نمایش وضعیت اشتراک‌ها
                </button>
              </div>

              {panel4Preview && (
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-center">
                  <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                    <p className="text-[11px] text-slate-500">کل اشتراک‌ها</p>
                    <p className="text-sm font-bold font-mono text-slate-800 mt-0.5">{panel4Preview.total ?? 0}</p>
                  </div>
                  <div className="bg-white p-2.5 rounded-xl border border-emerald-200">
                    <p className="text-[11px] text-emerald-700">فعال (Active)</p>
                    <p className="text-sm font-bold font-mono text-emerald-700 mt-0.5">{panel4Preview.active ?? 0}</p>
                  </div>
                  <div className="bg-white p-2.5 rounded-xl border border-amber-200">
                    <p className="text-[11px] text-amber-700">انتظار اتصال (On Hold)</p>
                    <p className="text-sm font-bold font-mono text-amber-700 mt-0.5">{panel4Preview.on_hold ?? 0}</p>
                  </div>
                  <div className="bg-white p-2.5 rounded-xl border border-rose-200">
                    <p className="text-[11px] text-rose-700">منقضی (Expired)</p>
                    <p className="text-sm font-bold font-mono text-rose-700 mt-0.5">{panel4Preview.expired ?? 0}</p>
                  </div>
                  <div className="bg-white p-2.5 rounded-xl border border-orange-200">
                    <p className="text-[11px] text-orange-700">حجم تمام (Limited)</p>
                    <p className="text-sm font-bold font-mono text-orange-700 mt-0.5">{panel4Preview.limited ?? 0}</p>
                  </div>
                  <div className="bg-white p-2.5 rounded-xl border border-indigo-200">
                    <p className="text-[11px] text-indigo-700">حجم‌دار (Finite)</p>
                    <p className="text-sm font-bold font-mono text-indigo-700 mt-0.5">{panel4Preview.finite ?? 0}</p>
                  </div>
                  <div className="bg-white p-2.5 rounded-xl border border-purple-200">
                    <p className="text-[11px] text-purple-700">نامحدود (Unlimited)</p>
                    <p className="text-sm font-bold font-mono text-purple-700 mt-0.5">{panel4Preview.unlimited ?? 0}</p>
                  </div>
                </div>
              )}

              {panel4BulkMsg && (
                <div className={`p-3 rounded-xl text-xs font-bold border ${panel4BulkMsg.ok ? 'bg-emerald-50 border-emerald-300 text-emerald-900' : 'bg-rose-50 border-rose-300 text-rose-900'}`}>
                  {panel4BulkMsg.ok ? '✅ ' : '❌ '}{panel4BulkMsg.text}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* 1. Bulk Expire Days */}
                <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
                  <h4 className="text-xs font-bold text-slate-800">⏱ تغییر همگانی زمان اعتبار (/api/actions/expire)</h4>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">تعداد روز (Days)</label>
                    <input
                      type="number"
                      min="1"
                      value={panel4BulkDays}
                      onChange={e => setPanel4BulkDays(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-mono text-left"
                      dir="ltr"
                    />
                  </div>
                  <div className="space-y-1.5 text-[11px] text-slate-700">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={panel4IncludeExpired}
                        onChange={e => setPanel4IncludeExpired(e.target.checked)}
                        className="rounded border-slate-300 text-amber-600"
                      />
                      شامل اشتراک‌های منقضی‌شده (include_expired)
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={panel4IncludeOnHold}
                        onChange={e => setPanel4IncludeOnHold(e.target.checked)}
                        className="rounded border-slate-300 text-amber-600"
                      />
                      شامل اشتراک‌های در انتظار اتصال (include_on_hold)
                    </label>
                  </div>
                  <div className="flex gap-2 pt-1">
                    <button
                      onClick={() => handlePanel4BulkExpire('add')}
                      disabled={panel4ActionBusy}
                      className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white py-2 rounded-lg text-xs font-bold transition"
                    >
                      + افزودن روز
                    </button>
                    <button
                      onClick={() => handlePanel4BulkExpire('subtract')}
                      disabled={panel4ActionBusy}
                      className="flex-1 bg-rose-600 hover:bg-rose-700 text-white py-2 rounded-lg text-xs font-bold transition"
                    >
                      - کسر روز
                    </button>
                  </div>
                </div>

                {/* 2. Bulk Usage GB */}
                <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
                  <h4 className="text-xs font-bold text-slate-800">📦 تغییر همگانی حجم (/api/actions/usage)</h4>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">مقدار حجم به گیگابایت (GB)</label>
                    <input
                      type="number"
                      min="1"
                      value={panel4BulkGb}
                      onChange={e => setPanel4BulkGb(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-mono text-left"
                      dir="ltr"
                    />
                  </div>
                  <div className="space-y-1.5 text-[11px] text-slate-700">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={panel4IncludeLimited}
                        onChange={e => setPanel4IncludeLimited(e.target.checked)}
                        className="rounded border-slate-300 text-amber-600"
                      />
                      شامل اشتراک‌های حجم‌تمام‌شده (include_limited)
                    </label>
                  </div>
                  <div className="flex gap-2 pt-4">
                    <button
                      onClick={() => handlePanel4BulkUsage('add')}
                      disabled={panel4ActionBusy}
                      className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white py-2 rounded-lg text-xs font-bold transition"
                    >
                      + افزودن حجم (GB)
                    </button>
                    <button
                      onClick={() => handlePanel4BulkUsage('subtract')}
                      disabled={panel4ActionBusy}
                      className="flex-1 bg-rose-600 hover:bg-rose-700 text-white py-2 rounded-lg text-xs font-bold transition"
                    >
                      - کسر حجم (GB)
                    </button>
                  </div>
                </div>

                {/* 3. Bulk Service Attach/Remove/Migrate */}
                <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
                  <h4 className="text-xs font-bold text-slate-800">📡 مدیریت سرویس همگانی (/api/actions/services)</h4>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">شناسه سرویس (Service ID)</label>
                      <input
                        type="number"
                        min="1"
                        value={panel4BulkServiceId}
                        onChange={e => setPanel4BulkServiceId(e.target.value)}
                        className="w-full px-2.5 py-2 border border-slate-300 rounded-lg text-xs font-mono text-left"
                        dir="ltr"
                        placeholder="4"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">سرویس مقصد (Target ID)</label>
                      <input
                        type="number"
                        min="1"
                        value={panel4BulkTargetServiceId}
                        onChange={e => setPanel4BulkTargetServiceId(e.target.value)}
                        className="w-full px-2.5 py-2 border border-slate-300 rounded-lg text-xs font-mono text-left"
                        dir="ltr"
                        placeholder="اختیاری"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-2">
                    <button
                      onClick={() => handlePanel4BulkService('add')}
                      disabled={panel4ActionBusy}
                      className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white py-2 px-2 rounded-lg text-[11px] font-bold transition"
                    >
                      افزودن سرویس
                    </button>
                    <button
                      onClick={() => handlePanel4BulkService('remove')}
                      disabled={panel4ActionBusy}
                      className="flex-1 bg-slate-600 hover:bg-slate-700 text-white py-2 px-2 rounded-lg text-[11px] font-bold transition"
                    >
                      حذف سرویس
                    </button>
                    <button
                      onClick={() => handlePanel4BulkService('migrate')}
                      disabled={panel4ActionBusy}
                      className="w-full bg-amber-600 hover:bg-amber-700 text-white py-2 px-2 rounded-lg text-[11px] font-bold transition"
                    >
                      انتقال سرویس (Migrate)
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-2 border-t flex justify-end">
              <button 
                onClick={savePanel4Settings} 
                disabled={panel4Saving} 
                className="bg-amber-600 hover:bg-amber-700 text-white px-6 py-2.5 rounded-xl font-bold text-sm transition flex items-center shadow-md shadow-amber-600/20"
              >
                <Save className="w-4 h-4 ml-2" /> ذخیره مشخصات پنل ۴
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 5: Panel 5 (PasarGuard) */}
      {activeSection === 'panel5' && (
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-6">
          <div className="flex items-center justify-between border-b pb-4 border-slate-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 font-bold">
                P5
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-800">مشخصات و اتصال پنل ۵ (پاسارگاد / PasarGuard)</h2>
                <p className="text-xs text-slate-500">پیکربندی آدرس داشبورد پاسارگاد، نام کاربری، رمز عبور، API Key و گروه‌های فروش</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer bg-slate-100 px-3 py-1.5 rounded-xl">
                <input
                  type="checkbox"
                  checked={panel5Data.enabled !== false}
                  onChange={e => setState({
                    ...state,
                    panel5: { ...panel5Data, enabled: e.target.checked }
                  })}
                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                فعال بودن پنل ۵
              </label>
              <span className="bg-emerald-50 text-emerald-700 font-bold px-3 py-1 rounded-full text-xs border border-emerald-200">
                PasarGuard API
              </span>
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">آدرس کامل پنل پاسارگاد (URL)</label>
              <input
                type="text"
                value={panel5Data.url || ''}
                onChange={e => setState({
                  ...state,
                  panel5: { ...panel5Data, url: e.target.value }
                })}
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-500 font-mono text-sm text-left bg-slate-50/50"
                dir="ltr"
                placeholder="https://panel.domain.ir/dashboard/"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">نام کاربری ورود به پنل ۵</label>
                <input
                  type="text"
                  value={panel5Data.username || ''}
                  onChange={e => setState({
                    ...state,
                    panel5: { ...panel5Data, username: e.target.value }
                  })}
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-500 text-sm font-mono text-left"
                  placeholder="username"
                  dir="ltr"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">رمز عبور ورود به پنل ۵</label>
                <input
                  type="password"
                  value={panel5Data.password || ''}
                  onChange={e => setState({
                    ...state,
                    panel5: { ...panel5Data, password: e.target.value }
                  })}
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-500 text-sm"
                  placeholder="••••••••"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">کلید API پنل ۵ (x-api-key)</label>
                <input
                  type="password"
                  value={panel5Data.apiKey || ''}
                  onChange={e => setState({
                    ...state,
                    panel5: { ...panel5Data, apiKey: e.target.value }
                  })}
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-500 font-mono text-sm text-left bg-slate-50/50"
                  dir="ltr"
                  placeholder="pg_key_..."
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">دامنه پایه لینک‌های سابسکریپشن (اختیاری)</label>
                <input
                  type="text"
                  value={panel5Data.subUrlBase || ''}
                  onChange={e => setState({
                    ...state,
                    panel5: { ...panel5Data, subUrlBase: e.target.value }
                  })}
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-500 font-mono text-sm text-left bg-slate-50/50"
                  dir="ltr"
                  placeholder="https://sub.domain.com"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <button
                onClick={testPanel5Connection}
                disabled={panel5Testing}
                className="flex-1 min-w-[180px] bg-slate-900 text-white px-4 py-2.5 rounded-xl hover:bg-slate-800 transition flex items-center justify-center font-bold text-sm shadow-sm"
              >
                <Zap className="w-4 h-4 ml-2 text-emerald-400" /> {panel5Testing ? 'در حال تست...' : 'تست آنلاین اتصال و سهمیه پنل ۵'}
              </button>
              <button
                onClick={loadPanel5Inbounds}
                disabled={panel5LoadingInbounds}
                className="flex-1 min-w-[160px] bg-emerald-600 text-white px-4 py-2.5 rounded-xl hover:bg-emerald-700 transition flex items-center justify-center font-bold text-sm shadow-sm"
              >
                <RefreshCw className={`w-4 h-4 ml-2 ${panel5LoadingInbounds ? 'animate-spin' : ''}`} /> دریافت گروه‌های پنل ۵
              </button>
              <button
                onClick={loadPanel5Info}
                disabled={panel5LoadingInfo}
                className="flex-1 min-w-[160px] bg-teal-600 text-white px-4 py-2.5 rounded-xl hover:bg-teal-700 transition flex items-center justify-center font-bold text-sm shadow-sm"
              >
                <RefreshCw className={`w-4 h-4 ml-2 ${panel5LoadingInfo ? 'animate-spin' : ''}`} /> بروزرسانی آمار نماینده
              </button>
            </div>

            {/* Admin Quota & System Stats */}
            {(() => {
              const p5Admin = panel5Info?.adminInfo || panel5Info?.admin;
              const p5Sys = panel5Info?.systemStats || panel5Info?.system;
              if (!p5Admin) return null;
              const totalQuota = p5Admin.data_limit ?? p5Admin.usage_limit ?? 0;
              const usedQuota = p5Admin.used_traffic ?? p5Admin.lifetime_used_traffic ?? 0;
              const remainingQuota = p5Admin.remaining_traffic !== null && p5Admin.remaining_traffic !== undefined
                ? p5Admin.remaining_traffic
                : (totalQuota > 0 ? Math.max(0, totalQuota - usedQuota) : null);
              return (
                <div className="p-4 bg-teal-50/70 rounded-xl border border-teal-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-teal-950">🛡️ وضعیت حساب و سهمیه پنل ۵ ({p5Admin.username})</h3>
                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-teal-100 text-teal-800">
                      {p5Admin.is_disabled ? 'غیرفعال' : 'فعال'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center pt-1">
                    <div className="bg-white p-2.5 rounded-xl border border-teal-100">
                      <p className="text-[11px] text-slate-500">سهمیه باقیمانده</p>
                      <p className="text-sm font-bold font-mono text-emerald-700 mt-0.5">
                        {remainingQuota !== null
                          ? `${(remainingQuota / (1024 * 1024 * 1024)).toFixed(2)} GB`
                          : 'نامحدود'}
                      </p>
                    </div>
                    <div className="bg-white p-2.5 rounded-xl border border-teal-100">
                      <p className="text-[11px] text-slate-500">سقف کل سهمیه</p>
                      <p className="text-sm font-bold font-mono text-slate-800 mt-0.5">
                        {totalQuota > 0 ? `${(totalQuota / (1024 * 1024 * 1024)).toFixed(2)} GB` : 'نامحدود'}
                      </p>
                    </div>
                    <div className="bg-white p-2.5 rounded-xl border border-teal-100">
                      <p className="text-[11px] text-slate-500">کل مصرف ثبت‌شده</p>
                      <p className="text-sm font-bold font-mono text-amber-700 mt-0.5">
                        {`${(usedQuota / (1024 * 1024 * 1024)).toFixed(2)} GB`}
                      </p>
                    </div>
                    <div className="bg-white p-2.5 rounded-xl border border-teal-100">
                      <p className="text-[11px] text-slate-500">کاربران / آنلاین</p>
                      <p className="text-sm font-bold font-mono text-indigo-700 mt-0.5">
                        {p5Sys
                          ? `${p5Sys.active_users ?? p5Sys.users_active ?? p5Sys.total_user ?? 0} / ${p5Sys.online_users ?? 0}`
                          : (p5Admin.total_users ?? p5Admin.users_count ?? '—')}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Response Output Card */}
            {panel5TestResult && (
              <div className={`p-4 rounded-xl border space-y-2.5 transition ${panel5TestResult.success ? 'bg-emerald-50/70 border-emerald-300 text-emerald-950' : 'bg-rose-50/70 border-rose-300 text-rose-950'}`}>
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-sm flex items-center gap-2">
                    <span>{panel5TestResult.success ? '✅' : '❌'}</span>
                    <span>نتیجه تست اتصال پنل ۵ (پاسارگاد)</span>
                  </h4>
                  <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${panel5TestResult.success ? 'bg-emerald-200 text-emerald-900' : 'bg-rose-200 text-rose-900'}`}>
                    {panel5TestResult.success ? 'اتصال موفق' : 'خطا در اتصال'}
                  </span>
                </div>
                <p className="text-xs font-semibold">{panel5TestResult.message}</p>
              </div>
            )}

            {/* Groups / Inbounds List */}
            {panel5Inbounds.length > 0 && (
              <div className="p-4 bg-emerald-50/60 rounded-xl border border-emerald-200 space-y-3">
                <h3 className="text-sm font-bold text-emerald-950 flex items-center gap-2">
                  <span>📡</span> گروه‌های مجاز پنل ۵ ({panel5Inbounds.length} گروه)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                  {panel5Inbounds.map((ib: any) => (
                    <div key={ib.id} className="p-2.5 bg-white rounded-lg border border-emerald-200 text-xs flex items-center justify-between shadow-xs">
                      <div>
                        <p className="font-bold text-slate-800">{ib.remark || ib.name || `Group #${ib.id}`}</p>
                        <p className="text-[11px] text-slate-500 font-mono">PasarGuard Group</p>
                      </div>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                        ID: {ib.id}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-2 border-t flex justify-end">
              <button
                onClick={savePanel5Settings}
                disabled={panel5Saving}
                className="bg-emerald-600 hover:bg-emerald-700 text-white px-6 py-2.5 rounded-xl font-bold text-sm transition flex items-center shadow-md shadow-emerald-600/20"
              >
                <Save className="w-4 h-4 ml-2" /> ذخیره مشخصات پنل ۵
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 6: Panel 6 (PasarGuard 2) */}
      {activeSection === 'panel6' && (
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-6">
          <div className="flex items-center justify-between border-b pb-4 border-slate-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-lime-50 border border-lime-200 flex items-center justify-center text-lime-700 font-bold">
                P6
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-800">مشخصات و اتصال پنل ۶ (پاسارگاد ۲ / PasarGuard 2)</h2>
                <p className="text-xs text-slate-500">پیکربندی آدرس داشبورد پاسارگاد ۲، نام کاربری، رمز عبور، API Key و گروه‌های فروش</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer bg-slate-100 px-3 py-1.5 rounded-xl">
                <input
                  type="checkbox"
                  checked={panel6Data.enabled !== false}
                  onChange={e => setState({
                    ...state,
                    panel6: { ...panel6Data, enabled: e.target.checked }
                  })}
                  className="rounded border-slate-300 text-lime-600 focus:ring-lime-500"
                />
                فعال بودن پنل ۶
              </label>
              <span className="bg-lime-50 text-lime-700 font-bold px-3 py-1 rounded-full text-xs border border-lime-200">
                PasarGuard 2 API
              </span>
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">آدرس کامل پنل پاسارگاد ۲ (URL)</label>
              <input
                type="text"
                value={panel6Data.url || ''}
                onChange={e => setState({
                  ...state,
                  panel6: { ...panel6Data, url: e.target.value }
                })}
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-lime-500 font-mono text-sm text-left bg-slate-50/50"
                dir="ltr"
                placeholder="https://panel2.domain.ir/dashboard/"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">نام کاربری ورود به پنل ۶</label>
                <input
                  type="text"
                  value={panel6Data.username || ''}
                  onChange={e => setState({
                    ...state,
                    panel6: { ...panel6Data, username: e.target.value }
                  })}
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-lime-500 text-sm font-mono text-left"
                  placeholder="username"
                  dir="ltr"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">رمز عبور ورود به پنل ۶</label>
                <input
                  type="password"
                  value={panel6Data.password || ''}
                  onChange={e => setState({
                    ...state,
                    panel6: { ...panel6Data, password: e.target.value }
                  })}
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-lime-500 text-sm"
                  placeholder="••••••••"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">کلید API پنل ۶ (x-api-key)</label>
                <input
                  type="password"
                  value={panel6Data.apiKey || ''}
                  onChange={e => setState({
                    ...state,
                    panel6: { ...panel6Data, apiKey: e.target.value }
                  })}
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-lime-500 font-mono text-sm text-left bg-slate-50/50"
                  dir="ltr"
                  placeholder="pg_key_..."
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">دامنه پایه لینک‌های سابسکریپشن (اختیاری)</label>
                <input
                  type="text"
                  value={panel6Data.subUrlBase || ''}
                  onChange={e => setState({
                    ...state,
                    panel6: { ...panel6Data, subUrlBase: e.target.value }
                  })}
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-lime-500 font-mono text-sm text-left bg-slate-50/50"
                  dir="ltr"
                  placeholder="https://sub2.domain.com"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <button
                onClick={testPanel6Connection}
                disabled={panel6Testing}
                className="flex-1 min-w-[180px] bg-slate-900 text-white px-4 py-2.5 rounded-xl hover:bg-slate-800 transition flex items-center justify-center font-bold text-sm shadow-sm"
              >
                <Zap className="w-4 h-4 ml-2 text-lime-400" /> {panel6Testing ? 'در حال تست...' : 'تست آنلاین اتصال و سهمیه پنل ۶'}
              </button>
              <button
                onClick={loadPanel6Inbounds}
                disabled={panel6LoadingInbounds}
                className="flex-1 min-w-[160px] bg-lime-600 text-white px-4 py-2.5 rounded-xl hover:bg-lime-700 transition flex items-center justify-center font-bold text-sm shadow-sm"
              >
                <RefreshCw className={`w-4 h-4 ml-2 ${panel6LoadingInbounds ? 'animate-spin' : ''}`} /> دریافت گروه‌های پنل ۶
              </button>
              <button
                onClick={loadPanel6Info}
                disabled={panel6LoadingInfo}
                className="flex-1 min-w-[160px] bg-teal-600 text-white px-4 py-2.5 rounded-xl hover:bg-teal-700 transition flex items-center justify-center font-bold text-sm shadow-sm"
              >
                <RefreshCw className={`w-4 h-4 ml-2 ${panel6LoadingInfo ? 'animate-spin' : ''}`} /> بروزرسانی آمار نماینده
              </button>
            </div>

            {/* Admin Quota & System Stats */}
            {(() => {
              const p6Admin = panel6Info?.adminInfo || panel6Info?.admin;
              const p6Sys = panel6Info?.systemStats || panel6Info?.system;
              if (!p6Admin) return null;
              const totalQuota = p6Admin.data_limit ?? p6Admin.usage_limit ?? 0;
              const usedQuota = p6Admin.used_traffic ?? p6Admin.lifetime_used_traffic ?? 0;
              const remainingQuota = p6Admin.remaining_traffic !== null && p6Admin.remaining_traffic !== undefined
                ? p6Admin.remaining_traffic
                : (totalQuota > 0 ? Math.max(0, totalQuota - usedQuota) : null);
              return (
                <div className="p-4 bg-lime-50/70 rounded-xl border border-lime-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-lime-950">🛡️ وضعیت حساب و سهمیه پنل ۶ ({p6Admin.username})</h3>
                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-lime-100 text-lime-800">
                      {p6Admin.is_disabled ? 'غیرفعال' : 'فعال'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center pt-1">
                    <div className="bg-white p-2.5 rounded-xl border border-lime-100">
                      <p className="text-[11px] text-slate-500">سهمیه باقیمانده</p>
                      <p className="text-sm font-bold font-mono text-emerald-700 mt-0.5">
                        {remainingQuota !== null
                          ? `${(remainingQuota / (1024 * 1024 * 1024)).toFixed(2)} GB`
                          : 'نامحدود'}
                      </p>
                    </div>
                    <div className="bg-white p-2.5 rounded-xl border border-lime-100">
                      <p className="text-[11px] text-slate-500">سقف کل سهمیه</p>
                      <p className="text-sm font-bold font-mono text-slate-800 mt-0.5">
                        {totalQuota > 0 ? `${(totalQuota / (1024 * 1024 * 1024)).toFixed(2)} GB` : 'نامحدود'}
                      </p>
                    </div>
                    <div className="bg-white p-2.5 rounded-xl border border-lime-100">
                      <p className="text-[11px] text-slate-500">کل مصرف ثبت‌شده</p>
                      <p className="text-sm font-bold font-mono text-amber-700 mt-0.5">
                        {`${(usedQuota / (1024 * 1024 * 1024)).toFixed(2)} GB`}
                      </p>
                    </div>
                    <div className="bg-white p-2.5 rounded-xl border border-lime-100">
                      <p className="text-[11px] text-slate-500">کاربران / آنلاین</p>
                      <p className="text-sm font-bold font-mono text-indigo-700 mt-0.5">
                        {p6Sys
                          ? `${p6Sys.active_users ?? p6Sys.users_active ?? p6Sys.total_user ?? 0} / ${p6Sys.online_users ?? 0}`
                          : (p6Admin.total_users ?? p6Admin.users_count ?? '—')}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Response Output Card */}
            {panel6TestResult && (
              <div className={`p-4 rounded-xl border space-y-2.5 transition ${panel6TestResult.success ? 'bg-lime-50/70 border-lime-300 text-lime-950' : 'bg-rose-50/70 border-rose-300 text-rose-950'}`}>
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-sm flex items-center gap-2">
                    <span>{panel6TestResult.success ? '✅' : '❌'}</span>
                    <span>نتیجه تست اتصال پنل ۶ (پاسارگاد ۲)</span>
                  </h4>
                  <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${panel6TestResult.success ? 'bg-lime-200 text-lime-900' : 'bg-rose-200 text-rose-900'}`}>
                    {panel6TestResult.success ? 'اتصال موفق' : 'خطا در اتصال'}
                  </span>
                </div>
                <p className="text-xs font-semibold">{panel6TestResult.message}</p>
              </div>
            )}

            {/* Groups / Inbounds List */}
            {panel6Inbounds.length > 0 && (
              <div className="p-4 bg-lime-50/60 rounded-xl border border-lime-200 space-y-3">
                <h3 className="text-sm font-bold text-lime-950 flex items-center gap-2">
                  <span>📡</span> گروه‌های مجاز پنل ۶ ({panel6Inbounds.length} گروه)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                  {panel6Inbounds.map((ib: any) => (
                    <div key={ib.id} className="p-2.5 bg-white rounded-lg border border-lime-200 text-xs flex items-center justify-between shadow-xs">
                      <div>
                        <p className="font-bold text-slate-800">{ib.remark || ib.name || `Group #${ib.id}`}</p>
                        <p className="text-[11px] text-slate-500 font-mono">PasarGuard 2 Group</p>
                      </div>
                      <span className="px-2 py-0.5 rounded-full bg-lime-100 text-lime-800 text-[10px] font-bold">
                        ID: {ib.id}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-2 border-t flex justify-end">
              <button
                onClick={savePanel6Settings}
                disabled={panel6Saving}
                className="bg-lime-600 hover:bg-lime-700 text-white px-6 py-2.5 rounded-xl font-bold text-sm transition flex items-center shadow-md shadow-lime-600/20"
              >
                <Save className="w-4 h-4 ml-2" /> ذخیره مشخصات پنل ۶
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 3: General & Telegram Bot Settings */}
      {activeSection === 'general' && (
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-6">
          <div className="flex items-center gap-3 border-b pb-4 border-slate-100">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600 font-bold">
              <Send className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-800">تنظیمات عمومی، ربات تلگرام و تست رایگان</h2>
              <p className="text-xs text-slate-500">پیکربندی توکن بات تلگرام، ادمین‌ها، شماره کارت و مدیریت تست رایگان</p>
            </div>
          </div>

          <div className="space-y-5">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">توکن ربات تلگرام (Telegram Bot Token)</label>
              <input 
                type="password" 
                value={state.botToken || ''} 
                onChange={e => setState({...state, botToken: e.target.value})} 
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 font-mono text-sm text-left bg-slate-50/50" 
                dir="ltr" 
                placeholder="123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11" 
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">شناسه عددی ادمین‌های اصلی (با کاما انگلیسی , جدا کنید)</label>
              <input 
                type="text" 
                value={adminIdsStr} 
                onChange={e => setAdminIdsStr(e.target.value)} 
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 font-mono text-sm text-left bg-slate-50/50" 
                dir="ltr" 
                placeholder="51239241, 14023924" 
              />
            </div>

            {/* Free test card */}
            <div className="bg-slate-50/80 p-5 rounded-xl border border-slate-200 space-y-4">
              <div className="flex items-center justify-between border-b pb-3 border-slate-200">
                <div>
                  <h3 className="text-sm font-bold text-slate-800">⚙️ تنظیمات سرویس تست رایگان (Free Trial)</h3>
                  <p className="text-xs text-slate-500">مشخص کنید کانفیگ‌های تست رایگان روی کدام پنل ساخته شوند.</p>
                </div>
                <select 
                  value={state.freeTestEnabled !== false ? 'true' : 'false'} 
                  onChange={e => setState({...state, freeTestEnabled: e.target.value === 'true'})} 
                  className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-bold bg-white"
                >
                  <option value="true">✅ تست فعال</option>
                  <option value="false">❌ تست غیرفعال</option>
                </select>
              </div>

              <div className="space-y-4">
                {/* Multi-panel checkboxes for default free test */}
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <label className="block text-xs font-bold text-slate-700">
                      🌐 پنل‌های فعال همزمان برای تست رایگان پیش‌فرض (می‌توانید چند پنل یا همه ۶ پنل را همزمان انتخاب کنید):
                    </label>
                    <button
                      type="button"
                      onClick={() => setState({ ...state, freeTestPanel: 'all' })}
                      className={`px-3 py-1 rounded-lg text-[11px] font-bold border transition ${
                        state.freeTestPanel === 'all'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white text-indigo-700 border-indigo-300 hover:bg-indigo-50'
                      }`}
                    >
                      {state.freeTestPanel === 'all' ? '✅ همه ۶ پنل فعال است' : '🚀 فعال کردن همه ۶ پنل'}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {[
                      { key: 'sanaei', label: '🔵 سنایی (Sanaei)', activeClass: 'bg-blue-50 border-blue-400 text-blue-800' },
                      { key: 'rebecca', label: '🟣 ربکا (Rebecca)', activeClass: 'bg-purple-50 border-purple-400 text-purple-800' },
                      { key: 'mrocean', label: '🌊 مستر اوشن', activeClass: 'bg-cyan-50 border-cyan-400 text-cyan-800' },
                      { key: 'panel4', label: '🔸 پنل ۴ (Panel 4)', activeClass: 'bg-amber-50 border-amber-400 text-amber-800' },
                      { key: 'panel5', label: '🛡️ پاسارگاد (پنل ۵)', activeClass: 'bg-emerald-50 border-emerald-400 text-emerald-800' },
                      { key: 'panel6', label: '🛡️ پاسارگاد ۲ (پنل ۶)', activeClass: 'bg-lime-50 border-lime-400 text-lime-800' }
                    ].map(p => {
                      const selectedPanels = parsePanelTokensClient(state.freeTestPanel || 'sanaei');
                      const isChecked = selectedPanels.includes(p.key);
                      return (
                        <label
                          key={p.key}
                          className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-bold cursor-pointer transition select-none ${
                            isChecked ? p.activeClass : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={(e) => {
                              let next = e.target.checked
                                ? [...selectedPanels, p.key]
                                : selectedPanels.filter(k => k !== p.key);
                              if (next.length === 0) next = [p.key];
                              setState({ ...state, freeTestPanel: buildPanelTypeClient(next) });
                            }}
                            className="rounded w-4 h-4 accent-indigo-600"
                          />
                          <span>{p.label}</span>
                        </label>
                      );
                    })}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    پنل‌های انتخابی فعلی: <span className="font-bold text-indigo-700">{formatPanelTypeFaClient(state.freeTestPanel)}</span>
                  </p>
                </div>

                {/* Auto product group & per-panel user selection modes */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <label className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition ${state.freeTestUseProductCategories !== false ? 'bg-indigo-50/70 border-indigo-300' : 'bg-white border-slate-200'}`}>
                    <input
                      type="checkbox"
                      checked={state.freeTestUseProductCategories !== false}
                      onChange={e => setState({ ...state, freeTestUseProductCategories: e.target.checked })}
                      className="mt-0.5 rounded w-4 h-4 accent-indigo-600"
                    />
                    <div className="space-y-0.5">
                      <span className="block text-xs font-bold text-slate-800">🗂️ انتخاب گروه محصول توسط کاربر هنگام تست</span>
                      <span className="block text-[11px] text-slate-500">
                        همه گروه‌های محصول فعال شما ({(state.categories || []).filter((c: any) => c && !c.disabled).length} گروه) به‌صورت خودکار برای انتخاب کاربر در ربات و پرتال همکار نمایش داده می‌شوند.
                      </span>
                    </div>
                  </label>

                  <label className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition ${state.freeTestSplitPanels ? 'bg-emerald-50/70 border-emerald-300' : 'bg-white border-slate-200'}`}>
                    <input
                      type="checkbox"
                      checked={Boolean(state.freeTestSplitPanels)}
                      onChange={e => setState({ ...state, freeTestSplitPanels: e.target.checked })}
                      className="mt-0.5 rounded w-4 h-4 accent-emerald-600"
                    />
                    <div className="space-y-0.5">
                      <span className="block text-xs font-bold text-slate-800">🔀 انتخاب پنل به‌صورت مجزا توسط کاربر</span>
                      <span className="block text-[11px] text-slate-500">
                        اگر چند پنل بالا فعال باشند، هر پنل به‌صورت یک گزینه مستقل (مثلاً پاسارگاد، سنایی و...) برای انتخاب کاربر در تست نمایش داده می‌شود.
                      </span>
                    </div>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">حجم تست پیش‌فرض (گیگابایت)</label>
                    <input 
                      type="number" 
                      step="0.1"
                      value={state.freeTestVolumeGb ?? 1} 
                      onChange={e => setState({...state, freeTestVolumeGb: e.target.value})} 
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold bg-white" 
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">مدت اعتبار پیش‌فرض (روز)</label>
                    <input 
                      type="number" 
                      value={state.freeTestDurationDays ?? 1} 
                      onChange={e => setState({...state, freeTestDurationDays: e.target.value})} 
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold bg-white" 
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">🔢 تعداد تست مجاز هر کاربر عادی</label>
                    <input 
                      type="number" 
                      min={-1}
                      value={state.freeTestMaxPerUser ?? 1} 
                      onChange={e => setState({...state, freeTestMaxPerUser: e.target.value === '' ? 1 : Number(e.target.value)})} 
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold bg-white" 
                    />
                    <p className="text-[10px] text-slate-400 mt-0.5">پیش‌فرض: ۱ بار | ۰ = نامحدود | ۱- = مسدود</p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">🤝 سهمیه پیش‌فرض تست هر همکار</label>
                    <input 
                      type="number" 
                      min={-1}
                      value={state.freeTestDefaultSellerQuota ?? 0} 
                      onChange={e => setState({...state, freeTestDefaultSellerQuota: e.target.value === '' ? 0 : Number(e.target.value)})} 
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold bg-white" 
                    />
                    <p className="text-[10px] text-slate-400 mt-0.5">۰ = نامحدود | ۱- = غیرفعال | عدد = سقف کل</p>
                  </div>
                </div>
              </div>

              {/* Simultaneous Multi-Panel & Category/Group Free Test Options Manager */}
              <div className="bg-white p-4 rounded-xl border border-indigo-200/80 space-y-4 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <div>
                    <h4 className="text-xs sm:text-sm font-bold text-indigo-900">
                      🗂️ تعریف گروه‌ها و پلن‌های تست رایگان همزمان (اقتصادی / VIP / چند پنل)
                    </h4>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      می‌توانید برای هر گروه (مثلاً گروه اقتصادی، VIP و...) همزمان یک یا چند پنل فعال تعریف کنید تا کاربر یا همکار هنگام دریافت تست، گروه دلخواه را انتخاب کند.
                    </p>
                  </div>
                  <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                    {(state.freeTestOptions || []).filter((o: any) => o && o.enabled !== false).length} گروه فعال
                  </span>
                </div>

                {/* Builder form */}
                <div
                  ref={ftOptFormRef}
                  className={`p-3.5 rounded-xl border space-y-3 scroll-mt-32 transition-all ${
                    editingFtOptId ? 'bg-amber-50/70 border-amber-400 ring-2 ring-amber-200' : 'bg-slate-50/90 border-slate-200'
                  }`}
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">انتخاب از دسته‌بندی محصولات (اختیاری)</label>
                      <select
                        value={ftOptCategoryId}
                        onChange={(e) => {
                          const cid = e.target.value;
                          setFtOptCategoryId(cid);
                          const cat = (state.categories || []).find((c: any) => String(c.id) === cid);
                          if (cat && !ftOptName.trim()) {
                            setFtOptName(cat.name);
                          }
                        }}
                        className="w-full px-2.5 py-2 border border-slate-300 rounded-lg text-xs bg-white font-semibold"
                      >
                        <option value="">-- گروه سفارشی / بدون اتصال به دسته --</option>
                        {(state.categories || []).map((cat: any) => (
                          <option key={cat.id} value={cat.id}>{cat.name}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">عنوان گروه تست (نمایش به کاربر)</label>
                      <input
                        type="text"
                        value={ftOptName}
                        onChange={e => setFtOptName(e.target.value)}
                        placeholder="مثلاً: گروه اقتصادی یا گروه VIP"
                        className="w-full px-2.5 py-2 border border-slate-300 rounded-lg text-xs bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">حجم تست (گیگابایت)</label>
                      <input
                        type="number"
                        step="0.1"
                        value={ftOptVolGb}
                        onChange={e => setFtOptVolGb(e.target.value)}
                        className="w-full px-2.5 py-2 border border-slate-300 rounded-lg text-xs bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">مدت تست (روز)</label>
                      <input
                        type="number"
                        value={ftOptDays}
                        onChange={e => setFtOptDays(e.target.value)}
                        className="w-full px-2.5 py-2 border border-slate-300 rounded-lg text-xs bg-white font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                      <label className="block text-[11px] font-bold text-slate-700">پنل‌های همزمان برای این گروه تست:</label>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setFtOptPanels(['sanaei', 'rebecca', 'mrocean', 'panel4', 'panel5', 'panel6'])}
                          className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold hover:bg-emerald-100"
                        >
                          🚀 انتخاب همه ۶ پنل
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {[
                        { key: 'sanaei', label: '🔵 سنایی' },
                        { key: 'rebecca', label: '🟣 ربکا' },
                        { key: 'mrocean', label: '🌊 مستر اوشن' },
                        { key: 'panel4', label: '🔸 پنل ۴' },
                        { key: 'panel5', label: '🛡️ پاسارگاد (پنل ۵)' },
                        { key: 'panel6', label: '🛡️ پاسارگاد ۲ (پنل ۶)' }
                      ].map(p => {
                        const checked = ftOptPanels.includes(p.key);
                        return (
                          <label
                            key={p.key}
                            className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs font-bold cursor-pointer transition ${
                              checked ? 'bg-indigo-50 border-indigo-400 text-indigo-800' : 'bg-white border-slate-200 text-slate-600'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={e => {
                                setFtOptPanels(prev =>
                                  e.target.checked
                                    ? Array.from(new Set([...prev, p.key]))
                                    : prev.filter(k => k !== p.key)
                                );
                              }}
                              className="w-4 h-4 accent-indigo-600"
                            />
                            <span>{p.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">اینباندهای سنایی (اختیاری، با کاما)</label>
                      <input
                        type="text"
                        value={ftOptSanaeiIds}
                        onChange={e => setFtOptSanaeiIds(e.target.value)}
                        dir="ltr"
                        placeholder="مثلاً: 1, 2"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">تگ‌های ربکا (اختیاری، با کاما)</label>
                      <input
                        type="text"
                        value={ftOptRebeccaTags}
                        onChange={e => setFtOptRebeccaTags(e.target.value)}
                        dir="ltr"
                        placeholder="مثلاً: vless-tcp"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">سرویس/اینباند پنل ۴ (اختیاری، با کاما)</label>
                      <input
                        type="text"
                        value={ftOptPanel4Ids}
                        onChange={e => setFtOptPanel4Ids(e.target.value)}
                        dir="ltr"
                        placeholder="مثلاً: 4"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">گروه‌های پاسارگاد / پنل ۵ (اختیاری)</label>
                      <input
                        type="text"
                        value={ftOptPanel5Ids}
                        onChange={e => setFtOptPanel5Ids(e.target.value)}
                        dir="ltr"
                        placeholder="مثلاً: 24, 25"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">گروه‌های پاسارگاد ۲ / پنل ۶ (اختیاری)</label>
                      <input
                        type="text"
                        value={ftOptPanel6Ids}
                        onChange={e => setFtOptPanel6Ids(e.target.value)}
                        dir="ltr"
                        placeholder="مثلاً: 24, 25"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono bg-white"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleSaveFreeTestOption}
                      className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition shadow-xs"
                    >
                      {editingFtOptId ? '💾 ذخیره ویرایش گروه تست' : '➕ افزودن گروه تست همزمان'}
                    </button>
                    {editingFtOptId && (
                      <button
                        type="button"
                        onClick={resetFtOptForm}
                        className="px-3 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg text-xs font-bold transition"
                      >
                        انصراف از ویرایش
                      </button>
                    )}
                  </div>
                </div>

                {/* Existing options list */}
                {Array.isArray(state.freeTestOptions) && state.freeTestOptions.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {state.freeTestOptions.map((opt: any) => {
                      const linkedCat = (state.categories || []).find((c: any) => String(c.id) === String(opt.categoryId));
                      const isActive = opt.enabled !== false;
                      return (
                        <div
                          key={opt.id}
                          className={`p-3 rounded-xl border flex flex-col justify-between gap-2 transition ${
                            isActive ? 'bg-indigo-50/40 border-indigo-200' : 'bg-slate-50 border-slate-200 opacity-65'
                          }`}
                        >
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-slate-900 text-xs sm:text-sm">🎁 {opt.name}</span>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${isActive ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}>
                                {isActive ? 'فعال' : 'غیرفعال'}
                              </span>
                            </div>
                            {linkedCat && (
                              <p className="text-[11px] text-indigo-700 font-semibold">🗂️ متصل به دسته: {linkedCat.name}</p>
                            )}
                            <p className="text-[11px] text-slate-600">
                              🌐 پنل‌ها: <b>{formatPanelTypeFaClient(opt.panelType)}</b>
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono">
                              📊 {opt.volumeGb} GB | ⏳ {opt.durationDays} روز
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200/70">
                            <button
                              type="button"
                              onClick={() => handleToggleFreeTestOption(opt.id)}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white border border-slate-300 hover:bg-slate-100 text-slate-700"
                            >
                              {isActive ? '⏸ غیرفعال' : '▶️ فعال‌سازی'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleEditFreeTestOption(opt)}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 text-indigo-700"
                            >
                              ✏️ ویرایش
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteFreeTestOption(opt.id)}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700"
                            >
                              🗑 حذف
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-400 text-center py-2">
                    هنوز گروه تست جداگانه‌ای تعریف نشده است؛ در این حالت از تنظیمات تست پیش‌فرض بالا استفاده می‌شود.
                  </p>
                )}
              </div>

              {/* Free test specific inbounds */}
              <div className="space-y-4 pt-3 border-t border-slate-200">
                {/* Sanaei Inbounds Selector */}
                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1 flex items-center justify-between">
                    <span>🔵 انتخاب اینباندهای اختصاصی تست رایگان سنایی:</span>
                    {inbounds.length > 0 && (
                      <span className="text-[11px] text-blue-600 font-normal">
                        ({(state.freeTestInboundIds || []).length} اینباند انتخاب شده)
                      </span>
                    )}
                  </label>

                  {inbounds.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 p-3 bg-white rounded-xl border border-slate-200 max-h-48 overflow-y-auto mb-2">
                      {inbounds.map((ib: any) => {
                        const currentIds: number[] = Array.isArray(state.freeTestInboundIds) ? state.freeTestInboundIds : (state.freeTestInboundId ? [Number(state.freeTestInboundId)] : []);
                        const isChecked = currentIds.includes(ib.id);
                        return (
                          <label key={ib.id} className={`flex items-center gap-2 p-2 rounded-lg border text-xs cursor-pointer transition ${isChecked ? 'bg-blue-50/80 border-blue-300' : 'bg-slate-50 border-slate-200 hover:bg-slate-100'}`}>
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                let updated = [...currentIds];
                                if (e.target.checked) {
                                  if (!updated.includes(ib.id)) updated.push(ib.id);
                                } else {
                                  updated = updated.filter(id => id !== ib.id);
                                }
                                setState({
                                  ...state,
                                  freeTestInboundId: updated.length > 0 ? updated[0] : undefined,
                                  freeTestInboundIds: updated
                                });
                              }}
                              className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 w-4 h-4"
                            />
                            <div className="flex flex-col overflow-hidden">
                              <span className="font-bold text-slate-800 truncate">{ib.remark}</span>
                              <span className="text-[10px] text-slate-500 font-mono">Port: {ib.port} | ID: {ib.id} ({ib.protocol})</span>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-400 mb-1">💡 جهت انتخاب تیک‌زدنی اینباندهای سنایی، ابتدا در زبانه «تنظیمات پنل سنایی» روی «واکشی لیست اینباندها» کلیک فرمایید.</p>
                  )}

                  <input 
                    type="text" 
                    value={
                      Array.isArray(state.freeTestInboundIds) && state.freeTestInboundIds.length > 0
                        ? state.freeTestInboundIds.join(', ')
                        : (state.freeTestInboundId || '')
                    } 
                    onChange={e => {
                      const val = e.target.value;
                      const nums = val.split(',').map(n => parseInt(n.trim())).filter(n => !isNaN(n));
                      setState({
                        ...state, 
                        freeTestInboundId: nums.length > 0 ? nums[0] : undefined,
                        freeTestInboundIds: nums
                      });
                    }} 
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-xl text-xs font-mono bg-white" 
                    dir="ltr"
                    placeholder="ورودی دستی (مثلاً: 34 یا 1, 2, 34)"
                  />
                  <p className="text-[11px] text-slate-400 mt-0.5">آیدی‌های تعیین‌شده برای تست رایگان سنایی (در صورت خالی بودن از اینباند اصلی استفاده می‌شود).</p>
                </div>

                {/* Rebecca Inbounds Selector */}
                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1 flex items-center justify-between">
                    <span>🟣 انتخاب اینباند/تگ‌های اختصاصی تست رایگان ربکا:</span>
                    {rebeccaInbounds.length > 0 && (
                      <span className="text-[11px] text-purple-600 font-normal">
                        ({(state.freeTestRebeccaTags || []).length} تگ انتخاب شده)
                      </span>
                    )}
                  </label>

                  {rebeccaInbounds.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 p-3 bg-white rounded-xl border border-slate-200 max-h-48 overflow-y-auto mb-2">
                      {rebeccaInbounds.map((ib: any) => {
                        const tag = ib.tag || ib.remark || String(ib.id);
                        const currentTags: string[] = Array.isArray(state.freeTestRebeccaTags) ? state.freeTestRebeccaTags : [];
                        const isChecked = currentTags.includes(tag);
                        return (
                          <label key={tag} className={`flex items-center gap-2 p-2 rounded-lg border text-xs cursor-pointer transition ${isChecked ? 'bg-purple-50/80 border-purple-300' : 'bg-slate-50 border-slate-200 hover:bg-slate-100'}`}>
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                let updated = [...currentTags];
                                if (e.target.checked) {
                                  if (!updated.includes(tag)) updated.push(tag);
                                } else {
                                  updated = updated.filter(t => t !== tag);
                                }
                                setState({
                                  ...state,
                                  freeTestRebeccaTags: updated,
                                  freeTestRebeccaInbounds: updated
                                });
                              }}
                              className="rounded border-slate-300 text-purple-600 focus:ring-purple-500 w-4 h-4"
                            />
                            <div className="flex flex-col overflow-hidden">
                              <span className="font-bold text-slate-800 truncate">{tag}</span>
                              <span className="text-[10px] text-slate-500 font-mono">{ib.protocol} / {ib.network || 'default'}</span>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-400 mb-1">💡 جهت انتخاب تیک‌زدنی اینباندهای ربکا، ابتدا در زبانه «تنظیمات پنل ربکا» روی «واکشی اینباندهای ربکا» کلیک فرمایید.</p>
                  )}

                  <input 
                    type="text" 
                    value={
                      Array.isArray(state.freeTestRebeccaTags) && state.freeTestRebeccaTags.length > 0
                        ? state.freeTestRebeccaTags.join(', ')
                        : (Array.isArray(state.freeTestRebeccaInbounds) ? state.freeTestRebeccaInbounds.join(', ') : (state.freeTestRebeccaTags || ''))
                    } 
                    onChange={e => {
                      const tags = e.target.value.split(',').map(t => t.trim()).filter(Boolean);
                      setState({
                        ...state, 
                        freeTestRebeccaTags: tags,
                        freeTestRebeccaInbounds: tags
                      });
                    }} 
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-xl text-xs font-mono bg-white" 
                    dir="ltr"
                    placeholder="ورودی دستی (مثلاً: vless-tcp, shadowsocks-tcp)"
                  />
                  <p className="text-[11px] text-slate-400 mt-0.5">تگ‌های تعیین‌شده برای تست رایگان ربکا (در صورت خالی بودن همه اینباندها استفاده می‌شوند).</p>
                </div>

                {/* Panel 4 Inbounds Input */}
                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1">
                    🔸 شناسه سرویس/اینباند اختصاصی تست رایگان پنل ۴ (اختیاری):
                  </label>
                  <input
                    type="text"
                    value={
                      Array.isArray(state.freeTestPanel4InboundIds) && state.freeTestPanel4InboundIds.length > 0
                        ? state.freeTestPanel4InboundIds.join(', ')
                        : ''
                    }
                    onChange={e => {
                      const ids = e.target.value.split(',').map(s => s.trim()).filter(Boolean).map(s => isNaN(Number(s)) ? s : Number(s));
                      setState({ ...state, freeTestPanel4InboundIds: ids });
                    }}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-xl text-xs font-mono bg-white"
                    dir="ltr"
                    placeholder="ورودی دستی (مثلاً: 4 یا 4, 7)"
                  />
                  <p className="text-[11px] text-slate-400 mt-0.5">در صورت خالی بودن، از سرویس/اینباند پیش‌فرض پنل ۴ استفاده می‌شود.</p>
                </div>

                {/* Panel 5 Groups Input */}
                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1 flex items-center justify-between">
                    <span>🛡️ گروه‌های اختصاصی تست رایگان پنل ۵ (پاسارگاد - اختیاری):</span>
                    {panel5Inbounds.length > 0 && (
                      <span className="text-[11px] text-emerald-600 font-normal">
                        ({(state.freeTestPanel5InboundIds || []).length} گروه انتخاب شده)
                      </span>
                    )}
                  </label>
                  {panel5Inbounds.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 p-2.5 bg-white rounded-xl border border-slate-200 max-h-40 overflow-y-auto mb-2">
                      {panel5Inbounds.map((ib: any) => {
                        const curIds: number[] = Array.isArray(state.freeTestPanel5InboundIds) ? state.freeTestPanel5InboundIds : [];
                        const isChecked = curIds.includes(ib.id);
                        return (
                          <label key={ib.id} className={`flex items-center gap-2 p-2 rounded-lg border text-xs cursor-pointer transition ${isChecked ? 'bg-emerald-50/80 border-emerald-300' : 'bg-slate-50 border-slate-200 hover:bg-slate-100'}`}>
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={e => {
                                const updated = e.target.checked
                                  ? Array.from(new Set([...curIds, ib.id]))
                                  : curIds.filter(id => id !== ib.id);
                                setState({ ...state, freeTestPanel5InboundIds: updated });
                              }}
                              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 w-4 h-4"
                            />
                            <span className="font-bold text-slate-800 truncate">{ib.remark || ib.name} (ID: {ib.id})</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                  <input
                    type="text"
                    value={
                      Array.isArray(state.freeTestPanel5InboundIds) && state.freeTestPanel5InboundIds.length > 0
                        ? state.freeTestPanel5InboundIds.join(', ')
                        : ''
                    }
                    onChange={e => {
                      const ids = e.target.value.split(',').map(s => Number(s.trim())).filter(n => !isNaN(n) && n > 0);
                      setState({ ...state, freeTestPanel5InboundIds: ids });
                    }}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-xl text-xs font-mono bg-white"
                    dir="ltr"
                    placeholder="ورودی دستی شناسه گروه پاسارگاد (مثلاً: 24 یا 24, 25)"
                  />
                  <p className="text-[11px] text-slate-400 mt-0.5">در صورت خالی بودن، از گروه‌های پیش‌فرض پنل ۵ استفاده می‌شود.</p>
                </div>

                {/* Panel 6 Groups Input */}
                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1 flex items-center justify-between">
                    <span>🛡️ گروه‌های اختصاصی تست رایگان پنل ۶ (پاسارگاد ۲ - اختیاری):</span>
                    {panel6Inbounds.length > 0 && (
                      <span className="text-[11px] text-lime-700 font-normal">
                        ({(state.freeTestPanel6InboundIds || []).length} گروه انتخاب شده)
                      </span>
                    )}
                  </label>
                  {panel6Inbounds.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 p-2.5 bg-white rounded-xl border border-slate-200 max-h-40 overflow-y-auto mb-2">
                      {panel6Inbounds.map((ib: any) => {
                        const curIds: number[] = Array.isArray(state.freeTestPanel6InboundIds) ? state.freeTestPanel6InboundIds : [];
                        const isChecked = curIds.includes(ib.id);
                        return (
                          <label key={ib.id} className={`flex items-center gap-2 p-2 rounded-lg border text-xs cursor-pointer transition ${isChecked ? 'bg-lime-50/80 border-lime-300' : 'bg-slate-50 border-slate-200 hover:bg-slate-100'}`}>
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={e => {
                                const updated = e.target.checked
                                  ? Array.from(new Set([...curIds, ib.id]))
                                  : curIds.filter(id => id !== ib.id);
                                setState({ ...state, freeTestPanel6InboundIds: updated });
                              }}
                              className="rounded border-slate-300 text-lime-600 focus:ring-lime-500 w-4 h-4"
                            />
                            <span className="font-bold text-slate-800 truncate">{ib.remark || ib.name} (ID: {ib.id})</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                  <input
                    type="text"
                    value={
                      Array.isArray(state.freeTestPanel6InboundIds) && state.freeTestPanel6InboundIds.length > 0
                        ? state.freeTestPanel6InboundIds.join(', ')
                        : ''
                    }
                    onChange={e => {
                      const ids = e.target.value.split(',').map(s => Number(s.trim())).filter(n => !isNaN(n) && n > 0);
                      setState({ ...state, freeTestPanel6InboundIds: ids });
                    }}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-xl text-xs font-mono bg-white"
                    dir="ltr"
                    placeholder="ورودی دستی شناسه گروه پاسارگاد ۲ (مثلاً: 24 یا 24, 25)"
                  />
                  <p className="text-[11px] text-slate-400 mt-0.5">در صورت خالی بودن، از گروه‌های پیش‌فرض پنل ۶ استفاده می‌شود.</p>
                </div>
              </div>
            </div>

            {/* Financial & Support */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">شماره کارت بانکی (کارت به کارت)</label>
                <input 
                  type="text" 
                  value={state.cardNumber || ''} 
                  onChange={e => setState({...state, cardNumber: e.target.value})} 
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 font-mono text-sm text-left bg-slate-50/50" 
                  dir="ltr" 
                  placeholder="6037997912345678" 
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">نام صاحب حساب کارت</label>
                <input 
                  type="text" 
                  value={state.cardHolder || ''} 
                  onChange={e => setState({...state, cardHolder: e.target.value})} 
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 text-sm" 
                  placeholder="نام مدیریت" 
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">آیدی پشتیبانی تلگرام (بدون @)</label>
                <input 
                  type="text" 
                  value={state.supportUsername || ''} 
                  onChange={e => setState({...state, supportUsername: e.target.value})} 
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 font-mono text-sm text-left bg-slate-50/50" 
                  dir="ltr" 
                  placeholder="SupportAdmin" 
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">🌐 آدرس/دامنه پورتال همکاران (مستقل از دامنه ساب پنل‌ها)</label>
                <input 
                  type="text" 
                  value={state.portalDomain || ''} 
                  onChange={e => setState({...state, portalDomain: e.target.value})} 
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 font-mono text-sm text-left bg-slate-50/50" 
                  dir="ltr" 
                  placeholder="مثال: https://mybotdomain.com یا http://94.183.184.94:3000" 
                />
                <p className="text-[11px] text-slate-500 mt-1">آدرسی که هنگام لمس «پورتال بی‌نام» به همکار داده می‌شود (مستقل از دامنه ساب). در صورت خالی بودن از پورت سرور استفاده می‌شود.</p>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">🌐 دامنه لینک ساب یکپارچه ضد فیلتر (محصولات ترکیبی /sub/TOKEN)</label>
                <input
                  type="text"
                  value={state.unifiedSubDomain || ''}
                  onChange={e => setState({ ...state, unifiedSubDomain: e.target.value })}
                  className="w-full px-3.5 py-2.5 border border-indigo-300 rounded-xl focus:ring-2 focus:ring-indigo-500 font-mono text-sm text-left bg-indigo-50/30"
                  dir="ltr"
                  placeholder="مثال: https://templatetesti.shop"
                />
                <p className="text-[11px] text-slate-500 mt-1">دامنه‌ای که به این داشبورد (پورت ۳۰۰۰) متصل است. لینک یکپارچه محصولات ترکیبی با الگوی <code dir="ltr" className="bg-slate-100 px-1 rounded font-mono">/sub/TOKEN</code> روی این دامنه صادر می‌شود.</p>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">پاداش معرفی زیرمجموعه (تومان)</label>
                <input 
                  type="number" 
                  value={state.referralRewardToman || 0} 
                  onChange={e => setState({...state, referralRewardToman: e.target.value})} 
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 text-sm" 
                />
              </div>
            </div>

            {/* Custom Volume Pricing & Configuration for Sellers */}
            <div className="border border-indigo-100 bg-indigo-50/20 rounded-2xl p-4 sm:p-5 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-800 flex flex-wrap items-center gap-2">
                    <span>⚡ تنظیمات سفارش با حجم دلخواه همکاران (فروش بر اساس هر گیگ)</span>
                    <span className="text-[10px] bg-indigo-100 text-indigo-700 px-2 py-0.5 rounded-full font-bold">قیمت‌گذاری مجزای ۶ پنل</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">تعیین قیمت هر گیگابایت، نام نمایشی و فعال/غیرفعال بودن فروش حجم دلخواه به‌صورت جداگانه برای هر یک از ۶ پنل</p>
                </div>
                <label className="flex items-center cursor-pointer shrink-0">
                  <input 
                    type="checkbox" 
                    checked={state.customVolumeEnabled !== false} 
                    onChange={e => setState({...state, customVolumeEnabled: e.target.checked})} 
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 w-4 h-4" 
                  />
                  <span className="mr-2 text-xs font-bold text-slate-700">فعال بودن</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-1">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">💰 نرخ پایه پیش‌فرض هر گیگ (تومان)</label>
                  <input 
                    type="number" 
                    value={state.customVolumePricePerGb !== undefined ? state.customVolumePricePerGb : 3000} 
                    onChange={e => setState({...state, customVolumePricePerGb: Number(e.target.value)})} 
                    placeholder="مثال: ۳۰۰۰"
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 font-mono text-sm bg-white" 
                  />
                  <p className="text-[10px] text-slate-500 mt-1">نرخ پیش‌فرض برای پنل ترکیبی یا زمانی که نرخ اختصاصی وارد نشده</p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">🏢 پنل پیش‌فرض سفارشات دلخواه</label>
                  <select
                    value={state.customVolumePanelType || 'mrocean'}
                    onChange={e => setState({...state, customVolumePanelType: e.target.value})}
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 text-sm bg-white"
                  >
                    <option value="sanaei">🔵 سنایی (X-UI)</option>
                    <option value="rebecca">🟣 ربکا (Rebecca)</option>
                    <option value="mrocean">🌊 مستر اوشن (Mr Ocean)</option>
                    <option value="panel4">🔸 پنل ۴ (Panel 4)</option>
                    <option value="panel5">🛡️ پاسارگاد (پنل ۵)</option>
                    <option value="panel6">🛡️ پاسارگاد ۲ (پنل ۶)</option>
                    <option value="all">🚀 تمام پنل‌ها (ترکیبی)</option>
                  </select>
                  <p className="text-[10px] text-slate-500 mt-1">پنل انتخاب‌شده به‌صورت پیش‌فرض در پورتال و ربات</p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">⏳ مدت زمان پیش‌فرض (روز)</label>
                  <input 
                    type="number" 
                    value={state.customVolumeDefaultDays !== undefined ? state.customVolumeDefaultDays : 30} 
                    onChange={e => setState({...state, customVolumeDefaultDays: Number(e.target.value)})} 
                    placeholder="۳۰"
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 font-mono text-sm bg-white" 
                  />
                  <p className="text-[10px] text-slate-500 mt-1">اعتبار پیش‌فرض به روز</p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">📦 حداقل حجم قابل سفارش (گیگابایت)</label>
                  <input 
                    type="number" 
                    value={state.customVolumeMinGb !== undefined ? state.customVolumeMinGb : 1} 
                    onChange={e => setState({...state, customVolumeMinGb: Number(e.target.value)})} 
                    placeholder="۱"
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 font-mono text-sm bg-white" 
                  />
                  <p className="text-[10px] text-slate-500 mt-1">کف مجاز ثبت گیگابایت</p>
                </div>
              </div>

              {/* Per-Panel Independent Per-GB Pricing & Enable/Disable (All 5 Panels) */}
              <div className="pt-3 border-t border-indigo-100/90 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <h4 className="text-xs font-bold text-slate-800">
                    💎 قیمت‌گذاری و فروش جداگانه هر گیگابایت برای ۶ پنل
                  </h4>
                  <span className="text-[11px] text-slate-500">
                    هر پنل فعال به‌صورت مستقل با قیمت اختصاصی خود در پورتال همکار، ربات اصلی و ربات اختصاصی همکاران به فروش می‌رسد.
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {[
                    { key: 'sanaei', title: '🔵 سنایی (X-UI)', defaultLabel: 'سنایی (X-UI) 🔵', accent: 'border-sky-200 bg-sky-50/40' },
                    { key: 'rebecca', title: '🟣 ربکا (Rebecca)', defaultLabel: 'ربکا (Rebecca) 🟣', accent: 'border-violet-200 bg-violet-50/40' },
                    { key: 'mrocean', title: '🌊 مستر اوشن (Mr Ocean)', defaultLabel: 'مستر اوشن (Mr Ocean) 🌊', accent: 'border-cyan-200 bg-cyan-50/40' },
                    { key: 'panel4', title: '🔸 پنل ۴ (Panel 4)', defaultLabel: 'پنل ۴ (Panel 4) 🔸', accent: 'border-amber-200 bg-amber-50/40' },
                    { key: 'panel5', title: '🛡️ پاسارگاد (پنل ۵)', defaultLabel: 'پاسارگاد (پنل ۵) 🛡️', accent: 'border-emerald-200 bg-emerald-50/40' },
                    { key: 'panel6', title: '🛡️ پاسارگاد ۲ (پنل ۶)', defaultLabel: 'پاسارگاد ۲ (پنل ۶) 🛡️', accent: 'border-lime-200 bg-lime-50/40' }
                  ].map((panelDef) => {
                    const fallbackRate = Number(state.customVolumePricePerGb) || 3000;
                    const currentPanelCfg = (state.customVolumePanelSettings && state.customVolumePanelSettings[panelDef.key]) || {
                      enabled: true,
                      pricePerGb: fallbackRate,
                      label: panelDef.defaultLabel
                    };
                    const isPanelEnabled = currentPanelCfg.enabled !== false;
                    const panelPrice = currentPanelCfg.pricePerGb !== undefined ? Number(currentPanelCfg.pricePerGb) : fallbackRate;
                    const panelLabel = currentPanelCfg.label !== undefined ? currentPanelCfg.label : panelDef.defaultLabel;

                    const updatePanelField = (patch: any) => {
                      const prevMap = state.customVolumePanelSettings || {};
                      setState({
                        ...state,
                        customVolumePanelSettings: {
                          ...prevMap,
                          [panelDef.key]: {
                            enabled: isPanelEnabled,
                            pricePerGb: panelPrice,
                            label: panelLabel,
                            ...patch
                          }
                        }
                      });
                    };

                    return (
                      <div
                        key={panelDef.key}
                        className={`rounded-2xl border p-3.5 space-y-3 transition ${
                          isPanelEnabled ? panelDef.accent : 'border-slate-200 bg-slate-100/70 opacity-75'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-slate-800 truncate">{panelDef.title}</span>
                          <label className="flex items-center gap-1.5 cursor-pointer shrink-0">
                            <input
                              type="checkbox"
                              checked={isPanelEnabled}
                              onChange={e => updatePanelField({ enabled: e.target.checked })}
                              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                            />
                            <span className={`text-[11px] font-bold ${isPanelEnabled ? 'text-emerald-700' : 'text-slate-500'}`}>
                              {isPanelEnabled ? 'فعال' : 'غیرفعال'}
                            </span>
                          </label>
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            قیمت هر گیگابایت (تومان)
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={panelPrice}
                            onChange={e => updatePanelField({ pricePerGb: Math.max(0, Number(e.target.value) || 0) })}
                            placeholder={String(fallbackRate)}
                            className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 font-mono text-sm font-bold bg-white text-slate-800"
                          />
                          <p className="text-[10px] text-slate-500 mt-1 font-mono">
                            {panelPrice.toLocaleString()} تومان / GB
                          </p>
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            نام نمایشی در فروش (اختیاری)
                          </label>
                          <input
                            type="text"
                            value={panelLabel}
                            onChange={e => updatePanelField({ label: e.target.value })}
                            placeholder={panelDef.defaultLabel}
                            className="w-full px-3 py-1.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 text-xs bg-white text-slate-700"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Forced Join */}
            <div className="border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-800">📢 جوین اجباری در کانال‌های تلگرام</h3>
                  <p className="text-xs text-slate-500">کاربران قبل از استفاده از ربات باید در کانال‌های زیر عضو شوند.</p>
                </div>
                <label className="flex items-center cursor-pointer">
                  <input 
                    type="checkbox" 
                    checked={state.forceJoinEnabled || false} 
                    onChange={e => setState({...state, forceJoinEnabled: e.target.checked})} 
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 w-4 h-4" 
                  />
                  <span className="mr-2 text-xs font-bold text-slate-700">فعال بودن</span>
                </label>
              </div>

              {state.forceJoinEnabled && (
                <div className="space-y-3 pt-2">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                    <input 
                      type="text" 
                      value={newFjId} 
                      onChange={e => setNewFjId(e.target.value)} 
                      placeholder="یوزرنیم یا آیدی کانال (@mychannel)" 
                      className="border p-2.5 text-xs rounded-xl bg-slate-50 font-mono" 
                      dir="ltr" 
                    />
                    <input 
                      type="text" 
                      value={newFjName} 
                      onChange={e => setNewFjName(e.target.value)} 
                      placeholder="نام نمایشی کانال" 
                      className="border p-2.5 text-xs rounded-xl bg-slate-50" 
                    />
                    <div className="flex gap-2">
                      <input 
                        type="text" 
                        value={newFjUrl} 
                        onChange={e => setNewFjUrl(e.target.value)} 
                        placeholder="لینک عضویت کانال" 
                        className="border p-2.5 text-xs rounded-xl bg-slate-50 flex-1 font-mono" 
                        dir="ltr" 
                      />
                      <button 
                        onClick={handleAddForceJoin} 
                        className="bg-indigo-600 text-white px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 hover:bg-indigo-700 transition"
                      >
                        افزودن
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2 mt-2">
                    {(state.forceJoinChannels || []).map((ch: any, idx: number) => (
                      <div key={idx} className="flex items-center justify-between bg-slate-50 p-2.5 rounded-xl border text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-indigo-700">{ch.name}</span>
                          <span className="text-slate-500 font-mono">({ch.id})</span>
                        </div>
                        <div className="flex items-center gap-3">
                          <a href={ch.url} target="_blank" rel="noreferrer" className="text-blue-500 hover:underline">تست لینک</a>
                          <button onClick={() => handleDeleteForceJoin(idx)} className="text-red-500 hover:text-red-700">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="pt-3 border-t flex justify-end">
              <button 
                onClick={saveGeneral} 
                disabled={saving} 
                className="bg-indigo-600 hover:bg-indigo-700 text-white px-6 py-2.5 rounded-xl font-bold text-sm transition flex items-center shadow-md shadow-indigo-700/20"
              >
                <Save className="w-4 h-4 ml-2" /> ذخیره تنظیمات عمومی ربات
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 4: Coupons */}
      {activeSection === 'coupons' && (
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-6">
          <div className="flex items-center gap-3 border-b pb-4 border-slate-100">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600 font-bold">
              <Percent className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-800">مدیریت کدهای تخفیف و هدیه (Coupons & Gifts)</h2>
              <p className="text-xs text-slate-500">تعریف کدهای تخفیف درصدی برای خریدها یا کدهای هدیه جهت شارژ کیف پول کاربران</p>
            </div>
          </div>

          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-6 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200 items-end">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">نوع کد</label>
                <select 
                  value={newCouponType} 
                  onChange={e => setNewCouponType(e.target.value as any)} 
                  className="w-full px-3 py-2 border rounded-xl text-xs bg-white"
                >
                  <option value="discount">کد تخفیف (درصدی)</option>
                  <option value="gift">کد هدیه (شارژ نقدی)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">کد (مثال: OFF20)</label>
                <input 
                  value={newCouponCode} 
                  onChange={e => setNewCouponCode(e.target.value)} 
                  type="text" 
                  className="w-full px-3 py-2 border rounded-xl text-xs font-mono text-left bg-white" 
                  placeholder="OFF20" 
                />
              </div>

              {newCouponType === 'discount' ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">درصد تخفیف (٪)</label>
                  <input 
                    value={newCouponPercent} 
                    onChange={e => setNewCouponPercent(Number(e.target.value))} 
                    type="number" 
                    min="1" 
                    max="100" 
                    className="w-full px-3 py-2 border rounded-xl text-xs font-mono bg-white" 
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">مبلغ هدیه (تومان)</label>
                  <input 
                    value={newCouponGiftAmount} 
                    onChange={e => setNewCouponGiftAmount(e.target.value)} 
                    type="number" 
                    min="1" 
                    className="w-full px-3 py-2 border rounded-xl text-xs font-mono bg-white" 
                    placeholder="50000" 
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">تعداد مجاز کل</label>
                <input 
                  value={newCouponMaxUsage} 
                  onChange={e => setNewCouponMaxUsage(e.target.value)} 
                  type="number" 
                  className="w-full px-3 py-2 border rounded-xl text-xs font-mono bg-white" 
                  placeholder="نامحدود" 
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">مجاز هر کاربر</label>
                <input 
                  value={newCouponMaxUsagePerUser} 
                  onChange={e => setNewCouponMaxUsagePerUser(e.target.value)} 
                  type="number" 
                  className="w-full px-3 py-2 border rounded-xl text-xs font-mono bg-white" 
                  placeholder="1" 
                />
              </div>

              <div>
                <button 
                  onClick={handleAddCoupon} 
                  className="w-full bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl text-xs font-bold transition shadow-sm"
                >
                  ایجاد کد
                </button>
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-100 text-slate-600 border-b">
                  <tr>
                    <th className="px-4 py-2.5 font-bold">کد</th>
                    <th className="px-4 py-2.5 font-bold">نوع و مقدار</th>
                    <th className="px-4 py-2.5 font-bold text-center">وضعیت استفاده</th>
                    <th className="px-4 py-2.5 font-bold text-left">عملیات</th>
                  </tr>
                </thead>
                <tbody>
                  {(state.coupons || []).map((c: any) => (
                    <tr key={c.code} className="border-b last:border-0 hover:bg-slate-50 transition">
                      <td className="px-4 py-2.5 font-mono font-bold text-slate-800">{c.code}</td>
                      <td className="px-4 py-2.5 font-bold">
                        {c.giftAmount !== undefined ? (
                          <span className="text-emerald-600 font-mono">🎁 {c.giftAmount.toLocaleString()} تومان</span>
                        ) : (
                          <span className="text-indigo-600 font-mono">🎫 {c.discountPercent}٪ تخفیف</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-center text-slate-500 font-mono">
                        {c.usedCount || 0} / {c.maxUsage || '∞'}
                      </td>
                      <td className="px-4 py-2.5 text-left">
                        <button 
                          onClick={() => handleDeleteCoupon(c.code)} 
                          className="text-red-500 hover:text-red-700 p-1"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {(!state.coupons || state.coupons.length === 0) && (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-slate-400">هیچ کد تخفیف یا هدیه‌ای تعریف نشده است.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 5: Backups */}
      {activeSection === 'backups' && (
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-6">
          <div className="flex items-center gap-3 border-b pb-4 border-slate-100">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600 font-bold">
              <Download className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-800">پشتیبان‌گیری و بازیابی اطلاعات (Backups & Restore)</h2>
              <p className="text-xs text-slate-500">ایجاد نسخه پشتیبان از کاربران، تنظیمات، محصولات و بازگردانی سریع</p>
            </div>
          </div>

          <div className="space-y-6">
            {/* Auto Backup to Telegram Settings */}
            <div className="bg-slate-50 p-5 rounded-xl border border-slate-200 space-y-4">
              <div className="flex items-center justify-between border-b pb-3 border-slate-200">
                <div>
                  <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                    <Send className="w-4 h-4 text-indigo-600" /> زمان‌بندی و رمز بکاپ خودکار به تلگرام
                  </h3>
                  <p className="text-xs text-slate-500">ارسال خودکار فایل بکاپ رمزگذاری شده به چت اولین ادمین در تلگرام</p>
                </div>
                <button 
                  onClick={saveAutoBackupSettings} 
                  disabled={saving} 
                  className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 shadow-sm"
                >
                  <Save className="w-3.5 h-3.5" /> ذخیره تنظیمات بکاپ خودکار
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">⏱ دوره ارسال خودکار بکاپ</label>
                  <select 
                    value={state.autoBackupIntervalHours !== undefined ? state.autoBackupIntervalHours : 0} 
                    onChange={e => setState({ ...state, autoBackupIntervalHours: parseInt(e.target.value) || 0 })} 
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-semibold bg-white"
                  >
                    <option value="0">❌ غیرفعال (بدون ارسال خودکار)</option>
                    <option value="6">⏰ هر ۶ ساعت یک‌بار</option>
                    <option value="12">⏰ هر ۱۲ ساعت یک‌بار</option>
                    <option value="24">⏰ هر ۲۴ ساعت (روزانه)</option>
                    <option value="48">⏰ هر ۴۸ ساعت (دو روز یک‌بار)</option>
                    <option value="168">⏰ هر هفته یک‌بار</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">🔑 رمز عبور رمزگذاری بکاپ خودکار</label>
                  <input 
                    type="password" 
                    value={state.autoBackupPassword || ''} 
                    onChange={e => setState({ ...state, autoBackupPassword: e.target.value })} 
                    placeholder="رمز عبور فایل بکاپ خودکار تلگرام (پیشنهادی)" 
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs bg-white font-mono" 
                  />
                  <p className="text-[11px] text-slate-400 mt-1">در صورت خالی بودن، بکاپ به صورت خام و بدون رمز ارسال خواهد شد.</p>
                </div>
              </div>
            </div>

            {/* Manual Export & Import */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-4 bg-slate-50 p-5 rounded-xl border border-slate-200">
                <h4 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                  <Download className="w-4 h-4 text-slate-700" /> ذخیره و دانلود فایل پشتیبان
                </h4>
                
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">🔑 تعیین رمز عبور برای قفل و رمزگذاری فایل بکاپ:</label>
                  <input 
                    type="password" 
                    value={backupPassword}
                    onChange={e => setBackupPassword(e.target.value)}
                    placeholder="رمز عبور دلخواه برای رمزگذاری فایل بکاپ"
                    className="w-full text-xs px-3 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-white font-mono"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">این رمز برای بازگردانی فایل بکاپ الزامی خواهد بود.</p>
                </div>

                <div className="flex flex-col gap-2 pt-1">
                  <button 
                    onClick={handleDownloadEncryptedBackup} 
                    disabled={actionLoading}
                    className="w-full bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2.5 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 shadow-sm"
                  >
                    <Lock className="w-4 h-4" /> دانلود فایل بکاپ رمزگذاری شده (.json)
                  </button>
                  <a 
                    href="/api/backup/plain-download" 
                    download 
                    className="w-full bg-slate-200 hover:bg-slate-300 text-slate-700 px-4 py-2 rounded-xl text-xs font-semibold transition flex items-center justify-center gap-2 border border-slate-300"
                  >
                    <Download className="w-4 h-4" /> دانلود JSON خام (بدون رمز)
                  </a>
                </div>
              </div>

              <div className="space-y-4 bg-slate-50 p-5 rounded-xl border border-slate-200">
                <h4 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                  <Upload className="w-4 h-4 text-emerald-600" /> بازگردانی دیتابیس از فایل JSON
                </h4>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">🔑 رمز عبور فایل بکاپ (در صورت رمزگذاری بودن):</label>
                  <input 
                    type="password" 
                    value={restorePassword}
                    onChange={e => setRestorePassword(e.target.value)}
                    placeholder="رمز عبور پشتیبان (در صورت رمزدار بودن)"
                    className="w-full text-xs px-3 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">📁 انتخاب فایل پشتیبان (.json):</label>
                  <input 
                    type="file" 
                    accept=".json" 
                    onChange={e => setSelectedFile(e.target.files?.[0] || null)} 
                    className="w-full text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100" 
                  />
                </div>
                <button 
                  onClick={handleRestoreBackup} 
                  disabled={actionLoading}
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 shadow-sm"
                >
                  <Upload className="w-4 h-4" /> بازگردانی دیتابیس
                </button>
              </div>
            </div>

            {/* Local Snapshots */}
            <div className="flex justify-between items-center bg-slate-50 p-4 rounded-xl border border-slate-200">
              <div>
                <h4 className="text-sm font-bold text-slate-800">ایجاد نقطه بازیابی دستی (Snapshot)</h4>
                <p className="text-xs text-slate-500 mt-0.5">یک نسخه پشتیبان کامل از دیتابیس فعلی روی سرور ذخیره می‌شود.</p>
              </div>
              <button 
                onClick={handleCreateLocalBackup} 
                disabled={actionLoading}
                className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl text-xs font-bold transition shadow-sm"
              >
                ایجاد نقطه بازیابی اکنون
              </button>
            </div>

            {/* Local Backups List */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-100 text-slate-600 border-b">
                  <tr>
                    <th className="px-4 py-2.5 font-bold">نام فایل</th>
                    <th className="px-4 py-2.5 font-bold">تاریخ ایجاد</th>
                    <th className="px-4 py-2.5 font-bold">حجم</th>
                    <th className="px-4 py-2.5 font-bold text-left">عملیات</th>
                  </tr>
                </thead>
                <tbody>
                  {localBackups.map((b: any) => (
                    <tr key={b.filename} className="border-b last:border-0 hover:bg-slate-50 transition">
                      <td className="px-4 py-2.5 font-mono text-slate-700">{b.filename}</td>
                      <td className="px-4 py-2.5 text-slate-600">{new Date(b.createdAt).toLocaleString('fa-IR')}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-500">{(b.sizeBytes / 1024).toFixed(1)} KB</td>
                      <td className="px-4 py-2.5 text-left flex items-center justify-end gap-2">
                        <button 
                          onClick={() => handleRestoreLocalBackup(b.filename)} 
                          disabled={actionLoading}
                          className="bg-emerald-50 text-emerald-700 border border-emerald-200 px-2.5 py-1 rounded-lg text-xs font-semibold hover:bg-emerald-100"
                        >
                          بازیابی
                        </button>
                        <button 
                          onClick={() => handleUnlinkLocalBackup(b.filename)} 
                          disabled={actionLoading}
                          className="text-red-500 hover:text-red-700 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {localBackups.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-slate-400">هیچ نقطه بازیابی محلی ذخیره نشده است.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
function ProductsView({ isActive = true }: { isActive?: boolean }) {
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [loadingProducts, setLoadingProducts] = useState<boolean>(true);
  const [productsError, setProductsError] = useState<string>('');
  const productsMountedRef = useRef(false);
  const productFormRef = useRef<HTMLDivElement>(null);
  const [productSearch, setProductSearch] = useState('');
  const [filterCatId, setFilterCatId] = useState('all');
  const scrollToProductForm = () => {
    const runScroll = () => {
      if (productFormRef.current) {
        productFormRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    };
    requestAnimationFrame(() => {
      runScroll();
      setTimeout(runScroll, 80);
    });
  };
  const [inbounds, setInbounds] = useState<any[]>([]);
  const [rebeccaInbounds, setRebeccaInbounds] = useState<any[]>([]);
  const [panel4Inbounds, setPanel4Inbounds] = useState<any[]>([]);
  const [panel5Inbounds, setPanel5Inbounds] = useState<any[]>([]);
  const [panel6Inbounds, setPanel6Inbounds] = useState<any[]>([]);
  const [form, setForm] = useState({
    name: '',
    price: 0,
    volumeGb: 10,
    durationDays: 30,
    panelType: 'sanaei' as any,
    inboundId: '',
    inboundIds: [] as number[],
    rebeccaInboundTags: [] as string[],
    panel4InboundId: '',
    panel4InboundIds: [] as number[],
    panel5InboundId: '',
    panel5InboundIds: [] as number[],
    panel6InboundId: '',
    panel6InboundIds: [] as number[],
    limitIp: 1,
    categoryId: '',
    isPayAsYouGo: false,
    comboSubMode: 'unified',
    comboSubDomain: ''
  });
  const [globalUnifiedSubDomain, setGlobalUnifiedSubDomain] = useState<string>('');
  const [newCatName, setNewCatName] = useState('');
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [savingProduct, setSavingProduct] = useState(false);
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [bulkInboundIds, setBulkInboundIds] = useState<number[]>([]);
  const [bulkRebeccaTags, setBulkRebeccaTags] = useState<string[]>([]);
  const [bulkPanel5Ids, setBulkPanel5Ids] = useState<number[]>([]);
  const [bulkPanel6Ids, setBulkPanel6Ids] = useState<number[]>([]);
  const [bulkComboPanels, setBulkComboPanels] = useState<PanelKeyType[]>([]);
  const [bulkComboSubMode, setBulkComboSubMode] = useState<string>('');

  const loadProductsData = async (attempt: number = 0, silent: boolean = false) => {
    if (!silent) {
      setLoadingProducts(true);
    }
    setProductsError('');
    try {
      const r = await fetch('/api/state?slim=1', { cache: 'no-store' });
      if (!r.ok) {
        throw new Error(`HTTP ${r.status}`);
      }
      const s = await r.json();
      if (s && Array.isArray(s.products)) {
        setProducts(s.products);
        setCategories(Array.isArray(s.categories) ? s.categories : []);
        setGlobalUnifiedSubDomain(s.unifiedSubDomain || s.portalDomain || '');
      } else {
        throw new Error(s?.message || 'پاسخ نامعتبر از سرور');
      }
    } catch (err: any) {
      if (attempt < 2) {
        setTimeout(() => loadProductsData(attempt + 1, silent), 1200);
        return;
      }
      setProductsError(err?.message || 'خطا در دریافت لیست محصولات');
    } finally {
      setLoadingProducts(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const loadPanelInboundsStaggered = async () => {
      const endpoints: Array<[string, (items: any[]) => void]> = [
        ['/api/xui-inbounds', setInbounds],
        ['/api/rebecca-inbounds', setRebeccaInbounds],
        ['/api/panel4-inbounds', setPanel4Inbounds],
        ['/api/panel5-inbounds', setPanel5Inbounds],
        ['/api/panel6-inbounds', setPanel6Inbounds],
      ];
      for (const [url, setter] of endpoints) {
        if (cancelled) return;
        try {
          const r = await fetch(url);
          const data = await r.json().catch(() => null);
          if (!cancelled && data?.success) {
            setter(data.inbounds || []);
          }
        } catch {}
        await new Promise(resolve => setTimeout(resolve, 150));
      }
    };

    loadProductsData(0, false).finally(() => {
      productsMountedRef.current = true;
      if (!cancelled) {
        loadPanelInboundsStaggered();
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (isActive && productsMountedRef.current) {
      loadProductsData(0, true);
    }
  }, [isActive]);

  const addCategory = async () => {
    if (!newCatName.trim()) return;
    try {
      const res = await fetch('/api/categories', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ name: newCatName.trim() })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setCategories(data.categories);
        setNewCatName('');
      } else {
        alert('❌ خطا در افزودن دسته‌بندی: ' + (data?.message || `کد ${res.status}`));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + (e?.message || 'ارتباط با سرور برقرار نشد.'));
    }
  };

  const deleteCategory = async (id: string) => {
    if(!confirm('آیا از حذف این دسته مطمئن هستید؟ (محصولات این دسته بدون دسته خواهند شد)')) return;
    try {
      const res = await fetch(`/api/categories/${id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setCategories(categories.filter(c => c.id !== id));
      } else {
        alert('❌ خطا در حذف دسته‌بندی: ' + (data?.message || `کد ${res.status}`));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + (e?.message || 'ارتباط با سرور برقرار نشد.'));
    }
  };

  const updateCategoryName = async (cat: any, newName: string) => {
    if (!newName.trim()) return;
    try {
      const res = await fetch('/api/categories', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ ...cat, name: newName.trim() })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setCategories(data.categories);
      } else {
        alert('❌ خطا در ویرایش دسته‌بندی: ' + (data?.message || `کد ${res.status}`));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + (e?.message || 'ارتباط با سرور برقرار نشد.'));
    }
  };

  const toggleCategoryStatus = async (cat: any) => {
    try {
      const res = await fetch('/api/categories', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ ...cat, disabled: !cat.disabled })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setCategories(data.categories);
      } else {
        alert('❌ خطا در تغییر وضعیت دسته‌بندی: ' + (data?.message || `کد ${res.status}`));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + (e?.message || 'ارتباط با سرور برقرار نشد.'));
    }
  };

  const addProduct = async () => {
    if (savingProduct) return;
    setSavingProduct(true);
    try {
      const payload = {
        ...form,
        id: editingProductId || undefined,
        inboundId: form.inboundId ? parseInt(form.inboundId) : undefined,
        inboundIds: form.inboundIds,
        rebeccaInboundTags: form.rebeccaInboundTags,
        panel4InboundId: form.panel4InboundId ? parseInt(form.panel4InboundId) : undefined,
        panel4InboundIds: form.panel4InboundIds,
        panel5InboundId: form.panel5InboundId ? parseInt(form.panel5InboundId) : undefined,
        panel5InboundIds: form.panel5InboundIds,
        panel6InboundId: form.panel6InboundId ? parseInt(form.panel6InboundId) : undefined,
        panel6InboundIds: form.panel6InboundIds,
        panelType: form.panelType,
        categoryId: form.categoryId || undefined
      };
      const res = await fetchWithRetry('/api/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }, 2);
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setProducts(data.products);
        cancelEdit();
      } else {
        alert('❌ خطا در ذخیره محصول: ' + (data?.message || `کد ${res.status}`));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + (e?.message || 'ارتباط با سرور برقرار نشد.') + '\nلطفاً اینترنت/VPN را بررسی کرده و دوباره ذخیره را بزنید.');
    } finally {
      setSavingProduct(false);
    }
  };

  const startEditProduct = (p: any) => {
    setEditingProductId(p.id);
    setForm({
      name: p.name || '',
      price: p.price || 0,
      volumeGb: p.volumeGb !== undefined ? p.volumeGb : 10,
      durationDays: p.durationDays !== undefined ? p.durationDays : 30,
      panelType: p.panelType || 'sanaei',
      inboundId: p.inboundId ? String(p.inboundId) : '',
      inboundIds: p.inboundIds || (p.inboundId ? [Number(p.inboundId)] : []),
      rebeccaInboundTags: p.rebeccaInboundTags || [],
      panel4InboundId: p.panel4InboundId ? String(p.panel4InboundId) : '',
      panel4InboundIds: p.panel4InboundIds || (p.panel4InboundId ? [Number(p.panel4InboundId)] : []),
      panel5InboundId: p.panel5InboundId ? String(p.panel5InboundId) : '',
      panel5InboundIds: p.panel5InboundIds || (p.panel5InboundId ? [Number(p.panel5InboundId)] : []),
      panel6InboundId: p.panel6InboundId ? String(p.panel6InboundId) : '',
      panel6InboundIds: p.panel6InboundIds || (p.panel6InboundId ? [Number(p.panel6InboundId)] : []),
      limitIp: p.limitIp !== undefined ? p.limitIp : 1,
      categoryId: p.categoryId || '',
      isPayAsYouGo: p.isPayAsYouGo || false,
      comboSubMode: p.comboSubMode || 'unified',
      comboSubDomain: p.comboSubDomain || ''
    });
    scrollToProductForm();
  };

  const cancelEdit = () => {
    setEditingProductId(null);
    setForm({
      name: '',
      price: 10000,
      volumeGb: 10,
      durationDays: 30,
      panelType: 'sanaei',
      inboundId: '',
      inboundIds: [],
      rebeccaInboundTags: [],
      panel4InboundId: '',
      panel4InboundIds: [],
      panel5InboundId: '',
      panel5InboundIds: [],
      panel6InboundId: '',
      panel6InboundIds: [],
      limitIp: 1,
      categoryId: '',
      isPayAsYouGo: false,
      comboSubMode: 'unified',
      comboSubDomain: ''
    });
  };

  const deleteProduct = async (id: string) => {
    if(!confirm('آیا از حذف این محصول مطمئن هستید؟')) return;
    try {
      const res = await fetchWithRetry(`/api/products/${id}`, { method: 'DELETE' }, 2);
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setProducts(products.filter(p => p.id !== id));
      } else {
        alert('❌ خطا در حذف محصول: ' + (data?.message || `کد ${res.status}`));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + (e?.message || 'ارتباط با سرور برقرار نشد.'));
    }
  };

  const toggleProductStatus = async (p: any) => {
    try {
      const payload = { ...p, disabled: !p.disabled };
      const res = await fetchWithRetry('/api/products', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload)
      }, 2);
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setProducts(data.products);
      } else {
        alert('❌ خطا در تغییر وضعیت محصول: ' + (data?.message || `کد ${res.status}`));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + (e?.message || 'ارتباط با سرور برقرار نشد.'));
    }
  };

  return (
    <div className="max-w-5xl mx-auto" dir="rtl">
       {productsError && (
         <div className="bg-red-50 border border-red-200 rounded-xl p-4 mb-4 flex items-center justify-between gap-3">
           <span className="text-red-700 text-sm font-medium">❌ خطا در بارگذاری لیست محصولات ({productsError})</span>
           <button
             onClick={() => loadProductsData(0, false)}
             className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-semibold"
           >
             تلاش مجدد
           </button>
         </div>
       )}
       <div className="bg-white p-3.5 sm:p-6 rounded-xl shadow-sm border border-slate-200 mb-4 sm:mb-6">
          <div className="flex items-center justify-between mb-3 sm:mb-4 gap-2">
            <h2 className="text-base sm:text-lg font-bold flex items-center gap-2"><Box className="w-5 h-5 text-indigo-600"/> مدیریت گروه‌ها (دسته‌بندی‌ها)</h2>
            <button
              onClick={() => loadProductsData(0, false)}
              disabled={loadingProducts}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingProducts ? 'animate-spin' : ''}`} />
              بروزرسانی
            </button>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input 
              type="text" 
              value={newCatName} 
              onChange={e => setNewCatName(e.target.value)} 
              placeholder="نام گروه (مثلا: سرورهای آلمان، اشتراک VIP)"
              className="flex-1 px-3 py-2.5 border rounded-lg focus:ring-2 focus:ring-indigo-500 text-sm"
            />
            <button onClick={addCategory} className="bg-indigo-600 text-white px-4 py-2.5 rounded-lg hover:bg-indigo-700 font-semibold text-sm transition shrink-0">ثبت گروه</button>
          </div>
          {categories.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {categories.map(c => (
                <div key={c.id} className="bg-slate-100 border border-slate-200 rounded-lg px-2.5 py-1.5 flex items-center gap-2 text-xs sm:text-sm text-slate-800">
                  <span className={c.disabled ? 'line-through text-slate-400' : ''}>{c.name} {c.disabled && '(غیرفعال)'}</span>
                  <button onClick={() => {
                     const newName = window.prompt('نام جدید گروه را وارد کنید:', c.name);
                     if (newName !== null) updateCategoryName(c, newName);
                  }} className="text-blue-500 hover:text-blue-700 transition p-0.5" title="ویرایش نام گروه">
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  <button onClick={() => toggleCategoryStatus(c)} className={`${c.disabled ? 'text-green-600' : 'text-amber-600'} hover:opacity-80 transition p-0.5`} title={c.disabled ? 'فعال کردن' : 'غیرفعال کردن'}>
                    {c.disabled ? <CheckCircle className="w-3.5 h-3.5" /> : <Box className="w-3.5 h-3.5" />}
                  </button>
                  <button onClick={() => deleteCategory(c.id)} className="text-red-500 hover:text-red-700 transition p-0.5">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
       </div>

       <div
         ref={productFormRef}
         className={`bg-white p-3.5 sm:p-6 rounded-xl shadow-sm mb-5 sm:mb-8 scroll-mt-16 transition-all ${
           editingProductId ? 'border-2 border-amber-400 ring-4 ring-amber-100/80' : 'border border-slate-200'
         }`}
       >
         <div className="flex flex-wrap items-center justify-between gap-2 mb-3 sm:mb-4">
           <h2 className="text-base sm:text-lg font-bold flex items-center gap-2 text-slate-800">
             {editingProductId ? <Edit2 className="w-5 h-5 text-amber-600"/> : <Plus className="w-5 h-5 text-indigo-600"/>}
             <span>{editingProductId ? 'در حال ویرایش محصول انتخابی' : 'ایجاد پکیج و محصول جدید'}</span>
           </h2>
           {editingProductId && (
             <div className="flex items-center gap-1.5 w-full sm:w-auto">
               <button
                 type="button"
                 onClick={addProduct}
                 className="flex-1 sm:flex-none bg-amber-600 hover:bg-amber-700 text-white px-3.5 py-1.5 rounded-lg text-xs font-bold transition"
               >
                 💾 ذخیره
               </button>
               <button
                 type="button"
                 onClick={cancelEdit}
                 className="flex-1 sm:flex-none bg-slate-100 hover:bg-slate-200 text-slate-700 px-3.5 py-1.5 rounded-lg text-xs font-bold transition"
               >
                 انصراف
               </button>
             </div>
           )}
         </div>
         {editingProductId && form.name && (
           <div className="mb-3 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-xs font-bold text-amber-900 flex items-center justify-between gap-2">
             <span className="truncate">✏️ {form.name}</span>
             <span className="text-[11px] font-normal text-amber-700 shrink-0">تغییرات را اعمال و ذخیره کنید</span>
           </div>
         )}
         
         <div className="space-y-4">
           {/* Flexible Multi-Panel Combo Selector */}
            <div className="bg-slate-50 p-4 rounded-lg border border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <label className="block text-xs font-bold text-slate-800">🌐 انتخاب پنل یا ساخت ترکیب دلخواه (۱ تا ۶ پنل همزمان):</label>
                  <p className="text-[11px] text-slate-500 mt-0.5">هر ۲، ۳، ۴، ۵ یا ۶ پنلی را که می‌خواهید تیک بزنید (مثلاً پاسارگاد ۲ + مستر اوشن یا هر ترکیب دیگر).</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, panelType: 'all' })}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold border transition ${form.panelType === 'all' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-emerald-700 border-emerald-300 hover:bg-emerald-50'}`}
                  >
                    🚀 انتخاب همه ۶ پنل
                  </button>
                  <span className="text-[11px] font-bold bg-indigo-100 text-indigo-800 px-2.5 py-1 rounded-md">
                    {formatPanelComboLabel(form.panelType)}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                {PANEL_DEFS.map(pd => {
                  const activePanels = getActivePanelsFromType(form.panelType);
                  const isChecked = activePanels.includes(pd.key);
                  return (
                    <label
                      key={pd.key}
                      className={`flex items-center gap-2 p-3 rounded-lg border cursor-pointer transition select-none ${isChecked ? `${pd.activeCard} font-bold shadow-xs` : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'}`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={e => {
                          let next = [...activePanels];
                          if (e.target.checked) {
                            if (!next.includes(pd.key)) next.push(pd.key);
                          } else {
                            if (next.length <= 1) return; // Keep at least 1 panel selected
                            next = next.filter(k => k !== pd.key);
                          }
                          const nextType = buildPanelTypeFromList(next);
                          const validSingleModes = new Set(['unified', 'all_separate', ...next]);
                          const nextMode = validSingleModes.has(form.comboSubMode) ? form.comboSubMode : 'unified';
                          setForm({ ...form, panelType: nextType, comboSubMode: nextMode });
                        }}
                        className={`rounded border-slate-300 w-4 h-4 ${pd.checkboxText}`}
                      />
                      <div className="text-xs min-w-0">
                        <div className="font-bold flex items-center gap-1 truncate">{pd.icon} {pd.short}</div>
                        <div className="text-[10px] text-slate-500 truncate">{pd.label}</div>
                      </div>
                    </label>
                  );
                })}
              </div>

              {/* Combo Subscription Link & Cumulative Watchdog Settings (shown when 2+ panels selected) */}
              {getActivePanelsFromType(form.panelType).length > 1 && (
                <div className="bg-indigo-50/70 border border-indigo-200 rounded-lg p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-indigo-900 flex items-center gap-1.5">
                      🔗 تنظیمات لینک ساب و مانیتورینگ تجمیعی محصول ترکیبی ({getActivePanelsFromType(form.panelType).length} پنل)
                    </span>
                    <span className="text-[10px] bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded-md border border-emerald-200">
                      ✅ پایش مصرف تجمیعی و استپ همزمان کل پنل‌ها فعال
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-indigo-950 mb-1">نحوه تحویل لینک ساب به مشتری / همکار:</label>
                      <select
                        value={form.comboSubMode || 'unified'}
                        onChange={e => setForm({ ...form, comboSubMode: e.target.value })}
                        className="w-full px-3 py-2 border border-indigo-200 rounded-md bg-white text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-indigo-500"
                      >
                        <option value="unified">🌐 لینک یکپارچه ترکیبی (/sub/TOKEN - ادغام همه پنل‌های انتخابی)</option>
                        <option value="all_separate">📑 ارسال جداگانه لینک همه پنل‌های انتخابی</option>
                        {getActivePanelsFromType(form.panelType).map(pk => {
                          const pDef = PANEL_DEFS.find(d => d.key === pk);
                          return (
                            <option key={pk} value={pk}>
                              {pDef?.icon} فقط لینک ساب {pDef?.label} ارسال شود
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-indigo-950 mb-1">
                        دامنه ساب ترکیبی (اختیاری - پیش‌فرض: <span dir="ltr" className="font-mono text-indigo-700">{globalUnifiedSubDomain || 'تنظیم نشده در تنظیمات عمومی'}</span>)
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        value={form.comboSubDomain || ''}
                        onChange={e => setForm({ ...form, comboSubDomain: e.target.value })}
                        placeholder={globalUnifiedSubDomain || 'https://templatetesti.shop'}
                        className="w-full px-3 py-2 border border-indigo-200 rounded-md bg-white text-xs font-mono text-left focus:ring-2 focus:ring-indigo-500"
                      />
                      {(form.comboSubDomain || globalUnifiedSubDomain) && (form.comboSubMode || 'unified') === 'unified' && (
                        <p className="text-[10px] text-indigo-700 mt-1 font-mono" dir="ltr">
                          Preview: {(form.comboSubDomain || globalUnifiedSubDomain).replace(/\/+$/, '').replace(/\/sub$/i, '')}/sub/TOKEN
                        </p>
                      )}
                    </div>
                  </div>

                  <p className="text-[11px] text-indigo-800 leading-relaxed">
                    💡 بات بدون دست زدن به محدودیت تکی سرورها، مصرف کاربر را روی تمام پنل‌های عضو این پکیج رصد می‌کند؛ هر زمان <b>جمع جبری مصرف کل پنل‌ها</b> به حجم محصول ({form.isPayAsYouGo ? 'PAYG' : `${form.volumeGb} GB`}) برسد، تمام پنل‌ها به‌صورت خودکار و همزمان متوقف می‌شوند.
                  </p>
                </div>
              )}
            </div>

            {/* Row 1 fields */}
           <div className="grid grid-cols-1 md:grid-cols-6 gap-3">
             <div className="md:col-span-2">
               <label className="block text-xs font-semibold text-slate-700 mb-1">گروه محصول</label>
               <select value={form.categoryId} onChange={e=>setForm({...form, categoryId: e.target.value})} className="w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-indigo-500 text-sm bg-white">
                 <option value="">بدون گروه (نمایش در لیست اصلی)</option>
                 {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
               </select>
             </div>
             <div>
               <label className="block text-xs font-semibold text-slate-700 mb-1">نام محصول (پکیج)</label>
               <input type="text" value={form.name} onChange={e=>setForm({...form, name: e.target.value})} className="w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-indigo-500 text-sm" placeholder="مثال: ۱ ماهه ۵۰ گیگابایت"/>
             </div>
             <div>
               <label className="block text-xs font-semibold text-slate-700 mb-1">{form.isPayAsYouGo ? 'قیمت هر گیگ (تومان)' : 'قیمت (تومان)'}</label>
               <input type="number" value={form.price} onChange={e=>setForm({...form, price: Number(e.target.value)})} className="w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-indigo-500 text-sm"/>
             </div>
             <div>
               <label className={`block text-xs font-semibold text-slate-700 mb-1 ${form.isPayAsYouGo ? 'opacity-50' : ''}`}>حجم (GB)</label>
               <input type="number" disabled={form.isPayAsYouGo} value={form.isPayAsYouGo ? 0 : form.volumeGb} onChange={e=>setForm({...form, volumeGb: Number(e.target.value)})} className="w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-indigo-500 text-sm disabled:bg-slate-100 disabled:text-slate-400"/>
             </div>
             <div>
               <label className={`block text-xs font-semibold text-slate-700 mb-1 ${form.isPayAsYouGo ? 'opacity-50' : ''}`}>مدت (روز)</label>
               <input type="number" disabled={form.isPayAsYouGo} value={form.isPayAsYouGo ? 0 : form.durationDays} onChange={e=>setForm({...form, durationDays: Number(e.target.value)})} className="w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-indigo-500 text-sm disabled:bg-slate-100 disabled:text-slate-400"/>
             </div>
           </div>

           <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
             <div>
               <label className="block text-xs font-semibold text-slate-700 mb-1">محدودیت تعداد کاربر همزمان (IP Limit):</label>
               <input type="number" value={form.limitIp} onChange={e=>setForm({...form, limitIp: Number(e.target.value)})} className="w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-indigo-500 text-sm"/>
             </div>
             <div className="flex items-center mt-6">
                <label className="flex items-center cursor-pointer">
                  <input type="checkbox" checked={form.isPayAsYouGo} onChange={e => setForm({...form, isPayAsYouGo: e.target.checked})} className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 form-checkbox w-4 h-4" />
                  <span className="mr-2 text-sm font-bold text-slate-800">محصول «پرداخت در ازای مصرف» (PAYG)</span>
                </label>
             </div>
           </div>

           {/* Sanaei Inbounds Section */}
           {hasPanelToken(form.panelType, 'sanaei') && (
             <div className="p-3 bg-blue-50/50 rounded-lg border border-blue-200">
               <label className="block text-xs font-bold text-blue-900 mb-1.5">🔵 اینباندهای پنل سنایی (X-UI) برای این پکیج:</label>
               {inbounds.length > 0 ? (
                 <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 p-3 bg-white rounded-lg border max-h-40 overflow-y-auto">
                   {inbounds.map((ib: any) => {
                     const isChecked = form.inboundIds.includes(ib.id) || form.inboundId === String(ib.id);
                     return (
                       <label key={ib.id} className="flex items-center gap-2 text-xs text-slate-700 hover:text-blue-600 cursor-pointer select-none">
                         <input 
                           type="checkbox" 
                           checked={isChecked}
                           onChange={e => {
                             let updatedIds = [...form.inboundIds];
                             if (form.inboundId && !updatedIds.includes(Number(form.inboundId))) {
                               updatedIds.push(Number(form.inboundId));
                             }
                             if (e.target.checked) {
                               if (!updatedIds.includes(ib.id)) updatedIds.push(ib.id);
                             } else {
                               updatedIds = updatedIds.filter(id => id !== ib.id);
                             }
                             setForm({
                               ...form,
                               inboundIds: updatedIds,
                               inboundId: updatedIds[0] ? String(updatedIds[0]) : ''
                             });
                           }}
                           className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                         />
                         <span className="font-medium text-slate-800">{ib.remark}</span>
                         <span className="text-[10px] text-slate-500 font-mono bg-slate-100 px-1 py-0.5 rounded">ID: {ib.id} ({ib.protocol})</span>
                       </label>
                     );
                   })}
                 </div>
               ) : (
                 <div className="flex gap-2">
                   <input 
                     type="text" 
                     value={form.inboundId} 
                     onChange={e=> {
                       const val = e.target.value;
                       const numeric = parseInt(val);
                       setForm({
                         ...form, 
                         inboundId: val, 
                         inboundIds: isNaN(numeric) ? [] : [numeric]
                       });
                     }} 
                     className="w-full px-3 py-2 border rounded-md text-xs font-mono bg-white" 
                     placeholder="آیدی عددی اینباند سنایی (مثلاً 1, 2)"
                   />
                   <span className="text-[10px] text-blue-600 self-center">در صورت وارد نکردن، از اینباند پیش‌فرض سنایی استفاده می‌شود.</span>
                 </div>
               )}
             </div>
           )}

           {/* Rebecca Inbounds Section */}
           {hasPanelToken(form.panelType, 'rebecca') && (
             <div className="p-3 bg-purple-50/50 rounded-lg border border-purple-200">
               <label className="block text-xs font-bold text-purple-900 mb-1.5">🟣 اینباندهای پنل ربکا (Rebecca Inbounds):</label>
               {rebeccaInbounds.length > 0 ? (
                 <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 p-3 bg-white rounded-lg border max-h-40 overflow-y-auto">
                   {rebeccaInbounds.map((ib: any) => {
                     const isChecked = form.rebeccaInboundTags.includes(ib.tag);
                     return (
                       <label key={ib.tag} className="flex items-center gap-2 text-xs text-slate-700 hover:text-purple-600 cursor-pointer select-none">
                         <input 
                           type="checkbox" 
                           checked={isChecked}
                           onChange={e => {
                             let updatedTags = [...form.rebeccaInboundTags];
                             if (e.target.checked) {
                               if (!updatedTags.includes(ib.tag)) updatedTags.push(ib.tag);
                             } else {
                               updatedTags = updatedTags.filter(t => t !== ib.tag);
                             }
                             setForm({ ...form, rebeccaInboundTags: updatedTags });
                           }}
                           className="rounded border-slate-300 text-purple-600 focus:ring-purple-500"
                         />
                         <span className="font-medium text-slate-800">{ib.tag}</span>
                         <span className="text-[10px] text-purple-700 font-mono bg-purple-100 px-1 py-0.5 rounded">{ib.protocol || 'VLESS'}</span>
                       </label>
                     );
                   })}
                 </div>
               ) : (
                 <div className="text-xs text-purple-700">
                   💡 تمام پروتکل‌ها و اینباندهای پیش‌فرض ربکا (VLESS, VMess, Trojan) به طور خودکار به این پکیج اختصاص داده خواهند شد.
                 </div>
               )}
             </div>
           )}

           {/* Panel 4 Inbounds Section */}
           {hasPanelToken(form.panelType, 'panel4') && (
             <div className="p-3 bg-amber-50/50 rounded-lg border border-amber-200">
               <label className="block text-xs font-bold text-amber-900 mb-1.5 flex items-center justify-between">
                 <span>🔸 تخصیص سرویس‌ها/اینباندهای پنل ۴ (Panel 4 Services):</span>
                 <span className="text-[11px] text-amber-700 bg-amber-100 font-normal px-2.5 py-0.5 rounded-full">شناسایی خودکار</span>
               </label>
               {panel4Inbounds.length > 0 ? (
                 <div className="space-y-2">
                   <p className="text-[11px] text-slate-600">
                     سرویس‌های زیر از پنل ۴ دریافت شدند. انتخاب سرویس اختیاری است (در صورت عدم انتخاب، ساخت اکانت روی همه سرویس‌های فعال پنل ۴ به صورت اتومات انجام می‌گردد):
                   </p>
                   <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 p-3 bg-white rounded-lg border max-h-40 overflow-y-auto">
                     {panel4Inbounds.map((ib: any) => {
                       const isChecked = form.panel4InboundIds.includes(ib.id) || form.panel4InboundId === String(ib.id);
                       return (
                         <label key={ib.id} className="flex items-center gap-2 text-xs text-slate-700 hover:text-amber-600 cursor-pointer select-none">
                           <input 
                             type="checkbox" 
                             checked={isChecked}
                             onChange={e => {
                               let updatedIds = [...form.panel4InboundIds];
                               if (form.panel4InboundId && !updatedIds.includes(Number(form.panel4InboundId))) {
                                 updatedIds.push(Number(form.panel4InboundId));
                               }
                               if (e.target.checked) {
                                 if (!updatedIds.includes(ib.id)) updatedIds.push(ib.id);
                               } else {
                                 updatedIds = updatedIds.filter(id => id !== ib.id);
                               }
                               setForm({
                                 ...form,
                                 panel4InboundIds: updatedIds,
                                 panel4InboundId: updatedIds[0] ? String(updatedIds[0]) : ''
                               });
                             }}
                             className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                           />
                           <span className="font-medium text-slate-800">{ib.remark || ib.tag || ib.name || `Inbound #${ib.id}`}</span>
                           <span className="text-[10px] text-amber-700 font-mono bg-amber-100 px-1 py-0.5 rounded">ID: {ib.id}</span>
                         </label>
                       );
                     })}
                   </div>
                 </div>
               ) : (
                 <div className="p-3 bg-white rounded-lg border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
                   <span className="text-base">⚡️</span>
                   <span>اینباندهای پنل ۴ به صورت <b>خودکار و اتوماتیک</b> از خود پنل ۴ دریافت و تنظیم می‌گردند (نیاز به ورود شناسه دستی نیست).</span>
                 </div>
               )}
             </div>
           )}

           {/* Panel 5 (PasarGuard) Groups Section */}
           {hasPanelToken(form.panelType, 'panel5') && (
             <div className="p-3 bg-emerald-50/50 rounded-lg border border-emerald-200">
               <label className="block text-xs font-bold text-emerald-900 mb-1.5 flex items-center justify-between">
                 <span>🛡️ انتخاب گروه‌های پنل ۵ (پاسارگاد / PasarGuard):</span>
                 <span className="text-[11px] text-emerald-700 bg-emerald-100 font-normal px-2.5 py-0.5 rounded-full">
                   {panel5Inbounds.length > 0 ? `${panel5Inbounds.length} گروه یافت شد` : 'گروه پیش‌فرض'}
                 </span>
               </label>
               {panel5Inbounds.length > 0 ? (
                 <div className="space-y-2">
                   <p className="text-[11px] text-slate-600">
                     گروه‌های مجاز زیر از پاسارگاد دریافت شدند (در صورت عدم انتخاب، همه گروه‌های پیش‌فرض فعال می‌شوند):
                   </p>
                   <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 p-3 bg-white rounded-lg border max-h-40 overflow-y-auto">
                     {panel5Inbounds.map((ib: any) => {
                       const isChecked = form.panel5InboundIds.includes(ib.id) || form.panel5InboundId === String(ib.id);
                       return (
                         <label key={ib.id} className="flex items-center gap-2 text-xs text-slate-700 hover:text-emerald-700 cursor-pointer select-none">
                           <input
                             type="checkbox"
                             checked={isChecked}
                             onChange={e => {
                               let updatedIds = [...form.panel5InboundIds];
                               if (form.panel5InboundId && !updatedIds.includes(Number(form.panel5InboundId))) {
                                 updatedIds.push(Number(form.panel5InboundId));
                               }
                               if (e.target.checked) {
                                 if (!updatedIds.includes(ib.id)) updatedIds.push(ib.id);
                               } else {
                                 updatedIds = updatedIds.filter(id => id !== ib.id);
                               }
                               setForm({
                                 ...form,
                                 panel5InboundIds: updatedIds,
                                 panel5InboundId: updatedIds[0] ? String(updatedIds[0]) : ''
                               });
                             }}
                             className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                           />
                           <span className="font-medium text-slate-800">{ib.remark || ib.name || `Group #${ib.id}`}</span>
                           <span className="text-[10px] text-emerald-700 font-mono bg-emerald-100 px-1 py-0.5 rounded">ID: {ib.id}</span>
                         </label>
                       );
                     })}
                   </div>
                 </div>
               ) : (
                 <div className="flex gap-2">
                   <input
                     type="text"
                     value={form.panel5InboundId}
                     onChange={e => {
                       const val = e.target.value;
                       const nums = val.split(',').map(v => parseInt(v.trim())).filter(n => !isNaN(n));
                       setForm({
                         ...form,
                         panel5InboundId: val,
                         panel5InboundIds: nums
                       });
                     }}
                     dir="ltr"
                     className="w-full px-3 py-2 border rounded-md text-xs font-mono bg-white"
                     placeholder="آیدی گروه پاسارگاد (مثلاً 24 یا 24, 25)"
                   />
                   <span className="text-[10px] text-emerald-700 self-center">در صورت خالی بودن از پیش‌فرض پنل استفاده می‌شود.</span>
                 </div>
               )}
             </div>
           )}

           {/* Panel 6 (PasarGuard 2) Groups Section */}
           {hasPanelToken(form.panelType, 'panel6') && (
             <div className="p-3 bg-lime-50/50 rounded-lg border border-lime-200">
               <label className="block text-xs font-bold text-lime-900 mb-1.5 flex items-center justify-between">
                 <span>🛡️ انتخاب گروه‌های پنل ۶ (پاسارگاد ۲ / PasarGuard 2):</span>
                 <span className="text-[11px] text-lime-700 bg-lime-100 font-normal px-2.5 py-0.5 rounded-full">
                   {panel6Inbounds.length > 0 ? `${panel6Inbounds.length} گروه یافت شد` : 'گروه پیش‌فرض'}
                 </span>
               </label>
               {panel6Inbounds.length > 0 ? (
                 <div className="space-y-2">
                   <p className="text-[11px] text-slate-600">
                     گروه‌های مجاز زیر از پاسارگاد ۲ دریافت شدند (در صورت عدم انتخاب، همه گروه‌های پیش‌فرض فعال می‌شوند):
                   </p>
                   <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 p-3 bg-white rounded-lg border max-h-40 overflow-y-auto">
                     {panel6Inbounds.map((ib: any) => {
                       const isChecked = form.panel6InboundIds.includes(ib.id) || form.panel6InboundId === String(ib.id);
                       return (
                         <label key={ib.id} className="flex items-center gap-2 text-xs text-slate-700 hover:text-lime-700 cursor-pointer select-none">
                           <input
                             type="checkbox"
                             checked={isChecked}
                             onChange={e => {
                               let updatedIds = [...form.panel6InboundIds];
                               if (form.panel6InboundId && !updatedIds.includes(Number(form.panel6InboundId))) {
                                 updatedIds.push(Number(form.panel6InboundId));
                               }
                               if (e.target.checked) {
                                 if (!updatedIds.includes(ib.id)) updatedIds.push(ib.id);
                               } else {
                                 updatedIds = updatedIds.filter(id => id !== ib.id);
                               }
                               setForm({
                                 ...form,
                                 panel6InboundIds: updatedIds,
                                 panel6InboundId: updatedIds[0] ? String(updatedIds[0]) : ''
                               });
                             }}
                             className="rounded border-slate-300 text-lime-600 focus:ring-lime-500"
                           />
                           <span className="font-medium text-slate-800">{ib.remark || ib.name || `Group #${ib.id}`}</span>
                           <span className="text-[10px] text-lime-700 font-mono bg-lime-100 px-1 py-0.5 rounded">ID: {ib.id}</span>
                         </label>
                       );
                     })}
                   </div>
                 </div>
               ) : (
                 <div className="flex gap-2">
                   <input
                     type="text"
                     value={form.panel6InboundId}
                     onChange={e => {
                       const val = e.target.value;
                       const nums = val.split(',').map(v => parseInt(v.trim())).filter(n => !isNaN(n));
                       setForm({
                         ...form,
                         panel6InboundId: val,
                         panel6InboundIds: nums
                       });
                     }}
                     dir="ltr"
                     className="w-full px-3 py-2 border rounded-md text-xs font-mono bg-white"
                     placeholder="آیدی گروه پاسارگاد ۲ (مثلاً 24 یا 24, 25)"
                   />
                   <span className="text-[10px] text-lime-700 self-center">در صورت خالی بودن از پیش‌فرض پنل استفاده می‌شود.</span>
                 </div>
               )}
             </div>
           )}
         </div>

         <div className="mt-5 flex flex-col-reverse sm:flex-row justify-end gap-2">
            {editingProductId && (
              <button onClick={cancelEdit} className="w-full sm:w-auto bg-slate-100 text-slate-700 hover:bg-slate-200 px-4 py-2.5 rounded-lg font-semibold text-sm transition">
                انصراف از ویرایش
              </button>
            )}
            <button onClick={addProduct} disabled={savingProduct} className={`w-full sm:w-auto ${editingProductId ? 'bg-amber-600 hover:bg-amber-700' : 'bg-indigo-600 hover:bg-indigo-700'} disabled:opacity-60 text-white px-6 py-2.5 rounded-lg font-bold text-sm transition shadow-sm`}>
               {savingProduct ? '⏳ در حال ذخیره...' : (editingProductId ? '💾 ذخیره تغییرات محصول' : '➕ ثبت و افزودن محصول')}
            </button>
         </div>
       </div>

       {/* بخش عملیات گروهی */}
       {products.length > 0 && (
         <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 mb-6">
           <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
             <div className="flex items-center gap-3">
               <input 
                 type="checkbox" 
                 checked={selectedProductIds.length === products.length && products.length > 0}
                 onChange={(e) => {
                   if (e.target.checked) {
                     setSelectedProductIds(products.map(p => p.id));
                   } else {
                     setSelectedProductIds([]);
                   }
                 }}
                 className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 w-4 h-4 cursor-pointer"
                 id="select-all-products"
               />
               <label htmlFor="select-all-products" className="text-sm font-semibold text-slate-700 cursor-pointer select-none">
                 انتخاب همه محصولات جهت ویرایش گروهی ({products.length} محصول)
               </label>
               {selectedProductIds.length > 0 && (
                 <span className="text-xs bg-indigo-100 text-indigo-800 font-bold px-2 py-0.5 rounded-full">
                   {selectedProductIds.length} محصول انتخاب شده
                 </span>
               )}
             </div>
             
             {selectedProductIds.length > 0 && (
               <button 
                 onClick={() => setSelectedProductIds([])} 
                 className="text-xs text-red-600 hover:text-red-800 font-semibold"
               >
                 لغو انتخاب‌ها
               </button>
             )}
           </div>

           {selectedProductIds.length > 0 && (
             <div className="mt-4 pt-4 border-t border-slate-200 space-y-4">
               <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                 <Settings2 className="w-4 h-4 text-indigo-600" />
                 تنظیمات گروهی محصولات انتخاب شده ({selectedProductIds.length} محصول)
               </h3>

               {/* Bulk Flexible Multi-Panel Type & Combo Sub Mode */}
               <div className="space-y-2.5 bg-white p-3 rounded-lg border border-slate-200 text-xs">
                 <div className="flex flex-wrap items-center justify-between gap-2">
                   <span className="font-bold text-slate-700">تغییر گروهی پنل یا ترکیب پنل‌ها (برای تغییر پنل، موارد دلخواه را تیک بزنید):</span>
                   {bulkComboPanels.length > 0 && (
                     <button type="button" onClick={() => setBulkComboPanels([])} className="text-[11px] text-rose-600 hover:underline">
                       پاک کردن انتخاب پنل‌ها (بدون تغییر پنل)
                     </button>
                   )}
                 </div>
                 <div className="flex flex-wrap gap-2">
                   {PANEL_DEFS.map(pd => {
                     const checked = bulkComboPanels.includes(pd.key);
                     return (
                       <label key={pd.key} className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border cursor-pointer ${checked ? `${pd.activeCard} font-bold` : 'bg-slate-50 border-slate-200 text-slate-700'}`}>
                         <input
                           type="checkbox"
                           checked={checked}
                           onChange={e => {
                             if (e.target.checked) setBulkComboPanels([...bulkComboPanels, pd.key]);
                             else setBulkComboPanels(bulkComboPanels.filter(k => k !== pd.key));
                           }}
                           className="rounded border-slate-300"
                         />
                         <span>{pd.icon} {pd.short}</span>
                       </label>
                     );
                   })}
                 </div>
                 <div className="flex flex-wrap items-center gap-2 pt-1">
                   <span className="font-semibold text-slate-600">حالت لینک ساب ترکیبی:</span>
                   <select
                     value={bulkComboSubMode}
                     onChange={e => setBulkComboSubMode(e.target.value)}
                     className="px-2.5 py-1 border rounded-md bg-white text-xs"
                   >
                     <option value="">بدون تغییر حالت لینک ساب</option>
                     <option value="unified">🌐 لینک یکپارچه ترکیبی (/sub/TOKEN)</option>
                     <option value="all_separate">📑 ارسال همه لینک‌ها جداگانه</option>
                     {PANEL_DEFS.map(pd => (
                       <option key={pd.key} value={pd.key}>{pd.icon} فقط لینک ساب {pd.short}</option>
                     ))}
                   </select>
                 </div>
               </div>

               {/* Bulk Sanaei inbounds */}
               {inbounds.length > 0 && (
                 <div>
                   <label className="block text-xs font-semibold text-slate-700 mb-1">اینباندهای سنایی برای محصولات انتخابی:</label>
                   <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 p-2.5 bg-white rounded-lg border max-h-32 overflow-y-auto">
                     {inbounds.map((ib: any) => {
                       const isChecked = bulkInboundIds.includes(ib.id);
                       return (
                         <label key={ib.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                           <input 
                             type="checkbox" 
                             checked={isChecked}
                             onChange={e => {
                               let updated = [...bulkInboundIds];
                               if (e.target.checked) {
                                 if (!updated.includes(ib.id)) updated.push(ib.id);
                               } else {
                                 updated = updated.filter(id => id !== ib.id);
                               }
                               setBulkInboundIds(updated);
                             }}
                             className="rounded border-slate-300 text-blue-600"
                           />
                           <span>{ib.remark} (ID: {ib.id})</span>
                         </label>
                       );
                     })}
                   </div>
                 </div>
               )}

               {/* Bulk Rebecca tags */}
               {rebeccaInbounds.length > 0 && (
                 <div>
                   <label className="block text-xs font-semibold text-slate-700 mb-1">اینباندهای ربکا برای محصولات انتخابی:</label>
                   <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 p-2.5 bg-white rounded-lg border max-h-32 overflow-y-auto">
                     {rebeccaInbounds.map((ib: any) => {
                       const isChecked = bulkRebeccaTags.includes(ib.tag);
                       return (
                         <label key={ib.tag} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                           <input 
                             type="checkbox" 
                             checked={isChecked}
                             onChange={e => {
                               let updated = [...bulkRebeccaTags];
                               if (e.target.checked) {
                                 if (!updated.includes(ib.tag)) updated.push(ib.tag);
                               } else {
                                 updated = updated.filter(t => t !== ib.tag);
                               }
                               setBulkRebeccaTags(updated);
                             }}
                             className="rounded border-slate-300 text-purple-600"
                           />
                           <span>{ib.tag}</span>
                         </label>
                       );
                     })}
                   </div>
                 </div>
               )}

               {/* Bulk Panel 5 groups */}
               {panel5Inbounds.length > 0 && (
                 <div>
                   <label className="block text-xs font-semibold text-slate-700 mb-1">گروه‌های پنل ۵ (پاسارگاد) برای محصولات انتخابی:</label>
                   <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 p-2.5 bg-white rounded-lg border max-h-32 overflow-y-auto">
                     {panel5Inbounds.map((ib: any) => {
                       const isChecked = bulkPanel5Ids.includes(ib.id);
                       return (
                         <label key={ib.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                           <input
                             type="checkbox"
                             checked={isChecked}
                             onChange={e => {
                               let updated = [...bulkPanel5Ids];
                               if (e.target.checked) {
                                 if (!updated.includes(ib.id)) updated.push(ib.id);
                               } else {
                                 updated = updated.filter(id => id !== ib.id);
                               }
                               setBulkPanel5Ids(updated);
                             }}
                             className="rounded border-slate-300 text-emerald-600"
                           />
                           <span>{ib.remark || ib.name} (ID: {ib.id})</span>
                         </label>
                       );
                     })}
                   </div>
                 </div>
               )}

               {/* Bulk Panel 6 groups */}
               {panel6Inbounds.length > 0 && (
                 <div>
                   <label className="block text-xs font-semibold text-slate-700 mb-1">گروه‌های پنل ۶ (پاسارگاد ۲) برای محصولات انتخابی:</label>
                   <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 p-2.5 bg-white rounded-lg border max-h-32 overflow-y-auto">
                     {panel6Inbounds.map((ib: any) => {
                       const isChecked = bulkPanel6Ids.includes(ib.id);
                       return (
                         <label key={ib.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                           <input
                             type="checkbox"
                             checked={isChecked}
                             onChange={e => {
                               let updated = [...bulkPanel6Ids];
                               if (e.target.checked) {
                                 if (!updated.includes(ib.id)) updated.push(ib.id);
                               } else {
                                 updated = updated.filter(id => id !== ib.id);
                               }
                               setBulkPanel6Ids(updated);
                             }}
                             className="rounded border-slate-300 text-lime-600"
                           />
                           <span>{ib.remark || ib.name} (ID: {ib.id})</span>
                         </label>
                       );
                     })}
                   </div>
                 </div>
               )}

               <div className="flex justify-end gap-2">
                 <button
                   onClick={async () => {
                     if (!confirm(`آیا مطمئن هستید که می‌خواهید تنظیمات ${selectedProductIds.length} محصول انتخابی را بروزرسانی کنید؟`)) {
                       return;
                     }
                     
                     try {
                       const payload: any = {
                         productIds: selectedProductIds
                       };
                       if (bulkComboPanels.length > 0) payload.panelType = buildPanelTypeFromList(bulkComboPanels);
                       if (bulkComboSubMode) payload.comboSubMode = bulkComboSubMode;
                       if (bulkInboundIds.length > 0) {
                         payload.inboundIds = bulkInboundIds;
                         payload.inboundId = bulkInboundIds[0];
                       }
                       if (bulkRebeccaTags.length > 0) {
                         payload.rebeccaInboundTags = bulkRebeccaTags;
                       }
                       if (bulkPanel5Ids.length > 0) {
                         payload.panel5InboundIds = bulkPanel5Ids;
                         payload.panel5InboundId = bulkPanel5Ids[0];
                       }
                       if (bulkPanel6Ids.length > 0) {
                         payload.panel6InboundIds = bulkPanel6Ids;
                         payload.panel6InboundId = bulkPanel6Ids[0];
                       }

                       const res = await fetch('/api/products/bulk-update-inbounds', {
                         method: 'POST',
                         headers: { 'Content-Type': 'application/json' },
                         body: JSON.stringify(payload)
                       });
                       const data = await res.json();
                       if (data.success) {
                         setProducts(data.products);
                         setSelectedProductIds([]);
                         setBulkInboundIds([]);
                         setBulkRebeccaTags([]);
                         setBulkPanel5Ids([]);
                         setBulkPanel6Ids([]);
                         setBulkComboPanels([]);
                         setBulkComboSubMode('');
                         alert('✅ تنظیمات محصولات با موفقیت به صورت گروهی تغییر یافت.');
                       } else {
                         alert('خطا در اعمال تغییرات: ' + data.message);
                       }
                     } catch (e: any) {
                       alert('خطای ارتباط با سرور: ' + e.message);
                     }
                   }}
                   className="bg-indigo-600 text-white px-4 py-2 rounded-md hover:bg-indigo-700 text-xs font-semibold transition"
                 >
                   اعمال همزمان بر روی {selectedProductIds.length} محصول
                 </button>
               </div>
             </div>
           )}
         </div>
       )}

       {/* Quick Search & Category Filter for Mobile Convenience */}
       {products.length > 0 && (
         <div className="bg-white p-3 sm:p-4 rounded-xl border border-slate-200 shadow-xs mb-4 flex flex-col sm:flex-row gap-2">
           <input
             type="text"
             value={productSearch}
             onChange={e => setProductSearch(e.target.value)}
             placeholder="🔍 جستجوی سریع نام محصول یا حجم..."
             className="flex-1 px-3 py-2 border border-slate-300 rounded-lg text-sm bg-slate-50/70 focus:ring-2 focus:ring-indigo-500"
           />
           <select
             value={filterCatId}
             onChange={e => setFilterCatId(e.target.value)}
             className="sm:w-52 px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white font-semibold"
           >
             <option value="all">همه دسته‌ها ({products.length})</option>
             {categories.map(c => (
               <option key={c.id} value={String(c.id)}>{c.name}</option>
             ))}
           </select>
         </div>
       )}

       <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-6">
          {products
            .filter(p => {
              const matchesCat = filterCatId === 'all' || String(p.categoryId || '') === filterCatId;
              const q = productSearch.trim().toLowerCase();
              const matchesQ = !q || String(p.name || '').toLowerCase().includes(q) || String(p.volumeGb || '').includes(q);
              return matchesCat && matchesQ;
            })
            .map(p => {
            const panelType = p.panelType || 'sanaei';
            return (
              <div key={p.id} className={`bg-white border rounded-xl p-4 sm:p-6 shadow-sm flex flex-col hover:shadow-md transition ${editingProductId === p.id ? 'border-amber-400 ring-2 ring-amber-100' : 'border-slate-200'} ${p.disabled ? 'opacity-60' : ''}`}>
                 <div className="flex items-start justify-between mb-2 gap-2">
                   <h3 className={`text-base font-bold text-slate-900 ${p.disabled ? 'line-through text-slate-500' : ''}`}>
                     {p.name} {p.disabled && '(غیرفعال)'}
                     {p.isPayAsYouGo && <span className="mr-2 text-[10px] bg-amber-100 text-amber-700 font-bold px-1.5 py-0.5 rounded align-middle">PAYG</span>}
                   </h3>
                   <input 
                     type="checkbox" 
                     checked={selectedProductIds.includes(p.id)}
                     onChange={(e) => {
                       if (e.target.checked) {
                         setSelectedProductIds([...selectedProductIds, p.id]);
                       } else {
                         setSelectedProductIds(selectedProductIds.filter(id => id !== p.id));
                       }
                     }}
                     className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 w-5 h-5 cursor-pointer flex-shrink-0 mt-1"
                   />
                 </div>

                 <div className="flex flex-wrap items-center gap-1.5 mb-3">
                   {PANEL_DEFS.map(pd => hasPanelToken(panelType, pd.key) && (
                     <span key={pd.key} className={`text-[11px] ${pd.badgeBg} font-bold px-2 py-0.5 rounded flex items-center gap-1`}>
                       {pd.icon} {pd.short}
                     </span>
                   ))}
                   {getActivePanelsFromType(panelType).length > 1 && (
                     <span className="text-[11px] bg-indigo-100 text-indigo-800 font-bold px-2 py-0.5 rounded flex items-center gap-1">
                       {p.comboSubMode === 'all_separate' ? '📑 ساب جداگانه' : (p.comboSubMode && p.comboSubMode !== 'unified' ? `🔗 ساب ${PANEL_DEFS.find(d => d.key === p.comboSubMode)?.short || p.comboSubMode}` : '🌐 ساب یکپارچه')}
                     </span>
                   )}
                   {p.categoryId && (
                     <span className="text-[11px] text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
                       📁 {categories.find(c => c.id === p.categoryId)?.name || 'دسته نامشخص'}
                     </span>
                   )}
                 </div>

                 <div className="text-2xl font-black text-indigo-600 mb-4">
                   {p.price.toLocaleString()} <span className="text-sm font-normal text-slate-500">{p.isPayAsYouGo ? 'تومان / هر گیگ' : 'تومان'}</span>
                 </div>
                 <div className="space-y-2 mb-6 flex-1 text-sm text-slate-700">
                   <div className="flex justify-between border-b pb-1"><span>میزان حجم:</span><span className="font-bold text-slate-800">{p.isPayAsYouGo ? 'نامحدود (PAYG)' : p.volumeGb === 0 ? 'نامحدود' : `${p.volumeGb} GB`}</span></div>
                   <div className="flex justify-between border-b pb-1"><span>مدت زمان:</span><span className="font-bold text-slate-800">{p.isPayAsYouGo ? 'نامحدود' : p.durationDays === 0 ? 'نامحدود' : `${p.durationDays} روز`}</span></div>
                   <div className="flex justify-between border-b pb-1"><span>محدودیت IP:</span><span className="font-bold text-slate-800">{p.limitIp || 0}</span></div>
                   {hasPanelToken(panelType, 'sanaei') && (
                     <div className="flex justify-between pb-1 border-b">
                       <span>اینباندهای سنایی:</span>
                       <span className="font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded text-[11px]">
                         {p.inboundIds && p.inboundIds.length > 0 
                           ? p.inboundIds.map((id: number) => `ID ${id}`).join(', ') 
                           : (p.inboundId ? `ID ${p.inboundId}` : 'پیشفرض')}
                       </span>
                     </div>
                   )}
                   {hasPanelToken(panelType, 'panel4') && (
                     <div className="flex justify-between pb-1 border-b">
                       <span>اینباندهای پنل ۴:</span>
                       <span className="font-bold text-amber-600 bg-amber-50 px-2 py-0.5 rounded text-[11px]">
                         {p.panel4InboundIds && p.panel4InboundIds.length > 0 
                           ? p.panel4InboundIds.map((id: number) => `ID ${id}`).join(', ') 
                           : (p.panel4InboundId ? `ID ${p.panel4InboundId}` : 'پیشفرض')}
                       </span>
                     </div>
                   )}
                   {hasPanelToken(panelType, 'panel5') && (
                     <div className="flex justify-between pb-1 border-b">
                       <span>گروه‌های پاسارگاد (پنل ۵):</span>
                       <span className="font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded text-[11px]">
                         {p.panel5InboundIds && p.panel5InboundIds.length > 0
                           ? p.panel5InboundIds.map((id: number) => `ID ${id}`).join(', ')
                           : (p.panel5InboundId ? `ID ${p.panel5InboundId}` : 'پیشفرض')}
                       </span>
                     </div>
                   )}
                   {hasPanelToken(panelType, 'panel6') && (
                     <div className="flex justify-between pb-1 border-b">
                       <span>گروه‌های پاسارگاد ۲ (پنل ۶):</span>
                       <span className="font-bold text-lime-700 bg-lime-50 px-2 py-0.5 rounded text-[11px]">
                         {p.panel6InboundIds && p.panel6InboundIds.length > 0
                           ? p.panel6InboundIds.map((id: number) => `ID ${id}`).join(', ')
                           : (p.panel6InboundId ? `ID ${p.panel6InboundId}` : 'پیشفرض')}
                       </span>
                     </div>
                   )}
                   {hasPanelToken(panelType, 'mrocean') && (
                     <div className="flex justify-between pb-1 border-b">
                       <span>پنل مستر اوشن:</span>
                       <span className="font-bold text-cyan-700 bg-cyan-50 px-2 py-0.5 rounded text-[11px]">
                         نمایندگی MR OCEAN
                       </span>
                     </div>
                   )}
                   {hasPanelToken(panelType, 'rebecca') && (
                     <div className="flex justify-between pb-1">
                       <span>اینباندهای ربکا:</span>
                       <span className="font-bold text-purple-600 bg-purple-50 px-2 py-0.5 rounded text-[11px]">
                         {p.rebeccaInboundTags && p.rebeccaInboundTags.length > 0
                           ? p.rebeccaInboundTags.join(', ')
                           : 'همه اینباندها (پیش‌فرض)'}
                       </span>
                     </div>
                   )}
                 </div>
                 <div className="flex gap-2 w-full mt-2">
                    <button onClick={() => startEditProduct(p)} className="flex-1 py-2.5 sm:py-1.5 flex items-center justify-center gap-1 text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-lg transition font-bold text-xs active:scale-95">
                      <Edit2 className="w-3.5 h-3.5" /> <span>ویرایش</span>
                    </button>
                    <button onClick={() => toggleProductStatus(p)} className={`flex-1 py-2.5 sm:py-1.5 flex items-center justify-center gap-1 ${p.disabled ? 'text-green-700 bg-green-50 border-green-300' : 'text-slate-700 bg-slate-50 border-slate-300'} border rounded-lg transition font-bold text-xs active:scale-95`} title={p.disabled ? 'فعال کردن' : 'غیرفعال کردن'}>
                      {p.disabled ? <CheckCircle className="w-3.5 h-3.5" /> : <Box className="w-3.5 h-3.5" />} <span>{p.disabled ? 'فعال' : 'غیرفعال'}</span>
                    </button>
                    <button onClick={() => deleteProduct(p.id)} className="flex-1 py-2.5 sm:py-1.5 flex items-center justify-center gap-1 text-red-700 bg-red-50 hover:bg-red-100 border border-red-300 rounded-lg transition font-bold text-xs active:scale-95">
                      <Trash2 className="w-3.5 h-3.5" /> <span>حذف</span>
                    </button>
                 </div>
              </div>
            );
          })}
          {loadingProducts && products.length === 0 && (
            <div className="col-span-full bg-slate-100/50 text-slate-500 text-center p-12 rounded-xl border border-dashed">در حال بارگذاری لیست محصولات...</div>
          )}
          {!loadingProducts && !productsError && products.length === 0 && (
            <div className="col-span-full bg-slate-100/50 text-slate-500 text-center p-12 rounded-xl border border-dashed">هنوز هیچ پکیجی ثبت نکرده‌اید. از بخش بالا پکیج جدید تعریف کنید.</div>
          )}
       </div>

       {/* Floating Mobile Quick Create / Jump-to-Edit Button */}
       <button
         type="button"
         onClick={() => {
           if (!editingProductId) cancelEdit();
           scrollToProductForm();
         }}
         className={`md:hidden fixed bottom-20 left-3.5 z-20 px-4 py-2.5 rounded-full text-white text-xs font-bold shadow-lg flex items-center gap-1.5 active:scale-95 transition ${
           editingProductId ? 'bg-amber-600 shadow-amber-600/40' : 'bg-indigo-600 shadow-indigo-600/40'
         }`}
       >
         {editingProductId ? <Edit2 className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
         <span>{editingProductId ? 'بازگشت به ویرایش' : 'محصول جدید'}</span>
       </button>
    </div>
  );
}

function UsersView({ isActive = true }: { isActive?: boolean }) {
  const [users, setUsers] = useState<any[]>([]);
  const [loadingUsers, setLoadingUsers] = useState<boolean>(true);
  const [usersError, setUsersError] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const usersMountedRef = useRef(false);

  const loadUsers = async (attempt: number = 0, silent: boolean = false) => {
    if (!silent) {
      setLoadingUsers(true);
    }
    setUsersError('');
    try {
      const res = await fetch('/api/admin/users', { cache: 'no-store' });
      if (!res.ok) {
        if (res.status === 404) {
          const fallbackRes = await fetch('/api/state', { cache: 'no-store' });
          if (!fallbackRes.ok) throw new Error(`HTTP ${fallbackRes.status}`);
          const fs = await fallbackRes.json();
          setUsers(Array.isArray(fs.users) ? fs.users : []);
          return;
        }
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      setUsers(Array.isArray(data.users) ? data.users : []);
    } catch (err: any) {
      if (attempt < 2) {
        setTimeout(() => loadUsers(attempt + 1, silent), 1200);
        return;
      }
      setUsersError(err?.message || 'خطا در دریافت لیست مشتریان');
    } finally {
      setLoadingUsers(false);
    }
  };

  useEffect(() => {
    loadUsers(0, false).finally(() => {
      usersMountedRef.current = true;
    });
  }, []);

  useEffect(() => {
    if (isActive && usersMountedRef.current) {
      loadUsers(0, true);
    }
  }, [isActive]);

  const charge = async (chatId: number) => {
    const amount = prompt("Enter amount to add (Toman):", "10000");
    if (!amount) return;
    const res = await fetch(`/api/users/${chatId}/charge`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({ amount: Number(amount) })
    });
    const data = await res.json();
    if(data.success) {
      setUsers(users.map(u => u.chatId === chatId ? {...u, balance: data.balance} : u));
    }
  };

  const toggleSeller = async (chatId: number, currentStatus: boolean) => {
    if(!confirm(`آیا از تغییر نقش این کاربر به ${currentStatus ? 'کاربر عادی' : 'فروشنده'} مطمئن هستید؟`)) return;
    const res = await fetch(`/api/users/${chatId}/role`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({ isSeller: !currentStatus })
    });
    const data = await res.json();
    if(data.success) {
      setUsers(users.map(u => u.chatId === chatId ? {...u, isSeller: !currentStatus, debt: !currentStatus ? (u.debt || 0) : u.debt} : u));
    }
  };

  const settleDebt = async (chatId: number) => {
    if(!confirm('آیا از صفر کردن بدهی این فروشنده مطمئن هستید؟ (تسویه حساب)')) return;
    const res = await fetch(`/api/users/${chatId}/settle`, { method: 'POST' });
    const data = await res.json();
    if(data.success) {
      setUsers(users.map(u => u.chatId === chatId ? {...u, debt: 0} : u));
    }
  };

  const toggleTest = async (chatId: number, currentStatus: boolean) => {
    const res = await fetch(`/api/users/${chatId}/reset-test`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({ testUsed: !currentStatus, testCount: currentStatus ? 0 : 1 })
    });
    const data = await res.json();
    if(data.success) {
      setUsers(users.map(u => u.chatId === chatId ? {...u, testUsed: data.testUsed, testCount: data.testCount} : u));
    }
  };

  const editUserTestQuota = async (u: any) => {
    const currentLimit = u.freeTestLimit !== undefined && u.freeTestLimit !== null ? String(u.freeTestLimit) : '';
    const input = prompt(
      `سقف تعداد تست رایگان برای کاربر ${u.username ? '@' + u.username : u.chatId} را وارد کنید:\n` +
      `• عدد مثبت (مثلاً 2 یا 5) = تعداد دفعات مجاز\n` +
      `• عدد 0 = نامحدود\n` +
      `• عدد -1 = مسدود کردن تست\n` +
      `• خالی گذاشتن = استفاده از پیش‌فرض تنظیمات کل\n\n` +
      `(تعداد تست استفاده‌شده فعلی: ${u.testCount ?? (u.testUsed ? 1 : 0)})`,
      currentLimit
    );
    if (input === null) return;
    const trimmed = input.trim();
    const payload: any = { freeTestLimit: trimmed === '' ? null : Number(trimmed) };
    if (trimmed !== '' && isNaN(payload.freeTestLimit)) {
      alert('مقدار وارد شده معتبر نیست.');
      return;
    }
    const shouldReset = (u.testCount || u.testUsed)
      ? confirm('آیا شمارنده تست‌های استفاده‌شده این کاربر نیز به صفر بازنشانی شود؟')
      : false;
    if (shouldReset) {
      payload.testUsed = false;
      payload.testCount = 0;
    }
    const res = await fetch(`/api/users/${u.chatId}/reset-test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.success && data.user) {
      setUsers(users.map(item => item.chatId === u.chatId ? data.user : item));
    }
  };

  const filteredUsers = users.filter((u) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      String(u.chatId || '').includes(q) ||
      String(u.username || '').toLowerCase().includes(q) ||
      String(u.name || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="max-w-5xl mx-auto space-y-4" dir="rtl">
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="font-bold text-slate-800 text-sm">مشتریان و کاربران ثبت‌شده</span>
          <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
            {users.length.toLocaleString()} کاربر
          </span>
        </div>
        <div className="flex items-center gap-2 flex-1 max-w-md justify-end">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="جستجو با آیدی عددی یا یوزرنیم..."
            className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
          />
          <button
            onClick={() => loadUsers(0)}
            disabled={loadingUsers}
            className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingUsers ? 'animate-spin' : ''}`} />
            بروزرسانی
          </button>
        </div>
      </div>

      {usersError && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-center justify-between gap-3">
          <span className="text-red-700 text-sm font-medium">❌ خطا در بارگذاری لیست مشتریان ({usersError})</span>
          <button
            onClick={() => loadUsers(0)}
            className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-semibold"
          >
            تلاش مجدد
          </button>
        </div>
      )}

      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-x-auto">
        <table className="w-full text-right">
          <thead className="bg-slate-50 border-b">
            <tr>
              <th className="px-6 py-4 font-semibold text-slate-600">کاربر / آیدی</th>
              <th className="px-6 py-4 font-semibold text-slate-600">نقش</th>
              <th className="px-6 py-4 font-semibold text-slate-600">موجودی / بدهی</th>
              <th className="px-6 py-4 font-semibold text-slate-600">تاریخ ثبت نام</th>
              <th className="px-6 py-4 font-semibold text-slate-600 text-left">عملیات</th>
            </tr>
          </thead>
          <tbody>
            {filteredUsers.map(u => {
              const usedTests = typeof u.testCount === 'number' ? u.testCount : (u.testUsed ? 1 : 0);
              const customLimit = u.freeTestLimit !== undefined && u.freeTestLimit !== null ? Number(u.freeTestLimit) : null;
              const limitLabel = customLimit === null ? 'پیش‌فرض' : customLimit === 0 ? 'نامحدود' : customLimit < 0 ? 'مسدود' : `${customLimit}`;
              return (
              <tr key={u.chatId} className="border-b last:border-0 hover:bg-slate-50 transition">
                <td className="px-6 py-4">
                  <div className="font-medium text-slate-900" dir="ltr">{u.username ? `@${u.username}` : 'No Username'}</div>
                  <div className="text-sm text-slate-500 font-mono" dir="ltr">{u.chatId}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {customLimit !== null && customLimit < 0 ? (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] bg-rose-50 text-rose-700 border border-rose-200 font-semibold">⛔ تست مسدود</span>
                    ) : u.testUsed && (customLimit === null || (customLimit > 0 && usedTests >= customLimit)) ? (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] bg-amber-50 text-amber-700 border border-amber-200 font-semibold">🚫 تست: {usedTests} / {limitLabel}</span>
                    ) : (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] bg-teal-50 text-teal-700 border border-teal-200 font-semibold">🎁 تست: {usedTests} / {limitLabel}</span>
                    )}
                  </div>
                </td>
                <td className="px-6 py-4">
                  {u.isSeller ? (
                    <div>
                      <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-purple-100 text-purple-700 mb-1">فروشنده</span>
                    </div>
                  ) : (
                    <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-600">کاربر عادی</span>
                  )}
                </td>
                <td className="px-6 py-4">
                  {u.isSeller ? (
                     <div>
                       <div className="text-sm font-bold text-red-600">بدهی: {(u.debt || 0).toLocaleString()} ت</div>
                       <div className="text-xs text-slate-500 mt-1">فروش: {(u.totalSales || 0).toLocaleString()} ت</div>
                     </div>
                  ) : (
                     <div className="font-mono text-emerald-600 font-semibold text-sm">{(u.balance || 0).toLocaleString()} ت</div>
                  )}
                </td>
                <td className="px-6 py-4 text-sm text-slate-500">{u.registeredAt ? new Date(u.registeredAt).toLocaleDateString('fa-IR') : '—'}</td>
                <td className="px-6 py-4 text-left flex flex-wrap items-center justify-end gap-2">
                  <button onClick={() => editUserTestQuota(u)} className="px-2.5 py-1.5 rounded-md font-medium text-xs transition bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200">
                    🔢 سهمیه تست
                  </button>
                  <button onClick={() => toggleTest(u.chatId, !!u.testUsed)} className={`px-2.5 py-1.5 rounded-md font-medium text-xs transition ${u.testUsed ? 'bg-amber-50 text-amber-700 hover:bg-amber-100 border border-amber-200' : 'bg-slate-50 text-slate-500 hover:bg-slate-100 border border-slate-200'}`}>
                    {u.testUsed ? '🔄 ریست تست' : 'علامت تست‌شده'}
                  </button>
                  <button onClick={() => toggleSeller(u.chatId, !!u.isSeller)} className="px-3 py-1.5 bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-md font-medium text-xs transition">
                    تغییر نقش
                  </button>
                  {u.isSeller ? (
                     <button onClick={() => settleDebt(u.chatId)} className="px-3 py-1.5 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-md font-medium text-xs transition">
                       تسویه حساب
                     </button>
                  ) : (
                     <button onClick={() => charge(u.chatId)} className="inline-flex items-center px-3 py-1.5 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-md font-medium text-xs transition">
                       <BatteryCharging className="w-4 h-4 ml-1" /> شارژ موجودی
                     </button>
                  )}
                </td>
              </tr>
              );
            })}
            {loadingUsers && users.length === 0 && (
              <tr><td colSpan={5} className="px-6 py-8 text-center text-slate-500">در حال بارگذاری لیست مشتریان...</td></tr>
            )}
            {!loadingUsers && !usersError && filteredUsers.length === 0 && (
              <tr><td colSpan={5} className="px-6 py-8 text-center text-slate-500">{searchQuery.trim() ? 'کاربری با این مشخصات یافت نشد.' : 'هنوز کاربری ثبت نشده است.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function parseAmountInput(input: any): number | null {
  if (input === null || input === undefined) return null;
  let str = String(input).trim().toLowerCase();
  if (str === '') return null;
  
  if (['0', 'آزاد', 'نامحدود', 'سقف آزاد', 'unlimited', 'free', '-1', 'ندارد'].includes(str)) {
    return 0;
  }
  
  // Convert Persian & Arabic digits
  str = str.replace(/[۰-۹]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 1728));
  str = str.replace(/[٠-٩]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 1584));
  
  // Check for million / ملیون / میلیون / mil / million / m
  const millionMatch = str.match(/([\d\.]+)\s*(میلیون|ملیون|mil|million|m)/i);
  if (millionMatch) {
    const num = parseFloat(millionMatch[1]);
    if (!isNaN(num)) return Math.round(num * 1000000);
  }
  
  // Check for thousand / هزار / k / thousand / hezar
  const thousandMatch = str.match(/([\d\.]+)\s*(هزار|k|thousand|hezar)/i);
  if (thousandMatch) {
    const num = parseFloat(thousandMatch[1]);
    if (!isNaN(num)) return Math.round(num * 1000);
  }
  
  // Remove non-numeric characters except digits and decimal point
  str = str.replace(/[^\d\.]/g, '');
  const num = parseFloat(str);
  return isNaN(num) ? null : Math.round(num);
}

function SellersView({ isActive = true }: { isActive?: boolean }) {
  const [users, setUsers] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [loadingSellers, setLoadingSellers] = useState<boolean>(true);
  const [sellersError, setSellersError] = useState<string>('');
  const sellersMountedRef = useRef(false);
  const [newChatId, setNewChatId] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPortalUsername, setNewPortalUsername] = useState('');
  const [newPortalPassword, setNewPortalPassword] = useState('');
  const [newLimit, setNewLimit] = useState('1000000');
  const [loading, setLoading] = useState(false);
  
  const [discountModalUser, setDiscountModalUser] = useState<any>(null);
  const [editingDiscounts, setEditingDiscounts] = useState<any[]>([]);
  const [servicesModalUser, setServicesModalUser] = useState<any>(null);
  const [apiModalUser, setApiModalUser] = useState<any>(null);

  const handleRegenerateSellerApiKey = async (chatId: number) => {
    if (!confirm('آیا از ساخت مجدد کلید وب‌سرویس (API Key) این همکار مطمئن هستید؟ کلید قبلی در ربات متصل‌شده غیرفعال خواهد شد.')) return;
    try {
      const res = await fetch(`/api/users/${chatId}/regenerate-api-key`, { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        if (data.users) setUsers(data.users);
        if (data.user) setApiModalUser(data.user);
        alert('✅ کلید جدید وب‌سرویس (API Key) همکار با موفقیت تولید شد.');
      } else {
        alert('خطا: ' + (data.message || 'نامشخص'));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + e.message);
    }
  };

  const handleToggleSellerApiAccess = async (chatId: number, currentEnabled: boolean) => {
    try {
      const res = await fetch(`/api/users/${chatId}/toggle-api-access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiEnabled: !currentEnabled })
      });
      const data = await res.json();
      if (data.success) {
        if (data.users) setUsers(data.users);
        if (data.user) setApiModalUser(data.user);
      } else {
        alert('خطا: ' + (data.message || 'نامشخص'));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + e.message);
    }
  };

  const handleSettlePaygPurchase = async (chatId: number, purchaseId: string) => {
    if (!confirm('آیا مطمئن هستید که می‌خواهید حجم دوره جاری این سرویس مصرف آزاد (PAYG) را تسویه کنید؟\nحجم مصرفی فعلی به عنوان مبنای جدید در نظر گرفته می‌شود و محاسبه بدهی از این به بعد اعمال خواهد شد.')) return;
    try {
      const res = await fetch(`/api/users/${chatId}/purchases/${purchaseId}/settle-payg`, { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        alert(data.message || 'با موفقیت تسویه شد.');
        if (data.users) setUsers(data.users);
        if (data.user) setServicesModalUser(data.user);
      } else {
        alert('خطا: ' + (data.message || 'نامشخص'));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + e.message);
    }
  };

  const handleSetBaseVolume = async (chatId: number, purchaseId: string, currentBaseGb: number) => {
    const val = prompt('حجم مبنای محاسبه را به گیگابایت (GB) وارد نمایید:\n(ترافیک تا این سقف به عنوان تسویه‌شده در نظر گرفته شده و محاسبه بدهی از این عدد به بعد انجام می‌شود)', String(currentBaseGb.toFixed(2)));
    if (val === null) return;
    const numGb = parseFloat(val);
    if (isNaN(numGb) || numGb < 0) {
      alert('مقدار گیگابایت وارد شده معتبر نیست.');
      return;
    }
    try {
      const res = await fetch(`/api/users/${chatId}/purchases/${purchaseId}/set-base-volume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseGb: numGb })
      });
      const data = await res.json();
      if (data.success) {
        alert(data.message || 'حجم مبنا با موفقیت تنظیم گردید.');
        if (data.users) setUsers(data.users);
        if (data.user) setServicesModalUser(data.user);
      } else {
        alert('خطا: ' + (data.message || 'نامشخص'));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + e.message);
    }
  };

  const fetchUsers = async (attempt: number = 0, silent: boolean = false) => {
    if (!silent) {
      setLoadingSellers(true);
    }
    setSellersError('');
    try {
      const res = await fetch('/api/admin/sellers', { cache: 'no-store' });
      if (!res.ok) {
        if (res.status === 404) {
          const fallbackRes = await fetch('/api/state', { cache: 'no-store' });
          if (!fallbackRes.ok) throw new Error(`HTTP ${fallbackRes.status}`);
          const fs = await fallbackRes.json();
          setUsers(Array.isArray(fs.users) ? fs.users : []);
          setProducts(Array.isArray(fs.products) ? fs.products : []);
          setCategories(Array.isArray(fs.categories) ? fs.categories : []);
          return;
        }
        throw new Error(`HTTP ${res.status}`);
      }
      const s = await res.json();
      setUsers(Array.isArray(s.users) ? s.users : []);
      setProducts(Array.isArray(s.products) ? s.products : []);
      setCategories(Array.isArray(s.categories) ? s.categories : []);
    } catch (err: any) {
      if (attempt < 2) {
        setTimeout(() => fetchUsers(attempt + 1, silent), 1200);
        return;
      }
      setSellersError(err?.message || 'خطا در دریافت لیست همکاران');
    } finally {
      setLoadingSellers(false);
    }
  };

  useEffect(() => {
    fetchUsers(0, false).finally(() => {
      sellersMountedRef.current = true;
    });
  }, []);

  useEffect(() => {
    if (isActive && sellersMountedRef.current) {
      fetchUsers(0, true);
    }
  }, [isActive]);

  const sellers = users.filter((u) => u.isSeller);

  const handleAddSeller = async (e: any) => {
    e.preventDefault();
    if (!newChatId) {
      alert('شناسه عددی کاربری الزامی است.');
      return;
    }
    setLoading(true);
    try {
      const parsedLimit = parseAmountInput(newLimit);
      const isUnlimited = parsedLimit !== null && parsedLimit <= 0;
      const finalLimit = isUnlimited ? 0 : (parsedLimit === null ? 1000000 : parsedLimit);
      const res = await fetch('/api/users/add-seller', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId: newChatId,
          username: newUsername,
          portalUsername: newPortalUsername,
          portalPassword: newPortalPassword,
          debtLimit: finalLimit,
          isUnlimitedLimit: isUnlimited,
        }),
      });
      const data = await res.json();
      if (data.success) {
        alert('همکار جدید با موفقیت اضافه شد.');
        setUsers(data.users || []);
        setNewChatId('');
        setNewUsername('');
        setNewPortalUsername('');
        setNewPortalPassword('');
        setNewLimit('1000000');
      } else {
        alert('خطا: ' + data.message);
      }
    } catch (err: any) {
      alert('خطای اتصال: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleToggleEnablePurchase = async (chatId: number, purchaseId: string, currentDisabled: boolean) => {
    const nextEnable = !!currentDisabled; // If currently disabled, enable it
    try {
      const res = await fetch(`/api/users/${chatId}/purchases/${purchaseId}/toggle-enable`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enable: nextEnable })
      });
      const data = await res.json();
      if (data.success) {
        alert(data.message || (nextEnable ? 'کانفیگ فعال شد.' : 'کانفیگ غیرفعال شد.'));
        fetchUsers();
        if (servicesModalUser && servicesModalUser.chatId === chatId) {
          setServicesModalUser(data.user);
        }
      } else {
        alert('خطا: ' + (data.message || 'عملیات ناموفق بود'));
      }
    } catch (e: any) {
      alert('خطا در ارتباط با سرور: ' + e.message);
    }
  };

  const editPortalCredentials = async (user: any) => {
    const currentUsername = user.portalUsername || user.username || `seller_${user.chatId}`;
    const currentPassword = user.portalPassword || '123456';

    const newUsername = prompt(`نام کاربری ورود همکار به پورتال وب بی‌نام:`, currentUsername);
    if (newUsername === null) return;

    const newPassword = prompt(`کلمه عبور ورود همکار به پورتال وب بی‌نام:`, currentPassword);
    if (newPassword === null) return;

    try {
      const res = await fetch(`/api/users/${user.chatId}/portal-credentials`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          portalUsername: newUsername.trim(),
          portalPassword: newPassword.trim()
        })
      });
      const data = await res.json();
      if (data.success) {
        alert('✅ مشخصات ورود به پورتال وب بی‌نام همکار با موفقیت بروزرسانی شد.');
        fetchUsers();
      } else {
        alert(data.message || 'خطا در ثبت مشخصات');
      }
    } catch (e) {
      alert('خطا در ارتباط با سرور.');
    }
  };

  const paySellerDebtCustomAmount = async (chatId: number, currentDebt: number) => {
    const input = prompt(
      `میزان مبلغ پرداختی همکار را به تومان وارد کنید (مثلاً 50000 یا 500000 یا ۵۰ هزار | بدهی فعلی: ${(currentDebt || 0).toLocaleString()} تومان):`
    );
    if (input === null) return;
    const parsed = parseAmountInput(input);
    if (parsed === null || parsed <= 0) {
      alert('مبلغ وارد شده معتبر نیست.');
      return;
    }

    try {
      const res = await fetch(`/api/users/${chatId}/charge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: parsed })
      });
      const data = await res.json();
      if (data.success) {
        alert(`✅ مبلغ ${parsed.toLocaleString()} تومان به عنوان پرداخت بدهی/واریزی همکار با موفقیت منظور شد.`);
        fetchUsers();
      } else {
        alert('خطا: ' + (data.message || 'نامشخص'));
      }
    } catch (e: any) {
      alert('خطای شبکه: ' + e.message);
    }
  };

  const settleDebt = async (chatId: number) => {
    if (
      !confirm(
        'آیا مطمئن هستید که می‌خواهید بدهی مالی و حجمی این همکار را تسویه (صفر) کنید؟ مبلغ بدهی به مجموع واریزی‌های همکار اضافه می‌شود.'
      )
    )
      return;
    const res = await fetch(`/api/users/${chatId}/settle`, { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      setUsers(
        users.map((u) =>
          u.chatId === chatId ? { ...u, debt: 0, debtVolume: 0, totalPayments: data.totalPayments } : u
        )
      );
      alert('حساب بدهی همکار با موفقیت تسویه گردید.');
    }
  };

  const recalculateSeller = async (chatId: number) => {
    try {
      const res = await fetch(`/api/users/${chatId}/recalculate`, { method: 'POST' });
      const data = await res.json();
      if (data.success && data.user) {
        setUsers(users.map((u) => (u.chatId === chatId ? data.user : u)));
        alert('تراز مالی، تخفیفات و بدهی همکار با موفقیت محاسبه مجدد و همگام‌سازی شد.');
      } else {
        alert('خطا در محاسبه مجدد: ' + (data.message || 'نامشخص'));
      }
    } catch (e: any) {
      alert('خطای اتصال: ' + e.message);
    }
  };

  const toggleUnlimitedLimit = async (chatId: number, currentUnlimited: boolean) => {
    const newUnlimited = !currentUnlimited;
    const res = await fetch(`/api/users/${chatId}/seller-limits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        isUnlimitedLimit: newUnlimited,
        debtLimit: newUnlimited ? 0 : 1000000,
      }),
    });
    const data = await res.json();
    if (data.success) {
      setUsers(
        users.map((u) =>
          u.chatId === chatId
            ? {
                ...u,
                isUnlimitedLimit: newUnlimited,
                debtLimit: newUnlimited ? 0 : (u.debtLimit && u.debtLimit > 0 ? u.debtLimit : 1000000),
              }
            : u
        )
      );
    }
  };

  const changeLimits = async (chatId: number, currentLimit?: number, currentVolumeGob?: number, currentDebt?: number, currentDiscount?: number, isUnlimited?: boolean) => {
    const limitPrompt = prompt(
      'سقف بدهی مجاز همکار را وارد کنید (به تومان، مثلاً 4000000 یا ۴ میلیون | برای سقف آزاد عدد 0 یا کلمه «آزاد» را وارد نمایید):',
      isUnlimited ? '0' : String(currentLimit || 1000000)
    );
    if (limitPrompt === null) return;
    const parsedLimit = parseAmountInput(limitPrompt);
    if (parsedLimit === null || parsedLimit < 0) {
      alert('مقدار سقف بدهی وارد شده معتبر نیست.');
      return;
    }

    const valVolumePrompt = prompt(
      'حجم بدهی همکار را وارد کنید (گیگابایت):',
      String(currentVolumeGob || 0)
    );
    if (valVolumePrompt === null) return;
    const parsedVolume = parseAmountInput(valVolumePrompt);
    const newVolumeNum = parsedVolume !== null ? parsedVolume : Number(valVolumePrompt);
    if (isNaN(newVolumeNum)) {
      alert('مقدار حجم بدهی وارد شده معتبر نیست.');
      return;
    }

    const valDebtPrompt = prompt(
      'میزان بدهی مالی فعلی همکار را وارد کنید (تومان - مثلاً 0 یا 50000):',
      String(currentDebt || 0)
    );
    if (valDebtPrompt === null) return;
    const parsedDebt = parseAmountInput(valDebtPrompt);
    const newDebtNum = parsedDebt !== null ? parsedDebt : Number(valDebtPrompt);
    if (isNaN(newDebtNum)) {
      alert('مقدار بدهی مالی وارد شده معتبر نیست.');
      return;
    }

    const valDiscountPrompt = prompt(
      'درصد تخفیف اختصاصی همکار (از 0 تا 100 وارد کنید):',
      String(currentDiscount || 0)
    );
    if (valDiscountPrompt === null) return;
    const newDiscountNum = Number(valDiscountPrompt);
    if (isNaN(newDiscountNum) || newDiscountNum < 0 || newDiscountNum > 100) {
      alert('درصد تخفیف باید عددی بین صفر تا 100 باشد.');
      return;
    }

    const newIsUnlimited = parsedLimit === 0;

    const res = await fetch(`/api/users/${chatId}/seller-limits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        debtLimit: parsedLimit,
        debtVolume: newVolumeNum,
        debt: newDebtNum,
        sellerDiscount: newDiscountNum,
        isUnlimitedLimit: newIsUnlimited,
      }),
    });
    const data = await res.json();
    if (data.success) {
      if (data.users) {
        setUsers(data.users);
      } else if (data.user) {
        setUsers(users.map((u) => (u.chatId === chatId ? data.user : u)));
      }
      alert('تغییرات با موفقیت ذخیره گردید.');
    }
  };

  const editSellerFreeTestQuota = async (u: any) => {
    const usedCount = typeof u.testCount === 'number' ? u.testCount : (u.testUsed ? 1 : 0);
    const currentVal = u.freeTestLimit !== undefined && u.freeTestLimit !== null ? String(u.freeTestLimit) : '';
    const input = prompt(
      `🎁 تنظیم سهمیه تست رایگان همکار (${u.username ? '@' + u.username : u.chatId}):\n` +
      `این سقف برای دریافت تست در پورتال وب همکار، ربات اختصاصی همکار و ربات اصلی اعمال می‌شود.\n\n` +
      `• عدد مثبت (مثلاً 10 یا 25) = حداکثر تعداد اکانت تست مجاز\n` +
      `• عدد 0 = نامحدود\n` +
      `• عدد -1 = غیرفعال کردن تست رایگان برای این همکار\n` +
      `• خالی گذاشتن = استفاده از پیش‌فرض تنظیمات کل\n\n` +
      `تست استفاده‌شده تاکنون: ${usedCount} عدد`,
      currentVal
    );
    if (input === null) return;
    const trimmed = input.trim();
    const parsed = trimmed === '' ? null : Math.floor(Number(trimmed));
    if (trimmed !== '' && (parsed === null || isNaN(parsed))) {
      alert('لطفاً یک عدد صحیح وارد کنید.');
      return;
    }
    const resetTestCount = usedCount > 0
      ? confirm('آیا شمارنده تست‌های استفاده‌شده این همکار نیز به صفر بازنشانی شود؟')
      : false;

    const res = await fetch(`/api/users/${u.chatId}/seller-limits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        freeTestLimit: parsed,
        resetTestCount
      })
    });
    const data = await res.json();
    if (data.success) {
      if (data.users) {
        setUsers(data.users);
      } else if (data.user) {
        setUsers(users.map(item => item.chatId === u.chatId ? data.user : item));
      }
      alert('✅ سهمیه تست رایگان همکار با موفقیت به‌روزرسانی شد.');
    } else {
      alert('خطا: ' + (data.message || 'عملیات ناموفق بود'));
    }
  };

  const removeSeller = async (chatId: number) => {
    if (
      !confirm(
        'آیا از لغو نقش همکار به کاربر عادی مطمئن هستید؟ بدهی‌های او پاک نخواهد شد.'
      )
    )
      return;
    const res = await fetch(`/api/users/${chatId}/role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isSeller: false }),
    });
    const data = await res.json();
    if (data.success) {
      setUsers(
        users.map((u) => (u.chatId === chatId ? { ...u, isSeller: false } : u))
      );
      alert('دسترسی همکار لغو گردید.');
    }
  };

  const openDiscountModal = (user: any) => {
    setDiscountModalUser(user);
    setEditingDiscounts(user.sellerDiscounts || []);
  };

  const saveDiscounts = async () => {
    if (!discountModalUser) return;
    try {
      const res = await fetch(`/api/users/${discountModalUser.chatId}/seller-limits`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sellerDiscounts: editingDiscounts,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setUsers(
          users.map((u) =>
            u.chatId === discountModalUser.chatId
              ? { ...u, sellerDiscounts: editingDiscounts }
              : u
          )
        );
        alert('تخفیف‌های پیشرفته با موفقیت ذخیره شد.');
        setDiscountModalUser(null);
      }
    } catch (e: any) {
      alert('خطا در ذخیره: ' + e.message);
    }
  };

  const deleteRule = (index: number) => {
    setEditingDiscounts(editingDiscounts.filter((_, i) => i !== index));
  };
  const addRule = (type: 'global' | 'category' | 'product') => {
    setEditingDiscounts([...editingDiscounts, { type, targetId: '', percent: 0 }]);
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6" dir="rtl">
      {/* Reseller External Provider API Modal */}
      {apiModalUser && (
        <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-xl shadow-2xl p-6 w-full max-w-3xl max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex justify-between items-center border-b pb-3">
              <div>
                <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                  <span>🔌 وب‌سرویس ارائه‌دهنده همکار (اتصال ربات به ربات)</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  همکار: <strong>{apiModalUser.username ? `@${apiModalUser.username}` : apiModalUser.chatId}</strong> | هر خرید از طریق این API مستقیماً به بدهی این همکار اضافه می‌شود.
                </p>
              </div>
              <button onClick={() => setApiModalUser(null)} className="text-slate-500 hover:text-slate-800">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3.5 text-xs text-emerald-900 leading-relaxed">
              ✅ <strong>تایید شده برای ربات‌های فروشگاهی تلگرام (بخش ارائه‌دهندگان):</strong> خروجی این وب‌سرویس تمامی محصولات فعال را <strong>در یک درخواست واحد</strong> به همراه جزئیات کامل (<strong>قیمت با احتساب تخفیف همکار</strong>، <strong>توضیحات</strong>، <strong>نام محصول</strong> و <strong>نام دسته‌بندی</strong>) برمی‌گرداند.
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <span className="text-xs font-bold text-slate-700">🔑 کلید اختصاصی وب‌سرویس (API Key):</span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleToggleSellerApiAccess(apiModalUser.chatId, apiModalUser.apiEnabled !== false)}
                    className={`px-2.5 py-1 rounded text-xs font-semibold border transition ${
                      apiModalUser.apiEnabled !== false
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        : 'bg-red-100 text-red-800 border-red-300'
                    }`}
                  >
                    {apiModalUser.apiEnabled !== false ? '🟢 وضعیت وب‌سرویس: فعال' : '🔴 وضعیت وب‌سرویس: غیرفعال'}
                  </button>
                  <button
                    onClick={() => handleRegenerateSellerApiKey(apiModalUser.chatId)}
                    className="px-2.5 py-1 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded text-xs font-semibold border border-amber-300 transition"
                  >
                    🔄 تولید کلید جدید
                  </button>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <code className="flex-1 bg-slate-900 text-emerald-400 p-2.5 rounded-lg font-mono text-xs select-all text-left" dir="ltr">
                  {apiModalUser.apiKey || 'در حال تولید...'}
                </code>
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(apiModalUser.apiKey || '');
                    alert('کلید API کپی شد!');
                  }}
                  className="px-3 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition"
                >
                  کپی کلید
                </button>
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5">
                <div className="font-bold text-slate-800 flex items-center justify-between">
                  <span>۱. لینک ثبت در بخش «ارائه‌دهندگان» ربات مقصد (دریافت یکجای محصولات با جزئیات کامل):</span>
                  <button
                    onClick={() => {
                      const url = `${window.location.origin}/api/v1/reseller/products?key=${apiModalUser.apiKey}`;
                      navigator.clipboard.writeText(url);
                      alert('لینک محصولات کپی شد!');
                    }}
                    className="text-indigo-600 hover:text-indigo-800 font-bold"
                  >
                    📋 کپی لینک
                  </button>
                </div>
                <code className="block bg-white border border-slate-200 p-2 rounded font-mono text-[11px] text-slate-800 select-all text-left overflow-x-auto" dir="ltr">
                  {`${window.location.origin}/api/v1/reseller/products?key=${apiModalUser.apiKey}`}
                </code>
                <div className="text-[11px] text-slate-500">
                  💡 اگر ربات مقصد خروجی آرایه مستقیم <code>[...]</code> می‌خواهد از این لینک استفاده کنید:{' '}
                  <code className="font-mono text-indigo-700 select-all" dir="ltr">
                    {`${window.location.origin}/api/v1/reseller/products-list?key=${apiModalUser.apiKey}`}
                  </code>
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5">
                <div className="font-bold text-slate-800 flex items-center justify-between">
                  <span>۲. لینک خرید کانفیگ و ثبت خودکار در بدهی این همکار (POST / GET):</span>
                  <button
                    onClick={() => {
                      const url = `${window.location.origin}/api/v1/reseller/purchase?key=${apiModalUser.apiKey}`;
                      navigator.clipboard.writeText(url);
                      alert('لینک خرید کپی شد!');
                    }}
                    className="text-indigo-600 hover:text-indigo-800 font-bold"
                  >
                    📋 کپی لینک خرید
                  </button>
                </div>
                <code className="block bg-white border border-slate-200 p-2 rounded font-mono text-[11px] text-slate-800 select-all text-left overflow-x-auto" dir="ltr">
                  {`${window.location.origin}/api/v1/reseller/purchase?key=${apiModalUser.apiKey}`}
                </code>
                <pre className="bg-slate-900 text-slate-200 p-2.5 rounded font-mono text-[11px] text-left overflow-x-auto" dir="ltr">
{`// نمونه بدنه JSON برای خرید بسته آماده:
{
  "productId": "شناسه_محصول",
  "customName": "نام_مشتری_اختیاری"
}

// یا نمونه بدنه JSON برای خرید حجم دلخواه:
{
  "volumeGb": 30,
  "durationDays": 30,
  "customName": "نام_مشتری_اختیاری"
}`}
                </pre>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5">
                <div className="font-bold text-slate-800">۳. سایر آدرس‌های کاربردی وب‌سرویس:</div>
                <div className="space-y-1 font-mono text-[11px] text-left" dir="ltr">
                  <div className="bg-white border p-1.5 rounded">
                    <span className="text-emerald-700 font-bold">GET Balance/Credit: </span>
                    <span className="select-all">{`${window.location.origin}/api/v1/reseller/balance?key=${apiModalUser.apiKey}`}</span>
                  </div>
                  <div className="bg-white border p-1.5 rounded">
                    <span className="text-rose-700 font-bold">POST Cancel/Stop Config: </span>
                    <span className="select-all">{`${window.location.origin}/api/v1/reseller/cancel?key=${apiModalUser.apiKey}`}</span>
                    <span className="text-slate-500"> (Body: {`{"purchaseId": "..."}`})</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2 border-t">
              <button
                onClick={() => setApiModalUser(null)}
                className="px-5 py-2 bg-slate-800 text-white rounded-lg text-sm font-medium hover:bg-slate-700"
              >
                بستن
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Discount Modal */}
      {discountModalUser && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-xl shadow-xl p-6 w-full max-w-2xl max-h-[90vh] flex flex-col">
             <div className="flex justify-between items-center mb-4">
               <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                 <Percent className="w-5 h-5 text-indigo-600" />
                 تخفیف‌های اختصاصی: {discountModalUser.username ? `@${discountModalUser.username}` : discountModalUser.chatId}
               </h3>
               <button onClick={() => setDiscountModalUser(null)} className="text-slate-500 hover:text-slate-800"><X className="w-5 h-5" /></button>
             </div>
             
             <div className="overflow-y-auto flex-1 mb-4 space-y-3">
                <p className="text-sm text-slate-600 mb-2 leading-relaxed">
                  سیستم هوشمند تخفیف بدین صورت عمل می‌کند که برای هر خرید نماینده، <strong>بیشترین</strong> درصد تخفیف اختصاصی که مربوط به آن محصول یا گروهِ محصول است، اعمال می‌گردد. (مورد اولویت بالاتر دارد)
                </p>
                {editingDiscounts.map((rule, idx) => (
                  <div key={idx} className="flex gap-2 items-center bg-slate-50 p-2 border border-slate-200 rounded-lg">
                    <select 
                      value={rule.type} 
                      onChange={e => {
                        const newRules = [...editingDiscounts];
                        newRules[idx].type = e.target.value as 'global'|'category'|'product';
                        newRules[idx].targetId = '';
                        setEditingDiscounts(newRules);
                      }}
                      className="px-2 py-1.5 border rounded-md text-sm bg-white min-w-[120px]"
                    >
                      <option value="global">عمومی (همه)</option>
                      <option value="category">یک گروه خاص</option>
                      <option value="product">یک محصول خاص</option>
                    </select>
                    
                    {rule.type === 'category' && (
                      <select 
                        value={rule.targetId || ''} 
                        onChange={e => {
                          const newRules = [...editingDiscounts];
                          newRules[idx].targetId = e.target.value;
                          setEditingDiscounts(newRules);
                        }}
                        className="flex-1 px-2 py-1.5 border rounded-md text-sm bg-white"
                      >
                         <option value="">انتخاب گروه...</option>
                         {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    )}
                    
                    {rule.type === 'product' && (
                      <select 
                        value={rule.targetId || ''} 
                        onChange={e => {
                          const newRules = [...editingDiscounts];
                          newRules[idx].targetId = e.target.value;
                          setEditingDiscounts(newRules);
                        }}
                        className="flex-1 px-2 py-1.5 border rounded-md text-sm bg-white"
                      >
                         <option value="">انتخاب پکیج...</option>
                         {products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    )}
                    
                    {rule.type === 'global' && <div className="flex-1 text-xs text-slate-500 mr-2">شامل تمامی محصولات می‌گردد</div>}

                    <div className="flex items-center gap-1">
                      <span className="text-xs text-slate-700 font-medium">درصد:</span>
                      <input 
                        type="number" min="0" max="100" 
                        value={rule.percent} 
                        onChange={e => {
                          const newRules = [...editingDiscounts];
                          newRules[idx].percent = Number(e.target.value);
                          setEditingDiscounts(newRules);
                        }}
                        className="w-16 px-2 py-1.5 border rounded-md text-sm text-center focus:ring-2 focus:ring-indigo-500" 
                      />
                    </div>
                    
                    <button onClick={() => deleteRule(idx)} className="p-1.5 text-red-500 hover:bg-red-50 rounded-md transition mr-1">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
                {editingDiscounts.length === 0 && <p className="text-sm text-slate-500 text-center py-4">بدون تخفیف اختصاصی.</p>}
             </div>
             
             <div className="flex items-center gap-2 mb-4 border-t pt-4">
                <span className="text-sm font-semibold text-slate-700">افزودن قانون تخفیف:</span>
                <button onClick={() => addRule('global')} className="px-3 py-1.5 bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-md text-xs font-medium transition">عمومی (+)</button>
                <button onClick={() => addRule('category')} className="px-3 py-1.5 bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-md text-xs font-medium transition">برای گروه خاص (+)</button>
                <button onClick={() => addRule('product')} className="px-3 py-1.5 bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-md text-xs font-medium transition">برای محصول خاص (+)</button>
             </div>
             
             <div className="flex gap-2 justify-end pt-2 border-t mt-auto">
               <button onClick={() => setDiscountModalUser(null)} className="px-4 py-2 text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md transition font-medium text-sm">انصراف</button>
               <button onClick={saveDiscounts} className="px-5 py-2 text-white bg-indigo-600 hover:bg-indigo-700 rounded-md transition font-semibold text-sm flex items-center gap-1.5"><Save className="w-4 h-4" /> ذخیره تخفیف‌ها</button>
             </div>
          </div>
        </div>
      )}

      {/* Services & PAYG Modal */}
      {servicesModalUser && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-xl shadow-xl p-6 w-full max-w-4xl max-h-[90vh] flex flex-col">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                <Package className="w-5 h-5 text-indigo-600" />
                سرویس‌ها و کانفیگ‌های همکار: {servicesModalUser.username ? `@${servicesModalUser.username}` : servicesModalUser.chatId}
              </h3>
              <button onClick={() => setServicesModalUser(null)} className="text-slate-500 hover:text-slate-800"><X className="w-5 h-5" /></button>
            </div>

            <div className="overflow-y-auto flex-1 mb-4 space-y-3">
              {(!servicesModalUser.purchases || servicesModalUser.purchases.length === 0) ? (
                <div className="p-8 text-center text-slate-500 bg-slate-50 rounded-lg">
                  هیچ سرویسی برای این همکار ثبت نشده است.
                </div>
              ) : (
                <div className="space-y-3">
                  {servicesModalUser.purchases.map((p: any) => {
                    const totalUsedGb = ((p.lastUsedBytes || 0) / (1024 * 1024 * 1024));
                    const baseSettledGb = ((p.baseSettledBytes || 0) / (1024 * 1024 * 1024));
                    const currentPeriodGb = Math.max(0, totalUsedGb - baseSettledGb);
                    const rawPricePerGb = p.originalPricePerGb || p.pricePerGb || 0;
                    const discountPct = p.discountPercent !== undefined ? p.discountPercent : (servicesModalUser.sellerDiscount || 0);
                    const netPricePerGb = Math.round(rawPricePerGb * (1 - discountPct / 100));
                    const currentAccruedCost = Math.ceil(currentPeriodGb * netPricePerGb);

                    return (
                      <div key={p.id} className="border border-slate-200 rounded-lg p-4 bg-slate-50 hover:bg-white transition">
                        <div className="flex justify-between items-start flex-wrap gap-2 mb-3">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-slate-800">{p.name || 'سرویس'}</span>
                              {p.disabled ? (
                                <span className="bg-rose-100 text-rose-800 text-[11px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
                                  🛑 غیرفعال (بسته)
                                </span>
                              ) : (
                                <span className="bg-emerald-100 text-emerald-800 text-[11px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
                                  ✅ فعال
                                </span>
                              )}
                              {p.isPayAsYouGo ? (
                                <span className="bg-amber-100 text-amber-800 text-[11px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
                                  ⚡ مصرف آزاد (PAYG)
                                </span>
                              ) : (
                                <span className="bg-slate-200 text-slate-700 text-[11px] font-medium px-2 py-0.5 rounded-full">
                                  حجمی ثابت ({p.volume} GB)
                                </span>
                              )}
                              {p.isDeleted && (
                                <span className="bg-red-100 text-red-700 text-[11px] font-medium px-2 py-0.5 rounded-full">
                                  حذف شده
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 font-mono mt-1" dir="ltr">
                              ID: {p.id}
                            </div>
                          </div>
                          <div className="text-left" dir="ltr">
                            <span className="text-xs text-slate-400">تاریخ خرید:</span>{' '}
                            <span className="text-xs text-slate-600 font-mono">
                              {p.purchasedAt ? new Date(p.purchasedAt).toLocaleDateString('fa-IR') : '—'}
                            </span>
                          </div>
                        </div>

                        {p.isPayAsYouGo ? (
                          <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-3">
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center">
                              <div className="bg-slate-50 p-2 rounded">
                                <span className="text-[11px] text-slate-500 block">کل مصرف ثبت‌شده</span>
                                <span className="font-bold text-sm font-mono text-slate-800">{totalUsedGb.toFixed(2)} GB</span>
                              </div>
                              <div className="bg-emerald-50 p-2 rounded border border-emerald-100">
                                <span className="text-[11px] text-emerald-700 block">حجم تسویه‌شده (مبنا)</span>
                                <span className="font-bold text-sm font-mono text-emerald-800">{baseSettledGb.toFixed(2)} GB</span>
                              </div>
                              <div className="bg-amber-50 p-2 rounded border border-amber-100">
                                <span className="text-[11px] text-amber-700 block">مصرف دوره جاری (بدهی)</span>
                                <span className="font-bold text-sm font-mono text-amber-800">{currentPeriodGb.toFixed(2)} GB</span>
                              </div>
                              <div className="bg-indigo-50 p-2 rounded border border-indigo-100">
                                <span className="text-[11px] text-indigo-700 block">مبلغ دوره جاری</span>
                                <span className="font-bold text-sm font-mono text-indigo-800">{currentAccruedCost.toLocaleString()} تومان</span>
                              </div>
                            </div>

                            <div className="flex items-center justify-between pt-2 border-t border-slate-100 flex-wrap gap-2 text-xs">
                              <div className="text-slate-500">
                                نرخ هر گیگ: <span className="font-mono font-semibold text-slate-700">{netPricePerGb.toLocaleString()}</span> تومان (با {discountPct}% تخفیف)
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  onClick={() => handleToggleEnablePurchase(servicesModalUser.chatId, p.id, !!p.disabled)}
                                  className={`px-3 py-1.5 rounded font-bold text-xs transition flex items-center gap-1 ${
                                    p.disabled
                                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                      : 'bg-rose-100 hover:bg-rose-200 text-rose-800 border border-rose-300'
                                  }`}
                                >
                                  {p.disabled ? '✅ فعال‌سازی کانفیگ' : '🛑 غیرفعال‌سازی کانفیگ'}
                                </button>
                                <button
                                  onClick={() => handleSettlePaygPurchase(servicesModalUser.chatId, p.id)}
                                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded font-medium text-xs transition flex items-center gap-1 shadow-sm"
                                  title="انتقال کل مصرف فعلی به حجم مبنا تا از این حجم به بعد محاسبه شود"
                                >
                                  <CheckCircle className="w-3.5 h-3.5" />
                                  تسویه دوره جاری (تنظیم مبنا روی {totalUsedGb.toFixed(2)} GB)
                                </button>
                                <button
                                  onClick={() => handleSetBaseVolume(servicesModalUser.chatId, p.id, baseSettledGb)}
                                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded font-medium text-xs transition flex items-center gap-1 border border-slate-200"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                  تنظیم دستی مبنا
                                </button>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="bg-white border border-slate-200 rounded-lg p-3 text-xs flex justify-between items-center gap-2 flex-wrap">
                            <div>
                              حجم کل: <span className="font-bold font-mono">{p.volume} GB</span> | مصرف: <span className="font-mono">{totalUsedGb.toFixed(2)} GB</span> | قیمت: <span className="font-bold font-mono text-slate-800">{(p.price || 0).toLocaleString()} تومان</span>
                            </div>
                            <button
                              onClick={() => handleToggleEnablePurchase(servicesModalUser.chatId, p.id, !!p.disabled)}
                              className={`px-3 py-1.5 rounded font-bold text-xs transition flex items-center gap-1 ${
                                p.disabled
                                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                  : 'bg-rose-100 hover:bg-rose-200 text-rose-800 border border-rose-300'
                              }`}
                            >
                              {p.disabled ? '✅ فعال‌سازی کانفیگ' : '🛑 غیرفعال‌سازی کانفیگ'}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex justify-end pt-3 border-t">
              <button
                onClick={() => setServicesModalUser(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md font-medium text-sm transition"
              >
                بستن
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Portal Demo Banner */}
      <div className="bg-gradient-to-r from-emerald-950 via-slate-900 to-teal-950 p-6 rounded-xl shadow-md border border-emerald-500/30 text-white flex flex-col md:flex-row items-center justify-between gap-4">
        <div>
          <h3 className="text-lg font-bold mb-1 flex items-center gap-2 text-emerald-300">
            <span>🌐 پورتال اختصاصی و بی‌نام همکاران (فروش حضوری)</span>
          </h3>
          <p className="text-xs text-slate-300 leading-relaxed">
            محیط وب کاملاً مستقل بدون لوگو یا نام ربات، مخصوص استفاده همکاران روی گوشی در حضور مشتری.
          </p>
        </div>
        <a
          href="/seller"
          target="_blank"
          rel="noopener noreferrer"
          className="px-5 py-2.5 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold text-xs rounded-lg transition shadow-lg flex items-center gap-2 whitespace-nowrap"
        >
          <span>🌐 ورود و تست پورتال وب همکار</span>
          <Zap className="w-4 h-4 fill-current" />
        </a>
      </div>

      {/* Introduction Banner */}
      <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
        <h3 className="text-lg font-bold text-slate-900 mb-2">👥 پنل اختصاصی مدیریت نمایندگان (همکاران فروشنده)</h3>
        <p className="text-sm text-slate-600 leading-relaxed">
          در این بخش می‌توانید حساب‌های همکاران و نمایندگان فروش خود را مدیریت کنید. کارهای آنها به سقف اعتباری که مشخص می‌کنید محدود شده است و خریدهای آنها در پنل سنایی به صورت خودکار تحت فولدری با آیدی تلگرام آنها گروه بندی می‌شود.
        </p>
      </div>

      {/* Add Seller Form */}
      <form onSubmit={handleAddSeller} className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
        <h4 className="font-semibold text-slate-800 mb-4 flex items-center gap-2 text-right justify-start flex-row-reverse">
          <span className="ml-auto">افزودن نماینده همکار جدید</span>
          <Plus className="w-5 h-5 text-indigo-600" />
        </h4>
        <div className="grid grid-cols-1 md:grid-cols-5 gap-4 items-end">
          <div className="text-right">
            <label className="block text-xs font-medium text-slate-700 mb-1">شناسه عددی تلگرام (Chat ID)</label>
            <input
              type="text"
              required
              placeholder="مثلا 14023924"
              value={newChatId}
              onChange={(e) => setNewChatId(e.target.value)}
              className="w-full px-3 py-2 border rounded-md text-sm font-mono text-left"
              dir="ltr"
            />
          </div>
          <div className="text-right">
            <label className="block text-xs font-medium text-slate-700 mb-1">آیدی تلگرام (نام کاربری)</label>
            <input
              type="text"
              placeholder="مثلا PartnerVPN"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              className="w-full px-3 py-2 border rounded-md text-sm font-mono text-left"
              dir="ltr"
            />
          </div>
          <div className="text-right">
            <label className="block text-xs font-medium text-slate-700 mb-1">یوزر پورتال وب (اختیاری)</label>
            <input
              type="text"
              placeholder="خودکار ساخته می‌شود"
              value={newPortalUsername}
              onChange={(e) => setNewPortalUsername(e.target.value)}
              className="w-full px-3 py-2 border rounded-md text-sm font-mono text-left"
              dir="ltr"
            />
          </div>
          <div className="text-right">
            <label className="block text-xs font-medium text-slate-700 mb-1">رمز پورتال وب (اختیاری)</label>
            <input
              type="text"
              placeholder="خودکار ساخته می‌شود"
              value={newPortalPassword}
              onChange={(e) => setNewPortalPassword(e.target.value)}
              className="w-full px-3 py-2 border rounded-md text-sm font-mono text-left"
              dir="ltr"
            />
          </div>
          <div className="text-right">
            <label className="block text-xs font-medium text-slate-700 mb-1">سقف بدهی (تومان - 0 آزاد)</label>
            <input
              type="number"
              placeholder="1000000 (یا 0 برای آزاد)"
              value={newLimit}
              onChange={(e) => setNewLimit(e.target.value)}
              className="w-full px-3 py-2 border rounded-md text-sm text-left font-mono"
              dir="ltr"
            />
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <button
            type="submit"
            disabled={loading}
            className="bg-indigo-600 text-white py-2 px-6 rounded-md hover:bg-indigo-700 transition font-semibold text-sm h-10 flex items-center justify-center gap-1"
          >
            <Plus className="w-4 h-4 animate-pulse" /> <span>ثبت نماینده جدید</span>
          </button>
        </div>
      </form>

      {sellersError && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-center justify-between gap-3">
          <span className="text-red-700 text-sm font-medium">❌ خطا در بارگذاری لیست همکاران ({sellersError})</span>
          <button
            onClick={() => fetchUsers(0)}
            className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-semibold"
          >
            تلاش مجدد
          </button>
        </div>
      )}

      {/* Sellers List Table */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-x-auto">
        <div className="px-6 py-3 bg-slate-50/70 border-b flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-slate-600">تعداد کل همکاران: {sellers.length.toLocaleString()}</span>
          <button
            onClick={() => fetchUsers(0)}
            disabled={loadingSellers}
            className="px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingSellers ? 'animate-spin' : ''}`} />
            بروزرسانی لیست
          </button>
        </div>
        <table className="w-full text-right">
          <thead className="bg-slate-50 border-b">
            <tr>
              <th className="px-6 py-4 font-semibold text-slate-600">همکار / شناسه‌تلگرام</th>
              <th className="px-6 py-4 font-semibold text-slate-600">بدهی مالی / سقف خرید</th>
              <th className="px-6 py-4 font-semibold text-slate-600">کل بدهی حجمی (GB)</th>
              <th className="px-6 py-4 font-semibold text-slate-600">کل فروش تجمعی</th>
              <th className="px-6 py-4 font-semibold text-slate-600 text-left">عملیات مدیریت</th>
            </tr>
          </thead>
          <tbody>
            {sellers.map((u) => {
              const currentDebt = u.debt || 0;
              const isUnlimited = u.isUnlimitedLimit || (u.debtLimit !== undefined && u.debtLimit <= 0);
              const limit = u.debtLimit !== undefined && u.debtLimit > 0 ? u.debtLimit : 1000000;
              const remains = isUnlimited ? null : Math.max(0, limit - currentDebt);
              return (
                <tr key={u.chatId} className="border-b last:border-0 hover:bg-slate-50 transition">
                  <td className="px-6 py-4">
                    <div className="font-bold text-slate-900" dir="ltr">
                      {u.username ? `@${u.username}` : 'No Username'}
                    </div>
                    <div className="text-xs text-slate-500 font-mono" dir="ltr">
                      {u.chatId}
                    </div>
                    <div className="text-[10px] text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded inline-block mt-1">
                      گروه: {u.username ? u.username : `Seller_${u.chatId}`}
                    </div>
                    <div className="text-[11px] text-teal-800 bg-teal-50 px-2 py-1 rounded border border-teal-200 mt-1.5 flex flex-col gap-0.5 text-right">
                      <div className="font-semibold text-teal-900">🌐 پورتال بی‌نام وب:</div>
                      <div dir="ltr">یوزر: <span className="font-mono font-bold text-teal-950">{u.portalUsername || u.username || `seller_${u.chatId}`}</span></div>
                      <div dir="ltr">رمز: <span className="font-mono font-bold text-teal-950">{u.portalPassword || '123456'}</span></div>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="text-sm font-bold text-red-650">
                      بدهی: <span className="font-mono">{currentDebt.toLocaleString()}</span> تومان
                    </div>
                    <div className="text-xs text-slate-550 mt-1 flex items-center gap-1.5 flex-wrap">
                      <span>سقف مجاز:</span>
                      {isUnlimited ? (
                        <span className="bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded text-[11px] inline-flex items-center gap-1">
                          ⚡ سقف آزاد (نامحدود)
                        </span>
                      ) : (
                        <span className="font-mono font-semibold">{limit.toLocaleString()} تومان</span>
                      )}
                    </div>
                    <div className="text-xs font-semibold mt-0.5">
                      اعتبار باقیمانده: {isUnlimited ? (
                        <span className="font-bold text-emerald-700">نامحدود (سقف آزاد)</span>
                      ) : remains! > 0 ? (
                        <span className="font-mono text-emerald-700 font-bold">{remains?.toLocaleString()} تومان</span>
                      ) : (
                        <span className="font-mono text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded font-bold">۰ تومان (سقف پر شده)</span>
                      )}
                    </div>
                    <div className="text-xs text-purple-700 font-semibold mt-0.5 bg-purple-50 px-1.5 py-0.5 rounded inline-block">
                      واریزی‌ها / تسویه‌ها: <span className="font-mono">{(u.totalPayments || 0).toLocaleString()}</span> تومان
                    </div>
                    <div className="text-xs text-blue-600 font-semibold mt-0.5 bg-blue-50 px-1 py-0.5 rounded block">
                      تخفیف فروشنده: <span className="font-mono">{u.sellerDiscount || 0}%</span>
                    </div>
                    <div className="text-xs text-amber-700 font-semibold mt-0.5 bg-amber-50 px-1.5 py-0.5 rounded block border border-amber-200/70">
                      🎁 سهمیه تست: <span className="font-mono">
                        {typeof u.testCount === 'number' ? u.testCount : (u.testUsed ? 1 : 0)}
                      </span> از{' '}
                      <span className="font-bold">
                        {u.freeTestLimit === undefined || u.freeTestLimit === null
                          ? 'پیش‌فرض'
                          : Number(u.freeTestLimit) === 0
                            ? 'نامحدود'
                            : Number(u.freeTestLimit) < 0
                              ? 'مسدود'
                              : `${u.freeTestLimit} عدد`}
                      </span>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="font-mono text-slate-800 font-bold text-sm">
                      {(u.debtVolume || 0).toLocaleString()} GB
                    </div>
                    <p className="text-[10px] text-slate-400">مجموع حجم کارهای همکار</p>
                  </td>
                  <td className="px-6 py-4">
                    <div className="font-mono text-slate-700 text-sm font-semibold">
                      {(u.totalSales || 0).toLocaleString()} تومان
                    </div>
                  </td>
                  <td className="px-6 py-4 text-left flex flex-wrap items-center justify-end gap-2">
                    <button
                      onClick={() => editSellerFreeTestQuota(u)}
                      className="px-2.5 py-1.5 bg-amber-50 text-amber-800 hover:bg-amber-100 rounded-md font-medium text-xs transition border border-amber-300"
                      title="تعیین تعداد اکانت تست مجاز برای این همکار (در پورتال و ربات)"
                    >
                      🎁 سهمیه تست
                    </button>
                    <button
                      onClick={() => toggleUnlimitedLimit(u.chatId, !!isUnlimited)}
                      className={`px-2.5 py-1.5 rounded-md font-medium text-xs transition border ${
                        isUnlimited
                          ? 'bg-amber-50 text-amber-800 hover:bg-amber-100 border-amber-200'
                          : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100 border-emerald-200'
                      }`}
                      title="تغییر وضعیت سقف بین آزاد (نامحدود) و عددی"
                    >
                      {isUnlimited ? '🔒 محدود کردن سقف' : '⚡ سقف آزاد'}
                    </button>
                    <button
                      onClick={() => setServicesModalUser(u)}
                      className="px-2.5 py-1.5 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-md font-medium text-xs transition border border-blue-200 flex items-center gap-1"
                      title="مشاهده کانفیگ‌ها، ترافیک دوره جاری مصرف آزاد (PAYG) و تنظیم مبنای حجم"
                    >
                      <Package className="w-3.5 h-3.5" />
                      کانفیگ‌ها و PAYG
                    </button>
                    <button
                      onClick={() => recalculateSeller(u.chatId)}
                      className="px-2.5 py-1.5 bg-amber-50 text-amber-800 hover:bg-amber-100 rounded-md font-medium text-xs transition border border-amber-200"
                      title="محاسبه مجدد بدهی، تخفیفات و واریزی‌ها"
                    >
                      🔄 همگام‌سازی تراز
                    </button>
                    <button
                      onClick={() => openDiscountModal(u)}
                      className="px-3 py-1.5 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 rounded-md font-medium text-xs transition border border-indigo-100"
                    >
                      تخفیف‌های پیشرفته
                    </button>
                    <button
                      onClick={() => changeLimits(u.chatId, u.debtLimit, u.debtVolume, u.debt, u.sellerDiscount, isUnlimited)}
                      className="px-3 py-1.5 bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-md font-medium text-xs transition"
                    >
                      ویرایش سقف و بدهی
                    </button>
                    <button
                      onClick={() => editPortalCredentials(u)}
                      className="px-2.5 py-1.5 bg-teal-600 hover:bg-teal-700 text-white rounded-md font-medium text-xs transition shadow-xs flex items-center gap-1"
                      title="تنظیم و ویرایش نام کاربری و کلمه عبور پورتال وب بی‌نام همکار"
                    >
                      🔑 تنظیم یوزر/رمز پورتال
                    </button>
                    <button
                      onClick={() => setApiModalUser(u)}
                      className="px-2.5 py-1.5 bg-violet-600 hover:bg-violet-700 text-white rounded-md font-medium text-xs transition shadow-xs flex items-center gap-1"
                      title="دریافت کلید وب‌سرویس (API Key) و لینک اتصال به ربات فروشگاهی دیگر"
                    >
                      🔌 وب‌سرویس API
                    </button>
                    <button
                      onClick={() => paySellerDebtCustomAmount(u.chatId, u.debt || 0)}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md font-medium text-xs transition shadow-xs flex items-center gap-1"
                      title="پرداخت بدهی با مبلغ دلخواه"
                    >
                      💳 پرداخت بدهی
                    </button>
                    <button
                      onClick={() => settleDebt(u.chatId)}
                      className="px-3 py-1.5 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-md font-medium text-xs transition"
                    >
                      تسویه کامل حساب
                    </button>
                    <button
                      onClick={() => removeSeller(u.chatId)}
                      className="px-3 py-1.5 bg-red-50 text-red-700 hover:bg-red-105 rounded-md font-medium text-xs transition border border-red-200"
                    >
                      لغو دسترسی همکار
                    </button>
                  </td>
                </tr>
              );
            })}
            {loadingSellers && sellers.length === 0 && (
              <tr>
                <td colSpan={5} className="px-6 py-8 text-center text-slate-500">
                  در حال بارگذاری لیست همکاران...
                </td>
              </tr>
            )}
            {!loadingSellers && !sellersError && sellers.length === 0 && (
              <tr>
                <td colSpan={5} className="px-6 py-8 text-center text-slate-500">
                  هیچ نماینده همکاری ایجاد نگردیده است.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
