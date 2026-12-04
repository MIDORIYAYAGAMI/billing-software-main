import { useState, useEffect } from 'react';

export interface ShopDetails {
  name: string;
  address: string;
  phone: string;
  email: string;
  gstin: string;
}

export const DEFAULT_SHOP_DETAILS: ShopDetails = {
  name: 'SHERIF GARMENTS',
  address: 'Rayala Nagar Extension, near Koilpillai School, Ramapuram, Chennai 600089',
  phone: '+91 77088 00220',
  email: 'contact@sherifgarments.com',
  gstin: '33AAAAA0000A1Z5',
};

export function getStoredShopDetails(): ShopDetails {
  try {
    const raw = localStorage.getItem('shopDetails');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.name) {
        const isLegacyPlaceholder = (
          parsed.name === 'J MART' ||
          parsed.name === 'J Mart' ||
          parsed.name === 'RETAIL SUPERMARKET' ||
          parsed.name === 'RETAIL & WHOLESALE MART'
        );
        const resolvedName = isLegacyPlaceholder
          ? DEFAULT_SHOP_DETAILS.name
          : parsed.name;
        return {
          name: resolvedName || DEFAULT_SHOP_DETAILS.name,
          address: parsed.address || DEFAULT_SHOP_DETAILS.address,
          phone: parsed.phone || DEFAULT_SHOP_DETAILS.phone,
          email: parsed.email === 'contact@jmart.store' || parsed.email === 'contact@jmart.com'
            ? DEFAULT_SHOP_DETAILS.email
            : (parsed.email || DEFAULT_SHOP_DETAILS.email),
          gstin: parsed.gstin || DEFAULT_SHOP_DETAILS.gstin,
        };
      }
    }
    const legacyName = localStorage.getItem('pos_shop_name');
    if (legacyName && legacyName !== 'J MART' && legacyName !== 'J Mart' && legacyName !== 'RETAIL SUPERMARKET' && legacyName !== 'RETAIL & WHOLESALE MART') {
      return { ...DEFAULT_SHOP_DETAILS, name: legacyName };
    }
  } catch {}
  return DEFAULT_SHOP_DETAILS;
}

export function saveStoredShopDetails(details: Partial<ShopDetails>) {
  try {
    const current = getStoredShopDetails();
    const updated = { ...current, ...details };
    localStorage.setItem('shopDetails', JSON.stringify(updated));
    localStorage.setItem('pos_shop_name', updated.name);
    if (typeof document !== 'undefined' && updated.name) {
      document.title = `${updated.name} - Retail POS & Inventory System`;
    }
    window.dispatchEvent(new CustomEvent('shop-details-updated', { detail: updated }));
  } catch {}
}

export function useShopDetails(): ShopDetails {
  const [details, setDetails] = useState<ShopDetails>(() => getStoredShopDetails());

  useEffect(() => {
    if (typeof document !== 'undefined' && details.name) {
      document.title = `${details.name} - Retail POS & Inventory System`;
    }
  }, [details.name]);

  useEffect(() => {
    const handler = (e: Event) => {
      const customEvent = e as CustomEvent<ShopDetails>;
      if (customEvent.detail) {
        setDetails(customEvent.detail);
      } else {
        setDetails(getStoredShopDetails());
      }
    };
    window.addEventListener('shop-details-updated', handler);
    return () => window.removeEventListener('shop-details-updated', handler);
  }, []);

  return details;
}
