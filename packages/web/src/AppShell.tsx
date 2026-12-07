import {
  AuditOutlined,
  BankOutlined,
  BarChartOutlined,
  BarcodeOutlined,
  CarOutlined,
  ClockCircleOutlined,
  ContainerOutlined,
  CreditCardOutlined,
  DesktopOutlined,
  DollarOutlined,
  ExceptionOutlined,
  ExperimentOutlined,
  ExportOutlined,
  FundOutlined,
  FileAddOutlined,
  FileDoneOutlined,
  InboxOutlined,
  GlobalOutlined,
  IdcardOutlined,
  HomeOutlined,
  KeyOutlined,
  LockOutlined,
  ProfileOutlined,
  LogoutOutlined,
  OrderedListOutlined,
  RollbackOutlined,
  ScheduleOutlined,
  ShoppingOutlined,
  TagsOutlined,
  ShoppingCartOutlined,
  WalletOutlined,
  AccountBookOutlined,
  SaveOutlined,
  SettingOutlined,
  SolutionOutlined,
  ShopOutlined,
  SwapOutlined,
  SkinOutlined,
  TeamOutlined,
  TruckOutlined,
  UsergroupAddOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { Button, Layout, Menu, Space, Tag, Tooltip, Typography, type MenuProps } from 'antd';
import { useTranslation } from 'react-i18next';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import type { StatusResponse } from '@sm/shared';
import { api, refreshStatus } from './api';
import { ApprovalsInbox } from './components/Approvals';
import { CustomersPage } from './pages/CustomersPage';
import { EshopsPage } from './pages/EshopsPage';
import { HomePage } from './pages/HomePage';
import { ImportPage } from './pages/ImportPage';
import { MyAccountPage } from './pages/MyAccountPage';
import { ProductPage } from './pages/ProductPage';
import { ProductsPage } from './pages/ProductsPage';
import { CouriersPage } from './pages/settings/CouriersPage';
import { CurrenciesPage } from './pages/settings/CurrenciesPage';
import { ListsPage } from './pages/settings/ListsPage';
import { MoneyAccountsPage, PaymentMethodsPage } from './pages/settings/PaymentsPage';
import { AuditPage } from './pages/settings/AuditPage';
import { BackupsPage } from './pages/settings/BackupsPage';
import { TrainingPage } from './pages/settings/TrainingPage';
import { DevicesPage } from './pages/settings/DevicesPage';
import { LicencePage } from './pages/settings/LicencePage';
import { StorePage } from './pages/settings/StorePage';
import { UsersPage } from './pages/settings/UsersPage';
import { SuppliersPage } from './pages/SuppliersPage';
import { SupplierPaymentsPage } from './pages/buying/PaymentsPages';
import { NewPurchasePage, PurchasePage, PurchasesPage } from './pages/buying/PurchasesPages';
import { NewReturnPage, SupplierReturnsPage } from './pages/buying/ReturnsPages';
import { SupplierAccountPage } from './pages/buying/SupplierAccountPage';
import { ConsignmentAgeingPage, ConsignorAccountPage, ConsignorsPage } from './pages/consignment/ConsignorsPages';
import { ConsignmentReceiptPage, ConsignmentReceiptsPage, ConsignorReturnsPage, NewConsignmentReceiptPage, NewConsignorReturnPage } from './pages/consignment/ReceiptsPages';
import { EshopAccountPage, EshopAccountsPage } from './pages/eshops/EshopAccountsPages';
import { EshopGoodsPage } from './pages/eshops/EshopGoodsPage';
import { AccountsPage, ExpensesPage, MoneyMovementsPage } from './pages/money/MoneyPages';
import { ReportPage, ReportsPage } from './pages/reports/ReportsPages';
import { DayClosePage } from './pages/selling/DayClosePage';
import { DeliveriesPage } from './pages/selling/DeliveriesPage';
import { ReturnsPage } from './pages/selling/ReturnsPage';
import { SalePage } from './pages/selling/SalePage';
import { SalesPage } from './pages/selling/SalesPage';
import { SalesSettingsPage } from './pages/settings/SalesSettingsPage';
import { CountPage, CountsPage } from './pages/stock/CountsPage';
import { LabelsPage } from './pages/stock/LabelsPage';
import { DamagedPage, OpeningStockPage, StockPage } from './pages/stock/StockPages';
import { lockNow } from './useIdleLock';

/** The main window: navigation on the left, the person and device at the top, Lock in the corner. */
export function AppShell({ status }: { status: StatusResponse }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const user = status.session!.user;
  const isAdmin = user.role === 'admin';
  // A User may record cash expenses when the Admin allows it (FR-A3).
  const mayAddExpenses = isAdmin || status.session!.permissions['expenses.create'] === true;

  const items: MenuProps['items'] = [
    { key: '/', icon: <HomeOutlined />, label: t('shell.home') },
    { key: '/sale', icon: <ShoppingOutlined />, label: t('shell.newSale') },
    {
      key: 'selling',
      icon: <ProfileOutlined />,
      label: t('shell.selling'),
      children: [
        { key: '/sales', icon: <ProfileOutlined />, label: t('shell.sales') },
        { key: '/returns', icon: <RollbackOutlined />, label: t('shell.returns') },
        { key: '/deliveries', icon: <CarOutlined />, label: t('shell.deliveries') },
        { key: '/day-close', icon: <ScheduleOutlined />, label: t('shell.dayClose') },
      ],
    },
    { key: '/products', icon: <SkinOutlined />, label: t('shell.products') },
    {
      key: 'stock',
      icon: <InboxOutlined />,
      label: t('shell.stock'),
      children: [
        { key: '/stock', icon: <InboxOutlined />, label: t('shell.stockOnHand') },
        { key: '/stock/damaged', icon: <ExceptionOutlined />, label: t('shell.damaged') },
        ...(isAdmin
          ? [
              { key: '/stock/counts', icon: <FileDoneOutlined />, label: t('shell.counts') },
              { key: '/stock/opening', icon: <OrderedListOutlined />, label: t('shell.opening') },
              { key: '/stock/labels', icon: <BarcodeOutlined />, label: t('shell.labels') },
            ]
          : []),
      ],
    },
    { key: '/customers', icon: <IdcardOutlined />, label: t('shell.customers') },
    ...(!isAdmin && mayAddExpenses ? [{ key: '/money/expenses', icon: <AccountBookOutlined />, label: t('shell.expenses') }] : []),
    ...(isAdmin
      ? [
          { key: '/reports', icon: <BarChartOutlined />, label: t('shell.reports') },
          {
            key: 'money',
            icon: <FundOutlined />,
            label: t('shell.money'),
            children: [
              { key: '/money/expenses', icon: <AccountBookOutlined />, label: t('shell.expenses') },
              { key: '/money/movements', icon: <SwapOutlined />, label: t('shell.movements') },
              { key: '/money/accounts', icon: <WalletOutlined />, label: t('shell.balances') },
            ],
          },
        ]
      : []),
    ...(isAdmin
      ? [
          {
            key: 'buying',
            icon: <ShoppingCartOutlined />,
            label: t('shell.buying'),
            children: [
              { key: '/purchases', icon: <ShoppingCartOutlined />, label: t('shell.purchases') },
              { key: '/supplier-payments', icon: <WalletOutlined />, label: t('shell.supplierPayments') },
              { key: '/supplier-returns', icon: <RollbackOutlined />, label: t('shell.supplierReturns') },
              { key: '/suppliers', icon: <TruckOutlined />, label: t('shell.suppliers') },
            ],
          },
          {
            key: 'consignment',
            icon: <SolutionOutlined />,
            label: t('shell.consignment'),
            children: [
              { key: '/consignment/receipts', icon: <FileAddOutlined />, label: t('shell.consignmentReceipts') },
              { key: '/consignment/consignors', icon: <UsergroupAddOutlined />, label: t('shell.consignors') },
              { key: '/consignment/returns', icon: <ExportOutlined />, label: t('shell.givenBack') },
              { key: '/consignment/ageing', icon: <ClockCircleOutlined />, label: t('shell.ageing') },
            ],
          },
          {
            key: 'eshops',
            icon: <GlobalOutlined />,
            label: t('shell.eshops'),
            children: [
              { key: '/eshops', icon: <GlobalOutlined />, label: t('shell.eshopList') },
              { key: '/eshop-goods', icon: <TagsOutlined />, label: t('shell.eshopGoods') },
              { key: '/eshop-accounts', icon: <DollarOutlined />, label: t('shell.eshopAccounts') },
            ],
          },
          {
            key: 'settings',
            icon: <SettingOutlined />,
            label: t('shell.settings'),
            children: [
              { key: '/settings/store', icon: <ShopOutlined />, label: t('shell.store') },
              { key: '/settings/lists', icon: <OrderedListOutlined />, label: t('shell.lists') },
              { key: '/settings/selling', icon: <ContainerOutlined />, label: t('shell.sellingSettings') },
              { key: '/settings/currencies', icon: <DollarOutlined />, label: t('shell.currencies') },
              { key: '/settings/payment-methods', icon: <CreditCardOutlined />, label: t('shell.paymentMethods') },
              { key: '/settings/money-accounts', icon: <BankOutlined />, label: t('shell.moneyAccounts') },
              { key: '/settings/couriers', icon: <CarOutlined />, label: t('shell.couriers') },
              { key: '/settings/users', icon: <TeamOutlined />, label: t('shell.accounts') },
              { key: '/settings/devices', icon: <DesktopOutlined />, label: t('shell.devices') },
              { key: '/settings/backups', icon: <SaveOutlined />, label: t('shell.backups') },
              ...(status.training ? [] : [{ key: '/settings/training', icon: <ExperimentOutlined />, label: t('shell.training') }]),
              { key: '/settings/licence', icon: <KeyOutlined />, label: t('shell.licence') },
              { key: '/settings/audit', icon: <AuditOutlined />, label: t('shell.audit') },
            ],
          },
        ]
      : []),
    { key: '/account', icon: <UserOutlined />, label: t('shell.myAccount') },
  ];

  async function signOut() {
    await api.post('/auth/sign-out');
    await refreshStatus();
    navigate('/');
  }

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Sider breakpoint="lg" collapsedWidth={56} theme="light" width={220} style={{ borderRight: '1px solid var(--sm-border-secondary)' }}>
        <Typography.Title level={5} style={{ padding: '16px 16px 8px', margin: 0 }} ellipsis>
          {status.storeName ?? t('app.name')}
        </Typography.Title>
        <Menu
          mode="inline"
          selectedKeys={[selectedKey(items, location.pathname)]}
          defaultOpenKeys={openKeys(location.pathname)}
          items={items}
          onClick={({ key }) => navigate(key)}
          style={{ borderInlineEnd: 'none' }}
        />
      </Layout.Sider>
      <Layout>
        <Layout.Header className="app-header">
          <Typography.Text type="secondary">{t('app.name')}</Typography.Text>
          <Space size="middle">
            {isAdmin && <ApprovalsInbox />}
            <Tag icon={<DesktopOutlined />}>{t('shell.device', { name: status.device.name })}</Tag>
            <Space size={4}>
              <UserOutlined />
              <Typography.Text strong>{user.displayName}</Typography.Text>
              <Tag color={isAdmin ? 'gold' : 'blue'}>{t(`common.${user.role}`)}</Tag>
            </Space>
            <Tooltip title={t('shell.lock')}>
              <Button icon={<LockOutlined />} onClick={() => void lockNow()} aria-label={t('shell.lock')} />
            </Tooltip>
            <Button icon={<LogoutOutlined />} onClick={() => void signOut()}>
              {t('common.signOut')}
            </Button>
          </Space>
        </Layout.Header>
        <Layout.Content className="app-content">
          <Routes>
            <Route path="/" element={<HomePage status={status} />} />
            <Route path="/account" element={<MyAccountPage status={status} />} />
            <Route path="/products" element={<ProductsPage />} />
            <Route path="/products/:id" element={<ProductPage />} />
            <Route path="/customers" element={<CustomersPage />} />
            {mayAddExpenses && <Route path="/money/expenses" element={<ExpensesPage />} />}
            <Route path="/sale" element={<SalePage />} />
            <Route path="/sales" element={<SalesPage />} />
            <Route path="/returns" element={<ReturnsPage />} />
            <Route path="/deliveries" element={<DeliveriesPage />} />
            <Route path="/day-close" element={<DayClosePage />} />
            <Route path="/stock" element={<StockPage />} />
            <Route path="/stock/damaged" element={<DamagedPage />} />
            {isAdmin && (
              <>
                <Route path="/products/import" element={<ImportPage />} />
                <Route path="/suppliers" element={<SuppliersPage />} />
                <Route path="/suppliers/:id" element={<SupplierAccountPage />} />
                <Route path="/purchases" element={<PurchasesPage />} />
                <Route path="/purchases/new" element={<NewPurchasePage />} />
                <Route path="/purchases/:id" element={<PurchasePage />} />
                <Route path="/supplier-payments" element={<SupplierPaymentsPage />} />
                <Route path="/supplier-returns" element={<SupplierReturnsPage />} />
                <Route path="/supplier-returns/new" element={<NewReturnPage />} />
                <Route path="/stock/counts" element={<CountsPage />} />
                <Route path="/stock/counts/:id" element={<CountPage />} />
                <Route path="/stock/opening" element={<OpeningStockPage />} />
                <Route path="/stock/labels" element={<LabelsPage />} />
                <Route path="/settings/selling" element={<SalesSettingsPage />} />
                <Route path="/eshops" element={<EshopsPage />} />
                <Route path="/eshop-accounts" element={<EshopAccountsPage />} />
                <Route path="/eshop-goods" element={<EshopGoodsPage />} />
                <Route path="/eshop-goods/:id" element={<EshopGoodsPage />} />
                <Route path="/reports" element={<ReportsPage />} />
                <Route path="/reports/:key" element={<ReportPage />} />
                <Route path="/money/movements" element={<MoneyMovementsPage />} />
                <Route path="/money/accounts" element={<AccountsPage />} />
                <Route path="/eshop-accounts/:id" element={<EshopAccountPage />} />
                <Route path="/consignment/receipts" element={<ConsignmentReceiptsPage />} />
                <Route path="/consignment/receipts/new" element={<NewConsignmentReceiptPage />} />
                <Route path="/consignment/receipts/:id" element={<ConsignmentReceiptPage />} />
                <Route path="/consignment/returns" element={<ConsignorReturnsPage />} />
                <Route path="/consignment/returns/new" element={<NewConsignorReturnPage />} />
                <Route path="/consignment/consignors" element={<ConsignorsPage />} />
                <Route path="/consignment/consignors/:id" element={<ConsignorAccountPage />} />
                <Route path="/consignment/ageing" element={<ConsignmentAgeingPage />} />
                <Route path="/settings/store" element={<StorePage />} />
                <Route path="/settings/lists" element={<ListsPage />} />
                <Route path="/settings/currencies" element={<CurrenciesPage />} />
                <Route path="/settings/payment-methods" element={<PaymentMethodsPage />} />
                <Route path="/settings/money-accounts" element={<MoneyAccountsPage />} />
                <Route path="/settings/couriers" element={<CouriersPage />} />
                <Route path="/settings/users" element={<UsersPage status={status} />} />
                <Route path="/settings/devices" element={<DevicesPage />} />
                <Route path="/settings/backups" element={<BackupsPage />} />
                <Route path="/settings/training" element={<TrainingPage />} />
                <Route path="/settings/licence" element={<LicencePage status={status} />} />
                <Route path="/settings/audit" element={<AuditPage />} />
              </>
            )}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Layout.Content>
      </Layout>
    </Layout>
  );
}

