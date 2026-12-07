import type {
  AdminDashboardData,
  AssistantResponse,
  AuthUser,
  FeedbackItem,
  PolicyDocument,
  SupportTicket,
  TicketDraft,
} from './types';

// Session token held strictly in memory (never localStorage/sessionStorage)
let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export class ApiError extends Error {
  status: number;
  details?: Record<string, unknown>;

  constructor(status: number, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const response = await fetch(path, { ...init, headers });
  const text = await response.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = { error: text };
    }
  }
  if (!response.ok) {
    const msg =
      typeof data.error === 'string'
        ? data.error
        : `Request failed with status ${response.status}`;
    throw new ApiError(
      response.status,
      msg,
      data.details as Record<string, unknown> | undefined
    );
  }
  return data as T;
}

export const api = {
  bootstrapStatus: () => request<{ needs_setup: boolean }>('/api/auth/bootstrap'),
  claimPasscode: (password: string) =>
    request<{ initialized_accounts: number }>('/api/auth/claim', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  login: (email: string, password: string) =>
    request<{ token: string; expires_at: number; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  me: () => request<AuthUser>('/api/auth/me'),

  askPolicy: (question: string) =>
    request<AssistantResponse>('/api/assistant/ask', {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),

  listDocuments: () => request<{ documents: PolicyDocument[] }>('/api/documents'),
  saveDocument: (payload: {
    id?: string;
    title: string;
    category: string;
    department: string;
    visibility: 'all' | 'department';
    status: 'active' | 'archived';
    content: string;
  }) =>
    request<{ document: PolicyDocument }>(
      payload.id ? `/api/documents/${payload.id}` : '/api/documents',
      {
        method: payload.id ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      }
    ),
  deleteDocument: (id: string) =>
    request<{ ok: boolean }>(`/api/documents/${id}`, { method: 'DELETE' }),
  reindexDocuments: () =>
    request<{ indexed_chunks: number }>('/api/documents/reindex', { method: 'POST' }),

  draftTicket: (title: string, description: string) =>
    request<{ draft: TicketDraft }>('/api/tickets/draft', {
      method: 'POST',
      body: JSON.stringify({ title, description }),
    }),
  listTickets: () => request<{ tickets: SupportTicket[] }>('/api/tickets'),
  createTicket: (payload: {
    title: string;
    description: string;
    queue: string;
    priority: string;
    approved: boolean;
    confirm_duplicate?: boolean;
    source_query_id?: string | null;
  }) =>
    request<{ ticket: SupportTicket }>('/api/tickets', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateTicket: (
    id: string,
    payload: {
      status?: string;
      queue?: string;
      priority?: string;
      assigned_to?: string | null;
      resolution_note?: string;
    }
  ) =>
    request<{ ticket: SupportTicket }>(`/api/tickets/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  listFeedback: () => request<{ feedback: FeedbackItem[] }>('/api/feedback'),
  submitFeedback: (payload: {
    query_log_id: string;
    rating: number;
    helpful: boolean;
    comment: string;
  }) =>
    request<{ feedback: FeedbackItem }>('/api/feedback', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  reviewFeedback: (id: string) =>
    request<{ ok: boolean }>(`/api/feedback/${id}/review`, { method: 'POST' }),

  getAdminDashboard: () => request<AdminDashboardData>('/api/admin/dashboard'),
};
