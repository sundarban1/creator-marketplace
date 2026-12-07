import { useEffect, useMemo, useRef, useState } from 'react';
import { Briefcase, CheckSquare, Filter, MinusSquare, Search, Square, Star, Users, X } from 'lucide-react';
import { api, type BulkAudience, type BulkAudienceType, type BulkFilters, type BulkOptions, type BulkRecipientRow } from '../../lib/api';
import { Pagination } from '../../components/Pagination';
import { Pill, cardCls, describeFilters, errMessage, inputCls, selectCls } from './shared';

// Selection model (all evaluated on the server; the browser only ever holds
// one page of users):
//   segments        "Select all N matching" — every page, by filter
//   includeUserIds  rows ticked individually
//   excludeUserIds  rows un-ticked out of a segment
// Changing the browse filters never touches the selection.

const PAGE_SIZE = 25;
type BrowseType = BulkAudienceType | 'ALL';

export function RecipientPicker({ audience, onChange, options, selectedCount, countLoading }: {
  audience: BulkAudience;
  onChange: (a: BulkAudience) => void;
  options: BulkOptions | null;
  selectedCount: { total: number; creators: number; businesses: number } | null;
  countLoading: boolean;
}) {
  const [type, setType] = useState<BrowseType>('ALL');
  const [filters, setFilters] = useState<BulkFilters>({ accountStatus: 'ACTIVE' });
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [showFilters, setShowFilters] = useState(false);
  const [rows, setRows] = useState<BulkRecipientRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const effective = useMemo(() => ({ ...filters, ...(q.trim() ? { q: q.trim() } : {}) }), [filters, q]);
  // Only segments change which rows show as "covered", so only they refetch.
  const segmentsKey = JSON.stringify(audience.segments);
  const reqSeq = useRef(0);

  useEffect(() => {
    const seq = ++reqSeq.current;
    setLoading(true);
    const t = setTimeout(() => {
      api.admin.bulkMessaging.searchRecipients({ type, filters: effective, page, limit: PAGE_SIZE, audience: { ...audience, includeUserIds: [], excludeUserIds: [] } })
        .then((r) => { if (seq === reqSeq.current) { setRows(r.data.items); setTotal(r.data.pagination.total); setError(null); } })
        .catch((e) => { if (seq === reqSeq.current) setError(errMessage(e)); })
        .finally(() => { if (seq === reqSeq.current) setLoading(false); });
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, effective, page, segmentsKey]);

  const include = useMemo(() => new Set(audience.includeUserIds), [audience.includeUserIds]);
  const exclude = useMemo(() => new Set(audience.excludeUserIds), [audience.excludeUserIds]);
  const isChecked = (r: BulkRecipientRow) => include.has(r.id) || (r.inSegment && !exclude.has(r.id));

  function toggle(r: BulkRecipientRow, on: boolean, a: BulkAudience = audience): BulkAudience {
    const inc = new Set(a.includeUserIds), exc = new Set(a.excludeUserIds);
    if (on) { exc.delete(r.id); if (!r.inSegment) inc.add(r.id); }
    else { inc.delete(r.id); if (r.inSegment) exc.add(r.id); }
    return { ...a, includeUserIds: [...inc], excludeUserIds: [...exc] };
  }

  const pageAllChecked = rows.length > 0 && rows.every(isChecked);
  const pageSomeChecked = rows.some(isChecked);
  function togglePage() {
    let next = audience;
    for (const r of rows) next = toggle(r, !pageAllChecked, next);
    onChange(next);
  }

  function addSegments(types: BulkAudienceType[], f: BulkFilters) {
    const segs = [...audience.segments];
    for (const t of types) {
      if (!segs.some((s) => s.type === t && JSON.stringify(s.filters) === JSON.stringify(f))) segs.push({ type: t, filters: f });
    }
    onChange({ ...audience, segments: segs });
  }
  const selectAllMatching = () => addSegments(type === 'ALL' ? ['CREATOR', 'BUSINESS'] : [type], effective);

  const setF = <K extends keyof BulkFilters>(k: K, v: BulkFilters[K] | '') => {
    setFilters((f) => { const n = { ...f }; if (v === '' || v === undefined) delete n[k]; else n[k] = v as BulkFilters[K]; return n; });
    setPage(1);
  };
  const activeFilterCount = Object.keys(filters).filter((k) => k !== 'accountStatus').length + (filters.accountStatus !== 'ACTIVE' ? 1 : 0);
  const categories = type === 'CREATOR' ? options?.creatorCategories : type === 'BUSINESS' ? options?.businessCategories
    : [...new Set([...(options?.creatorCategories ?? []), ...(options?.businessCategories ?? [])])].sort();

  return (
    <div className="space-y-4">
      {/* Quick audiences */}
      <div className="flex flex-wrap gap-2">
        <QuickButton icon={Star} label="All creators" onClick={() => addSegments(['CREATOR'], { accountStatus: 'ACTIVE' })} />
        <QuickButton icon={Briefcase} label="All businesses" onClick={() => addSegments(['BUSINESS'], { accountStatus: 'ACTIVE' })} />
        <QuickButton icon={Users} label="Everyone (creators + businesses)" onClick={() => addSegments(['CREATOR', 'BUSINESS'], { accountStatus: 'ACTIVE' })} />
      </div>

      {/* Selection summary */}
      <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <p className="text-sm text-gray-800">
            <b className="text-lg tabular-nums">{selectedCount ? selectedCount.total.toLocaleString() : '—'}</b> selected
            {countLoading && <span className="ml-1 text-xs text-gray-400">updating…</span>}
            {selectedCount && selectedCount.total > 0 && (
              <span className="ml-2 text-xs text-gray-500">{selectedCount.creators.toLocaleString()} creators · {selectedCount.businesses.toLocaleString()} businesses</span>
            )}
          </p>
          <span className="text-xs text-gray-500">Eligibility (valid contacts, opt-outs, suspensions) is checked in step 4.</span>
          {(audience.segments.length > 0 || audience.includeUserIds.length > 0 || audience.excludeUserIds.length > 0) && (
            <button type="button" onClick={() => onChange({ segments: [], includeUserIds: [], excludeUserIds: [] })} className="ml-auto text-xs font-medium text-red-600 hover:underline">Clear selection</button>
          )}
        </div>
        {(audience.segments.length > 0 || audience.includeUserIds.length > 0 || audience.excludeUserIds.length > 0) && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {audience.segments.map((s, i) => (
              <span key={i} className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-white px-2.5 py-1 text-xs text-indigo-800">
                <b>All {s.type === 'CREATOR' ? 'creators' : 'businesses'}</b> · {describeFilters(s.filters)}
                <button type="button" aria-label="Remove" onClick={() => onChange({ ...audience, segments: audience.segments.filter((_, j) => j !== i) })} className="ml-0.5 text-indigo-400 hover:text-indigo-700"><X size={12} /></button>
              </span>
            ))}
            {audience.includeUserIds.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white px-2.5 py-1 text-xs text-gray-700">
                +{audience.includeUserIds.length} picked individually
                <button type="button" aria-label="Clear individual picks" onClick={() => onChange({ ...audience, includeUserIds: [] })} className="text-gray-400 hover:text-gray-700"><X size={12} /></button>
              </span>
            )}
            {audience.excludeUserIds.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white px-2.5 py-1 text-xs text-gray-700">
                −{audience.excludeUserIds.length} removed
                <button type="button" aria-label="Clear removals" onClick={() => onChange({ ...audience, excludeUserIds: [] })} className="text-gray-400 hover:text-gray-700"><X size={12} /></button>
              </span>
            )}
          </div>
        )}
      </div>

      {/* Browse */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg bg-gray-100 p-0.5">
          {(['ALL', 'CREATOR', 'BUSINESS'] as const).map((t) => (
            <button key={t} type="button" onClick={() => { setType(t); setPage(1); setFilters((f) => ({ accountStatus: f.accountStatus })); }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium ${type === t ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}>
              {t === 'ALL' ? 'All' : t === 'CREATOR' ? 'Creators' : 'Businesses'}
            </button>
          ))}
        </div>
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Name, email, phone or user ID"
            className={`${inputCls} w-72 max-w-full pl-8 text-xs`} aria-label="Search recipients" />
        </div>
        <select className={selectCls} value={filters.accountStatus ?? 'ACTIVE'} onChange={(e) => setF('accountStatus', e.target.value as BulkFilters['accountStatus'])} aria-label="Account status">
          <option value="ACTIVE">Active accounts</option>
          <option value="SUSPENDED">Suspended</option>
          <option value="DEACTIVATED">Deactivated</option>
          <option value="ALL">Any status</option>
        </select>
        <button type="button" onClick={() => setShowFilters((v) => !v)}
          className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium ${showFilters || activeFilterCount ? 'border-indigo-200 bg-indigo-50 text-indigo-700' : 'border-gray-200 bg-white text-gray-600'}`}>
          <Filter size={13} /> Filters{activeFilterCount ? ` (${activeFilterCount})` : ''}
        </button>
        {activeFilterCount > 0 && (
          <button type="button" onClick={() => { setFilters({ accountStatus: 'ACTIVE' }); setPage(1); }} className="text-xs text-gray-500 hover:text-gray-800 hover:underline">Clear filters</button>
        )}
      </div>

      {showFilters && (
        <div className="grid grid-cols-2 gap-2 rounded-xl border border-gray-200 bg-gray-50/60 p-3 sm:grid-cols-3 lg:grid-cols-4">
          <FilterSelect label="Province" value={filters.province} options={options?.provinces} onChange={(v) => setF('province', v)} />
          <FilterSelect label="District" value={filters.district} options={options?.districts} onChange={(v) => setF('district', v)} />
          <FilterSelect label="City" value={filters.city} options={options?.cities} onChange={(v) => setF('city', v)} />
          <FilterSelect label={type === 'BUSINESS' ? 'Industry' : 'Category'} value={filters.categories?.[0]} options={categories} onChange={(v) => setF('categories', v ? [v] : '')} />
          <YesNo label="Verified profile" value={filters.verified} onChange={(v) => setF('verified', v)} />
          <YesNo label="Onboarding complete" value={filters.onboarded} onChange={(v) => setF('onboarded', v)} />
          <YesNo label="Has verified email" value={filters.hasEmail} onChange={(v) => setF('hasEmail', v)} />
          <YesNo label="Has verified phone" value={filters.hasPhone} onChange={(v) => setF('hasPhone', v)} />
          <label className="text-[11px] font-medium text-gray-500">Joined from
            <input type="date" className={`${selectCls} mt-1 w-full`} value={filters.createdFrom ?? ''} onChange={(e) => setF('createdFrom', e.target.value)} />
          </label>
          <label className="text-[11px] font-medium text-gray-500">Joined until
            <input type="date" className={`${selectCls} mt-1 w-full`} value={filters.createdTo?.slice(0, 10) ?? ''} onChange={(e) => setF('createdTo', e.target.value ? `${e.target.value}T23:59:59` : '')} />
          </label>
          {type === 'CREATOR' && (
            <FilterSelect label="Creator type" value={filters.providerType} options={['INDIVIDUAL', 'TEAM', 'AGENCY']} onChange={(v) => setF('providerType', v as BulkFilters['providerType'])} />
          )}
          {type === 'BUSINESS' && (<>
            <FilterSelect label="Organization type" value={filters.organizationType} options={options?.organizationTypes} onChange={(v) => setF('organizationType', v)} />
            <FilterSelect label="Representing" value={filters.representingType} options={['ORGANIZATION', 'INDIVIDUAL']} onChange={(v) => setF('representingType', v as BulkFilters['representingType'])} />
            <YesNo label="Visible in marketplace" value={filters.marketplaceVisible} onChange={(v) => setF('marketplaceVisible', v)} />
          </>)}
          {type === 'ALL' && <p className="col-span-full text-[11px] text-gray-400">Pick Creators or Businesses for type-specific filters (creator type, organization type…).</p>}
        </div>
      )}

      {pageAllChecked && total > rows.length && (
        <div className="rounded-lg bg-indigo-50 px-3 py-2 text-xs text-indigo-900">
          All {rows.length} on this page are selected.{' '}
          <button type="button" onClick={selectAllMatching} className="font-semibold underline">Select all {total.toLocaleString()} matching results</button>
        </div>
      )}

      {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      <div className={`${cardCls} overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-4 py-2.5">
          <p className="text-xs text-gray-500"><b className="text-gray-800">{total.toLocaleString()}</b> matching</p>
          <div className="flex gap-2">
            <button type="button" onClick={togglePage} disabled={!rows.length} className="rounded-lg bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-200 disabled:opacity-40">
              {pageAllChecked ? 'Unselect this page' : 'Select this page'}
            </button>
            <button type="button" onClick={selectAllMatching} disabled={!total} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40">
              Select all {total.toLocaleString()} matching
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-[11px] uppercase tracking-wider text-gray-500">
              <tr>
                <th className="w-10 px-4 py-2.5 text-left">
                  <button type="button" onClick={togglePage} aria-label="Select this page" className="text-gray-500 hover:text-indigo-600">
                    {pageAllChecked ? <CheckSquare size={16} /> : pageSomeChecked ? <MinusSquare size={16} /> : <Square size={16} />}
                  </button>
                </th>
                <th className="px-3 py-2.5 text-left font-semibold">Name</th>
                <th className="px-3 py-2.5 text-left font-semibold">Type</th>
                <th className="px-3 py-2.5 text-left font-semibold">Email</th>
                <th className="px-3 py-2.5 text-left font-semibold">Phone</th>
                <th className="px-3 py-2.5 text-left font-semibold">Location</th>
                <th className="px-3 py-2.5 text-left font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading && !rows.length ? Array.from({ length: 6 }).map((_, i) => (
                <tr key={i}><td colSpan={7} className="px-4 py-3"><div className="h-5 animate-pulse rounded bg-gray-100" /></td></tr>
              )) : rows.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-12 text-center text-gray-400">No creators or businesses match these filters.</td></tr>
              ) : rows.map((r) => {
                const checked = isChecked(r);
                return (
                  <tr key={r.id} onClick={() => onChange(toggle(r, !checked))} className={`cursor-pointer ${checked ? 'bg-indigo-50/40' : 'hover:bg-gray-50'} ${loading ? 'opacity-60' : ''}`}>
                    <td className="px-4 py-2.5"><input type="checkbox" readOnly checked={checked} aria-label={`Select ${r.name ?? r.email ?? r.id}`} className="h-4 w-4 accent-indigo-600" /></td>
                    <td className="px-3 py-2.5"><div className="font-medium text-gray-900">{r.name ?? <span className="text-gray-400">Unnamed</span>}</div>{r.inSegment && !exclude.has(r.id) && <div className="text-[10px] text-indigo-500">in a selected group</div>}</td>
                    <td className="px-3 py-2.5"><Pill cls={r.type === 'CREATOR' ? 'bg-violet-50 text-violet-700' : 'bg-teal-50 text-teal-700'}>{r.type === 'CREATOR' ? 'Creator' : 'Business'}</Pill></td>
                    <td className="px-3 py-2.5 text-xs text-gray-600">
                      {r.email ?? <span className="text-gray-400">—</span>}
                      {r.email && !r.emailVerified && <span className="ml-1 text-[10px] text-amber-600">unverified</span>}
                      {!r.marketingEmailsEnabled && <span className="ml-1 text-[10px] text-gray-400">opted out</span>}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-gray-600 whitespace-nowrap">
                      {r.phone ?? <span className="text-gray-400">—</span>}
                      {r.phone && !r.phoneVerified && <span className="ml-1 text-[10px] text-amber-600">unverified</span>}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-gray-500">{r.location ?? '—'}</td>
                    <td className="px-3 py-2.5"><Pill cls={r.status === 'ACTIVE' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}>{r.status.toLowerCase()}</Pill></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <Pagination page={page} totalPages={Math.max(1, Math.ceil(total / PAGE_SIZE))} total={total} limit={PAGE_SIZE} onChange={setPage} />
    </div>
  );
}

function QuickButton({ icon: Icon, label, onClick }: { icon: React.ElementType; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:border-indigo-300 hover:text-indigo-700">
      <Icon size={14} /> {label}
    </button>
  );
}

function FilterSelect({ label, value, options, onChange }: { label: string; value?: string; options?: string[]; onChange: (v: string) => void }) {
  return (
    <label className="text-[11px] font-medium text-gray-500">{label}
      <select className={`${selectCls} mt-1 w-full`} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">Any</option>
        {(options ?? []).map((o) => <option key={o} value={o}>{o.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</option>)}
      </select>
    </label>
  );
}

function YesNo({ label, value, onChange }: { label: string; value?: 'yes' | 'no'; onChange: (v: 'yes' | 'no' | '') => void }) {
  return (
    <label className="text-[11px] font-medium text-gray-500">{label}
      <select className={`${selectCls} mt-1 w-full`} value={value ?? ''} onChange={(e) => onChange(e.target.value as 'yes' | 'no' | '')}>
        <option value="">Any</option><option value="yes">Yes</option><option value="no">No</option>
      </select>
    </label>
  );
}
