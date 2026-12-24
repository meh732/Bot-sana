import TelegramBot from 'node-telegram-bot-api';
import { db, PanelType, recordUserTransaction, ensureSellerApiKey, generateSellerApiKey } from './db.js';
import { xui } from './xui.js';
import { rebecca } from './rebecca.js';
import { mrocean } from './mrocean.js';
import { panel4 } from './panel4.js';
import { panel5 } from './panel5.js';
import { panel6 } from './panel6.js';
import { multiPanel, isComboPanelType, isComboPurchase, formatPurchaseLinksAndConfigsHtml, splitTelegramHtmlChunks } from './multiPanel.js';
import { encryptData, decryptData } from './crypto.js';
import fs from 'fs';
import os from 'os';
import path from 'path';
import axios from 'axios';
import QRCode from 'qrcode';
import { getTehranShamsiDayRange, isTimestampInShamsiDay, getUserAccountingReport, formatShamsiDate } from './accounting.js';
import { generateUserStatementPdf, parseShamsiDateToTimestamp, extractShamsiDateRange, PdfRangeOptions } from './pdfGenerator.js';
import * as jalaali from 'jalaali-js';
import {
  getEffectiveFreeTestOptions,
  getUserTestQuotaInfo,
  incrementUserTestCount,
  formatPanelsLabel,
  formatQuotaSummaryFa,
  panelTypeToPanels,
  panelsToPanelType,
  SinglePanelKey
} from './freeTestHelper.js';
import {
  getEnabledCustomVolumePanels,
  resolveCustomVolumePanelPricing,
  isCustomVolumePanelKey
} from './customVolumeHelper.js';

function escapeHtml(text: string): string {
  return (text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function normalizePersianText(str: string): string {
  if (!str) return '';
  return str.toLowerCase()
    .replace(/ی/g, 'ي')
    .replace(/ک/g, 'ك')
    .replace(/‌/g, ' ') // zero-width non-joiner
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeCustomConfigName(input: any): string {
  if (input === null || input === undefined) return '';
  let str = String(input)
    .trim()
    .replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1728))
    .replace(/[٠-٩]/g, d => String.fromCharCode(d.charCodeAt(0) - 1632))
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (!str) return '';

  if (!/[a-z]/.test(str)) {
    str = `u_${str}`;
  }
  if (str.length > 24) {
    str = str.slice(0, 24).replace(/_+$/, '');
  }
  if (!/[0-9]/.test(str)) {
    str = `${str}_${Math.floor(10 + Math.random() * 89)}`;
  }
  if (str.length < 3) {
    str = `${str}${Math.floor(100 + Math.random() * 899)}`;
  }
  if (str.length > 30) {
    const suffixDigits = (str.match(/\d+$/) || [String(Math.floor(10 + Math.random() * 89))])[0].slice(0, 4);
    const maxHead = 30 - suffixDigits.length - 1;
    str = `${str.slice(0, maxHead).replace(/_+$/, '')}_${suffixDigits}`;
  }
  return str.replace(/^_+|_+$/g, '');
}

export function parseAmountInput(input: any): number | null {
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



export function isSellerUnlimitedLimit(user?: { isSeller?: boolean; debtLimit?: number | null; isUnlimitedLimit?: boolean }): boolean {
  if (!user || !user.isSeller) return false;
  if (user.isUnlimitedLimit === true) return true;
  if (user.debtLimit !== undefined && user.debtLimit !== null) {
    const lim = Number(user.debtLimit);
    if (!isNaN(lim) && lim <= 0) return true;
  }
  return false;
}

export function sanitizeChannelId(rawId: string): string {
  if (!rawId) return '';
  let str = String(rawId).trim();
  if (str.includes('t.me/')) {
    const parts = str.split('t.me/');
    str = parts[parts.length - 1].split('/')[0].split('?')[0].trim();
  }
  if (!str.startsWith('-100') && !/^-?\d+$/.test(str)) {
    str = str.replace(/@/g, '');
    if (str) str = `@${str}`;
  }
  return str;
}

export function getSellerDiscountForProduct(user: any, product?: any): number {
  if (!user || !user.isSeller) return 0;
  let sellerDiscount = 0;
  if (user.sellerDiscounts && user.sellerDiscounts.length > 0) {
    const bestSpecific = user.sellerDiscounts
      .filter((d: any) => 
        (product && d.type === 'product' && d.targetId === product.id) ||
        (product && d.type === 'category' && d.targetId === product.categoryId) ||
        (d.type === 'global')
      )
      .sort((a: any, b: any) => b.percent - a.percent)[0];
      
    if (bestSpecific) {
      sellerDiscount = bestSpecific.percent;
    }
  } else if (user.sellerDiscount) {
    sellerDiscount = user.sellerDiscount; // legacy global
  }
  return sellerDiscount;
}

export function applyPaygSettlementToUser(user: any, amount?: number, isFullSettlement: boolean = false) {
  if (!user || !user.purchases || user.purchases.length === 0) return;
  const paygPurchases = user.purchases.filter((p: any) => p.isPayAsYouGo && !p.isDeleted);
  if (paygPurchases.length === 0) return;

  if (isFullSettlement || (user.debt !== undefined && user.debt <= 0)) {
    for (const p of paygPurchases) {
      const currentBytes = p.lastUsedBytes || 0;
      p.baseSettledBytes = currentBytes;
      p.paygDisabled = false;
      p.warnedPayg = false;
    }
    return;
  }

  if (amount && amount > 0) {
    let remaining = amount;
    for (const p of paygPurchases) {
      if (remaining <= 0) break;
      const lastUsed = p.lastUsedBytes || 0;
      const baseSettled = p.baseSettledBytes || 0;
      if (lastUsed > baseSettled) {
        const unsettledBytes = lastUsed - baseSettled;
        const rawPricePerGb = p.originalPricePerGb || p.pricePerGb || 1000;
        const discountPct = p.discountPercent !== undefined ? p.discountPercent : getSellerDiscountForProduct(user, p);
        const discountedPricePerGb = Math.max(1, Math.round(rawPricePerGb * (1 - discountPct / 100)));
        const unsettledCost = Math.ceil((unsettledBytes / (1024 * 1024 * 1024)) * discountedPricePerGb);

        if (remaining >= unsettledCost) {
          p.baseSettledBytes = lastUsed;
          p.paygDisabled = false;
          p.warnedPayg = false;
          remaining -= unsettledCost;
        } else {
          const settledBytes = Math.round((remaining / discountedPricePerGb) * (1024 * 1024 * 1024));
          p.baseSettledBytes = Math.min(lastUsed, baseSettled + settledBytes);
          remaining = 0;
        }
      }
    }
  }
}

export function settleSinglePaygPurchase(user: any, purchaseId: string, customBaseBytes?: number): { success: boolean; settledGb: number; message: string } {
  if (!user || !user.purchases) return { success: false, settledGb: 0, message: 'کاربر یا خریدی یافت نشد' };
  const p = user.purchases.find((item: any) => item.id === purchaseId && item.isPayAsYouGo);
  if (!p) return { success: false, settledGb: 0, message: 'کانفیگ مصرف آزاد یافت نشد' };

  const targetBytes = customBaseBytes !== undefined ? Math.max(0, customBaseBytes) : (p.lastUsedBytes || 0);
  const oldBase = p.baseSettledBytes || 0;

  if (targetBytes > oldBase) {
    const newlySettledBytes = targetBytes - oldBase;
    const rawPricePerGb = p.originalPricePerGb || p.pricePerGb || 1000;
    const discountPct = p.discountPercent !== undefined ? p.discountPercent : getSellerDiscountForProduct(user, p);
    const discountedPricePerGb = Math.max(1, Math.round(rawPricePerGb * (1 - discountPct / 100)));
    const newlySettledCost = Math.ceil((newlySettledBytes / (1024 * 1024 * 1024)) * discountedPricePerGb);

    user.debt = Math.max(0, (user.debt || 0) - newlySettledCost);
    user.totalPayments = (user.totalPayments || 0) + newlySettledCost;
  }

  p.baseSettledBytes = targetBytes;
  if ((p.lastUsedBytes || 0) < targetBytes) {
    p.lastUsedBytes = targetBytes;
  }
  p.paygDisabled = false;
  p.warnedPayg = false;

  const settledGb = Number((targetBytes / (1024 * 1024 * 1024)).toFixed(2));
  db.saveUser(user);
  checkPaygReactivation(user).catch(console.error);
  return { success: true, settledGb, message: `مصرف تا حجم ${settledGb} گیگابایت تسویه شد و از این حجم به بعد محاسبه خواهد شد.` };
}

export async function executeSellerPortalPurchase(sellerChatId: number, productId: string, customName?: string, source: 'portal' | 'api' = 'portal') {
  const user = db.getUser(sellerChatId);
  if (!user || !user.isSeller) {
    throw new Error('حساب کاربری همکار معتبر نیست.');
  }

  const state = db.getState();
  const cleanId = String(productId || '').trim().toLowerCase();
  const cleanNoSpace = cleanId.replace(/\s+/g, '');

  let product = state.products.find((p: any) => {
    if (!p) return false;
    const pId = String(p.id || '').trim().toLowerCase();
    const pName = String(p.name || '').trim().toLowerCase();
    const pTitle = String(p.title || '').trim().toLowerCase();
    if (pId === cleanId) return true;
    if (pName === cleanId || pTitle === cleanId) return true;
    if (pName.replace(/\s+/g, '') === cleanNoSpace) return true;
    return false;
  });

  // If still not found, check if cleanId matches volume number (e.g. "10" for 10GB product)
  if (!product && /^\d+$/.test(cleanId)) {
    const numGb = parseInt(cleanId);
    product = state.products.find((p: any) => p && !p.disabled && Number(p.volumeGb) === numGb);
  }

  // If still not found, check if cleanId contains product ID or name or vice versa
  if (!product) {
    product = state.products.find((p: any) => {
      if (!p || p.disabled) return false;
      const pId = String(p.id || '').trim().toLowerCase();
      const pName = String(p.name || '').trim().toLowerCase();
      return pId.includes(cleanId) || cleanId.includes(pId) || pName.includes(cleanId) || cleanId.includes(pName);
    });
  }

  // Fallback: if still not found, get the first active non-disabled product
  if (!product) {
    product = state.products.find((p: any) => p && !p.disabled);
  }

  if (!product) {
    throw new Error(`هیچ محصول فعالی در سیستم جهت صدور یافت نشد.`);
  }

  const isPAYG = !!product.isPayAsYouGo;
  const sellerDiscount = getSellerDiscountForProduct(user, product);
  let finalPrice = isPAYG ? 0 : product.price;

  if (sellerDiscount > 0 && !isPAYG) {
    finalPrice = Math.max(0, Math.round(product.price * (1 - sellerDiscount / 100)));
  }

  if (!isPAYG && !isSellerUnlimitedLimit(user)) {
    const currentDebt = user.debt || 0;
    const limit = user.debtLimit !== undefined && user.debtLimit > 0 ? user.debtLimit : 1000000;
    if (currentDebt + finalPrice > limit) {
      throw new Error(`سقف اعتبار مجاز خرید همکار پر شده است! (بدهی فعلی: ${currentDebt.toLocaleString()} تومان / سقف: ${limit.toLocaleString()} تومان)`);
    }
  }

  const cleanCustomName = customName ? sanitizeCustomConfigName(customName) : undefined;

  const clientResult = await multiPanel.createClientConfig({
    user,
    product,
    customName: cleanCustomName
  });

  const clientEmail = clientResult.clientEmail;
  const volGb = isPAYG ? 0 : (product.volumeGb !== undefined ? Number(product.volumeGb) : 0);
  const durDays = isPAYG ? 0 : (product.durationDays !== undefined ? Number(product.durationDays) : 0);

  if (!isPAYG) {
    user.debt = (user.debt || 0) + finalPrice;
    user.debtVolume = (user.debtVolume || 0) + Number(product.volumeGb || 0);
    user.totalSales = (user.totalSales || 0) + finalPrice;
  }

  const finalSubUrl = clientResult.subUrl || clientResult.panel6SubUrl || clientResult.panel5SubUrl || clientResult.panel4SubUrl || clientResult.mroceanSubUrl || clientResult.sanaeiSubUrl || clientResult.rebeccaSubUrl || '';

  const newPurchase: any = {
    id: clientEmail,
    email: clientEmail,
    username: clientEmail,
    clientEmail: clientEmail,
    customName: cleanCustomName || clientEmail,
    productId: product.id,
    productName: product.name,
    name: product.name,
    price: isPAYG ? 0 : finalPrice,
    subId: clientResult.subId,
    subUrl: finalSubUrl,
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
    createdAt: new Date().toISOString(),
    originalPrice: isPAYG ? 0 : product.price,
    discountPercent: sellerDiscount,
    discountAmount: isPAYG ? 0 : (product.price - finalPrice)
  };

  if (isPAYG) {
    newPurchase.isPayAsYouGo = true;
    newPurchase.originalPricePerGb = product.price;
    newPurchase.pricePerGb = sellerDiscount > 0 ? Math.max(0, Math.round(product.price * (1 - sellerDiscount / 100))) : product.price;
    newPurchase.lastUsedBytes = 0;
    newPurchase.baseSettledBytes = 0;
  }

  user.purchases = user.purchases || [];
  user.purchases.push(newPurchase);

  const sourceLabel = source === 'api' ? 'وب‌سرویس API ربات همکار' : 'پورتال بی‌نام';

  recordUserTransaction(user, {
    type: 'purchase',
    amount: isPAYG ? 0 : finalPrice,
    direction: 'debit',
    description: isPAYG ? `سرویس مصرف آزاد PAYG (${newPurchase.name}) - ${sourceLabel}` : `خرید ${newPurchase.name} (${volGb} GB / ${durDays} روز) - ${sourceLabel}`,
    configName: newPurchase.name,
    volumeGb: volGb,
    balanceAfter: user.balance,
    debtAfter: user.debt,
    createdAt: newPurchase.createdAt
  });

  db.saveUser(user);

  if (bot) {
    const titleLabel = source === 'api' ? '🔌 <b>سفارش جدید از طریق وب‌سرویس API (ربات متصل همکار)</b>' : '🛍 <b>سفارش جدید از پورتال اختصاصی بی‌نام همکار</b>';
    const mainLink = newPurchase.subUrl || newPurchase.panel6SubUrl || newPurchase.panel5SubUrl || newPurchase.panel4SubUrl || newPurchase.mroceanSubUrl || newPurchase.sanaeiSubUrl || newPurchase.rebeccaSubUrl || '';
    const notifyMsg = `${titleLabel}\n\n` +
      `📦 <b>پکیج:</b> ${newPurchase.name}\n` +
      `👤 <b>عنوان کانفیگ:</b> <code>${escapeHtml(customName || clientEmail)}</code>\n` +
      `💰 <b>مبلغ ثبت‌شده در بدهی:</b> ${finalPrice.toLocaleString()} تومان\n` +
      `📉 <b>بدهی جدید:</b> ${(user.debt || 0).toLocaleString()} تومان\n\n` +
      (mainLink ? `🔗 <b>لینک سابسکریپشن صادر شده:</b>\n<code>${mainLink}</code>\n\n` : '') +
      `ℹ️ <i>این لینک به صورت وب‌سرویس به ربات خریدار (بات دوم) تحویل داده شد تا به مشتری نمایش داده شود.</i>`;
    
    bot.sendMessage(sellerChatId, notifyMsg, { parse_mode: 'HTML' }).catch(() => {});
  }

  return newPurchase;
}

export async function executeSellerCustomVolumePurchase(params: {
  sellerChatId: number;
  volumeGb: number;
  durationDays?: number;
  customName?: string;
  panelType?: PanelType;
  categoryId?: string;
  source?: 'portal' | 'api' | 'bot';
}) {
  const { sellerChatId, volumeGb, durationDays, customName, panelType, categoryId, source } = params;
  const user = db.getUser(sellerChatId);
  if (!user || !user.isSeller) {
    throw new Error('حساب کاربری همکار معتبر نیست.');
  }

  const state = db.getState();
  if (state.customVolumeEnabled === false) {
    throw new Error('قابلیت سفارش حجم دلخواه در حال حاضر غیرفعال است.');
  }

  const vol = Math.max(1, Math.round(Number(volumeGb)));
  const minGb = Math.max(1, Math.round(Number(state.customVolumeMinGb) || 1));
  if (vol < minGb) {
    throw new Error(`حداقل حجم قابل سفارش ${minGb} گیگابایت می‌باشد.`);
  }
  const dur = Math.max(1, Math.round(Number(durationDays || state.customVolumeDefaultDays || 30)));

  // Authoritative per-panel rate per GB
  const sellerDiscount = getSellerDiscountForProduct(user);
  const pricing = resolveCustomVolumePanelPricing(state, user, sellerDiscount, panelType);
  if (!pricing.isPanelEnabled) {
    throw new Error(`فروش حجم دلخواه روی پنل «${pricing.panelLabel}» در حال حاضر غیرفعال است.`);
  }

  const targetPanel: PanelType = pricing.targetPanel;
  const rawRatePerGb = pricing.rawRatePerGb;
  const finalRatePerGb = pricing.finalRatePerGb;

  const finalPrice = Math.round(vol * finalRatePerGb);

  // Check debt limit
  if (!isSellerUnlimitedLimit(user)) {
    const currentDebt = user.debt || 0;
    const limit = user.debtLimit !== undefined && user.debtLimit > 0 ? user.debtLimit : 1000000;
    if (currentDebt + finalPrice > limit) {
      throw new Error(`سقف اعتبار مجاز خرید همکار پر شده است! (بدهی فعلی: ${currentDebt.toLocaleString()} تومان / سقف: ${limit.toLocaleString()} تومان)`);
    }
  }

  const packageName = `سفارش دلخواه ${vol} گیگ (${dur} روز) - ${pricing.panelLabel}`;

  const cleanCustomName = customName ? sanitizeCustomConfigName(customName) : undefined;

  const clientResult = await multiPanel.createClientConfig({
    user,
    product: {
      name: packageName,
      volumeGb: vol,
      durationDays: dur,
      panelType: targetPanel
    },
    customName: cleanCustomName
  });

  const clientEmail = clientResult.clientEmail;

  user.debt = (user.debt || 0) + finalPrice;
  user.debtVolume = (user.debtVolume || 0) + vol;
  user.totalSales = (user.totalSales || 0) + finalPrice;

  const newPurchase: any = {
    id: clientEmail,
    name: cleanCustomName ? `${cleanCustomName} (${vol}GB)` : packageName,
    price: finalPrice,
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
    volumeGb: vol,
    durationDays: dur,
    createdAt: new Date().toISOString(),
    originalPrice: vol * rawRatePerGb,
    ratePerGb: finalRatePerGb,
    discountPercent: sellerDiscount,
    discountAmount: (vol * rawRatePerGb) - finalPrice,
    isCustomVolume: true
  };

  user.purchases = user.purchases || [];
  user.purchases.push(newPurchase);

  recordUserTransaction(user, {
    type: 'purchase',
    amount: finalPrice,
    direction: 'debit',
    description: `سفارش حجم دلخواه ${vol} GB (${dur} روز) [${pricing.panelLabel}] با نرخ ${finalRatePerGb.toLocaleString()} ت/گیگ${source === 'api' ? ' - وب‌سرویس API' : ''}`,
    configName: newPurchase.name,
    volumeGb: vol,
    balanceAfter: user.balance,
    debtAfter: user.debt,
    createdAt: newPurchase.createdAt
  });

  db.saveUser(user);

  if (bot) {
    const headerMsg = source === 'api' 
      ? `🔌 <b>سفارش حجم دلخواه از طریق وب‌سرویس API (ربات متصل همکار)</b>`
      : `⚡ <b>سفارش حجم دلخواه همکار ثبت شد</b>`;
    const mainLink = newPurchase.subUrl || newPurchase.panel6SubUrl || newPurchase.panel5SubUrl || newPurchase.panel4SubUrl || newPurchase.mroceanSubUrl || newPurchase.sanaeiSubUrl || newPurchase.rebeccaSubUrl || '';
    const notifyMsg = `${headerMsg}\n\n` +
      `📦 <b>سرویس:</b> ${escapeHtml(newPurchase.name)}\n` +
      `📊 <b>حجم:</b> ${vol} گیگابایت (${dur} روز)\n` +
      `🏷 <b>نرخ هر گیگ:</b> ${finalRatePerGb.toLocaleString()} تومان\n` +
      `💰 <b>مبلغ ثبت‌شده در بدهی:</b> ${finalPrice.toLocaleString()} تومان\n` +
      `🏢 <b>پنل:</b> ${escapeHtml(pricing.panelLabel)}\n` +
      `📉 <b>بدهی جدید:</b> ${(user.debt || 0).toLocaleString()} تومان\n\n` +
      (mainLink ? `🔗 <b>لینک سابسکریپشن صادر شده:</b>\n<code>${mainLink}</code>\n\n` : '') +
      `ℹ️ <i>این لینک به صورت وب‌سرویس به ربات خریدار (بات دوم) تحویل داده شد تا به مشتری نمایش داده شود.</i>`;
    
    bot.sendMessage(sellerChatId, notifyMsg, { parse_mode: 'HTML' }).catch(() => {});
  }

  return newPurchase;
}

function sendSellerCustomVolumeMenu(chatId: number, userObj: any, selectedPanel?: string) {
  if (!bot) return;
  const stateObj = db.getState();
  if (stateObj.customVolumeEnabled === false) {
    bot.sendMessage(chatId, '❌ قابلیت سفارش با حجم دلخواه در حال حاضر توسط مدیریت غیرفعال شده است.');
    return;
  }

  if (!isSellerUnlimitedLimit(userObj)) {
    const currentDebt = userObj.debt || 0;
    const limit = userObj.debtLimit !== undefined && userObj.debtLimit > 0 ? userObj.debtLimit : 1000000;
    if (currentDebt >= limit) {
      bot.sendMessage(chatId, `❌ خطا: سقف بدهی مجاز شما به پایان رسیده است!\n\nبدهی شما: ${currentDebt.toLocaleString()} تومان\nسقف مجاز: ${limit.toLocaleString()} تومان\n\nلطفاً جهت تسویه یا افزایش سقف با مدیریت در ارتباط باشید.`);
      return;
    }
  }

  const sellerDiscount = getSellerDiscountForProduct(userObj);
  const enabledPanels = getEnabledCustomVolumePanels(stateObj, userObj, sellerDiscount);
  if (enabledPanels.length === 0) {
    bot.sendMessage(chatId, '❌ در حال حاضر هیچ پنلی برای سفارش با حجم دلخواه فعال نیست.');
    return;
  }

  const defaultDays = stateObj.customVolumeDefaultDays || 30;
  const minGb = Math.max(1, Number(stateObj.customVolumeMinGb) || 1);

  // Step 1: If no panel selected yet and 2+ panels are enabled, show per-panel picker with exact per-GB rates
  if (!selectedPanel && enabledPanels.length > 1) {
    const lines = enabledPanels.map(
      p => `• <b>${escapeHtml(p.name)}</b>: <code>${p.finalPricePerGb.toLocaleString()}</code> تومان / هر گیگ`
    );
    const msg =
      `⚡ <b>سفارش آنی سرویس بر اساس حجم دلخواه (ویژه همکاران)</b>\n\n` +
      `🏢 <b>نرخ هر گیگابایت به تفکیک هر پنل:</b>\n${lines.join('\n')}\n\n` +
      (sellerDiscount > 0 ? `🎁 <i>تخفیف همکاری شما (${sellerDiscount}٪) روی نرخ‌های بالا اعمال شده است.</i>\n` : '') +
      `⏳ <b>مدت اعتبار پیش‌فرض:</b> ${defaultDays} روز | 📦 <b>حداقل حجم:</b> ${minGb} گیگ\n\n` +
      `👇 لطفاً ابتدا <b>پنل مورد نظر</b> خود را انتخاب نمایید:`;

    const inlineKeyboard = enabledPanels.map(p => [
      {
        text: `${p.name} — ${p.finalPricePerGb.toLocaleString()} ت/گیگ`,
        callback_data: `seller_cvol_panel_${p.id}`
      }
    ]);

    bot.sendMessage(chatId, msg, {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: inlineKeyboard } as any
    });
    return;
  }

  // Step 2: Panel chosen (or only 1 panel enabled) -> show quick GB options & manual entry for that panel
  const targetPanelKey = selectedPanel && isCustomVolumePanelKey(selectedPanel)
    ? selectedPanel
    : enabledPanels[0].id;
  const pricing = resolveCustomVolumePanelPricing(stateObj, userObj, sellerDiscount, targetPanelKey);
  if (!pricing.isPanelEnabled) {
    bot.sendMessage(chatId, `❌ فروش حجم دلخواه روی پنل «${escapeHtml(pricing.panelLabel)}» در حال حاضر غیرفعال است.`);
    return;
  }

  const finalRatePerGb = pricing.finalRatePerGb;
  const rawRatePerGb = pricing.rawRatePerGb;

  const msg =
    `⚡ <b>سفارش آنی سرویس بر اساس حجم دلخواه (ویژه همکاران)</b>\n\n` +
    `🏢 <b>پنل انتخابی:</b> ${escapeHtml(pricing.panelLabel)}\n` +
    `💰 <b>نرخ هر گیگابایت برای شما:</b> <code>${finalRatePerGb.toLocaleString()}</code> تومان` +
    (sellerDiscount > 0 ? ` <i>(با ${sellerDiscount}٪ تخفیف از نرخ پایه ${rawRatePerGb.toLocaleString()} ت)</i>\n` : `\n`) +
    `⏳ <b>مدت اعتبار پیش‌فرض:</b> ${defaultDays} روز | 📦 <b>حداقل حجم:</b> ${minGb} گیگ\n\n` +
    `👇 لطفاً یکی از بسته‌های سریع زیر را انتخاب کنید یا گزینه <b>ورود حجم دلخواه</b> را لمس نمایید:`;

  const quickGbs = [10, 20, 30, 50, 80, 100].filter(gb => gb >= minGb);
  const inlineKeyboard: any[] = [];
  for (let i = 0; i < quickGbs.length; i += 2) {
    const row = [];
    row.push({
      text: `📦 ${quickGbs[i]} گیگ (${(quickGbs[i] * finalRatePerGb).toLocaleString()} ت)`,
      callback_data: `seller_cvol_buy_${targetPanelKey}_${quickGbs[i]}`
    });
    if (i + 1 < quickGbs.length) {
      row.push({
        text: `📦 ${quickGbs[i + 1]} گیگ (${(quickGbs[i + 1] * finalRatePerGb).toLocaleString()} ت)`,
        callback_data: `seller_cvol_buy_${targetPanelKey}_${quickGbs[i + 1]}`
      });
    }
    inlineKeyboard.push(row);
  }
  inlineKeyboard.push([
    { text: '✏️ ورود حجم دستی (گیگابایت دلخواه)', callback_data: `seller_cvol_manual_${targetPanelKey}` }
  ]);
  if (enabledPanels.length > 1) {
    inlineKeyboard.push([
      { text: '🔙 تغییر پنل', callback_data: 'seller_open_cvol' }
    ]);
  }

  bot.sendMessage(chatId, msg, {
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: inlineKeyboard
    } as any
  });
}

function getProductButtonText(user: any, p: any): string {
  try {
    if (!p) return 'محصول نامعتبر';
    const isPayG = !!p.isPayAsYouGo;
    const unit = isPayG ? 'تومان/گیگ' : 'تومان';
    let badge = '';
    if (p.panelType === 'all') badge = '🚀 ';
    else if (isComboPanelType(p.panelType)) badge = '⚡️ ';
    else if (p.panelType === 'panel6') badge = '🛡️ ';
    else if (p.panelType === 'panel5') badge = '🛡️ ';
    else if (p.panelType === 'panel4') badge = '🔸 ';
    else if (p.panelType === 'mrocean') badge = '🌊 ';
    else if (p.panelType === 'rebecca') badge = '🟣 ';
    else if (p.panelType === 'sanaei') badge = '🔵 ';
    else badge = '🟢 ';

    const priceNum = Number(p.price) || 0;
    const pName = p.name || 'محصول';
    const cleanBadge = /^[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u.test(pName) ? '' : badge;

    // Hide prices in bot if user has enabled discreet face-to-face selling mode
    if (user && user.hidePricesInBot) {
      const volInfo = isPayG ? 'مصرف آزاد' : (p.volumeGb ? `${p.volumeGb} GB` : 'نامحدود');
      const durInfo = isPayG ? 'نامحدود' : (p.durationDays ? `${p.durationDays} روز` : 'نامحدود');
      return `${cleanBadge}${pName} (${volInfo} | ${durInfo}) [انتخاب]`;
    }

    if (user && user.isSeller) {
      const sellerDiscount = getSellerDiscountForProduct(user, p);
      if (sellerDiscount > 0) {
        const finalPrice = Math.max(0, Math.round(priceNum * (1 - sellerDiscount / 100)));
        return `🎁 ${cleanBadge}${pName} - ${finalPrice.toLocaleString()} (${sellerDiscount}٪ تخفیف) ${unit}`;
      }
    }

    return `${cleanBadge}${pName} - ${priceNum.toLocaleString()} ${unit}`;
  } catch (e) {
    return (p && p.name) ? String(p.name) : 'محصول';
  }
}

let bot: TelegramBot | null = null;
let isPolling = false;
let botGeneration = 0;
let activeBotToken = '';
let initBotInFlightPromise: Promise<void> | null = null;
let initBotPendingRerun = false;
let lastPollingAttemptAt = 0;
let lastPollingActivityAt = 0;
let consecutivePollingErrors = 0;
let isDailyReportRunning = false;
let isAutoBackupRunning = false;
let isLimitWorkerRunning = false;
let inflightFinancialSyncPromise: Promise<{ updatedCount: number }> | null = null;

export function getBot(): TelegramBot | null { return bot; }
export function isBotPollingActive(): boolean { return Boolean(bot && isPolling); }
export function getActiveBotToken(): string { return activeBotToken; }
export function resolveEffectiveBotToken(customState?: any): string {
  const s = customState || db.getState();
  const stateToken = typeof s?.botToken === 'string' ? s.botToken.trim() : '';
  if (isValidTelegramBotToken(stateToken)) return stateToken;
  const envToken = (process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  return isValidTelegramBotToken(envToken) ? envToken : '';
}

export function isConfirmedTelegramTokenRejected(err: any): boolean {
  const statusCode = Number(err?.response?.statusCode || 0);
  const errorCode = Number(err?.response?.body?.error_code || 0);
  if (statusCode === 401 || errorCode === 401) return true;
  if (statusCode === 404 && errorCode === 404 && typeof err?.response?.body?.description === 'string') {
    const desc = err.response.body.description.toLowerCase();
    return desc.includes('not found') || desc.includes('unauthorized');
  }
  return false;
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

let activeIntervals: NodeJS.Timeout[] = [];
function clearAllActiveIntervals() {
  for (const interval of activeIntervals) {
    try { clearInterval(interval); } catch (e) {}
  }
  activeIntervals = [];
}
const adminSession = new Map<number, string>();
const giftCodeDrafts = new Map<number, {
  code?: string;
  giftAmount?: number;
  maxUsage?: number;
  maxUsagePerUser?: number;
  expirationDays?: number;
}>();
export interface BotUserSessionData {
  action: string;
  amount?: number;
  productId?: string;
  couponCode?: string;
  targetChatId?: number;
  panelType?: PanelType | string;
  pendingPurchase?: {
    productId: string;
    couponCode?: string;
    customName?: string;
  };
}

const BOT_SESSION_TTL_MS = 2 * 60 * 60 * 1000;

export class PersistentBotSessionMap<T extends Record<string, any>> {
  private filePath: string;
  private ttlMs: number;
  private cache = new Map<number, { value: T; updatedAt: number }>();
  private lastLoadedMtimeMs = 0;

  constructor(
    filePath: string = path.join(os.tmpdir(), 'sanaei_bot_user_sessions.json'),
    ttlMs: number = BOT_SESSION_TTL_MS
  ) {
    this.filePath = filePath;
    this.ttlMs = ttlMs;
    this.syncFromDisk(true);
  }

  private normalizeKey(key: number): number {
    return Number(key);
  }

  private pruneExpired(): boolean {
    const now = Date.now();
    let changed = false;
    for (const [k, entry] of this.cache.entries()) {
      if (!entry || !entry.updatedAt || now - entry.updatedAt > this.ttlMs) {
        this.cache.delete(k);
        changed = true;
      }
    }
    return changed;
  }

  private syncFromDisk(force: boolean = false): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const stat = fs.statSync(this.filePath);
      if (!force && stat.mtimeMs <= this.lastLoadedMtimeMs) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      if (!raw || !raw.trim()) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;
      this.cache.clear();
      const now = Date.now();
      for (const [kStr, entry] of Object.entries(parsed)) {
        const kNum = Number(kStr);
        if (!Number.isFinite(kNum) || !entry || typeof entry !== 'object') continue;
        const e = entry as { value?: T; updatedAt?: number };
        if (!e.value || typeof e.value !== 'object') continue;
        const ts = typeof e.updatedAt === 'number' ? e.updatedAt : now;
        if (now - ts <= this.ttlMs) {
          this.cache.set(kNum, { value: e.value, updatedAt: ts });
        }
      }
      this.lastLoadedMtimeMs = stat.mtimeMs;
    } catch {}
  }

  private flushToDisk(): void {
    try {
      this.pruneExpired();
      const payload: Record<string, { value: T; updatedAt: number }> = {};
      for (const [k, entry] of this.cache.entries()) {
        payload[String(k)] = entry;
      }
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmpPath = `${this.filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
      try {
        fs.renameSync(tmpPath, this.filePath);
      } catch {
        fs.writeFileSync(this.filePath, JSON.stringify(payload), 'utf8');
        try { fs.unlinkSync(tmpPath); } catch {}
      }
      try {
        this.lastLoadedMtimeMs = fs.statSync(this.filePath).mtimeMs;
      } catch {}
    } catch {}
  }

  get size(): number {
    this.syncFromDisk();
    this.pruneExpired();
    return this.cache.size;
  }

  get(key: number): T | undefined {
    const k = this.normalizeKey(key);
    this.syncFromDisk();
    const entry = this.cache.get(k);
    if (!entry) return undefined;
    if (Date.now() - entry.updatedAt > this.ttlMs) {
      this.cache.delete(k);
      this.flushToDisk();
      return undefined;
    }
    return entry.value;
  }

  has(key: number): boolean {
    return this.get(key) !== undefined;
  }

  set(key: number, value: T): this {
    const k = this.normalizeKey(key);
    this.syncFromDisk();
    this.cache.set(k, { value, updatedAt: Date.now() });
    this.flushToDisk();
    return this;
  }

  delete(key: number): boolean {
    const k = this.normalizeKey(key);
    this.syncFromDisk();
    const existed = this.cache.delete(k);
    if (existed) {
      this.flushToDisk();
    }
    return existed;
  }

  keys(): IterableIterator<number> {
    this.syncFromDisk();
    this.pruneExpired();
    return this.cache.keys();
  }
}

const userSession = new PersistentBotSessionMap<BotUserSessionData>();
const purchaseLocks = new Set<number>();
// Memory cache to avoid Telegram rate limits and unresponsiveness during force join checks (valid for 2 minutes)
const forceJoinCache = new Map<number, { isJoined: boolean; timestamp: number }>();

function pruneBotMemoryCaches() {
  const now = Date.now();
  for (const [cid, entry] of forceJoinCache.entries()) {
    if (!entry || now - entry.timestamp > 5 * 60 * 1000) {
      forceJoinCache.delete(cid);
    }
  }
  if (userSession.size > 1000) {
    const excess = userSession.size - 800;
    let i = 0;
    for (const k of userSession.keys()) {
      userSession.delete(k);
      if (++i >= excess) break;
    }
  }
  if (adminSession.size > 200) {
    const excess = adminSession.size - 100;
    let i = 0;
    for (const k of adminSession.keys()) {
      adminSession.delete(k);
      if (++i >= excess) break;
    }
  }
  if (giftCodeDrafts.size > 200) {
    giftCodeDrafts.clear();
  }
}
// pendingPayments moved to db.getState().pendingPayments

// Helper to fetch live traffic info directly from standard V2Ray/X-UI/Rebecca Subscription-Userinfo header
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
      headers: {
        'User-Agent': 'v2rayNG/1.8.5'
      },
      timeout: 2500,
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
        const [k, v] = part.split('=').map(s => s ? s.trim().toLowerCase() : '');
        if (k === 'upload') upload = Number(v) || 0;
        else if (k === 'download') download = Number(v) || 0;
        else if (k === 'total') total = Number(v) || 0;
        else if (k === 'expire') expire = Number(v) || 0;
      }
      const totalUsed = upload + download;
      const expiryMs = expire > 10000000000 ? expire : (expire > 0 ? expire * 1000 : 0);
      return {
        upload,
        download,
        totalUsed,
        total,
        expiryTime: expiryMs
      };
    }
  } catch (err: any) {
    // subUrl not reachable from server, fallback to panel API
  }
  return null;
}

export async function getPurchaseLiveUsedBytes(purchase: any): Promise<number> {
  if (!purchase) return 0;
  let liveUsed = 0;
  const isCombo = isComboPurchase(purchase);

  // 1. Try querying live subscription URL if single-panel OR using unified sub URL
  let effectiveSubUrl = (purchase.subUrl || purchase.sanaeiSubUrl || purchase.rebeccaSubUrl || purchase.panel6SubUrl || purchase.panel5SubUrl || purchase.panel4SubUrl || '').trim();
  const canQueryLiveSubDirectly = !isCombo || (purchase.unifiedSubUrl && effectiveSubUrl === purchase.unifiedSubUrl);
  if (effectiveSubUrl && canQueryLiveSubDirectly) {
    if (effectiveSubUrl.includes('/sub/sub/')) {
      effectiveSubUrl = effectiveSubUrl.replace(/\/sub\/sub\//g, '/sub/');
    }
    try {
      const liveSub = await fetchSubscriptionLiveInfo(effectiveSubUrl);
      if (liveSub && typeof liveSub.totalUsed === 'number' && liveSub.totalUsed > 0) {
        liveUsed = liveSub.totalUsed;
      }
    } catch {}
  }

  // Direct Panel 5 / Panel 6 lookup fallback for single purchases
  if (!isCombo && liveUsed <= 0 && (purchase.panelType === 'panel5' || purchase.panel5SubUrl) && purchase.id) {
    try {
      const p5User = await panel5.getClient(purchase.id);
      if (p5User && typeof p5User.totalUsed === 'number' && p5User.totalUsed > 0) {
        liveUsed = p5User.totalUsed;
      }
    } catch {}
  }
  if (!isCombo && liveUsed <= 0 && (purchase.panelType === 'panel6' || purchase.panel6SubUrl) && purchase.id) {
    try {
      const p6User = await panel6.getClient(purchase.id);
      if (p6User && typeof p6User.totalUsed === 'number' && p6User.totalUsed > 0) {
        liveUsed = p6User.totalUsed;
      }
    } catch {}
  }

  // 2. Query multiPanel.getAllClientsWithTraffic and aggregate across all panels of the purchase
  if (liveUsed <= 0 || isCombo) {
    try {
      const allClients = await multiPanel.getAllClientsWithTraffic(true);
      const agg = multiPanel.aggregatePurchaseTraffic(purchase, allClients);
      if (agg.matchedClients.length > 0 && agg.totalUsed > liveUsed) {
        liveUsed = agg.totalUsed;
      }
    } catch {}
  }

  const recordedUsed = Number(purchase.lastUsedBytes) || 0;
  return Math.max(liveUsed, recordedUsed);
}

export async function cancelSellerPurchase(sellerChatId: number, purchaseId: string): Promise<{
  success: boolean;
  message: string;
  usedBytes: number;
  usedGb: number;
  billedCost: number;
  refundAmount: number;
  newDebt: number;
  purchase: any;
}> {
  const user = db.getUser(sellerChatId);
  if (!user || !user.isSeller) {
    throw new Error('حساب کاربری همکار معتبر نیست.');
  }

  const purchases = user.purchases || [];
  const purchase = purchases.find((p: any) => 
    p.id === purchaseId || 
    p.subId === purchaseId || 
    (p.id && String(p.id).toLowerCase() === String(purchaseId).toLowerCase())
  );

  if (!purchase) {
    throw new Error('کانفیگ مورد نظر یافت نشد.');
  }

  if (purchase.isCancelled) {
    throw new Error('این کانفیگ قبلاً ابطال شده است.');
  }

  // 1. Fetch exact live usage before deletion
  const usedBytes = await getPurchaseLiveUsedBytes(purchase);
  purchase.lastUsedBytes = usedBytes;

  // 2. Delete from VPN panel (stop/terminate service on server)
  try {
    await multiPanel.delClient(purchase);
  } catch (delErr: any) {
    console.warn('[MultiPanel delete warning on cancellation]:', delErr.message);
  }

  // 3. Mathematical & Financial Settlement
  const ONE_GB_BYTES = 1024 * 1024 * 1024;
  const originalPrice = Number(purchase.price) || 0;
  const originalVolGb = Number(purchase.volumeGb) || 0;
  const state = db.getState();

  // Determine rate per GB for this config
  let ratePerGb = purchase.ratePerGb;
  if (!ratePerGb || ratePerGb <= 0) {
    if (originalVolGb > 0 && originalPrice > 0) {
      ratePerGb = Math.round(originalPrice / originalVolGb);
    } else {
      const discount = getSellerDiscountForProduct(user);
      const fallbackPricing = resolveCustomVolumePanelPricing(state, user, discount, purchase.panelType);
      ratePerGb = Math.max(1, fallbackPricing.finalRatePerGb);
    }
  }

  const rawUsedGb = usedBytes / ONE_GB_BYTES;
  const usedGb = Number(rawUsedGb.toFixed(2));

  let billedCost = 0;
  let refundAmount = 0;
  let statusSummary = '';

  if (usedBytes < ONE_GB_BYTES) {
    // CONDITION 1: Less than 1 GB used -> DO NOT APPLY TO RESELLER INVOICE / ZERO COST!
    billedCost = 0;
    refundAmount = originalPrice;

    // Remove from debt & sales
    user.debt = Math.max(0, (user.debt || 0) - refundAmount);
    user.debtVolume = Math.max(0, (user.debtVolume || 0) - originalVolGb);
    user.totalSales = Math.max(0, (user.totalSales || 0) - refundAmount);

    statusSummary = `مصرف زیر ۱ گیگابایت (${(usedBytes / (1024 * 1024)).toFixed(1)} MB) - بدون اعمال هزینه در صورتحساب`;

    recordUserTransaction(user, {
      type: 'refund',
      amount: refundAmount,
      direction: 'credit',
      description: `ابطال و توقف سرویس ${purchase.name} (${statusSummary} - عودت کامل وجه)`,
      configName: purchase.name,
      volumeGb: originalVolGb,
      balanceAfter: user.balance,
      debtAfter: user.debt,
      createdAt: new Date().toISOString()
    });
  } else {
    // CONDITION 2: More than or equal to 1 GB used -> Charge actual consumption per GB
    billedCost = Math.min(originalPrice > 0 ? originalPrice : Infinity, Math.round(rawUsedGb * ratePerGb));
    refundAmount = originalPrice > 0 ? Math.max(0, originalPrice - billedCost) : 0;

    const unconsumedVolGb = Math.max(0, originalVolGb - usedGb);

    if (refundAmount > 0) {
      user.debt = Math.max(0, (user.debt || 0) - refundAmount);
      user.debtVolume = Math.max(0, (user.debtVolume || 0) - unconsumedVolGb);
      user.totalSales = Math.max(0, (user.totalSales || 0) - refundAmount);
    } else if (originalPrice === 0 && billedCost > 0) {
      // For PAYG services where initial price was 0
      user.debt = (user.debt || 0) + billedCost;
      user.debtVolume = (user.debtVolume || 0) + usedGb;
      user.totalSales = (user.totalSales || 0) + billedCost;
    }

    statusSummary = `مصرف ${usedGb} گیگابایت با نرخ ${ratePerGb.toLocaleString()} ت/گیگ = هزینه مصرف ${billedCost.toLocaleString()} تومان (مابقی عودت داده شد)`;

    if (refundAmount > 0) {
      recordUserTransaction(user, {
        type: 'refund',
        amount: refundAmount,
        direction: 'credit',
        description: `ابطال و توقف سرویس ${purchase.name} (محاسبه مصرف واقعی: ${usedGb} گیگ = ${billedCost.toLocaleString()} ت - عودت مابقی)`,
        configName: purchase.name,
        volumeGb: unconsumedVolGb,
        balanceAfter: user.balance,
        debtAfter: user.debt,
        createdAt: new Date().toISOString()
      });
    } else if (billedCost > 0 && originalPrice === 0) {
      recordUserTransaction(user, {
        type: 'settlement',
        amount: billedCost,
        direction: 'debit',
        description: `تسویه مصرف واقعی در زمان ابطال سرویس ${purchase.name} (${usedGb} گیگ)`,
        configName: purchase.name,
        volumeGb: usedGb,
        balanceAfter: user.balance,
        debtAfter: user.debt,
        createdAt: new Date().toISOString()
      });
    }
  }

  // 4. Update purchase state
  purchase.isDeleted = true;
  purchase.isCancelled = true;
  purchase.disabled = true;
  purchase.cancelledAt = new Date().toISOString();
  purchase.cancellationUsedBytes = usedBytes;
  purchase.cancellationUsedGb = usedGb;
  purchase.cancellationCost = billedCost;
  purchase.refundAmount = refundAmount;
  purchase.ratePerGb = ratePerGb;

  db.saveUser(user);

  // 5. Notify seller via Telegram bot
  if (bot) {
    const notifyMsg = `🚫 <b>ابطال و توقف سرویس توسط همکار</b>\n\n` +
      `📦 <b>سرویس:</b> ${escapeHtml(purchase.name)}\n` +
      `🆔 <b>شناسه:</b> <code>${escapeHtml(String(purchase.id))}</code>\n` +
      `📊 <b>میزان مصرف نهایی:</b> ${usedBytes < ONE_GB_BYTES ? `${(usedBytes / (1024 * 1024)).toFixed(1)} مگابایت (زیر ۱ گیگ)` : `${usedGb} گیگابایت`}\n` +
      `💰 <b>هزینه اعمال‌شده در صورتحساب:</b> ${billedCost.toLocaleString()} تومان\n` +
      (refundAmount > 0 ? `↩️ <b>مبلغ عودت‌داده‌شده به بدهی:</b> ${refundAmount.toLocaleString()} تومان\n` : '') +
      `📉 <b>بدهی جدید همکار:</b> ${(user.debt || 0).toLocaleString()} تومان\n\n` +
      `💡 <i>${usedBytes < ONE_GB_BYTES ? 'با توجه به مصرف کمتر از ۱ گیگابایت، هیچ هزینه‌ای در صورتحساب شما اعمال نگردید.' : 'هزینه منحصراً بر اساس مصرف واقعی محاسبه گردید.'}</i>`;

    bot.sendMessage(sellerChatId, notifyMsg, { parse_mode: 'HTML' }).catch(() => {});
  }

  return {
    success: true,
    message: usedBytes < ONE_GB_BYTES 
      ? `سرویس متوقف و با موفقیت ابطال شد. با توجه به مصرف زیر ۱ گیگ (${(usedBytes / (1024 * 1024)).toFixed(1)} MB)، هیچ هزینه‌ای در صورتحساب شما لحاظ نگردید و مبلغ پکیج (${originalPrice.toLocaleString()} تومان) کسر شد.`
      : `سرویس متوقف و با موفقیت ابطال شد. هزینه مصرف واقعی (${usedGb} گیگ = ${billedCost.toLocaleString()} تومان) در صورتحساب اعمال شده و مابقی مبلغ (${refundAmount.toLocaleString()} تومان) از بدهی شما کسر گردید.`,
    usedBytes,
    usedGb,
    billedCost,
    refundAmount,
    newDebt: user.debt || 0,
    purchase
  };
}

async function sendServiceInfo(chatId: number, purchase: any) {
  if (!bot) return;
  bot.sendMessage(chatId, '⏳ در حال دریافت اطلاعات دقیق، حجم، زمان و لینک ساب از سرور...').catch(() => {});
  try {
    let clientObj: any = null;

    const cleanPId = purchase.id ? String(purchase.id).trim().toLowerCase() : '';
    
    // Extract unique subscription ID / token
    const targetSubId = (purchase.subId ? String(purchase.subId).trim().toLowerCase() : null) ||
                        rebecca.extractSubToken(purchase.subUrl) || 
                        rebecca.extractSubToken(purchase.sanaeiSubUrl) || 
                        rebecca.extractSubToken(purchase.rebeccaSubUrl);

    let effectiveSubUrl = (purchase.subUrl || purchase.sanaeiSubUrl || purchase.rebeccaSubUrl || purchase.panel6SubUrl || purchase.panel5SubUrl || purchase.panel4SubUrl || '').trim();
    if (effectiveSubUrl.includes('/sub/sub/')) {
      effectiveSubUrl = effectiveSubUrl.replace(/\/sub\/sub\//g, '/sub/');
    }

    const isCombo = isComboPurchase(purchase);

    // 0. FIRST & FASTEST: Query the subscription link directly for single-panel purchases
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
      } catch (e: any) {}
    }

    // 1. Query panel APIs if combo (needs cumulative sum across all panels) or if live subscription missed
    let allClients: any[] = [];
    if (!clientObj) {
      try {
        allClients = await multiPanel.getAllClientsWithTraffic();
      } catch (e: any) {
        console.error('[Bot] sendServiceInfo error fetching clients:', e.message);
      }
    }

    if (!clientObj && allClients && allClients.length > 0) {
      const agg = multiPanel.aggregatePurchaseTraffic(purchase, allClients);
      if (agg.matchedClients.length > 0) {
        const productTotalBytes = (!purchase.isPayAsYouGo && purchase.volumeGb && Number(purchase.volumeGb) > 0)
          ? Math.round(Number(purchase.volumeGb) * 1024 * 1024 * 1024)
          : agg.maxTotalLimit;
        clientObj = {
          id: purchase.id || targetSubId,
          subId: targetSubId || purchase.id,
          up: agg.totalUp,
          down: agg.totalDown,
          totalUsed: agg.totalUsed,
          total: productTotalBytes,
          expiryTime: agg.minExpiryTime,
          enable: agg.anyEnabled && !purchase.disabled && !purchase.comboQuotaStopped,
          perPanelUsedBytes: agg.perPanelUsedBytes,
          matchedPanelsCount: agg.matchedClients.length
        };
        if (isCombo) {
          purchase.perPanelUsedBytes = agg.perPanelUsedBytes;
        }
      }

      // 3. Fallback: Direct API lookups for Rebecca & Panel 5 (PasarGuard) when not matched in bulk list
      if (!clientObj && (purchase.panelType === 'rebecca' || purchase.rebeccaSubUrl)) {
        try {
          const rebUser = await rebecca.getClient(purchase.id || targetSubId);
          if (rebUser) {
            const usedTraffic = Number(rebUser.used_traffic !== undefined ? rebUser.used_traffic : (rebUser.usedTraffic !== undefined ? rebUser.usedTraffic : (rebUser.traffic?.used || 0))) || 0;
            const dataLimit = Number(rebUser.data_limit !== undefined ? rebUser.data_limit : (rebUser.dataLimit !== undefined ? rebUser.dataLimit : (rebUser.traffic?.limit || 0))) || 0;
            const expireSec = Number(rebUser.expire !== undefined ? rebUser.expire : (rebUser.expire_date !== undefined ? rebUser.expire_date : (rebUser.expiry || 0))) || 0;
            const expiryMs = expireSec > 10000000000 ? expireSec : (expireSec > 0 ? expireSec * 1000 : 0);
            clientObj = {
              id: rebUser.username,
              username: rebUser.username,
              subId: rebUser.token || targetSubId,
              up: 0,
              down: usedTraffic,
              totalUsed: usedTraffic,
              total: dataLimit,
              expiryTime: expiryMs,
              enable: rebUser.status ? (rebUser.status === 'active' || rebUser.status === 'enabled') : true,
              panel: 'rebecca'
            };
          }
        } catch (e) {}
      }

      if (!clientObj && (purchase.panelType === 'panel5' || purchase.panel5SubUrl) && purchase.id) {
        try {
          const p5User = await panel5.getClient(purchase.id);
          if (p5User) {
            clientObj = p5User;
          }
        } catch (e) {}
      }

      if (!clientObj && (purchase.panelType === 'panel6' || purchase.panel6SubUrl) && purchase.id) {
        try {
          const p6User = await panel6.getClient(purchase.id);
          if (p6User) {
            clientObj = p6User;
          }
        } catch (e) {}
      }
    }

    // Fallback for combo if bulk API failed completely but unifiedSubUrl is reachable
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
      } catch {}
    }

    // Clean up any previously stored duplicate /sub/sub/ or trailing slashes
    const state = db.getState();
    let subUrl = (purchase.subUrl || '').trim();
    let updatedUrls = false;

    // If admin configured custom subUrlBase without /sub, strip unwanted /sub/ from stored link
    const sanaeiBase = (state.panel?.subUrlBase || '').trim();
    if (sanaeiBase && !sanaeiBase.includes('/sub')) {
      const cleanBase = sanaeiBase.replace(/\/+$/, '');
      if (subUrl.startsWith(`${cleanBase}/sub/`)) {
        subUrl = subUrl.replace(`${cleanBase}/sub/`, `${cleanBase}/`);
        purchase.subUrl = subUrl;
        updatedUrls = true;
      }
      if (purchase.sanaeiSubUrl && purchase.sanaeiSubUrl.startsWith(`${cleanBase}/sub/`)) {
        purchase.sanaeiSubUrl = purchase.sanaeiSubUrl.replace(`${cleanBase}/sub/`, `${cleanBase}/`);
        updatedUrls = true;
      }
    }

    const rebeccaBase = (state.rebeccaPanel?.subUrlBase || '').trim();
    if (rebeccaBase && !rebeccaBase.includes('/sub')) {
      const cleanBase = rebeccaBase.replace(/\/+$/, '');
      if (subUrl.startsWith(`${cleanBase}/sub/`)) {
        subUrl = subUrl.replace(`${cleanBase}/sub/`, `${cleanBase}/`);
        purchase.subUrl = subUrl;
        updatedUrls = true;
      }
      if (purchase.rebeccaSubUrl && purchase.rebeccaSubUrl.startsWith(`${cleanBase}/sub/`)) {
        purchase.rebeccaSubUrl = purchase.rebeccaSubUrl.replace(`${cleanBase}/sub/`, `${cleanBase}/`);
        updatedUrls = true;
      }
    }

    if (subUrl.includes('/sub/sub/')) {
      subUrl = subUrl.replace(/\/sub\/sub\//g, '/sub/');
      purchase.subUrl = subUrl;
      updatedUrls = true;
    }
    if (purchase.sanaeiSubUrl && purchase.sanaeiSubUrl.includes('/sub/sub/')) {
      purchase.sanaeiSubUrl = purchase.sanaeiSubUrl.replace(/\/sub\/sub\//g, '/sub/');
      updatedUrls = true;
    }
    if (purchase.rebeccaSubUrl && purchase.rebeccaSubUrl.includes('/sub/sub/')) {
      purchase.rebeccaSubUrl = purchase.rebeccaSubUrl.replace(/\/sub\/sub\//g, '/sub/');
      updatedUrls = true;
    }

    // ONLY generate a fallback subUrl if purchase.subUrl is completely blank
    if (!subUrl) {
      const effectiveSubId = clientObj?.subId || targetSubId;
      if (purchase.panelType === 'rebecca' || purchase.rebeccaSubUrl) {
        subUrl = (purchase.rebeccaSubUrl || '').trim();
      } else if (effectiveSubId && state.panel?.url) {
        subUrl = xui.buildXuiSubUrl(effectiveSubId);
      }
      if (subUrl) {
        purchase.subUrl = subUrl;
        updatedUrls = true;
      }
    }

    let updatedDb = false;
    if (targetSubId && !purchase.subId) {
      purchase.subId = targetSubId;
      updatedDb = true;
    }
    if (updatedUrls) {
      updatedDb = true;
    }

    // Save latest used bytes if available and sync with live client traffic
    if (clientObj) {
      const currentUsed = clientObj.totalUsed || ((clientObj.up || 0) + (clientObj.down || 0));
      purchase.lastUsedBytes = currentUsed;
      updatedDb = true;
    }

    if (updatedDb) {
      const currentUser = db.getUser(chatId);
      if (currentUser && currentUser.purchases) {
        const pItem = currentUser.purchases.find((p: any) => p.id === purchase.id);
        if (pItem) {
          if (purchase.subId) pItem.subId = purchase.subId;
          pItem.subUrl = purchase.subUrl;
          pItem.sanaeiSubUrl = purchase.sanaeiSubUrl;
          pItem.rebeccaSubUrl = purchase.rebeccaSubUrl;
          if (purchase.panel4SubUrl) pItem.panel4SubUrl = purchase.panel4SubUrl;
          if (purchase.panel5SubUrl) pItem.panel5SubUrl = purchase.panel5SubUrl;
          if (purchase.panel6SubUrl) pItem.panel6SubUrl = purchase.panel6SubUrl;
          if (purchase.perPanelUsedBytes) pItem.perPanelUsedBytes = purchase.perPanelUsedBytes;
          if (purchase.lastUsedBytes !== undefined) pItem.lastUsedBytes = purchase.lastUsedBytes;
          db.saveUser(currentUser);
        }
      }
    }

    // 1. VOLUME CALCULATION
    let totalVolStr = '';
    let usedVolStr = '';
    let remainingVolStr = '';
    let progressBar = '';
    let isExpired = false;

    if (purchase.isPayAsYouGo) {
      totalVolStr = 'نامحدود (سرویس مصرف آزاد - PAYG)';
      const usedBytes = clientObj ? (clientObj.totalUsed || ((clientObj.up || 0) + (clientObj.down || 0))) : (purchase.lastUsedBytes || 0);
      const usedGb = (usedBytes / (1024 * 1024 * 1024)).toFixed(2);
      usedVolStr = `${usedGb} گیگابایت`;
      remainingVolStr = 'نامحدود (محاسبه بر اساس مصرف)';
    } else {
      let totalBytes = 0;
      if (purchase.volumeGb && Number(purchase.volumeGb) > 0) {
        totalBytes = Number(purchase.volumeGb) * 1024 * 1024 * 1024;
      } else if (clientObj && clientObj.total > 0) {
        totalBytes = clientObj.total;
      }

      if (totalBytes > 0) {
        const totalGb = (totalBytes / (1024 * 1024 * 1024)).toFixed(2);
        totalVolStr = `${totalGb} گیگابایت`;

        const usedBytes = clientObj ? (clientObj.totalUsed || ((clientObj.up || 0) + (clientObj.down || 0))) : (purchase.lastUsedBytes || 0);
        let usedDisplay = '';
        if (usedBytes >= 1024 * 1024 * 1024) {
          usedDisplay = `${(usedBytes / (1024 * 1024 * 1024)).toFixed(2)} گیگابایت`;
        } else {
          usedDisplay = `${(usedBytes / (1024 * 1024)).toFixed(1)} مگابایت`;
        }

        let upDownStr = '';
        if (clientObj) {
          const upMb = (clientObj.up / (1024 * 1024)).toFixed(1);
          const downMb = (clientObj.down / (1024 * 1024)).toFixed(1);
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
        totalVolStr = purchase.volumeGb ? `${purchase.volumeGb} گیگابایت` : 'نامحدود';
        usedVolStr = 'نامشخص';
        remainingVolStr = 'نامحدود';
      }
    }

    // 2. TIME / EXPIRY CALCULATION
    let remainingTimeStr = '';
    let expiryDateStr = '';

    let expTime = Number(clientObj && clientObj.expiryTime !== undefined ? clientObj.expiryTime : 0);
    
    // Normalize second-based timestamps (10-digit unix epoch seconds) to milliseconds (13-digit)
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
        if (days > 0) {
          remainingTimeStr = `${days} روز و ${hours} ساعت باقیمانده`;
        } else if (hours > 0) {
          remainingTimeStr = `${hours} ساعت و ${mins} دقیقه باقیمانده`;
        } else {
          remainingTimeStr = `${mins} دقیقه باقیمانده (در حال اتمام)`;
        }
      }
      const expDate = new Date(expTime);
      expiryDateStr = `${expDate.toLocaleDateString('fa-IR')} (ساعت ${expDate.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })})`;
    } else if (expTime < 0) {
      // Relative countdown from first connection in X-UI
      let days = 0;
      if (Math.abs(expTime) > 86400000) {
        days = Math.round(Math.abs(expTime) / 86400000);
      } else if (Math.abs(expTime) <= 365) {
        days = Math.round(Math.abs(expTime));
      } else {
        days = Math.round(Math.abs(expTime) / 86400);
      }
      remainingTimeStr = `${days} روز (شروع شمارش پس از اولین اتصال)`;
      expiryDateStr = 'پس از اولین اتصال فعال می‌شود';
    } else {
      // expTime === 0: Check purchase records for duration / expiration
      if (purchase.expiryDate) {
        const pExpTime = new Date(purchase.expiryDate).getTime();
        if (!isNaN(pExpTime) && pExpTime > 0) {
          const remainingMs = pExpTime - Date.now();
          if (remainingMs <= 0) {
            remainingTimeStr = '❌ منقضی شده';
            isExpired = true;
          } else {
            const days = Math.floor(remainingMs / 86400000);
            const hours = Math.floor((remainingMs % 86400000) / 3600000);
            const mins = Math.floor((remainingMs % 3600000) / 60000);
            if (days > 0) {
              remainingTimeStr = `${days} روز و ${hours} ساعت باقیمانده`;
            } else if (hours > 0) {
              remainingTimeStr = `${hours} ساعت و ${mins} دقیقه باقیمانده`;
            } else {
              remainingTimeStr = `${mins} دقیقه باقیمانده`;
            }
          }
          const expDate = new Date(pExpTime);
          expiryDateStr = `${expDate.toLocaleDateString('fa-IR')} (ساعت ${expDate.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })})`;
        }
      } else if (purchase.durationDays && purchase.durationDays > 0) {
        if (purchase.createdAt) {
          const createTime = new Date(purchase.createdAt).getTime();
          if (!isNaN(createTime)) {
            const calculatedExp = createTime + purchase.durationDays * 86400000;
            const remainingMs = calculatedExp - Date.now();
            if (remainingMs <= 0) {
              remainingTimeStr = '❌ منقضی شده';
              isExpired = true;
            } else {
              const days = Math.floor(remainingMs / 86400000);
              const hours = Math.floor((remainingMs % 86400000) / 3600000);
              remainingTimeStr = `${days} روز و ${hours} ساعت باقیمانده`;
            }
            const expDate = new Date(calculatedExp);
            expiryDateStr = `${expDate.toLocaleDateString('fa-IR')} (ساعت ${expDate.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })})`;
          }
        }
        if (!remainingTimeStr) {
          remainingTimeStr = `${purchase.durationDays} روز (شروع پس از اولین اتصال یا بدون انقضا)`;
          expiryDateStr = 'نامحدود تا اتصال';
        }
      } else {
        remainingTimeStr = 'نامحدود (بدون انقضا)';
        expiryDateStr = 'همیشگی';
      }
    }

    // 3. CONNECTION & STATUS
    let statusText = '🟢 فعال و متصل';
    if (purchase.comboQuotaStopped) {
      statusText = '🔴 متوقف شده (اتمام حجم تجمیعی محصول در همه پنل‌ها)';
    } else if (clientObj && clientObj.enable === false) {
      statusText = '🔴 غیرفعال (مسدود شده در سرور)';
    } else if (isExpired) {
      statusText = '⚠️ نیاز به تمدید (حجم پایان یافته یا منقضی)';
    }

    // 4. Multi-panel links + 1 direct sample config per panel
    const { combinedText: linksAndSamplesText } = await formatPurchaseLinksAndConfigsHtml(purchase, { cleanLabels: false });
    if (purchase.unifiedSubUrl && purchase.comboSubMode !== 'all_separate') {
      subUrl = purchase.unifiedSubUrl;
    }
    const linksText = linksAndSamplesText || (subUrl
      ? `🔗 <b>لینک اختصاصی سابسکریپشن:</b>\n<code>${escapeHtml(subUrl)}</code>\n\n`
      : `⚠️ <i>لینک سابسکریپشن در حال حاضر در دسترس نیست.</i>\n\n`);

    let perPanelBreakdownLine = '';
    const pMap = clientObj?.perPanelUsedBytes || purchase.perPanelUsedBytes;
    if (isCombo && pMap && typeof pMap === 'object' && Object.keys(pMap).length > 1) {
      const pLabels: Record<string, string> = { sanaei: 'سنایی', rebecca: 'ربکا', mrocean: 'اوشن', panel4: 'پنل۴', panel5: 'پاسارگاد', panel6: 'پاسارگاد ۲' };
      const parts = Object.entries(pMap).map(([k, bytes]) => {
        const b = Number(bytes) || 0;
        const val = b >= 1024 * 1024 * 1024 ? `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB` : `${(b / (1024 * 1024)).toFixed(1)} MB`;
        return `${pLabels[k] || k}: ${val}`;
      });
      perPanelBreakdownLine = `▪️ <b>تفکیک مصرف پنل‌ها:</b> ${parts.join(' | ')}\n`;
    }

    const headerStats = `🔑 <b>اطلاعات کامل سرویس (${escapeHtml(purchase.name || 'سرویس اشتراکی')})</b>\n\n` +
      `📋 <b>شناسه سفارش:</b> <code>${escapeHtml(String(purchase.id || ''))}</code>\n` +
      `🔰 <b>وضعیت اکانت:</b> ${statusText}\n\n` +
      `📊 <b>اطلاعات حجم سرویس:</b>\n` +
      `▫️ <b>کل حجم:</b> ${totalVolStr}\n` +
      `▫️ <b>حجم مصرف شده${isCombo ? ' (تجمیعی)' : ''}:</b> ${usedVolStr}\n` +
      perPanelBreakdownLine +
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

    const safeActionRef = String(purchase.id || '').length <= 44 ? String(purchase.id) : String(purchase.id).slice(0, 44);
    const inlineButtons: any[] = [
      [
        { text: '🔄 بروزرسانی وضعیت لحظه‌ای', callback_data: `refresh_service_${safeActionRef}`, style: 'primary' },
        { text: '⚙️ دریافت کانفیگ مستقیم', callback_data: `direct_configs_${safeActionRef}`, style: 'primary' }
      ]
    ];

    if (!purchase.isPayAsYouGo && !purchase.isCancelled) {
      inlineButtons.push([
        { text: '♻️ تمدید سرویس (ریست حجم و زمان)', callback_data: `renew_service_${safeActionRef}`, style: 'success' }
      ]);
    }

    inlineButtons.push([
      { text: '🤫 ارسال بدون نام و برند (مخصوص مشتری)', callback_data: `clean_customer_msg_${safeActionRef}`, style: 'primary' }
    ]);

    const currentUserObj = db.getUser(chatId);
    if (currentUserObj && currentUserObj.isSeller && !purchase.isCancelled) {
      inlineButtons.push([
        { text: '🚫 توقف و ابطال کانفیگ', callback_data: `cancel_seller_cfg_${safeActionRef}`, style: 'danger' }
      ]);
    }

    inlineButtons.push([
      { text: '📋 بازگشت به لیست خریدها', callback_data: 'user_purchases_list', style: 'danger' }
    ]);

    let fullDeliveredViaPhoto = false;
    if (subUrl) {
      try {
        const buffer = await QRCode.toBuffer(subUrl, { width: 450, margin: 2 });
        if (caption.length <= 1024) {
          await bot.sendPhoto(chatId, buffer, {
            caption,
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard: inlineButtons }
          });
          fullDeliveredViaPhoto = true;
        } else {
          const qrShortCaption = `${headerStats}📱 <i>لینک‌های همه پنل‌ها و کانفیگ‌های مستقیم در پیام بعدی ارسال شد 👇</i>`;
          await bot.sendPhoto(chatId, buffer, {
            caption: qrShortCaption.length <= 1024 ? qrShortCaption : `🔑 <b>${escapeHtml(purchase.name || 'سرویس اشتراکی')}</b>\n📱 <i>لینک‌ها و کانفیگ‌ها در پیام زیر ارسال شد 👇</i>`,
            parse_mode: 'HTML'
          });
        }
      } catch (err: any) {
        console.error('[Bot] sendPhoto failed:', err.message);
      }
    }

    if (!fullDeliveredViaPhoto) {
      const chunks = splitTelegramHtmlChunks(caption, 3850);
      for (let i = 0; i < chunks.length; i++) {
        const isLast = i === chunks.length - 1;
        await bot.sendMessage(chatId, chunks[i], {
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          ...(isLast ? { reply_markup: { inline_keyboard: inlineButtons } } : {})
        });
      }
    }

  } catch (err: any) {
    console.error('[Bot] sendServiceInfo error:', err);
    bot.sendMessage(chatId, `❌ خطا در استعلام سرویس: ${err.message}\n\n` + (purchase.subUrl ? `🔗 لینک ساب:\n<code>${escapeHtml(purchase.subUrl)}</code>` : ''), { parse_mode: 'HTML' });
  }
}

export async function sendCleanCustomerConfigMessage(chatId: number, purchase: any) {
  if (!bot) return;
  try {
    const volStr = purchase.isPayAsYouGo
      ? 'نامحدود (سرویس مصرف آزاد)'
      : (purchase.volumeGb ? `${purchase.volumeGb} گیگابایت` : 'نامحدود');
    
    const durStr = purchase.isPayAsYouGo
      ? 'نامحدود'
      : (purchase.durationDays ? `${purchase.durationDays} روز` : 'نامحدود');

    const { combinedText: linksAndConfigs } = await formatPurchaseLinksAndConfigsHtml(purchase, { cleanLabels: true });
    const subLinks = linksAndConfigs || (purchase.subUrl
      ? `🔗 <b>لینک اختصاصی سابسکریپشن:</b>\n<code>${escapeHtml(purchase.subUrl)}</code>\n\n`
      : '');

    const cleanHeader = `🔑 <b>اطلاعات اکانت و سرویس شما</b>\n\n` +
      `📦 <b>پکیج:</b> ${escapeHtml(purchase.name || 'سرویس اشتراکی')}\n` +
      `📊 <b>حجم کل:</b> ${volStr}\n` +
      `⏳ <b>اعتبار زمان:</b> ${durStr}\n\n`;

    const cleanFooter = `📱 <b>راهنمای سریع فعال‌سازی:</b>\n` +
      `۱. هر یک از لینک‌های سابسکریپشن یا کانفیگ مستقیم فوق را لمس کنید تا کپی شود.\n` +
      `۲. نرم‌افزار V2ray (مانند V2rayNG, Streisand, Sing-box, V2rayN, Shadowrocket) را باز کنید.\n` +
      `۳. گزینه <b>افزودن از کلیپ‌بورد (Import from Clipboard)</b> یا <b>Update Subscription</b> را بزنید.\n\n` +
      `💡 <i>(این پیام فاقد هرگونه نام ربات یا ادمین است و می‌توانید آن را مستقیماً برای مشتری ارسال فرمایید.)</i>`;

    const cleanMessage = cleanHeader + subLinks + cleanFooter;

    let fullDeliveredViaPhoto = false;
    const primarySubUrl = purchase.unifiedSubUrl || purchase.subUrl || purchase.sanaeiSubUrl || purchase.rebeccaSubUrl || purchase.mroceanSubUrl || purchase.panel4SubUrl || purchase.panel5SubUrl || purchase.panel6SubUrl;
    if (primarySubUrl) {
      try {
        const buffer = await QRCode.toBuffer(primarySubUrl, { width: 450, margin: 2 });
        if (cleanMessage.length <= 1024) {
          await bot.sendPhoto(chatId, buffer, {
            caption: cleanMessage,
            parse_mode: 'HTML'
          });
          fullDeliveredViaPhoto = true;
        } else {
          await bot.sendPhoto(chatId, buffer, {
            caption: `${cleanHeader}📱 <i>لینک‌های سرویس و کانفیگ‌ها در پیام زیر ارسال شد 👇</i>`,
            parse_mode: 'HTML'
          });
        }
      } catch (err: any) {}
    }

    if (!fullDeliveredViaPhoto) {
      const chunks = splitTelegramHtmlChunks(cleanMessage, 3850);
      for (const chunk of chunks) {
        await bot.sendMessage(chatId, chunk, {
          parse_mode: 'HTML',
          disable_web_page_preview: true
        });
      }
    }
  } catch (err: any) {
    bot.sendMessage(chatId, `❌ خطا در ساخت پیام بدون نام: ${err.message}`);
  }
}

export function isUserAdmin(chatId: number | string | undefined, state?: any): boolean {
  if (!chatId) return false;
  const s = state || db.getState();
  if (!s || !Array.isArray(s.adminIds) || s.adminIds.length === 0) return false;
  const targetIdStr = String(chatId).trim();
  return s.adminIds.some((id: any) => String(id).trim() === targetIdStr);
}

export function getSystemPortalUrl(): string {
  const state = db.getState();
  
  // 1. Domain configured in Admin UI Settings
  let configuredDomain = (state.portalDomain || '').trim();

  // 2. Domain specified during Linux installation in environment variables / .env
  let envDomain = (
    process.env.DOMAIN || 
    process.env.SERVER_DOMAIN || 
    process.env.BOT_DOMAIN || 
    process.env.PANEL_DOMAIN || 
    process.env.APP_URL || 
    ''
  ).trim();

  let targetHost = configuredDomain || envDomain;
  const port = (process.env.PORT || '3000').trim();

  if (targetHost) {
    targetHost = targetHost.replace(/\/+$/, '');
    if (!targetHost.startsWith('http://') && !targetHost.startsWith('https://')) {
      targetHost = `https://${targetHost}`;
    }
    return targetHost.endsWith('/seller') ? targetHost : `${targetHost}/seller`;
  }

  // 3. If no domain was provided during Linux setup, use VPS Public IP + Port
  const publicIp = (
    process.env.SERVER_IP || 
    process.env.PUBLIC_IP || 
    process.env.HOST_IP || 
    '94.183.184.94'
  ).trim();

  return `http://${publicIp}:${port}/seller`;
}

function getUserReplyKeyboard(user: any, state: any, isAdmin = false) {
  const keyboard = [];
  const firstRow = [];
  if (state.freeTestEnabled !== false) {
    firstRow.push({ text: '🎁 تست رایگان', style: 'primary' });
  }
  firstRow.push({ text: '🛒 خرید سرویس', style: 'success' });
  keyboard.push(firstRow);

  keyboard.push([{ text: '👤 پروفایل و موجودی', style: 'primary' }, { text: '📋 لیست خریدهای من', style: 'primary' }]);
  keyboard.push([{ text: '🔗 زیرمجموعه‌گیری', style: 'success' }, { text: '📞 پشتیبانی', style: 'success' }]);
  if (user && user.isSeller) {
    keyboard.push([{ text: '📊 پنل همکار (فروشنده)', style: 'danger' }]);
  }
  if (isAdmin) {
    keyboard.push([{ text: '🎛 پنل مدیریت', style: 'danger' }]);
  }
  return {
    keyboard,
    resize_keyboard: true
  };
}

function getSellerReplyKeyboard(): any {
  return {
    keyboard: [
      [{ text: '🛒 خرید سرویس همکار', style: 'success' }, { text: '⚡ سفارش با حجم دلخواه', style: 'success' }],
      [{ text: '📉 وضعیت بدهی و اعتبار همکار', style: 'primary' }, { text: '💳 پرداخت بدهی (مبلغ دلخواه)', style: 'success' }],
      [{ text: '🌐 پورتال بی‌نام (فروش حضوری)', style: 'primary' }, { text: '🔌 وب‌سرویس API (اتصال ربات)', style: 'primary' }],
      [{ text: '📋 لیست فروش‌های من', style: 'primary' }, { text: '📅 فروش امروز با جزئیات', style: 'primary' }],
      [{ text: '🗓 گزارش فروش ماهانه', style: 'primary' }, { text: '🧾 صورتحساب حسابداری', style: 'primary' }],
      [{ text: '📊 گزارش دقیق عملکرد', style: 'primary' }, { text: '🔙 بازگشت به منوی اصلی', style: 'danger' }]
    ],
    resize_keyboard: true
  };
}

let cachedMainBotUsername = '';

export function inferGlassButtonStyle(btn: any): 'primary' | 'success' | 'danger' {
  if (btn && (btn.style === 'primary' || btn.style === 'success' || btn.style === 'danger')) {
    return btn.style;
  }
  const text = String(btn?.text || '');
  const cb = String(btn?.callback_data || '').toLowerCase();

  if (
    /بازگشت|انصراف|لغو|حذف|رد |توقف|ابطال|مسدود|غیرفعال|خیر|بستن|❌|🔙|🚫|🗑/.test(text) ||
    /^(back|cancel|reject|del_|delete|disable|close)/.test(cb) ||
    cb.includes('cancel') ||
    cb.includes('back_to_') ||
    cb.includes('reject_') ||
    cb.includes('delete_')
  ) {
    return 'danger';
  }

  if (
    /خرید|تایید|تمدید|شارژ|افزایش موجودی|پرداخت|سفارش|حجم دلخواه|تومان|رایگان|بله|فروش|🛒|✅|♻️|⚡|💳|🎁|🌊|🔵|🟣|🔸|💎|🟢|📂|📁|🛍/.test(text) ||
    /^(buy_|select_prod_|confirm_|approve_|renew_|seller_cvol|open_cvol|enable|show_category_|cat_)/.test(cb) ||
    cb.includes('cat_') || cb.includes('category')
  ) {
    return 'success';
  }

  return 'primary';
}

export function enhanceBotForSpeedAndColoredButtons(botInstance: TelegramBot) {
  if (!botInstance || (botInstance as any).__glassEnhanced) return;
  (botInstance as any).__glassEnhanced = true;

  const colorizeReplyMarkup = (options?: any) => {
    if (!options || typeof options !== 'object') return options;
    const rm = options.reply_markup;
    if (!rm || typeof rm !== 'object') return options;

    if (Array.isArray(rm.inline_keyboard)) {
      rm.inline_keyboard = rm.inline_keyboard.map((row: any) =>
        Array.isArray(row)
          ? row.map((btn: any) => {
              if (btn && typeof btn === 'object' && !btn.style) {
                return { ...btn, style: inferGlassButtonStyle(btn) };
              }
              return btn;
            })
          : row
      );
    }

    if (Array.isArray(rm.keyboard)) {
      rm.keyboard = rm.keyboard.map((row: any) =>
        Array.isArray(row)
          ? row.map((btn: any) => {
              if (btn && typeof btn === 'object' && !btn.style) {
                return { ...btn, style: inferGlassButtonStyle(btn) };
              }
              return btn;
            })
          : row
      );
    }
    return options;
  };

  const origSendMessage = botInstance.sendMessage.bind(botInstance);
  botInstance.sendMessage = ((chatId: any, text: string, options?: any) => {
    return origSendMessage(chatId, text, colorizeReplyMarkup(options));
  }) as any;

  const origEditMessageText = botInstance.editMessageText.bind(botInstance);
  botInstance.editMessageText = ((text: string, options?: any) => {
    return origEditMessageText(text, colorizeReplyMarkup(options));
  }) as any;

  const origEditMessageReplyMarkup = botInstance.editMessageReplyMarkup.bind(botInstance);
  botInstance.editMessageReplyMarkup = ((replyMarkup: any, options?: any) => {
    if (replyMarkup && typeof replyMarkup === 'object' && Array.isArray(replyMarkup.inline_keyboard)) {
      replyMarkup.inline_keyboard = replyMarkup.inline_keyboard.map((row: any) =>
        Array.isArray(row)
          ? row.map((btn: any) => {
              if (btn && typeof btn === 'object' && !btn.style) {
                return { ...btn, style: inferGlassButtonStyle(btn) };
              }
              return btn;
            })
          : row
      );
    }
    return origEditMessageReplyMarkup(replyMarkup, options);
  }) as any;

  const origSendPhoto = botInstance.sendPhoto.bind(botInstance);
  botInstance.sendPhoto = ((chatId: any, photo: any, options?: any, fileOptions?: any) => {
    return origSendPhoto(chatId, photo, colorizeReplyMarkup(options), fileOptions);
  }) as any;

  const origSendDocument = botInstance.sendDocument.bind(botInstance);
  botInstance.sendDocument = ((chatId: any, doc: any, options?: any, fileOptions?: any) => {
    return origSendDocument(chatId, doc, colorizeReplyMarkup(options), fileOptions);
  }) as any;
}

export function isValidTelegramBotToken(token?: string | null): boolean {
  if (!token || typeof token !== 'string') return false;
  const trimmed = token.trim();
  if (trimmed.length < 35 || trimmed.length > 80) return false;
  if (!/^\d{6,15}:[A-Za-z0-9_-]{30,}$/.test(trimmed)) return false;

  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('123456789:') ||
    lower.startsWith('123456:') ||
    lower.startsWith('000000000:') ||
    lower.includes('123456789:abc') ||
    lower.includes('your_bot') ||
    lower.includes('telegram_bot') ||
    lower.includes('xxxxxxxx')
  ) {
    return false;
  }
  return true;
}

export async function initBot(): Promise<void> {
  if (initBotInFlightPromise) {
    initBotPendingRerun = true;
    return initBotInFlightPromise;
  }

  initBotInFlightPromise = (async () => {
    try {
      do {
        initBotPendingRerun = false;
        await _runInitBotInternal();
      } while (initBotPendingRerun);
    } finally {
      initBotInFlightPromise = null;
    }
  })();

  return initBotInFlightPromise;
}

async function _runInitBotInternal() {
  clearAllActiveIntervals();
  const rawToken = resolveEffectiveBotToken();

  const currentGen = ++botGeneration;
  isPolling = false;
  consecutivePollingErrors = 0;
  lastPollingAttemptAt = 0;
  lastPollingActivityAt = 0;

  if (bot) {
    console.log('[Bot] Actively stopping current bot polling and cleaning up resources...');
    try {
      const activeBot = bot;
      bot = null; // Unlink reference immediately to prevent race conditions
      activeBotToken = '';
      activeBot.removeAllListeners();
      activeBot.on('error', () => {});
      activeBot.on('polling_error', () => {});
      const prevPolling = (activeBot as any)?._polling;
      if (prevPolling) {
        prevPolling._abort = true;
        if (prevPolling._pollingTimeout) {
          clearTimeout(prevPolling._pollingTimeout);
          prevPolling._pollingTimeout = null;
        }
      }
      if (typeof activeBot.stopPolling === 'function') {
        await (activeBot as any).stopPolling({ cancel: true }).catch(() => {});
      }
    } catch (e: any) {
      console.error('[Bot Error] Error stopping polling of previous bot:', e.message);
    }
  }

  if (!isValidTelegramBotToken(rawToken)) {
    activeBotToken = '';
    console.log('[Bot] No valid Bot Token configured (token is empty, placeholder, or invalid). Polling suspended until configured in Admin Panel.');
    return;
  }

  // Brief grace delay to let Telegram servers process the connection teardown
  await new Promise(resolve => setTimeout(resolve, 300));
  if (currentGen !== botGeneration) return;

  try {
    console.log(`[Bot] Initializing Telegram Bot with token ending in ...${rawToken.substring(rawToken.length - 8 || 0)}`);

    bot = new TelegramBot(rawToken, { 
      polling: {
        interval: 150,
        autoStart: true,
        params: {
          timeout: 20,
          allowed_updates: [
            'message',
            'callback_query'
          ]
        }
      },
      request: {
        forever: true,
        pool: { maxSockets: 15 },
        timeout: 45000
      } as any
    });
    activeBotToken = rawToken;
    enhanceBotForSpeedAndColoredButtons(bot);
    isPolling = true;
    lastPollingAttemptAt = Date.now();
    lastPollingActivityAt = Date.now();

    // Hook internal _getUpdates so every successful poll (even 0 updates) updates activity & resets error backoff
    const pollingObj = (bot as any)._polling;
    if (pollingObj && typeof pollingObj._getUpdates === 'function') {
      const origGetUpdates = pollingObj._getUpdates.bind(pollingObj);
      pollingObj._getUpdates = () => {
        lastPollingAttemptAt = Date.now();
        return origGetUpdates().then((res: any) => {
          lastPollingActivityAt = Date.now();
          if (consecutivePollingErrors > 0) {
            consecutivePollingErrors = 0;
            if (pollingObj.options) pollingObj.options.interval = 150;
          }
          return res;
        });
      };
    }

    // Asynchronously delete webhook and verify identity without blocking event listener registration
    (bot as any).deleteWebHook({ drop_pending_updates: false }).catch(() => {});
    bot.getMe().then((me) => {
      if (me?.username) cachedMainBotUsername = me.username;
      lastPollingActivityAt = Date.now();
      console.log(`[Bot] Successfully connected & verified as @${me.username} (${me.first_name})`);
    }).catch((verr: any) => {
      const vMsg = verr?.message || String(verr);
      if (isConfirmedTelegramTokenRejected(verr)) {
        console.warn(`[Bot Warning] Token rejected by Telegram (401 Unauthorized). Stopping polling.`);
        if (bot && typeof bot.stopPolling === 'function') {
          (bot as any).stopPolling({ cancel: true }).catch(() => {});
        }
        bot = null;
        isPolling = false;
      } else {
        console.warn(`[Bot Warning] getMe check returned: ${vMsg}. Polling stays active with backoff.`);
      }
    });

    // Attach crucial error listeners to avoid crashing or unhandled rejections
    let lastTransientLogTime = 0;
    bot.on('polling_error', (error: any) => {
      lastPollingActivityAt = Date.now();
      const errMsg = error?.message || String(error);
      if (isConfirmedTelegramTokenRejected(error)) {
        console.error('[Bot Error] Bot Token confirmed invalid or revoked by Telegram (401). Stopping polling.');
        if (bot && typeof bot.stopPolling === 'function') {
          (bot as any).stopPolling({ cancel: true }).catch(() => {});
        }
        isPolling = false;
        return;
      }

      consecutivePollingErrors++;
      const pObj = (bot as any)?._polling;
      if (pObj && pObj.options) {
        pObj.options.interval = Math.min(8000, 500 * Math.pow(2, Math.min(4, consecutivePollingErrors - 1)));
      }

      if (errMsg.includes('409') || errMsg.includes('Conflict')) {
        const now = Date.now();
        if (now - lastTransientLogTime > 60000) {
          lastTransientLogTime = now;
          console.warn('[Bot Warning] Telegram 409 Conflict: Another bot process is running with this token. Retrying with backoff...');
        }
        return;
      }

      const isTransient = errMsg.includes('502') || errMsg.includes('504') || errMsg.includes('ESOCKETTIMEDOUT') || errMsg.includes('ECONNRESET') || errMsg.includes('ETIMEDOUT') || errMsg.includes('EAI_AGAIN');
      const now = Date.now();
      if (isTransient) {
        if (now - lastTransientLogTime > 60000) { // Log once per minute max
          lastTransientLogTime = now;
          console.warn('[Bot Info] Telegram temporary network/gateway delay (502/Timeout). Auto-reconnecting with backoff...');
        }
        return;
      }
      if (now - lastTransientLogTime > 30000) {
        lastTransientLogTime = now;
        console.error('[Bot Error] Polling error:', errMsg);
      }
    });

    bot.on('error', (error: any) => {
      console.error('[Bot Error] General error:', error.message || error);
    });

    // Polling Watchdog + Cache Pruner (every 45s) — prevents bot from ever going permanently "to sleep" without spawning duplicate loops
    let watchdogRestarting = false;
    let lastWatchdogRecoveryAt = Date.now();
    activeIntervals.push(setInterval(async () => {
      pruneBotMemoryCaches();
      if (!bot || !isPolling || watchdogRestarting || currentGen !== botGeneration) return;
      try {
        const pObj = (bot as any)._polling;
        const now = Date.now();
        const pollingActive = typeof (bot as any).isPolling === 'function' ? (bot as any).isPolling() : Boolean(pObj?._lastRequest);
        const lastUpdateTs = Math.max(lastPollingActivityAt, Number(pObj?._lastUpdate || 0));
        const idleMs = now - lastUpdateTs;

        // With 20s Telegram timeout + 45s socket timeout + up to 8s backoff, legitimate silence never exceeds 120s.
        // Enforce 90s minimum cooldown between recoveries and perform a clean full initBot() re-init to avoid duplicate polling loops.
        if (now - lastWatchdogRecoveryAt >= 90000 && (!pollingActive || (lastPollingAttemptAt > 0 && idleMs > 120000))) {
          watchdogRestarting = true;
          lastWatchdogRecoveryAt = now;
          console.warn(`[Bot Watchdog] Polling appears stalled (active=${pollingActive}, idle=${Math.round(idleMs / 1000)}s). Performing clean bot re-initialization...`);
          try {
            if (pObj) {
              pObj._abort = true;
              if (pObj._pollingTimeout) {
                clearTimeout(pObj._pollingTimeout);
                pObj._pollingTimeout = null;
              }
            }
            await initBot();
          } finally {
            watchdogRestarting = false;
          }
        }
      } catch (wErr: any) {
        watchdogRestarting = false;
        console.warn('[Bot Watchdog] Recovery note:', wErr?.message || wErr);
      }
    }, 45 * 1000));

    bot.setMyCommands([
      { command: '/start', description: 'منوی اصلی' },
      { command: '/admin', description: 'مدیریت پنل' }
    ]).then(() => {
      console.log('[Bot] Commands menu registered successfully on Telegram.');
    }).catch(err => {
      console.error("[Bot Error] Failed to set Bot commands menu (Check token):", err.message || err);
    });

    // Self-healing migration: Ensure all existing purchases have unique subId populated and clean subUrls
    try {
      const dbState = db.getState();
      for (const u of (dbState.users || [])) {
        let uModified = false;
        for (const p of (u.purchases || [])) {
          if (!p.subId) {
            const extracted = rebecca.extractSubToken(p.subUrl) || 
                              rebecca.extractSubToken(p.sanaeiSubUrl) || 
                              rebecca.extractSubToken(p.rebeccaSubUrl);
            if (extracted) {
              p.subId = extracted;
              uModified = true;
            }
          }
          if (p.subUrl && p.subUrl.includes('/sub/sub/')) {
            p.subUrl = p.subUrl.replace(/\/sub\/sub\//g, '/sub/');
            uModified = true;
          }
          if (p.sanaeiSubUrl && p.sanaeiSubUrl.includes('/sub/sub/')) {
            p.sanaeiSubUrl = p.sanaeiSubUrl.replace(/\/sub\/sub\//g, '/sub/');
            uModified = true;
          }
          if (p.rebeccaSubUrl && p.rebeccaSubUrl.includes('/sub/sub/')) {
            p.rebeccaSubUrl = p.rebeccaSubUrl.replace(/\/sub\/sub\//g, '/sub/');
            uModified = true;
          }

          const sanaeiBase = (dbState.panel?.subUrlBase || '').trim();
          if (sanaeiBase && !sanaeiBase.includes('/sub')) {
            const cleanBase = sanaeiBase.replace(/\/+$/, '');
            if (p.subUrl && p.subUrl.startsWith(`${cleanBase}/sub/`)) {
              p.subUrl = p.subUrl.replace(`${cleanBase}/sub/`, `${cleanBase}/`);
              uModified = true;
            }
            if (p.sanaeiSubUrl && p.sanaeiSubUrl.startsWith(`${cleanBase}/sub/`)) {
              p.sanaeiSubUrl = p.sanaeiSubUrl.replace(`${cleanBase}/sub/`, `${cleanBase}/`);
              uModified = true;
            }
          }

          const rebeccaBase = (dbState.rebeccaPanel?.subUrlBase || '').trim();
          if (rebeccaBase && !rebeccaBase.includes('/sub')) {
            const cleanBase = rebeccaBase.replace(/\/+$/, '');
            if (p.subUrl && p.subUrl.startsWith(`${cleanBase}/sub/`)) {
              p.subUrl = p.subUrl.replace(`${cleanBase}/sub/`, `${cleanBase}/`);
              uModified = true;
            }
            if (p.rebeccaSubUrl && p.rebeccaSubUrl.startsWith(`${cleanBase}/sub/`)) {
              p.rebeccaSubUrl = p.rebeccaSubUrl.replace(`${cleanBase}/sub/`, `${cleanBase}/`);
              uModified = true;
            }
          }
        }
        if (uModified) {
          db.saveUser(u);
        }
      }
    } catch (e: any) {
      console.error('[Bot Init Migration Error]', e.message);
    }
  } catch (err: any) {
    console.error('[Bot Error] Exception thrown during Bot creation:', err.message || err);
  }

  async function executePurchase(chatId: number, product: any, couponCode?: string, customName?: string) {
    if (purchaseLocks.has(chatId)) {
      bot!.sendMessage(chatId, '⏳ در حال پردازش درخواست خرید قبلی شما، لطفا صبر کنید...');
      return;
    }
    purchaseLocks.add(chatId);
    try {
      await _executePurchaseInternal(chatId, product, couponCode, customName);
    } finally {
      purchaseLocks.delete(chatId);
    }
  }

  async function _executePurchaseInternal(chatId: number, product: any, couponCode?: string, customName?: string) {
    const user = db.getUser(chatId);
    if (!user) return;
    const state = db.getState();

    let finalPrice = product.price;
    let baseDiscount = 0;
    
    // Process Coupon if provided
    let appliedCoupon: any = null;
    if (couponCode) {
      const couponsList = state.coupons || [];
      const matchCoupon = couponsList.find((c: any) => c.code === couponCode && !c.giftAmount);
      if (matchCoupon) {
        // Validate coupon again
        let isValid = true;
        if (matchCoupon.expirationDate && new Date(matchCoupon.expirationDate) < new Date()) {
          isValid = false; // Expired
        }
        if (matchCoupon.maxUsage && matchCoupon.usedCount !== undefined && matchCoupon.usedCount >= matchCoupon.maxUsage) {
          isValid = false; // Max total usage reached
        }
        if (matchCoupon.maxUsagePerUser && matchCoupon.usedBy) {
          const userUsage = matchCoupon.usedBy[String(chatId)] || 0;
          if (userUsage >= matchCoupon.maxUsagePerUser) {
            isValid = false; // Max per-user usage reached
          }
        }
        if (isValid) {
          baseDiscount = matchCoupon.discountPercent;
          appliedCoupon = matchCoupon;
        } else {
          bot!.sendMessage(chatId, `❌ متاسفانه کد تخفیف *${couponCode}* منقضی شده یا ظرفیت آن تکمیل شده است و در این خرید اعمال نشد.`, { parse_mode: 'Markdown' });
        }
      }
    }
    
    let sellerDiscount = 0;
    if (user.isSeller) {
      if (user.sellerDiscounts && user.sellerDiscounts.length > 0) {
        // Find best specific discount
        const bestSpecific = user.sellerDiscounts
          .filter(d => 
            (d.type === 'product' && d.targetId === product.id) ||
            (d.type === 'category' && d.targetId === product.categoryId) ||
            (d.type === 'global')
          )
          .sort((a, b) => b.percent - a.percent)[0];
          
        if (bestSpecific) {
          sellerDiscount = bestSpecific.percent;
        }
      } else if (user.sellerDiscount) {
        sellerDiscount = user.sellerDiscount; // legacy global
      }
    }
    
    // Choose the maximum between coupon discount and seller discount
    const effectiveDiscount = Math.max(baseDiscount, sellerDiscount);

    if (effectiveDiscount > 0) {
      finalPrice = Math.max(0, Math.round(product.price * (1 - effectiveDiscount / 100)));
    }

    if (user.isSeller) {
      if (!isSellerUnlimitedLimit(user)) {
        const currentDebt = user.debt || 0;
        const limit = user.debtLimit !== undefined && user.debtLimit > 0 ? user.debtLimit : 1000000;
        if (currentDebt + finalPrice > limit) {
          bot!.sendMessage(chatId, `❌ خطا در خرید: سقف اعتبار شما کافی نیست!\n\nبدهی فعلی شما: ${currentDebt.toLocaleString()} تومان\nهزینه این خرید: ${finalPrice.toLocaleString()} تومان\nسقف اعتبار مجاز: ${limit.toLocaleString()} تومان\n\nجهت آزاد کردن سقف خرید لطفا با ادمین تسویه کنید.`);
          return;
        }
      }
    } else {
      if (user.balance < finalPrice) {
        const diff = finalPrice - user.balance;
        userSession.set(chatId, {
          action: 'payment_awaiting_deposit_choice',
          pendingPurchase: {
            productId: product.id,
            couponCode,
            customName
          }
        });
        bot!.sendMessage(chatId, `❌ موجودی کافی نیست!\n\nقیمت سرویس: ${finalPrice.toLocaleString()} تومان\nموجودی شما: ${user.balance.toLocaleString()} تومان\nمبلغ کسری: ${diff.toLocaleString()} تومان\n\nجهت جبران کسری و ادامه خرید می‌توانید از دکمه زیر استفاده کنید:`, {
          reply_markup: {
            inline_keyboard: [
              [{ text: '💳 شارژ سریع مبلغ کسری', callback_data: `deposit_exact_${diff}`, style: 'success' }],
              [{ text: '💳 شارژ مبلغ دلخواه (سایر روش‌ها)', callback_data: 'user_deposit_flow', style: 'primary' }]
            ]
          }
        });
        return;
      }
    }

    bot!.sendMessage(chatId, `⏳ در حال خرید ${product.name} و ساخت کانفیگ...`);
    
    try {
      const isPAYG = !!product.isPayAsYouGo;
      const volGb = isPAYG ? 0 : (product.volumeGb !== undefined ? Number(product.volumeGb) : 0);
      const durDays = isPAYG ? 0 : (product.durationDays !== undefined ? Number(product.durationDays) : 0);

      const cleanCustomName = customName ? sanitizeCustomConfigName(customName) : undefined;

      const clientResult = await multiPanel.createClientConfig({
        user,
        product,
        customName: cleanCustomName
      });

      const clientEmail = clientResult.clientEmail;
      
      if (user.isSeller) {
        if (!isPAYG) {
          user.debt = (user.debt || 0) + finalPrice;
          user.debtVolume = (user.debtVolume || 0) + Number(product.volumeGb || 0);
          user.totalSales = (user.totalSales || 0) + finalPrice;
        }
      } else {
        if (!isPAYG) {
          user.balance -= finalPrice;
        }
      }
      
      // Save purchase record
      const newPurchase: any = {
        id: clientEmail, // use the email as id to trace back to client accurately
        name: product.name,
        price: isPAYG ? 0 : finalPrice,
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
        createdAt: new Date().toISOString(),
        originalPrice: isPAYG ? 0 : product.price,
        discountPercent: effectiveDiscount,
        discountAmount: isPAYG ? 0 : (product.price - finalPrice)
      };

      if (isPAYG) {
        newPurchase.isPayAsYouGo = true;
        newPurchase.originalPricePerGb = product.price;
        newPurchase.pricePerGb = effectiveDiscount > 0 ? Math.max(0, Math.round(product.price * (1 - effectiveDiscount / 100))) : product.price;
        newPurchase.lastUsedBytes = 0;
        newPurchase.baseSettledBytes = 0;
      }

      user.purchases = user.purchases || [];
      user.purchases.push(newPurchase);

      recordUserTransaction(user, {
        type: 'purchase',
        amount: isPAYG ? 0 : finalPrice,
        direction: 'debit',
        description: isPAYG ? `سرویس مصرف آزاد PAYG (${newPurchase.name})` : `خرید ${newPurchase.name} (${volGb} GB / ${durDays} روز)`,
        configName: newPurchase.name,
        volumeGb: volGb,
        balanceAfter: user.balance,
        debtAfter: user.debt,
        createdAt: newPurchase.createdAt
      });

      db.saveUser(user);

      // Increment coupon usages if one was applied
      if (appliedCoupon) {
        appliedCoupon.usedCount = (appliedCoupon.usedCount || 0) + 1;
        appliedCoupon.usedBy = appliedCoupon.usedBy || {};
        appliedCoupon.usedBy[String(chatId)] = (appliedCoupon.usedBy[String(chatId)] || 0) + 1;
        
        // update coupons list
        const couponsList = state.coupons || [];
        const index = couponsList.findIndex((c: any) => c.code === appliedCoupon.code);
        if (index > -1) {
          couponsList[index] = appliedCoupon;
          db.updateState({ coupons: couponsList });
        }
      }

      let finalMsg = `✅ <b>خرید با موفقیت انجام شد!</b>\n\n📦 <b>سرویس:</b> ${product.name}\n`;
      if (isPAYG) {
        finalMsg += `⚡ <b>نوع سرویس:</b> مصرف آزاد (PAYG - پرداخت بر اساس مصرف)\n` +
                    `💰 <b>نرخ هر گیگابایت:</b> ${newPurchase.pricePerGb.toLocaleString()} تومان` +
                    (effectiveDiscount > 0 ? ` (با ${effectiveDiscount}٪ تخفیف اختصاصی همکار)\n\n` : `\n\n`);
      } else if (effectiveDiscount > 0) {
        finalMsg += `💵 <b>قیمت اصلی:</b> ${product.price.toLocaleString()} تومان\n` +
                    `🏷️ <b>تخفیف اعمال شده:</b> ${effectiveDiscount}٪ (${(product.price - finalPrice).toLocaleString()} تومان)\n` +
                    `💰 <b>قیمت نهایی پرداخت شده:</b> ${finalPrice.toLocaleString()} تومان\n\n`;
      } else {
        finalMsg += `💰 <b>قیمت پرداختی:</b> ${finalPrice.toLocaleString()} تومان\n\n`;
      }

      if (user.isSeller) {
         finalMsg += `📉 <b>بدهی جدید شما:</b> ${(user.debt || 0).toLocaleString()} تومان\n\n`;
      } else {
         finalMsg += `💰 <b>موجودی جدید:</b> ${user.balance.toLocaleString()} تومان\n\n`;
      }
      bot!.sendMessage(chatId, finalMsg, { parse_mode: 'HTML' });
      await sendServiceInfo(chatId, newPurchase);
    } catch (err: any) {
      bot!.sendMessage(chatId, `❌ ساخت کانفیگ شکست خورد: ${err.message}`);
    }
  }

  const getDailyReportText = (): string => {
    const state = db.getState();
    const { startMs, endMs, todayFa } = getTehranShamsiDayRange();
    
    const totalUsers = state.users.length;
    const newUsersToday = state.users.filter(u => {
      if (!u.registeredAt) return false;
      const regTime = new Date(u.registeredAt).getTime();
      return regTime >= startMs && regTime <= endMs;
    }).length;

    let totalSalesTodayCount = 0;
    let totalSalesTodayAmount = 0;
    let totalSalesTodayGb = 0;
    let sellerSalesTodayCount = 0;
    let sellerSalesTodayAmount = 0;
    let regularSalesTodayCount = 0;
    let regularSalesTodayAmount = 0;

    let todaySalesList: string[] = [];

    state.users.forEach(u => {
      if (!u.purchases) return;
      u.purchases.forEach(p => {
        if (!p.createdAt || p.isDeleted) return;
        const purchaseTime = new Date(p.createdAt).getTime();
        if (purchaseTime >= startMs && purchaseTime <= endMs) {
          totalSalesTodayCount++;
          const price = p.price || 0;
          const vol = p.volumeGb || 0;
          totalSalesTodayAmount += price;
          totalSalesTodayGb += vol;

          const buyerName = u.nickname || (u.username ? '@' + u.username : `کاربر ${u.chatId}`);
          const pName = p.name || 'سرویس';
          const pTime = new Date(p.createdAt).toLocaleTimeString('fa-IR', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit' });
          todaySalesList.push(`▫️ <b>${escapeHtml(pName)}</b> (${vol} GB | ${price.toLocaleString()} ت) - ${escapeHtml(buyerName)} [${pTime}]`);

          if (u.isSeller) {
            sellerSalesTodayCount++;
            sellerSalesTodayAmount += price;
          } else {
            regularSalesTodayCount++;
            regularSalesTodayAmount += price;
          }
        }
      });
    });

    let msg = `📊 <b>گزارش جامع فروش و کاربران سیستم (۲۴ ساعت شبانه‌روز شمسی)</b>\n\n` +
           `📆 <b>تاریخ امروز شمسی:</b> <code>${todayFa}</code> (از ساعت ۰۰:۰۰ تا ۲۳:۵۹ به وقت تهران)\n\n` +
           `👥 <b>آمار کاربران:</b>\n` +
           `• کل کاربران ثبت‌نامی: <b>${totalUsers.toLocaleString()}</b> کاربر\n` +
           `• کاربران جدید امروز شمسی: <b>${newUsersToday.toLocaleString()}</b> کاربر جدید\n\n` +
           `💰 <b>آمار و ارقام مالی امروز شمسی:</b>\n` +
           `• کل فروش امروز (بدهکار کل): <b>${totalSalesTodayAmount.toLocaleString()}</b> تومان\n` +
           `• تعداد کل کانفیگ‌های فروخته شده: <b>${totalSalesTodayCount}</b> عدد\n` +
           `• مجموع حجم واگذار شده امروز: <b>${totalSalesTodayGb.toFixed(2)}</b> گیگابایت\n` +
           `• سهم فروش به همکاران: <b>${sellerSalesTodayAmount.toLocaleString()}</b> تومان (${sellerSalesTodayCount} عدد)\n` +
           `• سهم فروش به مشتریان عادی: <b>${regularSalesTodayAmount.toLocaleString()}</b> تومان (${regularSalesTodayCount} عدد)\n\n`;

    if (todaySalesList.length > 0) {
      msg += `📋 <b>ریز کانفیگ‌های فروخته شده امروز:</b>\n` +
             todaySalesList.slice(0, 15).join('\n') +
             (todaySalesList.length > 15 ? `\n<i>... و ${todaySalesList.length - 15} مورد دیگر</i>\n\n` : '\n\n');
    }

    const nowTimeTehran = new Date().toLocaleTimeString('fa-IR', { timeZone: 'Asia/Tehran' });
    msg += `📅 زمان ثبت گزارش: <code>${todayFa}</code> ساعت <code>${nowTimeTehran}</code> (به وقت تهران)`;
    return msg;
  };

  async function sendUserDetailedReport(
    chatId: number,
    targetChatId: number,
    viewMode: 'overview' | 'daily' | 'monthly' | 'statement' = 'daily',
    isAdminContext: boolean = false,
    editMessageId?: number
  ) {
    const targetUser = db.getUser(targetChatId);
    if (!targetUser) {
      if (editMessageId) {
        await bot!.editMessageText('❌ کاربر مورد نظر در سیستم یافت نشد.', { chat_id: chatId, message_id: editMessageId }).catch(() => {});
      } else {
        bot!.sendMessage(chatId, '❌ کاربر مورد نظر در سیستم یافت نشد.');
      }
      return;
    }

    let loadingMsgId = editMessageId;
    if (!loadingMsgId) {
      try {
        const lm = await bot!.sendMessage(chatId, '⏳ در حال محاسبه تراز حسابداری و آماده‌سازی صورتحساب...');
        loadingMsgId = lm.message_id;
      } catch (e) {}
    }

    try {
      // Safe non-blocking fetch of live panel data across ALL panels
      let allClientsArray: any[] = [];
      try {
        allClientsArray = await Promise.race([
          multiPanel.getAllClientsWithTraffic(),
          new Promise<any[]>((resolve) => setTimeout(() => resolve([]), 3500))
        ]).catch(() => [] as any[]);
      } catch (e) {
        allClientsArray = [];
      }

      const purchases = (targetUser.purchases || []).filter((p: any) => !p.isDeleted || p.isCancelled);
      let userChanged = false;

      // Auto-credit positive balance towards seller debt if seller
      if (targetUser.isSeller && (targetUser.balance || 0) > 0) {
        const creditBal = targetUser.balance || 0;
        targetUser.totalPayments = (targetUser.totalPayments || 0) + creditBal;
        targetUser.debt = Math.max(0, (targetUser.debt || 0) - creditBal);
        targetUser.balance = 0;
        userChanged = true;
      }

      // Calculations across all purchases
      let totalAllocatedGb = 0;
      let totalUsedBytes = 0;
      let totalOriginalPrice = 0;
      let totalFinalPrice = 0;
      let totalDiscounts = 0;
      let newlyBilledPaygDelta = 0;
      let paygDetailsList: string[] = [];

      // Time filters
      const now = Date.now();
      const { startMs: todayStartMs, endMs: todayEndMs, todayFa } = getTehranShamsiDayRange();
      const MS_PER_MONTH = 30 * 24 * 60 * 60 * 1000;

      interface EnrichedPurchase {
        raw: any;
        orig: number;
        fin: number;
        discount: number;
        volumeGb: number;
        isPAYG: boolean;
        dateStr: string;
        timeStr: string;
        isToday: boolean;
        isMonth: boolean;
        createdTime: number;
      }

      const enrichedPurchases: EnrichedPurchase[] = [];

      purchases.forEach((p: any) => {
        const isCancelled = !!p.isCancelled;
        const pVol = isCancelled ? (Number(p.cancellationUsedGb) || 0) : (p.volumeGb || 0);
        totalAllocatedGb += pVol;

        const agg = Array.isArray(allClientsArray) && allClientsArray.length > 0
          ? multiPanel.aggregatePurchaseTraffic(p, allClientsArray)
          : null;

        let currentUsed = 0;
        if (agg && agg.matchedClients.length > 0) {
          currentUsed = agg.totalUsed;
          totalUsedBytes += currentUsed;
        } else {
          currentUsed = (p.lastUsedBytes || 0);
          totalUsedBytes += currentUsed;
        }

        let orig = 0;
        let fin = 0;

        if (isCancelled) {
          orig = Number(p.cancellationCost) || 0;
          fin = orig;
        } else if (p.isPayAsYouGo) {
          const baseSettled = p.baseSettledBytes || 0;
          const prevLastUsed = p.lastUsedBytes || 0;
          const effectiveLastUsed = Math.max(baseSettled, prevLastUsed);

          const rawPricePerGb = p.originalPricePerGb || p.pricePerGb || 0;
          const discountPct = p.discountPercent !== undefined ? p.discountPercent : getSellerDiscountForProduct(targetUser, p);
          const discountedPricePerGb = Math.round(rawPricePerGb * (1 - discountPct / 100));

          if (currentUsed > effectiveLastUsed) {
            const deltaBytes = currentUsed - effectiveLastUsed;
            const deltaGb = deltaBytes / (1024 * 1024 * 1024);
            const deltaCost = Math.ceil(deltaGb * discountedPricePerGb);
            if (deltaCost > 0) {
              newlyBilledPaygDelta += deltaCost;
            }
          }
          if (currentUsed > prevLastUsed) {
            p.lastUsedBytes = currentUsed;
            userChanged = true;
          }

          const effectiveBase = (currentUsed < baseSettled) ? 0 : baseSettled;
          const billableBytes = Math.max(0, currentUsed - effectiveBase);
          const billableGb = billableBytes / (1024 * 1024 * 1024);
          const settledGb = effectiveBase / (1024 * 1024 * 1024);

          const settledOrig = Math.ceil(settledGb * rawPricePerGb);
          const settledFin = Math.ceil(settledGb * discountedPricePerGb);

          const currentOrig = Math.ceil(billableGb * rawPricePerGb);
          const currentFin = Math.ceil(billableGb * discountedPricePerGb);

          orig = settledOrig + currentOrig;
          fin = settledFin + currentFin;

          const configName = p.name || p.id || 'سرویس مصرف آزاد';
          paygDetailsList.push(`▫️ <b>${escapeHtml(configName)}</b>:\n   کل مصرف: ${((currentUsed)/(1024*1024*1024)).toFixed(2)} GB | تسویه شده: ${(settledGb).toFixed(2)} GB | مصرف دوره جاری: <b>${(billableGb).toFixed(2)} GB</b> (<b>${currentFin.toLocaleString()}</b> ت)`);
        } else {
          if (currentUsed > (p.lastUsedBytes || 0)) {
            p.lastUsedBytes = currentUsed;
            userChanged = true;
          }
          orig = p.originalPrice !== undefined ? p.originalPrice : (p.price || 0);
          fin = p.price !== undefined ? p.price : 0;
          if (orig <= fin && p.discountPercent && p.discountPercent > 0) {
            orig = Math.round(fin / (1 - p.discountPercent / 100));
          }
        }

        if (orig < fin) orig = fin;

        totalOriginalPrice += orig;
        totalFinalPrice += fin;
        const discount = Math.max(0, orig - fin);
        totalDiscounts += discount;

        const pDate = p.createdAt ? new Date(p.createdAt) : new Date();
        const createdTime = isNaN(pDate.getTime()) ? Date.now() : pDate.getTime();
        const dateStr = pDate.toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran' });
        const timeStr = pDate.toLocaleTimeString('fa-IR', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit' });
        const isToday = createdTime >= todayStartMs && createdTime <= todayEndMs;
        const isMonth = (now - createdTime <= MS_PER_MONTH);

        enrichedPurchases.push({
          raw: p,
          orig,
          fin,
          discount,
          volumeGb: pVol,
          isPAYG: !!p.isPayAsYouGo,
          dateStr,
          timeStr,
          isToday,
          isMonth,
          createdTime
        });
      });

      // Sort chronological ascending first for journal ledger calculation, then reverse for display
      enrichedPurchases.sort((a, b) => a.createdTime - b.createdTime);

      if (targetUser.isSeller) {
        if (newlyBilledPaygDelta > 0) {
          targetUser.debt = Math.max(0, (targetUser.debt || 0) + newlyBilledPaygDelta);
          userChanged = true;
        }
        if (targetUser.totalSales !== totalFinalPrice) {
          targetUser.totalSales = totalFinalPrice;
          userChanged = true;
        }
        const currentDebtVal = Math.max(0, targetUser.debt || 0);
        const syncedPayments = Math.max(0, totalFinalPrice - currentDebtVal);
        if (targetUser.totalPayments !== syncedPayments) {
          targetUser.totalPayments = syncedPayments;
          userChanged = true;
        }
      }

      if (userChanged) {
        db.saveUser(targetUser);
      }

      const totalUsedGb = totalUsedBytes / (1024 * 1024 * 1024);
      const isUnlimited = isSellerUnlimitedLimit(targetUser);
      const limit = targetUser.debtLimit !== undefined && targetUser.debtLimit > 0 ? targetUser.debtLimit : 1000000;
      const debtVal = targetUser.debt || 0;
      const remains = isUnlimited ? null : Math.max(0, limit - debtVal);
      const limitStr = isUnlimited ? '<b>سقف آزاد (نامحدود)</b>' : `<b>${limit.toLocaleString()}</b> تومان`;
      const remainsStr = isUnlimited ? '<b>نامحدود (سقف آزاد)</b>' : `<b>${(remains || 0).toLocaleString()}</b> تومان`;

      const usernameStr = targetUser.username ? `@${escapeHtml(targetUser.username)}` : 'ندارد';
      const nicknameStr = targetUser.nickname || 'نامشخص';
      const userRole = targetUser.isSeller ? 'همکار فروشنده' : 'کاربر عادی';

      let reportText = '';

      // Build Chronological Accounting Ledger with Debit, Credit & Running Balance
      interface FullLedgerRow {
        id: string;
        dateStr: string;
        timeStr: string;
        timestamp: number;
        desc: string;
        debit: number;   // بدهکار (خرید، مصرف، هزینه)
        credit: number;  // بستانکار (واریزی، پرداخت، هدیه، تخفیف)
        isToday: boolean;
        isMonth: boolean;
        rawItem?: any;
      }

      const allLedgerRows: FullLedgerRow[] = [];

      // 1. Add all purchases as debit rows
      enrichedPurchases.forEach((ep) => {
        const p = ep.raw;
        const pName = p.name || 'کانفیگ';
        const pVol = ep.isPAYG ? 'PAYG' : `${ep.volumeGb}GB`;
        const pDuration = ep.isPAYG ? '' : `-${p.durationDays || 30}روز`;
        allLedgerRows.push({
          id: p.id || String(ep.createdTime),
          dateStr: ep.dateStr,
          timeStr: ep.timeStr,
          timestamp: ep.createdTime,
          desc: `خرید کانفیگ: ${pName} (${pVol}${pDuration})`,
          debit: ep.fin,
          credit: 0,
          isToday: ep.isToday,
          isMonth: ep.isMonth,
          rawItem: ep
        });
      });

      // 2. Add payments / transactions as credit/debit rows
      if (targetUser.transactions && targetUser.transactions.length > 0) {
        targetUser.transactions.forEach((tx) => {
          if (tx.type === 'purchase') return; // already in purchases
          const tDate = tx.createdAt ? new Date(tx.createdAt) : new Date();
          const tTime = isNaN(tDate.getTime()) ? Date.now() : tDate.getTime();
          const dStr = tDate.toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran' });
          const tmStr = tDate.toLocaleTimeString('fa-IR', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit' });
          const isT = tTime >= todayStartMs && tTime <= todayEndMs;
          const isM = (now - tTime <= MS_PER_MONTH);

          allLedgerRows.push({
            id: tx.id || String(tTime),
            dateStr: dStr,
            timeStr: tmStr,
            timestamp: tTime,
            desc: tx.description || (tx.direction === 'credit' ? 'واریز / شارژ حساب' : 'برداشت از حساب'),
            debit: tx.direction === 'debit' ? tx.amount : 0,
            credit: tx.direction === 'credit' ? tx.amount : 0,
            isToday: isT,
            isMonth: isM
          });
        });
      }

      // Sort ascending to calculate true running balance
      allLedgerRows.sort((a, b) => a.timestamp - b.timestamp);

      let runningBal = 0;
      const ledgerWithBalance = allLedgerRows.map((row, idx) => {
        runningBal = runningBal + row.debit - row.credit;
        return {
          ...row,
          rowNum: idx + 1,
          balanceAfter: runningBal
        };
      });

      // 1. DAILY SALES & ACCOUNTING REPORT (فروش امروز + ستون بدهکار، بستانکار و مانده)
      if (viewMode === 'daily') {
        const todayRows = ledgerWithBalance.filter(r => r.isToday);
        const todayPurchases = enrichedPurchases.filter(p => p.isToday);
        
        let todayVol = 0;
        let todayOrig = 0;
        let todayDebit = 0;
        let todayCredit = 0;
        let todayDisc = 0;

        todayPurchases.forEach(ep => {
          todayVol += ep.volumeGb;
          todayOrig += ep.orig;
          todayDebit += ep.fin;
          todayDisc += ep.discount;
        });

        todayRows.forEach(r => {
          if (!r.rawItem) {
            todayDebit += r.debit;
            todayCredit += r.credit;
          }
        });

        let tableText = '';
        if (todayRows.length === 0) {
          tableText = '<i>⚠️ امروز هیچ رویداد مالی، فروش یا واریزی برای این شخص ثبت نشده است.</i>\n\n';
        } else {
          tableText = `📋 <b>صورتحساب و کاردکس فروش امروز (${todayRows.length} ردیف):</b>\n\n`;
          
          // Display up to 12 rows
          const displayRows = [...todayRows].reverse().slice(0, 12);
          displayRows.forEach((r) => {
            const debStr = r.debit > 0 ? `🔴 بدهکار: <b>${r.debit.toLocaleString()}</b> ت` : '';
            const credStr = r.credit > 0 ? `🟢 بستانکار: <b>${r.credit.toLocaleString()}</b> ت` : '';
            const balStatus = r.balanceAfter > 0 ? `<b>${r.balanceAfter.toLocaleString()}</b> ت (بد)` : (r.balanceAfter < 0 ? `<b>${Math.abs(r.balanceAfter).toLocaleString()}</b> ت (بس)` : `<b>۰</b> (تسویه)`);

            tableText += `┌ <b>ردیف ${r.rowNum}</b> | <code>${r.timeStr}</code>\n` +
              `├ 📝 <b>شرح:</b> ${escapeHtml(r.desc)}\n` +
              `├ 💰 ${debStr || credStr}\n` +
              `└ ⚖️ <b>مانده پس از سند:</b> ${balStatus}\n` +
              `----------------------------------\n`;
          });

          if (todayRows.length > 12) {
            tableText += `<i>... و ${todayRows.length - 12} ردیف قدیمی‌تر امروز</i>\n\n`;
          }
        }

        reportText = `📅 <b>گزارش فروش روزانه و صورتحساب مالی (۲۴ ساعت شبانه‌روز شمسی)</b>\n` +
          `📆 <b>تاریخ امروز شمسی:</b> <code>${todayFa}</code> (از ساعت ۰۰:۰۰ تا ۲۳:۵۹:۵۹ به وقت تهران)\n` +
          `⏰ <b>ساعت ثبت گزارش:</b> <code>${new Date().toLocaleTimeString('fa-IR', { timeZone: 'Asia/Tehran' })}</code>\n\n` +
          `👤 <b>مشخصات شخص / طرف‌حساب:</b>\n` +
          `▫️ نام/نیک‌نیم: <b>${escapeHtml(nicknameStr)}</b>\n` +
          `▫️ یوزرنیم: <b>${usernameStr}</b> | شناسه: <code>${targetUser.chatId}</code>\n` +
          `▫️ نقش حساب: <b>${userRole}</b>\n\n` +
          `📊 <b>سرجمع تراز حسابداری امروز (${todayFa}):</b>\n` +
          `▫️ تعداد کانفیگ‌های فروخته شده: <b>${todayPurchases.length}</b> عدد\n` +
          `▫️ مجموع حجم واگذار شده امروز: <b>${todayVol.toFixed(2)}</b> گیگابایت\n` +
          `▫️ 🔴 <b>جمع بدهکار امروز (فروش‌ها):</b> <b>${todayDebit.toLocaleString()}</b> تومان\n` +
          (todayCredit > 0 ? `▫️ 🟢 <b>جمع بستانکار امروز (واریزی‌ها):</b> <b>${todayCredit.toLocaleString()}</b> تومان\n` : '') +
          (todayDisc > 0 ? `▫️ 🎁 <b>مجموع تخفیفات اعمال شده:</b> <b>${todayDisc.toLocaleString()}</b> تومان\n` : '') +
          `▫️ ⚖️ <b>مانده بدهی قطعی فعلی:</b> <b>${debtVal.toLocaleString()}</b> تومان\n` +
          (targetUser.isSeller ? `▫️ 💳 <b>اعتبار باقیمانده خرید:</b> ${remainsStr}\n` : '') +
          `\n━━━━━━━━━━━━━━━━━━━━━\n` +
          tableText;
      }

      // 2. MONTHLY REPORT (گزارش فروش ماهانه + ستون‌های حسابداری)
      else if (viewMode === 'monthly') {
        const monthRows = ledgerWithBalance.filter(r => r.isMonth);
        const monthPurchases = enrichedPurchases.filter(p => p.isMonth);
        
        let monthVol = 0;
        let monthOrig = 0;
        let monthDebit = 0;
        let monthCredit = 0;
        let monthDisc = 0;

        monthPurchases.forEach(ep => {
          monthVol += ep.volumeGb;
          monthOrig += ep.orig;
          monthDebit += ep.fin;
          monthDisc += ep.discount;
        });

        monthRows.forEach(r => {
          if (!r.rawItem) {
            monthDebit += r.debit;
            monthCredit += r.credit;
          }
        });

        let tableText = '';
        if (monthRows.length === 0) {
          tableText = '<i>⚠️ در ۳۰ روز اخیر هیچ فروش یا سند حسابداری ثبت نشده است.</i>\n\n';
        } else {
          tableText = `📋 <b>ریز اسناد مالی ۳۰ روز اخیر (${monthRows.length} مورد):</b>\n\n`;
          const displayRows = [...monthRows].reverse().slice(0, 12);
          displayRows.forEach(r => {
            const debStr = r.debit > 0 ? `🔴 بد: <b>${r.debit.toLocaleString()}</b> ت` : '';
            const credStr = r.credit > 0 ? `🟢 بس: <b>${r.credit.toLocaleString()}</b> ت` : '';
            const balStatus = r.balanceAfter > 0 ? `<b>${r.balanceAfter.toLocaleString()}</b> ت (بد)` : `<b>۰</b> (تسویه)`;

            tableText += `┌ <b>${r.rowNum}-</b> <code>${r.dateStr} ${r.timeStr}</code>\n` +
              `├ 📝 ${escapeHtml(r.desc)}\n` +
              `├ 💰 ${debStr || credStr}\n` +
              `└ ⚖️ مانده: ${balStatus}\n` +
              `----------------------------------\n`;
          });
          if (monthRows.length > 12) {
            tableText += `<i>... و ${monthRows.length - 12} سند دیگر این ماه</i>\n`;
          }
        }

        reportText = `🗓 <b>گزارش فروش و عملکرد ماهانه (۳۰ روز اخیر)</b>\n\n` +
          `👤 <b>مشخصات شخص:</b>\n` +
          `▫️ نام/نیک‌نیم: <b>${escapeHtml(nicknameStr)}</b>\n` +
          `▫️ یوزرنیم: <b>${usernameStr}</b> | شناسه: <code>${targetUser.chatId}</code>\n` +
          `▫️ نقش حساب: <b>${userRole}</b>\n\n` +
          `📊 <b>سرجمع کل عملکرد در ۳۰ روز اخیر:</b>\n` +
          `▫️ تعداد کل کانفیگ‌های فروخته شده: <b>${monthPurchases.length}</b> عدد\n` +
          `▫️ مجموع حجم واگذار شده: <b>${monthVol.toFixed(2)}</b> گیگابایت\n` +
          `▫️ 🔴 <b>مجموع گردش بدهکار (خریدها):</b> <b>${monthDebit.toLocaleString()}</b> تومان\n` +
          (monthCredit > 0 ? `▫️ 🟢 <b>مجموع گردش بستانکار (واریزی‌ها):</b> <b>${monthCredit.toLocaleString()}</b> تومان\n` : '') +
          `▫️ 🎁 <b>مجموع تخفیفات ماه:</b> <b>${monthDisc.toLocaleString()}</b> تومان\n` +
          `▫️ 💰 <b>مانده بدهی فعلی:</b> <b>${debtVal.toLocaleString()}</b> تومان\n` +
          `▫️ 💳 <b>سقف اعتبار مجاز:</b> ${limitStr}\n\n` +
          `━━━━━━━━━━━━━━━━━━━━━\n` +
          tableText;
      }

      // 3. OFFICIAL ACCOUNTING STATEMENT (صورتحساب رسمی حسابداری با ستون بدهکار، بستانکار و مانده دار)
      else if (viewMode === 'statement') {
        const totalPayments = targetUser.totalPayments || (targetUser.balance > 0 ? targetUser.balance : 0);
        let balanceStatus = '';
        if (targetUser.isSeller) {
          if (debtVal > 0) {
            balanceStatus = `🔴 <b>مانده بدهکار (بدهی به سیستم):</b> <b>${debtVal.toLocaleString()}</b> تومان`;
          } else if ((targetUser.balance || 0) > 0) {
            balanceStatus = `🟢 <b>مانده بستانکار (طلبکار از سیستم):</b> <b>${(targetUser.balance || 0).toLocaleString()}</b> تومان`;
          } else {
            balanceStatus = `⚪ <b>حساب کاملاً تراز و تسویه است (۰ تومان)</b>`;
          }
        } else {
          balanceStatus = `💰 <b>موجودی کیف پول:</b> <b>${(targetUser.balance || 0).toLocaleString()}</b> تومان`;
        }

        const displayLedger = [...ledgerWithBalance].reverse().slice(0, 12);

        let ledgerText = '';
        if (displayLedger.length === 0) {
          ledgerText = '<i>⚠️ هنوز هیچ سند یا تراکنش مالی برای این شخص ثبت نگردیده است.</i>\n';
        } else {
          ledgerText = `📑 <b>دفتر معین و کاردکس صورتحساب (ریز اسناد):</b>\n\n`;
          displayLedger.forEach(row => {
            const debStr = row.debit > 0 ? `🔴 بدهکار: <b>${row.debit.toLocaleString()}</b> تومان` : '';
            const credStr = row.credit > 0 ? `🟢 بستانکار: <b>${row.credit.toLocaleString()}</b> تومان` : '';
            const balLabel = row.balanceAfter > 0 ? `🔴 بدهکار: ${row.balanceAfter.toLocaleString()} ت` : (row.balanceAfter < 0 ? `🟢 بستانکار: ${Math.abs(row.balanceAfter).toLocaleString()} ت` : `⚪ تراز صفر`);

            ledgerText += `┌ <b>سند ${row.rowNum}</b> | <code>${row.dateStr} ${row.timeStr}</code>\n` +
              `├ 📝 <b>شرح:</b> ${escapeHtml(row.desc)}\n` +
              `├ 💰 ${debStr || credStr}\n` +
              `└ ⚖️ <b>مانده:</b> <b>${balLabel}</b>\n` +
              `----------------------------------\n`;
          });
          if (ledgerWithBalance.length > 12) {
            ledgerText += `<i>... و ${ledgerWithBalance.length - 12} سند قدیمی‌تر در دفتر کل</i>\n`;
          }
        }

        reportText = `🧾 <b>صورتحساب رسمی حسابداری و تراز مالی</b>\n` +
          `📅 تاریخ صدور: <code>${todayFa}</code> ساعت <code>${new Date().toLocaleTimeString('fa-IR')}</code>\n\n` +
          `👤 <b>طرف حساب (مشتری / همکار):</b>\n` +
          `▫️ نام/نیک‌نیم: <b>${escapeHtml(nicknameStr)}</b>\n` +
          `▫️ یوزرنیم: <b>${usernameStr}</b> | شناسه عددی: <code>${targetUser.chatId}</code>\n` +
          `▫️ نقش کاربری: <b>${userRole}</b>\n\n` +
          `⚖️ <b>خلاصه ترازنامه حسابداری (دو طرفه):</b>\n` +
          `▫️ 🔴 <b>مجموع گردش بدهکار (خرید و خدمات):</b> <b>${totalFinalPrice.toLocaleString()}</b> تومان\n` +
          `▫️ 🟢 <b>مجموع گردش بستانکار (دریافتی و واریزی):</b> <b>${totalPayments.toLocaleString()}</b> تومان\n` +
          `▫️ 🎁 <b>مجموع کل تخفیفات اعمال شده:</b> <b>${totalDiscounts.toLocaleString()}</b> تومان\n` +
          `▫️ ⚖️ ${balanceStatus}\n` +
          (targetUser.isSeller ? `▫️ 💳 سقف بدهی مجاز: ${limitStr}\n▫️ 🔋 اعتبار باقیمانده خرید: ${remainsStr}\n` : '') +
          `\n━━━━━━━━━━━━━━━━━━━━━\n` +
          ledgerText;
      }

      // 4. OVERVIEW REPORT
      else {
        reportText = `📊 <b>گزارش دقیق عملکرد و حساب همکار</b>\n\n` +
          `👤 <b>مشخصات همکار:</b>\n` +
          `▫️ نام/نیک‌نیم: <b>${escapeHtml(nicknameStr)}</b>\n` +
          `▫️ یوزرنیم تلگرام: <b>${usernameStr}</b>\n` +
          `▫️ شناسه تلگرام: <code>${targetUser.chatId}</code>\n\n` +
          `📈 <b>آمار فروش و ترافیک:</b>\n` +
          `▫️ تعداد کل کانفیگ‌های ثبت شده: <b>${purchases.length}</b> عدد\n` +
          `▫️ مجموع حجم فروخته شده (Allocated): <b>${totalAllocatedGb.toFixed(2)}</b> گیگابایت\n` +
          `▫️ مجموع مصرف واقعی کل (Real Usage): <b>${totalUsedGb.toFixed(2)}</b> گیگابایت\n\n` +
          `💰 <b>آمار مالی و تراز حساب (تومان):</b>\n` +
          `▫️ ارزش اصلی سرویس‌ها (بدون تخفیف): <b>${totalOriginalPrice.toLocaleString()}</b> تومان\n` +
          `▫️ جمع کل تخفیفات همکار: <b>${totalDiscounts.toLocaleString()}</b> تومان\n` +
          `▫️ 🔴 جمع کل بدهکار (فاکتورها با تخفیف): <b>${totalFinalPrice.toLocaleString()}</b> تومان\n` +
          `▫️ 🟢 جمع کل بستانکار (واریزی‌ها): <b>${(targetUser.totalPayments || 0).toLocaleString()}</b> تومان\n` +
          `▫️ ⚖️ بدهی قطعی و مانده تراز: <b>${debtVal.toLocaleString()}</b> تومان\n\n` +
          `💳 <b>وضعیت سقف اعتبار خرید:</b>\n` +
          `▫️ سقف بدهی مجاز: ${limitStr}\n` +
          `▫️ اعتبار خرید باقیمانده: ${remainsStr}\n\n` +
          (paygDetailsList.length > 0 ? `⚡ <b>وضعیت کانفیگ‌های مصرف آزاد (PAYG):</b>\n${paygDetailsList.join('\n\n')}\n\n` : '');
      }

      // Build Navigation Keyboard
      const inline_keyboard: any[] = [
        [
          { text: `${viewMode === 'daily' ? '🔘' : '📅'} فروش امروز (با ستون‌ها)`, callback_data: `user_rep_daily_${targetChatId}` },
          { text: `${viewMode === 'monthly' ? '🔘' : '🗓'} فروش ماهانه (۳۰ روز)`, callback_data: `user_rep_monthly_${targetChatId}` }
        ],
        [
          { text: `${viewMode === 'statement' ? '🔘' : '🧾'} صورتحساب حسابداری`, callback_data: `user_rep_statement_${targetChatId}` },
          { text: `${viewMode === 'overview' ? '🔘' : '📊'} خلاصه عملکرد`, callback_data: `user_rep_overview_${targetChatId}` }
        ]
      ];

      if (viewMode === 'daily') {
        inline_keyboard.push([
          { text: `📥 دانلود PDF فروش امروز (${todayFa})`, callback_data: `user_rep_pdf_${targetChatId}_${todayStartMs}_${todayEndMs}` },
          { text: '🔍 فیلتر بازه تاریخی شمسی', callback_data: `user_rep_filter_shamsi_${targetChatId}` }
        ]);
      } else if (viewMode === 'monthly') {
        inline_keyboard.push([
          { text: '📥 دانلود PDF ماهانه (۳۰ روز اخیر)', callback_data: `user_rep_pdf_${targetChatId}_${now - MS_PER_MONTH}_${now}` },
          { text: '🔍 فیلتر بازه تاریخی شمسی', callback_data: `user_rep_filter_shamsi_${targetChatId}` }
        ]);
      } else {
        inline_keyboard.push([
          { text: `📥 دانلود PDF صورتحساب امروز (${todayFa})`, callback_data: `user_rep_pdf_${targetChatId}_${todayStartMs}_${todayEndMs}` },
          { text: '📥 دانلود PDF ۳۰ روز اخیر', callback_data: `user_rep_pdf_${targetChatId}_${now - MS_PER_MONTH}_${now}` }
        ]);
        inline_keyboard.push([
          { text: '🔍 فیلتر بازه تاریخی شمسی و دانلود PDF', callback_data: `user_rep_filter_shamsi_${targetChatId}` },
          { text: '📑 دانلود PDF کل اسناد (از ابتدا)', callback_data: `user_rep_pdf_${targetChatId}_0_${now}` }
        ]);
      }

      inline_keyboard.push([
        { text: '🔄 به‌روزرسانی لحظه‌ای تراز', callback_data: `user_rep_${viewMode}_${targetChatId}` }
      ]);

      if (isAdminContext) {
        inline_keyboard.push([
          { text: '💵 تسویه حساب این همکار', callback_data: `admin_settle_specific_${targetUser.chatId}` },
          { text: '🔄 اصلاح و همگام‌سازی تراز', callback_data: `admin_recalc_seller_${targetUser.chatId}` }
        ]);
        if (paygDetailsList.length > 0) {
          inline_keyboard.push([
            { text: '⚡ تسویه مصرف لحظه‌ای تا حجم فعلی', callback_data: `admin_settle_payg_${targetUser.chatId}` }
          ]);
        }
        inline_keyboard.push([
          { text: isUnlimited ? '🔒 تبدیل به سقف محدود عددی' : '⚡ تبدیل به سقف آزاد (نامحدود)', callback_data: `toggle_unlimited_seller_${targetUser.chatId}` },
          { text: '⚙️ تنظیم سقف اعتبار عددی', callback_data: `set_seller_limit_${targetUser.chatId}` }
        ]);
        inline_keyboard.push([
          { text: '➕ ثبت واریزی / پرداخت همکار', callback_data: `add_bal_${targetUser.chatId}` },
          { text: '➖ کسر پرداختی', callback_data: `sub_bal_${targetUser.chatId}` }
        ]);
        inline_keyboard.push([
          { text: '🔙 بازگشت به لیست همکاران', callback_data: 'list_sellers_only' }
        ]);
      } else {
        inline_keyboard.push([{ text: '🔙 بازگشت به پنل همکار', callback_data: 'seller_panel_inline' }]);
      }

      // Truncate safely if too long for Telegram 4096 char limit
      if (reportText.length > 3900) {
        reportText = reportText.slice(0, 3850) + '\n\n<i>... [ادامه اقلام در سیستم ثبت است]</i>';
      }

      if (loadingMsgId) {
        await bot!.editMessageText(reportText, {
          chat_id: chatId,
          message_id: loadingMsgId,
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard }
        }).catch((e: any) => {
          // If Telegram says message is not modified, simply ignore
          if (e.message && e.message.includes('message is not modified')) {
            return;
          }
          // Fallback if edit fails (e.g. older message)
          bot!.sendMessage(chatId, reportText, { parse_mode: 'HTML', reply_markup: { inline_keyboard } }).catch(() => {});
        });
      } else {
        await bot!.sendMessage(chatId, reportText, {
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard }
        }).catch(() => {});
      }

    } catch (err: any) {
      console.error('Error in sendUserDetailedReport:', err);
      // If Telegram says "message is not modified", ignore
      if (err.message && err.message.includes('message is not modified')) {
        return;
      }
      if (loadingMsgId) {
        await bot!.editMessageText(`⚠️ گزارش با موفقیت همگام‌سازی شد. تراز بدون تغییر است.`, {
          chat_id: chatId,
          message_id: loadingMsgId
        }).catch(() => {});
      }
    }
  }

  function getJalaliMonthName(m: number): string {
    const months = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
    return months[Math.max(0, Math.min(11, m - 1))];
  }

  async function sendShamsiFilteredReport(
    chatId: number,
    targetChatId: number,
    startMs: number,
    endMs: number,
    rangeLabel: string
  ) {
    const targetUser = db.getUser(targetChatId);
    if (!targetUser) {
      bot!.sendMessage(chatId, '❌ کاربر مورد نظر در سیستم یافت نشد.');
      return;
    }

    const fullReport = getUserAccountingReport(targetUser, 'all');
    const filteredLedger = fullReport.ledgerRows.filter(row => {
      const t = new Date(row.rawDate).getTime();
      return t >= startMs && t <= endMs;
    });

    const rowsAsc = [...filteredLedger].sort((a, b) => new Date(a.rawDate).getTime() - new Date(b.rawDate).getTime());

    let rangeDebit = 0;
    let rangeCredit = 0;
    rowsAsc.forEach(r => {
      rangeDebit += (r.debit || 0);
      rangeCredit += (r.credit || 0);
    });

    const rangeBalance = rangeDebit - rangeCredit;
    const balanceStr = rangeBalance > 0 
      ? `🔴 بدهکار بازه: <b>${rangeBalance.toLocaleString()}</b> تومان` 
      : (rangeBalance < 0 ? `🟢 بستانکار بازه: <b>${Math.abs(rangeBalance).toLocaleString()}</b> تومان` : `⚪ تراز صفر بازه`);

    let ledgerText = '';
    if (rowsAsc.length === 0) {
      ledgerText = '<i>⚠️ در این بازه زمانی هیچ سند یا تراکنشی برای این حساب ثبت نشده است.</i>\n';
    } else {
      ledgerText = `📑 <b>اسناد مالی در بازه زمانی انتخاب شده (${rowsAsc.length} سند):</b>\n\n`;
      const displayRows = [...rowsAsc].reverse().slice(0, 15);
      displayRows.forEach(row => {
        const debStr = row.debit > 0 ? `🔴 بدهکار: <b>${row.debit.toLocaleString()}</b> تومان` : '';
        const credStr = row.credit > 0 ? `🟢 بستانکار: <b>${row.credit.toLocaleString()}</b> تومان` : '';
        ledgerText += `┌ <b>سند</b> | <code>${row.dateStr} ${row.timeStr}</code>\n` +
          `├ 📝 <b>شرح:</b> ${escapeHtml(row.description)}\n` +
          `└ 💰 ${debStr || credStr}\n` +
          `----------------------------------\n`;
      });

      if (rowsAsc.length > 15) {
        ledgerText += `<i>... و ${rowsAsc.length - 15} سند دیگر در این بازه (در فایل PDF کامل قابل دانلود است)</i>\n`;
      }
    }

    const uName = targetUser.nickname || (targetUser.username ? `@${targetUser.username}` : `کاربر ${targetUser.chatId}`);

    const msgText = `🧾 <b>صورتحساب مالی در بازه شمسی سفارشی</b>\n\n` +
      `👤 <b>طرف حساب:</b> <b>${escapeHtml(uName)}</b> (<code>${targetUser.chatId}</code>)\n` +
      `🗓 <b>بازه تاریخی شمسی:</b> <code>${rangeLabel}</code>\n\n` +
      `📊 <b>خلاصه تراز در این بازه:</b>\n` +
      `▫️ 🔴 <b>جمع بدهکار (خریدها):</b> <b>${rangeDebit.toLocaleString()}</b> تومان\n` +
      `▫️ 🟢 <b>جمع بستانکار (واریزی‌ها):</b> <b>${rangeCredit.toLocaleString()}</b> تومان\n` +
      `▫️ ⚖️ <b>تراز خالص این بازه:</b> ${balanceStr}\n\n` +
      `━━━━━━━━━━━━━━━━━━━━━\n` +
      ledgerText;

    const inline_keyboard = [
      [
        { text: `📥 دانلود PDF دقیق این بازه (${rangeLabel})`, callback_data: `user_rep_pdf_${targetChatId}_${startMs}_${endMs}` }
      ],
      [
        { text: '🔍 تغییر بازه تاریخی شمسی', callback_data: `user_rep_filter_shamsi_${targetChatId}` },
        { text: '🔙 بازگشت به صورتحساب کلی', callback_data: `user_rep_statement_${targetChatId}` }
      ]
    ];

    bot!.sendMessage(chatId, msgText, {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard } as any
    });
  }

  async function sendDetailedSellerReport(chatId: number, sellerChatId: number, isAdminContext: boolean = false) {
    await sendUserDetailedReport(chatId, sellerChatId, 'daily', isAdminContext);
  }

  const getPanelModeLabel = (mode?: string): string => {
    switch (mode) {
      case 'sanaei': return '🔵 فقط سنایی (X-UI)';
      case 'rebecca': return '🟣 فقط ربکا (Rebecca)';
      case 'mrocean': return '🌊 فقط مستر اوشن (MR OCEAN)';
      case 'panel4': return '🔸 فقط پنل ۴ (Panel 4)';
      case 'panel5': return '🛡️ فقط پاسارگاد (پنل ۵)';
      case 'panel6': return '🛡️ فقط پاسارگاد ۲ (پنل ۶)';
      case 'sanaei_rebecca':
      case 'both': return '🌐 سنایی + ربکا (دوگانه)';
      case 'sanaei_mrocean': return '🌐 سنایی + مستر اوشن';
      case 'rebecca_mrocean': return '🌐 ربکا + مستر اوشن';
      case 'sanaei_panel4': return '🌐 سنایی + پنل ۴';
      case 'sanaei_panel5': return '🌐 سنایی + پاسارگاد (پنل ۵)';
      case 'sanaei_panel6': return '🌐 سنایی + پاسارگاد ۲ (پنل ۶)';
      case 'rebecca_panel4': return '🌐 ربکا + پنل ۴';
      case 'rebecca_panel5': return '🌐 ربکا + پاسارگاد (پنل ۵)';
      case 'rebecca_panel6': return '🌐 ربکا + پاسارگاد ۲ (پنل ۶)';
      case 'mrocean_panel4': return '🌐 مستر اوشن + پنل ۴';
      case 'mrocean_panel5': return '🌐 مستر اوشن + پاسارگاد (پنل ۵)';
      case 'mrocean_panel6': return '🌐 مستر اوشن + پاسارگاد ۲ (پنل ۶)';
      case 'panel4_panel5': return '🌐 پنل ۴ + پاسارگاد (پنل ۵)';
      case 'panel4_panel6': return '🌐 پنل ۴ + پاسارگاد ۲ (پنل ۶)';
      case 'panel5_panel6': return '🌐 پاسارگاد + پاسارگاد ۲';
      case 'all': return '🚀 همه ۶ پنل همزمان (سنایی + ربکا + مستر اوشن + پنل ۴ + پاسارگاد + پاسارگاد ۲)';
      default:
        if (mode && String(mode).includes('panel6')) return '🛡️ پاسارگاد ۲ (پنل ۶) + ترکیبی';
        if (mode && String(mode).includes('panel5')) return '🛡️ پاسارگاد (پنل ۵) + ترکیبی';
        return '🔵 فقط سنایی (X-UI)';
    }
  };

  const sendPurchasesListPage = async (
    chatId: number,
    page: number = 0,
    isSellerSales: boolean = false,
    editMessageId?: number
  ) => {
    try {
      const userObj = db.getUser(chatId);
      if (!userObj) {
        await bot!.sendMessage(chatId, '❌ اطلاعات حساب کاربری شما یافت نشد. لطفاً دستور /start را ارسال نمایید.');
        return;
      }

      const rawList = Array.isArray(userObj.purchases) ? userObj.purchases : [];
      const activePurchases = rawList
        .filter((p: any) => p && !p.isDeleted)
        .slice()
        .sort((a: any, b: any) => {
          const ta = a?.createdAt ? new Date(a.createdAt).getTime() : 0;
          const tb = b?.createdAt ? new Date(b.createdAt).getTime() : 0;
          const safeA = Number.isFinite(ta) ? ta : 0;
          const safeB = Number.isFinite(tb) ? tb : 0;
          return safeB - safeA;
        });

      if (activePurchases.length === 0) {
        const emptyText = isSellerSales
          ? '📭 شما هنوز هیچ فروش یا کانفیگ فعالی ثبت نکرده‌اید.'
          : '❌ شما هنوز هیچ خرید یا سرویسی در ربات ثبت نکرده‌اید.';
        await bot!.sendMessage(chatId, emptyText, {
          reply_markup: {
            inline_keyboard: [
              [{ text: '🛒 خرید سرویس جدید', callback_data: 'back_to_main_menu' }]
            ]
          }
        }).catch(() => {});
        return;
      }

      const PAGE_SIZE = 6;
      const totalPages = Math.max(1, Math.ceil(activePurchases.length / PAGE_SIZE));
      const safePage = Math.max(0, Math.min(Number(page) || 0, totalPages - 1));
      const start = safePage * PAGE_SIZE;
      const slice = activePurchases.slice(start, start + PAGE_SIZE);

      const headerTitle = isSellerSales
        ? '📊 <b>لیست فروش‌ها و کانفیگ‌های همکار</b>'
        : '📋 <b>لیست خریدها و سرویس‌های من</b>';
      let msgText =
        `${headerTitle}\n` +
        `📦 تعداد کل: <b>${activePurchases.length}</b> سرویس | 📄 صفحه <b>${safePage + 1}</b> از <b>${totalPages}</b>\n\n`;

      const inlineKeyboard: any[][] = [];

      slice.forEach((p: any, idx: number) => {
        const num = start + idx + 1;
        const isCombo = isComboPurchase(p);
        const typeBadge = isCombo ? '⚡️ ترکیبی' : '🔹';
        const rawName = String(p.name || p.customName || `سرویس ${num}`);
        const shortName = rawName.length > 42 ? rawName.slice(0, 42) + '…' : rawName;
        const rawId = String(p.id || p.subId || num);
        const safeRef = rawId.length <= 44 ? rawId : rawId.slice(0, 44);
        const volText = p.isPayAsYouGo ? 'PAYG' : `${Number(p.volumeGb) || 0} GB`;
        const durText = p.isPayAsYouGo ? 'نامحدود' : `${Number(p.durationDays) || 0} روز`;

        let statusText = '🟢 فعال';
        if (p.isCancelled) statusText = '🚫 ابطال‌شده';
        else if (p.comboQuotaStopped) statusText = '⛔ متوقف (اتمام حجم ترکیبی)';
        else if (p.disabled) statusText = '🔴 غیرفعال';

        let dateStr = 'نامشخص';
        if (p.createdAt) {
          const d = new Date(p.createdAt);
          if (!isNaN(d.getTime())) {
            try {
              dateStr = d.toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran' });
            } catch {
              dateStr = d.toLocaleDateString('fa-IR');
            }
          }
        }

        msgText +=
          `<b>${num}.</b> ${typeBadge} <b>${escapeHtml(shortName)}</b>\n` +
          `├ 🆔 <code>${escapeHtml(rawId.length > 26 ? rawId.slice(0, 26) + '…' : rawId)}</code> | ${statusText}\n` +
          `└ 📊 ${volText} | ⏳ ${durText} | 📅 ${dateStr}\n\n`;

        const row: any[] = [
          { text: `🔍 جزئیات (${num})`, callback_data: `resend_link_${safeRef}`, style: 'primary' }
        ];
        if (!p.isPayAsYouGo && !p.isCancelled) {
          row.push({ text: `♻️ تمدید (${num})`, callback_data: `renew_service_${safeRef}`, style: 'success' });
        }
        inlineKeyboard.push(row);
      });

      if (totalPages > 1) {
        const prefix = isSellerSales ? 'seller_sales_page_' : 'user_purchases_page_';
        const navRow: any[] = [];
        if (safePage > 0) {
          navRow.push({ text: '◀️ صفحه قبل', callback_data: `${prefix}${safePage - 1}` });
        }
        navRow.push({ text: `صفحه ${safePage + 1} از ${totalPages}`, callback_data: `${prefix}${safePage}` });
        if (safePage < totalPages - 1) {
          navRow.push({ text: 'صفحه بعد ▶️', callback_data: `${prefix}${safePage + 1}` });
        }
        inlineKeyboard.push(navRow);
      }

      const sendOpts: any = {
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: { inline_keyboard: inlineKeyboard }
      };

      if (editMessageId) {
        try {
          await bot!.editMessageText(msgText, { chat_id: chatId, message_id: editMessageId, ...sendOpts });
          return;
        } catch {
          // Fall back to sending a fresh message if edit is rejected by Telegram
        }
      }

      await bot!.sendMessage(chatId, msgText, sendOpts);
    } catch (err: any) {
      console.error('[Bot] sendPurchasesListPage error:', err?.message || err);
      await bot!.sendMessage(chatId, '❌ خطا در نمایش لیست سرویس‌ها. لطفاً مجدداً تلاش کنید.').catch(() => {});
    }
  };

  const sendAdminMainMenu = (chatId: number) => {
    const state = db.getState();
    const currentMode = state.activePanelMode || 'sanaei';
    const modeLabel = getPanelModeLabel(currentMode);

    bot!.sendMessage(chatId, `🔧 <b>پنل مدیریت ربات</b>:\n\n🔘 <b>حالت فعال ساخت کانفیگ:</b> <b>${modeLabel}</b>\nجهت تغییر سرور فعال ساخت کاربر، از دکمه‌های زیر استفاده نمایید:`, {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            { text: `${currentMode === 'sanaei' ? '🔘' : '⚪️'} فقط سنایی`, callback_data: 'admin_set_mode_xui' },
            { text: `${currentMode === 'rebecca' ? '🔘' : '⚪️'} فقط ربکا`, callback_data: 'admin_set_mode_rebecca' },
            { text: `${currentMode === 'mrocean' ? '🔘' : '⚪️'} فقط مستر اوشن`, callback_data: 'admin_set_mode_mrocean' }
          ],
          [
            { text: `${currentMode === 'panel4' ? '🔘' : '⚪️'} فقط پنل ۴`, callback_data: 'admin_set_mode_panel4' },
            { text: `${currentMode === 'panel5' ? '🔘' : '⚪️'} فقط پاسارگاد (۵)`, callback_data: 'admin_set_mode_panel5' },
            { text: `${currentMode === 'panel6' ? '🔘' : '⚪️'} فقط پاسارگاد ۲ (۶)`, callback_data: 'admin_set_mode_panel6' }
          ],
          [
            { text: `${currentMode === 'sanaei_rebecca' || currentMode === 'both' ? '🔘' : '⚪️'} سنایی + ربکا`, callback_data: 'admin_set_mode_sanaei_rebecca' },
            { text: `${currentMode === 'sanaei_panel4' ? '🔘' : '⚪️'} سنایی + پنل ۴`, callback_data: 'admin_set_mode_sanaei_panel4' },
            { text: `${currentMode === 'sanaei_panel5' ? '🔘' : '⚪️'} سنایی + پنل ۵`, callback_data: 'admin_set_mode_sanaei_panel5' }
          ],
          [
            { text: `${currentMode === 'sanaei_panel6' ? '🔘' : '⚪️'} سنایی + پاسارگاد ۲`, callback_data: 'admin_set_mode_sanaei_panel6' },
            { text: `${currentMode === 'all' ? '🔘' : '⚪️'} 🚀 همه ۶ پنل همزمان`, callback_data: 'admin_set_mode_all' }
          ],
          [
            { text: '🔵 تنظیمات سنایی (X-UI)', callback_data: 'admin_panel_menu' },
            { text: '🟣 تنظیمات ربکا (Rebecca)', callback_data: 'admin_rebecca_menu' }
          ],
          [
            { text: '🌊 تنظیمات مستر اوشن (MR OCEAN)', callback_data: 'admin_mrocean_menu' },
            { text: '🔸 تنظیمات پنل ۴ (Panel 4)', callback_data: 'admin_panel4_menu' }
          ],
          [
            { text: '🛡️ تنظیمات پاسارگاد (پنل ۵)', callback_data: 'admin_panel5_menu' },
            { text: '🛡️ تنظیمات پاسارگاد ۲ (پنل ۶)', callback_data: 'admin_panel6_menu' }
          ],
          [{ text: '🎁 هدیه/تست رایگان', callback_data: 'admin_test_menu' }, { text: '💳 شماره کارت پرداخت', callback_data: 'admin_card_menu' }],
          [{ text: '📦 مدیریت محصولات', callback_data: 'admin_products_menu' }, { text: '🎟 کدهای تخفیف', callback_data: 'admin_coupons_menu' }],
          [{ text: '👥 مدیریت جامع کاربران و همکاران', callback_data: 'admin_users_menu' }],
          [{ text: '🌐 آمار کاربران آنلاین پنل‌ها (۶ پنل)', callback_data: 'admin_online_users_all' }],
          [{ text: '📊 گزارش فروش و کاربران (امروز)', callback_data: 'admin_daily_report' }],
          [{ text: '📢 ارسال پیام همگانی', callback_data: 'admin_broadcast' }, { text: '📞 پشتیبانی', callback_data: 'admin_set_support_id' }],
          [{ text: '⚙️ تنظیمات بکاپ خودکار', callback_data: 'admin_auto_backup_menu' }],
          [{ text: '📥 تهیه فایل بکاپ', callback_data: 'admin_backup' }, { text: '📤 بازیابی بکاپ', callback_data: 'admin_restore_prompt' }]
        ]
      } as any
    });
  };

  const sendOnlineUsersMenu = async (chatId: number, targetPanel: 'all' | 'sanaei' | 'rebecca' | 'mrocean' | 'panel4' | 'panel5' | 'panel6' = 'all', editMessageId?: number) => {
    try {
      const waitMsg = editMessageId ? null : await bot!.sendMessage(chatId, '⏳ در حال واکشی آمار زنده و وضعیت آنلاین کاربران از سرورها...');
      const targetMsgId = editMessageId || waitMsg?.message_id;

      const onlineStats = await multiPanel.getOnlineStats();

      let text = '';
      let inline_keyboard: any[] = [];

      if (targetPanel === 'all') {
        text = `🌐 <b>گزارش زنده کاربران آنلاین به تفکیک پنل‌ها</b>:\n\n` +
          `👥 <b>مجموع کل کاربران آنلاین:</b> <b>${onlineStats.totalOnline}</b> نفر (از کل ${onlineStats.totalAll} اکانت)\n\n` +
          `🔵 <b>پنل سنایی (X-UI):</b>\n` +
          `▫️ آنلاین: <b>${onlineStats.sanaei.onlineCount}</b> نفر\n` +
          `▫️ کل کلاینت‌ها: ${onlineStats.sanaei.totalClients} اکانت\n\n` +
          `🟣 <b>پنل ربکا (Rebecca):</b>\n` +
          `▫️ آنلاین: <b>${onlineStats.rebecca.onlineCount}</b> نفر\n` +
          `▫️ کل کاربران: ${onlineStats.rebecca.totalUsers} اکانت\n\n` +
          `🌊 <b>پنل مستر اوشن (MR OCEAN):</b>\n` +
          `▫️ آنلاین: <b>${onlineStats.mrocean.onlineCount}</b> نفر\n` +
          `▫️ کل کاربران: ${onlineStats.mrocean.totalUsers} اکانت\n\n` +
          `🔸 <b>پنل ۴ (Panel 4):</b>\n` +
          `▫️ آنلاین: <b>${onlineStats.panel4.onlineCount}</b> نفر\n` +
          `▫️ کل کاربران: ${onlineStats.panel4.totalUsers} اکانت\n\n` +
          `🛡️ <b>پنل ۵ (پاسارگاد / PasarGuard):</b>\n` +
          `▫️ آنلاین: <b>${onlineStats.panel5.onlineCount}</b> نفر\n` +
          `▫️ کل کاربران: ${onlineStats.panel5.totalUsers} اکانت\n\n` +
          `🛡️ <b>پنل ۶ (پاسارگاد ۲ / PasarGuard 2):</b>\n` +
          `▫️ آنلاین: <b>${onlineStats.panel6.onlineCount}</b> نفر\n` +
          `▫️ کل کاربران: ${onlineStats.panel6.totalUsers} اکانت\n\n` +
          `💡 <i>جهت مشاهده لیست نام و جزئیات افراد آنلاین در هر سرور، از دکمه‌های زیر استفاده فرمایید:</i>`;

        inline_keyboard = [
          [
            { text: `🔵 لیست آنلاین‌های سنایی (${onlineStats.sanaei.onlineCount} نفر)`, callback_data: 'admin_online_sanaei' }
          ],
          [
            { text: `🟣 لیست آنلاین‌های ربکا (${onlineStats.rebecca.onlineCount} نفر)`, callback_data: 'admin_online_rebecca' }
          ],
          [
            { text: `🌊 لیست آنلاین‌های مستر اوشن (${onlineStats.mrocean.onlineCount} نفر)`, callback_data: 'admin_online_mrocean' }
          ],
          [
            { text: `🔸 لیست آنلاین‌های پنل ۴ (${onlineStats.panel4.onlineCount} نفر)`, callback_data: 'admin_online_panel4' }
          ],
          [
            { text: `🛡️ لیست آنلاین‌های پاسارگاد (${onlineStats.panel5.onlineCount} نفر)`, callback_data: 'admin_online_panel5' }
          ],
          [
            { text: `🛡️ لیست آنلاین‌های پاسارگاد ۲ (${onlineStats.panel6.onlineCount} نفر)`, callback_data: 'admin_online_panel6' }
          ],
          [
            { text: '🔄 بروزرسانی زنده', callback_data: 'admin_online_users_all' },
            { text: '🔙 بازگشت به منوی ادمین', callback_data: 'admin_main' }
          ]
        ];
      } else if (targetPanel === 'sanaei') {
        const clients = onlineStats.sanaei.clients || [];
        text = `🔵 <b>لیست کاربران آنلاین در پنل سنایی (X-UI)</b>:\n\n` +
          `▫️ تعداد آنلاین فعلی: <b>${onlineStats.sanaei.onlineCount}</b> نفر\n` +
          `▫️ کل کلاینت‌های ثبت‌شده: <b>${onlineStats.sanaei.totalClients}</b> اکانت\n\n`;

        if (clients.length === 0) {
          text += `❌ در حال حاضر هیچ کاربری در پنل سنایی آنلاین نیست یا اتصالی ثبت نشده است.\n`;
        } else {
          clients.forEach((c, idx) => {
            const upGb = c.up ? (c.up / (1024 * 1024 * 1024)).toFixed(2) + ' GB' : '';
            const downGb = c.down ? (c.down / (1024 * 1024 * 1024)).toFixed(2) + ' GB' : '';
            const trafficInfo = (upGb || downGb) ? ` (مصرف: ${downGb || '0'} دان / ${upGb || '0'} آپ)` : '';
            const ipInfo = c.ip ? ` | IP: <code>${escapeHtml(c.ip)}</code>` : '';
            text += `<b>${idx + 1}-</b> 👤 <code>${escapeHtml(c.email)}</code>${trafficInfo}${ipInfo}\n`;
          });
        }

        inline_keyboard = [
          [
            { text: '🔄 بروزرسانی سنایی', callback_data: 'admin_online_sanaei' },
            { text: '🔙 بازگشت به آمار کل پنل‌ها', callback_data: 'admin_online_users_all' }
          ]
        ];
      } else if (targetPanel === 'rebecca') {
        const users = onlineStats.rebecca.users || [];
        text = `🟣 <b>لیست کاربران آنلاین در پنل ربکا (Rebecca)</b>:\n\n` +
          `▫️ تعداد آنلاین فعلی: <b>${onlineStats.rebecca.onlineCount}</b> نفر\n` +
          `▫️ کل کاربران ثبت‌شده: <b>${onlineStats.rebecca.totalUsers}</b> اکانت\n\n`;

        if (users.length === 0) {
          text += `❌ در حال حاضر هیچ کاربری در پنل ربکا آنلاین نیست.\n`;
        } else {
          users.forEach((u, idx) => {
            text += `<b>${idx + 1}-</b> 👤 <code>${escapeHtml(u.username)}</code>\n` +
              `   📊 مصرف: <b>${u.usedTrafficGb} GB</b> از ${u.dataLimitGb > 0 ? u.dataLimitGb + ' GB' : 'نامحدود'}\n` +
              `   ⏱ آخرین اتصال: ${escapeHtml(u.lastOnline || 'فعال')}\n\n`;
          });
        }

        inline_keyboard = [
          [
            { text: '🔄 بروزرسانی ربکا', callback_data: 'admin_online_rebecca' },
            { text: '🔙 بازگشت به آمار کل پنل‌ها', callback_data: 'admin_online_users_all' }
          ]
        ];
      } else if (targetPanel === 'mrocean') {
        const users = onlineStats.mrocean.users || [];
        text = `🌊 <b>لیست کاربران آنلاین در پنل مستر اوشن (MR OCEAN)</b>:\n\n` +
          `▫️ تعداد آنلاین فعلی: <b>${onlineStats.mrocean.onlineCount}</b> نفر\n` +
          `▫️ کل کاربران ثبت‌شده: <b>${onlineStats.mrocean.totalUsers}</b> اکانت\n\n`;

        if (users.length === 0) {
          text += `❌ در حال حاضر هیچ کاربری در پنل مستر اوشن آنلاین نیست.\n`;
        } else {
          users.forEach((u, idx) => {
            text += `<b>${idx + 1}-</b> 👤 <code>${escapeHtml(u.username)}</code>\n` +
              `   📊 مصرف: <b>${u.usedTrafficGb} GB</b> از ${u.dataLimitGb > 0 ? u.dataLimitGb + ' GB' : 'نامحدود'}\n` +
              `   ⏱ وضعیت: <b>${escapeHtml(u.lastOnline || 'آنلاین')}</b>\n\n`;
          });
        }

        inline_keyboard = [
          [
            { text: '🔄 بروزرسانی مستر اوشن', callback_data: 'admin_online_mrocean' },
            { text: '🔙 بازگشت به آمار کل پنل‌ها', callback_data: 'admin_online_users_all' }
          ]
        ];
      } else if (targetPanel === 'panel4') {
        const users = onlineStats.panel4.users || [];
        text = `🔸 <b>لیست کاربران آنلاین در پنل ۴ (Panel 4)</b>:\n\n` +
          `▫️ تعداد آنلاین فعلی: <b>${onlineStats.panel4.onlineCount}</b> نفر\n` +
          `▫️ کل کاربران ثبت‌شده: <b>${onlineStats.panel4.totalUsers}</b> اکانت\n\n`;

        if (users.length === 0) {
          text += `❌ در حال حاضر هیچ کاربری در پنل ۴ آنلاین نیست یا اتصالی ثبت نشده است.\n`;
        } else {
          users.forEach((u: any, idx: number) => {
            const email = u.email || u.username || 'کاربر';
            const ipStr = u.ip ? ` | IP: <code>${escapeHtml(u.ip)}</code>` : '';
            const lastOnStr = u.lastOnline ? ` (آخرین اتصال: ${escapeHtml(u.lastOnline)})` : '';
            text += `<b>${idx + 1}-</b> 👤 <code>${escapeHtml(email)}</code>${ipStr}${lastOnStr}\n`;
          });
        }

        inline_keyboard = [
          [
            { text: '🔄 بروزرسانی پنل ۴', callback_data: 'admin_online_panel4' },
            { text: '🔙 بازگشت به آمار کل پنل‌ها', callback_data: 'admin_online_users_all' }
          ]
        ];
      } else if (targetPanel === 'panel5') {
        const users = onlineStats.panel5.users || [];
        text = `🛡️ <b>لیست کاربران آنلاین در پنل ۵ (پاسارگاد / PasarGuard)</b>:\n\n` +
          `▫️ تعداد آنلاین فعلی: <b>${onlineStats.panel5.onlineCount}</b> نفر\n` +
          `▫️ کل کاربران ثبت‌شده: <b>${onlineStats.panel5.totalUsers}</b> اکانت\n\n`;

        if (users.length === 0) {
          text += `❌ در حال حاضر هیچ کاربری در پنل ۵ آنلاین نیست یا اتصالی ثبت نشده است.\n`;
        } else {
          users.forEach((u: any, idx: number) => {
            const email = u.email || u.username || 'کاربر';
            const lastOnStr = u.lastOnline ? ` (آخرین اتصال: ${escapeHtml(u.lastOnline)})` : '';
            text += `<b>${idx + 1}-</b> 👤 <code>${escapeHtml(email)}</code>${lastOnStr}\n`;
          });
        }

        inline_keyboard = [
          [
            { text: '🔄 بروزرسانی پنل ۵', callback_data: 'admin_online_panel5' },
            { text: '🔙 بازگشت به آمار کل پنل‌ها', callback_data: 'admin_online_users_all' }
          ]
        ];
      } else if (targetPanel === 'panel6') {
        const users = onlineStats.panel6.users || [];
        text = `🛡️ <b>لیست کاربران آنلاین در پنل ۶ (پاسارگاد ۲ / PasarGuard 2)</b>:\n\n` +
          `▫️ تعداد آنلاین فعلی: <b>${onlineStats.panel6.onlineCount}</b> نفر\n` +
          `▫️ کل کاربران ثبت‌شده: <b>${onlineStats.panel6.totalUsers}</b> اکانت\n\n`;

        if (users.length === 0) {
          text += `❌ در حال حاضر هیچ کاربری در پنل ۶ آنلاین نیست یا اتصالی ثبت نشده است.\n`;
        } else {
          users.forEach((u: any, idx: number) => {
            const email = u.email || u.username || 'کاربر';
            const lastOnStr = u.lastOnline ? ` (آخرین اتصال: ${escapeHtml(u.lastOnline)})` : '';
            text += `<b>${idx + 1}-</b> 👤 <code>${escapeHtml(email)}</code>${lastOnStr}\n`;
          });
        }

        inline_keyboard = [
          [
            { text: '🔄 بروزرسانی پنل ۶', callback_data: 'admin_online_panel6' },
            { text: '🔙 بازگشت به آمار کل پنل‌ها', callback_data: 'admin_online_users_all' }
          ]
        ];
      }

      if (targetMsgId) {
        try {
          await bot!.editMessageText(text, {
            chat_id: chatId,
            message_id: targetMsgId,
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard }
          });
          return;
        } catch (editErr: any) {
          if (!editErr.message?.includes('message is not modified')) {
            await bot!.sendMessage(chatId, text, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
          }
        }
      } else {
        await bot!.sendMessage(chatId, text, { parse_mode: 'HTML', reply_markup: { inline_keyboard } });
      }
    } catch (e: any) {
      console.error('[sendOnlineUsersMenu Error]', e.message);
      bot!.sendMessage(chatId, `❌ خطا در واکشی وضعیت آنلاین: ${e.message}`);
    }
  };

  const sendCardSettingsMenu = (chatId: number) => {
    const s = db.getState();
    const msg = `💳 <b>تنظیمات کارت پرداخت بانکی (کارت به کارت)</b>:\n\n` +
      `💳 شماره کارت فعلی: <code>${escapeHtml(s.cardNumber || '❌ تنظیم نشده')}</code>\n` +
      `👤 نام دارنده حساب: <b>${escapeHtml(s.cardHolder || '❌ تنظیم نشده')}</b>\n\n` +
      `شما می‌توانید هر کدام از مشخصات کارت زیر را از طریق دکمه‌های زیر تغییر دهید:`;

    bot!.sendMessage(chatId, msg, {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: '💳 تغییر شماره کارت', callback_data: 'set_card_num' }, { text: '👤 تغییر نام دارنده حساب', callback_data: 'set_card_name' }],
          [{ text: '🔙 بازگشت به منوی ادمین', callback_data: 'admin_main' }]
        ]
      }
    });
  };

  const sendSanaeiConnectionMenu = (chatId: number) => {
    const state = db.getState();
    const panel = state.panel || {};
    const msg = `🖥 <b>اطلاعات اتصال به پنل سنایی (X-UI)</b>:\n\n` +
      `🔗 آدرس: <code>${escapeHtml(panel.url || '❌ تنظیم نشده')}</code>\n` +
      `👤 نام کاربری: <code>${escapeHtml(panel.username || '❌ تنظیم نشده')}</code>\n` +
      `🔑 رمز عبور: <code>${panel.password ? '******' : '❌ تنظیم نشده'}</code>\n` +
      `🔑 کلید API Key: <code>${panel.apiKey ? '✅ تنظیم شده (مخفی)' : '❌ تنظیم نشده'}</code>\n` +
      `🆔 اینباند (Inbound ID): <code>${escapeHtml(String(panel.inboundId || '❌ تنظیم نشده'))}</code>\n\n` +
      `برای تغییر هر مورد، دکمه مربوطه در زیر را فشرده و پیام جدید را ارسال کنید.`;

    bot!.sendMessage(chatId, msg, {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: '🔗 تغییر آدرس پنل', callback_data: 'set_p_url' }, { text: '👤 تغییر نام کاربری', callback_data: 'set_p_user' }],
          [{ text: '🔑 تغییر رمز عبور', callback_data: 'set_p_pass' }, { text: '🔑 تغییر کلید API Key', callback_data: 'set_p_apikey' }],
          [{ text: '🆔 تغییر ID اینباند', callback_data: 'set_p_inbound' }],
          [{ text: '🔄 دریافت لیست اینباندهای پنل', callback_data: 'admin_fetch_inbounds' }],
          [{ text: '🔙 بازگشت به منوی ادمین', callback_data: 'admin_main' }]
        ]
      }
    });
  };

  const sendRebeccaConnectionMenu = (chatId: number) => {
    const state = db.getState();
    const reb = state.rebeccaPanel || {};
    const serviceIdDisplay = reb.serviceId !== undefined ? String(reb.serviceId) : 'خودکار (اولین سرویس فعال)';
    const msg = `🟣 <b>اطلاعات اتصال به پنل ربکا (Rebecca)</b>:\n\n` +
      `🔗 آدرس: <code>${escapeHtml(reb.url || '❌ تنظیم نشده')}</code>\n` +
      `👤 نام کاربری: <code>${escapeHtml(reb.username || '❌ تنظیم نشده')}</code>\n` +
      `🔑 رمز عبور: <code>${reb.password ? '******' : '❌ تنظیم نشده'}</code>\n` +
      `🔑 کلید API Key: <code>${reb.apiKey ? '✅ تنظیم شده (مخفی)' : '❌ تنظیم نشده'}</code>\n` +
      `🌐 آدرس پایه ساب: <code>${escapeHtml(reb.subUrlBase || 'پیش‌فرض ربکا')}</code>\n` +
      `🏢 شناسه سرویس پیش‌فرض (Service ID): <code>${escapeHtml(serviceIdDisplay)}</code>\n\n` +
      `برای تغییر هر مورد، دکمه مربوطه در زیر را فشرده و پیام جدید را ارسال کنید.`;

    bot!.sendMessage(chatId, msg, {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: '🔗 تغییر آدرس ربکا', callback_data: 'set_reb_url' }, { text: '👤 نام کاربری ربکا', callback_data: 'set_reb_user' }],
          [{ text: '🔑 تغییر رمز عبور ربکا', callback_data: 'set_reb_pass' }, { text: '🔑 کلید API ربکا', callback_data: 'set_reb_apikey' }],
          [{ text: '🌐 تغییر دامنه ساب ربکا', callback_data: 'set_reb_suburl' }, { text: '🏢 تغییر شناسه سرویس', callback_data: 'set_reb_service' }],
          [{ text: '🏢 دریافت لیست سرویس‌ها', callback_data: 'admin_fetch_reb_services' }, { text: '🔄 تست آنلاین اتصال ربکا', callback_data: 'admin_test_rebecca' }],
          [{ text: '🔙 بازگشت به منوی ادمین', callback_data: 'admin_main' }]
        ]
      }
    });
  };

  const sendMrOceanConnectionMenu = (chatId: number) => {
    const state = db.getState();
    const mo = state.mroceanPanel || {};
    const serviceIdDisplay = mo.serviceId !== undefined ? String(mo.serviceId) : '347';
    const msg = `🌊 <b>اطلاعات اتصال به پنل نمایندگی مستر اوشن (MR OCEAN)</b>:\n\n` +
      `🔗 آدرس پنل: <code>${escapeHtml(mo.url || 'https://panel.mrocean.ir')}</code>\n` +
      `👤 نام کاربری نمایندگی: <code>${escapeHtml(mo.username || '❌ تنظیم نشده')}</code>\n` +
      `🔑 رمز عبور ورود: <code>${mo.password ? '******' : '❌ تنظیم نشده'}</code>\n` +
      `🔑 کلید API / Reseller Key: <code>${mo.apiKey ? '✅ تنظیم شده (مخفی)' : '❌ تنظیم نشده'}</code>\n` +
      `🏢 شناسه سرویس (Service ID): <code>${escapeHtml(serviceIdDisplay)}</code>\n\n` +
      `برای تغییر هر مورد یا تست آنلاین، دکمه مربوطه در زیر را انتخاب فرمایید:`;

    bot!.sendMessage(chatId, msg, {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: '🔗 تغییر آدرس پنل', callback_data: 'set_mo_url' }, { text: '👤 تغییر نام کاربری', callback_data: 'set_mo_user' }],
          [{ text: '🔑 تغییر رمز عبور', callback_data: 'set_mo_pass' }, { text: '🔑 تغییر کلید API', callback_data: 'set_mo_apikey' }],
          [{ text: '🏢 تغییر شناسه سرویس (Service ID)', callback_data: 'set_mo_serviceid' }],
          [{ text: '🔄 تست آنلاین اتصال مستر اوشن', callback_data: 'admin_test_mrocean' }, { text: '📊 آمار زنده داشبورد', callback_data: 'admin_mo_dashboard' }],
          [{ text: '🔙 بازگشت به منوی ادمین', callback_data: 'admin_main' }]
        ]
      }
    });
  };

  const sendPanel4ConnectionMenu = (chatId: number) => {
    const state = db.getState();
    const p4 = state.panel4 || {};
    const isEnabled = p4.enabled !== false;
    const msg = `🔸 <b>اطلاعات و تنظیمات پنل ۴ (Panel 4 / GoGuard)</b>:\n\n` +
      `🔘 وضعیت پنل: <b>${isEnabled ? "✅ فعال" : "❌ غیرفعال"}</b>\n` +
      `🔗 آدرس پنل: <code>${escapeHtml(p4.url || "❌ تنظیم نشده")}</code>\n` +
      `👤 نام کاربری: <code>${escapeHtml(p4.username || "❌ تنظیم نشده")}</code>\n` +
      `🔑 رمز عبور ورود: <code>${p4.password ? "******" : "❌ تنظیم نشده"}</code>\n` +
      `🗝 کلید API Key: <code>${p4.apiKey ? "✅ ثبت شده" : "خودکار از پنل"}</code>\n` +
      `📡 سرویس پیش‌فرض (Service ID): <code>${escapeHtml(String(p4.inboundId || (p4.inboundIds && p4.inboundIds[0]) || 4))}</code>\n` +
      `🌐 آدرس پایه سابسکریپشن: <code>${escapeHtml(p4.subUrlBase || "پیشفرض سرور")}</code>\n\n` +
      `جهت ویرایش هر بخش، تست وضعیت آنلاین، یا عملیات گروهی روی اشتراک‌ها (/api/actions) از گزینه‌های زیر استفاده نمایید:`;

    bot!.sendMessage(chatId, msg, {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [{ text: isEnabled ? "🔴 غیرفعال کردن پنل ۴" : "🟢 فعال کردن پنل ۴", callback_data: "toggle_p4_enable" }],
          [{ text: "🔗 تغییر آدرس پنل", callback_data: "set_p4_url" }, { text: "👤 تغییر نام کاربری", callback_data: "set_p4_user" }],
          [{ text: "🔑 تغییر رمز عبور", callback_data: "set_p4_pass" }, { text: "🗝 تغییر API Key", callback_data: "set_p4_apikey" }],
          [{ text: "📡 تغییر شناسه سرویس", callback_data: "set_p4_inbound" }, { text: "🌐 تغییر آدرس سابسکریپشن", callback_data: "set_p4_suburl" }],
          [{ text: "🔄 تست آنلاین اتصال پنل ۴", callback_data: "test_p4_conn" }, { text: "📡 مشاهده سرویس‌های پنل ۴", callback_data: "view_p4_inbounds" }],
          [{ text: "📊 پیش‌نمایش اشتراک‌های پنل ۴ (Actions Preview)", callback_data: "p4_bulk_preview" }],
          [{ text: "➕ افزودن زمان همگانی (روز)", callback_data: "p4_bulk_add_days" }, { text: "➖ کسر زمان همگانی (روز)", callback_data: "p4_bulk_sub_days" }],
          [{ text: "➕ افزودن حجم همگانی (GB)", callback_data: "p4_bulk_add_gb" }, { text: "➖ کسر حجم همگانی (GB)", callback_data: "p4_bulk_sub_gb" }],
          [{ text: "🔙 بازگشت به منوی ادمین", callback_data: "admin_main" }]
        ]
      }
    });
  };

  const sendPanel5ConnectionMenu = async (chatId: number) => {
    const state = db.getState();
    const p5 = state.panel5 || {};
    const isEnabled = p5.enabled !== false;
    const msg = `🛡️ <b>اطلاعات و تنظیمات پنل ۵ (پاسارگاد / PasarGuard)</b>:\n\n` +
      `🔘 وضعیت پنل: <b>${isEnabled ? "✅ فعال" : "❌ غیرفعال"}</b>\n` +
      `🔗 آدرس پنل: <code>${escapeHtml(p5.url || "❌ تنظیم نشده")}</code>\n` +
      `👤 نام کاربری: <code>${escapeHtml(p5.username || "❌ تنظیم نشده")}</code>\n` +
      `🔑 رمز عبور ورود: <code>${p5.password ? "******" : "❌ تنظیم نشده"}</code>\n` +
      `🗝 کلید API Key: <code>${p5.apiKey ? "✅ ثبت شده (مخفی)" : "❌ تنظیم نشده"}</code>\n` +
      `📡 گروه پیش‌فرض (Group ID): <code>${escapeHtml(String(p5.inboundId || (p5.inboundIds && p5.inboundIds[0]) || "خودکار (اولین گروه)"))}</code>\n` +
      `🌐 آدرس پایه سابسکریپشن: <code>${escapeHtml(p5.subUrlBase || "پیش‌فرض سرور")}</code>\n\n` +
      `جهت ویرایش هر بخش، تست اتصال، مشاهده گروه‌ها و سهمیه ترافیک اپراتور از گزینه‌های زیر استفاده نمایید:`;

    bot!.sendMessage(chatId, msg, {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [{ text: isEnabled ? "🔴 غیرفعال کردن پنل ۵" : "🟢 فعال کردن پنل ۵", callback_data: "toggle_p5_enable" }],
          [{ text: "🔗 تغییر آدرس پنل ۵", callback_data: "set_p5_url" }, { text: "👤 تغییر نام کاربری", callback_data: "set_p5_user" }],
          [{ text: "🔑 تغییر رمز عبور", callback_data: "set_p5_pass" }, { text: "🗝 تغییر API Key", callback_data: "set_p5_apikey" }],
          [{ text: "📡 تغییر شناسه گروه پیش‌فرض", callback_data: "set_p5_inbound" }, { text: "🌐 تغییر آدرس سابسکریپشن", callback_data: "set_p5_suburl" }],
          [{ text: "🔄 تست آنلاین اتصال پنل ۵", callback_data: "test_p5_conn" }, { text: "📡 مشاهده گروه‌های پنل ۵", callback_data: "view_p5_inbounds" }],
          [{ text: "📊 آمار و سهمیه ترافیک اپراتور پاسارگاد", callback_data: "view_p5_stats" }],
          [{ text: "🔙 بازگشت به منوی ادمین", callback_data: "admin_main" }]
        ]
      }
    });
  };

  const sendPanel6ConnectionMenu = async (chatId: number) => {
    const state = db.getState();
    const p6 = state.panel6 || {};
    const isEnabled = p6.enabled !== false;
    const msg = `🛡️ <b>اطلاعات و تنظیمات پنل ۶ (پاسارگاد ۲ / PasarGuard 2)</b>:\n\n` +
      `🔘 وضعیت پنل: <b>${isEnabled ? "✅ فعال" : "❌ غیرفعال"}</b>\n` +
      `🔗 آدرس پنل: <code>${escapeHtml(p6.url || "❌ تنظیم نشده")}</code>\n` +
      `👤 نام کاربری: <code>${escapeHtml(p6.username || "❌ تنظیم نشده")}</code>\n` +
      `🔑 رمز عبور ورود: <code>${p6.password ? "******" : "❌ تنظیم نشده"}</code>\n` +
      `🗝 کلید API Key: <code>${p6.apiKey ? "✅ ثبت شده (مخفی)" : "❌ تنظیم نشده"}</code>\n` +
      `📡 گروه پیش‌فرض (Group ID): <code>${escapeHtml(String(p6.inboundId || (p6.inboundIds && p6.inboundIds[0]) || "خودکار (اولین گروه)"))}</code>\n` +
      `🌐 آدرس پایه سابسکریپشن: <code>${escapeHtml(p6.subUrlBase || "پیش‌فرض سرور")}</code>\n\n` +
      `جهت ویرایش هر بخش، تست اتصال، مشاهده گروه‌ها و سهمیه ترافیک اپراتور از گزینه‌های زیر استفاده نمایید:`;

    bot!.sendMessage(chatId, msg, {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [{ text: isEnabled ? "🔴 غیرفعال کردن پنل ۶" : "🟢 فعال کردن پنل ۶", callback_data: "toggle_p6_enable" }],
          [{ text: "🔗 تغییر آدرس پنل ۶", callback_data: "set_p6_url" }, { text: "👤 تغییر نام کاربری", callback_data: "set_p6_user" }],
          [{ text: "🔑 تغییر رمز عبور", callback_data: "set_p6_pass" }, { text: "🗝 تغییر API Key", callback_data: "set_p6_apikey" }],
          [{ text: "📡 تغییر شناسه گروه پیش‌فرض", callback_data: "set_p6_inbound" }, { text: "🌐 تغییر آدرس سابسکریپشن", callback_data: "set_p6_suburl" }],
          [{ text: "🔄 تست آنلاین اتصال پنل ۶", callback_data: "test_p6_conn" }, { text: "📡 مشاهده گروه‌های پنل ۶", callback_data: "view_p6_inbounds" }],
          [{ text: "📊 آمار و سهمیه ترافیک اپراتور پاسارگاد ۲", callback_data: "view_p6_stats" }],
          [{ text: "🔙 بازگشت به منوی ادمین", callback_data: "admin_main" }]
        ]
      }
    });
  };

  const sendTestSettingsMenu = (chatId: number) => {
    const state = db.getState();
    const statusText = state.freeTestEnabled !== false ? '✅ فعال' : '❌ غیرفعال';
    const testPanel = state.freeTestPanel || state.activePanelMode || 'sanaei';
    const selectedTokens = panelTypeToPanels(testPanel);
    const panelName = formatPanelsLabel(testPanel);
    const activeOpts = getEffectiveFreeTestOptions(state);
    const useCatMode = state.freeTestUseProductCategories !== false;
    const splitPanelsMode = Boolean(state.freeTestSplitPanels);
    const maxPerUser = state.freeTestMaxPerUser !== undefined ? state.freeTestMaxPerUser : 1;
    const sellerDefaultQuota = state.freeTestDefaultSellerQuota !== undefined ? state.freeTestDefaultSellerQuota : 0;

    const msg = `🎁 <b>تنظیمات اکانت تست رایگان و پاداش دعوت</b>:\n\n` +
      `🔘 وضعیت تست رایگان: <b>${statusText}</b>\n` +
      `🌐 <b>پنل‌های فعال پیش‌فرض تست:</b> <b>${escapeHtml(panelName)}</b>\n` +
      `🗂️ <b>انتخاب بر اساس گروه محصول توسط کاربر:</b> <b>${useCatMode ? '✅ فعال' : '❌ غیرفعال'}</b>\n` +
      `🔀 <b>تفکیک پنل‌ها برای انتخاب جداگانه کاربر:</b> <b>${splitPanelsMode ? '✅ فعال' : '❌ غیرفعال'}</b>\n` +
      `📋 <b>گزینه‌های قابل انتخاب فعلی برای کاربر (${activeOpts.length}):</b> <code>${escapeHtml(activeOpts.map(o => o.name).join('، '))}</code>\n` +
      `👤 <b>سقف پیش‌فرض تست کاربر عادی:</b> <code>${maxPerUser === 0 ? 'نامحدود' : maxPerUser < 0 ? 'غیرفعال' : `${maxPerUser} بار`}</code>\n` +
      `🤝 <b>سهمیه پیش‌فرض تست همکاران:</b> <code>${sellerDefaultQuota === 0 ? 'نامحدود' : sellerDefaultQuota < 0 ? 'غیرفعال' : `${sellerDefaultQuota} عدد`}</code>\n` +
      `📦 حجم تست پیش‌فرض: <code>${state.freeTestVolumeGb} گیگابایت</code>\n` +
      `⏰ زمان تست پیش‌فرض: <code>${state.freeTestDurationDays} روز</code>\n` +
      `🆔 اینباند اختصاصی تست: <code>${escapeHtml(String(state.freeTestInboundId || 'عمومی'))}</code>\n` +
      `💰 هدیه زیرمجموعه‌گیری: <code>${(state.referralRewardToman || 0).toLocaleString()} تومان</code>`;

    bot!.sendMessage(chatId, msg, {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: '🔘 فعال/غیرفعال کردن تست', callback_data: 'toggle_test_enabled' }],
          [
            { text: `${selectedTokens.includes('sanaei') ? '✅' : '⬜️'} سنایی`, callback_data: 'admin_toggle_test_panel_sanaei' },
            { text: `${selectedTokens.includes('rebecca') ? '✅' : '⬜️'} ربکا`, callback_data: 'admin_toggle_test_panel_rebecca' },
            { text: `${selectedTokens.includes('mrocean') ? '✅' : '⬜️'} مستر اوشن`, callback_data: 'admin_toggle_test_panel_mrocean' }
          ],
          [
            { text: `${selectedTokens.includes('panel4') ? '✅' : '⬜️'} پنل ۴`, callback_data: 'admin_toggle_test_panel_panel4' },
            { text: `${selectedTokens.includes('panel5') ? '✅' : '⬜️'} پاسارگاد (۵)`, callback_data: 'admin_toggle_test_panel_panel5' },
            { text: `${selectedTokens.includes('panel6') ? '✅' : '⬜️'} پاسارگاد ۲ (۶)`, callback_data: 'admin_toggle_test_panel_panel6' }
          ],
          [
            { text: `${testPanel === 'all' ? '🔘' : '🚀'} همه ۶ پنل`, callback_data: 'admin_set_test_panel_all' }
          ],
          [
            { text: `🗂️ انتخاب گروه محصول: ${useCatMode ? '✅ فعال' : '❌ غیرفعال'}`, callback_data: 'admin_toggle_test_by_categories' }
          ],
          [
            { text: `🔀 تفکیک پنل‌ها برای کاربر: ${splitPanelsMode ? '✅ فعال' : '❌ غیرفعال'}`, callback_data: 'admin_toggle_test_split_panels' }
          ],
          [{ text: '📦 حجم تست رایگان', callback_data: 'set_t_volume' }, { text: '⏰ زمان تست رایگان', callback_data: 'set_t_days' }],
          [{ text: '🆔 اینباند اختصاصی تست', callback_data: 'set_t_inbound' }],
          [{ text: '💰 تغییر هدیه معرفی', callback_data: 'set_reward_toman' }],
          [{ text: '🔙 بازگشت به منوی ادمین', callback_data: 'admin_main' }]
        ]
      }
    });
  };

  const sendProductsMenu = (chatId: number) => {
    const state = db.getState();
    let msg = '📦 <b>پکیج‌ها و محصولات فعال در ربات</b>:\n\n';
    if (state.products.length === 0) {
      msg += '❌ هیچ محصولی تعریف نشده است.';
    } else {
      state.products.forEach((p, idx) => {
        const inboundText = p.inboundId ? `🆔 اینباند اختصاصی: ${p.inboundId}` : '🆔 اینباند: عمومی (تعریف شده در تنظیمات)';
        msg += `${idx + 1}- <b>${escapeHtml(p.name)}</b>\n💰 قیمت: ${p.price.toLocaleString()} تومان\n📦 حجم: ${p.volumeGb} GB\n⏳ زمان: ${p.durationDays} روز\n${inboundText}\n🗑 آیدی محصول: <code>${escapeHtml(p.id)}</code>\n----------------\n`;
      });
    }

    const inline_keyboard: any[] = [];
    state.products.forEach(p => {
      inline_keyboard.push([{ text: `🔴 حذف "${p.name}"`, callback_data: `del_prod_${p.id}` }]);
    });
    inline_keyboard.push([{ text: '🟢 افزودن محصول جدید', callback_data: 'add_prod' }]);
    inline_keyboard.push([{ text: '🔙 بازگشت به منوی ادمین', callback_data: 'admin_main' }]);

    bot!.sendMessage(chatId, msg, {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard
      }
    });
  };

  const sendUsersMenu = (chatId: number) => {
    const state = db.getState();
    const sellers = state.users.filter(u => u.isSeller);
    const msg = `👥 <b>مدیریت جامع کاربران و فروشنده‌ها</b>:\n\n` +
      `▫️ کل اعضای ربات: <b>${state.users.length} نفر</b>\n` +
      `▫️ تعداد همکاران فروشنده: <b>${sellers.length} نفر</b>\n\n` +
      `یکی از دستورات زیر را برای اعمال انتخاب کنید:`;

    bot!.sendMessage(chatId, msg, {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: '🔍 جستجوی کاربر در سیستم', callback_data: 'admin_search_user' }, { text: '🔍 جستجوی کانفیگ', callback_data: 'admin_search_config' }],
          [{ text: '📋 لیست کل کاربران ربات', callback_data: 'list_all_users' }, { text: '👥 لیست همکاران', callback_data: 'list_sellers_only' }],
          [{ text: '🟢 شارژ دستی کاربر', callback_data: 'charge_user_bot' }, { text: '🔄 تغییر نقش کاربری', callback_data: 'change_role_bot' }],
          [{ text: '💵 تسویه حساب همکار', callback_data: 'settle_user_bot' }],
          [{ text: '🔙 بازگشت به منوی ادمین', callback_data: 'admin_main' }]
        ]
      }
    });
  };

  const sendCouponsMenu = (chatId: number) => {
    const state = db.getState();
    let msg = `🎟 *مدیریت کدهای تخفیف و هدیه فعال*:\n\n`;
    const coupons = state.coupons || [];
    if (coupons.length === 0) {
      msg += `❌ هیچ کد تخفیف یا هدیه‌ای در حال حاضر تعریف نشده است.`;
    } else {
      coupons.forEach((c: any, idx: number) => {
        if (c.giftAmount !== undefined) {
          msg += `*${idx + 1}-* 🎁 کد هدیه: \`${c.code}\` — ${c.giftAmount.toLocaleString()} تومان شارژ مستقیم کیف پول\n`;
        } else {
          msg += `*${idx + 1}-* 🏷 کد تخفیف: \`${c.code}\` — %${c.discountPercent} تخفیف\n`;
        }
        if (c.maxUsage) msg += `   📊 محدودیت مصرف کل: ${c.usedCount || 0} / ${c.maxUsage}\n`;
        if (c.maxUsagePerUser) msg += `   👤 محدودیت هر کاربر: ${c.maxUsagePerUser} بار\n`;
        if (c.expirationDate) {
          const daysLeft = Math.ceil((new Date(c.expirationDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
          const expStr = daysLeft > 0 ? `${daysLeft} روز باقیمانده` : `منقضی شده`;
          msg += `   ⏳ اعتبار: ${expStr}\n`;
        }
        msg += `\n`;
      });
    }

    const inline_keyboard: any[] = [];
    coupons.forEach((c: any) => {
      inline_keyboard.push([{ text: `🗑 حذف "${c.code}"`, callback_data: `del_coupon_${c.code}` }]);
    });
    inline_keyboard.push([
      { text: '➕ تعریف کد تخفیف جدید', callback_data: 'add_coupon' },
      { text: '🎁 تعریف کد هدیه جدید', callback_data: 'add_gift_code' }
    ]);
    inline_keyboard.push([{ text: '🔙 بازگشت به منوی ادمین', callback_data: 'admin_main' }]);

    bot!.sendMessage(chatId, msg, {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard
      }
    });
  };

  const sendGiftCodeDraftMenu = (chatId: number) => {
    const draft = giftCodeDrafts.get(chatId) || {};
    const codeStr = draft.code ? `\`${draft.code}\`` : '🔴 تعیین نشده';
    const amountStr = draft.giftAmount !== undefined ? `*${draft.giftAmount.toLocaleString()}* تومان` : '🔴 تعیین نشده';
    const maxUsageStr = draft.maxUsage ? `*${draft.maxUsage}* بار` : 'بدون محدودیت';
    const maxUsagePerUserStr = draft.maxUsagePerUser ? `*${draft.maxUsagePerUser}* بار` : '۱ بار برای هر کاربر';
    const expirationStr = draft.expirationDays ? `*${draft.expirationDays}* روز` : 'بدون انقضا';

    const msg = `🎁 *تعریف کد هدیه جدید (پنل شیشه‌ای)*\n\n` +
      `🏷 کد هدیه: ${codeStr}\n` +
      `💰 مبلغ شارژ: ${amountStr}\n` +
      `📊 سقف مصرف کل: ${maxUsageStr}\n` +
      `👥 سقف مصرف هر کاربر: ${maxUsagePerUserStr}\n` +
      `📅 مهلت اعتبار: ${expirationStr}\n\n` +
      `لطفاً با استفاده از دکمه‌های زیر، مشخصات کد هدیه را تکمیل کرده و سپس روی دکمه ثبت نهایی کلیک کنید:`;

    const inline_keyboard = [
      [
        { text: '✏️ تنظیم کد هدیه', callback_data: 'edit_gift_draft_code' },
        { text: '💰 تنظیم مبلغ هدیه', callback_data: 'edit_gift_draft_amount' }
      ],
      [
        { text: '📊 سقف مصرف کل', callback_data: 'edit_gift_draft_max' },
        { text: '👥 سقف مصرف هر کاربر', callback_data: 'edit_gift_draft_per_user' }
      ],
      [
        { text: '📅 تعداد روز اعتبار', callback_data: 'edit_gift_draft_exp' }
      ],
      [
        { text: '✅ ثبت و ذخیره نهایی', callback_data: 'save_gift_draft' }
      ],
      [
        { text: '❌ انصراف و بازگشت', callback_data: 'cancel_gift_draft' }
      ]
    ];

    bot!.sendMessage(chatId, msg, {
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard }
    });
  };

  bot.onText(/\/start(?:\s+(.+))?/, (msg, match) => {
    const chatId = msg.chat.id;
    userSession.delete(chatId);
    adminSession.delete(chatId);
    const refCode = match ? match[1] : undefined;
    
    let user = db.getUser(chatId);
    let isNewUser = false;

    if (!user) {
      isNewUser = true;
      user = {
        chatId: chatId,
        username: msg.from?.username,
        balance: 0,
        testUsed: false,
        registeredAt: new Date().toISOString(),
        referralsMade: 0
      };

      if (refCode && refCode.startsWith('ref_')) {
        const referrerId = parseInt(refCode.replace('ref_', ''));
        if (!isNaN(referrerId) && referrerId !== chatId) {
          const referrer = db.getUser(referrerId);
          if (referrer) {
            user.referredBy = referrerId;
            const currentState = db.getState();
            referrer.balance += currentState.referralRewardToman || 0;
            referrer.referralsMade = (referrer.referralsMade || 0) + 1;
            db.saveUser(referrer);
            if (currentState.referralRewardToman > 0) {
              bot!.sendMessage(referrerId, `🎉 تبریک!\nیک کاربر با لینک شما عضو شد و ${currentState.referralRewardToman} تومان به موجودی شما اضافه شد.`);
            }
          }
        }
      }

      db.saveUser(user);
      
      const adminIds = db.getState().adminIds;
      if (adminIds.length === 0) {
        db.updateState({ adminIds: [chatId] });
        bot!.sendMessage(chatId, 'شما به عنوان اولین ادمین ربات تنظیم شدید. برای مدیریت از /admin استفاده کنید.');
      }
    } else {
      // Keep username up to date if they changed it
      if (msg.from?.username && user.username !== msg.from.username) {
        user.username = msg.from.username;
        db.saveUser(user);
      }
    }

    const startMsg = `👋 سلام به ربات خدمات VPN فوق سریع ما خوش آمدید!\n\n` +
      `🆔 شناسه عددی شما (Chat ID):\n\`${chatId}\`\n\n` +
      `💡 جهت ثبت مدیریت، می‌توانید شناسه فوق را در داشبورد تحت وب کپی و ذخیره نمایید.\n\n` +
      `لطفاً یکی از گزینه‌های زیر را انتخاب کنید:`;

    const currentStartState = db.getState();
    const isStartAdmin = isUserAdmin(chatId, currentStartState);

    bot!.sendMessage(chatId, startMsg, {
      parse_mode: 'Markdown',
      reply_markup: getUserReplyKeyboard(user, currentStartState, isStartAdmin)
    }).catch(() => {});
  });

  bot.onText(/\/admin/, (msg) => {
    const chatId = msg.chat.id;
    userSession.delete(chatId);
    adminSession.delete(chatId);
    const state = db.getState();
    if (!state.adminIds || state.adminIds.length === 0) {
      db.updateState({ adminIds: [chatId] });
    }
    if (!isUserAdmin(chatId, db.getState())) {
      bot!.sendMessage(chatId, '❌ شما به بخش مدیریت دسترسی ندارید.');
      return;
    }
    sendAdminMainMenu(chatId);
  });

  bot.onText(/\/online/, (msg) => {
    const chatId = msg.chat.id;
    userSession.delete(chatId);
    adminSession.delete(chatId);
    if (!isUserAdmin(chatId, db.getState())) {
      bot!.sendMessage(chatId, '❌ شما به بخش مدیریت دسترسی ندارید.');
      return;
    }
    sendOnlineUsersMenu(chatId, 'all');
  });

  bot.onText(/\/cancel/, (msg) => {
    const chatId = msg.chat.id;
    userSession.delete(chatId);
    adminSession.delete(chatId);
    const user = db.getUser(chatId);
    const state = db.getState();
    const isAdmin = isUserAdmin(chatId, state);
    bot!.sendMessage(chatId, '❌ عملیات لغو شد و به منوی اصلی بازگشتید.', {
      reply_markup: (user && user.isSeller) ? getSellerReplyKeyboard() : getUserReplyKeyboard(user, state, isAdmin)
    });
  });

  bot.on('message', async (msg) => {
    try {
      const chatId = msg.chat.id;
    const text = msg.text || '';

    const state = db.getState();
    if (!state.adminIds || state.adminIds.length === 0) {
      db.updateState({ adminIds: [chatId] });
    }
    const isAdmin = isUserAdmin(chatId, db.getState());

    // Filter for force join with memory caching to keep bot blazing fast
    if (!isAdmin && state.forceJoinEnabled && state.forceJoinChannels && state.forceJoinChannels.length > 0) {
       const cached = forceJoinCache.get(chatId);
       const now = Date.now();
       const isCacheValid = cached && (now - cached.timestamp < 120000) && cached.isJoined;

       if (text === '✅ عضو شدم') {
         forceJoinCache.delete(chatId);
       }

       if (!isCacheValid || text === '✅ عضو شدم') {
         const channelResults = await Promise.all(
           state.forceJoinChannels.map(async (channel) => {
             if (!channel?.id) return null;
             const chId = sanitizeChannelId(channel.id);
             if (!chId) return null;
             try {
               const member = await withTimeoutSafe(bot!.getChatMember(chId, chatId), 3000);
               if (member.status === 'left' || member.status === 'kicked') {
                 return channel;
               }
             } catch (e) {
               console.error(`[ForceJoin Check Ignored] ${chId}:`, (e as any)?.message);
             }
             return null;
           })
         );
         let unjoinedChannels: any[] = channelResults.filter(Boolean);

         if (unjoinedChannels.length === 0) {
           forceJoinCache.set(chatId, { isJoined: true, timestamp: now });
         } else {
           forceJoinCache.delete(chatId);
           if (text === '✅ عضو شدم') {
               bot!.sendMessage(chatId, '❌ شما هنوز عضو کانال‌های زیر نشده‌اید. لطفاً ابتدا عضو شوید:', {
                   reply_markup: {
                       inline_keyboard: unjoinedChannels.map(c => [{ text: `عضویت در ${c.name}`, url: c.url }]),
                   }
               });
               return;
           }
           
           if (!text.startsWith('/start') && !text.startsWith('✅ عضو شدم')) {
              const inlineKeyboard = unjoinedChannels.map(c => [{ text: `🔗 عضویت در کانال: ${c.name}`, url: c.url }]);
              bot!.sendMessage(chatId, '⚠️ برای استفاده از ربات، لطفاً ابتدا در کانال(های) زیر عضو شوید:', {
                 reply_markup: {
                    inline_keyboard: inlineKeyboard,
                    keyboard: [[{ text: '✅ عضو شدم' }]],
                    resize_keyboard: true
                 }
              });
              return;
           }

           if (text.startsWith('/start')) {
              // Same prompt for /start
              const inlineKeyboard = unjoinedChannels.map(c => [{ text: `🔗 عضویت در کانال: ${c.name}`, url: c.url }]);
              bot!.sendMessage(chatId, '👋 خوش آمدید!\n⚠️ برای استفاده از ربات، لطفاً ابتدا در کانال(های) زیر عضو شوید:', {
                 reply_markup: {
                    inline_keyboard: inlineKeyboard,
                    keyboard: [[{ text: '✅ عضو شدم' }]],
                    resize_keyboard: true
                 }
              });
              return;
           }
         }
       } else if (text === '✅ عضو شدم') {
           const userObj = db.getUser(chatId);
           bot!.sendMessage(chatId, '✅ از عضویت شما سپاسگزاریم.\nاکنون می‌توانید از امکانات ربات استفاده کنید.', {
              reply_markup: getUserReplyKeyboard(userObj, state, isAdmin)
           });
           return;
       }
    }

    // Process photo uploads for pending payment receipts FIRST
    if (msg.photo) {
      const session = userSession.get(chatId);
      if (session && session.action === 'payment_awaiting_photo') {
        const amount = session.amount || 0;
        const pendingPurchase = session.pendingPurchase;
        userSession.delete(chatId); // Complete session

        // Get largest photo size
        const photo = msg.photo[msg.photo.length - 1];
        const fileId = photo.file_id;
        
        const payId = Math.random().toString(36).substring(2, 10);
        let currentPending = db.getState().pendingPayments || [];
        currentPending.push({ id: payId, chatId, amount, fileId, timestamp: Date.now(), pendingPurchase });
        db.updateState({ pendingPayments: currentPending });

        bot!.sendMessage(chatId, '⏳ رسید پرداخت شما با موفقیت ارسال شد و در صف تایید مدیریت قرار گرفت. لطفاً صبور باشید...');

        // Notify admins
        const escapedName = escapeHtml(msg.from?.first_name || 'ناشناس');
        const escapedUsername = msg.from?.username ? `@${escapeHtml(msg.from.username)}` : 'ندارد';

        let purchaseInfoText = '';
        if (pendingPurchase) {
          const product = db.getState().products.find(p => p && p.id === pendingPurchase.productId);
          if (product) {
            purchaseInfoText = `🛒 <b>خرید خودکار پس از تایید:</b> ${product.name}\n`;
            if (pendingPurchase.couponCode) {
              purchaseInfoText += `🎫 کد تخفیف اعمال شده: <code>${pendingPurchase.couponCode}</code>\n`;
            }
            if (pendingPurchase.customName) {
              purchaseInfoText += `📝 نام دلخواه کانفیگ: <code>${pendingPurchase.customName}</code>\n`;
            }
            purchaseInfoText += `\n`;
          }
        }

        state.adminIds.forEach(adminId => {
          bot!.sendPhoto(Number(adminId), fileId, {
            caption: `🔔 <b>درخواست جدید شارژ حساب (کارت به کارت)</b>\n\n` +
              `👤 کاربر: ${escapedName} (${escapedUsername})\n` +
              `🆔 شناسه کاربری (Chat ID): <code>${chatId}</code>\n` +
              `💰 مبلغ ارسالی فیش: <b>${amount.toLocaleString()}</b> تومان\n\n` +
              purchaseInfoText +
              `آیا این رسید را تایید می‌کنید؟`,
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [
                  { text: '✅ تایید و شارژ', callback_data: `approve_pay_${payId}` },
                  { text: '❌ رد فیش', callback_data: `reject_pay_${payId}` }
                ]
              ]
            }
          }).catch(err => {
            console.error(`Failed to broadcast payment to admin ${adminId}:`, err.message);
            // Fallback delivery if sendPhoto fails
            bot!.sendMessage(Number(adminId), `🔔 <b>درخواست جدید شارژ حساب (کارت به کارت - فاقد تصویر)</b>\n\n` +
              `👤 کاربر: ${escapedName} (${escapedUsername})\n` +
              `🆔 شناسه کاربری (Chat ID): <code>${chatId}</code>\n` +
              `💰 مبلغ ارسالی فیش: <b>${amount.toLocaleString()}</b> تومان\n\n` +
              purchaseInfoText +
              `⚠️ تصویر فیش به علت محدودیت‌های تلگرام یا حجم بالا ارسال نشد اما درخواست ثبت گردیده است.`, {
              parse_mode: 'HTML',
              reply_markup: {
                inline_keyboard: [
                  [
                    { text: '✅ تایید و شارژ', callback_data: `approve_pay_${payId}` },
                    { text: '❌ رد فیش', callback_data: `reject_pay_${payId}` }
                  ]
                ]
              }
            }).catch(e => console.error(`Fallback failed:`, e.message));
          });
        });
        return;
      }
    }

    // Helper to strip any emojis from the message for robust Persian matching
    const cleanText = text.replace(/[\u2700-\u27BF]|[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDD00-\uDFFF]/g, '').trim();

    // Global cancellation handler for text commands / buttons
    const isCancelText = [
      '/cancel', 'cancel', 'لغو', 'انصراف', '❌ انصراف', 'لغو خرید', 'انصراف از خرید', 
      'بازگشت', 'منوی اصلی', 'بازگشت به منوی اصلی', '🔙 بازگشت به منوی اصلی', 'خروج', '/menu'
    ].includes(text.trim()) || [
      'لغو', 'انصراف', 'انصراف از خرید', 'لغو خرید', 'بازگشت به منوی اصلی', 'منوی اصلی'
    ].includes(cleanText);

    if (isCancelText) {
      userSession.delete(chatId);
      adminSession.delete(chatId);
      const user = db.getUser(chatId);
      bot!.sendMessage(chatId, '❌ عملیات لغو شد و به منوی اصلی بازگشتید.', {
        reply_markup: (user && user.isSeller) ? getSellerReplyKeyboard() : getUserReplyKeyboard(user, state, isAdmin)
      });
      return;
    }

    // If user tapped a standard persistent menu button while having an active session, reset session & proceed to menu
    const isStandardMenuText = [
      'خرید سرویس', 'خرید سرویس همکار', 'سفارش با حجم دلخواه', 'سفارش حجم دلخواه', 'تست رایگان', 'اکانت تست',
      'پروفایل و موجودی', 'پروفایل', 'موجودی', 'شارژ حساب', 'افزایش موجودی',
      'لیست خریدهای من', 'خریدهای من', 'سرویس‌های من', 'سرویس های من', 'سرویسها', 'سرویس‌ها', 'لیست سرویس',
      'زیرمجموعه‌گیری', 'معرفی به دوستان', 'پشتیبانی',
      'پنل همکار (فروشنده)', 'پنل همکار', 'پنل مدیریت',
      'وضعیت بدهی و اعتبار همکار', 'بدهی و سقف اعتبار همکار', 'لیست فروش‌های من',
      'گزارش دقیق فروش و مصرف', 'بازگشت به منوی اصلی'
    ].some(m => cleanText === m || cleanText.includes(m) || text.trim() === m);

    if (isStandardMenuText) {
      userSession.delete(chatId);
    }

    // Check for reseller debt payment button or text
    const isSellerDebtPay = [
      'پرداخت بدهی', 'پرداخت بدهی همکار', '💳 پرداخت بدهی (مبلغ دلخواه)', 'پرداخت بدهی با مبلغ دلخواه'
    ].includes(cleanText) || text.trim() === '💳 پرداخت بدهی (مبلغ دلخواه)';

    if (isSellerDebtPay) {
      userSession.delete(chatId);
      const userObj = db.getUser(chatId);
      if (!userObj || !userObj.isSeller) {
        bot!.sendMessage(chatId, '❌ شما به عنوان همکار فروشنده ثبت نشده‌اید.');
        return;
      }
      userSession.set(chatId, { action: 'seller_debt_pay_amount' });
      const debtVal = userObj.debt || 0;
      bot!.sendMessage(chatId, `💳 <b>پرداخت بدهی همکار (مبلغ دلخواه)</b>:\n\n📉 میزان بدهی فعلی شما: <b>${debtVal.toLocaleString()}</b> تومان\n\nلطفاً مبلغ پرداختی مد نظر خود را به <b>تومان</b> به صورت عددی ارسال فرمایید:\n\n*(مثال: <code>50000</code> یا <code>200000</code> یا <code>۵۰ هزار</code> یا <code>۲.۵ میلیون</code>)*\n\n*(جهت انصراف، دستور /cancel را ارسال فرمایید)*`, { parse_mode: 'HTML' });
      return;
    }

    // Check for reseller web portal request
    const isSellerPortalRequest = [
      'پورتال بی‌نام', 'پورتال بی نام', 'پورتال اختصاصی', 'پورتال فروش', '🌐 پورتال بی‌نام (فروش حضوری)'
    ].includes(cleanText) || text.trim() === '🌐 پورتال بی‌نام (فروش حضوری)';

    if (isSellerPortalRequest) {
      userSession.delete(chatId);
      const userObj = db.getUser(chatId);
      if (!userObj || !userObj.isSeller) {
        bot!.sendMessage(chatId, '❌ شما به عنوان همکار فروشنده ثبت نشده‌اید.');
        return;
      }
      
      if (!userObj.portalUsername) userObj.portalUsername = userObj.username || `seller_${userObj.chatId}`;
      if (!userObj.portalPassword) userObj.portalPassword = Math.floor(100000 + Math.random() * 900000).toString();
      db.saveUser(userObj);

      const portalUrl = getSystemPortalUrl();

      const msgText = `🌐 <b>پورتال اختصاصی و بی‌نام همکار (مخصوص فروش حضوری)</b>:\n\n` +
        `شما می‌توانید با ورود به آدرس زیر در مرورگر گوشی خود، بدون نمایش قیمت خرید یا نام ربات، برای مشتریان حضوری کانفیگ بسازید و تحویل دهید:\n\n` +
        `🔗 <b>لینک ورود به پورتال:</b>\n<code>${portalUrl}</code>\n\n` +
        `🔑 <b>مشخصات اختصاصی ورود شما:</b>\n` +
        `▫️ نام کاربری: <code>${escapeHtml(userObj.portalUsername)}</code>\n` +
        `▫️ کلمه عبور: <code>${escapeHtml(userObj.portalPassword)}</code>\n\n` +
        `💡 <i>(نکته: پس از یک‌بار ورود، مرورگر مشخصات شما را ذخیره می‌کند و نیازی به ورود مجدد نخواهد بود.)</i>`;

      bot!.sendMessage(chatId, msgText, {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '🌐 ورود مستقیم به پورتال وب بی‌نام', url: portalUrl }],
            [{ text: userObj.hidePricesInBot ? '👁‍🗨 نمایش قیمت‌ها در ربات' : '🙈 حالت فروش حضوری در ربات (مخفی‌سازی قیمت‌ها)', callback_data: 'toggle_hide_prices_bot' }]
          ]
        }
      });
      return;
    }

    // Check for reseller API key & webhook bridge request
    const isSellerApiRequest = [
      'وب‌سرویس api', 'وب سرویس api', 'دریافت api', 'اتصال ربات', '🔌 وب‌سرویس API (اتصال ربات)'
    ].includes(cleanText) || text.trim() === '🔌 وب‌سرویس API (اتصال ربات)';

    if (isSellerApiRequest) {
      userSession.delete(chatId);
      const userObj = db.getUser(chatId);
      if (!userObj || !userObj.isSeller) {
        bot!.sendMessage(chatId, '❌ شما به عنوان همکار فروشنده ثبت نشده‌اید.');
        return;
      }

      const apiKey = ensureSellerApiKey(userObj, true);
      const baseUrl = getSystemPortalUrl().replace(/\/seller$/, '');

      const apiMsg = `🔌 <b>وب‌سرویس اختصاصی API همکار (اتصال ربات فروش به این ربات)</b>:\n\n` +
        `شما می‌توانید ربات تلگرام یا سایت فروشگاهی خود را از طریق وب‌سرویس زیر به این سیستم متصل کنید. با هر خرید از طریق این API، کانفیگ بلافاصله صادر شده و مبلغ آن (با کسر تخفیف همکاری شما) به <b>حساب بدهی شما</b> منظور می‌گردد:\n\n` +
        `🔑 <b>کلید اختصاصی API شما (API Key):</b>\n<code>${escapeHtml(apiKey)}</code>\n\n` +
        `🌐 <b>آدرس پایه وب‌سرویس (Base URL):</b>\n<code>${escapeHtml(baseUrl)}/api/v1/reseller</code>\n\n` +
        `📌 <b>متدهای وب‌سرویس (JSON):</b>\n` +
        `1️⃣ <b>استعلام اعتبار و بدهی همکار:</b>\n<code>GET ${escapeHtml(baseUrl)}/api/v1/reseller/me</code>\n` +
        `2️⃣ <b>دریافت لیست پکیج‌ها و تعرفه‌ها:</b>\n<code>GET ${escapeHtml(baseUrl)}/api/v1/reseller/products</code>\n` +
        `3️⃣ <b>ثبت خرید پکیج یا حجم دلخواه (بدهکار شدن همکار):</b>\n<code>POST ${escapeHtml(baseUrl)}/api/v1/reseller/purchase</code>\n` +
        `▫️ نمونه Body برای پکیج: <code>{"productId": "ID", "customName": "ali"}</code>\n` +
        `▫️ نمونه Body برای حجم دلخواه: <code>{"volumeGb": 20, "durationDays": 30, "customName": "ali"}</code>\n` +
        `4️⃣ <b>تمدید سرویس:</b>\n<code>POST ${escapeHtml(baseUrl)}/api/v1/reseller/renew</code>\n` +
        `5️⃣ <b>توقف و ابطال سرویس (زیر ۱ گیگ رایگان):</b>\n<code>POST ${escapeHtml(baseUrl)}/api/v1/reseller/cancel</code>\n\n` +
        `💡 <i>در تمامی درخواست‌ها هدر <code>x-api-key: ${escapeHtml(apiKey)}</code> را ارسال نمایید. همچنین مستندات کامل در پورتال وب شما قابل مشاهده است.</i>`;

      bot!.sendMessage(chatId, apiMsg, {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '🔄 تغییر و صدور مجدد کلید API', callback_data: 'regenerate_seller_api_key' }]
          ]
        }
      });
      return;
    }

    // Process seller debt payment amount input
    const userSg = userSession.get(chatId);
    if (userSg && userSg.action === 'await_shamsi_range' && text && !text.startsWith('/')) {
      const targetChatId = userSg.targetChatId || chatId;
      userSession.delete(chatId);

      const parsedRange = extractShamsiDateRange(text);
      if (!parsedRange) {
        bot!.sendMessage(chatId, '❌ فرمت تاریخ شمسی وارد شده معتبر نیست.\nمثال‌های صحیح:\n`1405/03/01 تا 1405/03/31`\n`1405/07/15`\n`1405/03`', { parse_mode: 'Markdown' });
        return;
      }

      const rangeLabel = `${parsedRange.startDateStr} تا ${parsedRange.endDateStr}`;
      await sendShamsiFilteredReport(chatId, targetChatId, parsedRange.startMs, parsedRange.endMs, rangeLabel);
      return;
    }

    if (userSg && userSg.action === 'seller_debt_pay_amount' && text && !text.startsWith('/')) {
      const parsed = parseAmountInput(text);
      if (parsed === null || parsed <= 0) {
        bot!.sendMessage(chatId, '❌ مبلغ وارد شده نامعتبر است. لطفاً مبلغ پرداختی را به تومان بفرستید (مثلاً 50000 یا ۵۰ هزار):');
        return;
      }

      userSession.set(chatId, { action: 'payment_awaiting_photo', amount: parsed, pendingPurchase: { isSellerDebtPayment: true } as any });
      const cardNumber = state.cardNumber || '۶۰۳۷۹۹۷۹۱۲۳۴۵۶۷۸';
      const cardHolder = state.cardHolder || 'مدیریت حساب';

      const paymentInstructions = `💳 <b>دستورالعمل پرداخت بدهی همکار</b>:\n\n` +
        `لطفاً مبلغ <b>${parsed.toLocaleString()}</b> تومان را به مشخصات بانکی زیر واریز نمایید:\n\n` +
        `  💳 شماره کارت:\n  <code>${escapeHtml(cardNumber)}</code>\n\n` +
        `  👤 به نام:\n  <b>${escapeHtml(cardHolder)}</b>\n\n` +
        `⚠️ <b>توجه کُنید</b>:\n` +
        `پس از انجام واریز، لطفاً <b>عکس رسید پرداخت (فیش واریزی)</b> خود را به همین گفتگو ارسال فرمایید تا پس از تایید مدیریت، مستقیماً از بدهی شما کسر گردیده و تراز حسابتان بروزرسانی شود.`;

      bot!.sendMessage(chatId, paymentInstructions, { parse_mode: 'HTML' });
      return;
    }

    // Process awaiting payment amount input FIRST
    if (userSg && userSg.action === 'payment_awaiting_amount' && text && !text.startsWith('/')) {
      const englishDigits = text.trim()
        .replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1728))
        .replace(/[٠-٩]/g, d => String.fromCharCode(d.charCodeAt(0) - 1632));
      const amount = parseInt(englishDigits.replace(/[^0-9]/g, ''));
      if (isNaN(amount) || amount <= 0) {
        bot!.sendMessage(chatId, '❌ مبلغ وارد شده نامعتبر است. لطفاً فقط عدد انگلیسی یا فارسی (مثلاً ۵۰۰۰۰) وارد کنید (یا دستور /cancel را جهت لغو ارسال کنید):', {
          reply_markup: {
            inline_keyboard: [
              [{ text: '❌ انصراف', callback_data: 'cancel_purchase' }]
            ]
          }
        });
        return;
      }

      userSession.set(chatId, { action: 'payment_awaiting_photo', amount, pendingPurchase: userSg.pendingPurchase });
      const cardNumber = state.cardNumber || '۶۰۳۷۹۹۷۹۱۲۳۴۵۶۷۸';
      const cardHolder = state.cardHolder || 'مدیریت حساب';

      const paymentInstructions = `💳 *دستورالعمل واریز کارت به کارت*:\n\n` +
        `لطفاً مبلغ *${amount.toLocaleString()}* تومان را به مشخصات بانکی زیر واریز نمایید:\n\n` +
        `  💳 شماره کارت:\n  \`${cardNumber}\`\n\n` +
        `  👤 به نام:\n  *${cardHolder}*\n\n` +
        `⚠️ *توجه کُنید*:\n` +
        `پس از انجام واریز کارت به کارت، لطفا *عکس رسید پرداخت (فیش واریزی)* خود را به صورت عکس به همین گفتگو بفرستید تا سریعاً توسط مدیریت تایید و حسابتان شارژ شود.`;

      bot!.sendMessage(chatId, paymentInstructions, { 
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [{ text: '❌ انصراف از شارژ', callback_data: 'cancel_purchase' }]
          ]
        }
      });
      return;
    }

    if (userSg && userSg.action === 'seller_custom_volume_gb' && text && !text.startsWith('/')) {
      const normalizedDigits = text
        .replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1728))
        .replace(/[٠-٩]/g, d => String.fromCharCode(d.charCodeAt(0) - 1632));
      const volNum = parseInt(normalizedDigits.replace(/[^0-9]/g, ''));
      if (isNaN(volNum) || volNum <= 0) {
        bot!.sendMessage(chatId, '❌ حجم وارد شده نامعتبر است. لطفاً مقدار حجم را به گیگابایت به صورت عددی ارسال فرمایید (مثلاً: 15 یا 25):');
        return;
      }
      const chosenPanel = userSg.panelType as PanelType | undefined;
      userSession.delete(chatId);
      const loadingMsg = await bot!.sendMessage(chatId, `⏳ در حال ثبت سفارش و ایجاد کانفیگ اختصاصی با حجم ${volNum} گیگابایت...`);
      try {
        const newPurchase = await executeSellerCustomVolumePurchase({
          sellerChatId: chatId,
          volumeGb: volNum,
          panelType: chosenPanel
        });
        await sendCleanCustomerConfigMessage(chatId, newPurchase);
        bot!.deleteMessage(chatId, loadingMsg.message_id).catch(() => {});
      } catch (err: any) {
        bot!.editMessageText(`❌ خطا در ثبت سفارش حجم دلخواه: ${err.message}`, {
          chat_id: chatId,
          message_id: loadingMsg.message_id
        }).catch(() => {});
      }
      return;
    }

    if (userSg && userSg.action === 'awaiting_gift_code' && text && !text.startsWith('/')) {
      const inputCode = text.trim().toUpperCase();
      const couponsList = state.coupons || [];
      const matchCoupon = couponsList.find((c: any) => c.code === inputCode && c.giftAmount !== undefined && c.giftAmount > 0);

      if (!matchCoupon) {
        bot!.sendMessage(chatId, '❌ کد هدیه وارد شده نامعتبر، منقضی شده یا اشتباه است. لطفاً مجدداً بررسی کنید (یا برای انصراف دکمه زیر را بزنید):', {
          reply_markup: {
            inline_keyboard: [
              [{ text: '❌ انصراف', callback_data: 'cancel_purchase' }]
            ]
          }
        });
        return;
      }

      // Check Expiration
      if (matchCoupon.expirationDate && new Date(matchCoupon.expirationDate) < new Date()) {
        bot!.sendMessage(chatId, '❌ متاسفانه مهلت استفاده از این کد هدیه به پایان رسیده است.');
        userSession.delete(chatId);
        return;
      }

      // Check Max Usage (total)
      if (matchCoupon.maxUsage && matchCoupon.usedCount !== undefined && matchCoupon.usedCount >= matchCoupon.maxUsage) {
        bot!.sendMessage(chatId, '❌ متاسفانه ظرفیت این کد هدیه تکمیل شده است.');
        userSession.delete(chatId);
        return;
      }

      // Check Max Usage per user
      const usedBy = matchCoupon.usedBy || {};
      const userUsage = usedBy[String(chatId)] || 0;
      const maxUsagePerUser = matchCoupon.maxUsagePerUser !== undefined ? matchCoupon.maxUsagePerUser : 1;

      if (userUsage >= maxUsagePerUser) {
        bot!.sendMessage(chatId, '❌ شما قبلاً از این کد هدیه استفاده کرده‌اید.');
        userSession.delete(chatId);
        return;
      }

      // Add balance to user
      const user = db.getUser(chatId);
      if (user) {
        const giftAmount = matchCoupon.giftAmount;
        user.balance = (user.balance || 0) + giftAmount;
        db.saveUser(user);

        // Update coupon usage statistics
        matchCoupon.usedCount = (matchCoupon.usedCount || 0) + 1;
        if (!matchCoupon.usedBy) {
          matchCoupon.usedBy = {};
        }
        matchCoupon.usedBy[String(chatId)] = (matchCoupon.usedBy[String(chatId)] || 0) + 1;
        
        // Update coupons state and save
        const updatedCoupons = couponsList.map((c: any) => c.code === inputCode ? matchCoupon : c);
        db.updateState({ coupons: updatedCoupons });

        // Clean up session
        userSession.delete(chatId);

        bot!.sendMessage(chatId, `🎉 <b>تبریک! کد هدیه با موفقیت فعال شد.</b>\n\n` +
          `💰 مبلغ <b>${giftAmount.toLocaleString()}</b> تومان به موجودی حساب شما افزوده شد.\n` +
          `💳 موجودی جدید حساب شما: <b>${user.balance.toLocaleString()}</b> تومان`, { parse_mode: 'HTML' });
      } else {
        bot!.sendMessage(chatId, '❌ کاربر پیدا نشد.');
      }
      return;
    }

    if (userSg && (userSg.action === 'awaiting_custom_config_name' || userSg.action === 'awaiting_config_name') && text && !text.startsWith('/')) {
      const { productId, couponCode } = userSg;
      
      const customName = sanitizeCustomConfigName(text);

      if (!customName) {
        bot!.sendMessage(chatId, '❌ نام وارد شده معتبر نیست. لطفاً یک نام شامل حروف انگلیسی یا عدد وارد بفرمایید (یا برای انصراف دکمه زیر را بزنید):', {
          reply_markup: {
            inline_keyboard: [
              [{ text: '❌ انصراف از خرید', callback_data: 'cancel_purchase' }]
            ]
          }
        });
        return; 
      }

      userSession.delete(chatId);
      const product = (state.products || []).find(p => p && String(p.id) === String(productId));
      if (!product) {
        bot!.sendMessage(chatId, '❌ محصول پیدا نشد.');
        return;
      }

      executePurchase(chatId, product, couponCode, customName).catch(e => {
        console.error('[Purchase Error]', e);
      });
      return;
    }

    if (userSg && userSg.action && userSg.action.startsWith('awaiting_coupon_for_') && text && !text.startsWith('/')) {
      const productId = userSg.action.replace('awaiting_coupon_for_', '');
      userSession.delete(chatId);
      
      const product = state.products.find(p => p && p.id === productId);
      if (!product) {
        bot!.sendMessage(chatId, '❌ محصول پیدا نشد.');
        return;
      }

      const inputCoupon = text.trim().toUpperCase();
      const couponsList = state.coupons || [];
      const matchCoupon = couponsList.find((c: any) => c.code === inputCoupon && !c.giftAmount);
      
      let isValid = true;
      if (matchCoupon) {
        if (matchCoupon.expirationDate && new Date(matchCoupon.expirationDate) < new Date()) {
          isValid = false; // Expired
        }
        if (matchCoupon.maxUsage && matchCoupon.usedCount !== undefined && matchCoupon.usedCount >= matchCoupon.maxUsage) {
          isValid = false; // Max total usage reached
        }
        if (matchCoupon.maxUsagePerUser && matchCoupon.usedBy) {
          const userUsage = matchCoupon.usedBy[String(chatId)] || 0;
          if (userUsage >= matchCoupon.maxUsagePerUser) {
            isValid = false; // Max per-user usage reached
          }
        }
      } else {
        isValid = false;
      }

      if (!isValid) {
        bot!.sendMessage(chatId, `❌ کد تخفیف *${inputCoupon}* نامعتبر، منقضی شده یا ظرفیت آن تکمیل شده است.`, {
          parse_mode: 'Markdown',
          reply_markup: {
            inline_keyboard: [
              [
                { text: '🎫 تلاش مجدد', callback_data: `enter_coupon_${productId}` },
                { text: '🛒 خرید بدون تخفیف', callback_data: `buy_now_${productId}` }
              ],
              [{ text: '❌ انصراف از خرید', callback_data: 'cancel_purchase' }]
            ]
          }
        });
      } else {
        const discountPercent = matchCoupon.discountPercent;
        const finalPrice = Math.max(0, Math.round(product.price * (1 - discountPercent / 100)));
        
        bot!.sendMessage(chatId, `🎉 کد تخفیف *${inputCoupon}* با موفقیت اعمال شد!\n\n🎁 تخفیف: *%${discountPercent}*\n💰 قیمت اصلی: ~${product.price.toLocaleString()}~ تومان\n💵 قیمت نهایی خرید: *${finalPrice.toLocaleString()}* تومان`, {
          parse_mode: 'Markdown',
          reply_markup: {
            inline_keyboard: [
              [{ text: `🛒 تایید خرید و پرداخت (${finalPrice.toLocaleString()} تومان)`, callback_data: `buy_now_with_coupon_${productId}_${inputCoupon}`, style: 'success' }],
              [{ text: '❌ انصراف از خرید', callback_data: 'cancel_purchase', style: 'danger' }]
            ]
          }
        });
      }
      return;
    }

    // Check if user is admin and bot waiting for plain text inputs
    const sessionType = adminSession.get(chatId);

    if (isAdmin && sessionType && text && !text.startsWith('/')) {
      adminSession.delete(chatId);
      
      if (sessionType.startsWith('reject_reason_')) {
        const payload = sessionType.replace('reject_reason_', '');
        const parts = payload.split('_');
        const targetChatId = parseInt(parts[0]);
        const fileId = parts[1] || '';

        const reasonText = text.trim();

        // 1. Send failure notice with the reason
        const userMsg = `❌ *رسید پرداخت کارت به کارت شما رد شد.*\n\n⚠️ *دلیل رد:* ${reasonText}\n\nلطفاً اطلاعات تراکنش را بررسی نموده یا با پشتیبانی در ارتباط باشید.`;
        
        if (fileId) {
          // Send photo with message as caption
          bot!.sendPhoto(targetChatId, fileId, {
            caption: userMsg,
            parse_mode: 'Markdown'
          }).catch(err => {
            console.error(`Failed to send reject photo to customer ${targetChatId}:`, err.message);
            // Fallback to text message if photo send failed
            bot!.sendMessage(targetChatId, userMsg, { parse_mode: 'Markdown' }).catch(() => {});
          });
        } else {
          bot!.sendMessage(targetChatId, userMsg, { parse_mode: 'Markdown' }).catch(() => {});
        }

        bot!.sendMessage(chatId, `✅ فیش کاربر \`${targetChatId}\` رد شد و دلیل برای ایشان به همراه عکس فیش ارسال گردید:\n\n*${reasonText}*`, { parse_mode: 'Markdown' });
        return;
      }

      if (sessionType === 'set_card_num') {
        state.cardNumber = text.trim();
        db.updateState({ cardNumber: state.cardNumber });
        bot!.sendMessage(chatId, `✅ شماره کارت با موفقیت به \`${text}\` تغییر یافت.`, { parse_mode: 'Markdown' });
        sendCardSettingsMenu(chatId);
        return;
      }
      if (sessionType === 'set_card_name') {
        state.cardHolder = text.trim();
        db.updateState({ cardHolder: state.cardHolder });
        bot!.sendMessage(chatId, `✅ نام دارنده حساب با موفقیت به *${text}* تغییر یافت.`, { parse_mode: 'Markdown' });
        sendCardSettingsMenu(chatId);
        return;
      }

      if (sessionType === 'set_p_url') {
        state.panel = state.panel || {};
        state.panel.url = text.trim();
        db.updateState({ panel: state.panel });
        bot!.sendMessage(chatId, `✅ آدرس پنل به <code>${escapeHtml(text)}</code> تغییر یافت.`, { parse_mode: 'HTML' });
        sendSanaeiConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p_user') {
        state.panel = state.panel || {};
        state.panel.username = text.trim();
        db.updateState({ panel: state.panel });
        bot!.sendMessage(chatId, '✅ نام کاربری ورود به پنل با موفقیت ویرایش شد.');
        sendSanaeiConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p_pass') {
        state.panel = state.panel || {};
        state.panel.password = text.trim();
        db.updateState({ panel: state.panel });
        bot!.sendMessage(chatId, '✅ رمز عبور ورود به پنل با موفقیت بروزرسانی شد.');
        sendSanaeiConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p_apikey') {
        state.panel = state.panel || {};
        state.panel.apiKey = text.trim();
        db.updateState({ panel: state.panel });
        bot!.sendMessage(chatId, '✅ کلید API-Key پنل با موفقیت ذخیره و فعال شد.');
        sendSanaeiConnectionMenu(chatId);
        return;
      }

      if (sessionType === 'set_reb_url') {
        state.rebeccaPanel = state.rebeccaPanel || {};
        state.rebeccaPanel.url = text.trim();
        db.updateState({ rebeccaPanel: state.rebeccaPanel });
        bot!.sendMessage(chatId, `✅ آدرس پنل ربکا با موفقیت به <code>${escapeHtml(text.trim())}</code> تغییر یافت.`, { parse_mode: 'HTML' });
        sendRebeccaConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_reb_user') {
        state.rebeccaPanel = state.rebeccaPanel || {};
        state.rebeccaPanel.username = text.trim();
        db.updateState({ rebeccaPanel: state.rebeccaPanel });
        bot!.sendMessage(chatId, '✅ نام کاربری پنل ربکا با موفقیت ذخیره شد.');
        sendRebeccaConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_reb_pass') {
        state.rebeccaPanel = state.rebeccaPanel || {};
        state.rebeccaPanel.password = text.trim();
        db.updateState({ rebeccaPanel: state.rebeccaPanel });
        bot!.sendMessage(chatId, '✅ رمز عبور پنل ربکا با موفقیت ذخیره شد.');
        sendRebeccaConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_reb_apikey') {
        state.rebeccaPanel = state.rebeccaPanel || {};
        state.rebeccaPanel.apiKey = text.trim();
        db.updateState({ rebeccaPanel: state.rebeccaPanel });
        bot!.sendMessage(chatId, '✅ کلید API-Key پنل ربکا با موفقیت ذخیره شد.');
        sendRebeccaConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_reb_suburl') {
        state.rebeccaPanel = state.rebeccaPanel || {};
        state.rebeccaPanel.subUrlBase = text.trim();
        db.updateState({ rebeccaPanel: state.rebeccaPanel });
        bot!.sendMessage(chatId, `✅ دامنه پایه ساب ربکا با موفقیت به <code>${escapeHtml(text.trim())}</code> تغییر یافت.`, { parse_mode: 'HTML' });
        sendRebeccaConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_reb_service') {
        const val = parseInt(text.trim());
        if (isNaN(val)) {
          bot!.sendMessage(chatId, '❌ مقدار وارد شده برای شناسه سرویس باید یک عدد صحیح باشد (مثلاً 1 یا 2).');
          sendRebeccaConnectionMenu(chatId);
          return;
        }
        state.rebeccaPanel = state.rebeccaPanel || {};
        state.rebeccaPanel.serviceId = val;
        db.updateState({ rebeccaPanel: state.rebeccaPanel });
        bot!.sendMessage(chatId, `✅ شناسه سرویس پیش‌فرض ربکا با موفقیت به <code>${val}</code> تنظیم شد.`, { parse_mode: 'HTML' });
        sendRebeccaConnectionMenu(chatId);
        return;
      }

      if (sessionType === 'set_mo_url') {
        state.mroceanPanel = state.mroceanPanel || {};
        state.mroceanPanel.url = text.trim();
        db.updateState({ mroceanPanel: state.mroceanPanel });
        bot!.sendMessage(chatId, `✅ آدرس پنل نمایندگی مستر اوشن با موفقیت به <code>${escapeHtml(text.trim())}</code> تغییر یافت.`, { parse_mode: 'HTML' });
        sendMrOceanConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_mo_user') {
        state.mroceanPanel = state.mroceanPanel || {};
        state.mroceanPanel.username = text.trim();
        db.updateState({ mroceanPanel: state.mroceanPanel });
        bot!.sendMessage(chatId, '✅ نام کاربری نمایندگی مستر اوشن با موفقیت ذخیره شد.');
        sendMrOceanConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_mo_pass') {
        state.mroceanPanel = state.mroceanPanel || {};
        state.mroceanPanel.password = text.trim();
        db.updateState({ mroceanPanel: state.mroceanPanel });
        bot!.sendMessage(chatId, '✅ رمز عبور پنل مستر اوشن با موفقیت ذخیره شد.');
        sendMrOceanConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_mo_apikey') {
        state.mroceanPanel = state.mroceanPanel || {};
        state.mroceanPanel.apiKey = text.trim();
        db.updateState({ mroceanPanel: state.mroceanPanel });
        bot!.sendMessage(chatId, '✅ کلید API / Reseller Key مستر اوشن با موفقیت ذخیره شد.');
        sendMrOceanConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_mo_serviceid') {
        const val = parseInt(text.trim());
        if (isNaN(val)) {
          bot!.sendMessage(chatId, '❌ مقدار وارد شده برای شناسه سرویس باید یک عدد صحیح باشد (مثلاً 347).');
          sendMrOceanConnectionMenu(chatId);
          return;
        }
        state.mroceanPanel = state.mroceanPanel || {};
        state.mroceanPanel.serviceId = val;
        db.updateState({ mroceanPanel: state.mroceanPanel });
        bot!.sendMessage(chatId, `✅ شناسه سرویس (Service ID) مستر اوشن با موفقیت به <code>${val}</code> تنظیم شد.`, { parse_mode: 'HTML' });
        sendMrOceanConnectionMenu(chatId);
        return;
      }

      if (sessionType === 'set_p4_url') {
        state.panel4 = state.panel4 || {};
        state.panel4.url = text.trim();
        db.updateState({ panel4: state.panel4 });
        bot!.sendMessage(chatId, `✅ آدرس پنل ۴ با موفقیت به <code>${escapeHtml(text.trim())}</code> تغییر یافت.`, { parse_mode: 'HTML' });
        sendPanel4ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p4_user') {
        state.panel4 = state.panel4 || {};
        state.panel4.username = text.trim();
        db.updateState({ panel4: state.panel4 });
        bot!.sendMessage(chatId, '✅ نام کاربری پنل ۴ با موفقیت ذخیره شد.');
        sendPanel4ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p4_pass') {
        state.panel4 = state.panel4 || {};
        state.panel4.password = text.trim();
        db.updateState({ panel4: state.panel4 });
        bot!.sendMessage(chatId, '✅ رمز عبور پنل ۴ با موفقیت ذخیره شد.');
        sendPanel4ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p4_apikey') {
        state.panel4 = state.panel4 || {};
        state.panel4.apiKey = text.trim() === '0' ? '' : text.trim();
        db.updateState({ panel4: state.panel4 });
        bot!.sendMessage(chatId, '✅ کلید API Key پنل ۴ با موفقیت بروزرسانی شد.');
        sendPanel4ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p4_suburl') {
        state.panel4 = state.panel4 || {};
        state.panel4.subUrlBase = text.trim() === '0' ? '' : text.trim();
        db.updateState({ panel4: state.panel4 });
        bot!.sendMessage(chatId, `✅ آدرس پایه سابسکریپشن پنل ۴ با موفقیت بروزرسانی شد.`);
        sendPanel4ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p4_inbound') {
        const val = parseInt(text.trim());
        if (isNaN(val) || val <= 0) {
          bot!.sendMessage(chatId, '❌ شناسه سرویس پنل ۴ باید یک عدد صحیح مثبت باشد (مثلاً 4).');
          sendPanel4ConnectionMenu(chatId);
          return;
        }
        state.panel4 = state.panel4 || {};
        state.panel4.inboundId = val;
        state.panel4.inboundIds = [val];
        db.updateState({ panel4: state.panel4 });
        bot!.sendMessage(chatId, `✅ شناسه سرویس پیش‌فرض پنل ۴ به <code>${val}</code> تنظیم شد.`, { parse_mode: 'HTML' });
        sendPanel4ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'p4_bulk_add_days' || sessionType === 'p4_bulk_sub_days') {
        const days = parseInt(text.trim());
        if (isNaN(days) || days <= 0) {
          bot!.sendMessage(chatId, '❌ تعداد روز وارد شده معتبر نیست. لطفاً یک عدد صحیح بزرگتر از ۰ ارسال کنید.');
          sendPanel4ConnectionMenu(chatId);
          return;
        }
        const mode = sessionType === 'p4_bulk_sub_days' ? 'remove' : 'add';
        bot!.sendMessage(chatId, `⏳ در حال ${mode === 'add' ? 'افزودن' : 'کسر'} ${days} روز روی اشتراک‌های پنل ۴...`);
        try {
          const res = await panel4.bulkModifyExpire(days, mode, false, false);
          bot!.sendMessage(chatId, `✅ <b>عملیات زمانی پنل ۴ انجام شد</b>\n\n📊 تعداد اشتراک‌های تحت تأثیر: <b>${res.affected}</b>\n💬 پیام سرور: <code>${escapeHtml(res.message)}</code>`, { parse_mode: 'HTML' });
        } catch (err: any) {
          bot!.sendMessage(chatId, `❌ خطا در عملیات زمانی پنل ۴: ${escapeHtml(err.message || String(err))}`, { parse_mode: 'HTML' });
        }
        sendPanel4ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'p4_bulk_add_gb' || sessionType === 'p4_bulk_sub_gb') {
        const gb = parseInt(text.trim());
        if (isNaN(gb) || gb <= 0) {
          bot!.sendMessage(chatId, '❌ مقدار گیگابایت وارد شده معتبر نیست. لطفاً یک عدد صحیح بزرگتر از ۰ ارسال کنید.');
          sendPanel4ConnectionMenu(chatId);
          return;
        }
        const mode = sessionType === 'p4_bulk_sub_gb' ? 'remove' : 'add';
        bot!.sendMessage(chatId, `⏳ در حال ${mode === 'add' ? 'افزودن' : 'کسر'} ${gb} گیگابایت روی اشتراک‌های پنل ۴...`);
        try {
          const res = await panel4.bulkModifyUsage(gb, mode, false);
          bot!.sendMessage(chatId, `✅ <b>عملیات حجمی پنل ۴ انجام شد</b>\n\n📊 تعداد اشتراک‌های تحت تأثیر: <b>${res.affected}</b>\n💬 پیام سرور: <code>${escapeHtml(res.message)}</code>`, { parse_mode: 'HTML' });
        } catch (err: any) {
          bot!.sendMessage(chatId, `❌ خطا در عملیات حجمی پنل ۴: ${escapeHtml(err.message || String(err))}`, { parse_mode: 'HTML' });
        }
        sendPanel4ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p5_url') {
        state.panel5 = state.panel5 || {};
        state.panel5.url = text.trim();
        db.updateState({ panel5: state.panel5 });
        panel5.invalidateCaches();
        bot!.sendMessage(chatId, `✅ آدرس پنل ۵ (پاسارگاد) با موفقیت به <code>${escapeHtml(text.trim())}</code> تغییر یافت.`, { parse_mode: 'HTML' });
        await sendPanel5ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p5_user') {
        state.panel5 = state.panel5 || {};
        state.panel5.username = text.trim();
        db.updateState({ panel5: state.panel5 });
        panel5.invalidateCaches();
        bot!.sendMessage(chatId, '✅ نام کاربری پنل ۵ (پاسارگاد) با موفقیت ذخیره شد.');
        await sendPanel5ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p5_pass') {
        state.panel5 = state.panel5 || {};
        state.panel5.password = text.trim();
        db.updateState({ panel5: state.panel5 });
        panel5.invalidateCaches();
        bot!.sendMessage(chatId, '✅ رمز عبور پنل ۵ (پاسارگاد) با موفقیت ذخیره شد.');
        await sendPanel5ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p5_apikey') {
        state.panel5 = state.panel5 || {};
        state.panel5.apiKey = text.trim() === '0' ? '' : text.trim();
        db.updateState({ panel5: state.panel5 });
        panel5.invalidateCaches();
        bot!.sendMessage(chatId, '✅ کلید API Key پنل ۵ (پاسارگاد) با موفقیت بروزرسانی شد.');
        await sendPanel5ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p5_suburl') {
        state.panel5 = state.panel5 || {};
        state.panel5.subUrlBase = text.trim() === '0' ? '' : text.trim();
        db.updateState({ panel5: state.panel5 });
        panel5.invalidateCaches();
        bot!.sendMessage(chatId, `✅ آدرس پایه سابسکریپشن پنل ۵ با موفقیت بروزرسانی شد.`);
        await sendPanel5ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p5_inbound') {
        const val = parseInt(text.trim());
        if (isNaN(val) || val <= 0) {
          bot!.sendMessage(chatId, '❌ شناسه گروه پنل ۵ باید یک عدد صحیح مثبت باشد (مثلاً 24).');
          await sendPanel5ConnectionMenu(chatId);
          return;
        }
        state.panel5 = state.panel5 || {};
        state.panel5.inboundId = val;
        state.panel5.inboundIds = [val];
        db.updateState({ panel5: state.panel5 });
        bot!.sendMessage(chatId, `✅ شناسه گروه پیش‌فرض پنل ۵ به <code>${val}</code> تنظیم شد.`, { parse_mode: 'HTML' });
        await sendPanel5ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p6_url') {
        state.panel6 = state.panel6 || {};
        state.panel6.url = text.trim();
        db.updateState({ panel6: state.panel6 });
        panel6.invalidateCaches();
        bot!.sendMessage(chatId, `✅ آدرس پنل ۶ (پاسارگاد ۲) با موفقیت به <code>${escapeHtml(text.trim())}</code> تغییر یافت.`, { parse_mode: 'HTML' });
        await sendPanel6ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p6_user') {
        state.panel6 = state.panel6 || {};
        state.panel6.username = text.trim();
        db.updateState({ panel6: state.panel6 });
        panel6.invalidateCaches();
        bot!.sendMessage(chatId, '✅ نام کاربری پنل ۶ (پاسارگاد ۲) با موفقیت ذخیره شد.');
        await sendPanel6ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p6_pass') {
        state.panel6 = state.panel6 || {};
        state.panel6.password = text.trim();
        db.updateState({ panel6: state.panel6 });
        panel6.invalidateCaches();
        bot!.sendMessage(chatId, '✅ رمز عبور پنل ۶ (پاسارگاد ۲) با موفقیت ذخیره شد.');
        await sendPanel6ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p6_apikey') {
        state.panel6 = state.panel6 || {};
        state.panel6.apiKey = text.trim() === '0' ? '' : text.trim();
        db.updateState({ panel6: state.panel6 });
        panel6.invalidateCaches();
        bot!.sendMessage(chatId, '✅ کلید API Key پنل ۶ (پاسارگاد ۲) با موفقیت بروزرسانی شد.');
        await sendPanel6ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p6_suburl') {
        state.panel6 = state.panel6 || {};
        state.panel6.subUrlBase = text.trim() === '0' ? '' : text.trim();
        db.updateState({ panel6: state.panel6 });
        panel6.invalidateCaches();
        bot!.sendMessage(chatId, `✅ آدرس پایه سابسکریپشن پنل ۶ (پاسارگاد ۲) با موفقیت بروزرسانی شد.`);
        await sendPanel6ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p6_inbound') {
        const val = parseInt(text.trim());
        if (isNaN(val) || val <= 0) {
          bot!.sendMessage(chatId, '❌ شناسه گروه پنل ۶ باید یک عدد صحیح مثبت باشد (مثلاً 24).');
          await sendPanel6ConnectionMenu(chatId);
          return;
        }
        state.panel6 = state.panel6 || {};
        state.panel6.inboundId = val;
        state.panel6.inboundIds = [val];
        db.updateState({ panel6: state.panel6 });
        bot!.sendMessage(chatId, `✅ شناسه گروه پیش‌فرض پنل ۶ به <code>${val}</code> تنظیم شد.`, { parse_mode: 'HTML' });
        await sendPanel6ConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_p_inbound') {
        const val = parseInt(text.trim());
        if (isNaN(val)) {
          bot!.sendMessage(chatId, '❌ مقدار وارد شده باید یک عدد صحیح باشد.');
          sendSanaeiConnectionMenu(chatId);
          return;
        }
        state.panel.inboundId = val;
        db.updateState({ panel: state.panel });
        bot!.sendMessage(chatId, `✅ شناسه اینباند با موفقیت به \`${val}\` تغییر یافت.`, { parse_mode: 'Markdown' });
        sendSanaeiConnectionMenu(chatId);
        return;
      }
      if (sessionType === 'set_t_inbound') {
        const val = text.trim();
        if (val === '0' || val.toLowerCase() === 'none' || val.toLowerCase() === 'عمومی') {
          db.updateState({ freeTestInboundId: undefined });
          bot!.sendMessage(chatId, '✅ اینباند تست رایگان به عمومی (اینباند پیش‌فرض متصل به پنل) بازگردانی شد.');
        } else {
          const parsedId = parseInt(val);
          if (isNaN(parsedId)) {
            bot!.sendMessage(chatId, '❌ شناسه اینباند باید یک عدد صحیح باشد یا برای بازگردانی به آیدی عمومی عبارت 0 را ارسال کنید.');
            sendTestSettingsMenu(chatId);
            return;
          }
          db.updateState({ freeTestInboundId: parsedId });
          bot!.sendMessage(chatId, `✅ اینباند اختصاصی تست با موفقیت به شناسه \`${parsedId}\` تغییر یافت.`, { parse_mode: 'Markdown' });
        }
        sendTestSettingsMenu(chatId);
        return;
      }
      if (sessionType === 'set_support_id') {
        const username = text.trim().replace(/^@/, '');
        db.updateState({ supportUsername: username });
        bot!.sendMessage(chatId, `✅ آیدی پشتیبانی با موفقیت به *@${username}* ذخیره شد.`, { parse_mode: 'Markdown' });
        sendAdminMainMenu(chatId);
        return;
      }
      if (sessionType === 'add_coupon') {
        const parts = text.split(',');
        if (parts.length < 2) {
          bot!.sendMessage(chatId, '❌ فرمت اشتباه است. الگو: `کد,درصد,...`');
          sendCouponsMenu(chatId);
          return;
        }
        const code = parts[0].trim().toUpperCase();
        const percent = parseInt(parts[1].trim());
        if (isNaN(percent) || percent <= 0 || percent > 100) {
          bot!.sendMessage(chatId, '❌ درصد تخفیف باید عددی بین ۱ تا ۱۰۰ باشد.');
          sendCouponsMenu(chatId);
          return;
        }

        const maxUsage = parts[2] && parts[2].trim() ? parseInt(parts[2].trim()) : undefined;
        const maxUsagePerUser = parts[3] && parts[3].trim() ? parseInt(parts[3].trim()) : undefined;
        let expirationDate = undefined;
        if (parts[4] && parts[4].trim()) {
           const days = parseInt(parts[4].trim());
           if (!isNaN(days) && days > 0) {
              const d = new Date();
              d.setDate(d.getDate() + days);
              expirationDate = d.toISOString();
           }
        }

        const couponsList = state.coupons || [];
        const existing = couponsList.find((c: any) => c.code === code);
        
        let newCoupon = {
           code, 
           discountPercent: percent,
           maxUsage: !isNaN(maxUsage as any) ? maxUsage : undefined,
           maxUsagePerUser: !isNaN(maxUsagePerUser as any) ? maxUsagePerUser : undefined,
           expirationDate,
           usedCount: existing ? existing.usedCount : 0,
           usedBy: existing ? existing.usedBy : {}
        };

        if (existing) {
          Object.assign(existing, newCoupon);
        } else {
          couponsList.push(newCoupon);
        }
        db.updateState({ coupons: couponsList });
        bot!.sendMessage(chatId, `✅ کد تخفیف *${code}* با تخفیف %${percent} با موفقیت ثبت/بروزرسانی شد.`, { parse_mode: 'Markdown' });
        sendCouponsMenu(chatId);
        return;
      }
      if (sessionType === 'gift_draft_code') {
        const draft = giftCodeDrafts.get(chatId) || {};
        draft.code = text.trim().toUpperCase();
        giftCodeDrafts.set(chatId, draft);
        adminSession.delete(chatId);
        sendGiftCodeDraftMenu(chatId);
        return;
      }
      if (sessionType === 'gift_draft_amount') {
        const amt = parseInt(text.trim());
        if (isNaN(amt) || amt <= 0) {
          bot!.sendMessage(chatId, '❌ مبلغ وارد شده نامعتبر است. لطفاً یک عدد بزرگتر از ۰ وارد کنید.');
          return;
        }
        const draft = giftCodeDrafts.get(chatId) || {};
        draft.giftAmount = amt;
        giftCodeDrafts.set(chatId, draft);
        adminSession.delete(chatId);
        sendGiftCodeDraftMenu(chatId);
        return;
      }
      if (sessionType === 'gift_draft_max') {
        const max = parseInt(text.trim());
        if (isNaN(max) || max < 0) {
          bot!.sendMessage(chatId, '❌ مقدار وارد شده نامعتبر است. عدد مثبت یا ۰ برای نامحدود وارد کنید.');
          return;
        }
        const draft = giftCodeDrafts.get(chatId) || {};
        draft.maxUsage = max > 0 ? max : undefined;
        giftCodeDrafts.set(chatId, draft);
        adminSession.delete(chatId);
        sendGiftCodeDraftMenu(chatId);
        return;
      }
      if (sessionType === 'gift_draft_per_user') {
        const perUser = parseInt(text.trim());
        if (isNaN(perUser) || perUser <= 0) {
          bot!.sendMessage(chatId, '❌ مقدار وارد شده نامعتبر است. عدد بزرگتر از ۰ وارد کنید.');
          return;
        }
        const draft = giftCodeDrafts.get(chatId) || {};
        draft.maxUsagePerUser = perUser;
        giftCodeDrafts.set(chatId, draft);
        adminSession.delete(chatId);
        sendGiftCodeDraftMenu(chatId);
        return;
      }
      if (sessionType === 'gift_draft_exp') {
        const days = parseInt(text.trim());
        if (isNaN(days) || days < 0) {
          bot!.sendMessage(chatId, '❌ مقدار وارد شده نامعتبر است. عدد مثبت یا ۰ برای نامحدود وارد کنید.');
          return;
        }
        const draft = giftCodeDrafts.get(chatId) || {};
        draft.expirationDays = days > 0 ? days : undefined;
        giftCodeDrafts.set(chatId, draft);
        adminSession.delete(chatId);
        sendGiftCodeDraftMenu(chatId);
        return;
      }
      if (sessionType === 'admin_broadcast') {
        bot!.sendMessage(chatId, '⏳ در حال ارسال پیام همگانی به تمام اعضا...');
        try {
          const stats = await sendBroadcast(text);
          bot!.sendMessage(chatId, `✅ پیام همگانی با موفقیت برای تمامی کاربران ارسال شد.\n\nتعداد موفق: *${stats.successCount}*\nتعداد خطا: *${stats.failCount}*`, { parse_mode: 'Markdown' });
        } catch (err: any) {
          bot!.sendMessage(chatId, `❌ خطا در ارسال پیام همگانی: ${err.message}`);
        }
        sendAdminMainMenu(chatId);
        return;
      }
      if (sessionType === 'search_user') {
        const queryCleaned = text.trim()
          .replace(/[۰-۹]/g, d => String.fromCharCode(d.charCodeAt(0) - 1728))
          .replace(/[٠-٩]/g, d => String.fromCharCode(d.charCodeAt(0) - 1632));
        const queryStr = normalizePersianText(queryCleaned.replace(/^@/, ''));
        const matched = state.users.filter(u => {
          const uId = String(u.chatId);
          const uUsername = normalizePersianText(u.username || '');
          const uNickname = normalizePersianText(u.nickname || '');
          return uId.includes(queryStr) || uUsername.includes(queryStr) || uNickname.includes(queryStr);
        });

        if (matched.length === 0) {
          bot!.sendMessage(chatId, '❌ هیچ کاربری منطبق با جستجوی شما یافت نشد.');
        } else {
          bot!.sendMessage(chatId, `🔍 <b>نتایج جستجوی کاربر</b> (${matched.length} مورد یافت شد):`, { parse_mode: 'HTML' });
          matched.forEach((u, i) => {
            const role = u.isSeller ? 'همکار فروشنده' : 'کاربر عادی';
            const msgText = `👤 <b>کاربر ${i+1}:</b>\n` +
              `🆔 شناسه: <code>${u.chatId}</code>\n` +
              `💬 یوزرنیم: ${u.username ? '@' + u.username : 'ندارد'}\n` +
              `📝 نیک‌نیم: ${u.nickname || 'ثبت نشده'}\n` +
              `💰 موجودی: ${Math.floor(u.balance || 0).toLocaleString()} تومان\n` +
              `👥 زیرمجموعه‌ها: ${u.referralsMade || 0} نفر\n` +
              `⚡ نقش: <b>${role}</b>\n` +
              `📅 تاریخ عضویت: ${u.registeredAt ? new Date(u.registeredAt).toLocaleDateString('fa-IR') : 'نامشخص'}`;

            const inlineKeyboard = [
              [
                { text: '📅 فروش روزانه (امروز)', callback_data: `user_rep_daily_${u.chatId}` },
                { text: '🗓 فروش ماهانه', callback_data: `user_rep_monthly_${u.chatId}` }
              ],
              [
                { text: '🧾 صورتحساب حسابداری', callback_data: `user_rep_statement_${u.chatId}` },
                { text: '📊 گزارش کامل عملکرد', callback_data: `user_rep_overview_${u.chatId}` }
              ],
              [
                { text: '🟢 افزایش موجودی/واریزی', callback_data: `add_bal_${u.chatId}` },
                { text: '🔴 کاهش موجودی', callback_data: `sub_bal_${u.chatId}` }
              ],
              [
                { text: '🔄 تغییر نقش', callback_data: `toggle_role_${u.chatId}` },
                { text: '🗑 حذف اکانت', callback_data: `del_user_${u.chatId}` }
              ],
              [
                { text: '💬 ارسال پیام مستقیم', callback_data: `send_msg_user_${u.chatId}` }
              ]
            ];
            bot!.sendMessage(chatId, msgText, { 
              parse_mode: 'HTML', 
              reply_markup: { inline_keyboard: inlineKeyboard }
            }).catch(e => console.error("Search failed: ", e.message));
          });
        }
        return;
      }
      if (sessionType === 'search_config') {
        const queryStr = text.trim().toLowerCase();
        let foundPurchases: any[] = [];
        state.users.forEach(u => {
          const purchases = u.purchases || [];
          purchases.forEach(p => {
            if (p.name.toLowerCase().includes(queryStr) || 
                p.subUrl.toLowerCase().includes(queryStr) || 
                p.id.toLowerCase().includes(queryStr)) {
              foundPurchases.push({ ...p, userChatId: u.chatId, userUsername: u.username });
            }
          });
        });

        if (foundPurchases.length === 0) {
          bot!.sendMessage(chatId, '❌ هیچ کانفیگ خریداری شده‌ای با این نام یا لینک در بانک اطلاعاتی منطبق نبود. در حال واکشی زنده پنل...');
          try {
            const inbounds = await xui.getInbounds();
            const liveMatches: string[] = [];
            for (const inbound of inbounds) {
              let settingsObj: any = {};
              try {
                settingsObj = JSON.parse(inbound.settings);
              } catch (e) {}
              const clients = settingsObj.clients || [];
              clients.forEach((c: any) => {
                if ((c.email && c.email.toLowerCase().includes(queryStr)) || 
                    (c.id && c.id.toLowerCase().includes(queryStr))) {
                  liveMatches.push(`📦 اینباند: \`${inbound.remark}\` (${inbound.port})\n📧 کلاینت: \`${c.email}\`\n🆔 شناسه کلاینت: \`${c.id}\``);
                }
              });
            }
            if (liveMatches.length > 0) {
              bot!.sendMessage(chatId, `🔍 *نتایج زنده از پنل X-UI*:\n\n${liveMatches.join('\n\n')}`, { parse_mode: 'Markdown' });
            } else {
              bot!.sendMessage(chatId, '❌ هیچ نتیجه زنده یا ثبتی یافت نشد.');
            }
          } catch (e: any) {
            bot!.sendMessage(chatId, `❌ خطا در واکشی زنده پنل: ${e.message}`);
          }
        } else {
          let reply = `🔍 *نتایج جستجوی کانفیگ* (${foundPurchases.length} یافت شد):\n\n`;
          foundPurchases.forEach((p, i) => {
            reply += `💎 کانفیگ ${i+1}:\n` +
              `📦 پکیج: *${p.name}*\n` +
              `👤 خریدار: \`${p.userChatId}\` ${p.userUsername ? '(@' + p.userUsername + ')' : ''}\n` +
              `📅 تاریخ خرید: ${new Date(p.createdAt).toLocaleDateString('fa-IR')}\n` +
              `📦 حجم: ${p.volumeGb} GB\n` +
              `⏳ اعتبار: ${p.durationDays} روز\n` +
              `🔗 لینک اشتراک:\n\`${p.subUrl}\`\n` +
              `----------------------------------\n`;
          });
          bot!.sendMessage(chatId, reply, { parse_mode: 'Markdown' });
        }
        sendUsersMenu(chatId);
        return;
      }
      if (sessionType === 'set_t_volume') {
        const val = parseFloat(text.trim());
        if (isNaN(val)) {
          bot!.sendMessage(chatId, '❌ مقدار حجم وارد شده معتبر نمی‌باشد.');
          sendTestSettingsMenu(chatId);
          return;
        }
        db.updateState({ freeTestVolumeGb: val });
        bot!.sendMessage(chatId, `✅ حجم اکانت تست رایگان به \`${val} گیگابایت\` تغییر یافت.`, { parse_mode: 'Markdown' });
        sendTestSettingsMenu(chatId);
        return;
      }
      if (sessionType === 'set_t_days') {
        const val = parseInt(text.trim());
        if (isNaN(val)) {
          bot!.sendMessage(chatId, '❌ مقدار زمان وارد شده معتبر نمی‌باشد.');
          sendTestSettingsMenu(chatId);
          return;
        }
        db.updateState({ freeTestDurationDays: val });
        bot!.sendMessage(chatId, `✅ زمان اکانت تست رایگان به \`${val} روز\` تغییر یافت.`, { parse_mode: 'Markdown' });
        sendTestSettingsMenu(chatId);
        return;
      }
      if (sessionType === 'set_reward_toman') {
        const val = parseInt(text.trim());
        if (isNaN(val)) {
          bot!.sendMessage(chatId, '❌ پاداش وارد شده معتبر نمی‌باشد.');
          sendTestSettingsMenu(chatId);
          return;
        }
        db.updateState({ referralRewardToman: val });
        bot!.sendMessage(chatId, `✅ پاداش معرفی با موفقیت به \`${val} تومان\` تغییر یافت.`, { parse_mode: 'Markdown' });
        sendTestSettingsMenu(chatId);
        return;
      }
      if (sessionType === 'add_prod') {
        const parts = text.split(',');
        if (parts.length < 4) {
          bot!.sendMessage(chatId, '❌ فرمت وارد شده اشتباه است. دوباره دکمه افزودن را بزنید و طبق الگو بفرستید.');
          sendProductsMenu(chatId);
          return;
        }
        const name = parts[0].trim();
        const price = parseInt(parts[1].trim());
        const volumeGb = parseFloat(parts[2].trim());
        const durationDays = parseInt(parts[3].trim());
        const inboundId = parts.length >= 5 ? (parseInt(parts[4].trim()) || undefined) : undefined;

        if (isNaN(price) || isNaN(volumeGb) || isNaN(durationDays)) {
          bot!.sendMessage(chatId, '❌ مقادیر عددی پکیج نامعتبر است.');
          sendProductsMenu(chatId);
          return;
        }

        const newId = `p_${Date.now()}`;
        const activeMode = state.activePanelMode && state.activePanelMode !== 'xui' ? state.activePanelMode : 'sanaei';
        state.products.push({ id: newId, name, price, volumeGb, durationDays, inboundId, panelType: activeMode });
        db.updateState({ products: state.products });
        
        bot!.sendMessage(chatId, `✅ محصول جدید *${name}* با موفقیت تعریف شد.`, { parse_mode: 'Markdown' });
        sendProductsMenu(chatId);
        return;
      }
      if (sessionType.startsWith('send_direct_message_to_')) {
        const targetIdStr = sessionType.replace('send_direct_message_to_', '');
        const targetId = parseInt(targetIdStr);
        adminSession.delete(chatId);

        if (isNaN(targetId)) {
          bot!.sendMessage(chatId, '❌ شناسه کاربر نامعتبر است.');
          return;
        }

        const targetUser = db.getUser(targetId);
        if (!targetUser) {
          bot!.sendMessage(chatId, '❌ کاربر مورد نظر یافت نشد.');
          return;
        }

        const adminMessage = `🔔 <b>پیام جدید از مدیریت:</b>\n\n${text}`;
        bot!.sendMessage(targetId, adminMessage, { parse_mode: 'HTML' })
          .then(() => {
            bot!.sendMessage(chatId, `✅ پیام شما با موفقیت برای کاربر <code>${targetId}</code> ارسال شد.`, { parse_mode: 'HTML' });
          })
          .catch((e: any) => {
            bot!.sendMessage(chatId, `❌ خطا در ارسال پیام به کاربر: ${e.message}`);
          });
        return;
      }
      if (sessionType.startsWith('charge_direct_')) {
        const targetUid = parseInt(sessionType.replace('charge_direct_', ''));
        const amount = parseInt(text.trim());
        if (isNaN(amount) || amount <= 0) {
           bot!.sendMessage(chatId, '❌ مبلغ نامعتبر است. عملیات لغو شد.');
        } else {
           const targetUser = db.getUser(targetUid);
           if (targetUser) {
              if (targetUser.isSeller) {
                targetUser.totalPayments = (targetUser.totalPayments || 0) + amount;
                targetUser.debt = Math.max(0, (targetUser.debt || 0) - amount);
                applyPaygSettlementToUser(targetUser, amount, targetUser.debt === 0);
                recordUserTransaction(targetUser, {
                  type: 'payment',
                  direction: 'credit',
                  amount,
                  description: 'ثبت واریزی / پرداخت بدهی همکار توسط مدیریت'
                });
                db.saveUser(targetUser);
                checkPaygReactivation(targetUser).catch(console.error);
                bot!.sendMessage(chatId, `✅ مبلغ *${amount.toLocaleString()}* تومان به عنوان واریزی/پرداخت بدهی همکار با موفقیت ثبت شد.\n\n📉 بدهی باقیمانده فعلی: *${(targetUser.debt || 0).toLocaleString()}* تومان\n💳 مجموع کل پرداخت‌ها: *${(targetUser.totalPayments || 0).toLocaleString()}* تومان`, { parse_mode: 'Markdown' });

                const sellerChargeMsg = `🎉 <b>مبلغ ${amount.toLocaleString()} تومان توسط مدیریت به حساب پرداخت‌های شما منظور شد.</b>\n\n` +
                  `▫️ کل واریزی‌ها و تسویه‌ها: <b>${(targetUser.totalPayments || 0).toLocaleString()}</b> تومان\n` +
                  `▫️ بدهی باقیمانده شما به مدیریت: <b>${(targetUser.debt || 0).toLocaleString()}</b> تومان`;
                bot!.sendMessage(targetUid, sellerChargeMsg, { parse_mode: 'HTML' }).catch(() => {});
              } else {
                targetUser.balance = (targetUser.balance || 0) + amount;
                recordUserTransaction(targetUser, {
                  type: 'manual_credit',
                  direction: 'credit',
                  amount,
                  description: 'افزایش موجودی کیف پول توسط مدیریت'
                });
                db.saveUser(targetUser);
                checkPaygReactivation(targetUser).catch(console.error);
                bot!.sendMessage(chatId, `✅ موجودی کاربر با موفقیت مبلغ ${amount.toLocaleString()} تومان افزایش یافت.`);

                const manualChargeMsg = `🎉 <b>حساب کاربری شما توسط مدیریت مبلغ ${amount.toLocaleString()} تومان شارژ شد!</b>\n\n` +
                  `💰 موجودی جدید حساب شما: <b>${targetUser.balance.toLocaleString()}</b> تومان\n\n` +
                  `🛒 <b>هم‌اکنون با زدن دکمه زیر می‌توانید محصول یا سرویس مورد نظر خود را خریداری کنید:</b>`;
                bot!.sendMessage(targetUid, manualChargeMsg, { 
                  parse_mode: 'HTML',
                  reply_markup: {
                    inline_keyboard: [
                      [{ text: '🛍 خرید و ثبت سفارش', callback_data: 'buy_service_now', style: 'success' }]
                    ]
                  }
                }).catch(() => {});
              }
           }
        }
        adminSession.delete(chatId);
        return;
      }

      if (sessionType.startsWith('sub_direct_')) {
        const targetUid = parseInt(sessionType.replace('sub_direct_', ''));
        const amount = parseInt(text.trim());
        if (isNaN(amount) || amount <= 0) {
           bot!.sendMessage(chatId, '❌ مبلغ نامعتبر است. عملیات لغو شد.');
        } else {
           const targetUser = db.getUser(targetUid);
           if (targetUser) {
              if (targetUser.isSeller) {
                targetUser.totalPayments = Math.max(0, (targetUser.totalPayments || 0) - amount);
                targetUser.debt = (targetUser.debt || 0) + amount;
                recordUserTransaction(targetUser, {
                  type: 'manual_debit',
                  direction: 'debit',
                  amount,
                  description: 'کسر از پرداختی‌ها / افزایش بدهی همکار توسط مدیریت'
                });
                db.saveUser(targetUser);
                bot!.sendMessage(chatId, `✅ مبلغ ${amount.toLocaleString()} تومان از پرداختی‌های همکار کسر شد.\nبدهی جدید: ${(targetUser.debt || 0).toLocaleString()} تومان\nمجموع پرداختی‌ها: ${(targetUser.totalPayments || 0).toLocaleString()} تومان`);
              } else {
                targetUser.balance = (targetUser.balance || 0) - amount;
                recordUserTransaction(targetUser, {
                  type: 'manual_debit',
                  direction: 'debit',
                  amount,
                  description: 'کسر موجودی کیف پول توسط مدیریت'
                });
                db.saveUser(targetUser);
                bot!.sendMessage(chatId, `✅ موجودی کاربر با موفقیت مبلغ ${amount.toLocaleString()} تومان کاهش یافت.`);
              }
           }
        }
        adminSession.delete(chatId);
        return;
      }

      if (sessionType.startsWith('set_seller_limit_')) {
        const targetUid = parseInt(sessionType.replace('set_seller_limit_', ''));
        const inputStr = text.trim();
        const targetUser = db.getUser(targetUid);
        if (!targetUser) {
          bot!.sendMessage(chatId, '❌ همکار یافت نشد.');
        } else {
          const parsed = parseAmountInput(inputStr);
          if (parsed === null || parsed < 0) {
            bot!.sendMessage(
              chatId,
              '❌ مبلغ یا عبارت وارد شده نامعتبر است.\n\nشما می‌توانید مبلغ را به تومان ارسال کنید (مثلاً `4000000` یا `۴ میلیون` یا `4 ملیون`) یا برای سقف نامحدود عدد `0` یا کلمه «آزاد» را ارسال نمایید.',
              { parse_mode: 'Markdown' }
            );
          } else if (parsed === 0) {
            targetUser.isUnlimitedLimit = true;
            targetUser.debtLimit = 0;
            db.saveUser(targetUser);
            await syncAllUsersAndSellersFinancials();
            const updated = db.getUser(targetUid) || targetUser;
            await checkPaygReactivation(updated);
            bot!.sendMessage(chatId, `✅ سقف اعتبار همکار 👤 ${updated.username ? '@' + updated.username : updated.chatId} به صورت «سقف آزاد (نامحدود)» تنظیم گردید.`);
            bot!.sendMessage(updated.chatId, `📢 سقف اعتبار حساب کاربری شما توسط مدیریت به صورت آزاد (نامحدود) تنظیم گردید.`).catch(() => {});
            await sendDetailedSellerReport(chatId, targetUid, true);
          } else {
            targetUser.isUnlimitedLimit = false;
            targetUser.debtLimit = parsed;
            db.saveUser(targetUser);
            await syncAllUsersAndSellersFinancials();
            const updated = db.getUser(targetUid) || targetUser;
            await checkPaygReactivation(updated);

            const curDebt = updated.debt || 0;
            const remaining = Math.max(0, parsed - curDebt);
            let extraNote = '';
            if (remaining === 0 && curDebt >= parsed) {
              extraNote = `\n\n⚠️ *توجه*: بدهی فعلی همکار (*${curDebt.toLocaleString()}* تومان) به اندازه سقف تعیین شده یا بیشتر از آن است؛ لذا اعتبار باقیمانده فعلاً ۰ تومان است. در صورت تمایل می‌توانید سقف را بالاتر ببرید یا از گزینه «تسویه حساب» برای صفر کردن بدهی قبلی استفاده فرمایید.`;
            } else {
              extraNote = `\n▫️ اعتبار قابل خرید باقیمانده: *${remaining.toLocaleString()}* تومان`;
            }

            bot!.sendMessage(chatId, `✅ سقف اعتبار همکار 👤 ${updated.username ? '@' + updated.username : updated.chatId} با موفقیت به *${parsed.toLocaleString()}* تومان تغییر یافت.${extraNote}`, { parse_mode: 'Markdown' });
            bot!.sendMessage(updated.chatId, `📢 سقف اعتبار مجاز شما توسط مدیریت به *${parsed.toLocaleString()}* تومان بروزرسانی شد.`, { parse_mode: 'Markdown' }).catch(() => {});
            await sendDetailedSellerReport(chatId, targetUid, true);
          }
        }
        adminSession.delete(chatId);
        return;
      }

      if (sessionType === 'charge_user_bot') {
        const parts = text.trim().split(/\s+/);
        if (parts.length < 2) {
          bot!.sendMessage(chatId, '❌ فرمت وارد شده اشتباه است. لطفا شناسه کاربری/یوزرنیم و مبلغ را با فاصله بفرستید.');
          sendUsersMenu(chatId);
          return;
        }
        
        const queryTarget = parts[0];
        const amount = parseInt(parts[1]);
        
        if (isNaN(amount)) {
          bot!.sendMessage(chatId, '❌ مبلغ وارد شده معتبر نمی‌باشد.');
          sendUsersMenu(chatId);
          return;
        }

        let targetUser;
        if (/^\d+$/.test(queryTarget)) {
            targetUser = db.getUser(parseInt(queryTarget));
        } else {
            targetUser = db.getUserByUsername(queryTarget);
        }

        if (!targetUser) {
          bot!.sendMessage(chatId, '❌ کاربر مورد نظر یافت نشد.');
          sendUsersMenu(chatId);
          return;
        }

        if (targetUser.isSeller) {
          targetUser.totalPayments = (targetUser.totalPayments || 0) + amount;
          targetUser.debt = Math.max(0, (targetUser.debt || 0) - amount);
          applyPaygSettlementToUser(targetUser, amount, targetUser.debt === 0);
          db.saveUser(targetUser);
          checkPaygReactivation(targetUser).catch(console.error);
          bot!.sendMessage(chatId, `✅ مبلغ *${amount.toLocaleString()}* تومان به حساب پرداختی همکار 👤 ${targetUser.username ? '@' + targetUser.username : targetUser.chatId} منظور شد.\nبدهی باقیمانده: *${(targetUser.debt || 0).toLocaleString()}* تومان\nمجموع کل پرداخت‌ها: *${(targetUser.totalPayments || 0).toLocaleString()}* تومان`, { parse_mode: 'Markdown' });
          
          const sellerChargeMsg = `🎉 <b>مبلغ ${amount.toLocaleString()} تومان توسط مدیریت به حساب پرداختی شما منظور شد.</b>\n\nبدهی باقیمانده: <b>${(targetUser.debt || 0).toLocaleString()}</b> تومان`;
          bot!.sendMessage(targetUser.chatId, sellerChargeMsg, { parse_mode: 'HTML' }).catch(() => {});
        } else {
          targetUser.balance = (targetUser.balance || 0) + amount;
          db.saveUser(targetUser);
          checkPaygReactivation(targetUser).catch(console.error);
          bot!.sendMessage(chatId, `✅ حساب کاربر 👤 ${targetUser.username ? '@' + targetUser.username : targetUser.chatId} به مقدار *${amount.toLocaleString()}* تومان شارژ دسترسی یافت.`, { parse_mode: 'Markdown' });
          
          const chargeNotifyMsg = `🎉 <b>حساب کاربری شما توسط مدیریت مبلغ ${amount.toLocaleString()} تومان شارژ شد!</b>\n\n` +
            `💰 موجودی جدید حساب شما: <b>${targetUser.balance.toLocaleString()}</b> تومان\n\n` +
            `🛒 <b>هم‌اکنون با زدن دکمه زیر می‌توانید محصول یا سرویس مورد نظر خود را خریداری کنید:</b>`;
          bot!.sendMessage(targetUser.chatId, chargeNotifyMsg, { 
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [{ text: '🛍 خرید و ثبت سفارش', callback_data: 'buy_service_now', style: 'success' }]
              ]
            }
          }).catch(() => {});
        }

        sendUsersMenu(chatId);
        return;
      }
      if (sessionType === 'change_role_bot') {
        const parts = text.trim().split(/\s+/);
        const queryTarget = parts[0];
        const newNickname = parts.slice(1).join(' ').trim();
        
        let targetUser;
        if (/^\d+$/.test(queryTarget)) {
            targetUser = db.getUser(parseInt(queryTarget));
        } else {
            targetUser = db.getUserByUsername(queryTarget);
        }

        if (!targetUser) {
          bot!.sendMessage(chatId, '❌ کاربر مورد نظر یافت نشد. دقت کنید اگر از یوزرنیم استفاده می‌کنید، باید کاربر قبلاً حداقل یک‌بار ربات را Start کرده باشد تا شناسایی شود.');
          sendUsersMenu(chatId);
          return;
        }

        targetUser.isSeller = !targetUser.isSeller;
        if (targetUser.isSeller) {
          targetUser.debt = targetUser.debt || 0;
          targetUser.totalSales = targetUser.totalSales || 0;
          if (newNickname) {
            targetUser.nickname = newNickname;
          }
        }
        db.saveUser(targetUser);
        
        if (targetUser.isSeller && !newNickname) {
           adminSession.set(chatId, `set_nickname_${targetUser.chatId}`);
           bot!.sendMessage(chatId, `✅ کاربر 👤 ${targetUser.username ? '@' + targetUser.username : targetUser.chatId} به عنوان *همکار فروشنده* تعیین شد.\n\n📝 **حالا لطفاً فرمت نام گروه/نیک‌نیم این فروشنده را ارسال کنید:**\n\n_(این نام هنگام ساخت کانفیگ به ابتدای اسم‌ها اضافه می‌شود)_\nبرای رد کردن و استفاده از پیش‌فرض، کلمه \`رد\` را بفرستید.`, { parse_mode: 'Markdown' });
        } else {
           bot!.sendMessage(chatId, `✅ وضعیت فروشندگی کاربر 👤 ${targetUser.username ? '@' + targetUser.username : targetUser.chatId} به *${targetUser.isSeller ? 'همکار فروشنده' : 'کاربر عادی'}* تغییر یافت.${targetUser.isSeller && targetUser.nickname ? `\n🏷 نیک‌نیم (نام گروه در سرور): ${targetUser.nickname}` : ''}`, { parse_mode: 'Markdown' });
           sendUsersMenu(chatId);
        }
        bot!.sendMessage(targetUser.chatId, `✨ وضعیت کاربری شما تغییر کرد: نقش شما به *${targetUser.isSeller ? 'همکار فروشنده' : 'کاربر عادی'}* تغییر یافته است.`, { parse_mode: 'Markdown' }).catch(() => {});
        return;
      }
      
      if (sessionType.startsWith('set_nickname_')) {
         const targetId = parseInt(sessionType.replace('set_nickname_', ''));
         const targetUser = db.getUser(targetId);
         if (targetUser && targetUser.isSeller) {
            if (text.trim().toLowerCase() !== 'skip' && text.trim() !== 'رد') {
               targetUser.nickname = text.trim();
               db.saveUser(targetUser);
               bot!.sendMessage(chatId, `✅ نیک‌نیم اعمال شد: ${targetUser.nickname}`);
            } else {
               bot!.sendMessage(chatId, `✅ نیک‌نیم تنظیم نشد (از پیش‌فرض استفاده می‌شود).`);
            }
         }
         sendUsersMenu(chatId);
         return;
      }
      if (sessionType === 'settle_user_bot') {
        const queryTarget = text.trim();
        let targetUser;

        if (/^\d+$/.test(queryTarget)) {
            targetUser = db.getUser(parseInt(queryTarget));
        } else {
            targetUser = db.getUserByUsername(queryTarget);
        }

        if (!targetUser) {
          bot!.sendMessage(chatId, '❌ همکار فروشنده یافت نشد.');
          sendUsersMenu(chatId);
          return;
        }
        const settledAmount = targetUser.debt || 0;
        targetUser.totalPayments = (targetUser.totalPayments || 0) + settledAmount;
        targetUser.debt = 0;
        applyPaygSettlementToUser(targetUser, settledAmount, true);
        db.saveUser(targetUser);
        bot!.sendMessage(chatId, `✅ بدهی همکار 👤 ${targetUser.username ? '@' + targetUser.username : targetUser.chatId} با موفقیت صفر شد (تسویه حساب کامل).`);
        bot!.sendMessage(targetUser.chatId, '💵 حساب بدهی شما توسط مدیریت تسویه شد و به صفر بازگشت.').catch(() => {});
        sendUsersMenu(chatId);
        return;
      }

      if (sessionType === 'set_auto_backup_interval') {
        const interval = parseInt(text.trim());
        if (isNaN(interval) || interval < 0 || interval > 24) {
          bot!.sendMessage(chatId, '❌ مقدار وارد شده نامعتبر است. لطفاً یک عدد بین 0 تا 24 وارد کنید.');
          sendAdminMainMenu(chatId);
        } else {
          db.updateState({ autoBackupIntervalHours: interval, lastAutoBackupSent: 0 }); // reset counter so it evaluates fresh
          if (interval > 0) {
            adminSession.set(chatId, 'set_auto_backup_password');
            bot!.sendMessage(chatId, `✅ زمان‌بندی پشتیبان‌گیری خودکار موفقیت‌آمیز بود (فاصله هر ${interval} ساعت).\n\n🔑 لطفاً یک رمز عبور جهت رمزگذاری فایل‌های بکاپ خودکار ارسال کنید:\n\n*(چنانچه مایلید بکاپ بدون رمز باشد عدد 0 را بفرستید)*`, { parse_mode: 'Markdown' });
          } else {
            bot!.sendMessage(chatId, `✅ پشتیبان‌گیری خودکار غیرفعال گردید.`);
            sendAdminMainMenu(chatId);
          }
        }
        return;
      }

      if (sessionType === 'set_auto_backup_password') {
        const pass = text.trim();
        if (pass === '0') {
           db.updateState({ autoBackupPassword: '' });
           bot!.sendMessage(chatId, `✅ بکاپ خودکار بدون رمز ذخیره خواهد شد.`);
        } else {
           db.updateState({ autoBackupPassword: pass });
           bot!.sendMessage(chatId, `✅ رمز بکاپ خودکار با موفقیت تنظیم شد.`);
        }
        sendAdminMainMenu(chatId);
        return;
      }

      if (sessionType === 'get_backup_password') {
        const backupPassword = text.trim();
        bot!.sendMessage(chatId, '⏳ در حال ساخت فایل پشتیبان رمزگذاری شده...');
        try {
          const rawData = JSON.stringify(db.getState(), null, 2);
          const encryptedPayload = encryptData(rawData, backupPassword);
          const backupFileName = `sanaei_backup_${Date.now()}.json`;
          const backupPath = path.join(process.cwd(), backupFileName);
          
          await fs.promises.writeFile(backupPath, encryptedPayload, 'utf8');
          
          await bot!.sendDocument(chatId, backupPath, {
            caption: `📥 فایل بکاپ رمزگذاری شده با موفقیت تولید شد.\n\n🔑 رمز فایل بکاپ شما: *${backupPassword}*\n\n⚠️ حتما این فایل و رمز را در جایی مطمئن یادداشت و نگهداری کنید. جهت بازیابی اطلاعات، کافیست همین فایل .json را به ربات ارسال فرمایید.`,
            parse_mode: 'Markdown'
          });
          
          await fs.promises.unlink(backupPath).catch(() => {});
        } catch (err: any) {
          bot!.sendMessage(chatId, `❌ خطا در ایجاد فایل پشتیبان: ${err.message}`);
        }
        return;
      }

      if (sessionType && sessionType.startsWith('restore_pass_')) {
        const fileId = sessionType.replace('restore_pass_', '');
        const backupPassword = text.trim();
        bot!.sendMessage(chatId, '⏳ در حال دریافت و رمزگشایی فایل پشتیبان...');
        try {
          const file = await bot!.getFile(fileId);
          const dUrl = `https://api.telegram.org/file/bot${state.botToken}/${file.file_path}`;
          const res = await axios.get(dUrl, { responseType: 'text' });
          
          let fileData = res.data;
          if (typeof fileData === 'object') {
            fileData = JSON.stringify(fileData);
          }
          
          const decryptedData = decryptData(fileData, backupPassword);
          const parsed = JSON.parse(decryptedData);
          
          if (!parsed || typeof parsed !== 'object') {
            throw new Error('محتوای فایل معتبر نمی‌باشد.');
          }

          if (!parsed.users) parsed.users = [];
          if (!parsed.products) parsed.products = [];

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
          
          for (const u of parsed.users) {
            if (u && u.isSeller && u.sellerBot && u.sellerBot.botToken && isValidTelegramBotToken(u.sellerBot.botToken)) {
              if (u.sellerBot.enabled === undefined) u.sellerBot.enabled = true;
            }
          }
          db.restoreFullState(parsed);
          adminSession.delete(chatId);
          
          bot!.sendMessage(chatId, '✅ <b>بازیابی کامل اطلاعات با موفقیت انجام شد!</b>\nتمامی کاربران، محصولات، تراکنش‌ها، کانکشن پنل‌ها، تنظیمات ربات اصلی و ربات‌های همکاران با موفقیت جایگذاری و به صورت خودکار راه‌اندازی شدند. 🎉', { parse_mode: 'HTML' });
          
          setTimeout(() => {
            initBot();
            import('./resellerBotManager.js').then(m => m.resellerBotManager.initAllResellerBots()).catch(console.error);
          }, 1500);
        } catch (err: any) {
          bot!.sendMessage(chatId, `❌ خطا در رمزگشایی و بازیابی فایل: ${err.message}\n\nلطفا مجدداً رمز صحیح را بازنویسی کنید یا فایل بکاپ سالمی ارسال کنید.`);
        }
        return;
      }
    }

    if (!text || text.startsWith('/start') || text === '/admin') return;

    const issueMainBotFreeTest = async (targetChatId: number, targetUser: any, optionId?: string) => {
      const state = db.getState();
      const targetIsAdmin = isUserAdmin(targetChatId, state);

      if (state.freeTestEnabled === false && !targetIsAdmin) {
        bot!.sendMessage(targetChatId, '⚠️ اکانت تست رایگان در حال حاضر غیرفعال است.');
        return;
      }

      const quota = getUserTestQuotaInfo(targetUser, state);
      if (!targetIsAdmin) {
        if (quota.blocked) {
          bot!.sendMessage(targetChatId, '❌ امکان دریافت اکانت تست رایگان برای حساب شما غیرفعال شده است.');
          return;
        }
        if (!quota.canTake) {
          const msgQuota = quota.limit === 1
            ? '❌ شما قبلاً از تست رایگان خود استفاده کرده‌اید.'
            : `❌ سقف مجاز دریافت تست رایگان شما (${quota.used} از ${quota.limit} بار) تکمیل شده است.`;
          bot!.sendMessage(targetChatId, msgQuota);
          return;
        }
      }

      const options = getEffectiveFreeTestOptions(state);
      if (!optionId && options.length > 1) {
        const inline_keyboard = options.map(opt => ([
          {
            text: `🎁 ${opt.name} (${opt.volumeGb}GB • ${opt.durationDays} روز)`,
            callback_data: `free_test_opt_${opt.id}`
          }
        ]));
        const quotaNote = targetIsAdmin ? 'نامحدود (مدیر)' : formatQuotaSummaryFa(quota);
        bot!.sendMessage(
          targetChatId,
          `🎁 <b>انتخاب گروه / سرور اکانت تست رایگان</b>\n\n` +
            `📊 سهمیه تست شما: <b>${escapeHtml(quotaNote)}</b>\n\n` +
            `لطفاً یکی از گروه‌های تست فعال زیر را انتخاب نمایید:`,
          { parse_mode: 'HTML', reply_markup: { inline_keyboard } }
        );
        return;
      }

      const selectedOption = (optionId ? options.find(o => o.id === optionId) : null) || options[0];
      bot!.sendMessage(targetChatId, `⏳ در حال ساخت اکانت تست «${selectedOption.name}» شما...`);
      try {
        const testInboundIds = (selectedOption.inboundIds && selectedOption.inboundIds.length > 0)
          ? selectedOption.inboundIds
          : (state.freeTestInboundId ? [state.freeTestInboundId] : undefined);

        const volGb = selectedOption.volumeGb;
        const durDays = selectedOption.durationDays;

        const cleanUsername = targetUser.username ? sanitizeCustomConfigName(targetUser.username) : '';
        const emailPrefix = cleanUsername || String(targetChatId);
        const uniqueSuffix = Date.now().toString().slice(-4);
        const clientEmail = `${emailPrefix}_test_${uniqueSuffix}`;

        const panelType: PanelType = selectedOption.panelType || 'sanaei';
        const optionTitle = selectedOption.isDefaultFallback
          ? `تست رایگان (${volGb}GB - ${durDays} روز)`
          : `تست ${selectedOption.name} (${volGb}GB - ${durDays} روز)`;

        const clientResult = await multiPanel.createClientConfig({
          user: targetUser,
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
          customName: clientEmail
        });

        incrementUserTestCount(targetUser, state);

        // Save purchase record for free test
        const testPurchase = {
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
        targetUser.purchases = targetUser.purchases || [];
        targetUser.purchases.push(testPurchase);

        db.saveUser(targetUser);

        const updatedQuota = getUserTestQuotaInfo(targetUser, state);
        const remainingLine = updatedQuota.limit > 0
          ? `\n🔢 باقی‌مانده سهمیه تست شما: <b>${updatedQuota.remaining} عدد</b>`
          : '';
        bot!.sendMessage(
          targetChatId,
          `✅ <b>اکانت تست رایگان با موفقیت ساخته شد!</b>\n\n` +
            `🗂️ گروه / سرور: <b>${escapeHtml(selectedOption.name)}</b> (${escapeHtml(selectedOption.panelLabel)})\n` +
            `📊 حجم: <b>${volGb} گیگابایت</b>\n` +
            `⏳ زمان: <b>${durDays} روز</b>${remainingLine}`,
          { parse_mode: 'HTML' }
        );
        await sendServiceInfo(targetChatId, testPurchase);
      } catch (err: any) {
        bot!.sendMessage(targetChatId, `❌ خطا در ساخت اکانت: ${err.message}`);
      }
    };

    if (cleanText === 'تست رایگان' || cleanText === 'اکانت تست' || text.includes('تست رایگان')) {
      const user = db.getUser(chatId);
      if (!user) return;
      await issueMainBotFreeTest(chatId, user);
      return;
    }

    if (cleanText === 'پروفایل و موجودی' || cleanText === 'پروفایل' || text.includes('پروفایل') || text.includes('موجودی')) {
      const user = db.getUser(chatId);
      if (!user) return;
      bot!.sendMessage(chatId, `👤 کاربر: ${msg.from?.first_name || 'ناشناس'}\n🆔 آیدی: \`${chatId}\`\n💰 موجودی: ${(user.balance || 0).toLocaleString()} تومان\n👥 تعداد زیرمجموعه‌ها: ${user.referralsMade || 0}`, {
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [{ text: '💳 شارژ حساب (کارت به کارت)', callback_data: 'user_deposit_flow' }],
            [{ text: '🎁 ثبت کد هدیه', callback_data: 'enter_gift_code' }]
          ] as any
        }
      });
      return;
    }

    if (cleanText === 'شارژ حساب' || cleanText === 'افزایش موجودی' || cleanText === 'شارژ' || text.includes('شارژ') || text.includes('واریز')) {
      userSession.set(chatId, { action: 'payment_awaiting_amount' });
      bot!.sendMessage(chatId, '💰 *شارژ حساب (کارت به کارت)*\n\nلطفاً مبلغ مد نظر جهت شارژ حساب خود را به *تومان* و به صورت عددی ارسال کنید:\n\nمثال: `50000` یا `120000`', { parse_mode: 'Markdown' });
      return;
    }

    if (cleanText === 'پنل همکار (فروشنده)' || cleanText === 'پنل همکار') {
      const user = db.getUser(chatId);
      if (!user || !user.isSeller) return;
      
      const textResponse = `📊 *به پنل اختصاصی همکار خوش آمدید*\n\n` +
        `جهت ثبت فروش و مشاهده وضعیت اعتبار و بدهی‌های خود، از منوی زیر استفاده کنید:\n\n` +
        `💰 مجموع کل فروش شما: *${(user.totalSales || 0).toLocaleString()}* تومان\n` +
        `📉 میزان بدهی فعلی: *${(user.debt || 0).toLocaleString()}* تومان`;
        
      bot!.sendMessage(chatId, textResponse, {
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [{ text: '📊 گزارش دقیق فروش و مصرف', callback_data: 'seller_detailed_report' }]
          ]
        } as any
      });
      bot!.sendMessage(chatId, '📱 منوی دکمه‌های همکار برای شما فعال شد:', {
        reply_markup: getSellerReplyKeyboard() as any
      }).catch(() => {});
      return;
    }

    if (cleanText === '📉 بدهی و سقف اعتبار همکار' || cleanText === '📉 وضعیت بدهی و اعتبار همکار' || text.includes('وضعیت بدهی و اعتبار') || text.includes('بدهی و سقف')) {
      const user = db.getUser(chatId);
      if (!user || !user.isSeller) return;
      
      const isUnlimited = isSellerUnlimitedLimit(user);
      const limit = user.debtLimit !== undefined && user.debtLimit > 0 ? user.debtLimit : 1000000;
      const debtVal = user.debt || 0;
      const remains = isUnlimited ? null : Math.max(0, limit - debtVal);
      const volumeDebt = user.debtVolume || 0;
      const limitStr = isUnlimited ? '*سقف آزاد (نامحدود)*' : `*${limit.toLocaleString()}* تومان`;
      const remainsStr = isUnlimited ? '*نامحدود (سقف آزاد)*' : `*${(remains || 0).toLocaleString()}* تومان`;
      
      const msgText = `📉 *وضعیت بدهی و اعتبار همکار*:\n\n` +
        `👤 همکار: ${user.username ? `@${user.username}` : `شناسه ${chatId}`}\n` +
        `💰 مجموع کل فروش شما: *${(user.totalSales || 0).toLocaleString()}* تومان\n` +
        `📉 بدهی مالی فعلی شما: *${debtVal.toLocaleString()}* تومان\n` +
        `📦 حجم بدهی فعال شما: *${volumeDebt.toLocaleString()}* GB\n` +
        `💳 سقف بدهی مجاز شما: ${limitStr}\n` +
        `✅ اعتبار خرید باقیمانده: ${remainsStr}\n\n` +
        (isUnlimited ? `✨ شما دارای سقف اعتبار آزاد هستید و هیچ محدودیتی در ثبت سفارش ندارید.` : `🚨 خرید شما در صورتی که بدهی از سقف مجاز بیشتر شود به صورت هوشمند مسدود خواهد شد.`);
        
      bot!.sendMessage(chatId, msgText, { parse_mode: 'Markdown' });
      return;
    }

    if (cleanText === '🛒 خرید سرویس همکار' || text.includes('خرید سرویس همکار')) {
      const user = db.getUser(chatId);
      if (!user || !user.isSeller) return;
      
      const stateObj = db.getState();
      const allCategories = stateObj.categories || [];
      const activeCategories = allCategories.filter(c => c && !c.disabled);
      const hasCategories = allCategories.length > 0;
      const activeCategoryKeys = new Set(
        activeCategories.flatMap(c => [
          String(c.id).trim().toLowerCase(),
          String(c.name).trim().toLowerCase()
        ])
      );
      const activeProducts = (stateObj.products || []).filter(p => {
        if (!p || p.disabled) return false;
        if (p.categoryId) {
          return activeCategoryKeys.has(String(p.categoryId).trim().toLowerCase());
        }
        return !hasCategories;
      });
      if (activeProducts.length === 0) {
        bot!.sendMessage(chatId, '❌ هیچ محصول فعالی موجود نیست.');
        return;
      }

      // Check if they exceed debt limit
      if (!isSellerUnlimitedLimit(user)) {
        const currentDebt = user.debt || 0;
        const limit = user.debtLimit !== undefined && user.debtLimit > 0 ? user.debtLimit : 1000000;
        if (currentDebt >= limit) {
          bot!.sendMessage(chatId, `❌ خطا: سقف بدهی مجاز شما به پایان رسیده است و خرید مسدود است!\n\nبدهی شما: ${currentDebt.toLocaleString()} تومان\nسقف مجاز: ${limit.toLocaleString()} تومان\n\nلطفا جهت تسویه با مدیریت در ارتباط باشید.`);
          return;
        }
      }

      const nonEmptyCategories = activeCategories.filter(c =>
        activeProducts.some(
          p =>
            String(p.categoryId || '').trim().toLowerCase() === String(c.id).trim().toLowerCase() ||
            String(p.categoryId || '').trim().toLowerCase() === String(c.name).trim().toLowerCase()
        )
      );

      if (nonEmptyCategories.length > 0) {
        const inlineKeyboard = nonEmptyCategories.map(c => ([
          { text: `📁 ${c.name}`, callback_data: `show_category_seller_${c.id}`, style: 'primary' }
        ]));
        inlineKeyboard.unshift([{ text: '⚡ سفارش با حجم دلخواه (نرخ هر گیگ)', callback_data: 'seller_open_cvol', style: 'success' }]);
        bot!.sendMessage(chatId, '🛒 <b>خرید سرویس ویژه همکاران</b>\nلطفا دسته‌بندی محصول مورد نظر را انتخاب کنید یا حجم دلخواه سفارش دهید:', {
           parse_mode: 'HTML',
           reply_markup: {
             inline_keyboard: inlineKeyboard
           } as any
        });
        return;
      }

      const inlineKeyboard = activeProducts.map(p => ([
        { text: getProductButtonText(user, p), callback_data: `buy_${p.id}`, style: 'success' }
      ]));
      inlineKeyboard.unshift([{ text: '⚡ سفارش با حجم دلخواه (نرخ هر گیگ)', callback_data: 'seller_open_cvol', style: 'success' }]);

      bot!.sendMessage(chatId, '🛒 <b>خرید سرویس ویژه همکاران</b>:\nلطفا یکی از پکیج‌های زیر را جهت ساخت اتوماتیک انتخاب کنید:', {
         parse_mode: 'HTML',
         reply_markup: {
           inline_keyboard: inlineKeyboard
         } as any
      });
      return;
    }

    if (cleanText === '⚡ سفارش با حجم دلخواه' || text.includes('سفارش با حجم دلخواه') || cleanText === 'سفارش حجم دلخواه') {
      const user = db.getUser(chatId);
      if (!user || !user.isSeller) return;
      sendSellerCustomVolumeMenu(chatId, user);
      return;
    }

    if (cleanText === '📋 لیست فروش‌های من' || text.includes('لیست فروش')) {
      const userObj = db.getUser(chatId);
      if (!userObj || !userObj.isSeller) return;
      await sendPurchasesListPage(chatId, 0, true);
      return;
    }

    if (cleanText === '📅 فروش امروز با جزئیات' || cleanText === 'فروش امروز' || text.includes('فروش امروز')) {
      const userObj = db.getUser(chatId);
      if (!userObj || !userObj.isSeller) return;
      await sendUserDetailedReport(chatId, chatId, 'daily', false);
      return;
    }

    if (cleanText === '🗓 گزارش فروش ماهانه' || cleanText === 'فروش ماهانه' || text.includes('فروش ماهانه') || text.includes('گزارش ماهانه')) {
      const userObj = db.getUser(chatId);
      if (!userObj || !userObj.isSeller) return;
      await sendUserDetailedReport(chatId, chatId, 'monthly', false);
      return;
    }

    if (cleanText === '🧾 صورتحساب حسابداری' || cleanText === 'صورتحساب مالی' || cleanText === 'صورت حساب' || text.includes('صورتحساب')) {
      const userObj = db.getUser(chatId);
      if (!userObj || !userObj.isSeller) return;
      await sendUserDetailedReport(chatId, chatId, 'statement', false);
      return;
    }

    if (cleanText === '📊 گزارش دقیق فروش و مصرف' || cleanText === '📊 گزارش دقیق عملکرد' || text.includes('گزارش دقیق فروش و مصرف') || text.includes('گزارش دقیق عملکرد')) {
      const userObj = db.getUser(chatId);
      if (!userObj || !userObj.isSeller) return;
      await sendUserDetailedReport(chatId, chatId, 'overview', false);
      return;
    }

    if (cleanText === '🔙 بازگشت به منوی اصلی' || text.includes('بازگشت به منوی اصلی') || text === 'بازگشت') {
      const stateObj = db.getState();
      bot!.sendMessage(chatId, '🔙 به منوی اصلی بازگشتید.', {
        reply_markup: getUserReplyKeyboard(db.getUser(chatId), stateObj, stateObj.adminIds.includes(chatId))
      });
      return;
    }

    if (cleanText === 'زیرمجموعه‌گیری' || cleanText === 'زیرمجموعه' || text.includes('زیرمجموعه') || text.includes('دعوت')) {
      let botUsername = cachedMainBotUsername;
      if (!botUsername) {
        const me = await bot!.getMe();
        botUsername = me.username || '';
        if (botUsername) cachedMainBotUsername = botUsername;
      }
      const refLink = `https://t.me/${botUsername}?start=ref_${chatId}`;
      const state = db.getState();
      bot!.sendMessage(chatId, `🔗 لینک اختصاصی شما برای دعوت دوستان:\n\n${refLink}\n\n🎁 با دعوت هر دوست ${state.referralRewardToman || 0} تومان پاداش بگیرید!`);
      return;
    }

    if (cleanText === 'خرید سرویس' || cleanText === 'خرید اکانت' || text.includes('خرید سرویس')) {
      const stateObj = db.getState();
      const allCategories = stateObj.categories || [];
      const activeCategories = allCategories.filter(c => c && !c.disabled);
      const hasCategories = allCategories.length > 0;
      const activeCategoryKeys = new Set(
        activeCategories.flatMap(c => [
          String(c.id).trim().toLowerCase(),
          String(c.name).trim().toLowerCase()
        ])
      );
      const activeProducts = (stateObj.products || []).filter(p => {
        if (!p || p.disabled) return false;
        if (p.categoryId) {
          return activeCategoryKeys.has(String(p.categoryId).trim().toLowerCase());
        }
        return !hasCategories;
      });
      if (activeProducts.length === 0) {
        bot!.sendMessage(chatId, '❌ هیچ محصول فعالی موجود نیست.');
        return;
      }

      const nonEmptyCategories = activeCategories.filter(c =>
        activeProducts.some(
          p =>
            String(p.categoryId || '').trim().toLowerCase() === String(c.id).trim().toLowerCase() ||
            String(p.categoryId || '').trim().toLowerCase() === String(c.name).trim().toLowerCase()
        )
      );

      if (nonEmptyCategories.length > 0) {
        const inlineKeyboard = nonEmptyCategories.map(c => ([
          { text: `📁 ${c.name}`, callback_data: `show_category_${c.id}`, style: 'primary' }
        ]));
        bot!.sendMessage(chatId, '🛍 <b>لطفا دسته‌بندی محصول را انتخاب کنید:</b>', {
           parse_mode: 'HTML',
           reply_markup: {
             inline_keyboard: inlineKeyboard
           } as any
         });
        return;
      }

      const userObj = db.getUser(chatId);
      const inlineKeyboard = activeProducts.map(p => ([
        { text: getProductButtonText(userObj, p), callback_data: `buy_${p.id}`, style: 'success' }
      ]));

      bot!.sendMessage(chatId, '🛍 لطفا یک محصول انتخاب کنید:', {
         reply_markup: {
           inline_keyboard: inlineKeyboard
         } as any
      });
      return;
    }

    if (
      cleanText === 'لیست خریدهای من' ||
      cleanText === 'لیست خریدهای' ||
      cleanText === 'خریدهای من' ||
      cleanText === 'سرویس‌های من' ||
      cleanText === 'سرویس های من' ||
      cleanText === 'سرویسها' ||
      cleanText === 'سرویس‌ها' ||
      cleanText === 'سرویس های فعال' ||
      text.includes('لیست خرید') ||
      text.includes('لیست سرویس') ||
      text.includes('سرویس‌های من') ||
      text.includes('سرویس های من')
    ) {
      await sendPurchasesListPage(chatId, 0, false);
      return;
    }

    if ((cleanText === '🎛 پنل مدیریت' || text.includes('پنل مدیریت')) && isAdmin) {
      sendAdminMainMenu(chatId);
      return;
    }

    if (cleanText === 'پشتیبانی' || text.includes('پشتیبانی') || text.includes('ارتباط با ما')) {
      const stateObj = db.getState();
      const username = stateObj.supportUsername || (stateObj.users.filter(u => stateObj.adminIds.includes(u.chatId))[0]?.username);
      if (username) {
        bot!.sendMessage(chatId, `💬 جهت برقراری ارتباط با بخش پشتیبانی و ارسال پیام به ادمین، می‌توانید با آیدی زیر در ارتباط باشید:\n\n💬 آیدی پشتیبانی: *@${username}*`, {
          parse_mode: 'Markdown',
          reply_markup: {
            inline_keyboard: [
              [{ text: '📞 ارتباط مستقیم تلگرام', url: `https://t.me/${username}` }]
            ]
          }
        });
      } else {
        bot!.sendMessage(chatId, '❌ متاسفانه آیدی پشتیبانی توسط مدیریت تنظیم نگردیده است. لطفاً متعاقباً تلاش بفرمایید.');
      }
      return;
    }

    // Restore Backup System if admin uploads the json/backup document
    if (msg.document) {
      const state = db.getState();
      const fileName = msg.document.file_name || '';
      const isBackupFile = fileName.toLowerCase().endsWith('.json') || 
                           fileName.toLowerCase().endsWith('.bak') || 
                           fileName.toLowerCase().endsWith('.txt') || 
                           fileName.toLowerCase().endsWith('.db') || 
                           msg.document.mime_type?.includes('json') || 
                           msg.document.mime_type?.includes('text');

      if (isUserAdmin(chatId, state) && (isBackupFile || fileName !== '')) {
        bot!.sendMessage(chatId, '⏳ در حال بررسی و پردازش فایل پشتیبان...');
        try {
          const file = await bot!.getFile(msg.document.file_id);
          const dUrl = `https://api.telegram.org/file/bot${state.botToken}/${file.file_path}`;
          const res = await axios.get(dUrl, { responseType: 'text' });
          let rawText = res.data;
          if (typeof rawText === 'object') {
            rawText = JSON.stringify(rawText);
          }
          
          let parsed: any = null;
          try {
            parsed = JSON.parse(rawText);
            if (typeof parsed === 'string') {
              parsed = JSON.parse(parsed);
            }
          } catch (e) {}

          // Check if encrypted
          if (parsed && typeof parsed === 'object' && parsed.type === 'sanaei_bot_secured_backup') {
            adminSession.set(chatId, `restore_pass_${msg.document.file_id}`);
            bot!.sendMessage(chatId, '🔑 این فایل پشتیبان با رمز عبور قفل شده است.\n\nلطفاً رمز عبور فایل بکاپ را جهت رمزگشایی و بارگذاری دیتابیس ارسال فرمایید:');
            return;
          }

          // If standard JSON database state
          if (parsed && typeof parsed === 'object' && (parsed.panel || parsed.users || parsed.products || parsed.botToken || parsed.adminIds)) {
            if (!parsed.users) parsed.users = [];
            if (!parsed.products) parsed.products = [];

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

            for (const u of parsed.users) {
              if (u && u.isSeller && u.sellerBot && u.sellerBot.botToken && isValidTelegramBotToken(u.sellerBot.botToken)) {
                if (u.sellerBot.enabled === undefined) u.sellerBot.enabled = true;
              }
            }
            db.restoreFullState(parsed);
            bot!.sendMessage(chatId, '✅ <b>بازیابی کامل اطلاعات با موفقیت انجام شد!</b>\nتمامی تنظیمات، محصولات، اطلاعات پنل، کاربران و ربات‌های اختصاصی همکاران بدون معطلی بارگذاری و به صورت خودکار فعال شدند. 🎉', { parse_mode: 'HTML' });
            setTimeout(() => {
              initBot();
              import('./resellerBotManager.js').then(m => m.resellerBotManager.initAllResellerBots()).catch(console.error);
            }, 1500);
            return;
          }

          // If unable to parse directly, ask for password in case it's encrypted with custom payload
          adminSession.set(chatId, `restore_pass_${msg.document.file_id}`);
          bot!.sendMessage(chatId, '🔑 لطفاً رمز عبور فایل بکاپ را ارسال فرمایید (یا اگر بدون رمز است عدد 0 را بفرستید):');
          return;
        } catch (err: any) {
          bot!.sendMessage(chatId, `❌ خطا در پردازش فایل: ${err.message}`);
          return;
        }
      }
    }

    // Fallback response for unhandled messages to avoid echoing the start message or freezing
    bot!.sendMessage(chatId, '❓ پیام ارسالی شما شناسایی نشد.\n\nلطفاً از میان گزینه‌های منوی زیر انتخاب نمایید یا روی دکمه مربوطه در پایین صفحه ضربه بزنید:', {
      reply_markup: getUserReplyKeyboard(db.getUser(chatId), state, state.adminIds.includes(chatId))
    });
    } catch (err: any) {
      console.error('[Bot Message Handler Exception Ignored]', err?.message || err);
    }
  });

  bot.on('callback_query', async (query) => {
    const chatId = query.from?.id || query.message?.chat.id;
    const data = query.data;
    console.log(`[Bot Callback Query] Triggered. chatId: ${chatId}, data: ${data}`);

    let queryAnswered = false;
    const answerQuery = (options?: any): Promise<any> => {
      if (!queryAnswered) {
        queryAnswered = true;
        return bot!.answerCallbackQuery(query.id, options).catch((err) => {
          console.error(`[Bot Callback Query] Failed to acknowledge callback: ${err.message}`);
        });
      }
      return Promise.resolve();
    };

    try {
      if (!chatId) {
        console.log('[Bot Callback Query] Exit early: No chatId');
        return;
      }
    
    let user = db.getUser(chatId);
    if (!user) {
      user = {
        chatId,
        username: query.from?.username,
        testUsed: false,
        registeredAt: new Date().toISOString(),
        balance: 0,
        debt: 0,
        purchases: []
      };
      db.saveUser(user);
    }

    const state = db.getState();
    if (!state.adminIds || state.adminIds.length === 0) {
      db.updateState({ adminIds: [chatId] });
    }
    const isAdmin = isUserAdmin(chatId, db.getState());

    // Filter for force join with smart caching to ensure instant, snappy button responses
    let shouldCheckForceJoin = !isAdmin && state.forceJoinEnabled && state.forceJoinChannels && state.forceJoinChannels.length > 0;
    if (shouldCheckForceJoin) {
       const cachedObj = forceJoinCache.get(chatId);
       const nowTime = Date.now();
       if (cachedObj && cachedObj.isJoined && (nowTime - cachedObj.timestamp < 120000)) {
          // User is already verified and cached within the last 2 minutes - bypass heavy Telegram API requests!
          shouldCheckForceJoin = false;
       }
    }

    if (shouldCheckForceJoin) {
       let unjoinedChannels: any[] = [];
       for (const channel of state.forceJoinChannels!) {
           if (!channel.id) continue;
           const chId = sanitizeChannelId(channel.id);
           if (!chId) continue;

           try {
              const member = await withTimeoutSafe(bot!.getChatMember(chId, chatId), 3500);
              if (member.status === 'left' || member.status === 'kicked') {
                 unjoinedChannels.push({ ...channel, id: chId });
              }
           } catch (e) {
              console.error(`[ForceJoin Check Ignored] ${chId}:`, (e as any)?.message);
           }
       }
       if (unjoinedChannels.length > 0) {
           forceJoinCache.set(chatId, { isJoined: false, timestamp: Date.now() });
           answerQuery( { text: '⚠️ ابتدا در کانال‌های تعیین شده عضو شوید.', show_alert: true }).catch(() => {});
           const buttons: any[] = unjoinedChannels.map(ch => ([
             { text: `📢 عضویت در ${ch.title || ch.name || ch.id}`, url: ch.link || (ch.id.startsWith('@') ? `https://t.me/${ch.id.slice(1)}` : `https://t.me/${ch.id}`) }
           ]));
           buttons.push([{ text: '✅ بررسی عضویت (تایید)', callback_data: 'check_join' }]);
           bot!.sendMessage(chatId, '⚠️ جهت استفاده از خدمات ربات، ابتدا باید در کانال‌های زیر عضو شوید:', {
             reply_markup: { inline_keyboard: buttons }
           }).catch(() => {});
           return;
       } else {
           // User successfully verified channel membership. Cache the result to make all future button clicks instant!
           forceJoinCache.set(chatId, { isJoined: true, timestamp: Date.now() });
           if (data === 'check_join') {
               answerQuery( { text: '✅ عضویت شما تایید شد!', show_alert: true }).catch(() => {});
               bot!.sendMessage(chatId, '✅ عضویت شما با موفقیت تایید شد.\nاکنون می‌توانید از تمام خدمات ربات استفاده کنید.', {
                 reply_markup: getUserReplyKeyboard(db.getUser(chatId), state, isAdmin)
               }).catch(() => {});
               return;
           }
       }
    }

    if (data && data.startsWith('free_test_opt_')) {
      const optId = data.replace('free_test_opt_', '').trim();
      answerQuery({ text: '⏳ در حال بررسی و ساخت اکانت تست...' });
      const freshState = db.getState();
      const targetIsAdmin = isUserAdmin(chatId, freshState);

      if (freshState.freeTestEnabled === false && !targetIsAdmin) {
        bot!.sendMessage(chatId, '⚠️ اکانت تست رایگان در حال حاضر غیرفعال است.');
        return;
      }

      const quota = getUserTestQuotaInfo(user, freshState);
      if (!targetIsAdmin) {
        if (quota.blocked) {
          bot!.sendMessage(chatId, '❌ امکان دریافت اکانت تست رایگان برای حساب شما غیرفعال شده است.');
          return;
        }
        if (!quota.canTake) {
          bot!.sendMessage(
            chatId,
            quota.limit === 1
              ? '❌ شما قبلاً از تست رایگان خود استفاده کرده‌اید.'
              : `❌ سقف مجاز دریافت تست رایگان شما (${quota.used} از ${quota.limit} بار) تکمیل شده است.`
          );
          return;
        }
      }

      const options = getEffectiveFreeTestOptions(freshState);
      const selectedOption = options.find(o => o.id === optId) || options[0];
      if (!selectedOption) {
        bot!.sendMessage(chatId, '❌ گزینه تست انتخاب‌شده معتبر نیست.');
        return;
      }

      bot!.sendMessage(chatId, `⏳ در حال ساخت اکانت تست «${selectedOption.name}» شما...`);
      try {
        const testInboundIds = (selectedOption.inboundIds && selectedOption.inboundIds.length > 0)
          ? selectedOption.inboundIds
          : (freshState.freeTestInboundId ? [freshState.freeTestInboundId] : undefined);
        const volGb = selectedOption.volumeGb;
        const durDays = selectedOption.durationDays;
        const cleanUsername = user.username ? sanitizeCustomConfigName(user.username) : '';
        const emailPrefix = cleanUsername || String(chatId);
        const uniqueSuffix = Date.now().toString().slice(-4);
        const clientEmail = `${emailPrefix}_test_${uniqueSuffix}`;
        const panelType: PanelType = selectedOption.panelType || 'sanaei';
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
          customName: clientEmail
        });

        incrementUserTestCount(user, freshState);
        const testPurchase = {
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
        user.purchases.push(testPurchase);
        db.saveUser(user);

        const updatedQuota = getUserTestQuotaInfo(user, freshState);
        const remainingLine = updatedQuota.limit > 0
          ? `\n🔢 باقی‌مانده سهمیه تست شما: <b>${updatedQuota.remaining} عدد</b>`
          : '';
        bot!.sendMessage(
          chatId,
          `✅ <b>اکانت تست رایگان با موفقیت ساخته شد!</b>\n\n` +
            `🗂️ گروه / سرور: <b>${escapeHtml(selectedOption.name)}</b> (${escapeHtml(selectedOption.panelLabel)})\n` +
            `📊 حجم: <b>${volGb} گیگابایت</b>\n` +
            `⏳ زمان: <b>${durDays} روز</b>${remainingLine}`,
          { parse_mode: 'HTML' }
        );
        await sendServiceInfo(chatId, testPurchase);
      } catch (err: any) {
        bot!.sendMessage(chatId, `❌ خطا در ساخت اکانت: ${err.message}`);
      }
      return;
    }

    if (data && data.startsWith('approve_pay_')) {
      if (isAdmin) {
        const payId = data.replace('approve_pay_', '');
        const currentPending = db.getState().pendingPayments || [];
        const payment = currentPending.find(p => p.id === payId);

        if (payment) {
          const targetChatId = payment.chatId;
          const amount = payment.amount;
          
          const targetUser = db.getUser(targetChatId);
          if (targetUser) {
            if (targetUser.isSeller) {
              targetUser.totalPayments = (targetUser.totalPayments || 0) + amount;
              targetUser.debt = Math.max(0, (targetUser.debt || 0) - amount);
              applyPaygSettlementToUser(targetUser, amount, targetUser.debt === 0);
            } else {
              targetUser.balance = (targetUser.balance || 0) + amount;
            }
            db.saveUser(targetUser);
            checkPaygReactivation(targetUser).catch(console.error);
            
            // Clean up
            db.updateState({ pendingPayments: currentPending.filter(p => p.id !== payId) });
            
            if (targetUser.isSeller) {
              bot!.sendMessage(chatId, `✅ فیش واریزی همکار \`${targetChatId}\` تایید شد.\n\n💰 مبلغ: *${amount.toLocaleString()}* تومان به عنوان پرداخت/تسویه بدهی ثبت گردید.\n📉 بدهی باقیمانده فعلی: *${(targetUser.debt || 0).toLocaleString()}* تومان\n💳 مجموع پرداخت‌ها: *${(targetUser.totalPayments || 0).toLocaleString()}* تومان`, { parse_mode: 'Markdown' });
              
              const notifyMsg = `🎉 <b>رسید واریزی شما به مبلغ ${amount.toLocaleString()} تومان تایید شد!</b>\n\n` +
                `▫️ کل واریزی‌ها و تسویه‌های ثبت شده: <b>${(targetUser.totalPayments || 0).toLocaleString()}</b> تومان\n` +
                `▫️ بدهی باقیمانده شما به مدیریت: <b>${(targetUser.debt || 0).toLocaleString()}</b> تومان\n\n` +
                `سقف اعتبار خرید شما با موفقیت به‌روزرسانی گردید.`;
              bot!.sendMessage(targetChatId, notifyMsg, { parse_mode: 'HTML' }).catch(e => console.error("Failed to notify seller on payment approval:", e.message));
            } else {
              bot!.sendMessage(chatId, `✅ فیش واریزی کاربر \`${targetChatId}\` تایید شد. مبلغ *${amount.toLocaleString()}* تومان به حساب ایشان اضافه شد.`, { parse_mode: 'Markdown' });
              
              if (payment.pendingPurchase) {
                const pending = payment.pendingPurchase;
                const product = db.getState().products.find(p => p && p.id === pending.productId);
                if (product) {
                  // Inform admin
                  bot!.sendMessage(chatId, `⏳ در حال اجرای خودکار خرید ${product.name} برای کاربر...`);
                  
                  // Trigger purchase
                  executePurchase(targetChatId, product, pending.couponCode, pending.customName)
                    .then(() => {
                      bot!.sendMessage(chatId, `✅ خرید خودکار سرویس ${product.name} با موفقیت انجام و برای کاربر ارسال شد.`);
                    })
                    .catch(err => {
                      console.error(`[Auto Purchase Error] Failed auto purchase on deposit approval for user ${targetChatId}:`, err);
                      bot!.sendMessage(chatId, `❌ خطای سیستمی در اجرای خودکار خرید: ${err.message}`);
                      bot!.sendMessage(targetChatId, `⚠️ خرید خودکار سرویس شما با خطا مواجه شد. لطفاً به صورت دستی اقدام به خرید کنید یا با پشتیبانی تماس بگیرید. خطا: ${err.message}`);
                    });
                } else {
                  bot!.sendMessage(chatId, `⚠️ محصول مربوط به خرید خودکار پیدا نشد. کاربر باید به صورت دستی اقدام کند.`);
                  
                  // Notify the user normally (without auto purchase)
                  const notifyMsg = `🎉 <b>رسید پرداخت شما به مبلغ ${amount.toLocaleString()} تومان تایید شد!</b>\n\n` +
                    `💰 موجودی جدید حساب شما: <b>${targetUser.balance.toLocaleString()}</b> تومان\n\n` +
                    `🛒 <b>هم‌اکنون با زدن دکمه زیر می‌توانید محصول یا سرویس مورد نظر خود را خریداری کنید:</b>`;
                  bot!.sendMessage(targetChatId, notifyMsg, { 
                    parse_mode: 'HTML',
                    reply_markup: {
                      inline_keyboard: [
                        [{ text: '🛍 خرید و ثبت سفارش', callback_data: 'buy_service_now' }]
                      ]
                    }
                  }).catch(e => console.error("Failed to notify user on payment approval:", e.message));
                }
              } else {
                // Notify the user normally (without auto purchase)
                const notifyMsg = `🎉 <b>رسید پرداخت شما به مبلغ ${amount.toLocaleString()} تومان تایید شد!</b>\n\n` +
                  `💰 موجودی جدید حساب شما: <b>${targetUser.balance.toLocaleString()}</b> تومان\n\n` +
                  `🛒 <b>هم‌اکنون با زدن دکمه زیر می‌توانید محصول یا سرویس مورد نظر خود را خریداری کنید:</b>`;
                bot!.sendMessage(targetChatId, notifyMsg, { 
                  parse_mode: 'HTML',
                  reply_markup: {
                    inline_keyboard: [
                      [{ text: '🛍 خرید و ثبت سفارش', callback_data: 'buy_service_now' }]
                    ]
                  }
                }).catch(e => console.error("Failed to notify user on payment approval:", e.message));
              }
            }
          } else {
            bot!.sendMessage(chatId, '❌ کاربر مورد نظر یافت نشد.');
          }
        } else {
           bot!.sendMessage(chatId, '❌ این فیش نامعتبر است یا قبلاً پردازش شده است.');
        }
      }
      answerQuery();
      return;
    }

    if (data && data.startsWith('reject_pay_')) {
      if (isAdmin) {
        const payId = data.replace('reject_pay_', '');
        const currentPending = db.getState().pendingPayments || [];
        const payment = currentPending.find(p => p.id === payId);

        if (payment) {
          const targetChatId = payment.chatId;
          const fileId = payment.fileId || '';
          
          // Clean up
          db.updateState({ pendingPayments: currentPending.filter(p => p.id !== payId) });

          adminSession.set(chatId, `reject_reason_${targetChatId}_${fileId}`);
          bot!.sendMessage(chatId, `✍️ لطفاً دلیل رد فیش کاربر \`${targetChatId}\` را بنویسید و پیام دهید تا با تصویر فیش برای او ارسال شود:\n\n*(مثلا: اطلاعات فیش خوانا نیست)*`, { parse_mode: 'Markdown' });
        } else {
           bot!.sendMessage(chatId, '❌ این فیش نامعتبر است یا قبلاً پردازش شده است.');
        }
      }
      answerQuery();
      return;
    }

    if (data === 'enter_gift_code') {
      userSession.set(chatId, { action: 'awaiting_gift_code' });
      bot!.sendMessage(chatId, '🎁 <b>ثبت کد هدیه</b>\n\nلطفاً کد هدیه خود را ارسال نمایید:', { parse_mode: 'HTML' });
      answerQuery();
      return;
    }

    if (data === 'user_deposit_flow') {
      const prevSession = userSession.get(chatId);
      const pendingPurchase = prevSession && prevSession.action === 'payment_awaiting_deposit_choice' ? prevSession.pendingPurchase : undefined;
      userSession.set(chatId, { action: 'payment_awaiting_amount', pendingPurchase });
      bot!.sendMessage(chatId, '💰 <b>شارژ حساب (کارت به کارت)</b>\n\nلطفاً مبلغ مد نظر جهت شارژ حساب خود را به <b>تومان</b> و به صورت عددی ارسال کنید:\n\nمثال: <code>50000</code> یا <code>120000</code>', { parse_mode: 'HTML' });
      answerQuery();
      return;
    }

    if (data && data.startsWith('deposit_exact_')) {
      const amountStr = data.replace('deposit_exact_', '');
      const amount = parseInt(amountStr);
      if (!isNaN(amount) && amount > 0) {
        const prevSession = userSession.get(chatId);
        const pendingPurchase = prevSession && prevSession.action === 'payment_awaiting_deposit_choice' ? prevSession.pendingPurchase : undefined;
        userSession.set(chatId, { action: 'payment_awaiting_photo', amount, pendingPurchase });
        const cardNumber = state.cardNumber || '۶۰۳۷۹۹۷۹۱۲۳۴۵۶۷۸';
        const cardHolder = state.cardHolder || 'مدیریت حساب';

        const paymentInstructions = `💳 <b>دستورالعمل جبران کسری موجودی</b>:\n\n` +
          `لطفاً مبلغ <b>${amount.toLocaleString()}</b> تومان را به مشخصات بانکی زیر واریز نمایید:\n\n` +
          `  💳 شماره کارت:\n  <code>${escapeHtml(cardNumber)}</code>\n\n` +
          `  👤 به نام:\n  <b>${escapeHtml(cardHolder)}</b>\n\n` +
          `⚠️ <b>توجه کُنید</b>:\n` +
          `پس از انجام واریز، لطفا <b>عکس رسید پرداخت (فیش واریزی)</b> خود را به همین گفتگو بفرستید تا سریعاً توسط مدیریت تایید، حسابتان شارژ شده و خرید امکان پذیر شود.`;

        bot!.sendMessage(chatId, paymentInstructions, { parse_mode: 'HTML' });
      }
      answerQuery();
      return;
    }

    if (data === 'admin_card_menu') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      sendCardSettingsMenu(chatId);
      answerQuery();
      return;
    }

    if (data === 'set_card_num') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_card_num');
      bot!.sendMessage(chatId, '💳 لطفا شماره کارت ۱۶ رقمی جدید را بدون فاصله ارسال کنید:');
      answerQuery();
      return;
    }

    if (data === 'set_card_name') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_card_name');
      bot!.sendMessage(chatId, '👤 لطفا نام دارنده کارت جدید را ارسال کنید:');
      answerQuery();
      return;
    }

    if (data === 'admin_daily_report') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      bot!.sendMessage(chatId, getDailyReportText(), { parse_mode: 'HTML' });
      answerQuery();
      return;
    }

    if (data === 'admin_main') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      sendAdminMainMenu(chatId);
      answerQuery();
      return;
    }

    if (data === 'admin_auto_backup_menu') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_auto_backup_interval');
      const interval = state.autoBackupIntervalHours || 0;
      let txt = `⏳ <b>تنظیمات زمان‌بندی بکاپ خودکار</b>\n\nوضعیت فعلی: <b>${interval > 0 ? `فعال (هر ${interval} ساعت)` : 'غیرفعال'}</b>\n\n` +
        `لطفاً برای تنظیم زمان‌بندی جدید، یک عدد بین 1 تا 24 را بفرستید که نشان‌دهنده تعداد ساعت فاصله‌ی بین هر بکاپ است.\n\nبرای غیرفعال کردن بکاپ خودکار عدد 0 را ارسال کنید.`;
      bot!.sendMessage(chatId, txt, { parse_mode: 'HTML' });
      answerQuery();
      return;
    }

    if (data === 'admin_backup') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      answerQuery({ text: '⏳ در حال ساخت و ارسال فایل بکاپ...' });
      try {
        const rawData = JSON.stringify(db.getState(), null, 2);
        const backupFileName = `sanaei_backup_${Date.now()}.json`;
        const backupPath = path.join(process.cwd(), backupFileName);
        await fs.promises.writeFile(backupPath, rawData, 'utf8');
        
        await bot!.sendDocument(chatId, backupPath, {
          caption: `📥 <b>فایل پشتیبان کامل دیتابیس ربات و تنظیمات</b>\n\n📅 تاریخ: ${new Date().toLocaleDateString('fa-IR')} ${new Date().toLocaleTimeString('fa-IR')}\n\n💡 جهت بازیابی در سرور دیگر یا همین ربات، کافیست این فایل <code>.json</code> را به همین چت ارسال نمایید.`,
          parse_mode: 'HTML'
        });

        await fs.promises.unlink(backupPath).catch(() => {});
      } catch (err: any) {
        bot!.sendMessage(chatId, `❌ خطا در ایجاد فایل پشتیبان: ${err.message}`);
      }
      return;
    }

    if (data === 'admin_restore_prompt') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      bot!.sendMessage(chatId, '📤 <b>راهنمای بازیابی فایل پشتیبان (ری‌استور)</b>:\n\nلطفاً فایل پشتیبان با پسوند <code>.json</code> را که قبلاً از این ربات یا از پنل وب ادمین دریافت کرده‌اید به همین چت فوروارد یا ارسال کُنید.\n\nپس از دریافت فایل، سیستم اطلاعات را به طور خودکار بازیابی و همگام‌سازی خواهد کرد.', { parse_mode: 'HTML' });
      answerQuery();
      return;
    }

    if (data === 'admin_panel_menu') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      sendSanaeiConnectionMenu(chatId);
      answerQuery();
      return;
    }

    if (data === 'admin_fetch_inbounds') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      bot!.sendMessage(chatId, '⏳ در حال دریافت لیست اینباندهای پنل...');
      try {
        const list = await xui.getInbounds();
        if (!list || list.length === 0) {
          bot!.sendMessage(chatId, '❌ هیچ اینباندی یافت نشد یا اتصال با پنل برقرار نشد. لطفا مشخصات اتصال (آدرس کامل، توکن API یا اطلاعات کاربری ورود) را مجدداً بررسی فرمایید.');
        } else {
          let text = '⚡️ <b>لیست اینباندهای یافت شده:</b>\n\n';
          list.forEach((inb: any) => {
            text += `🆔 شناسه ID: <code>${escapeHtml(String(inb.id))}</code>\n💬 عنوان (Remark): <b>${escapeHtml(String(inb.remark || 'بدون نام'))}</b>\n🔌 پورت: <code>${inb.port}</code>\n🌐 پروتکل: <code>${escapeHtml(String(inb.protocol || 'نامشخص'))}</code>\n------------------------\n`;
          });
          bot!.sendMessage(chatId, text, { parse_mode: 'HTML' });
        }
      } catch(err: any) {
         bot!.sendMessage(chatId, `❌ خطا در برقراری ارتباط با پنل سنایی: ${err.message}`);
      }
      answerQuery();
      return;
    }

    if (data === 'admin_rebecca_menu') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      sendRebeccaConnectionMenu(chatId);
      answerQuery();
      return;
    }

    if (data === 'set_reb_url') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_reb_url');
      bot!.sendMessage(chatId, '🔗 لطفاً آدرس کامل پنل ربکا را همراه با پورت ارسال فرمایید:\n\nمثال: <code>https://rebecca.example.com:8000</code>', { parse_mode: 'HTML' });
      answerQuery();
      return;
    }

    if (data === 'set_reb_user') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_reb_user');
      bot!.sendMessage(chatId, '👤 لطفاً نام کاربری ورود به پنل ربکا را ارسال کنید:');
      answerQuery();
      return;
    }

    if (data === 'set_reb_pass') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_reb_pass');
      bot!.sendMessage(chatId, '🔑 لطفاً کلمه عبور ورود به پنل ربکا را ارسال کنید:');
      answerQuery();
      return;
    }

    if (data === 'set_reb_apikey') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_reb_apikey');
      bot!.sendMessage(chatId, '🔑 لطفاً کلید API Key پنل ربکا را ارسال کنید:');
      answerQuery();
      return;
    }

    if (data === 'set_reb_suburl') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_reb_suburl');
      bot!.sendMessage(chatId, '🌐 لطفاً آدرس پایه ساب دامنه اختصاصی ربکا را ارسال کنید:\n\nمثال: <code>https://sub.rebeccasite.com/sub/</code>', { parse_mode: 'HTML' });
      answerQuery();
      return;
    }

    if (data === 'admin_test_rebecca') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      bot!.sendMessage(chatId, '⏳ در حال تست آنلاین اتصال به پنل ربکا (Rebecca)...');
      try {
        const testRes = await rebecca.testConnection();
        if (testRes.success) {
          bot!.sendMessage(chatId, `✅ <b>اتصال به پنل ربکا موفقیت‌آمیز بود!</b>\n\n🔹 وضعیت: ${escapeHtml(testRes.message || 'پاسخ معتبر دریافت شد')}`, { parse_mode: 'HTML' });
        } else {
          bot!.sendMessage(chatId, `❌ <b>خطا در اتصال به پنل ربکا:</b>\n\n<code>${escapeHtml(testRes.message || 'عدم دریافت پاسخ')}</code>`, { parse_mode: 'HTML' });
        }
      } catch (err: any) {
        bot!.sendMessage(chatId, `❌ خطا در بررسی اتصال به پنل ربکا: ${escapeHtml(err.message || String(err))}`);
      }
      answerQuery();
      return;
    }

    if (data === 'set_reb_service') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_reb_service');
      bot!.sendMessage(chatId, '🏢 لطفاً شناسه عددی سرویس مورد نظر خود در ربکا (Service ID) را ارسال فرمایید:\n\nنکته: با زدن دکمه «دریافت لیست سرویس‌ها» می‌توانید لیست شناسه‌های موجود در پنل را مشاهده فرمایید.');
      answerQuery();
      return;
    }

    if (data === 'admin_fetch_reb_services') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      bot!.sendMessage(chatId, '⏳ در حال دریافت لیست سرویس‌های فعال از پنل ربکا...');
      try {
        const services = await rebecca.getServices();
        if (!services || services.length === 0) {
          bot!.sendMessage(chatId, '⚠️ هیچ سرویسی در پنل ربکا یافت نشد یا دسترسی به مسیر <code>/api/v2/services</code> مقدور نیست.', { parse_mode: 'HTML' });
        } else {
          let text = `🏢 <b>لیست سرویس‌های پنل ربکا (${services.length} مورد):</b>\n\n`;
          for (const s of services) {
            text += `🆔 شناسه سرویس (Service ID): <code>${escapeHtml(String(s.id))}</code>\n` +
              `🏷 نام سرویس: <b>${escapeHtml(String(s.name || 'بدون نام'))}</b>\n` +
              (s.description ? `📝 توضیحات: ${escapeHtml(String(s.description))}\n` : '') +
              (s.user_count !== undefined ? `👥 تعداد کاربران: ${s.user_count}\n` : '') +
              `------------------------\n`;
          }
          text += `💡 جهت انتخاب به عنوان پیش‌فرض، دکمه «تغییر شناسه سرویس» را در منوی ربکا بزنید.`;
          bot!.sendMessage(chatId, text, { parse_mode: 'HTML' });
        }
      } catch (err: any) {
        bot!.sendMessage(chatId, `❌ خطا در دریافت سرویس‌های ربکا: ${err.message}`);
      }
      answerQuery();
      return;
    }

    if (data === 'admin_set_mode_xui') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ activePanelMode: 'sanaei' });
      answerQuery({ text: 'حالت پنل فعال به فقط سنایی تغییر یافت' });
      sendAdminMainMenu(chatId);
      return;
    }

    if (data === 'admin_set_mode_rebecca') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ activePanelMode: 'rebecca' });
      answerQuery({ text: 'حالت پنل فعال به فقط ربکا تغییر یافت' });
      sendAdminMainMenu(chatId);
      return;
    }

    if (data === 'admin_set_mode_mrocean') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ activePanelMode: 'mrocean' });
      answerQuery({ text: 'حالت پنل فعال به فقط مستر اوشن (MR OCEAN) تغییر یافت' });
      sendAdminMainMenu(chatId);
      return;
    }

    if (data === 'admin_set_mode_both' || data === 'admin_set_mode_sanaei_rebecca') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ activePanelMode: 'sanaei_rebecca' });
      answerQuery({ text: 'حالت پنل فعال به سنایی + ربکا تغییر یافت' });
      sendAdminMainMenu(chatId);
      return;
    }

    if (data === 'admin_set_mode_sanaei_mrocean') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ activePanelMode: 'sanaei_mrocean' });
      answerQuery({ text: 'حالت پنل فعال به سنایی + مستر اوشن تغییر یافت' });
      sendAdminMainMenu(chatId);
      return;
    }

    if (data === 'admin_set_mode_rebecca_mrocean') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ activePanelMode: 'rebecca_mrocean' });
      answerQuery({ text: 'حالت پنل فعال به ربکا + مستر اوشن تغییر یافت' });
      sendAdminMainMenu(chatId);
      return;
    }

    if (data === 'admin_set_mode_all') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ activePanelMode: 'all' });
      answerQuery({ text: 'حالت پنل فعال به همه پنل‌ها همزمان تغییر یافت' });
      sendAdminMainMenu(chatId);
      return;
    }

    if (data === 'admin_set_mode_panel4') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ activePanelMode: 'panel4' });
      answerQuery({ text: 'حالت پنل فعال به فقط پنل ۴ تغییر یافت' });
      sendAdminMainMenu(chatId);
      return;
    }

    if (data === 'admin_set_mode_sanaei_panel4') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ activePanelMode: 'sanaei_panel4' });
      answerQuery({ text: 'حالت پنل فعال به سنایی + پنل ۴ تغییر یافت' });
      sendAdminMainMenu(chatId);
      return;
    }

    if (data === 'admin_set_mode_panel5') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ activePanelMode: 'panel5' });
      answerQuery({ text: 'حالت پنل فعال به فقط پاسارگاد (پنل ۵) تغییر یافت' });
      sendAdminMainMenu(chatId);
      return;
    }

    if (data === 'admin_set_mode_sanaei_panel5') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ activePanelMode: 'sanaei_panel5' });
      answerQuery({ text: 'حالت پنل فعال به سنایی + پاسارگاد (پنل ۵) تغییر یافت' });
      sendAdminMainMenu(chatId);
      return;
    }

    if (data === 'admin_panel5_menu') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      await sendPanel5ConnectionMenu(chatId);
      answerQuery();
      return;
    }

    if (data === 'toggle_p5_enable') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      const p5 = state.panel5 || {};
      p5.enabled = p5.enabled === false ? true : false;
      db.updateState({ panel5: p5 });
      panel5.invalidateCaches();
      answerQuery({ text: p5.enabled ? 'پنل ۵ فعال شد' : 'پنل ۵ غیرفعال شد' });
      await sendPanel5ConnectionMenu(chatId);
      return;
    }

    if (data === 'set_p5_url') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_p5_url');
      bot!.sendMessage(chatId, '🔗 لطفاً آدرس کامل پنل ۵ (پاسارگاد) را ارسال فرمایید:\n\nمثال: <code>https://example.com/dashboard/</code>', { parse_mode: 'HTML' });
      answerQuery();
      return;
    }

    if (data === 'set_p5_user') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_p5_user');
      bot!.sendMessage(chatId, '👤 لطفاً نام کاربری ورود به پنل ۵ (پاسارگاد) را ارسال کنید:');
      answerQuery();
      return;
    }

    if (data === 'set_p5_pass') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_p5_pass');
      bot!.sendMessage(chatId, '🔑 لطفاً رمز عبور ورود به پنل ۵ (پاسارگاد) را ارسال کنید:');
      answerQuery();
      return;
    }

    if (data === 'set_p5_apikey') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_p5_apikey');
      bot!.sendMessage(chatId, '🗝 لطفاً کلید API Key پنل ۵ (پاسارگاد) را ارسال کنید (یا برای پاک کردن عدد 0 را بفرستید):');
      answerQuery();
      return;
    }

    if (data === 'set_p5_suburl') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_p5_suburl');
      bot!.sendMessage(chatId, '🌐 لطفاً آدرس پایه لینک سابسکریپشن پنل ۵ را ارسال کنید (یا برای استفاده از پیش‌فرض پنل عدد 0 را بفرستید):');
      answerQuery();
      return;
    }

    if (data === 'set_p5_inbound') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_p5_inbound');
      bot!.sendMessage(chatId, '📡 لطفاً شناسه عددی گروه پیش‌فرض در پنل ۵ (مثلاً 24) را ارسال کنید:');
      answerQuery();
      return;
    }

    if (data === 'test_p5_conn') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      bot!.sendMessage(chatId, '⏳ در حال تست آنلاین اتصال و احراز هویت در پنل ۵ (پاسارگاد)...');
      try {
        const testRes = await panel5.testConnection();
        if (testRes.success) {
          bot!.sendMessage(chatId, `✅ <b>اتصال به پنل ۵ (پاسارگاد) برقرار است!</b>\n\n🔹 ${escapeHtml(testRes.message)}`, { parse_mode: 'HTML' });
        } else {
          bot!.sendMessage(chatId, `❌ <b>خطا در اتصال به پنل ۵:</b>\n\n<code>${escapeHtml(testRes.message || 'عدم دریافت پاسخ')}</code>`, { parse_mode: 'HTML' });
        }
      } catch (err: any) {
        bot!.sendMessage(chatId, `❌ خطا در بررسی اتصال پنل ۵: ${escapeHtml(err.message || String(err))}`);
      }
      answerQuery();
      return;
    }

    if (data === 'view_p5_inbounds') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      bot!.sendMessage(chatId, '⏳ در حال واکشی لیست گروه‌های پنل ۵ (پاسارگاد)...');
      try {
        const list = await panel5.getInbounds(undefined, true);
        if (!list || list.length === 0) {
          bot!.sendMessage(chatId, '⚠️ هیچ گروه فعالی یافت نشد.');
        } else {
          let txt = `📡 <b>گروه‌های فعال در پنل ۵ - پاسارگاد (${list.length} مورد):</b>\n\n`;
          list.forEach((ib: any) => {
            txt += `🆔 شناسه (Group ID): <code>${escapeHtml(String(ib.id))}</code>\n🏷 نام گروه: <b>${escapeHtml(String(ib.remark || ib.name))}</b>\n------------------------\n`;
          });
          bot!.sendMessage(chatId, txt, { parse_mode: 'HTML' });
        }
      } catch (err: any) {
        bot!.sendMessage(chatId, `❌ خطا در دریافت گروه‌های پنل ۵: ${escapeHtml(err.message || String(err))}`);
      }
      answerQuery();
      return;
    }

    if (data === 'view_p5_stats') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      bot!.sendMessage(chatId, '⏳ در حال دریافت آمار سیستم و سهمیه اپراتور پنل ۵ (پاسارگاد)...');
      try {
        const [adm, sys] = await Promise.all([panel5.getAdminInfo(), panel5.getSystemStats()]);
        const usedGb = adm?.used_traffic ? (adm.used_traffic / (1024 ** 3)).toFixed(2) : '0';
        const limitGb = adm?.data_limit ? (adm.data_limit / (1024 ** 3)).toFixed(2) : null;
        const remGb = (adm?.data_limit && adm?.used_traffic !== undefined)
          ? Math.max(0, (adm.data_limit - adm.used_traffic) / (1024 ** 3)).toFixed(2)
          : null;
        const msg = `📊 <b>وضعیت اپراتور و سرور پاسارگاد (پنل ۵)</b>:\n\n` +
          `👤 <b>اکانت اپراتور:</b> <code>${escapeHtml(adm?.username || '-')}</code>\n` +
          `📊 <b>مصرف کل اپراتور:</b> <b>${usedGb} GB</b>${limitGb ? ` از <b>${limitGb} GB</b> (باقیمانده: <b>${remGb} GB</b>)` : ''}\n` +
          `👥 <b>کاربران کل:</b> <code>${sys?.total_user ?? adm?.total_users ?? 0}</code>\n` +
          `🟢 <b>آنلاین فعلی:</b> <code>${sys?.online_users ?? 0}</code> | <b>فعال:</b> <code>${sys?.active_users ?? 0}</code> | <b>در انتظار (On-Hold):</b> <code>${sys?.on_hold_users ?? 0}</code>\n` +
          `⏳ <b>منقضی:</b> <code>${sys?.expired_users ?? 0}</code> | <b>حجم تمام‌شده:</b> <code>${sys?.limited_users ?? 0}</code>\n` +
          `🔧 <b>نسخه هسته پاسارگاد:</b> <code>${escapeHtml(sys?.version || '-')}</code>`;
        bot!.sendMessage(chatId, msg, { parse_mode: 'HTML' });
      } catch (err: any) {
        bot!.sendMessage(chatId, `❌ خطا در دریافت آمار پنل ۵: ${escapeHtml(err.message || String(err))}`);
      }
      answerQuery();
      return;
    }

    if (data === 'admin_set_mode_panel6') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ activePanelMode: 'panel6' });
      answerQuery({ text: 'حالت پنل فعال به فقط پاسارگاد ۲ (پنل ۶) تغییر یافت' });
      sendAdminMainMenu(chatId);
      return;
    }

    if (data === 'admin_set_mode_sanaei_panel6') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ activePanelMode: 'sanaei_panel6' });
      answerQuery({ text: 'حالت پنل فعال به سنایی + پاسارگاد ۲ (پنل ۶) تغییر یافت' });
      sendAdminMainMenu(chatId);
      return;
    }

    if (data === 'admin_panel6_menu') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      await sendPanel6ConnectionMenu(chatId);
      answerQuery();
      return;
    }

    if (data === 'toggle_p6_enable') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      const p6 = state.panel6 || {};
      p6.enabled = p6.enabled === false ? true : false;
      db.updateState({ panel6: p6 });
      panel6.invalidateCaches();
      answerQuery({ text: p6.enabled ? 'پنل ۶ (پاسارگاد ۲) فعال شد' : 'پنل ۶ (پاسارگاد ۲) غیرفعال شد' });
      await sendPanel6ConnectionMenu(chatId);
      return;
    }

    if (data === 'set_p6_url') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_p6_url');
      bot!.sendMessage(chatId, '🔗 لطفاً آدرس کامل پنل ۶ (پاسارگاد ۲) را ارسال فرمایید:\n\nمثال: <code>https://example.com/dashboard/</code>', { parse_mode: 'HTML' });
      answerQuery();
      return;
    }

    if (data === 'set_p6_user') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_p6_user');
      bot!.sendMessage(chatId, '👤 لطفاً نام کاربری ورود به پنل ۶ (پاسارگاد ۲) را ارسال کنید:');
      answerQuery();
      return;
    }

    if (data === 'set_p6_pass') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_p6_pass');
      bot!.sendMessage(chatId, '🔑 لطفاً رمز عبور ورود به پنل ۶ (پاسارگاد ۲) را ارسال کنید:');
      answerQuery();
      return;
    }

    if (data === 'set_p6_apikey') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_p6_apikey');
      bot!.sendMessage(chatId, '🗝 لطفاً کلید API Key پنل ۶ (پاسارگاد ۲) را ارسال کنید (یا برای پاک کردن عدد 0 را بفرستید):');
      answerQuery();
      return;
    }

    if (data === 'set_p6_suburl') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_p6_suburl');
      bot!.sendMessage(chatId, '🌐 لطفاً آدرس پایه لینک سابسکریپشن پنل ۶ را ارسال کنید (یا برای استفاده از پیش‌فرض پنل عدد 0 را بفرستید):');
      answerQuery();
      return;
    }

    if (data === 'set_p6_inbound') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_p6_inbound');
      bot!.sendMessage(chatId, '📡 لطفاً شناسه عددی گروه پیش‌فرض در پنل ۶ (مثلاً 24) را ارسال کنید:');
      answerQuery();
      return;
    }

    if (data === 'test_p6_conn') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      bot!.sendMessage(chatId, '⏳ در حال تست آنلاین اتصال و احراز هویت در پنل ۶ (پاسارگاد ۲)...');
      try {
        const testRes = await panel6.testConnection();
        if (testRes.success) {
          bot!.sendMessage(chatId, `✅ <b>اتصال به پنل ۶ (پاسارگاد ۲) برقرار است!</b>\n\n🔹 ${escapeHtml(testRes.message)}`, { parse_mode: 'HTML' });
        } else {
          bot!.sendMessage(chatId, `❌ <b>خطا در اتصال به پنل ۶ (پاسارگاد ۲):</b>\n\n<code>${escapeHtml(testRes.message || 'عدم دریافت پاسخ')}</code>`, { parse_mode: 'HTML' });
        }
      } catch (err: any) {
        bot!.sendMessage(chatId, `❌ خطا در بررسی اتصال پنل ۶: ${escapeHtml(err.message || String(err))}`);
      }
      answerQuery();
      return;
    }

    if (data === 'view_p6_inbounds') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      bot!.sendMessage(chatId, '⏳ در حال واکشی لیست گروه‌های پنل ۶ (پاسارگاد ۲)...');
      try {
        const list = await panel6.getInbounds(undefined, true);
        if (!list || list.length === 0) {
          bot!.sendMessage(chatId, '⚠️ هیچ گروه فعالی یافت نشد.');
        } else {
          let txt = `📡 <b>گروه‌های فعال در پنل ۶ - پاسارگاد ۲ (${list.length} مورد):</b>\n\n`;
          list.forEach((ib: any) => {
            txt += `🆔 شناسه (Group ID): <code>${escapeHtml(String(ib.id))}</code>\n🏷 نام گروه: <b>${escapeHtml(String(ib.remark || ib.name))}</b>\n------------------------\n`;
          });
          bot!.sendMessage(chatId, txt, { parse_mode: 'HTML' });
        }
      } catch (err: any) {
        bot!.sendMessage(chatId, `❌ خطا در دریافت گروه‌های پنل ۶: ${escapeHtml(err.message || String(err))}`);
      }
      answerQuery();
      return;
    }

    if (data === 'view_p6_stats') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      bot!.sendMessage(chatId, '⏳ در حال دریافت آمار سیستم و سهمیه اپراتور پنل ۶ (پاسارگاد ۲)...');
      try {
        const [adm, sys] = await Promise.all([panel6.getAdminInfo(), panel6.getSystemStats()]);
        const usedGb = adm?.used_traffic ? (adm.used_traffic / (1024 ** 3)).toFixed(2) : '0';
        const limitGb = adm?.data_limit ? (adm.data_limit / (1024 ** 3)).toFixed(2) : null;
        const remGb = (adm?.data_limit && adm?.used_traffic !== undefined)
          ? Math.max(0, (adm.data_limit - adm.used_traffic) / (1024 ** 3)).toFixed(2)
          : null;
        const msg = `📊 <b>وضعیت اپراتور و سرور پاسارگاد ۲ (پنل ۶)</b>:\n\n` +
          `👤 <b>اکانت اپراتور:</b> <code>${escapeHtml(adm?.username || '-')}</code>\n` +
          `📊 <b>مصرف کل اپراتور:</b> <b>${usedGb} GB</b>${limitGb ? ` از <b>${limitGb} GB</b> (باقیمانده: <b>${remGb} GB</b>)` : ''}\n` +
          `👥 <b>کاربران کل:</b> <code>${sys?.total_user ?? adm?.total_users ?? 0}</code>\n` +
          `🟢 <b>آنلاین فعلی:</b> <code>${sys?.online_users ?? 0}</code> | <b>فعال:</b> <code>${sys?.active_users ?? 0}</code> | <b>در انتظار (On-Hold):</b> <code>${sys?.on_hold_users ?? 0}</code>\n` +
          `⏳ <b>منقضی:</b> <code>${sys?.expired_users ?? 0}</code> | <b>حجم تمام‌شده:</b> <code>${sys?.limited_users ?? 0}</code>\n` +
          `🔧 <b>نسخه هسته پاسارگاد ۲:</b> <code>${escapeHtml(sys?.version || '-')}</code>`;
        bot!.sendMessage(chatId, msg, { parse_mode: 'HTML' });
      } catch (err: any) {
        bot!.sendMessage(chatId, `❌ خطا در دریافت آمار پنل ۶: ${escapeHtml(err.message || String(err))}`);
      }
      answerQuery();
      return;
    }

    if (data === 'admin_panel4_menu') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      sendPanel4ConnectionMenu(chatId);
      answerQuery();
      return;
    }

    if (data === 'toggle_p4_enable') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      const p4 = state.panel4 || {};
      p4.enabled = p4.enabled === false ? true : false;
      db.updateState({ panel4: p4 });
      answerQuery({ text: p4.enabled ? 'پنل ۴ فعال شد' : 'پنل ۴ غیرفعال شد' });
      sendPanel4ConnectionMenu(chatId);
      return;
    }

    if (data === 'set_p4_url') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_p4_url');
      bot!.sendMessage(chatId, '🔗 لطفاً آدرس کامل پنل ۴ را ارسال فرمایید:\n\nمثال: <code>https://app.solidlayerco.com</code>', { parse_mode: 'HTML' });
      answerQuery();
      return;
    }

    if (data === 'set_p4_user') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_p4_user');
      bot!.sendMessage(chatId, '👤 لطفاً نام کاربری ورود به پنل ۴ را ارسال کنید:');
      answerQuery();
      return;
    }

    if (data === 'set_p4_pass') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_p4_pass');
      bot!.sendMessage(chatId, '🔑 لطفاً رمز عبور ورود به پنل ۴ را ارسال کنید:');
      answerQuery();
      return;
    }

    if (data === 'set_p4_apikey') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_p4_apikey');
      bot!.sendMessage(chatId, '🗝 لطفاً کلید API Key پنل ۴ را ارسال کنید (یا برای دریافت خودکار عدد 0 را بفرستید):');
      answerQuery();
      return;
    }

    if (data === 'set_p4_suburl') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_p4_suburl');
      bot!.sendMessage(chatId, '🌐 لطفاً آدرس پایه لینک سابسکریپشن پنل ۴ را ارسال کنید (یا برای استفاده از پیش‌فرض پنل عدد 0 را بفرستید):');
      answerQuery();
      return;
    }

    if (data === 'set_p4_inbound') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_p4_inbound');
      bot!.sendMessage(chatId, '📡 لطفاً شناسه عددی سرویس پیش‌فرض در پنل ۴ (مثلاً 4) را ارسال کنید:');
      answerQuery();
      return;
    }

    if (data === 'test_p4_conn') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      bot!.sendMessage(chatId, '⏳ در حال تست آنلاین اتصال و احراز هویت در پنل ۴...');
      try {
        const testRes = await panel4.testConnection();
        if (testRes.success) {
          bot!.sendMessage(chatId, `✅ <b>اتصال به پنل ۴ برقرار است!</b>\n\n🔹 ${escapeHtml(testRes.message)}`, { parse_mode: 'HTML' });
        } else {
          bot!.sendMessage(chatId, `❌ <b>خطا در اتصال به پنل ۴:</b>\n\n<code>${escapeHtml(testRes.message || 'عدم دریافت پاسخ')}</code>`, { parse_mode: 'HTML' });
        }
      } catch (err: any) {
        bot!.sendMessage(chatId, `❌ خطا در بررسی اتصال پنل ۴: ${escapeHtml(err.message || String(err))}`);
      }
      answerQuery();
      return;
    }

    if (data === 'view_p4_inbounds') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      bot!.sendMessage(chatId, '⏳ در حال واکشی لیست سرویس‌ها و اینباندهای پنل ۴...');
      try {
        const list = await panel4.getInbounds();
        if (!list || list.length === 0) {
          bot!.sendMessage(chatId, '⚠️ هیچ سرویسی یافت نشد.');
        } else {
          let txt = `📡 <b>سرویس‌های فعال در پنل ۴ (${list.length} مورد):</b>\n\n`;
          list.forEach((ib: any) => {
            txt += `🆔 شناسه (Service ID): <code>${escapeHtml(String(ib.id))}</code>\n🏷 نام سرویس: <b>${escapeHtml(String(ib.remark || ib.name || ib.tag))}</b>\n🌐 پروتکل: <code>${escapeHtml(String(ib.protocol || 'Multi-Protocol'))}</code>\n------------------------\n`;
          });
          bot!.sendMessage(chatId, txt, { parse_mode: 'HTML' });
        }
      } catch (err: any) {
        bot!.sendMessage(chatId, `❌ خطا در دریافت سرویس‌های پنل ۴: ${escapeHtml(err.message || String(err))}`);
      }
      answerQuery();
      return;
    }

    if (data === 'p4_bulk_preview') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      bot!.sendMessage(chatId, '⏳ در حال دریافت پیش‌نمایش وضعیت کل اشتراک‌های پنل ۴ (/api/actions/preview)...');
      try {
        const prev = await panel4.getActionsPreview();
        const msg = `📊 <b>پیش‌نمایش وضعیت اشتراک‌های پنل ۴ (Actions Preview):</b>\n\n` +
          `👥 <b>کل اشتراک‌ها:</b> <code>${prev.total ?? 0}</code>\n` +
          `✅ <b>فعال (Active):</b> <code>${prev.active ?? 0}</code>\n` +
          `⏳ <b>در انتظار اولین اتصال (On-Hold):</b> <code>${prev.on_hold ?? 0}</code>\n` +
          `⌛ <b>منقضی شده (Expired):</b> <code>${prev.expired ?? 0}</code>\n` +
          `📉 <b>حجم تمام‌شده (Limited):</b> <code>${prev.limited ?? 0}</code>\n` +
          `📦 <b>دارای سقف حجم (Finite):</b> <code>${prev.finite ?? 0}</code>\n` +
          `♾ <b>نامحدود (Unlimited):</b> <code>${prev.unlimited ?? 0}</code>`;
        bot!.sendMessage(chatId, msg, { parse_mode: 'HTML' });
      } catch (err: any) {
        bot!.sendMessage(chatId, `❌ خطا در دریافت پیش‌نمایش پنل ۴: ${escapeHtml(err.message || String(err))}`);
      }
      answerQuery();
      return;
    }

    if (data === 'p4_bulk_add_days' || data === 'p4_bulk_sub_days') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, data);
      const actionLabel = data === 'p4_bulk_add_days' ? 'افزودن به اعتبار' : 'کسر از اعتبار';
      bot!.sendMessage(chatId, `⏱ لطفاً تعداد روز مورد نظر جهت <b>${actionLabel}</b> تمامی اشتراک‌های فعال پنل ۴ را به صورت عدد انگلیسی ارسال نمایید (مثلاً <code>5</code>):`, { parse_mode: 'HTML' });
      answerQuery();
      return;
    }

    if (data === 'p4_bulk_add_gb' || data === 'p4_bulk_sub_gb') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, data);
      const actionLabel = data === 'p4_bulk_add_gb' ? 'افزودن به حجم' : 'کسر از حجم';
      bot!.sendMessage(chatId, `📦 لطفاً مقدار گیگابایت (GB) مورد نظر جهت <b>${actionLabel}</b> تمامی اشتراک‌های حجم‌دار پنل ۴ را به صورت عدد انگلیسی ارسال نمایید (مثلاً <code>10</code>):`, { parse_mode: 'HTML' });
      answerQuery();
      return;
    }

    if (data === 'admin_mrocean_menu') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      sendMrOceanConnectionMenu(chatId);
      answerQuery();
      return;
    }

    if (data === 'set_mo_url') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_mo_url');
      bot!.sendMessage(chatId, '🔗 لطفاً آدرس کامل پنل نمایندگی مستر اوشن را ارسال فرمایید:\n\nمثال: <code>https://panel.mrocean.ir</code>', { parse_mode: 'HTML' });
      answerQuery();
      return;
    }

    if (data === 'set_mo_user') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_mo_user');
      bot!.sendMessage(chatId, '👤 لطفاً نام کاربری نمایندگی ورود به مستر اوشن را ارسال کنید:');
      answerQuery();
      return;
    }

    if (data === 'set_mo_pass') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_mo_pass');
      bot!.sendMessage(chatId, '🔑 لطفاً کلمه عبور ورود به پنل مستر اوشن را ارسال کنید:');
      answerQuery();
      return;
    }

    if (data === 'set_mo_apikey') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_mo_apikey');
      bot!.sendMessage(chatId, '🔑 لطفاً کلید API Key / Reseller Key مستر اوشن را ارسال کنید:');
      answerQuery();
      return;
    }

    if (data === 'set_mo_serviceid') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      adminSession.set(chatId, 'set_mo_serviceid');
      bot!.sendMessage(chatId, '🏢 لطفاً شناسه سرویس عددی خود در مستر اوشن (مثلاً 347) را ارسال فرمایید:');
      answerQuery();
      return;
    }

    if (data === 'admin_test_mrocean') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      bot!.sendMessage(chatId, '⏳ در حال تست آنلاین اتصال و احراز هویت در پنل مستر اوشن...');
      try {
        const testRes = await mrocean.testConnection();
        if (testRes.success) {
          bot!.sendMessage(chatId, testRes.message, { parse_mode: 'HTML' });
        } else {
          bot!.sendMessage(chatId, `❌ <b>خطا در اتصال به پنل مستر اوشن:</b>\n\n<code>${escapeHtml(testRes.message || 'عدم دریافت پاسخ')}</code>`, { parse_mode: 'HTML' });
        }
      } catch (err: any) {
        bot!.sendMessage(chatId, `❌ خطا در بررسی اتصال مستر اوشن: ${escapeHtml(err.message || String(err))}`);
      }
      answerQuery();
      return;
    }

    if (data === 'admin_mo_dashboard') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      bot!.sendMessage(chatId, '⏳ در حال دریافت آمار زنده داشبورد مستر اوشن...');
      try {
        const dash = await mrocean.getDashboard();
        const title = dash.title || `سرویس ${dash.serviceId}`;
        const usersTotal = dash.usersTotal !== undefined ? dash.usersTotal : (dash.users?.length || 0);
        const usersLimit = dash.usersLimit || 50;
        const activeTotal = dash.activeTotal !== undefined ? dash.activeTotal : 0;
        const onlineTotal = dash.onlineTotal !== undefined ? dash.onlineTotal : 0;
        const usageGb = ((dash.usageTotal || 0) / (1024 * 1024 * 1024)).toFixed(2);
        const maxGb = dash.maxUserDataGb ? `${dash.maxUserDataGb} گیگابایت` : 'نامحدود';

        const msg = `📊 <b>آمار زنده داشبورد نمایندگی مستر اوشن:</b>\n\n` +
          `🏢 <b>سرویس:</b> ${escapeHtml(title)} (شناسه: <code>${dash.serviceId}</code>)\n` +
          `👥 <b>ظرفیت کاربران:</b> ${usersTotal} از ${usersLimit} کاربر (فعال: <b>${activeTotal}</b> | آنلاین: <b>${onlineTotal}</b>)\n` +
          `📈 <b>کل مصرف ثبت‌شده:</b> ${usageGb} GB\n` +
          `⚡ <b>سقف حجم هر کاربر:</b> ${maxGb}\n` +
          `⏳ <b>انقضای سرویس:</b> ${dash.expiresAtText || 'فعال'}`;

        bot!.sendMessage(chatId, msg, { parse_mode: 'HTML' });
      } catch (err: any) {
        bot!.sendMessage(chatId, `❌ خطا در دریافت آمار داشبورد: ${err.message}`);
      }
      answerQuery();
      return;
    }

    if (data === 'admin_test_menu') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      sendTestSettingsMenu(chatId);
      answerQuery();
      return;
    }

    if (data === 'admin_products_menu') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      sendProductsMenu(chatId);
      answerQuery();
      return;
    }

    if (data === 'admin_online_users_all') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      answerQuery({ text: '⏳ در حال واکشی آمار آنلاین...' });
      await sendOnlineUsersMenu(chatId, 'all', query.message?.message_id);
      return;
    }

    if (data === 'admin_online_sanaei') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      answerQuery({ text: '⏳ در حال واکشی آمار سنایی...' });
      await sendOnlineUsersMenu(chatId, 'sanaei', query.message?.message_id);
      return;
    }

    if (data === 'admin_online_rebecca') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      answerQuery({ text: '⏳ در حال واکشی آمار ربکا...' });
      await sendOnlineUsersMenu(chatId, 'rebecca', query.message?.message_id);
      return;
    }

    if (data === 'admin_online_mrocean') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      answerQuery({ text: '⏳ در حال واکشی آمار مستر اوشن...' });
      await sendOnlineUsersMenu(chatId, 'mrocean', query.message?.message_id);
      return;
    }

    if (data === 'admin_online_panel4') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      answerQuery({ text: '⏳ در حال واکشی آمار پنل ۴...' });
      await sendOnlineUsersMenu(chatId, 'panel4', query.message?.message_id);
      return;
    }

    if (data === 'admin_online_panel5') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      answerQuery({ text: '⏳ در حال واکشی آمار پنل ۵ (پاسارگاد)...' });
      await sendOnlineUsersMenu(chatId, 'panel5', query.message?.message_id);
      return;
    }

    if (data === 'admin_online_panel6') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      answerQuery({ text: '⏳ در حال واکشی آمار پنل ۶ (پاسارگاد ۲)...' });
      await sendOnlineUsersMenu(chatId, 'panel6', query.message?.message_id);
      return;
    }

    if (data === 'seller_open_cvol') {
      const userObj = db.getUser(chatId);
      if (!userObj || !userObj.isSeller) {
        answerQuery({ text: 'دسترسی همکار ندارید', show_alert: true });
        return;
      }
      answerQuery();
      sendSellerCustomVolumeMenu(chatId, userObj);
      return;
    }

    if (data && data.startsWith('reseller_approve_')) {
      const orderId = data.replace('reseller_approve_', '');
      answerQuery({ text: 'در حال تایید و صدور کانفیگ برای مشتری...' });
      const { resellerBotManager } = await import('./resellerBotManager.js');
      const res = await resellerBotManager.fulfillResellerOrder(chatId, orderId);
      if (res.success) {
        bot!.editMessageText(`✅ <b>سفارش مشتری با موفقیت تایید و کانفیگ در ربات اختصاصی شما به ایشان تحویل داده شد!</b>\n\n🔗 لینک تحویلی:\n<code>${res.subUrl || ''}</code>`, {
          chat_id: chatId,
          message_id: query.message!.message_id,
          parse_mode: 'HTML'
        }).catch(() => {});
      } else {
        bot!.sendMessage(chatId, `❌ خطا در صدور سفارش: ${res.message}`).catch(() => {});
      }
      return;
    }

    if (data && data.startsWith('reseller_reject_')) {
      const orderId = data.replace('reseller_reject_', '');
      answerQuery({ text: 'سفارش لغو شد.' });
      const { resellerBotManager } = await import('./resellerBotManager.js');
      await resellerBotManager.rejectResellerOrder(chatId, orderId);
      bot!.editMessageText(`❌ <b>سفارش مشتری رد شد و به ایشان اطلاع داده شد.</b>`, {
        chat_id: chatId,
        message_id: query.message!.message_id,
        parse_mode: 'HTML'
      }).catch(() => {});
      return;
    }

    if (data && data.startsWith('seller_cvol_')) {
      const userObj = db.getUser(chatId);
      if (!userObj || !userObj.isSeller) {
        answerQuery({ text: 'دسترسی همکار ندارید', show_alert: true });
        return;
      }

      if (data.startsWith('seller_cvol_panel_')) {
        const panelKey = data.replace('seller_cvol_panel_', '');
        answerQuery();
        sendSellerCustomVolumeMenu(chatId, userObj, panelKey);
        return;
      }

      if (data === 'seller_cvol_manual' || data.startsWith('seller_cvol_manual_')) {
        const panelKey = data.startsWith('seller_cvol_manual_') ? data.replace('seller_cvol_manual_', '') : undefined;
        const pricing = resolveCustomVolumePanelPricing(db.getState(), userObj, getSellerDiscountForProduct(userObj), panelKey);
        userSession.set(chatId, { action: 'seller_custom_volume_gb', panelType: panelKey });
        answerQuery();
        bot!.sendMessage(
          chatId,
          `✏️ <b>ورود حجم دستی (ویژه همکار)</b>:\n\n` +
            `🏢 <b>پنل انتخابی:</b> ${escapeHtml(pricing.panelLabel)}\n` +
            `💰 <b>نرخ هر گیگابایت:</b> <code>${pricing.finalRatePerGb.toLocaleString()}</code> تومان\n\n` +
            `لطفاً میزان حجم مد نظر خود را به <b>گیگابایت</b> ارسال فرمایید:\n(مثلاً: <code>15</code> یا <code>25</code> یا <code>70</code>)`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[{ text: '❌ انصراف', callback_data: 'cancel_purchase' }]]
            }
          }
        );
        return;
      }

      let targetPanelForBuy: PanelType | undefined = undefined;
      let volNum = NaN;
      if (data.startsWith('seller_cvol_buy_')) {
        const rest = data.replace('seller_cvol_buy_', '');
        const lastIdx = rest.lastIndexOf('_');
        if (lastIdx > 0) {
          targetPanelForBuy = rest.slice(0, lastIdx) as PanelType;
          volNum = parseInt(rest.slice(lastIdx + 1));
        }
      } else {
        volNum = parseInt(data.replace('seller_cvol_', ''));
      }

      if (isNaN(volNum) || volNum <= 0) {
        answerQuery({ text: 'حجم نامعتبر است', show_alert: true });
        return;
      }
      answerQuery({ text: `در حال ساخت کانفیگ ${volNum} گیگابایت...` });
      const loadingMsg = await bot!.sendMessage(chatId, `⏳ در حال ساخت آنی کانفیگ ${volNum} گیگابایت برای همکار...`);
      try {
        const newPurchase = await executeSellerCustomVolumePurchase({
          sellerChatId: chatId,
          volumeGb: volNum,
          panelType: targetPanelForBuy
        });
        await sendCleanCustomerConfigMessage(chatId, newPurchase);
        bot!.deleteMessage(chatId, loadingMsg.message_id).catch(() => {});
      } catch (err: any) {
        bot!.editMessageText(`❌ خطا در ایجاد سرویس: ${err.message}`, {
          chat_id: chatId,
          message_id: loadingMsg.message_id
        }).catch(() => {});
      }
      return;
    }

    if (data === 'admin_users_menu') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      sendUsersMenu(chatId);
      answerQuery();
      return;
    }

    if (data === 'list_all_users') {
      if (isAdmin) {
        if (state.users.length === 0) {
          bot!.sendMessage(chatId, '❌ هیچ کاربری ثبت نشده است.');
        } else {
          let text = '📋 لیست کل کاربران ربات:\n\n';
          state.users.forEach((u, idx) => {
            text += `${idx + 1}- 👤 ${u.username ? '@' + u.username : 'بدون یوزرنیم'}\n🆔 آیدی عددی: \`${u.chatId}\`\n💰 موجودی: ${(u.balance || 0).toLocaleString()} تومان\n👤 نقش: ${u.isSeller ? 'همکار' : 'عادی'}\n------------------\n`;
            if (text.length > 3500) {
              bot!.sendMessage(chatId, text, { parse_mode: 'Markdown' });
              text = '';
            }
          });
          if (text) {
             bot!.sendMessage(chatId, text, { parse_mode: 'Markdown' });
          }
        }
      }
      answerQuery();
      return;
    }

    if (data === 'list_sellers_only') {
      if (isAdmin) {
        const sellers = state.users.filter(u => u.isSeller);
        if (sellers.length === 0) {
          bot!.sendMessage(chatId, '❌ هیچ همکار فروشنده‌ای ثبت نشده است.');
        } else {
          let text = '👥 *لیست کل فروشندگان همکار*:\n\n' +
            'جهت مشاهده آمار دقیق‌تر و گزارش فروش، حجم کلی، رئال کلی، تخفیفات و وضعیت مالی هر همکار، روی دکمه شیشه‌ای زیر ضربه بزنید:\n\n';
          
          const inline_keyboard: any[] = [];
          sellers.forEach((s, idx) => {
            const displayName = s.nickname || s.username || `همکار ${s.chatId}`;
            text += `*${idx + 1}-* 👤 *${displayName}*\n🆔 شناسه: \`${s.chatId}\`\n📉 بدهی: ${(s.debt || 0).toLocaleString()} تومان\n💰 فروش: ${(s.totalSales || 0).toLocaleString()} تومان\n\n`;
            
            inline_keyboard.push([{ text: `📊 گزارش دقیق ${displayName}`, callback_data: `admin_seller_rep_${s.chatId}` }]);
          });
          
          inline_keyboard.push([{ text: '🔙 بازگشت به منوی کاربران', callback_data: 'admin_users_menu' }]);
          
          bot!.sendMessage(chatId, text, {
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard }
          });
        }
      }
      answerQuery();
      return;
    }

    if (data === 'toggle_hide_prices_bot') {
      const userObj = db.getUser(chatId);
      if (userObj && userObj.isSeller) {
        userObj.hidePricesInBot = !userObj.hidePricesInBot;
        db.saveUser(userObj);
        const statusStr = userObj.hidePricesInBot ? '🙈 فعال (قیمت‌ها در ربات مخفی شدند)' : '👁‍🗨 غیرفعال (قیمت‌ها نمایش داده می‌شوند)';
        answerQuery({ text: `وضعیت تغییر کرد: ${statusStr}`, show_alert: true });
        bot!.sendMessage(chatId, `✨ <b>حالت فروش حضوری در ربات:</b> ${statusStr}\n\nاکنون هنگام زدن دکمه خرید سرویس همکار، قیمت‌های خرید و درصد تخفیفات از منوی لیست پکیج‌های ربات حذف شده‌اند.`);
      }
      return;
    }

    if (data === 'regenerate_seller_api_key') {
      const userObj = db.getUser(chatId);
      if (userObj && userObj.isSeller) {
        userObj.apiKey = generateSellerApiKey(chatId);
        userObj.apiEnabled = true;
        db.saveUser(userObj);
        answerQuery({ text: '✅ کلید API جدید با موفقیت صادر شد.', show_alert: true });
        bot!.sendMessage(chatId, `🔑 <b>کلید اختصاصی API شما تغییر یافت:</b>\n\n<code>${escapeHtml(userObj.apiKey)}</code>\n\n⚠️ <i>توجه: کلید قبلی غیرفعال شد. لطفاً کلید جدید را در ربات یا سیستم متصل خود جایگزین نمایید.</i>`, { parse_mode: 'HTML' });
      }
      return;
    }

    if (data && data.startsWith('user_rep_pdf_')) {
      const parts = data.replace('user_rep_pdf_', '').split('_');
      const targetChatId = parseInt(parts[0], 10);
      const rawStart = parts[1] !== undefined && parts[1] !== '' ? parseInt(parts[1], 10) : undefined;
      const rawEnd = parts[2] !== undefined && parts[2] !== '' ? parseInt(parts[2], 10) : undefined;

      const targetUser = db.getUser(targetChatId);
      if (!targetUser) {
        answerQuery({ text: '❌ کاربر مورد نظر یافت نشد.', show_alert: true });
        return;
      }

      answerQuery({ text: '⏳ در حال ساخت فایل PDF صورتحساب...' });
      bot!.sendMessage(chatId, '⏳ در حال خروجی گرفتن و ساخت فایل PDF صورتحساب دقیق... لطفاً چند لحظه شکیبا باشید.');

      try {
        let options: PdfRangeOptions = {};
        let rangeCaption = 'کل اسناد (از ابتدا تاکنون)';
        if (rawStart !== undefined && rawEnd !== undefined) {
          if (rawStart > 0) {
            const startDateStr = formatShamsiDate(new Date(rawStart));
            const endDateStr = formatShamsiDate(new Date(rawEnd));
            options = { startMs: rawStart, endMs: rawEnd, startDateStr, endDateStr };
            rangeCaption = `از ${startDateStr} تا ${endDateStr}`;
          } else {
            const endDateStr = formatShamsiDate(new Date(rawEnd));
            options = { startMs: 0, endMs: rawEnd, startDateStr: 'ابتدا', endDateStr };
          }
        }

        const pdfBuffer = await generateUserStatementPdf(targetUser, options);
        const fileName = `Statement_${targetUser.chatId}_${Date.now()}.pdf`;

        await bot!.sendDocument(
          chatId,
          pdfBuffer,
          {
            caption: `📄 <b>فایل رسمی PDF صورتحساب حسابداری و دفتر معین</b>\n\n` +
                     `👤 <b>طرف حساب:</b> ${escapeHtml(targetUser.nickname || targetUser.username || String(targetUser.chatId))}\n` +
                     `🆔 <b>شناسه عددی:</b> <code>${targetUser.chatId}</code>\n` +
                     `🗓 <b>دوره صورتحساب:</b> <code>${rangeCaption}</code>\n` +
                     `📅 <b>تاریخ صدور:</b> <code>${new Date().toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran' })}</code>`
          },
          { filename: fileName, contentType: 'application/pdf' }
        );
      } catch (err: any) {
        console.error('[PDF Generation Error]', err);
        bot!.sendMessage(chatId, `❌ خطایی هنگام ساخت فایل PDF رخ داد: ${err.message}`);
      }
      return;
    }

    if (data && data.startsWith('user_rep_filter_shamsi_')) {
      const targetChatId = parseInt(data.replace('user_rep_filter_shamsi_', ''), 10);
      const targetUser = db.getUser(targetChatId);
      if (!targetUser) {
        answerQuery({ text: '❌ کاربر مورد نظر یافت نشد.', show_alert: true });
        return;
      }

      const menuText = `🔍 <b>جستجو و فیلتر صورتحساب بر اساس بازه تاریخی شمسی</b>\n\n` +
        `👤 <b>طرف حساب:</b> <b>${escapeHtml(targetUser.nickname || targetUser.username || String(targetUser.chatId))}</b> (<code>${targetUser.chatId}</code>)\n\n` +
        `لطفاً یکی از بازه‌های پیشنهادی شمسی را انتخاب نموده یا گزینه <b>«✍️ ورود دستی بازه شمسی»</b> را انتخاب کنید:`;

      const inline_keyboard = [
        [
          { text: '🗓 این ماه شمسی (از ۱ ام تا امروز)', callback_data: `shamsi_preset_this_${targetChatId}` }
        ],
        [
          { text: '🗓 ماه گذشته شمسی', callback_data: `shamsi_preset_last_${targetChatId}` },
          { text: '🗓 ۳ ماه اخیر شمسی', callback_data: `shamsi_preset_3m_${targetChatId}` }
        ],
        [
          { text: '✍️ ورود دستی بازه شمسی (مثلاً ۱۴۰۵/۰۷/۰۱ تا ۱۴۰۵/۰۷/۱۵)', callback_data: `shamsi_preset_manual_${targetChatId}` }
        ],
        [
          { text: '📑 کل صورتحساب (بدون فیلتر)', callback_data: `user_rep_statement_${targetChatId}` }
        ]
      ];

      bot!.sendMessage(chatId, menuText, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard } as any
      });
      answerQuery();
      return;
    }

    if (data && data.startsWith('shamsi_preset_')) {
      const parts = data.replace('shamsi_preset_', '').split('_');
      const presetType = parts[0]; // 'this', 'last', '3m', 'manual'
      const targetChatId = parseInt(parts[1], 10);

      const targetUser = db.getUser(targetChatId);
      if (!targetUser) {
        answerQuery({ text: '❌ کاربر مورد نظر یافت نشد.', show_alert: true });
        return;
      }

      const now = new Date();
      const g = jalaali.toJalaali(now);

      if (presetType === 'this') {
        const startMs = parseShamsiDateToTimestamp(`${g.jy}/${g.jm}/01`, false) || Date.now();
        const endMs = Date.now();
        const monthName = getJalaliMonthName(g.jm);
        await sendShamsiFilteredReport(chatId, targetChatId, startMs, endMs, `از ۱ ${monthName} ${g.jy} تا امروز`);
        answerQuery();
        return;
      }

      if (presetType === 'last') {
        let lastJy = g.jy;
        let lastJm = g.jm - 1;
        if (lastJm < 1) {
          lastJm = 12;
          lastJy--;
        }
        const lastDays = jalaali.jalaaliMonthLength(lastJy, lastJm);
        const startMs = parseShamsiDateToTimestamp(`${lastJy}/${lastJm}/01`, false) || Date.now();
        const endMs = parseShamsiDateToTimestamp(`${lastJy}/${lastJm}/${lastDays}`, true) || Date.now();
        const monthName = getJalaliMonthName(lastJm);
        await sendShamsiFilteredReport(chatId, targetChatId, startMs, endMs, `ماه ${monthName} ${lastJy}`);
        answerQuery();
        return;
      }

      if (presetType === '3m') {
        let startJy = g.jy;
        let startJm = g.jm - 3;
        if (startJm < 1) {
          startJm += 12;
          startJy--;
        }
        const startMs = parseShamsiDateToTimestamp(`${startJy}/${startJm}/01`, false) || Date.now();
        const endMs = Date.now();
        await sendShamsiFilteredReport(chatId, targetChatId, startMs, endMs, `۳ ماه اخیر (از ۱ ${getJalaliMonthName(startJm)} ${startJy} تا امروز)`);
        answerQuery();
        return;
      }

      if (presetType === 'manual') {
        userSession.set(chatId, { action: 'await_shamsi_range', targetChatId });
        bot!.sendMessage(chatId, '✍️ <b>ورود دستی بازه تاریخی شمسی</b>\n\nلطفاً بازه تاریخی مد نظر خود را وارد و ارسال نمایید:\n\nمثال بازه دو تاریخی:\n<code>1405/07/01 تا 1405/07/15</code>\n\nمثال تک تاریخ (صورتحساب یک روز مشخص):\n<code>1405/07/15</code>', { parse_mode: 'HTML' });
        answerQuery();
        return;
      }
    }

    if (data && data.startsWith('user_rep_')) {
      const parts = data.replace('user_rep_', '').split('_');
      const mode = (parts[0] as 'daily' | 'monthly' | 'statement' | 'overview') || 'daily';
      const targetChatId = parseInt(parts[1] || String(chatId), 10);
      const isAdminCtx = isAdmin || (targetChatId !== chatId);
      await sendUserDetailedReport(chatId, targetChatId, mode, isAdminCtx, query.message?.message_id);
      answerQuery();
      return;
    }

    if (data === 'admin_daily_report') {
      if (isAdmin) {
        const rep = getDailyReportText();
        bot!.sendMessage(chatId, rep, { parse_mode: 'HTML' });
      }
      answerQuery();
      return;
    }

    if (data === 'admin_online_users_all') {
      if (isAdmin) {
        await sendOnlineUsersMenu(chatId, 'all', query.message?.message_id);
      }
      answerQuery();
      return;
    }

    if (data === 'admin_online_sanaei') {
      if (isAdmin) {
        await sendOnlineUsersMenu(chatId, 'sanaei', query.message?.message_id);
      }
      answerQuery();
      return;
    }

    if (data === 'admin_online_rebecca') {
      if (isAdmin) {
        await sendOnlineUsersMenu(chatId, 'rebecca', query.message?.message_id);
      }
      answerQuery();
      return;
    }

    if (data === 'admin_online_mrocean') {
      if (isAdmin) {
        await sendOnlineUsersMenu(chatId, 'mrocean', query.message?.message_id);
      }
      answerQuery();
      return;
    }

    if (data === 'admin_online_panel4') {
      if (isAdmin) {
        await sendOnlineUsersMenu(chatId, 'panel4', query.message?.message_id);
      }
      answerQuery();
      return;
    }

    if (data === 'admin_online_panel5') {
      if (isAdmin) {
        await sendOnlineUsersMenu(chatId, 'panel5', query.message?.message_id);
      }
      answerQuery();
      return;
    }

    if (data === 'admin_online_panel6') {
      if (isAdmin) {
        await sendOnlineUsersMenu(chatId, 'panel6', query.message?.message_id);
      }
      answerQuery();
      return;
    }

    if (data === 'seller_detailed_report') {
      const userObj = db.getUser(chatId);
      if (userObj && userObj.isSeller) {
        await sendUserDetailedReport(chatId, chatId, 'daily', false);
      }
      answerQuery();
      return;
    }

    if (data === 'seller_panel_inline') {
      const userObj = db.getUser(chatId);
      if (userObj && userObj.isSeller) {
        const textResponse = `📊 <b>به پنل اختصاصی همکار خوش آمدید</b>\n\n` +
          `جهت بررسی صورتحساب مالی، گزارش فروش روزانه و ماهانه و خرید سرویس، از دکمه‌های زیر استفاده فرمایید:\n\n` +
          `💰 مجموع کل فروش شما: <b>${(userObj.totalSales || 0).toLocaleString()}</b> تومان\n` +
          `📉 میزان بدهی فعلی: <b>${(userObj.debt || 0).toLocaleString()}</b> تومان`;
        
        bot!.sendMessage(chatId, textResponse, {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [
                { text: '💳 پرداخت بدهی (مبلغ دلخواه)', callback_data: 'seller_pay_debt_flow' }
              ],
              [
                { text: '📅 گزارش فروش امروز (با جزئیات)', callback_data: `user_rep_daily_${chatId}` },
                { text: '🗓 گزارش فروش ماهانه', callback_data: `user_rep_monthly_${chatId}` }
              ],
              [
                { text: '🧾 صورتحساب مالی و حسابداری', callback_data: `user_rep_statement_${chatId}` },
                { text: '📊 خلاصه تراز و وضعیت', callback_data: `user_rep_overview_${chatId}` }
              ]
            ]
          } as any
        });
      }
      answerQuery();
      return;
    }

    if (data === 'seller_pay_debt_flow') {
      const userObj = db.getUser(chatId);
      if (!userObj || !userObj.isSeller) {
        answerQuery({ text: '❌ شما دسترسی همکار ندارید', show_alert: true });
        return;
      }
      userSession.set(chatId, { action: 'seller_debt_pay_amount' });
      const debtVal = userObj.debt || 0;
      bot!.sendMessage(chatId, `💳 <b>پرداخت بدهی همکار (مبلغ دلخواه)</b>:\n\n📉 میزان بدهی فعلی شما: <b>${debtVal.toLocaleString()}</b> تومان\n\nلطفاً مبلغ پرداختی مد نظر خود را به <b>تومان</b> به صورت عددی ارسال فرمایید:\n\n*(مثال: <code>50000</code> یا <code>200000</code> یا <code>۵۰ هزار</code> یا <code>۲.۵ میلیون</code>)*`, { parse_mode: 'HTML' });
      answerQuery();
      return;
    }

    if (data && data.startsWith('admin_seller_rep_')) {
      if (isAdmin) {
        const targetChatId = parseInt(data.replace('admin_seller_rep_', ''));
        await sendUserDetailedReport(chatId, targetChatId, 'daily', true);
      }
      answerQuery();
      return;
    }

    if (data && data.startsWith('admin_settle_specific_')) {
      if (isAdmin) {
        const targetChatId = parseInt(data.replace('admin_settle_specific_', ''));
        const targetUser = db.getUser(targetChatId);
        if (targetUser) {
          const settledAmount = targetUser.debt || 0;
          targetUser.totalPayments = (targetUser.totalPayments || 0) + settledAmount;
          targetUser.debt = 0;
          targetUser.debtVolume = 0;
          applyPaygSettlementToUser(targetUser, settledAmount, true);
          if (targetUser.totalSales) {
            targetUser.totalPayments = targetUser.totalSales;
          }
          if (settledAmount > 0) {
            recordUserTransaction(targetUser, {
              type: 'settlement',
              direction: 'credit',
              amount: settledAmount,
              description: 'تسویه کامل حساب بدهی همکار توسط مدیریت'
            });
          }
          db.saveUser(targetUser);
          await checkPaygReactivation(targetUser);
          
          bot!.sendMessage(chatId, `✅ بدهی همکار 👤 ${targetUser.username ? '@' + targetUser.username : targetUser.chatId} با موفقیت صفر شد (تسویه حساب کامل). تمام کانفیگ‌های مصرف لحظه‌ای نیز تا این حجم تسویه شدند.`);
          bot!.sendMessage(targetUser.chatId, '💵 حساب بدهی شما توسط مدیریت تسویه شد و به صفر بازگشت.').catch(() => {});
          
          // Re-send report to reflect changes
          await sendDetailedSellerReport(chatId, targetChatId, true);
        } else {
          bot!.sendMessage(chatId, '❌ همکار یافت نشد.');
        }
      }
      answerQuery();
      return;
    }

    if (data && data.startsWith('admin_settle_payg_')) {
      if (isAdmin) {
        const targetChatId = parseInt(data.replace('admin_settle_payg_', ''));
        const targetUser = db.getUser(targetChatId);
        if (targetUser) {
          applyPaygSettlementToUser(targetUser, undefined, true);
          const hasOnlyPayg = targetUser.purchases && targetUser.purchases.length > 0 && targetUser.purchases.every((p: any) => p.isPayAsYouGo);
          if (hasOnlyPayg) {
            const oldDebt = targetUser.debt || 0;
            targetUser.debt = 0;
            targetUser.totalPayments = (targetUser.totalPayments || 0) + oldDebt;
          }
          db.saveUser(targetUser);
          await checkPaygReactivation(targetUser);
          bot!.sendMessage(chatId, `⚡ تمام کانفیگ‌های مصرف لحظه‌ای (PAYG) همکار 👤 ${targetUser.username ? '@' + targetUser.username : targetUser.chatId} تا حجم مصرفی فعلی تسویه شدند و از این حجم به بعد محاسبه خواهند شد.`);
          await sendDetailedSellerReport(chatId, targetChatId, true);
        } else {
          bot!.sendMessage(chatId, '❌ همکار یافت نشد.');
        }
      }
      answerQuery();
      return;
    }

    if (data && data.startsWith('admin_recalc_seller_')) {
      if (isAdmin) {
        const targetChatId = parseInt(data.replace('admin_recalc_seller_', ''));
        const targetUser = db.getUser(targetChatId);
        if (targetUser) {
          bot!.sendMessage(chatId, '⏳ در حال محاسبه مجدد و همگام‌سازی تراز مالی با آخرین آمار مصرف سرور...');
          await syncAllUsersAndSellersFinancials();
          await sendDetailedSellerReport(chatId, targetChatId, true);
          bot!.sendMessage(chatId, '✅ تراز مالی، کل فروش و بدهی این همکار با موفقیت همگام‌سازی و اصلاح گردید.');
        } else {
          bot!.sendMessage(chatId, '❌ همکار یافت نشد.');
        }
      }
      answerQuery();
      return;
    }

    if (data && data.startsWith('toggle_unlimited_seller_')) {
      if (isAdmin) {
        const targetChatId = parseInt(data.replace('toggle_unlimited_seller_', ''));
        const targetUser = db.getUser(targetChatId);
        if (targetUser) {
          const wasUnlimited = isSellerUnlimitedLimit(targetUser);
          targetUser.isUnlimitedLimit = !wasUnlimited;
          if (targetUser.isUnlimitedLimit) {
            targetUser.debtLimit = 0;
          } else {
            targetUser.debtLimit = 1000000;
          }
          db.saveUser(targetUser);
          await checkPaygReactivation(targetUser);
          
          const statusText = targetUser.isUnlimitedLimit ? '⚡ سقف آزاد (نامحدود)' : '🔒 سقف محدود عددی (۱,۰۰۰,۰۰۰ تومان)';
          bot!.sendMessage(chatId, `✅ وضعیت سقف اعتبار همکار 👤 ${targetUser.username ? '@' + targetUser.username : targetUser.chatId} به «${statusText}» تغییر یافت.`);
          bot!.sendMessage(targetUser.chatId, `📢 وضعیت اعتبار حساب شما توسط مدیریت به «${statusText}» بروزرسانی شد.`).catch(() => {});
          
          await sendDetailedSellerReport(chatId, targetChatId, true);
        } else {
          bot!.sendMessage(chatId, '❌ همکار یافت نشد.');
        }
      }
      answerQuery();
      return;
    }

    if (data && data.startsWith('set_seller_limit_')) {
      if (isAdmin) {
        const targetChatId = parseInt(data.replace('set_seller_limit_', ''));
        const targetUser = db.getUser(targetChatId);
        if (targetUser) {
          adminSession.set(chatId, `set_seller_limit_${targetChatId}`);
          bot!.sendMessage(chatId, `🔢 لطفاً سقف اعتبار جدید همکار 👤 ${targetUser.username ? '@' + targetUser.username : targetUser.chatId} را به تومان ارسال کنید (یا عدد 0 یا کلمه «آزاد» را برای سقف نامحدود ارسال فرمایید):`);
        } else {
          bot!.sendMessage(chatId, '❌ همکار یافت نشد.');
        }
      }
      answerQuery();
      return;
    }

    if (data === 'toggle_test_enabled') {
      if (isAdmin) {
        const currentVal = state.freeTestEnabled !== false;
        const newVal = !currentVal;
        db.updateState({ freeTestEnabled: newVal });
        bot!.sendMessage(chatId, `🔘 وضعیت تست رایگان با موفقیت به *${newVal ? 'فعال ✅' : 'غیرفعال ❌'}* تغییر یافت.`, { parse_mode: 'Markdown' });
        sendTestSettingsMenu(chatId);
      }
      answerQuery();
      return;
    }

    if (data === 'admin_set_test_panel_xui') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ freeTestPanel: 'sanaei' });
      answerQuery({ text: 'سرور تست رایگان به سنایی (X-UI) تنظیم شد' });
      sendTestSettingsMenu(chatId);
      return;
    }

    if (data === 'admin_set_test_panel_rebecca') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ freeTestPanel: 'rebecca' });
      answerQuery({ text: 'سرور تست رایگان به ربکا (Rebecca) تنظیم شد' });
      sendTestSettingsMenu(chatId);
      return;
    }

    if (data === 'admin_set_test_panel_mrocean') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ freeTestPanel: 'mrocean' });
      answerQuery({ text: 'سرور تست رایگان به مستر اوشن (MR OCEAN) تنظیم شد' });
      sendTestSettingsMenu(chatId);
      return;
    }

    if (data === 'admin_set_test_panel_panel4') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ freeTestPanel: 'panel4' });
      answerQuery({ text: 'سرور تست رایگان به پنل ۴ تنظیم شد' });
      sendTestSettingsMenu(chatId);
      return;
    }

    if (data === 'admin_set_test_panel_panel5') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ freeTestPanel: 'panel5' });
      answerQuery({ text: 'سرور تست رایگان به پاسارگاد (پنل ۵) تنظیم شد' });
      sendTestSettingsMenu(chatId);
      return;
    }

    if (data === 'admin_set_test_panel_panel6') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ freeTestPanel: 'panel6' });
      answerQuery({ text: 'سرور تست رایگان به پاسارگاد ۲ (پنل ۶) تنظیم شد' });
      sendTestSettingsMenu(chatId);
      return;
    }

    if (data === 'admin_set_test_panel_sanaei_rebecca') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ freeTestPanel: 'sanaei_rebecca' });
      answerQuery({ text: 'سرور تست رایگان به سنایی + ربکا همزمان تنظیم شد' });
      sendTestSettingsMenu(chatId);
      return;
    }

    if (data === 'admin_set_test_panel_sanaei_mrocean') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ freeTestPanel: 'sanaei_mrocean' });
      answerQuery({ text: 'سرور تست رایگان به سنایی + مستر اوشن همزمان تنظیم شد' });
      sendTestSettingsMenu(chatId);
      return;
    }

    if (data === 'admin_set_test_panel_rebecca_mrocean') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ freeTestPanel: 'rebecca_mrocean' });
      answerQuery({ text: 'سرور تست رایگان به ربکا + مستر اوشن همزمان تنظیم شد' });
      sendTestSettingsMenu(chatId);
      return;
    }

    if (data === 'admin_set_test_panel_all') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      db.updateState({ freeTestPanel: 'all' });
      answerQuery({ text: 'سرور تست رایگان به همه ۶ پنل همزمان تنظیم شد' });
      sendTestSettingsMenu(chatId);
      return;
    }

    if (data && data.startsWith('admin_toggle_test_panel_')) {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      const pKey = data.replace('admin_toggle_test_panel_', '') as SinglePanelKey;
      const curTokens = panelTypeToPanels(state.freeTestPanel || 'sanaei');
      let nextTokens = curTokens.includes(pKey)
        ? curTokens.filter(t => t !== pKey)
        : [...curTokens, pKey];
      if (nextTokens.length === 0) nextTokens = [pKey];
      const nextPanelType = panelsToPanelType(nextTokens);
      db.updateState({ freeTestPanel: nextPanelType });
      answerQuery({ text: `پنل‌های تست: ${formatPanelsLabel(nextPanelType)}` });
      sendTestSettingsMenu(chatId);
      return;
    }

    if (data === 'admin_toggle_test_by_categories') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      const nextVal = !(state.freeTestUseProductCategories !== false);
      db.updateState({ freeTestUseProductCategories: nextVal });
      answerQuery({ text: nextVal ? '✅ انتخاب گروه محصول در تست فعال شد' : '❌ انتخاب خودکار گروه محصول غیرفعال شد' });
      sendTestSettingsMenu(chatId);
      return;
    }

    if (data === 'admin_toggle_test_split_panels') {
      if (!isAdmin) {
        answerQuery({ text: '⛔️ شما دسترسی مدیریت ندارید.', show_alert: true });
        return;
      }
      const nextVal = !Boolean(state.freeTestSplitPanels);
      db.updateState({ freeTestSplitPanels: nextVal });
      answerQuery({ text: nextVal ? '✅ نمایش مجزای هر پنل در تست فعال شد' : '❌ تفکیک پنل‌ها غیرفعال شد' });
      sendTestSettingsMenu(chatId);
      return;
    }

    if (data === 'admin_set_support_id') {
      if (isAdmin) {
        adminSession.set(chatId, 'set_support_id');
        bot!.sendMessage(chatId, '📞 لطفا آیدی پشتیبانی جدید را بدون @ ارسال کُنید:\nمثال: `MyVpnSupport`');
      }
      answerQuery();
      return;
    }

    if (data === 'admin_coupons_menu') {
      if (isAdmin) {
        sendCouponsMenu(chatId);
      }
      answerQuery();
      return;
    }

    if (data === 'add_coupon') {
      if (isAdmin) {
        adminSession.set(chatId, 'add_coupon');
        const msg = '🎫 لطفا مشخصات کد تخفیف را با کاما جدا کرده و ارسال کنید (مقادیر ستاره‌دار اختیاری است و میتوانید خالی بگذارید):\n\n' +
          '`کد,درصدتخفیف,تعدادکل‌مصرف*,تعدادمصرف‌هرکاربر*,تعدادروز‌اعتبار*`\n\n' +
          'مثال ساده:\n`YALDA,20` (۲۰ درصد تخفیف، بدون محدودیت)\n\n' +
          'مثال کامل:\n`NOROUZ,50,100,1,10` (۵۰ درصد تخفیف، ۱۰۰ بار قابل استفاده، ۱ بار برای هر نفر، تا ۱۰ روز معتبر)';
        bot!.sendMessage(chatId, msg, { parse_mode: 'Markdown' });
      }
      answerQuery();
      return;
    }

    if (data === 'add_gift_code') {
      if (isAdmin) {
        giftCodeDrafts.set(chatId, {});
        adminSession.delete(chatId);
        sendGiftCodeDraftMenu(chatId);
      }
      answerQuery();
      return;
    }

    if (data === 'edit_gift_draft_code') {
      if (isAdmin) {
        adminSession.set(chatId, 'gift_draft_code');
        bot!.sendMessage(chatId, '✏️ لطفاً کد هدیه جدید را ارسال کنید (مثال: `GIFT100`):', { parse_mode: 'Markdown' });
      }
      answerQuery();
      return;
    }

    if (data === 'edit_gift_draft_amount') {
      if (isAdmin) {
        adminSession.set(chatId, 'gift_draft_amount');
        bot!.sendMessage(chatId, '💰 لطفاً مبلغ شارژ هدیه به *تومان* را به صورت عددی ارسال کنید (مثال: `50000`):', { parse_mode: 'Markdown' });
      }
      answerQuery();
      return;
    }

    if (data === 'edit_gift_draft_max') {
      if (isAdmin) {
        adminSession.set(chatId, 'gift_draft_max');
        bot!.sendMessage(chatId, '📊 لطفاً حداکثر تعداد کل استفاده مجاز را ارسال کنید (برای نامحدود عدد `0` بفرستید):', { parse_mode: 'Markdown' });
      }
      answerQuery();
      return;
    }

    if (data === 'edit_gift_draft_per_user') {
      if (isAdmin) {
        adminSession.set(chatId, 'gift_draft_per_user');
        bot!.sendMessage(chatId, '👥 لطفاً حداکثر تعداد دفعات مجاز استفاده برای هر کاربر را ارسال کنید (پیش‌فرض `1`):', { parse_mode: 'Markdown' });
      }
      answerQuery();
      return;
    }

    if (data === 'edit_gift_draft_exp') {
      if (isAdmin) {
        adminSession.set(chatId, 'gift_draft_exp');
        bot!.sendMessage(chatId, '📅 لطفاً تعداد روزهای اعتبار کد هدیه را از امروز وارد کنید (برای نامحدود عدد `0` بفرستید):', { parse_mode: 'Markdown' });
      }
      answerQuery();
      return;
    }

    if (data === 'cancel_gift_draft') {
      if (isAdmin) {
        giftCodeDrafts.delete(chatId);
        adminSession.delete(chatId);
        sendCouponsMenu(chatId);
      }
      answerQuery();
      return;
    }

    if (data === 'save_gift_draft') {
      if (isAdmin) {
        const draft = giftCodeDrafts.get(chatId);
        if (!draft || !draft.code || !draft.giftAmount) {
          bot!.sendMessage(chatId, '⚠️ لطفاً ابتدا *کد هدیه* و *مبلغ شارژ* را تعیین کنید.', { parse_mode: 'Markdown' });
          answerQuery();
          return;
        }

        const code = draft.code.toUpperCase();
        const giftAmount = draft.giftAmount;
        let expirationDate = undefined;
        if (draft.expirationDays) {
          const d = new Date();
          d.setDate(d.getDate() + draft.expirationDays);
          expirationDate = d.toISOString();
        }

        const couponsList = state.coupons || [];
        const existing = couponsList.find((c: any) => c.code === code);
        
        const newCoupon = {
          code, 
          discountPercent: 0,
          giftAmount,
          maxUsage: draft.maxUsage,
          maxUsagePerUser: draft.maxUsagePerUser,
          expirationDate,
          usedCount: existing ? existing.usedCount : 0,
          usedBy: existing ? existing.usedBy : {}
        };

        if (existing) {
          Object.assign(existing, newCoupon);
        } else {
          couponsList.push(newCoupon);
        }

        db.updateState({ coupons: couponsList });
        giftCodeDrafts.delete(chatId);
        adminSession.delete(chatId);

        bot!.sendMessage(chatId, `🎉 کد هدیه *${code}* با مبلغ شارژ *${giftAmount.toLocaleString()}* تومان با موفقیت ثبت شد.`, { parse_mode: 'Markdown' });
        sendCouponsMenu(chatId);
      }
      answerQuery();
      return;
    }

    if (data && data.startsWith('del_coupon_')) {
      if (isAdmin) {
        const code = data.replace('del_coupon_', '');
        const couponsList = state.coupons || [];
        const newCoupons = couponsList.filter((c: any) => c.code !== code);
        db.updateState({ coupons: newCoupons });
        bot!.sendMessage(chatId, `🗑 کد تخفیف *${code}* با موفقیت حذف شد.`, { parse_mode: 'Markdown' });
        sendCouponsMenu(chatId);
      }
      answerQuery();
      return;
    }

    if (data === 'admin_broadcast') {
      if (isAdmin) {
        adminSession.set(chatId, 'admin_broadcast');
        bot!.sendMessage(chatId, '📢 لطفاً متن پیام همگانی که می‌خواهید به کلیه کاربران ربات ارسال گردد را بنویسید و وارد کنید:');
      }
      answerQuery();
      return;
    }

    if (data === 'admin_search_user') {
      if (isAdmin) {
        adminSession.set(chatId, 'search_user');
        bot!.sendMessage(chatId, '🔍 لطفاً یوذرنیم (بدون @)، شناسه عددی (ChatID) یا بخشی از نام کاربر مدنظر را ارسال کنید:');
      }
      answerQuery();
      return;
    }

    if (data === 'admin_search_config') {
      if (isAdmin) {
        adminSession.set(chatId, 'search_config');
        bot!.sendMessage(chatId, '🔍 لطفاً نام کلاینت، آیدی کلاینت (سرویس) یا لینک اشتراک را جهت جستجو بفرستید:');
      }
      answerQuery();
      return;
    }

    if (data === 'user_purchases_list') {
      answerQuery();
      await sendPurchasesListPage(chatId, 0, false);
      return;
    }

    if (data && data.startsWith('user_purchases_page_')) {
      const pageNum = parseInt(data.replace('user_purchases_page_', ''), 10) || 0;
      answerQuery();
      await sendPurchasesListPage(chatId, pageNum, false, query.message?.message_id);
      return;
    }

    if (data && data.startsWith('seller_sales_page_')) {
      const pageNum = parseInt(data.replace('seller_sales_page_', ''), 10) || 0;
      answerQuery();
      await sendPurchasesListPage(chatId, pageNum, true, query.message?.message_id);
      return;
    }

    if (data && data.startsWith('resend_link_')) {
      const purchaseId = data.replace('resend_link_', '');
      const currentUser = db.getUser(chatId) || user;
      const userPurchases = currentUser?.purchases || [];
      
      const pLower = String(purchaseId).trim().toLowerCase();
      let purchase = userPurchases.find((p: any) => 
        p && !p.isDeleted && (
          String(p.id || '').trim().toLowerCase() === pLower ||
          String(p.id || '').trim().toLowerCase().startsWith(pLower) ||
          (p.subId && String(p.subId).trim().toLowerCase() === pLower) ||
          (p.subUrl && p.subUrl.includes(purchaseId)) ||
          (p.name && String(p.name).trim().toLowerCase() === pLower)
        )
      );

      if (!purchase && !isNaN(Number(purchaseId))) {
        const idx = parseInt(purchaseId, 10);
        if (idx >= 0 && idx < userPurchases.length) {
          purchase = userPurchases[idx];
        }
      }

      if (!purchase) {
        const allUsers = db.getState().users || [];
        for (const u of allUsers) {
          const found = (u.purchases || []).find((p: any) => 
            p && !p.isDeleted && (
              String(p.id || '').trim().toLowerCase() === pLower ||
              String(p.id || '').trim().toLowerCase().startsWith(pLower) ||
              (p.subId && String(p.subId).trim().toLowerCase() === pLower) ||
              (p.subUrl && p.subUrl.includes(purchaseId)) ||
              (p.name && String(p.name).trim().toLowerCase() === pLower)
            )
          );
          if (found) {
            purchase = found;
            break;
          }
        }
      }
      
      if (purchase) {
        answerQuery({ text: '🔍 در حال دریافت اطلاعات سرویس...' });
        await sendServiceInfo(chatId, purchase);
      } else {
        answerQuery({ text: '❌ سرویس یافت نشد' });
        bot!.sendMessage(chatId, '❌ سرویس مورد نظر در لیست شما یافت نشد.');
      }
      return;
    }

    if (data && data.startsWith('refresh_service_')) {
      const purchaseId = data.replace('refresh_service_', '');
      const currentUser = db.getUser(chatId) || user;
      const userPurchases = currentUser?.purchases || [];
      const pLower = String(purchaseId).trim().toLowerCase();
      let purchase = userPurchases.find((p: any) => 
        p && !p.isDeleted && (
          String(p.id || '').trim().toLowerCase() === pLower ||
          String(p.id || '').trim().toLowerCase().startsWith(pLower) ||
          (p.subId && String(p.subId).trim().toLowerCase() === pLower) ||
          (p.subUrl && p.subUrl.includes(purchaseId)) ||
          (p.name && String(p.name).trim().toLowerCase() === pLower)
        )
      );
      if (!purchase && !isNaN(Number(purchaseId))) {
        const idx = parseInt(purchaseId, 10);
        if (idx >= 0 && idx < userPurchases.length) {
          purchase = userPurchases[idx];
        }
      }

      if (!purchase) {
        const allUsers = db.getState().users || [];
        for (const u of allUsers) {
          const found = (u.purchases || []).find((p: any) => 
            p && !p.isDeleted && (
              String(p.id || '').trim().toLowerCase() === pLower ||
              String(p.id || '').trim().toLowerCase().startsWith(pLower) ||
              (p.subId && String(p.subId).trim().toLowerCase() === pLower) ||
              (p.subUrl && p.subUrl.includes(purchaseId)) ||
              (p.name && String(p.name).trim().toLowerCase() === pLower)
            )
          );
          if (found) {
            purchase = found;
            break;
          }
        }
      }

      if (purchase) {
        answerQuery({ text: '🔄 در حال استعلام وضعیت لحظه‌ای...' });
        await sendServiceInfo(chatId, purchase);
      } else {
        answerQuery({ text: '❌ سرویس یافت نشد' });
        bot!.sendMessage(chatId, '❌ سرویس مورد نظر یافت نشد.');
      }
      return;
    }

    if (data && (data.startsWith('clean_customer_msg_') || data.startsWith('clean_msg_'))) {
      const purchaseId = data.replace('clean_customer_msg_', '').replace('clean_msg_', '');
      const currentUser = db.getUser(chatId) || user;
      const userPurchases = currentUser?.purchases || [];
      const pLower = String(purchaseId).trim().toLowerCase();
      let purchase = userPurchases.find((p: any) => 
        p && !p.isDeleted && (
          String(p.id || '').trim().toLowerCase() === pLower ||
          String(p.id || '').trim().toLowerCase().startsWith(pLower) ||
          (p.subId && String(p.subId).trim().toLowerCase() === pLower) ||
          (p.subUrl && p.subUrl.includes(purchaseId)) ||
          (p.name && String(p.name).trim().toLowerCase() === pLower)
        )
      );
      if (!purchase && !isNaN(Number(purchaseId))) {
        const idx = parseInt(purchaseId, 10);
        if (idx >= 0 && idx < userPurchases.length) {
          purchase = userPurchases[idx];
        }
      }

      if (!purchase) {
        const allUsers = db.getState().users || [];
        for (const u of allUsers) {
          const found = (u.purchases || []).find((p: any) => 
            p && !p.isDeleted && (
              String(p.id || '').trim().toLowerCase() === pLower ||
              String(p.id || '').trim().toLowerCase().startsWith(pLower) ||
              (p.subId && String(p.subId).trim().toLowerCase() === pLower) ||
              (p.subUrl && p.subUrl.includes(purchaseId)) ||
              (p.name && String(p.name).trim().toLowerCase() === pLower)
            )
          );
          if (found) {
            purchase = found;
            break;
          }
        }
      }

      if (purchase) {
        answerQuery({ text: '🤫 در حال ساخت پیام بدون نام ربات (مخصوص مشتری)...' });
        await sendCleanCustomerConfigMessage(chatId, purchase);
      } else {
        answerQuery({ text: '❌ سرویس یافت نشد' });
        bot!.sendMessage(chatId, '❌ سرویس مورد نظر جهت دریافت اطلاعات بدون نام یافت نشد.');
      }
      return;
    }

    if (data && data.startsWith('direct_configs_')) {
      const purchaseId = data.replace('direct_configs_', '');
      const currentUser = db.getUser(chatId) || user;
      const userPurchases = currentUser?.purchases || [];
      const pLower = String(purchaseId).trim().toLowerCase();
      let purchase = userPurchases.find((p: any) => 
        p && !p.isDeleted && (
          String(p.id || '').trim().toLowerCase() === pLower ||
          String(p.id || '').trim().toLowerCase().startsWith(pLower) ||
          (p.subId && String(p.subId).trim().toLowerCase() === pLower) ||
          (p.subUrl && p.subUrl.includes(purchaseId)) ||
          (p.name && String(p.name).trim().toLowerCase() === pLower)
        )
      );
      if (!purchase && !isNaN(Number(purchaseId))) {
        const idx = parseInt(purchaseId, 10);
        if (idx >= 0 && idx < userPurchases.length) {
          purchase = userPurchases[idx];
        }
      }

      if (!purchase) {
        const allUsers = db.getState().users || [];
        for (const u of allUsers) {
          const found = (u.purchases || []).find((p: any) => 
            p && !p.isDeleted && (
              String(p.id || '').trim().toLowerCase() === pLower ||
              String(p.id || '').trim().toLowerCase().startsWith(pLower) ||
              (p.subId && String(p.subId).trim().toLowerCase() === pLower) ||
              (p.subUrl && p.subUrl.includes(purchaseId)) ||
              (p.name && String(p.name).trim().toLowerCase() === pLower)
            )
          );
          if (found) {
            purchase = found;
            break;
          }
        }
      }

      const effectiveSubUrl = purchase?.unifiedSubUrl || purchase?.sanaeiSubUrl || purchase?.rebeccaSubUrl || purchase?.mroceanSubUrl || purchase?.panel4SubUrl || purchase?.panel5SubUrl || purchase?.panel6SubUrl || purchase?.subUrl;
      if (!purchase || !effectiveSubUrl) {
        answerQuery({ text: '❌ سرویس یافت نشد' });
        bot!.sendMessage(chatId, '❌ لینک ساب برای این سرویس یافت نشد.');
        return;
      }

      answerQuery({ text: '⏳ در حال دریافت کانفیگ‌ها از همه پنل‌ها...' });

      try {
        const panelItems = await multiPanel.extractPanelLinksAndSampleConfigs(purchase);
        const sections: string[] = [];
        for (const item of panelItems) {
          if (item.allConfigs && item.allConfigs.length > 0) {
            const topConfigs = item.allConfigs.slice(0, 6).map(c => `<code>${escapeHtml(c)}</code>`).join('\n');
            sections.push(`${item.icon} <b>${item.label}:</b>\n${topConfigs}`);
          }
        }

        if (sections.length > 0) {
          const fullOut = `⚙️ <b>کانفیگ‌های مستقیم سرویس (از همه پنل‌های متصل):</b>\n\n${sections.join('\n\n')}\n\n💡 <i>با لمس هر خط، کانفیگ مربوطه کپی می‌شود.</i>`;
          const chunks = splitTelegramHtmlChunks(fullOut, 3850);
          for (const ch of chunks) {
            await bot!.sendMessage(chatId, ch, { parse_mode: 'HTML', disable_web_page_preview: true });
          }
        } else {
          bot!.sendMessage(chatId, `🔗 <b>لینک اشتراک سابسکریپشن:</b>\n<code>${escapeHtml(effectiveSubUrl)}</code>\n\nجهت دریافت کانفیگ‌ها، لینک فوق را در برنامه V2ray وارد کرده و دکمه Update Subscription را بزنید.`, { parse_mode: 'HTML' });
        }
      } catch (e: any) {
        bot!.sendMessage(chatId, `🔗 <b>لینک اشتراک سابسکریپشن:</b>\n<code>${escapeHtml(effectiveSubUrl)}</code>\n\n⚠️ کانکشن مستقیم در دسترس نبود؛ لطفاً لینک ساب فوق را در نرم‌افزار وارد و بروزرسانی نمایید.`, { parse_mode: 'HTML' });
      }
      return;
    }

    if (data && data.startsWith('cancel_seller_cfg_')) {
      const purchaseId = data.replace('cancel_seller_cfg_', '');
      const currentUser = db.getUser(chatId);
      if (!currentUser || !currentUser.isSeller) {
        answerQuery({ text: '❌ دسترسی فقط برای همکاران مجاز است.' });
        return;
      }

      const userPurchases = currentUser.purchases || [];
      const pLower = String(purchaseId).trim().toLowerCase();
      const purchase = userPurchases.find((p: any) => 
        String(p.id || '').trim().toLowerCase() === pLower ||
        String(p.id || '').trim().toLowerCase().startsWith(pLower) ||
        (p.subId && String(p.subId).trim().toLowerCase() === pLower)
      );

      if (!purchase) {
        answerQuery({ text: '❌ سرویس یافت نشد' });
        return;
      }

      if (purchase.isCancelled) {
        answerQuery({ text: '⚠️ این سرویس قبلاً ابطال شده است.' });
        return;
      }

      answerQuery({ text: '🔍 در حال استعلام مصرف...' });
      const usedBytes = await getPurchaseLiveUsedBytes(purchase);
      const ONE_GB_BYTES = 1024 * 1024 * 1024;
      const isUnderOneGb = usedBytes < ONE_GB_BYTES;
      const usedGb = Number((usedBytes / ONE_GB_BYTES).toFixed(2));
      const originalPrice = Number(purchase.price) || 0;
      const originalVolGb = Number(purchase.volumeGb) || 0;

      let ratePerGb = purchase.ratePerGb;
      if (!ratePerGb || ratePerGb <= 0) {
        if (originalVolGb > 0 && originalPrice > 0) {
          ratePerGb = Math.round(originalPrice / originalVolGb);
        } else {
          const discount = getSellerDiscountForProduct(currentUser);
          const fallbackPricing = resolveCustomVolumePanelPricing(db.getState(), currentUser, discount, purchase.panelType);
          ratePerGb = Math.max(1, fallbackPricing.finalRatePerGb);
        }
      }

      const billedCost = isUnderOneGb ? 0 : Math.min(originalPrice > 0 ? originalPrice : Infinity, Math.round(usedGb * ratePerGb));
      const refundAmount = isUnderOneGb ? originalPrice : Math.max(0, originalPrice - billedCost);

      const confirmText = `⚠️ <b>درخواست توقف و ابطال کانفیگ همکار</b>\n\n` +
        `📦 <b>سرویس:</b> ${escapeHtml(purchase.name)}\n` +
        `🆔 <b>شناسه:</b> <code>${escapeHtml(String(purchase.id))}</code>\n` +
        `📊 <b>میزان مصرف فعلی:</b> <b>${isUnderOneGb ? `${(usedBytes / (1024 * 1024)).toFixed(1)} مگابایت (زیر ۱ گیگ)` : `${usedGb} گیگابایت`}</b>\n\n` +
        (isUnderOneGb 
          ? `✅ <b>محاسبه مالی (مصرف زیر ۱ گیگ):</b>\nهیچ هزینه‌ای روی صورتحساب شما اعمال <b>نخواهد شد</b> و کل مبلغ پکیج (<b>${originalPrice.toLocaleString()} تومان</b>) از بدهی شما کسر و صفر می‌شود.\n\n` 
          : `ℹ️ <b>محاسبه مالی (مصرف بالای ۱ گیگ):</b>\nفقط هزینه مصرف واقعی (${usedGb} گیگ × ${ratePerGb.toLocaleString()} ت = <b>${billedCost.toLocaleString()} تومان</b>) محاسبه شده و مابقی مبلغ پکیج (<b>${refundAmount.toLocaleString()} تومان</b>) به حساب شما عودت داده می‌شود.\n\n`) +
        `آیا از توقف و ابطال نهایی این سرویس اطمینان دارید؟`;

      bot!.sendMessage(chatId, confirmText, {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '🚫 تأیید توقف و ابطال نهایی', callback_data: `confirm_cancel_cfg_${purchase.id}` }],
            [{ text: '🔙 انصراف و بازگشت', callback_data: `resend_link_${purchase.id}` }]
          ]
        }
      });
      return;
    }

    if (data && data.startsWith('confirm_cancel_cfg_')) {
      const purchaseId = data.replace('confirm_cancel_cfg_', '');
      answerQuery({ text: '⏳ در حال توقف و ابطال سرویس...' });
      try {
        const result = await cancelSellerPurchase(chatId, purchaseId);
        bot!.sendMessage(chatId, `✅ <b>عملیات ابطال انجام شد</b>\n\n${result.message}\n\n📉 <b>بدهی جدید:</b> ${result.newDebt.toLocaleString()} تومان`, {
          parse_mode: 'HTML'
        });
      } catch (err: any) {
        bot!.sendMessage(chatId, `❌ خطا در ابطال سرویس: ${err.message}`);
      }
      return;
    }

    if (data && (data.startsWith('renew_service_') || data.startsWith('renew_confirm_'))) {
      if (!user) return;
      const isConfirm = data.startsWith('renew_confirm_');
      const purchaseId = data.replace(isConfirm ? 'renew_confirm_' : 'renew_service_', '');
      const currentUser = db.getUser(chatId) || user;
      const userPurchases = currentUser?.purchases || [];
      const matchesPurchase = (p: any) =>
        p && !p.isDeleted && (
          String(p.id || '').trim().toLowerCase() === String(purchaseId).trim().toLowerCase() ||
          String(p.id || '').trim().toLowerCase().startsWith(String(purchaseId).trim().toLowerCase()) ||
          (p.subId && String(p.subId).trim().toLowerCase() === String(purchaseId).trim().toLowerCase()) ||
          (p.subUrl && p.subUrl.includes(purchaseId)) ||
          (p.name && String(p.name).trim().toLowerCase() === String(purchaseId).trim().toLowerCase())
        );
      let purchase = userPurchases.find(matchesPurchase);
      let purchaseOwner = currentUser;

      if (!purchase && !isNaN(Number(purchaseId))) {
        const idx = parseInt(purchaseId, 10);
        if (idx >= 0 && idx < userPurchases.length) {
          purchase = userPurchases[idx];
        }
      }

      if (!purchase) {
        const allUsers = db.getState().users || [];
        for (const u of allUsers) {
          const found = (u.purchases || []).find(matchesPurchase);
          if (found) {
            purchase = found;
            purchaseOwner = u;
            break;
          }
        }
      }

      if (!purchase) {
        answerQuery({ text: '❌ سرویس یافت نشد' });
        bot!.sendMessage(chatId, '❌ سرویس مورد نظر یافت نشد.');
        return;
      }

      const renewVol = Number(purchase.volumeGb) > 0 ? Number(purchase.volumeGb) : 10;
      const renewDays = Number(purchase.durationDays) > 0 ? Number(purchase.durationDays) : 30;
      const isCombo = isComboPurchase(purchase);
      const finalPrice = isAdmin ? 0 : Math.max(0, Number(purchase.price) || 0);
      const safeRef = String(purchase.id || '').length <= 46 ? String(purchase.id) : String(purchase.id).slice(0, 46);

      if (!isConfirm) {
        answerQuery();
        const comboNote = isCombo ? '\n🌐 <b>نوع سرویس:</b> ترکیبی (حجم و زمان <b>تمام پنل‌های عضو</b> همزمان ریست و تمدید می‌شود)' : '';
        const priceNote = isAdmin
          ? 'رایگان (دسترسی مدیریت)'
          : `${finalPrice.toLocaleString()} تومان`;
        await bot!.sendMessage(
          chatId,
          `♻️ <b>تایید تمدید سرویس</b>\n\n` +
          `📦 <b>سرویس:</b> ${escapeHtml(purchase.name || 'کانفیگ')}\n` +
          `🆔 <b>شناسه:</b> <code>${escapeHtml(String(purchase.id))}</code>${comboNote}\n\n` +
          `📊 <b>حجم جدید (مصرف صفر می‌شود):</b> <b>${renewVol} GB</b>\n` +
          `⏳ <b>مدت جدید (از امروز):</b> <b>${renewDays} روز</b>\n` +
          `💰 <b>هزینه تمدید:</b> <b>${priceNote}</b>\n\n` +
          `آیا مایل به تمدید فوری این سرویس هستید؟`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [{ text: '✅ بله، تمدید و ریست حجم و زمان', callback_data: `renew_confirm_${safeRef}`, style: 'success' }],
                [{ text: '🔙 انصراف و بازگشت', callback_data: `resend_link_${safeRef}`, style: 'danger' }]
              ]
            } as any
          }
        );
        return;
      }

      answerQuery({ text: '⏳ در حال تمدید سرویس...' });

      if (!isAdmin && finalPrice > 0) {
        if (!currentUser.isSeller) {
          if ((currentUser.balance || 0) < finalPrice) {
            bot!.sendMessage(chatId, `❌ موجودی شما برای تمدید این سرویس کافی نیست.\n\nقیمت: ${finalPrice.toLocaleString()} تومان\nموجودی شما: ${(currentUser.balance || 0).toLocaleString()} تومان`, {
              reply_markup: {
                inline_keyboard: [[{ text: '💳 شارژ حساب (کارت به کارت)', callback_data: 'user_deposit_flow' }]]
              }
            });
            return;
          }
        } else {
          if (!isSellerUnlimitedLimit(currentUser)) {
            const debtLimit = currentUser.debtLimit !== undefined && currentUser.debtLimit > 0 ? currentUser.debtLimit : 1000000;
            if ((currentUser.debt || 0) + finalPrice > debtLimit) {
              bot!.sendMessage(chatId, `❌ سقف اعتبار شما برای تمدید کافی نیست.\n\nبدهی فعلی: ${(currentUser.debt || 0).toLocaleString()} تومان\nسقف اعتبار: ${debtLimit.toLocaleString()} تومان`);
              return;
            }
          }
        }
      }

      await bot!.sendMessage(chatId, isCombo
        ? '⏳ در حال ریست حجم و تمدید همزمان در <b>همه پنل‌های سرویس ترکیبی</b>... لطفا چند لحظه شکیبا باشید.'
        : '⏳ در حال ریست حجم و تمدید سرویس در سرور... لطفا شکیبا باشید.',
        { parse_mode: 'HTML' }
      );

      try {
        await multiPanel.renewClient(purchase, renewVol, renewDays);

        if (!isAdmin && finalPrice > 0) {
          if (!currentUser.isSeller) {
            currentUser.balance = (currentUser.balance || 0) - finalPrice;
          } else {
            currentUser.debt = (currentUser.debt || 0) + finalPrice;
            currentUser.debtVolume = (currentUser.debtVolume || 0) + renewVol;
            currentUser.totalSales = (currentUser.totalSales || 0) + finalPrice;
          }
        }

        // Update purchase state on successful renewal
        const nowIso = new Date().toISOString();
        purchase.volumeGb = renewVol;
        purchase.durationDays = renewDays;
        purchase.createdAt = nowIso;
        purchase.lastUsedBytes = 0;
        purchase.baseSettledBytes = 0;
        purchase.disabled = false;
        purchase.comboQuotaStopped = false;
        purchase.comboQuotaStoppedAt = undefined;
        purchase.expiredAt = undefined;
        purchase.warnedData = false;
        purchase.warnedTime = false;
        purchase.perPanelUsedBytes = undefined;
        purchase.expiryDate = new Date(Date.now() + renewDays * 86400000).toISOString();

        recordUserTransaction(currentUser, {
          type: 'purchase',
          amount: finalPrice,
          direction: 'debit',
          description: `تمدید ${purchase.name} (${renewVol} GB / ${renewDays} روز)${isAdmin ? ' [مدیریت]' : ''}`,
          configName: purchase.name,
          volumeGb: renewVol,
          balanceAfter: currentUser.balance,
          debtAfter: currentUser.debt,
          createdAt: nowIso
        });

        db.saveUser(currentUser);
        if (purchaseOwner && purchaseOwner.chatId !== currentUser.chatId) {
          db.saveUser(purchaseOwner);
        }
        db.saveImmediate();

        let finalMsg = `🎉 <b>تمدید سرویس با موفقیت کامل انجام شد!</b>\n\n` +
          `📦 <b>سرویس:</b> ${escapeHtml(purchase.name || 'کانفیگ')}\n` +
          `▫️ حجم مصرفی${isCombo ? ' در تمام پنل‌ها' : ''} صفر شد (${renewVol} GB جدید).\n` +
          `▫️ اعتبار زمانی به مدت <b>${renewDays} روز</b> از امروز تمدید شد.\n` +
          `▫️ مبلغ: <b>${isAdmin ? 'رایگان (مدیریت)' : `${finalPrice.toLocaleString()} تومان`}</b>\n\n`;
        if (!isAdmin && finalPrice > 0) {
          if (currentUser.isSeller) {
            finalMsg += `📉 <b>بدهی جدید شما:</b> ${(currentUser.debt || 0).toLocaleString()} تومان\n`;
          } else {
            finalMsg += `💰 <b>موجودی جدید:</b> ${(currentUser.balance || 0).toLocaleString()} تومان\n`;
          }
        }
        await bot!.sendMessage(chatId, finalMsg, { parse_mode: 'HTML' });
        await sendServiceInfo(chatId, purchase);
      } catch (err: any) {
        bot!.sendMessage(chatId, `❌ <b>خطای تمدید:</b>\n${escapeHtml(err?.message || 'خطای نامشخص')}`, { parse_mode: 'HTML' });
      }
      return;
    }

    // Capture text input requests
    const inputs = [
      'set_p_url', 'set_p_user', 'set_p_pass', 'set_p_apikey', 
      'set_p_inbound', 'set_t_inbound', 'set_t_volume', 'set_t_days', 
      'set_reward_toman', 'add_prod', 'charge_user_bot', 'change_role_bot', 
      'settle_user_bot'
    ];
    if (inputs.includes(data)) {
      if (isAdmin) {
        adminSession.set(chatId, data);
        let promptText = '';
        if (data === 'set_p_url') promptText = '🔗 لطفا آدرس کانکشن پنل سنایی (X-UI) را ارسال کنید.\nمثال:\n`http://1.2.3.4:2053/`';
        if (data === 'set_p_user') promptText = '👤 لطفا نام کاربری مدیریت ورود به پنل سنایی را ارسال کنید:';
        if (data === 'set_p_pass') promptText = '🔑 لطفا رمز عبور مدیریت ورود به پنل سنایی را ارسال کنید:';
        if (data === 'set_p_apikey') promptText = '🔑 لطفا کلید API Key خام پنل جدید سنایی (X-UI) را بفرستید:';
        if (data === 'set_p_inbound') promptText = '🆔 لطفا آیدی عددی Inbound مدنظر خود در پنل سنایی را بفرستید:';
        if (data === 'set_t_inbound') promptText = '🆔 لطفا آیدی عددی Inbound اختصاصی پکیج‌های تست رایگان را بفرستید (در صورت تمایل به استفاده از اینباند پیش‌فرض اصلی عدد 0 را وارد بفرستید):';
        if (data === 'set_t_volume') promptText = '📦 حجم مورد نظر برای اکانت تست رایگان کاربر جدید را وارد کنید (به گیگابایت):';
        if (data === 'set_t_days') promptText = '⏰ مدت زمان اعتبار اکانت تست رایگان را وارد کنید (به روز):';
        if (data === 'set_reward_toman') promptText = '💰 هدیه دریافت پاداش برای زیرمجموعه‌گیری به تومان را بفرستید:';
        if (data === 'add_prod') promptText = '➕ لطفا فرمت پکیج محصول جدید را به صورت دقیق بنویسید و بفرستید:\n\n`نام محصول,قیمت(به تومان),حجم(به گیگ),زمان(به روز),آیدی اینباند(عددی اختیاری)`\n\nمثال بدون اینباند:\n`طرح برنزی,50000,15,30`\n\nمثال با اینباند اختصاصی شماره ۲:\n`طرح طلایی,120000,50,30,2`';
        if (data === 'charge_user_bot') promptText = '➕ لطفا شناسه کاربری (Chat ID) یا یوزرنیم تلگرام و میزان شارژ مطلوب به تومان را با یک فاصله بنویسید:\n\nمثال:\n`51239401 50000`\nیا\n`@user 50000`';
        if (data === 'change_role_bot') promptText = '🔄 لطفا شناسه کاربری (Chat ID) یا یوزرنیم تلگرام کاربر را جهت جابجایی بین همکار/عادی بفرستید.\n\nبعد از ارسال، ربات از شما در یک مرحله مجزا نیک‌نیم شخص را دریافت می‌کند.\n\nمثال:\n`14023924`\nیا\n`@ali_reza`';
        if (data === 'settle_user_bot') promptText = '💵 لطفا شناسه کاربری (Chat ID) همکار مدنظر را جهت تسویه کامل بدهی به مدیریت ارسال کنید:';

        bot!.sendMessage(chatId, `${promptText}\n\n⚠️ برای لغو فرآیند می‌توانید دستور دیگری بفرستید.`, { parse_mode: 'Markdown' });
      }
      answerQuery();
      return;
    }

    if (data && data.startsWith('del_prod_')) {
      if (isAdmin) {
        const prodId = data.replace('del_prod_', '');
        state.products = (state.products || []).filter(p => p && p.id !== prodId);
        db.updateState({ products: state.products });
        bot!.sendMessage(chatId, '🗑 محصول با موفقیت حذف شد.');
        sendProductsMenu(chatId);
      }
      answerQuery();
      return;
    }

    if (data && data.startsWith('add_bal_')) {
      if (isAdmin) {
        const uid = Number(data.replace('add_bal_', ''));
        adminSession.set(chatId, `charge_direct_${uid}`);
        bot!.sendMessage(chatId, '🟢 لطفاً فقط مبلغ افزایش موجودی را (به تومان) ارسال کنید:');
      }
      answerQuery();
      return;
    }

    if (data && data.startsWith('sub_bal_')) {
      if (isAdmin) {
        const uid = Number(data.replace('sub_bal_', ''));
        adminSession.set(chatId, `sub_direct_${uid}`);
        bot!.sendMessage(chatId, '🔴 لطفاً فقط مبلغ کاهش موجودی را (به تومان) ارسال کنید:');
      }
      answerQuery();
      return;
    }

    if (data && data.startsWith('toggle_role_')) {
      if (isAdmin) {
        const uid = Number(data.replace('toggle_role_', ''));
        const u = db.getUser(uid);
        if (u) {
          u.isSeller = !u.isSeller;
          db.saveUser(u);
          bot!.sendMessage(chatId, `🔄 وضعیت نقش کاربر تغییر یافت.\nنقش جدید: ${u.isSeller ? 'همکار' : 'عادی'}`);
          if (u.isSeller) {
             adminSession.set(chatId, `set_nickname_${uid}`);
             bot!.sendMessage(chatId, `📝 لطفاً یک نام نمایشی (نیک‌نیم) برای این همکار در پنل گزارشات خود بنویسید (در غیر اینصورت "رد" را ارسال کنید):`);
          }
        }
      }
      answerQuery();
      return;
    }

    if (data && data.startsWith('del_user_')) {
      if (isAdmin) {
        const uid = Number(data.replace('del_user_', ''));
        state.users = state.users.filter(user => user.chatId !== uid);
        db.updateState({ users: state.users });
        bot!.sendMessage(chatId, `🗑 کاربر با آیدی ${uid} با موفقیت از دیتابیس ربات حذف شد.`);
      }
      answerQuery();
      return;
    }

    if (data && data.startsWith('send_msg_user_')) {
      if (isAdmin) {
        const targetId = data.replace('send_msg_user_', '');
        adminSession.set(chatId, `send_direct_message_to_${targetId}`);
        bot!.sendMessage(chatId, `✍️ لطفاً پیام خود را برای ارسال مستقیم به کاربر \`${targetId}\` بنویسید و ارسال کنید:`);
      }
      answerQuery();
      return;
    }

    if (data === 'buy_service_now') {
      const allCategories = state.categories || [];
      const activeCategories = allCategories.filter(c => c && !c.disabled);
      const hasCategories = allCategories.length > 0;
      const activeCategoryKeys = new Set(
        activeCategories.flatMap(c => [
          String(c.id).trim().toLowerCase(),
          String(c.name).trim().toLowerCase()
        ])
      );
      const activeProducts = (state.products || []).filter(p => {
        if (!p || p.disabled) return false;
        if (p.categoryId) {
          return activeCategoryKeys.has(String(p.categoryId).trim().toLowerCase());
        }
        return !hasCategories;
      });
      if (activeProducts.length === 0) {
        bot!.sendMessage(chatId, '❌ هیچ محصول فعالی موجود نیست.');
        answerQuery();
        return;
      }

      const nonEmptyCategories = activeCategories.filter(c =>
        activeProducts.some(
          p =>
            String(p.categoryId || '').trim().toLowerCase() === String(c.id).trim().toLowerCase() ||
            String(p.categoryId || '').trim().toLowerCase() === String(c.name).trim().toLowerCase()
        )
      );

      if (nonEmptyCategories.length > 0) {
        const inlineKeyboard = nonEmptyCategories.map(c => ([
          { text: `📁 ${c.name}`, callback_data: `show_category_${c.id}`, style: 'primary' }
        ]));
        bot!.sendMessage(chatId, '🛍 لطفا دسته‌بندی محصول را انتخاب کنید:', {
           parse_mode: 'Markdown',
           reply_markup: {
             inline_keyboard: inlineKeyboard
           } as any
        });
      } else {
        const inlineKeyboard = activeProducts.map(p => ([
          { text: getProductButtonText(user, p), callback_data: `buy_${p.id}`, style: 'success' }
        ]));

        bot!.sendMessage(chatId, '🛍 لطفا یک محصول انتخاب کنید:', {
           reply_markup: {
             inline_keyboard: inlineKeyboard
           } as any
        });
      }
      answerQuery();
      return;
    }

    if (data && (data === 'back_to_categories' || data === 'back_to_categories_seller')) {
      answerQuery().catch(() => {});
      const isSeller = data === 'back_to_categories_seller';
      const msgId = query.message?.message_id;
      const allCategories = state.categories || [];
      const activeCategories = allCategories.filter(c => c && !c.disabled);
      const hasCategories = allCategories.length > 0;
      const activeCategoryKeys = new Set(
        activeCategories.flatMap(c => [
          String(c.id).trim().toLowerCase(),
          String(c.name).trim().toLowerCase()
        ])
      );
      const activeProducts = (state.products || []).filter(p => {
        if (!p || p.disabled) return false;
        if (p.categoryId) {
          return activeCategoryKeys.has(String(p.categoryId).trim().toLowerCase());
        }
        return !hasCategories;
      });

      const nonEmptyCategories = activeCategories.filter(c =>
        activeProducts.some(
          p =>
            String(p.categoryId || '').trim().toLowerCase() === String(c.id).trim().toLowerCase() ||
            String(p.categoryId || '').trim().toLowerCase() === String(c.name).trim().toLowerCase()
        )
      );

      if (nonEmptyCategories.length > 0) {
        const inlineKeyboard = nonEmptyCategories.map(c => ([
          { text: `📁 ${c.name}`, callback_data: isSeller ? `show_category_seller_${c.id}` : `show_category_${c.id}`, style: 'primary' }
        ]));
        if (isSeller) {
          inlineKeyboard.unshift([{ text: '⚡ سفارش با حجم دلخواه (نرخ هر گیگ)', callback_data: 'seller_open_cvol', style: 'success' }]);
        }
        const menuTitle = isSeller ? '🛒 <b>خرید سرویس ویژه همکاران</b>\nلطفا دسته‌بندی محصول را انتخاب کنید:' : '🛍 <b>لطفا دسته‌بندی محصول را انتخاب کنید:</b>';
        if (msgId) {
          await bot!.editMessageText(menuTitle, {
            chat_id: chatId,
            message_id: msgId,
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard: inlineKeyboard } as any
          }).catch(async () => {
            await bot!.sendMessage(chatId, menuTitle, {
              parse_mode: 'HTML',
              reply_markup: { inline_keyboard: inlineKeyboard } as any
            });
          });
        } else {
          await bot!.sendMessage(chatId, menuTitle, {
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard: inlineKeyboard } as any
          });
        }
        return;
      }

      const inlineKeyboard = activeProducts.map(p => ([
        { text: getProductButtonText(user, p), callback_data: `buy_${p.id}`, style: 'success' }
      ]));

      const fallbackTitle = isSeller ? '🛒 <b>خرید سرویس ویژه همکاران</b>:\nلطفا یکی از پکیج‌های زیر را جهت ساخت اتوماتیک انتخاب کنید:' : '🛍 <b>لطفا یک محصول انتخاب کنید:</b>';
      if (msgId) {
        await bot!.editMessageText(fallbackTitle, {
          chat_id: chatId,
          message_id: msgId,
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard: inlineKeyboard } as any
        }).catch(async () => {
          await bot!.sendMessage(chatId, fallbackTitle, {
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard: inlineKeyboard } as any
          });
        });
      } else {
        await bot!.sendMessage(chatId, fallbackTitle, {
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard: inlineKeyboard } as any
        });
      }
      return;
    }

    if (data && data.startsWith('show_category_')) {
      answerQuery().catch(() => {});
      const isSeller = data.startsWith('show_category_seller_');
      const categoryId = data.replace(isSeller ? 'show_category_seller_' : 'show_category_', '');
      const msgId = query.message?.message_id;
      
      const catObj = (state.categories || []).find(c => c && !c.disabled && (String(c.id) === String(categoryId) || String(c.name) === String(categoryId)));
      if (!catObj) {
        bot!.sendMessage(chatId, '❌ این دسته‌بندی غیرفعال یا حذف شده است.', {
          reply_markup: {
            inline_keyboard: [
              [{ text: '🔙 بازگشت به لیست دسته‌ها', callback_data: isSeller ? 'back_to_categories_seller' : 'back_to_categories', style: 'danger' } as any]
            ]
          }
        });
        return;
      }
      const targetCatId = String(catObj.id);
      const targetCatName = String(catObj.name);

      const filteredProducts = (state.products || []).filter(p => {
        if (!p || p.disabled || !p.categoryId) return false;
        const pCatStr = String(p.categoryId).trim().toLowerCase();
        return pCatStr === targetCatId.trim().toLowerCase() || 
               pCatStr === targetCatName.trim().toLowerCase() || 
               pCatStr === String(categoryId).trim().toLowerCase();
      });

      if (filteredProducts.length === 0) {
        bot!.sendMessage(chatId, '❌ هیچ محصول فعالی در این دسته‌بندی موجود نیست.', {
          reply_markup: {
            inline_keyboard: [
              [{ text: '🔙 بازگشت به لیست دسته‌ها', callback_data: isSeller ? 'back_to_categories_seller' : 'back_to_categories', style: 'danger' } as any]
            ]
          }
        });
        return;
      }

      const inlineKeyboard: any[] = filteredProducts.map(p => ([
        { text: getProductButtonText(user, p), callback_data: `buy_${p.id}`, style: 'success' }
      ]));

      inlineKeyboard.push([
        { text: '🔙 بازگشت به لیست دسته‌ها', callback_data: isSeller ? 'back_to_categories_seller' : 'back_to_categories', style: 'danger' }
      ]);

      const catName = catObj?.name || 'دسته‌بندی انتخابی';

      const msgText = isSeller 
        ? `🛒 <b>محصولات دسته «${escapeHtml(catName)}» (همکاران):</b>\nلطفا یکی از پکیج‌های زیر را انتخاب کنید:` 
        : `🛍 <b>محصولات دسته «${escapeHtml(catName)}»:</b>\nلطفا پکیج مورد نظر خود را انتخاب کنید:`;

      if (msgId) {
        try {
          await bot!.editMessageText(msgText, {
            chat_id: chatId,
            message_id: msgId,
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: inlineKeyboard
            } as any
          });
          return;
        } catch (editErr) {}
      }

      try {
        await bot!.sendMessage(chatId, msgText, {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: inlineKeyboard
          } as any
        });
      } catch (err) {
        const plainMsg = isSeller 
          ? `🛒 محصولات دسته «${catName}» (همکاران):\nلطفا یکی از پکیج‌های زیر را انتخاب کنید:` 
          : `🛍 محصولات دسته «${catName}»:\nلطفا پکیج مورد نظر خود را انتخاب کنید:`;
        await bot!.sendMessage(chatId, plainMsg, {
          reply_markup: {
            inline_keyboard: inlineKeyboard
          } as any
        });
      }
      return;
    }

    if (data && data.startsWith('buy_') && !data.startsWith('buy_now_')) {
      const productId = data.replace('buy_', '');
      const product = (state.products || []).find(p => p && String(p.id) === String(productId));

      if (!product) {
        bot!.sendMessage(chatId, '❌ محصول یافت نشد.');
        answerQuery();
        return;
      }

      let confirmMsg = `🛍 <b>تایید خرید: ${product.name}</b>\n\n`;
      const sellerDiscount = getSellerDiscountForProduct(user, product);
      if (sellerDiscount > 0) {
        const finalPrice = Math.max(0, Math.round(product.price * (1 - sellerDiscount / 100)));
        confirmMsg += `💵 قیمت اصلی: <s>${product.price.toLocaleString()}</s> تومان\n` +
                      `🎁 تخفیف اختصاصی همکار: <b>${sellerDiscount}٪</b> (${(product.price - finalPrice).toLocaleString()} تومان)\n` +
                      `💰 قیمت نهایی شما: <b>${finalPrice.toLocaleString()}</b> تومان\n\n`;
      } else {
        confirmMsg += `💰 قیمت سرویس: <b>${product.price.toLocaleString()}</b> تومان\n\n`;
      }

      const couponsList = (state.coupons || []).filter((c: any) => !c.giftAmount);
      if (couponsList.length > 0 && !user.isSeller) {
        confirmMsg += `🎫 آیا مایل هستید جهت پرداخت از <b>کد تخفیف</b> استفاده کنید؟`;
        bot!.sendMessage(chatId, confirmMsg, {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [
                { text: '🎫 ورود کد تخفیف', callback_data: `enter_coupon_${productId}` },
                { text: '🛒 خرید بدون تخفیف', callback_data: `buy_now_${productId}` }
              ],
              [{ text: '❌ انصراف از خرید', callback_data: 'cancel_purchase' }]
            ]
          }
        });
      } else {
        bot!.sendMessage(chatId, confirmMsg + `⚠️ آیا از خرید و فعالسازی این سرویس اطمینان دارید؟`, {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [
                { text: '✅ بله، خرید انجام شود', callback_data: `buy_now_${productId}` },
                { text: '❌ خیر، انصراف', callback_data: 'cancel_purchase' }
              ]
            ]
          }
        });
      }
      answerQuery();
      return;
    }

    if (data && data.startsWith('enter_coupon_')) {
      const productId = data.replace('enter_coupon_', '');
      userSession.set(chatId, { action: `awaiting_coupon_for_${productId}` });
      bot!.sendMessage(chatId, '🎫 لطفاً کد تخفیف خود را ارسال کنید:');
      answerQuery();
      return;
    }

    if (data && data.startsWith('buy_now_')) {
      let productId = '';
      let couponCode: string | undefined = undefined;

      if (data.startsWith('buy_now_with_coupon_')) {
        const couponParts = data.replace('buy_now_with_coupon_', '').split('_');
        productId = couponParts[0];
        couponCode = couponParts[1];
      } else {
        productId = data.replace('buy_now_', '');
      }

      const product = (state.products || []).find(p => p && String(p.id) === String(productId));
      if (!product) {
        bot!.sendMessage(chatId, '❌ محصول یافت نشد.');
        answerQuery();
        return;
      }

      userSession.set(chatId, { action: 'awaiting_config_name', productId, couponCode });
      const encodedProductId = String(productId || '').trim();
      const randomCb = (`config_name_random_${encodedProductId}`).length <= 64
        ? `config_name_random_${encodedProductId}`
        : 'config_name_random';
      const customCb = (`config_name_custom_${encodedProductId}`).length <= 64
        ? `config_name_custom_${encodedProductId}`
        : 'config_name_custom';
      bot!.sendMessage(chatId, '📝 <b>انتخاب نام کانفیگ</b>\n\nآیا مایلید نام کانفیگ (Client Email) به صورت تصادفی تولید شود یا نام دلخواه خود را وارد می‌کنید؟\n<i>توجه: در صورت انتخاب نام دلخواه، باید نامی منحصر به فرد وارد کنید.</i>', {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '🎲 تولید نام تصادفی', callback_data: randomCb }],
            [{ text: '✏️ وارد کردن نام دلخواه', callback_data: customCb }],
            [{ text: '❌ انصراف', callback_data: 'cancel_purchase' }]
          ]
        }
      });
      answerQuery();
      return;
    }

    if (data && (data === 'config_name_random' || data.startsWith('config_name_random_'))) {
      const session = userSession.get(chatId);
      const cbProductId = data.startsWith('config_name_random_')
        ? data.slice('config_name_random_'.length)
        : '';
      const resolvedProductId = session?.productId || cbProductId;
      if (!resolvedProductId) {
        bot!.sendMessage(chatId, '❌ نشست منقضی شده است. لطفا دوباره تلاش کنید.');
        answerQuery();
        return;
      }
      const product = (state.products || []).find(p => p && String(p.id) === String(resolvedProductId));
      if (!product) {
        bot!.sendMessage(chatId, '❌ محصول پیدا نشد.');
        answerQuery();
        return;
      }
      userSession.delete(chatId);
      await executePurchase(chatId, product, session?.couponCode);
      answerQuery();
      return;
    }

    if (data && (data === 'config_name_custom' || data.startsWith('config_name_custom_'))) {
      const session = userSession.get(chatId);
      const cbProductId = data.startsWith('config_name_custom_')
        ? data.slice('config_name_custom_'.length)
        : '';
      const resolvedProductId = session?.productId || cbProductId;
      if (!resolvedProductId) {
        bot!.sendMessage(chatId, '❌ نشست منقضی شده است. لطفا دوباره تلاش کنید.');
        answerQuery();
        return;
      }
      userSession.set(chatId, {
        ...(session || {}),
        action: 'awaiting_custom_config_name',
        productId: resolvedProductId,
        couponCode: session?.couponCode
      });
      bot!.sendMessage(chatId, '✏️ لطفا نام دلخواه خود را (فقط حروف انگلیسی، اعداد و خط تیره/زیرخط) بدون فاصله ارسال کنید:', {
        reply_markup: {
          inline_keyboard: [
            [{ text: '❌ انصراف', callback_data: 'cancel_purchase' }]
          ]
        }
      });
      answerQuery();
      return;
    }

    if (data === 'cancel_purchase') {
      userSession.delete(chatId);
      adminSession.delete(chatId);
      bot!.sendMessage(chatId, '❌ فرآیند خرید لغو شد.');
      answerQuery();
      return;
    }

    // Default acknowledgement if no branch specifically answered
    answerQuery();
    } catch (err: any) {
      console.error('[Bot Callback Query Exception Ignored]', err?.stack || err?.message || err);
      try {
        if (chatId) {
          await bot!.sendMessage(chatId, `❌ <b>خطای داخلی ربات رخ داد:</b>\n\n<code>${escapeHtml(err?.stack || err?.message || String(err))}</code>`, { parse_mode: 'HTML' });
        }
      } catch (e) {
        console.error('[Callback Error Sender Failed]', e);
      }
      try { await answerQuery({ text: '⚠️ خطا در اجرای عملیات.' }); } catch (e) {}
    } finally {
      if (!queryAnswered) {
        answerQuery().catch(() => {});
      }
    }
  });

  // Start daily sales and user report worker (runs every 15 minutes to accurately catch end-of-Shamsi-day 23:45+ or interval)
  activeIntervals.push(setInterval(async () => {
    if (isDailyReportRunning || !bot) return;
    isDailyReportRunning = true;
    try {
      const state = db.getState();
      if (state.adminIds.length > 0) {
        const { todayFa } = getTehranShamsiDayRange();
        const tehranHour = parseInt(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', hour: 'numeric', hour12: false }).format(new Date()), 10);
        const tehranMin = parseInt(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', minute: 'numeric' }).format(new Date()), 10);
        
        const lastSentDate = (state as any).lastDailyReportDate;
        const lastSent = state.lastDailyReportSent || 0;
        const now = Date.now();
        const intervalMs = 24 * 60 * 60 * 1000;
        
        // Auto-send towards the end of the Shamsi day (23:40 - 23:59 Tehran time) for today's 24 hours, or fallback to 24h interval
        const isEndOfShamsiDay = (tehranHour === 23 && tehranMin >= 40 && lastSentDate !== todayFa);
        const isIntervalDue = (now - lastSent >= intervalMs);

        if (isEndOfShamsiDay || isIntervalDue) {
          const reportText = getDailyReportText();
          for (const adminId of state.adminIds) {
            try {
              await bot!.sendMessage(adminId, `🔔 <b>گزارش روزانه خودکار سیستم (۲۴ ساعت شبانه‌روز شمسی)</b>\n\n` + reportText, { parse_mode: 'HTML' });
            } catch (err: any) {
              console.error(`[Daily Report Worker] Failed to send report to admin ${adminId}:`, err.message);
            }
          }
          db.updateState({ lastDailyReportSent: now, lastDailyReportDate: todayFa } as any);
        }
      }
    } catch (e: any) {
      console.error('[Daily Report Worker Error]', e.message);
    } finally {
      isDailyReportRunning = false;
    }
  }, 15 * 60 * 1000)); // Check every 15 minutes

  // Start auto-backup worker
  activeIntervals.push(setInterval(async () => {
    if (isAutoBackupRunning || !bot) return;
    isAutoBackupRunning = true;
    try {
      const state = db.getState();
      const intervalHours = state.autoBackupIntervalHours || 0;
      if (intervalHours > 0 && state.adminIds.length > 0) {
        const lastSent = state.lastAutoBackupSent || 0;
        const now = Date.now();
        const intervalMs = intervalHours * 60 * 60 * 1000;
        
        if (now - lastSent >= intervalMs) {
           // Time to send backup (non-blocking serialize + async write)
           const mainAdmin = state.adminIds[0]; // first admin
           const rawData = JSON.stringify(state);
           
           let payload = rawData;
           let isEncrypted = false;
           if (state.autoBackupPassword && state.autoBackupPassword.trim() !== '') {
             payload = encryptData(rawData, state.autoBackupPassword.trim());
             isEncrypted = true;
           }

           const backupFileName = `auto_backup_${Date.now()}.json`;
           const backupPath = path.join(process.cwd(), backupFileName);
           await fs.promises.writeFile(backupPath, payload, 'utf8');
           
           if (bot) {
             await bot.sendDocument(mainAdmin, backupPath, {
               caption: `🔄 <b>بکاپ خودکار ربات</b>\n\n` +
                        `این بکاپ طبق زمان‌بندی ${intervalHours} ساعته توسط سیستم ساخته و ارسال شده است.\n` +
                        (isEncrypted ? '🔒 این فایل با رمز عبور تعیین شده توسط شما رمزگذاری شده است. جهت استفاده در ری‌استور به آن نیاز خواهید داشت.\n' : '⚠️ این فایل رمزگذاری نشده است. برای امنیت بیشتر رمز بکاپ خودکار را تنظیم کنید.\n') +
                        `برای تغییر زمان‌بندی از طریق منوی مدیریت بخش "تنظیمات بکاپ خودکار" اقدام نمایید.`,
               parse_mode: 'HTML'
             });
             db.updateState({ lastAutoBackupSent: now });
           }
           
           await fs.promises.unlink(backupPath).catch(() => {});
        }
      }
    } catch (e: any) {
      console.error('[Backup Check Worker Error]', e.message);
    } finally {
      isAutoBackupRunning = false;
    }
  }, 10 * 60 * 1000)); // Check every 10 minutes

  // Real-time limit check, cumulative combo quota watchdog & PAYG billing worker (every 90s)
  activeIntervals.push(setInterval(async () => {
    if (isLimitWorkerRunning) return;
    isLimitWorkerRunning = true;
    try {
      await runLimitAndComboWatchdogTick();
    } catch (e: any) {
      console.error('[Limit Check Worker Error]', e.message);
    } finally {
      isLimitWorkerRunning = false;
    }
  }, 90 * 1000)); // Check every 90s so background polling never saturates VPS or slows Telegram replies
}

export async function runLimitAndComboWatchdogTick(): Promise<void> {
  const state = db.getState();
  const allClientsArray = await multiPanel.getAllClientsWithTraffic(false);
  if (!allClientsArray || allClientsArray.length === 0) return;

  const now = Date.now();
  const users = state.users || [];

  for (let idx = 0; idx < users.length; idx++) {
    if (idx > 0 && idx % 20 === 0) {
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    const user = users[idx];
    if (!user.purchases || user.purchases.length === 0) continue;
    let userChanged = false;

    for (const purchase of user.purchases) {
      if (purchase.isDeleted || purchase.isCancelled) continue;
      const agg = multiPanel.aggregatePurchaseTraffic(purchase, allClientsArray);
      if (agg.matchedClients.length === 0) continue;

      const isCombo = isComboPurchase(purchase);
      const used = agg.totalUsed;
      const total = (!purchase.isPayAsYouGo && purchase.volumeGb && Number(purchase.volumeGb) > 0)
        ? Math.round(Number(purchase.volumeGb) * 1024 * 1024 * 1024)
        : agg.maxTotalLimit;
      const expiry = agg.minExpiryTime;
      const enable = agg.anyEnabled;

      if (isCombo) {
        const prevMap = purchase.perPanelUsedBytes || {};
        const nextKeys = Object.keys(agg.perPanelUsedBytes);
        const changedMap =
          Object.keys(prevMap).length !== nextKeys.length ||
          nextKeys.some(k => prevMap[k] !== agg.perPanelUsedBytes[k]);
        if (changedMap) {
          purchase.perPanelUsedBytes = agg.perPanelUsedBytes;
          userChanged = true;
        }
      }

      // CUMULATIVE COMBO QUOTA AUTO-STOP WATCHDOG:
      // Monitors algebraic sum of consumption across all panels in the combo;
      // once total used reaches product volumeGb, stops ALL associated panels simultaneously.
      if (!purchase.isPayAsYouGo && isCombo && total > 0 && used >= total) {
        if (enable || !purchase.comboQuotaStopped) {
          try {
            await multiPanel.updateClientEnable(purchase, false);
            purchase.disabled = true;
            purchase.comboQuotaStopped = true;
            purchase.comboQuotaStoppedAt = new Date().toISOString();
            purchase.lastUsedBytes = used;
            userChanged = true;
            const totalGbStr = (total / (1024 * 1024 * 1024)).toFixed(2);
            const usedGbStr = (used / (1024 * 1024 * 1024)).toFixed(2);
            bot?.sendMessage(user.chatId,
              `🛑 <b>پایان حجم تجمیعی و توقف خودکار تمامی پنل‌ها</b>\n\n` +
              `📦 <b>سرویس:</b> ${escapeHtml(purchase.name || 'پکیج ترکیبی')}\n` +
              `🆔 <b>شناسه کانفیگ:</b> <code>${escapeHtml(String(purchase.id || ''))}</code>\n` +
              `📊 <b>مجموع مصرف ثبت‌شده در پنل‌ها:</b> ${usedGbStr} / ${totalGbStr} گیگابایت\n\n` +
              `🔒 مجموع مصرف کاربران روی تمام پنل‌های عضو این محصول به سقف حجم پکیج رسید و سرویس روی همه پنل‌ها به‌صورت همزمان متوقف گردید.`,
              { parse_mode: 'HTML' }
            ).catch(() => {});
          } catch (stopErr: any) {
            console.error('[Combo Watchdog] Failed to stop panels for', purchase.id, stopErr?.message);
          }
        }
      }

      // PAY AS YOU GO (مصرف آزاد / بدون محدودیت) Real-time billing
      if (purchase.isPayAsYouGo && enable) {
        const baseSettled = purchase.baseSettledBytes || 0;
        // Handle case if traffic in panel was reset to less than baseSettled
        if (used < (purchase.lastUsedBytes || 0) && used < baseSettled) {
          purchase.baseSettledBytes = 0;
          purchase.lastUsedBytes = used;
        }

        const effectiveLastUsed = Math.max(purchase.baseSettledBytes || 0, purchase.lastUsedBytes || 0);
        if (used > effectiveLastUsed) {
          const diffBytes = used - effectiveLastUsed;
          const diffGb = diffBytes / (1024 * 1024 * 1024);
          const rawPricePerGb = purchase.originalPricePerGb || purchase.pricePerGb || 0;

          if (user.isSeller) {
            const discountPct = purchase.discountPercent !== undefined ? purchase.discountPercent : getSellerDiscountForProduct(user);
            const discountedPricePerGb = Math.round(rawPricePerGb * (1 - discountPct / 100));
            const cost = Math.ceil(diffGb * discountedPricePerGb);

            if (cost > 0) {
              purchase.lastUsedBytes = used;
              user.debt = (user.debt || 0) + cost;
              user.totalSales = (user.totalSales || 0) + cost;
              userChanged = true;

              if (!isSellerUnlimitedLimit(user)) {
                const limit = user.debtLimit !== undefined && user.debtLimit > 0 ? user.debtLimit : 1000000;
                if ((user.debt || 0) >= limit) {
                  if (!purchase.paygDisabled) {
                    await multiPanel.updateClientEnable(purchase, false);
                    purchase.paygDisabled = true;
                    bot?.sendMessage(user.chatId, `❌ <b>سقف بدهی همکار پر شد</b>\n\nسرویس مصرف آزاد (PAYG) «${purchase.name}» به دلیل رسیدن بدهی شما به سقف مجاز (${limit.toLocaleString()} تومان) غیرفعال شد. لطفاً جهت فعالسازی مجدد نسبت به تسویه حساب اقدام فرمایید.`, { parse_mode: 'HTML' }).catch(() => {});
                  }
                }
              }
            }
          } else {
            const cost = Math.ceil(diffGb * (purchase.pricePerGb || 0));
            if (cost > 0) {
              purchase.lastUsedBytes = used;
              user.balance = (user.balance || 0) - cost;
              userChanged = true;

              const pricePerGb = purchase.pricePerGb || 1;
              const balanceEquivalentGb = pricePerGb > 0 ? (user.balance / pricePerGb) : 0;

              if (user.balance <= 0) {
                user.balance = 0;
                if (!purchase.paygDisabled) {
                  await multiPanel.updateClientEnable(purchase, false);
                  purchase.paygDisabled = true;
                  bot?.sendMessage(user.chatId, `❌ <b>اتمام موجودی کیف پول و قطع سرویس مصرف آزاد</b>\n\n` +
                    `📦 <b>سرویس:</b> ${purchase.name}\n` +
                    `🆔 <b>شناسه سفارش:</b> <code>${purchase.id}</code>\n\n` +
                    `💸 موجودی کیف پول شما به اتمام رسید (۰ تومان) و سرویس شما به طور موقت غیرفعال شد.\n\n` +
                    `🔋 <b>جهت اتصال مجدد:</b> کافیست کیف پول خود را شارژ فرمایید. سرویس بلافاصله پس از شارژ خودکار فعال خواهد شد.`, { parse_mode: 'HTML' }).catch(() => {});
                }
              } else if (balanceEquivalentGb < 1) { // less than 1GB equivalent remaining
                if (!purchase.warnedPayg) {
                  bot?.sendMessage(user.chatId, `⚠️ <b>هشدار کمبود موجودی سرویس مصرف آزاد (PAYG)</b>\n\n` +
                    `📦 <b>سرویس:</b> ${purchase.name}\n` +
                    `💰 <b>موجودی باقیمانده:</b> ${user.balance.toLocaleString()} تومان\n` +
                    `📊 <b>اعتبار تقریبی باقیمانده:</b> کمتر از ۱ گیگابایت (${balanceEquivalentGb.toFixed(2)} GB)\n\n` +
                    `💡 جهت جلوگیری از قطع ناگهانی سرویس، لطفاً نسبت به شارژ کیف پول خود اقدام فرمایید.`, { parse_mode: 'HTML' }).catch(() => {});
                  purchase.warnedPayg = true;
                }
              } else {
                if (purchase.warnedPayg) {
                  purchase.warnedPayg = false;
                }
              }
            }
          }
        } else if (used > (purchase.lastUsedBytes || 0)) {
          purchase.lastUsedBytes = used;
          userChanged = true;
        }
      }

      // Auto-reactivate disabled PAYG if seller debt dropped below limit or client wallet was recharged
      if (purchase.isPayAsYouGo && purchase.paygDisabled) {
        if (user.isSeller) {
          const isUnlimited = isSellerUnlimitedLimit(user);
          const limit = user.debtLimit !== undefined && user.debtLimit > 0 ? user.debtLimit : 1000000;
          if (isUnlimited || (user.debt || 0) < limit) {
            try {
              await multiPanel.updateClientEnable(purchase, true);
              purchase.paygDisabled = false;
              purchase.warnedPayg = false;
              userChanged = true;
              bot?.sendMessage(user.chatId, `✅ <b>فعالسازی مجدد سرویس مصرف آزاد (PAYG)</b>\n\nسرویس «${purchase.name}» با موفقیت مجدداً فعال گردید.`, { parse_mode: 'HTML' }).catch(() => {});
            } catch (e) {}
          }
        } else if ((user.balance || 0) >= 1000) {
          try {
            await multiPanel.updateClientEnable(purchase, true);
            purchase.paygDisabled = false;
            purchase.warnedPayg = false;
            userChanged = true;
            bot?.sendMessage(user.chatId, `✅ <b>فعالسازی مجدد سرویس مصرف آزاد (PAYG)</b>\n\nسرویس <b>${purchase.name}</b> به دلیل افزایش موجودی کیف پول، مجدداً فعال گردید.`, { parse_mode: 'HTML' }).catch(() => {});
          } catch (e) {}
        }
      }

      if (!purchase.isPayAsYouGo && used > (purchase.lastUsedBytes || 0)) {
        purchase.lastUsedBytes = used;
        userChanged = true;
      }

      const isVolumeExpired = total > 0 && used >= total;
      const isTimeExpired = expiry > 0 && now >= expiry;

      if (isVolumeExpired || isTimeExpired) {
        if (!purchase.expiredAt) {
          purchase.expiredAt = now;
          userChanged = true;
        } else {
          const daysExpired = (now - purchase.expiredAt) / (1000 * 60 * 60 * 24);
          if (daysExpired >= 7) {
            try {
              await multiPanel.delClient(purchase);
              bot?.sendMessage(user.chatId, `🗑 <b>حذف سرویس منقضی شده</b>\n\nسرویس <b>${purchase.name}</b> (نام کانفیگ: <code>${purchase.id}</code>) به دلیل گذشت یک هفته از زمان انقضای آن، برای همیشه از سرور حذف گردید.`, { parse_mode: 'HTML' }).catch(() => {});

              // mark as deleted instead of removing so it persists in financial reports
              purchase.isDeleted = true;
              userChanged = true;
              continue; // Skip further warnings for this deleted config
            } catch (e: any) {
              console.error('[Bot] Failed to delete expired config:', e.message);
            }
          }
        }
      } else {
        if (purchase.expiredAt) {
          purchase.expiredAt = undefined;
          userChanged = true;
        }
      }

      if (total > 0 && enable) {
        const mbLeft = ((total - used) / (1024 * 1024));
        if (mbLeft > 0 && mbLeft < 1000) { // < 1GB limit
          if (!purchase.warnedData) {
            bot?.sendMessage(user.chatId, `⚠️ <b>هشدار اتمام حجم سرویس</b>\n\n` +
              `📦 <b>نام سرویس:</b> ${purchase.name}\n` +
              `🆔 <b>شناسه کانفیگ:</b> <code>${purchase.id}</code>\n\n` +
              `🔗 <b>لینک اشتراک شما:</b>\n<code>${purchase.subUrl}</code>\n\n` +
              `💡 حجم باقی‌مانده این سرویس کمتر از ۱ گیگابایت می‌باشد. لطفا جهت تمدید اعتبار آن اقدام کنید.`, { parse_mode: 'HTML' }).catch(() => {});
            purchase.warnedData = true;
            userChanged = true;
          }
        } else if (mbLeft >= 1024) {
          if (purchase.warnedData) {
            purchase.warnedData = false;
            userChanged = true;
          }
        }
      }

      if (expiry > 0 && enable) {
        const hoursLeft = (expiry - now) / (1000 * 60 * 60);
        if (hoursLeft > 0 && hoursLeft < 24) {
          if (!purchase.warnedTime) {
            bot?.sendMessage(user.chatId, `⚠️ <b>هشدار اتمام زمان سرویس</b>\n\n` +
              `📦 <b>نام سرویس:</b> ${purchase.name}\n` +
              `🆔 <b>شناسه کانفیگ:</b> <code>${purchase.id}</code>\n\n` +
              `🔗 <b>لینک اشتراک شما:</b>\n<code>${purchase.subUrl}</code>\n\n` +
              `💡 کمتر از ۲۴ ساعت به پایان اعتبار زمانی این سرویس باقی مانده است. لطفا جهت تمدید اعتبار آن اقدام کنید.`, { parse_mode: 'HTML' }).catch(() => {});
            purchase.warnedTime = true;
            userChanged = true;
          }
        } else if (hoursLeft >= 24) {
          if (purchase.warnedTime) {
            purchase.warnedTime = false;
            userChanged = true;
          }
        }
      }
    }
    if (userChanged) {
      db.saveUser(user);
    }
  }
}

export async function checkPaygReactivation(user: any) {
  if (!user || !user.purchases || user.purchases.length === 0) return;
  let userChanged = false;
  for (const purchase of user.purchases) {
    if (purchase.isPayAsYouGo && purchase.paygDisabled) {
      if (user.isSeller) {
        const isUnlimited = isSellerUnlimitedLimit(user);
        const limit = user.debtLimit !== undefined && user.debtLimit > 0 ? user.debtLimit : 1000000;
        if (isUnlimited || (user.debt || 0) < limit) {
          await multiPanel.updateClientEnable(purchase, true);
          purchase.paygDisabled = false;
          purchase.warnedPayg = false;
          userChanged = true;
          bot?.sendMessage(user.chatId, `✅ <b>فعالسازی مجدد سرویس مصرف آزاد (PAYG)</b>\n\nسرویس «${purchase.name}» با موفقیت مجدداً فعال گردید.`, { parse_mode: 'HTML' }).catch(() => {});
        }
      } else if (user.balance > 0) {
        const pricePerGb = purchase.pricePerGb || 1;
        const balanceEquivalentGb = user.balance / pricePerGb;
        if (user.balance >= 1000 || balanceEquivalentGb >= 0.1) {
           await multiPanel.updateClientEnable(purchase, true);
           purchase.paygDisabled = false;
           purchase.warnedPayg = false;
           userChanged = true;
           bot?.sendMessage(user.chatId, `✅ <b>فعالسازی مجدد سرویس مصرف آزاد (PAYG)</b>\n\nسرویس <b>${purchase.name}</b> به دلیل افزایش موجودی کیف پول، مجدداً فعال گردید.`, { parse_mode: 'HTML' }).catch(() => {});
        }
      }
    }
  }
  if (userChanged) {
    db.saveUser(user);
  }
}

export async function sendBroadcast(message: string) {
  const currentState = db.getState();
  let successCount = 0;
  let failCount = 0;

  if (!bot) {
    throw new Error('ربات تلگرام هنوز فعال نگردیده است و آماده ارسال نیست.');
  }

  const users = currentState.users || [];
  for (const u of users) {
    try {
      await bot.sendMessage(u.chatId, message);
      successCount++;
      // Sleep slightly to avoid spamming / rate-limiting
      await new Promise(resolve => setTimeout(resolve, 50));
    } catch (e) {
      failCount++;
    }
  }

  return { successCount, failCount };
}

export async function sendDirectMessage(chatId: number, text: string, replyMarkup?: any) {
  if (!bot) {
    console.error('[Bot Error] Cannot send direct message, bot is not initialized.');
    return;
  }
  try {
    await bot.sendMessage(chatId, text, {
      parse_mode: 'HTML',
      reply_markup: replyMarkup
    });
  } catch (err: any) {
    console.error(`[Bot Error] Failed to send direct message to ${chatId}:`, err.message);
  }
}

export async function syncAllUsersAndSellersFinancials(): Promise<{ updatedCount: number }> {
  if (inflightFinancialSyncPromise) {
    return inflightFinancialSyncPromise;
  }

  inflightFinancialSyncPromise = (async () => {
    let updatedCount = 0;
    try {
      const state = db.getState();
      const allClientsArray = await multiPanel.getAllClientsWithTraffic().catch(() => [] as any[]);
      const users = state.users || [];

      for (let i = 0; i < users.length; i++) {
        if (i > 0 && i % 20 === 0) {
          await new Promise<void>(resolve => setImmediate(resolve));
        }
        const user = users[i];
        let userChanged = false;

        if (user.isSeller) {
          // 1. If seller has any positive balance (e.g. from previously approved deposits), convert to totalPayments & reduce debt
          if ((user.balance || 0) > 0) {
            const creditBal = user.balance || 0;
            user.totalPayments = (user.totalPayments || 0) + creditBal;
            user.debt = Math.max(0, (user.debt || 0) - creditBal);
            user.balance = 0;
            userChanged = true;
          }

          // 2. Reconcile active/cancelled purchases with discounts (exclude deleted non-cancelled configs)
          const purchases = (user.purchases || []).filter((p: any) => !p.isDeleted || p.isCancelled);
          let totalOriginalPrice = 0;
          let totalFinalPrice = 0;
          let totalDiscounts = 0;
          let newlyBilledPaygDelta = 0;

          for (const p of purchases) {
            const isCancelled = !!p.isCancelled;
            const agg = allClientsArray.length > 0 ? multiPanel.aggregatePurchaseTraffic(p, allClientsArray) : null;
            const currentUsed = (agg && agg.matchedClients.length > 0) ? agg.totalUsed : (p.lastUsedBytes || 0);

            let orig = 0;
            let fin = 0;

            if (isCancelled) {
              orig = Number(p.cancellationCost) || 0;
              fin = orig;
            } else if (p.isPayAsYouGo) {
              const baseSettled = p.baseSettledBytes || 0;
              const prevLastUsed = p.lastUsedBytes || 0;
              const effectiveLastUsed = Math.max(baseSettled, prevLastUsed);

              const rawPricePerGb = p.originalPricePerGb || p.pricePerGb || 0;
              const discountPct = p.discountPercent !== undefined ? p.discountPercent : getSellerDiscountForProduct(user, p);
              const discountedPricePerGb = Math.round(rawPricePerGb * (1 - discountPct / 100));

              if (currentUsed > effectiveLastUsed) {
                const deltaBytes = currentUsed - effectiveLastUsed;
                const deltaGb = deltaBytes / (1024 * 1024 * 1024);
                const deltaCost = Math.ceil(deltaGb * discountedPricePerGb);
                if (deltaCost > 0) {
                  newlyBilledPaygDelta += deltaCost;
                }
              }
              if (currentUsed > prevLastUsed) {
                p.lastUsedBytes = currentUsed;
                userChanged = true;
              }

              const effectiveBase = (currentUsed < baseSettled) ? 0 : baseSettled;
              const billableBytes = Math.max(0, currentUsed - effectiveBase);
              const billableGb = billableBytes / (1024 * 1024 * 1024);
              const settledGb = effectiveBase / (1024 * 1024 * 1024);

              const settledOrig = Math.ceil(settledGb * rawPricePerGb);
              const settledFin = Math.ceil(settledGb * discountedPricePerGb);

              const currentOrig = Math.ceil(billableGb * rawPricePerGb);
              const currentFin = Math.ceil(billableGb * discountedPricePerGb);

              orig = settledOrig + currentOrig;
              fin = settledFin + currentFin;
            } else {
              if (currentUsed > (p.lastUsedBytes || 0)) {
                p.lastUsedBytes = currentUsed;
                userChanged = true;
              }
              orig = p.originalPrice !== undefined ? p.originalPrice : (p.price || 0);
              fin = p.price !== undefined ? p.price : 0;
              if (orig <= fin && p.discountPercent && p.discountPercent > 0) {
                orig = Math.round(fin / (1 - p.discountPercent / 100));
              }
            }

            if (orig < fin) orig = fin;

            totalOriginalPrice += orig;
            totalFinalPrice += fin;
            totalDiscounts += Math.max(0, orig - fin);
          }

          // Only add newly consumed PAYG delta to user.debt — NEVER overwrite manual debt or past settlements!
          if (newlyBilledPaygDelta > 0) {
            user.debt = Math.max(0, (user.debt || 0) + newlyBilledPaygDelta);
            userChanged = true;
          }

          // Reconcile totalSales to equal total final net invoice
          if (user.totalSales !== totalFinalPrice) {
            user.totalSales = totalFinalPrice;
            userChanged = true;
          }

          // Reconcile totalPayments so that totalSales - totalPayments = debt
          const currentDebt = Math.max(0, user.debt || 0);
          const correctPayments = Math.max(0, totalFinalPrice - currentDebt);
          if (user.totalPayments !== correctPayments) {
            user.totalPayments = correctPayments;
            userChanged = true;
          }

          // Auto-reactivate disabled PAYG if seller's debt is within limit
          const isUnlimited = isSellerUnlimitedLimit(user);
          const limit = user.debtLimit !== undefined && user.debtLimit > 0 ? user.debtLimit : 1000000;
          if (isUnlimited || (user.debt || 0) < limit) {
            for (const p of purchases) {
              if (p.isPayAsYouGo && p.paygDisabled) {
                try {
                  await multiPanel.updateClientEnable(p, true);
                  p.paygDisabled = false;
                  p.warnedPayg = false;
                  userChanged = true;
                  if (bot) {
                    bot.sendMessage(user.chatId, `✅ <b>فعالسازی مجدد سرویس مصرف آزاد (PAYG)</b>\n\nسرویس «${p.name || p.id}» با موفقیت مجدداً فعال گردید.`, { parse_mode: 'HTML' }).catch(() => {});
                  }
                } catch (e) {}
              }
            }
          }
        }

        if (userChanged) {
          db.saveUser(user);
          updatedCount++;
        }
      }

      if (updatedCount > 0) {
        console.log(`[Financials Sync] Successfully reconciled accounts for ${updatedCount} user(s)/seller(s).`);
      }
    } catch (err: any) {
      console.error('[Financials Sync Error]', err.message);
    }
    return { updatedCount };
  })().finally(() => {
    inflightFinancialSyncPromise = null;
  });

  return inflightFinancialSyncPromise;
}
