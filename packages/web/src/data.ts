/**
 * Master data the screens share, loaded once and kept fresh by live updates: each query key starts with the
 * DataTopic the server names when it changes (events.ts).
 */
import { useQuery } from '@tanstack/react-query';
import {
  formatMoney,
  type CategoryItem,
  type CourierSummary,
  type CurrencyRef,
  type CurrencySummary,
  type EshopSummary,
  type ListItem,
  type Location,
  type MoneyAccountSummary,
  type PaymentMethodSummary,
  type SimpleList,
  type SizeScale,
  type SupplierSummary,
} from '@sm/shared';
import { api, useStatus } from './api';

export const useCurrencies = () => useQuery({ queryKey: ['currencies'], queryFn: () => api.get<CurrencySummary[]>('/currencies') });
export const usePaymentMethods = () =>
  useQuery({ queryKey: ['payment-methods'], queryFn: () => api.get<PaymentMethodSummary[]>('/payment-methods') });
export const useMoneyAccounts = (enabled = true) =>
  useQuery({ queryKey: ['money-accounts'], queryFn: () => api.get<MoneyAccountSummary[]>('/money-accounts'), enabled });
export const useList = (list: SimpleList) => useQuery({ queryKey: ['lists', list], queryFn: () => api.get<ListItem[]>(`/lists/${list}`) });
export const useCategories = () => useQuery({ queryKey: ['categories'], queryFn: () => api.get<CategoryItem[]>('/categories') });
export const useSizeScales = () => useQuery({ queryKey: ['size-scales'], queryFn: () => api.get<SizeScale[]>('/size-scales') });
export const useCouriers = () => useQuery({ queryKey: ['couriers'], queryFn: () => api.get<CourierSummary[]>('/couriers') });
export const useEshops = () => useQuery({ queryKey: ['eshops'], queryFn: () => api.get<EshopSummary[]>('/eshops') });
export const useSuppliers = (enabled = true) =>
  useQuery({ queryKey: ['suppliers'], queryFn: () => api.get<SupplierSummary[]>('/suppliers'), enabled });

const NO_CURRENCY: CurrencyRef = { code: '', symbol: '', decimals: 2 };

/** The home currency, in which prices and costs are kept (FR-C1). */
export function useHome(): CurrencyRef {
  return useStatus().data?.homeCurrency ?? NO_CURRENCY;
}

export function useIsAdmin(): boolean {
  return useStatus().data?.session?.user.role === 'admin';
}

/** Formats home-currency minor units, such as "$ 1,250.00". */
export function useMoney(): (amount: number | null | undefined) => string {
  const home = useHome();
  return (amount) => (amount === null || amount === undefined ? '' : formatMoney(amount, home));
}

/** Categories as a two-level tree for TreeSelect, with names such as "Women > Dresses" when picked. */
export function categoryTree(categories: CategoryItem[] | undefined, options: { activeOnly?: boolean } = {}) {
  const list = (categories ?? []).filter((category) => !options.activeOnly || category.active);
  return list
    .filter((category) => category.parentId === null)
    .map((parent) => ({
      value: parent.id,
      title: parent.name,
      children: list
        .filter((child) => child.parentId === parent.id)
        .map((child) => ({ value: child.id, title: child.name, label: `${parent.name} > ${child.name}` })),
    }));
}

export const useLocations = () => useQuery({ queryKey: ['stock', 'locations'], queryFn: () => api.get<Location[]>('/locations'), staleTime: 300_000 });

/** Formats minor units in any currency the store has, such as "€ 12.50". */
export function useFormatIn(): (amount: number | null | undefined, code: string) => string {
  const currencies = useCurrencies();
  return (amount, code) => {
    if (amount === null || amount === undefined) return '';
    const currency = currencies.data?.find((item) => item.code === code) ?? { symbol: code, decimals: 2 };
    return formatMoney(amount, currency);
  };
}

/** A variant's name for lists: "Linen dress · M / Black". */
export function variantLabel(item: { title: string; sizeName: string | null; colourName: string | null }): string {
  const variant = [item.sizeName, item.colourName].filter(Boolean).join(' / ');
  return variant ? `${item.title} · ${variant}` : item.title;
}
