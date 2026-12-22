import { Suspense, lazy } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { DashboardLayout } from "./components/layout/DashboardLayout";
import { Toaster } from "sonner";
import { AuthProvider } from "./contexts/AuthContext";
import { PrivateRoute } from "./components/auth/PrivateRoute";
import { SuperAdminRoute } from "./components/auth/SuperAdminRoute";
import { ThemeProvider } from "next-themes";
import { AnalyticsInjector } from "./components/AnalyticsInjector";
import { DomainResolver } from "./components/DomainResolver";

// Páginas públicas (lazy-loaded para reduzir o bundle inicial do cardápio)
const Login = lazy(() => import("./pages/Login"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const Home = lazy(() => import("./pages/Home"));
const TrackOrder = lazy(() => import("./pages/TrackOrder"));
const NotFound = lazy(() => import("./pages/NotFound"));
const DriverTracker = lazy(() => import("./pages/tracker/DriverTracker"));

// Páginas de tenant (restaurante)
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Products = lazy(() => import("./pages/Products"));
const Orders = lazy(() => import("./pages/Orders"));
const WhatsAppInbox = lazy(() => import("./pages/WhatsAppInbox"));
const Deliveries = lazy(() => import("./pages/Deliveries"));
const Users = lazy(() => import("./pages/Users"));
const PDV = lazy(() => import("./pages/PDV"));
const Reports = lazy(() => import("./pages/Reports"));
const Customization = lazy(() => import("./pages/Customization"));
const Profile = lazy(() => import("./pages/settings/Profile"));
const TenantProfile = lazy(() => import("./pages/tenant/Profile"));
const TenantSettings = lazy(() => import("./pages/tenant/Settings"));
const MarketingSettings = lazy(() => import("./pages/settings/MarketingSettings"));
const Radar = lazy(() => import("./pages/radar/Radar"));

// Páginas de Super Admin
const SuperAdminLayout = lazy(() => import("./pages/superadmin/SuperAdminLayout"));
const SuperAdminDashboard = lazy(() => import("./pages/superadmin/SuperAdminDashboard"));
const SuperAdminRestaurants = lazy(() => import("./pages/superadmin/SuperAdminRestaurants"));
const SuperAdminBilling = lazy(() => import("./pages/superadmin/SuperAdminBilling"));
const SuperAdminTeam = lazy(() => import("./pages/superadmin/SuperAdminTeam"));
const SuperAdminMarketing = lazy(() => import("./pages/superadmin/SuperAdminMarketing"));
const SuperAdminIntegrations = lazy(() => import("./pages/superadmin/SuperAdminIntegrations"));
const SuperAdminPlans = lazy(() => import("./pages/superadmin/SuperAdminPlans"));
const SuperAdminLogs = lazy(() => import("./pages/superadmin/SuperAdminLogs"));

const PageLoader = () => (
  <div className="min-h-screen flex items-center justify-center">
    <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
  </div>
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60, // 1 minuto
      retry: 1,
    },
  },
});

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster richColors position="bottom-right" duration={4000} />
        <ThemeProvider attribute="class" defaultTheme="dark" enableSystem disableTransitionOnChange>
          <BrowserRouter>
            <AuthProvider>
              <AnalyticsInjector />
              <Suspense fallback={<PageLoader />}>
                <Routes>
              {/* ── Rotas Públicas ────────────────────────────── */}
              <Route path="/" element={<DomainResolver />} />
              <Route path="/login" element={<Login />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/r/:slug" element={<Home />} />
              <Route path="/track-order/:orderId" element={<TrackOrder />} />
              <Route path="/tracker/:tenantId/:driverId" element={<DriverTracker />} />

              {/* ── Rotas de Tenant (restaurante) ─────────────── */}
              <Route element={<PrivateRoute />}>
                <Route
                  element={<DashboardLayout />}
                >
                  <Route path="/dashboard" element={<Dashboard />} />
                  <Route path="/products" element={<Products />} />
                  <Route path="/orders" element={<Orders />} />
                  <Route path="/whatsapp" element={<WhatsAppInbox />} />
                  <Route path="/deliveries" element={<Deliveries />} />
                  <Route path="/settings" element={<TenantSettings />} />
                  <Route path="/users" element={<Users />} />
                  <Route path="/pdv" element={<PDV />} />
                  <Route path="/reports" element={<Reports />} />
                  <Route path="/customization" element={<Customization />} />
                  <Route path="/checkout" element={<Navigate to="/admin/profile?billing=renew" replace />} />
                  <Route path="/plans" element={<Navigate to="/admin/profile?tab=plans" replace />} />
                  <Route path="/profile" element={<Navigate to="/admin/profile" replace />} />
                  <Route path="/admin/profile" element={<TenantProfile />} />
                  <Route path="/admin/settings" element={<Navigate to="/settings" replace />} />
                  <Route path="/admin/marketing" element={<MarketingSettings />} />
                  <Route path="/admin/plans" element={<Navigate to="/admin/profile?tab=plans" replace />} />
                  <Route path="/admin/checkout" element={<Navigate to="/admin/profile?billing=renew" replace />} />
                  <Route path="/radar" element={<Radar />} />
                </Route>
              </Route>

              {/* ── Rotas de Super Admin ──────────────────────── */}
              <Route element={<SuperAdminRoute />}>
                <Route element={<SuperAdminLayout />}>
                  <Route path="/superadmin" element={<Navigate to="/superadmin/dashboard" replace />} />
                  <Route path="/superadmin/dashboard" element={<SuperAdminDashboard />} />
                  <Route path="/superadmin/restaurants" element={<SuperAdminRestaurants />} />
                  <Route path="/superadmin/plans" element={<SuperAdminPlans />} />
                  <Route path="/superadmin/billing" element={<SuperAdminBilling />} />
                  <Route path="/superadmin/team" element={<SuperAdminTeam />} />
                  <Route path="/superadmin/marketing" element={<SuperAdminMarketing />} />
                  <Route path="/superadmin/integrations" element={<SuperAdminIntegrations />} />
                  <Route path="/superadmin/logs" element={<SuperAdminLogs />} />
                  <Route path="/superadmin/profile" element={<Profile />} />
                </Route>
              </Route>

              {/* ── 404 ──────────────────────────────────────── */}
              <Route path="*" element={<NotFound />} />
              </Routes>
              </Suspense>
            </AuthProvider>
          </BrowserRouter>
        </ThemeProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;



