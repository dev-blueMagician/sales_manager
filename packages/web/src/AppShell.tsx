import {
  AuditOutlined,
  BankOutlined,
  CarOutlined,
  CreditCardOutlined,
  DesktopOutlined,
  DollarOutlined,
  GlobalOutlined,
  IdcardOutlined,
  HomeOutlined,
  KeyOutlined,
  LockOutlined,
  LogoutOutlined,
  OrderedListOutlined,
  SettingOutlined,
  ShopOutlined,
  SkinOutlined,
  TeamOutlined,
  TruckOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { Button, Layout, Menu, Space, Tag, Tooltip, Typography, type MenuProps } from 'antd';
import { useTranslation } from 'react-i18next';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import type { StatusResponse } from '@sm/shared';
import { api, refreshStatus } from './api';
import { CustomersPage } from './pages/CustomersPage';
import { EshopsPage } from './pages/EshopsPage';
import { HomePage } from './pages/HomePage';
import { MyAccountPage } from './pages/MyAccountPage';
import { ProductPage } from './pages/ProductPage';
import { ProductsPage } from './pages/ProductsPage';
import { CouriersPage } from './pages/settings/CouriersPage';
import { CurrenciesPage } from './pages/settings/CurrenciesPage';
import { ListsPage } from './pages/settings/ListsPage';
import { MoneyAccountsPage, PaymentMethodsPage } from './pages/settings/PaymentsPage';
import { AuditPage } from './pages/settings/AuditPage';
import { DevicesPage } from './pages/settings/DevicesPage';
import { LicencePage } from './pages/settings/LicencePage';
import { StorePage } from './pages/settings/StorePage';
import { UsersPage } from './pages/settings/UsersPage';
import { SuppliersPage } from './pages/SuppliersPage';
import { lockNow } from './useIdleLock';

/** The main window: navigation on the left, the person and device at the top, Lock in the corner. */
export function AppShell({ status }: { status: StatusResponse }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const user = status.session!.user;
  const isAdmin = user.role === 'admin';

  const items: MenuProps['items'] = [
    { key: '/', icon: <HomeOutlined />, label: t('shell.home') },
    { key: '/products', icon: <SkinOutlined />, label: t('shell.products') },
    { key: '/customers', icon: <IdcardOutlined />, label: t('shell.customers') },
    ...(isAdmin
      ? [
          { key: '/suppliers', icon: <TruckOutlined />, label: t('shell.suppliers') },
          { key: '/eshops', icon: <GlobalOutlined />, label: t('shell.eshops') },
          {
            key: 'settings',
            icon: <SettingOutlined />,
            label: t('shell.settings'),
            children: [
              { key: '/settings/store', icon: <ShopOutlined />, label: t('shell.store') },
              { key: '/settings/lists', icon: <OrderedListOutlined />, label: t('shell.lists') },
              { key: '/settings/currencies', icon: <DollarOutlined />, label: t('shell.currencies') },
              { key: '/settings/payment-methods', icon: <CreditCardOutlined />, label: t('shell.paymentMethods') },
              { key: '/settings/money-accounts', icon: <BankOutlined />, label: t('shell.moneyAccounts') },
              { key: '/settings/couriers', icon: <CarOutlined />, label: t('shell.couriers') },
              { key: '/settings/users', icon: <TeamOutlined />, label: t('shell.accounts') },
              { key: '/settings/devices', icon: <DesktopOutlined />, label: t('shell.devices') },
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
      <Layout.Sider breakpoint="lg" collapsedWidth={56} theme="light" width={220} style={{ borderRight: '1px solid #f0f0f0' }}>
        <Typography.Title level={5} style={{ padding: '16px 16px 8px', margin: 0 }} ellipsis>
          {status.storeName ?? t('app.name')}
        </Typography.Title>
        <Menu
          mode="inline"
          selectedKeys={[location.pathname.startsWith('/products') ? '/products' : location.pathname]}
          defaultOpenKeys={location.pathname.startsWith('/settings') ? ['settings'] : []}
          items={items}
          onClick={({ key }) => navigate(key)}
          style={{ borderInlineEnd: 'none' }}
        />
      </Layout.Sider>
      <Layout>
        <Layout.Header className="app-header">
          <Typography.Text type="secondary">{t('app.name')}</Typography.Text>
          <Space size="middle">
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
            {isAdmin && (
              <>
                <Route path="/suppliers" element={<SuppliersPage />} />
                <Route path="/eshops" element={<EshopsPage />} />
                <Route path="/settings/store" element={<StorePage />} />
                <Route path="/settings/lists" element={<ListsPage />} />
                <Route path="/settings/currencies" element={<CurrenciesPage />} />
                <Route path="/settings/payment-methods" element={<PaymentMethodsPage />} />
                <Route path="/settings/money-accounts" element={<MoneyAccountsPage />} />
                <Route path="/settings/couriers" element={<CouriersPage />} />
                <Route path="/settings/users" element={<UsersPage status={status} />} />
                <Route path="/settings/devices" element={<DevicesPage />} />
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
