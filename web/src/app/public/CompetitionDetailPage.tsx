import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { ArrowLeft, Trophy } from 'lucide-react';
import { useT } from '../i18n';
import { useAppAuth } from '../auth/AppAuthContext';
import { useAsync } from '../lib/useAsync';
import { ApiError } from '../lib/apiClient';
import { SEO } from '../../lib/seo/SEO';
import { Button } from '../ui/Button';
import { Skeleton } from '../ui/Skeleton';
import { EmptyState } from '../ui/EmptyState';
import { fetchCompetition } from '../api/competitions';
import { CompetitionOverview } from '../competitions/CompetitionOverview';
import { paths } from '../routes';

/**
 * Public competition detail (/competitions/:slug) — what a signed-out visitor
 * reaches from the landing page's "Competitions" tab. Read-only overview; a
 * guest gets a sticky bottom bar asking them to log in to join (login returns
 * here, and a signed-in creator is forwarded to the in-app page where Join
 * and submissions live).
 */
export function CompetitionDetailPage() {
  const t = useT();
  const { user } = useAppAuth();
  const location = useLocation();
  const { id = '' } = useParams();
  const detail = useAsync((s) => fetchCompetition(id, s), [id]);

  if (user?.role === 'CREATOR' && detail.data) {
    return <Navigate to={`/creator/competitions/${detail.data.id}`} replace />;
  }

  if (detail.loading) {
    return (
      <div className="mx-auto max-w-6xl space-y-4 px-4 py-8 sm:px-6 lg:py-12">
        <Skeleton className="h-64 rounded-2xl" />
        <Skeleton className="h-40 rounded-2xl" />
      </div>
    );
  }

  if (detail.error || !detail.data) {
    const notFound = detail.error instanceof ApiError && detail.error.status === 404;
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
        <SEO title={t('comp.notFoundTitle')} description={t('comp.notFoundBody')} path={`/competitions/${id}`} noindex />
        <EmptyState
          variant={notFound ? 'not-found' : 'error'}
          title={t('comp.notFoundTitle')}
          description={t('comp.notFoundBody')}
          action={{ label: t('public.backToHome'), href: '/' }}
        />
      </div>
    );
  }

  const c = detail.data;
  const isGuest = !user;
  const showGuestBar = isGuest && c.status !== 'CANCELLED' && c.status !== 'COMPLETED';

  const headerAction = isGuest ? null : user?.role === 'BUSINESS' ? (
    <p className="max-w-xs text-[13px] text-ink-soft">{t('comp.businessCantJoin')}</p>
  ) : null;

  return (
    <div className={`mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:py-12 ${showGuestBar ? 'pb-36' : ''}`}>
      <SEO
        title={c.title}
        description={c.description.replace(/[#*_>`[\]()]/g, '').slice(0, 155)}
        path={`/competitions/${c.slug || c.id}`}
        image={c.coverImageUrl ?? undefined}
        type="article"
      />
      <div className="mb-4">
        <Link to="/" className="inline-flex items-center gap-1 text-[13px] font-medium text-ink-soft hover:text-ink">
          <ArrowLeft size={14} aria-hidden /> {t('public.backToHome')}
        </Link>
      </div>

      <CompetitionOverview c={c} headerAction={headerAction} currentStageId={c.currentStageId} />

      {showGuestBar && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 backdrop-blur supports-[backdrop-filter]:bg-surface/85">
          <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-orange/10 text-brand-orange">
                <Trophy size={18} aria-hidden />
              </span>
              <div>
                <p className="text-[15px] font-semibold text-ink">{t('comp.guestJoinTitle')}</p>
                <p className="text-[13px] text-ink-soft">{t('comp.guestJoinBody')}</p>
              </div>
            </div>
            <div className="flex shrink-0 gap-2">
              <Link to={paths.signup} className="flex-1 sm:flex-none">
                <Button variant="secondary" size="lg" fullWidth>{t('comp.guestJoinSignup')}</Button>
              </Link>
              {/* LoginScreen returns to `state.from` after sign-in; this page
                  then forwards a creator to the in-app competition page. */}
              <Link to={paths.login} state={{ from: { pathname: location.pathname, search: location.search } }} className="flex-1 sm:flex-none">
                <Button size="lg" fullWidth>{t('comp.guestJoinLogin')}</Button>
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
