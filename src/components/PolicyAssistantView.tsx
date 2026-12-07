import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, X } from 'lucide-react';
import { api, ApiError } from '../api';
import type { AssistantResponse, AuthUser, TicketDraft } from '../types';

interface ChatTurn {
  id: string;
  question: string;
  response: AssistantResponse;
  rated?: boolean;
}

interface PolicyAssistantViewProps {
  user: AuthUser;
  onOpenDocument: (documentId: string) => void;
  onTicketCreated: () => void;
}

const STARTER_PROMPTS = [
  'How many days of annual leave do I get?',
  'What is the home office equipment stipend?',
  'What is the daily meal per diem for travel?',
  'How quickly must a lost laptop be reported?',
];

export const PolicyAssistantView: React.FC<PolicyAssistantViewProps> = ({
  user,
  onOpenDocument,
  onTicketCreated,
}) => {
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Optional comment box when user clicks No / Yes
  const [commentTurnId, setCommentTurnId] = useState<string | null>(null);
  const [commentText, setCommentText] = useState('');
  const [pendingHelpful, setPendingHelpful] = useState<boolean>(true);
  const [fbSubmitting, setFbSubmitting] = useState(false);

  // Ticket approval modal state
  const [draftModal, setDraftModal] = useState<{
    queryId: string;
    draft: TicketDraft;
    confirmDuplicate: boolean;
  } | null>(null);
  const [ticketSubmitting, setTicketSubmitting] = useState(false);
  const [ticketBanner, setTicketBanner] = useState<string | null>(null);

  async function submitQuestion(text: string) {
    const trimmed = text.trim();
    if (!trimmed || loading) return;
    setError(null);
    setTicketBanner(null);
    setLoading(true);
    try {
      const response = await api.askPolicy(trimmed);
      setTurns((prev) => [
        { id: response.query_id, question: trimmed, response },
        ...prev,
      ]);
      setQuestion('');
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to retrieve policy answer. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleUsefulClick(turn: ChatTurn, helpful: boolean) {
    if (helpful) {
      setFbSubmitting(true);
      setError(null);
      try {
        await api.submitFeedback({
          query_log_id: turn.response.query_id,
          rating: 5,
          helpful: true,
          comment: '',
        });
        setTurns((prev) => prev.map((t) => (t.id === turn.id ? { ...t, rated: true } : t)));
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Failed to save feedback.');
      } finally {
        setFbSubmitting(false);
      }
    } else {
      setPendingHelpful(false);
      setCommentTurnId(turn.id);
      setCommentText('');
    }
  }

  async function submitFeedbackComment(turn: ChatTurn) {
    setFbSubmitting(true);
    setError(null);
    try {
      await api.submitFeedback({
        query_log_id: turn.response.query_id,
        rating: pendingHelpful ? 5 : 2,
        helpful: pendingHelpful,
        comment: commentText,
      });
      setTurns((prev) => prev.map((t) => (t.id === turn.id ? { ...t, rated: true } : t)));
      setCommentTurnId(null);
      setCommentText('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to submit feedback.');
    } finally {
      setFbSubmitting(false);
    }
  }

  async function openTicketDraft(turn: ChatTurn) {
    if (!turn.response.suggested_ticket) return;
    setError(null);
    try {
      const res = await api.draftTicket(
        turn.response.suggested_ticket.title,
        turn.response.suggested_ticket.description
      );
      setDraftModal({
        queryId: turn.response.query_id,
        draft: res.draft,
        confirmDuplicate: false,
      });
    } catch {
      setDraftModal({
        queryId: turn.response.query_id,
        draft: turn.response.suggested_ticket,
        confirmDuplicate: false,
      });
    }
  }

  async function approveAndCreateTicket(e: React.FormEvent) {
    e.preventDefault();
    if (!draftModal || ticketSubmitting) return;
    setTicketSubmitting(true);
    setError(null);
    try {
      const res = await api.createTicket({
        title: draftModal.draft.title,
        description: draftModal.draft.description,
        queue: draftModal.draft.queue,
        priority: draftModal.draft.priority,
        approved: true,
        confirm_duplicate: draftModal.confirmDuplicate,
        source_query_id: draftModal.queryId,
      });
      setDraftModal(null);
      setTicketBanner(`Ticket ${res.ticket.id} created and routed to ${res.ticket.queue}.`);
      onTicketCreated();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setDraftModal((prev) =>
          prev
            ? {
                ...prev,
                draft: {
                  ...prev.draft,
                  duplicate_warning: err.message,
                },
              }
            : null
        );
      } else {
        setError(err instanceof ApiError ? err.message : 'Unable to create ticket.');
      }
    } finally {
      setTicketSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Main Ask Card matching screenshot */}
      <div className="bg-white border border-slate-200 rounded-md p-6">
        <h2 className="text-base font-bold text-slate-900">Ask about company policy</h2>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitQuestion(question);
          }}
          className="mt-4 space-y-3"
        >
          <div>
            <label htmlFor="policy-question-input" className="block text-sm font-semibold text-slate-800">
              Your question
            </label>
            <input
              id="policy-question-input"
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="How many days of annual leave do I get?"
              className="mt-1.5 w-full rounded border border-slate-400 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F4C68]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={loading || !question.trim()}
              className="min-h-[40px] inline-flex items-center gap-2 rounded bg-[#0F4C68] px-4 py-2 text-sm font-medium text-white hover:bg-[#0B3B52] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{loading ? 'Searching...' : 'Ask'}</span>
            </button>
            <span className="text-xs text-slate-500">
              Scope: {user.tenant_id.toUpperCase()} · {user.department}
            </span>
          </div>
        </form>

        <p className="mt-3 text-xs text-slate-500">
          Answers are written by software from your documents and can be wrong. Check the source before acting. Do not type personal details.
        </p>

        <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap gap-2">
          {STARTER_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => {
                setQuestion(prompt);
                submitQuestion(prompt);
              }}
              className="text-xs text-[#0F4C68] hover:underline bg-slate-50 border border-slate-200 rounded px-2.5 py-1 cursor-pointer"
            >
              {prompt}
            </button>
          ))}
        </div>
      </div>

      {ticketBanner && (
        <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>{ticketBanner}</span>
        </div>
      )}

      {error && (
        <div
          className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
          role="alert"
        >
          <AlertCircle className="w-4 h-4 text-red-700 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Answer Cards matching screenshot */}
      {turns.map((turn) => (
        <div key={turn.id} className="bg-white border border-slate-200 rounded-md p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold text-slate-900">Answer</h3>
            <span className="text-xs text-slate-500 font-mono-tabular">
              {turn.response.latency_ms} ms · {turn.response.provider}
            </span>
          </div>

          <p className="text-xs text-slate-500">Question: {turn.question}</p>

          <p className="text-sm text-slate-800 leading-relaxed">{turn.response.answer}</p>

          {turn.response.citations.length > 0 && (
            <div>
              <h4 className="text-sm font-bold text-slate-900">Sources</h4>
              <ul className="mt-2 space-y-1.5 list-disc list-inside text-sm text-slate-800">
                {turn.response.citations.map((cit, idx) => (
                  <li key={`${cit.document_id}-${idx}`}>
                    <button
                      type="button"
                      onClick={() => onOpenDocument(cit.document_id)}
                      className="text-left hover:underline text-[#0F4C68] font-medium cursor-pointer"
                    >
                      [{idx + 1}] {cit.doc_title}: {cit.section_title}
                    </button>
                    <p className="ml-5 mt-0.5 text-xs text-slate-500">{cit.excerpt}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm text-slate-700">
              {turn.rated ? (
                <span className="text-xs font-medium text-emerald-700">
                  Thank you — feedback recorded.
                </span>
              ) : (
                <>
                  <span className="text-xs text-slate-600">Was this useful?</span>
                  <button
                    type="button"
                    disabled={fbSubmitting}
                    onClick={() => handleUsefulClick(turn, true)}
                    className="min-h-[34px] rounded border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                    disabled={fbSubmitting}
                    onClick={() => handleUsefulClick(turn, false)}
                    className="min-h-[34px] rounded border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
                  >
                    No
                  </button>
                </>
              )}
            </div>

            {turn.response.suggested_ticket && (
              <button
                type="button"
                onClick={() => openTicketDraft(turn)}
                className="min-h-[34px] rounded border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-[#0F4C68] hover:bg-slate-50 cursor-pointer"
              >
                Draft helpdesk ticket
              </button>
            )}
          </div>

          {commentTurnId === turn.id && !turn.rated && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                What was missing or inaccurate?
              </label>
              <textarea
                rows={2}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="Share details for policy administrators..."
                className="w-full rounded border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCommentTurnId(null)}
                  className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={fbSubmitting}
                  onClick={() => submitFeedbackComment(turn)}
                  className="rounded bg-[#0F4C68] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0B3B52] cursor-pointer"
                >
                  {fbSubmitting ? 'Saving...' : 'Submit feedback'}
                </button>
              </div>
            </div>
          )}
        </div>
      ))}

      {/* Ticket Approval Modal */}
      {draftModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ticket-draft-title"
        >
          <div className="bg-white border border-slate-200 rounded-md max-w-lg w-full p-6">
            <div className="flex items-center justify-between">
              <h3 id="ticket-draft-title" className="text-base font-bold text-slate-900">
                Review &amp; Approve Helpdesk Ticket
              </h3>
              <button
                type="button"
                onClick={() => setDraftModal(null)}
                aria-label="Close ticket draft"
                className="p-1.5 rounded text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              AI drafted this ticket for your review. No ticket is created until you approve below.
            </p>

            {draftModal.draft.duplicate_warning && (
              <div className="mt-4 rounded border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-2">
                <div className="font-semibold">{draftModal.draft.duplicate_warning}</div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftModal.confirmDuplicate}
                    onChange={(e) =>
                      setDraftModal({ ...draftModal, confirmDuplicate: e.target.checked })
                    }
                  />
                  <span>Create anyway (confirm this is not a duplicate)</span>
                </label>
              </div>
            )}

            <form onSubmit={approveAndCreateTicket} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700">Title</label>
                <input
                  type="text"
                  required
                  value={draftModal.draft.title}
                  onChange={(e) =>
                    setDraftModal({
                      ...draftModal,
                      draft: { ...draftModal.draft, title: e.target.value },
                    })
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Support Queue</label>
                  <select
                    value={draftModal.draft.queue}
                    onChange={(e) =>
                      setDraftModal({
                        ...draftModal,
                        draft: { ...draftModal.draft, queue: e.target.value },
                      })
                    }
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="IT Support">IT Support</option>
                    <option value="HR & People">HR &amp; People</option>
                    <option value="Finance & Payroll">Finance &amp; Payroll</option>
                    <option value="Security & Compliance">Security &amp; Compliance</option>
                    <option value="Facilities">Facilities</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Priority</label>
                  <select
                    value={draftModal.draft.priority}
                    onChange={(e) =>
                      setDraftModal({
                        ...draftModal,
                        draft: {
                          ...draftModal.draft,
                          priority: e.target.value as TicketDraft['priority'],
                        },
                      })
                    }
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">Description</label>
                <textarea
                  rows={4}
                  required
                  value={draftModal.draft.description}
                  onChange={(e) =>
                    setDraftModal({
                      ...draftModal,
                      draft: { ...draftModal.draft, description: e.target.value },
                    })
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDraftModal(null)}
                  className="min-h-[40px] px-4 py-2 rounded border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={ticketSubmitting}
                  className="min-h-[40px] px-4 py-2 rounded bg-[#0F4C68] text-sm font-medium text-white hover:bg-[#0B3B52] disabled:opacity-60 cursor-pointer"
                >
                  {ticketSubmitting ? 'Submitting...' : 'Approve & Submit Ticket'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
