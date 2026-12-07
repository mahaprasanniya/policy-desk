import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { api, ApiError } from '../api';
import type { AuthUser, FeedbackItem } from '../types';

interface FeedbackViewProps {
  user: AuthUser;
}

export const FeedbackView: React.FC<FeedbackViewProps> = ({ user }) => {
  const [items, setItems] = useState<FeedbackItem[]>([]);
  const [filter, setFilter] = useState<'all' | 'open' | 'reviewed'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const isAdmin = user.role === 'admin';

  async function loadFeedback() {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listFeedback();
      setItems(res.feedback);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load feedback entries.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadFeedback();
  }, []);

  async function markReviewed(id: string) {
    setError(null);
    try {
      await api.reviewFeedback(id);
      await loadFeedback();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to mark feedback reviewed.');
    }
  }

  const visible = items.filter((item) => filter === 'all' || item.status === filter);

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            {isAdmin ? 'Answer Feedback Review Queue' : 'Your Submitted Answer Ratings'}
          </h2>
          <p className="text-xs text-slate-500">
            Ratings submitted from the Policy Assistant help improve policy coverage and clarity.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(['all', 'open', 'reviewed'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors cursor-pointer ${
                filter === tab
                  ? 'bg-white text-slate-900'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900" role="alert">
          <AlertCircle className="w-4 h-4 text-red-700 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
        {loading ? (
          <div className="p-6 text-sm text-slate-500">Loading feedback...</div>
        ) : visible.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No feedback entries found. Rate an AI response in Policy Assistant to log feedback.
          </div>
        ) : (
          visible.map((fb) => (
            <div key={fb.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className="font-semibold text-slate-900">{fb.user_name}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">Rating {fb.rating}/5</span>
                  <span aria-hidden="true">·</span>
                  <span className={fb.helpful ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                    {fb.helpful ? 'Helpful' : 'Needs Improvement'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">
                    {new Date(fb.created_at).toLocaleDateString()}
                  </span>
                </div>
                <p className="text-sm text-slate-800">
                  {fb.comment || 'No written comment provided.'}
                </p>
                {fb.cited_docs.length > 0 && (
                  <div className="text-xs text-slate-500">
                    Citations: {fb.cited_docs.join(' · ')}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-3 shrink-0">
                {fb.status === 'reviewed' ? (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Reviewed</span>
                  </span>
                ) : isAdmin ? (
                  <button
                    type="button"
                    onClick={() => markReviewed(fb.id)}
                    className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                  >
                    Mark Reviewed
                  </button>
                ) : (
                  <span className="text-xs font-medium text-slate-500">Pending review</span>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
