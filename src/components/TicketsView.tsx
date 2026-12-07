import React, { useEffect, useMemo, useState } from 'react';
import { Plus, AlertCircle, CheckCircle2, X } from 'lucide-react';
import { api, ApiError } from '../api';
import type { AuthUser, SupportTicket, TicketDraft } from '../types';

interface TicketsViewProps {
  user: AuthUser;
}

const QUEUES = [
  'All',
  'IT Support',
  'HR & People',
  'Finance & Payroll',
  'Security & Compliance',
  'Facilities',
];

const STATUSES: Array<{ value: string; label: string }> = [
  { value: 'All', label: 'All Statuses' },
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'waiting', label: 'Waiting on Employee' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'closed', label: 'Closed' },
];

export const TicketsView: React.FC<TicketsViewProps> = ({ user }) => {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const [queueFilter, setQueueFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');

  // Two-step ticket draft & approval flow
  const [composerOpen, setComposerOpen] = useState(false);
  const [rawTitle, setRawTitle] = useState('');
  const [rawDesc, setRawDesc] = useState('');
  const [draft, setDraft] = useState<TicketDraft | null>(null);
  const [confirmDup, setConfirmDup] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Agent/Admin update state
  const [editingTicket, setEditingTicket] = useState<SupportTicket | null>(null);

  const canManage = user.role === 'agent' || user.role === 'admin';

  async function loadTickets() {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listTickets();
      setTickets(res.tickets);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load tickets.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadTickets();
  }, []);

  const filtered = useMemo(() => {
    return tickets.filter((t) => {
      const matchQ = queueFilter === 'All' || t.queue === queueFilter;
      const matchS = statusFilter === 'All' || t.status === statusFilter;
      return matchQ && matchS;
    });
  }, [tickets, queueFilter, statusFilter]);

  async function handleGenerateDraft(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.draftTicket(rawTitle, rawDesc);
      setDraft(res.draft);
      setConfirmDup(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to draft ticket.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleApproveTicket(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.createTicket({
        title: draft.title,
        description: draft.description,
        queue: draft.queue,
        priority: draft.priority,
        approved: true,
        confirm_duplicate: confirmDup,
      });
      setBanner(`Ticket ${res.ticket.id} approved and routed to ${res.ticket.queue}.`);
      setComposerOpen(false);
      setDraft(null);
      setRawTitle('');
      setRawDesc('');
      await loadTickets();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setDraft((prev) => (prev ? { ...prev, duplicate_warning: err.message } : null));
      } else {
        setError(err instanceof ApiError ? err.message : 'Unable to submit ticket.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpdateTicket(e: React.FormEvent) {
    e.preventDefault();
    if (!editingTicket) return;
    setError(null);
    setBanner(null);
    try {
      const res = await api.updateTicket(editingTicket.id, {
        status: editingTicket.status,
        queue: editingTicket.queue,
        priority: editingTicket.priority,
        assigned_to: editingTicket.assigned_to,
        resolution_note: editingTicket.resolution_note,
      });
      setBanner(`Updated ticket ${res.ticket.id} (${res.ticket.status.replace('_', ' ')}).`);
      setEditingTicket(null);
      await loadTickets();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update ticket.');
    }
  }

  function statusColorClass(status: SupportTicket['status']): string {
    if (status === 'resolved' || status === 'closed') return 'text-emerald-700';
    if (status === 'in_progress' || status === 'waiting') return 'text-amber-700';
    return 'text-blue-700';
  }

  return (
    <div className="space-y-5">
      {/* Controls Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Filter by support queue"
            value={queueFilter}
            onChange={(e) => setQueueFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
          >
            {QUEUES.map((q) => (
              <option key={q} value={q}>
                {q === 'All' ? 'All Queues' : q}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by ticket status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
          >
            {STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => {
            setComposerOpen(true);
            setDraft(null);
          }}
          className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C68] px-4 py-2 text-xs font-medium text-white hover:bg-[#0B3B52] cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Draft New Ticket</span>
        </button>
      </div>

      {banner && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>{banner}</span>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900" role="alert">
          <AlertCircle className="w-4 h-4 text-red-700 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Composer */}
      {composerOpen && (
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900">
              {draft ? 'Step 2: Approve & Submit Ticket' : 'Step 1: Describe Issue for Triage'}
            </h3>
            <button
              type="button"
              onClick={() => {
                setComposerOpen(false);
                setDraft(null);
              }}
              aria-label="Close ticket composer"
              className="p-1 rounded-md text-slate-500 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {!draft ? (
            <form onSubmit={handleGenerateDraft} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700">Summary Title</label>
                <input
                  type="text"
                  required
                  value={rawTitle}
                  onChange={(e) => setRawTitle(e.target.value)}
                  placeholder="e.g., Meal receipt rejected for client travel"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Details</label>
                <textarea
                  rows={3}
                  required
                  value={rawDesc}
                  onChange={(e) => setRawDesc(e.target.value)}
                  placeholder="Provide context so PolicyDesk can route to the right queue and check for duplicates."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[40px] rounded-lg bg-[#0F4C68] px-4 py-2 text-xs font-medium text-white hover:bg-[#0B3B52] disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? 'Triaging...' : 'Generate Ticket Draft'}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleApproveTicket} className="mt-4 space-y-4">
              {draft.duplicate_warning && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-2">
                  <div className="font-semibold">{draft.duplicate_warning}</div>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmDup}
                      onChange={(e) => setConfirmDup(e.target.checked)}
                    />
                    <span>Submit anyway as a separate ticket</span>
                  </label>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Support Queue</label>
                  <select
                    value={draft.queue}
                    onChange={(e) => setDraft({ ...draft, queue: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {QUEUES.filter((q) => q !== 'All').map((q) => (
                      <option key={q} value={q}>
                        {q}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Priority</label>
                  <select
                    value={draft.priority}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        priority: e.target.value as TicketDraft['priority'],
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">Title</label>
                <input
                  type="text"
                  required
                  value={draft.title}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">Description</label>
                <textarea
                  rows={3}
                  required
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDraft(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[40px] rounded-lg bg-[#0F4C68] px-4 py-2 text-xs font-medium text-white hover:bg-[#0B3B52] disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? 'Submitting...' : 'Approve & Submit Ticket'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Ticket Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 text-sm text-slate-500">Loading support tickets...</div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No tickets match the selected filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">ID</th>
                  <th className="py-3 px-4">Subject</th>
                  <th className="py-3 px-4">Queue</th>
                  <th className="py-3 px-4">Priority</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Requester</th>
                  {canManage && <th className="py-3 px-4 text-right">Manage</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filtered.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono-tabular text-xs text-slate-500 whitespace-nowrap">
                      {t.id}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{t.title}</div>
                      {t.resolution_note && (
                        <div className="mt-0.5 text-xs text-slate-500">
                          Resolution: {t.resolution_note}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">{t.queue}</td>
                    <td className="py-3 px-4 text-xs font-medium text-slate-700 capitalize whitespace-nowrap">
                      {t.priority}
                    </td>
                    <td className={`py-3 px-4 text-xs font-semibold capitalize whitespace-nowrap ${statusColorClass(t.status)}`}>
                      {t.status.replace('_', ' ')}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                      {t.requester_name} · {t.requester_department}
                    </td>
                    {canManage && (
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setEditingTicket(t)}
                          className="text-xs font-semibold text-[#0F4C68] hover:underline cursor-pointer"
                        >
                          Update
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Agent/Admin Update Drawer */}
      {editingTicket && canManage && (
        <form
          onSubmit={handleUpdateTicket}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900">
              Update Ticket <span className="font-mono-tabular text-sm">{editingTicket.id}</span>
            </h3>
            <button
              type="button"
              onClick={() => setEditingTicket(null)}
              className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              Close
            </button>
          </div>
          <p className="text-xs text-slate-600">{editingTicket.description}</p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Status</label>
              <select
                value={editingTicket.status}
                onChange={(e) =>
                  setEditingTicket({
                    ...editingTicket,
                    status: e.target.value as SupportTicket['status'],
                  })
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="open">Open</option>
                <option value="in_progress">In Progress</option>
                <option value="waiting">Waiting on Employee</option>
                <option value="resolved">Resolved</option>
                <option value="closed">Closed</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Queue</label>
              <select
                value={editingTicket.queue}
                onChange={(e) =>
                  setEditingTicket({ ...editingTicket, queue: e.target.value })
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {QUEUES.filter((q) => q !== 'All').map((q) => (
                  <option key={q} value={q}>
                    {q}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Assignee Email</label>
              <input
                type="text"
                value={editingTicket.assigned_to ?? ''}
                onChange={(e) =>
                  setEditingTicket({ ...editingTicket, assigned_to: e.target.value })
                }
                placeholder="farid@acme.example"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">Resolution Note</label>
            <textarea
              rows={2}
              value={editingTicket.resolution_note}
              onChange={(e) =>
                setEditingTicket({ ...editingTicket, resolution_note: e.target.value })
              }
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              className="min-h-[40px] rounded-lg bg-[#0F4C68] px-4 py-2 text-xs font-medium text-white hover:bg-[#0B3B52] cursor-pointer"
            >
              Save Ticket Changes
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
