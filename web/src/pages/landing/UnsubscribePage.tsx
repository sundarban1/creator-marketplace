import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api';

// Target of the unsubscribe link in promotional bulk emails. Asks for a click
// (POST) rather than unsubscribing on page load, so mail-security link
// scanners that pre-fetch URLs can't unsubscribe anyone. Service
// announcements are unaffected by this preference.
export function UnsubscribePage() {
  const [params] = useSearchParams();
  const u = params.get('u') ?? '';
  const t = params.get('t') ?? '';
  const c = params.get('c') === 'sms' ? 'sms' : 'email';
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'resubscribed' | 'error'>('idle');
  const [error, setError] = useState('');
  const what = c === 'sms' ? 'promotional SMS' : 'promotional emails';
  const valid = !!u && t.length >= 10;

  async function submit(resubscribe: boolean) {
    setState('busy');
    try {
      await api.communications.unsubscribe({ u, c, t, resubscribe });
      setState(resubscribe ? 'resubscribed' : 'done');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
      setState('error');
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f4f4f7] px-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-8 text-center shadow-sm">
        <img src="/logo.png" alt="Kolab" className="mx-auto mb-6 h-8 w-auto" />
        {!valid ? (
          <p className="text-gray-700">This unsubscribe link is incomplete. Please use the link from the email you received.</p>
        ) : state === 'done' ? (<>
          <h1 className="mb-2 text-xl font-semibold text-gray-900">You’re unsubscribed</h1>
          <p className="mb-6 text-sm text-gray-600">You won’t receive {what} from Kolab any more. We’ll still send essential account and service messages.</p>
          <button type="button" onClick={() => submit(true)} className="text-sm font-medium text-indigo-600 hover:underline">Unsubscribed by mistake? Resubscribe</button>
        </>) : state === 'resubscribed' ? (<>
          <h1 className="mb-2 text-xl font-semibold text-gray-900">Welcome back</h1>
          <p className="text-sm text-gray-600">You’ll receive {what} from Kolab again.</p>
        </>) : (<>
          <h1 className="mb-2 text-xl font-semibold text-gray-900">Unsubscribe from {what}?</h1>
          <p className="mb-6 text-sm text-gray-600">You’ll stop receiving offers and news. Essential account and service messages will still be sent.</p>
          <button type="button" disabled={state === 'busy'} onClick={() => submit(false)}
            className="w-full rounded-lg bg-indigo-600 py-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
            {state === 'busy' ? 'Working…' : 'Unsubscribe'}
          </button>
          {state === 'error' && <p className="mt-3 text-sm text-red-600">{error}</p>}
        </>)}
      </div>
    </main>
  );
}
