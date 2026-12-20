'use client'
import { lazy, Suspense } from 'react'
import { appPaymentReturnHref } from '../../lib/android-payment-link'
import { Route, Routes, useParams } from 'react-router-dom'
import { ROUTE_PATHS } from '../../lib/routes'

const CustomDoorsPage = lazy(() => import('../../views/CustomDoorsPage').then(module => ({ default: module.CustomDoorsPage })))
const AccountCustomDoorsPage = lazy(() => import('../../views/AccountCustomDoorsPage').then(module => ({ default: module.AccountCustomDoorsPage })))
const SearchPage = lazy(() => import('../../views/SearchPage').then(module => ({ default: module.SearchPage })))
const BestsellersPage = lazy(() => import('../../views/BestsellersPage').then(module => ({ default: module.BestsellersPage })))
const WishlistPage = lazy(() => import('../../views/WishlistPage').then(module => ({ default: module.WishlistPage })))
const CartPage = lazy(() => import('../../views/CartPage').then(module => ({ default: module.CartPage })))
const CheckoutPage = lazy(() => import('../../views/CheckoutPage').then(module => ({ default: module.CheckoutPage })))
const PaymentPage = lazy(() => import('../../views/PaymentPage').then(module => ({ default: module.PaymentPage })))
const PaymentReturnPage = lazy(() => import('../../views/PaymentReturnPage').then(module => ({ default: module.PaymentReturnPage })))
const ProjectListsPage = lazy(() => import('../../views/ProjectListsPage').then(module => ({ default: module.ProjectListsPage })))
const TradeAccountPage = lazy(() => import('../../views/TradeAccountPage').then(module => ({ default: module.TradeAccountPage })))
const AccountCreditPage = lazy(() => import('../../views/AccountCreditPage').then(module => ({ default: module.AccountCreditPage })))
const AccountInvoicesPage = lazy(() => import('../../views/AccountInvoicesPage').then(module => ({ default: module.AccountInvoicesPage })))
const AccountPage = lazy(() => import('../../views/AccountPage').then(module => ({ default: module.AccountPage })))
const AccountAddressesPage = lazy(() => import('../../views/AccountAddressesPage').then(module => ({ default: module.AccountAddressesPage })))
const AccountSecurityPage = lazy(() => import('../../views/AccountSecurityPage').then(module => ({ default: module.AccountSecurityPage })))
const NotificationsPage = lazy(() => import('../../views/NotificationsPage').then(module => ({ default: module.NotificationsPage })))
const OrdersPage = lazy(() => import('../../views/OrdersPage').then(module => ({ default: module.OrdersPage })))
const OrderDetailPage = lazy(() => import('../../views/OrderDetailPage').then(module => ({ default: module.OrderDetailPage })))
const PrivacyPage = lazy(() => import('../../views/PrivacyPage').then(module => ({ default: module.PrivacyPage })))
const TermsPage = lazy(() => import('../../views/TermsPage').then(module => ({ default: module.TermsPage })))
const NotFoundPage = lazy(() => import('../../views/NotFoundPage').then(module => ({ default: module.NotFoundPage })))

function DoorDetail({ enabled }: { enabled: boolean }) {
  const { id } = useParams()
  const href = enabled ? appPaymentReturnHref(id) : null
  return <>
    {href && <a className="block py-4 text-center font-bold underline" href={href} referrerPolicy="no-referrer">بازگشت به اپ و بررسی سفارش درب</a>}
    <Suspense fallback={<p role="status">در حال بارگذاری…</p>}><AccountCustomDoorsPage /></Suspense>
  </>
}

export default function PrivateRoutes({ androidReturnEnabled = false }: Readonly<{ androidReturnEnabled?: boolean }>) {
 return <Suspense fallback={<p role="status" className="p-8 text-center">در حال بارگذاری…</p>}><Routes>
                      <Route path={ROUTE_PATHS.customDoors} element={<CustomDoorsPage />} />
                      <Route path={ROUTE_PATHS.myCustomDoors} element={<AccountCustomDoorsPage />} />
                      <Route path={ROUTE_PATHS.customDoorOrder} element={<DoorDetail enabled={androidReturnEnabled} />} />
                      <Route path={ROUTE_PATHS.search} element={<SearchPage />} />
                      <Route path={ROUTE_PATHS.bestsellers} element={<BestsellersPage />} />
                      <Route path={ROUTE_PATHS.wishlist} element={<WishlistPage />} />
                      <Route path={ROUTE_PATHS.cart} element={<CartPage />} />
                      <Route path={ROUTE_PATHS.checkout} element={<CheckoutPage />} />
                      <Route path={ROUTE_PATHS.payment} element={<PaymentPage />} />
                      <Route path={ROUTE_PATHS.paymentResult} element={<PaymentPage returnMode androidReturnEnabled={androidReturnEnabled} />} />
                      <Route path={ROUTE_PATHS.paymentReturn} element={<PaymentReturnPage />} />
                      <Route path={ROUTE_PATHS.credit} element={<AccountCreditPage />} />
                      <Route path={ROUTE_PATHS.invoices} element={<AccountInvoicesPage />} />
                      <Route path={ROUTE_PATHS.invoice} element={<AccountInvoicesPage />} />
                      <Route path={ROUTE_PATHS.projects} element={<ProjectListsPage />} />
                      <Route path={ROUTE_PATHS.trade} element={<TradeAccountPage />} />
                      <Route path={ROUTE_PATHS.account} element={<AccountPage />} />
                      <Route path={ROUTE_PATHS.addresses} element={<AccountAddressesPage />} />
                      <Route path={ROUTE_PATHS.sessions} element={<AccountSecurityPage />} />
                      <Route path={ROUTE_PATHS.notifications} element={<NotificationsPage />} />
                      <Route path={ROUTE_PATHS.orders} element={<OrdersPage />} />
                      <Route path={ROUTE_PATHS.order} element={<OrderDetailPage />} />
                      <Route path={ROUTE_PATHS.privacy} element={<PrivacyPage />} />
                      <Route path={ROUTE_PATHS.terms} element={<TermsPage />} />
<Route path="*" element={<NotFoundPage />} /></Routes></Suspense>
}
