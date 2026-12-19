import { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Info, Plus } from 'lucide-react';
import { apiRequest } from '../api';
import type { User, WalletData } from '../types';

interface WalletViewProps {
  user: User | null;
  wallet: WalletData | null;
  loading: boolean;
  onWalletUpdated: () => Promise<void>;
  onOpenAuth: () => void;
}

const DEMO_PACKS = [
  { credits: 50, label: 'Starter Pack', note: 'Demo allocation' },
  { credits: 150, label: 'Festival Pack', note: 'Demo allocation' },
  { credits: 500, label: 'Collector Pack', note: 'Demo allocation' },
];

export function WalletView({
  user,
  wallet,
  loading,
  onWalletUpdated,
  onOpenAuth,
}: WalletViewProps) {
  const [customCredits, setCustomCredits] = useState('100');
  const [recharging, setRecharging] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [historyTab, setHistoryTab] = useState<'transactions' | 'purchases'>('transactions');

  if (!user) {
    return (
      <div className="p-6 rounded-2xl bg-[#161920] border border-white/10 text-center space-y-3 max-w-md mx-auto mt-4">
        <h1 className="font-display text-lg font-bold text-white">Wallet</h1>
        <p className="text-xs text-slate-400 leading-relaxed">
          Sign in to view your screenit credit balance, add demo credits, and inspect purchase records.
        </p>
        <button
          onClick={onOpenAuth}
          className="min-h-[44px] px-5 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs transition-colors"
        >
          Sign In or Register
        </button>
      </div>
    );
  }

  const handleRecharge = async (credits: number, label: string) => {
    setRecharging(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        balance: number;
        receipt: { referenceCode: string; creditsAdded: number; disclaimer: string };
      }>('/api/wallet/recharge', {
        method: 'POST',
        body: JSON.stringify({ credits, methodLabel: label }),
      });
      await onWalletUpdated();
      setFeedback({
        type: 'ok',
        text: `Added ${res.receipt.creditsAdded} demo credits (${res.receipt.referenceCode}). ${res.receipt.disclaimer}`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Recharge failed.',
      });
    } finally {
      setRecharging(false);
    }
  };

  return (
    <div className="space-y-5 pb-6">
      {/* Balance Card */}
      <section className="p-5 rounded-2xl bg-[#161920] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs text-slate-400">Available Balance · Demo Credit System</p>
          <p className="font-display text-3xl sm:text-4xl font-extrabold text-white mt-1 tabular-nums">
            {wallet?.balance ?? user.walletCredits}{' '}
            <span className="text-base font-semibold text-teal-400">Credits</span>
          </p>
        </div>

        <div className="flex items-start gap-2 max-w-xs text-[11px] text-slate-400 bg-[#0F1115] p-3 rounded-xl border border-white/5">
          <Info className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
          <span>
            Demo billing mode active. External payment providers (Stripe, Paystack) are not connected; no real charges are made.
          </span>
        </div>
      </section>

      {/* Recharge Section */}
      <section className="space-y-3">
        <h2 className="font-display text-base font-bold text-white">Recharge Demo Credits</h2>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {DEMO_PACKS.map((pack) => (
            <button
              key={pack.credits}
              disabled={recharging}
              onClick={() => handleRecharge(pack.credits, pack.label)}
              className="p-4 rounded-2xl bg-[#161920] hover:bg-[#1C2029] border border-white/10 hover:border-teal-500/40 text-left transition-colors flex items-center justify-between gap-2 disabled:opacity-50"
            >
              <div>
                <p className="font-display text-lg font-bold text-white tabular-nums">
                  +{pack.credits} Credits
                </p>
                <p className="text-xs text-slate-400 mt-0.5">
                  {pack.label} · {pack.note}
                </p>
              </div>
              <span className="min-h-[36px] min-w-[36px] rounded-xl bg-teal-500/15 text-teal-300 flex items-center justify-center shrink-0">
                <Plus className="w-4 h-4" />
              </span>
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const val = Number.parseInt(customCredits, 10);
            void handleRecharge(val, 'Custom Demo Top-up');
          }}
          className="flex items-center gap-2.5"
        >
          <input
            type="number"
            min={10}
            max={5000}
            value={customCredits}
            onChange={(e) => setCustomCredits(e.target.value)}
            aria-label="Custom credit amount"
            className="w-36 min-h-[44px] px-3 rounded-xl bg-[#161920] border border-white/10 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-teal-400"
          />
          <button
            type="submit"
            disabled={recharging}
            className="min-h-[44px] px-4 rounded-xl bg-teal-500 hover:bg-teal-400 disabled:opacity-60 text-slate-950 font-bold text-xs whitespace-nowrap transition-colors"
          >
            {recharging ? 'Processing Demo...' : 'Add Custom Demo Credits'}
          </button>
        </form>

        {feedback && (
          <div
            className={`p-3 rounded-xl text-xs border ${
              feedback.type === 'ok'
                ? 'bg-teal-500/10 border-teal-500/25 text-teal-200'
                : 'bg-rose-500/10 border-rose-500/25 text-rose-200'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </section>

      {/* History Tabs */}
      <section className="space-y-3">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#161920] border border-white/10 w-fit">
          <button
            onClick={() => setHistoryTab('transactions')}
            className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold transition-colors ${
              historyTab === 'transactions'
                ? 'bg-teal-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Transaction History
          </button>
          <button
            onClick={() => setHistoryTab('purchases')}
            className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold transition-colors ${
              historyTab === 'purchases'
                ? 'bg-teal-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Purchase History
          </button>
        </div>

        {loading ? (
          <p className="text-xs text-slate-400 py-4">Loading wallet ledger...</p>
        ) : historyTab === 'transactions' ? (
          <div className="rounded-2xl bg-[#161920] border border-white/10 divide-y divide-white/8">
            {!wallet || wallet.transactions.length === 0 ? (
              <p className="p-5 text-xs text-slate-400 text-center">No transactions recorded yet.</p>
            ) : (
              wallet.transactions.map((tx) => {
                const isCredit = tx.amount_credits >= 0;
                return (
                  <div key={tx.id} className="p-3.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                          isCredit ? 'bg-teal-500/15 text-teal-300' : 'bg-white/10 text-slate-200'
                        }`}
                      >
                        {isCredit ? (
                          <ArrowDownLeft className="w-4 h-4" />
                        ) : (
                          <ArrowUpRight className="w-4 h-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">{tx.description}</p>
                        <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                          {tx.reference_code} · {new Date(tx.created_at).toLocaleDateString()}
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p
                        className={`font-mono text-xs font-bold tabular-nums ${
                          isCredit ? 'text-teal-400' : 'text-slate-200'
                        }`}
                      >
                        {isCredit ? `+${tx.amount_credits}` : tx.amount_credits} cr
                      </p>
                      <p className="font-mono text-[10px] text-slate-500 tabular-nums">
                        Bal: {tx.balance_after}
                      </p>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <div className="rounded-2xl bg-[#161920] border border-white/10 divide-y divide-white/8">
            {!wallet || wallet.purchases.length === 0 ? (
              <p className="p-5 text-xs text-slate-400 text-center">No film purchases yet.</p>
            ) : (
              wallet.purchases.map((p) => (
                <div key={p.id} className="p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">{p.title}</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {p.genre} · Purchased {new Date(p.created_at).toLocaleDateString()}
                    </p>
                  </div>
                  <p className="font-mono text-xs font-bold text-slate-200 tabular-nums shrink-0">
                    -{p.credits_paid} cr
                  </p>
                </div>
              ))
            )}
          </div>
        )}
      </section>
    </div>
  );
}
