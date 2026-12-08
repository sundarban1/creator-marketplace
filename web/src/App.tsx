import { lazy, Suspense, type ComponentType } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Outlet } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { CategoriesProvider } from './context/CategoriesContext';
import { PlatformsProvider } from './context/PlatformsContext';
import { PaymentMethodsProvider } from './context/PaymentMethodsContext';
import { SuccessStoriesProvider } from './context/SuccessStoriesContext';
import { NotificationProvider } from './context/NotificationContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import { PublicWhatsAppButton } from './components/PublicWhatsAppButton';
import { RouteTitle } from './components/RouteTitle';
import { AnalyticsPageTypes } from './components/AnalyticsPageTypes';
import { RouteFallback } from './components/RouteFallback';
import { PrerenderRelease } from './components/PrerenderRelease';
import { marketplaceRoutes } from './app/AppRoutes';
import { withChunkRetry } from './lib/chunkRetry';

// The landing page is the LCP-critical, prerendered entry point — keep it in
// the main chunk so first paint never waits on a second network round trip.
import { LandingPage } from './pages/landing/LandingPage';

// Everything else is code-split. The public marketing/SEO pages are each
// prerendered to their own HTML, so lazy-loading means a visitor to one niche
// page only downloads that page's code, not all ~40 of them. The entire authed
// admin dashboard (TipTap editor, Recharts, Google Maps, Framer Motion) now
// splits out of the bundle that marketing visitors download.
//
// `named` unwraps a named export into the default shape React.lazy expects.
function named(
  loader: () => Promise<Record<string, unknown>>,
  key: string,
) {
  return lazy(() =>
    withChunkRetry(loader, key).then((m) => ({ default: m[key] as ComponentType<Record<string, unknown>> })),
  );
}

const PrivacyPage = named(() => import('./pages/landing/LegalDocPage'), 'PrivacyPage');
const TermsPage = named(() => import('./pages/landing/LegalDocPage'), 'TermsPage');
const CommunityGuidelinesPage = named(() => import('./pages/landing/LegalDocPage'), 'CommunityGuidelinesPage');
const SupportPage = named(() => import('./pages/landing/SupportPage'), 'SupportPage');
const AboutPage = named(() => import('./pages/landing/AboutPage'), 'AboutPage');
const NotFoundPage = named(() => import('./pages/landing/NotFoundPage'), 'NotFoundPage');
const OAuthCallbackPage = named(() => import('./app/oauth/OAuthCallbackPage'), 'OAuthCallbackPage');
const PaymentResultPage = named(() => import('./app/payments/PaymentResultPage'), 'PaymentResultPage');
const ImpersonationHandoffScreen = named(() => import('./app/auth/ImpersonationHandoffScreen'), 'ImpersonationHandoffScreen');
const CreatorMarketplaceNepalPage = named(() => import('./pages/landing/content/CreatorMarketplaceNepalPage'), 'CreatorMarketplaceNepalPage');
const ContentCreatorsPage = named(() => import('./pages/landing/content/ContentCreatorsPage'), 'ContentCreatorsPage');
const BrandsPage = named(() => import('./pages/landing/content/BrandsPage'), 'BrandsPage');
const TrustSafetyPage = named(() => import('./pages/landing/content/TrustSafetyPage'), 'TrustSafetyPage');
const ChildSafetyPage = named(() => import('./pages/landing/content/ChildSafetyPage'), 'ChildSafetyPage');
const InfluencerMarketingNepalPage = named(() => import('./pages/landing/content/InfluencerMarketingNepalPage'), 'InfluencerMarketingNepalPage');
const BrandCollaborationNepalPage = named(() => import('./pages/landing/content/BrandCollaborationNepalPage'), 'BrandCollaborationNepalPage');
const TikTokCreatorsPage = named(() => import('./pages/landing/content/TikTokCreatorsPage'), 'TikTokCreatorsPage');
const InstagramCreatorsPage = named(() => import('./pages/landing/content/InstagramCreatorsPage'), 'InstagramCreatorsPage');
const YouTubeCreatorsPage = named(() => import('./pages/landing/content/YouTubeCreatorsPage'), 'YouTubeCreatorsPage');
const FacebookCreatorsPage = named(() => import('./pages/landing/content/FacebookCreatorsPage'), 'FacebookCreatorsPage');
const InfluencersPage = named(() => import('./pages/landing/content/InfluencersPage'), 'InfluencersPage');
const FindCampaignsPage = named(() => import('./pages/landing/content/FindCampaignsPage'), 'FindCampaignsPage');
const PaidCollaborationsPage = named(() => import('./pages/landing/content/PaidCollaborationsPage'), 'PaidCollaborationsPage');
const UGCCreatorsPage = named(() => import('./pages/landing/content/UGCCreatorsPage'), 'UGCCreatorsPage');
const IndustriesHubPage = named(() => import('./pages/landing/content/IndustriesHubPage'), 'IndustriesHubPage');
const CitiesHubPage = named(() => import('./pages/landing/content/CitiesHubPage'), 'CitiesHubPage');
const NichePage = named(() => import('./pages/landing/content/niche/NichePage'), 'NichePage');
import { INDUSTRY_PAGES } from './pages/landing/content/niche/industries.data';
import { CITY_PAGES } from './pages/landing/content/niche/cities.data';
import { UploadPreviewHost } from './app/ui/UploadPreviewDialog';
import { ConfirmDialogHost } from './app/ui/ConfirmDialogHost';

