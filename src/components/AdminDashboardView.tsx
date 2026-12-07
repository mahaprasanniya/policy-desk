import React, { useEffect, useState } from 'react';
import { RefreshCw, AlertCircle, Activity } from 'lucide-react';
import { api, ApiError } from '../api';
import type { AdminDashboardData } from '../types';

export const AdminDashboardView: React.FC = () => {
  const [data, setData] = useState<AdminDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function loadDashboard() {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAdminDashboard();
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load admin telemetry.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDashboard();
  }, []);

  if (loading && !data) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">
        Loading organization metrics and audit logs...
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900" role="alert">
        <AlertCircle className="w-4 h-4 text-red-700 mt-0.5 shrink-0" />
        <span>{error}</span>
      </div>
    );
  }

  if (!data) return null;

  const { stats } = data;
  const budgetPct = Math.min(
    100,
    Math.round((stats.total_tokens / Math.max(1, data.monthly_token_budget)) * 100)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Organization Operations &amp; Health</h2>
          <p className="text-xs text-slate-500">
            Provider: {data.provider} ({data.model}) · Embeddings: {data.embedding_provider} ·
            Documents: {stats.active_documents} ({stats.indexed_chunks} chunks)
          </p>
        </div>

        <button
          type="button"
          onClick={loadDashboard}
          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Metrics</span>
        </button>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Active Users</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 font-mono-tabular">
            {stats.total_users}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Questions</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 font-mono-tabular">
            {stats.total_questions}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 font-mono-tabular">
            {stats.answered_questions} cited · {stats.blocked_queries} blocked
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Support Tickets</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 font-mono-tabular">
            {stats.total_tickets}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 font-mono-tabular">
            {stats.tickets_by_status.open ?? 0} open · {stats.tickets_by_status.resolved ?? 0} resolved
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">AI Latency</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 font-mono-tabular">
            {stats.avg_latency_ms} ms
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 font-mono-tabular">
            P95: {stats.p95_latency_ms} ms
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Tokens &amp; Cost</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 font-mono-tabular">
            {stats.total_tokens.toLocaleString()}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 font-mono-tabular">
            ${stats.estimated_cost_usd.toFixed(4)} · {budgetPct}% budget
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Service Health</div>
          <div className="mt-1 inline-flex items-center gap-1.5 text-base font-bold text-emerald-700">
            <Activity className="w-4 h-4" />
            <span>{data.health.database ? 'Healthy' : 'Degraded'}</span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            SQLite WAL connected
          </div>
        </div>
      </div>

      {/* Queue & Feedback Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="text-sm font-bold text-slate-900">Tickets by Support Queue</h3>
          <div className="mt-3 divide-y divide-slate-100">
            {Object.keys(stats.tickets_by_queue).length === 0 ? (
              <p className="text-xs text-slate-500 py-3">No tickets created yet.</p>
            ) : (
              Object.entries(stats.tickets_by_queue).map(([queue, count]) => (
                <div key={queue} className="py-2.5 flex items-center justify-between text-sm">
                  <span className="text-slate-700">{queue}</span>
                  <span className="font-mono-tabular font-semibold text-slate-900">{count}</span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="text-sm font-bold text-slate-900">Feedback &amp; Token Budget Summary</h3>
          <div className="mt-3 divide-y divide-slate-100 text-sm">
            <div className="py-2.5 flex items-center justify-between">
              <span className="text-slate-600">Submitted Feedback</span>
              <span className="font-mono-tabular font-semibold text-slate-900">
                {stats.feedback_total} ({stats.feedback_open} open)
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <span className="text-slate-600">Average Answer Rating</span>
              <span className="font-mono-tabular font-semibold text-slate-900">
                {stats.feedback_avg_rating} / 5.00
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <span className="text-slate-600">Monthly Token Budget</span>
              <span className="font-mono-tabular font-semibold text-slate-900">
                {stats.total_tokens.toLocaleString()} / {data.monthly_token_budget.toLocaleString()}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Audit Logs */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-sm font-bold text-slate-900">Recent Security &amp; Operations Audit Log</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-4">Timestamp</th>
                <th className="py-2.5 px-4">Actor</th>
                <th className="py-2.5 px-4">Action</th>
                <th className="py-2.5 px-4">Resource</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {data.audit_logs.map((entry) => (
                <tr key={entry.id}>
                  <td className="py-2.5 px-4 font-mono-tabular text-slate-500 whitespace-nowrap">
                    {new Date(entry.created_at).toLocaleString()}
                  </td>
                  <td className="py-2.5 px-4 text-slate-800 whitespace-nowrap">
                    {entry.actor_email}
                  </td>
                  <td className="py-2.5 px-4 font-mono-tabular text-slate-900 whitespace-nowrap">
                    {entry.action}
                  </td>
                  <td className="py-2.5 px-4 font-mono-tabular text-slate-500 whitespace-nowrap">
                    {entry.resource_type}:{entry.resource_id}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
