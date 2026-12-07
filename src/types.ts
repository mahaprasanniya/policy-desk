export type UserRole = 'employee' | 'agent' | 'admin';

export interface AuthUser {
  id: string;
  tenant_id: string;
  email: string;
  full_name: string;
  department: string;
  role: UserRole;
}

export interface Citation {
  document_id: string;
  doc_title: string;
  section_title: string;
  department: string;
  excerpt: string;
  score: number;
}

export interface TicketDraft {
  title: string;
  description: string;
  queue: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  requires_approval: boolean;
  duplicate_warning?: string | null;
  existing_ticket_id?: string | null;
}

export interface AssistantResponse {
  query_id: string;
  found: boolean;
  answer: string;
  citations: Citation[];
  latency_ms: number;
  prompt_tokens: number;
  completion_tokens: number;
  estimated_cost_usd: number;
  provider: string;
  model: string;
  suggested_ticket: TicketDraft | null;
}

export interface PolicyDocument {
  id: string;
  tenant_id: string;
  title: string;
  category: string;
  department: string;
  visibility: 'all' | 'department';
  version: number;
  status: 'active' | 'archived';
  content: string;
  updated_by: string;
  updated_at: string;
}

export interface SupportTicket {
  id: string;
  tenant_id: string;
  requester_id: string;
  requester_name: string;
  requester_department: string;
  title: string;
  description: string;
  queue: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'open' | 'in_progress' | 'waiting' | 'resolved' | 'closed';
  assigned_to: string | null;
  resolution_note: string;
  source_query_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface FeedbackItem {
  id: string;
  tenant_id: string;
  query_log_id: string;
  user_id: string;
  user_name: string;
  rating: number;
  helpful: boolean;
  comment: string;
  cited_docs: string[];
  status: 'open' | 'reviewed';
  reviewed_by: string | null;
  created_at: string;
  reviewed_at: string | null;
}

export interface AuditLogItem {
  id: string;
  actor_email: string;
  action: string;
  resource_type: string;
  resource_id: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface AdminDashboardData {
  stats: {
    total_users: number;
    active_documents: number;
    indexed_chunks: number;
    total_questions: number;
    answered_questions: number;
    blocked_queries: number;
    avg_latency_ms: number;
    p95_latency_ms: number;
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    estimated_cost_usd: number;
    total_tickets: number;
    tickets_by_status: Record<string, number>;
    tickets_by_queue: Record<string, number>;
    feedback_total: number;
    feedback_avg_rating: number;
    feedback_open: number;
  };
  monthly_token_budget: number;
  provider: string;
  model: string;
  embedding_provider: string;
  health: {
    database: boolean;
    status: string;
  };
  audit_logs: AuditLogItem[];
}