const Login = named(() => import('./pages/Login'), 'Login');
const DashboardLayout = named(() => import('./layouts/DashboardLayout'), 'DashboardLayout');
const Dashboard = named(() => import('./pages/Dashboard'), 'Dashboard');
const Users = named(() => import('./pages/Users'), 'Users');
const Creators = named(() => import('./pages/Creators'), 'Creators');
const Businesses = named(() => import('./pages/Businesses'), 'Businesses');
const Campaigns = named(() => import('./pages/Campaigns'), 'Campaigns');
const Payments = named(() => import('./pages/Payments'), 'Payments');
const Proposals = named(() => import('./pages/Proposals'), 'Proposals');
const Referrals = named(() => import('./pages/Referrals'), 'Referrals');
const ModerationDashboard = named(() => import('./pages/moderation/ModerationDashboard'), 'ModerationDashboard');
const BulkMessagingPage = named(() => import('./pages/bulk-messaging/BulkMessagingPage'), 'BulkMessagingPage');
const BulkCampaignDetailPage = named(() => import('./pages/bulk-messaging/CampaignDetailPage'), 'BulkCampaignDetailPage');
const UnsubscribePage = named(() => import('./pages/landing/UnsubscribePage'), 'UnsubscribePage');
const ModerationReportDetail = named(() => import('./pages/moderation/ModerationReportDetail'), 'ModerationReportDetail');
const Settings = named(() => import('./pages/Settings'), 'Settings');
const ContactInfo = named(() => import('./pages/ContactInfo'), 'ContactInfo');
const RateLimits = named(() => import('./pages/RateLimits'), 'RateLimits');
const AuditLogs = named(() => import('./pages/AuditLogs'), 'AuditLogs');
const VerificationDashboard = named(() => import('./pages/VerificationDashboard'), 'VerificationDashboard');
const ActivityLogs = named(() => import('./pages/ActivityLogs'), 'ActivityLogs');
const HelpCenter = named(() => import('./pages/HelpCenter'), 'HelpCenter');
const FAQManager = named(() => import('./pages/FAQManager'), 'FAQManager');
const SupportInbox = named(() => import('./pages/SupportInbox'), 'SupportInbox');
const GetInTouch = named(() => import('./pages/GetInTouch'), 'GetInTouch');
const LegalEditor = named(() => import('./pages/LegalEditor'), 'LegalEditor');
const ContractTemplateEditor = named(() => import('./pages/ContractTemplateEditor'), 'ContractTemplateEditor');
const Conversations = named(() => import('./pages/Conversations'), 'Conversations');
const Notifications = named(() => import('./pages/Notifications'), 'Notifications');
const CampaignDetail = named(() => import('./pages/CampaignDetail'), 'CampaignDetail');
const UserAnalytics = named(() => import('./pages/UserAnalytics'), 'UserAnalytics');
const CategoriesPage = named(() => import('./pages/categories/CategoriesPage'), 'CategoriesPage');
const NewCategoryPage = named(() => import('./pages/categories/NewCategoryPage'), 'NewCategoryPage');
const EditCategoryPage = named(() => import('./pages/categories/EditCategoryPage'), 'EditCategoryPage');
const PlatformsPage = named(() => import('./pages/platforms/PlatformsPage'), 'PlatformsPage');
const NewPlatformPage = named(() => import('./pages/platforms/NewPlatformPage'), 'NewPlatformPage');
const EditPlatformPage = named(() => import('./pages/platforms/EditPlatformPage'), 'EditPlatformPage');
const SuccessStoriesPage = named(() => import('./pages/success-stories/SuccessStoriesPage'), 'SuccessStoriesPage');
const CommunityEventsAdminPage = named(() => import('./pages/community-events/CommunityEventsAdminPage'), 'CommunityEventsAdminPage');
const CommunityEventEditorPage = named(() => import('./pages/community-events/CommunityEventEditorPage'), 'CommunityEventEditorPage');
const NewSuccessStoryPage = named(() => import('./pages/success-stories/NewSuccessStoryPage'), 'NewSuccessStoryPage');
const EditSuccessStoryPage = named(() => import('./pages/success-stories/EditSuccessStoryPage'), 'EditSuccessStoryPage');
const PartnersPage = named(() => import('./pages/partners/PartnersPage'), 'PartnersPage');
const SiteModalPage = named(() => import('./pages/site-modal/SiteModalPage'), 'SiteModalPage');
const CreatorMeetups = named(() => import('./pages/CreatorMeetups'), 'CreatorMeetups');
const CreatorMeetupDetail = named(() => import('./pages/creator-meetups/CreatorMeetupDetail'), 'CreatorMeetupDetail');
const CompetitionsAdminPage = named(() => import('./pages/competitions/CompetitionsAdminPage'), 'CompetitionsAdminPage');
const CompetitionAdminDetail = named(() => import('./pages/competitions/CompetitionAdminDetail'), 'CompetitionAdminDetail');