type MenuItems = NonNullable<MenuProps['items']>;

/** The menu entry for a page: the longest menu path the page's path starts with, such as /purchases for /purchases/12. */
function selectedKey(items: MenuItems, path: string): string {
  const keys: string[] = [];
  const collect = (list: MenuItems) =>
    list.forEach((item) => {
      if (!item || !('key' in item)) return;
      if (typeof item.key === 'string' && item.key.startsWith('/')) keys.push(item.key);
      if ('children' in item && item.children) collect(item.children as MenuItems);
    });
  collect(items);
  const matches = keys.filter((key) => key === path || (key !== '/' && path.startsWith(`${key}/`)));
  return matches.sort((a, b) => b.length - a.length)[0] ?? path;
}

/** The menu group to show open for a page. */
function openKeys(path: string): string[] {
  if (path.startsWith('/settings')) return ['settings'];
  if (path.startsWith('/stock')) return ['stock'];
  if (path.startsWith('/consignment')) return ['consignment'];
  if (path.startsWith('/money')) return ['money'];
  if (path.startsWith('/eshop')) return ['eshops'];
  if (['/sales', '/returns', '/deliveries', '/day-close'].some((prefix) => path.startsWith(prefix))) return ['selling'];
  if (['/purchases', '/supplier-payments', '/supplier-returns', '/suppliers'].some((prefix) => path.startsWith(prefix))) return ['buying'];
  return [];
}