// Admin-only data providers — mounted only inside the authenticated dashboard
// so public routes (landing page, login) never trigger admin-scoped API calls.
function AdminProviders() {
  return (
    <CategoriesProvider>
      <PlatformsProvider>
        <PaymentMethodsProvider>
          <SuccessStoriesProvider>
            <NotificationProvider>
              <Outlet />
            </NotificationProvider>
          </SuccessStoriesProvider>
        </PaymentMethodsProvider>
      </PlatformsProvider>
    </CategoriesProvider>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        {/* Confirm-before-upload preview for every image upload (app + admin). */}
        <UploadPreviewHost />
        {/* App-styled confirm/alert dialogs replacing window.confirm/alert (app + admin). */}
        <ConfirmDialogHost />
        {/* WhatsApp support bubble on every pre-login page (landing, auth, public marketplace). */}
        <PublicWhatsAppButton />
       <Suspense fallback={<RouteFallback />}>
        <PrerenderRelease />
        {/* Tab titles for app/admin/auth routes (public pages use <SEO>). */}
        <RouteTitle />
        {/* GA4 page_type_view for discovery/landing pages (lib/analytics.ts). */}
        <AnalyticsPageTypes />
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/community-guidelines" element={<CommunityGuidelinesPage />} />
          <Route path="/support" element={<SupportPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/trust-and-safety" element={<TrustSafetyPage />} />
          <Route path="/child-safety" element={<ChildSafetyPage />} />
          <Route path="/unsubscribe" element={<UnsubscribePage />} />
          <Route path="/creator-marketplace-nepal" element={<CreatorMarketplaceNepalPage />} />
          <Route path="/content-creators" element={<ContentCreatorsPage />} />
          <Route path="/brands" element={<BrandsPage />} />
          <Route path="/influencer-marketing-nepal" element={<InfluencerMarketingNepalPage />} />
          <Route path="/brand-collaboration-nepal" element={<BrandCollaborationNepalPage />} />
          <Route path="/tiktok-creators" element={<TikTokCreatorsPage />} />
          <Route path="/instagram-creators" element={<InstagramCreatorsPage />} />
          <Route path="/youtube-creators" element={<YouTubeCreatorsPage />} />
          <Route path="/facebook-creators" element={<FacebookCreatorsPage />} />
          <Route path="/influencers" element={<InfluencersPage />} />
          <Route path="/find-campaigns" element={<FindCampaignsPage />} />
          <Route path="/paid-collaborations-nepal" element={<PaidCollaborationsPage />} />
          <Route path="/ugc-creators-nepal" element={<UGCCreatorsPage />} />
          <Route path="/industries-nepal" element={<IndustriesHubPage />} />
          <Route path="/cities-nepal" element={<CitiesHubPage />} />
          {INDUSTRY_PAGES.map((cfg) => (
            <Route key={cfg.slug} path={`/${cfg.slug}`} element={<NichePage config={cfg} />} />
          ))}
          {CITY_PAGES.map((cfg) => (
            <Route key={cfg.slug} path={`/${cfg.slug}`} element={<NichePage config={cfg} />} />
          ))}
          {/* Transient popup page for OAuth providers that redirect through our
              backend (TikTok) — see lib/oauthPopup.ts. No auth/i18n needed. */}
          <Route path="/oauth/callback/:platform" element={<OAuthCallbackPage />} />
          {/* eSewa / connectIPS checkout lands here in its own tab and hands the
              result back to the paying tab — see app/lib/paymentHandoff.ts. */}
          <Route path="/payment-result" element={<PaymentResultPage />} />
          {/* Admin "Log in as" lands here in a new tab. Deliberately outside the
              marketplace providers so their session restore can't race the
              handoff into sessionStorage — see ImpersonationHandoffScreen. */}
          <Route path="/impersonate" element={<ImpersonationHandoffScreen />} />

          {/* The admin dashboard lives under /admin/* so the marketplace web
              app can own the clean top-level paths (/login, /creators, /events).
              Admin components/logic/permissions are unchanged — only the route
              paths and their internal links moved. */}
          <Route path="/admin" element={<Navigate to="/admin/dashboard" replace />} />
          <Route path="/admin/login" element={<Login />} />
          <Route element={<ProtectedRoute />}>
            <Route element={<AdminProviders />}>
              <Route element={<DashboardLayout />}>
                <Route path="/admin/dashboard" element={<Dashboard />} />
                <Route path="/admin/users" element={<Users />} />
                <Route path="/admin/creators" element={<Creators />} />
                <Route path="/admin/businesses" element={<Businesses />} />
                <Route path="/admin/campaigns" element={<Campaigns />} />
                <Route path="/admin/event-reviews" element={<Campaigns key="reviews" reviewQueue />} />
                <Route path="/admin/campaigns/:id" element={<CampaignDetail />} />
                <Route path="/admin/competitions" element={<CompetitionsAdminPage />} />
                <Route path="/admin/competitions/:id" element={<CompetitionAdminDetail />} />
                <Route path="/admin/creator-meetups" element={<CreatorMeetups />} />
                <Route path="/admin/creator-meetups/:meetupId" element={<CreatorMeetupDetail />} />
                <Route path="/admin/events" element={<CommunityEventsAdminPage />} />
                <Route path="/admin/events/new" element={<CommunityEventEditorPage />} />
                <Route path="/admin/events/:id/edit" element={<CommunityEventEditorPage key="edit" />} />
                <Route path="/admin/analytics/:userId" element={<UserAnalytics />} />
                <Route path="/admin/categories" element={<CategoriesPage />} />
                <Route path="/admin/categories/new" element={<NewCategoryPage />} />
                <Route path="/admin/categories/edit/:id" element={<EditCategoryPage />} />
                <Route path="/admin/platforms" element={<PlatformsPage />} />
                <Route path="/admin/platforms/new" element={<NewPlatformPage />} />
                <Route path="/admin/platforms/edit/:id" element={<EditPlatformPage />} />
                <Route path="/admin/success-stories" element={<SuccessStoriesPage />} />
                <Route path="/admin/success-stories/new" element={<NewSuccessStoryPage />} />
                <Route path="/admin/success-stories/edit/:id" element={<EditSuccessStoryPage />} />
                <Route path="/admin/partners" element={<PartnersPage />} />
                <Route path="/admin/payments" element={<Payments />} />
                <Route path="/admin/proposals" element={<Proposals />} />
                <Route path="/admin/referrals" element={<Referrals />} />
                <Route path="/admin/bulk-messaging" element={<BulkMessagingPage />} />
                <Route path="/admin/modal-message" element={<SiteModalPage />} />
                <Route path="/admin/bulk-messaging/campaigns/:id" element={<BulkCampaignDetailPage />} />
                <Route path="/admin/moderation" element={<ModerationDashboard />} />
                <Route path="/admin/moderation/reports/:id" element={<ModerationReportDetail />} />
                <Route path="/admin/reports" element={<Navigate to="/admin/moderation" replace />} />
                <Route path="/admin/help-center" element={<HelpCenter />} />
                <Route path="/admin/faqs" element={<FAQManager />} />
                <Route path="/admin/support-inbox" element={<SupportInbox />} />
                <Route path="/admin/get-in-touch" element={<GetInTouch />} />
                <Route path="/admin/legal"          element={<LegalEditor />} />
                <Route path="/admin/contracts"      element={<ContractTemplateEditor />} />
                <Route path="/admin/conversations" element={<Conversations />} />
                <Route path="/admin/notifications" element={<Notifications />} />
                <Route path="/admin/settings" element={<Settings />} />
                <Route path="/admin/contact-info" element={<ContactInfo />} />
                <Route path="/admin/rate-limits" element={<RateLimits />} />
                <Route path="/admin/audit-logs" element={<AuditLogs />} />
                <Route path="/admin/verification" element={<VerificationDashboard />} />
                <Route path="/admin/activity-logs" element={<ActivityLogs />} />
              </Route>
            </Route>
          </Route>

          {/* Marketplace web app — /login, /signup, /creator/*, /business/* */}
          {marketplaceRoutes()}

          <Route path="*" element={<NotFoundPage />} />
        </Routes>
       </Suspense>
      </AuthProvider>
    </BrowserRouter>
  );
}
