import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chunkMarkdown, type ChunkRecord } from './search.ts';
import { hashPassword } from './security.ts';

export type UserRole = 'employee' | 'agent' | 'admin';

export interface UserRecord {
  id: string;
  tenant_id: string;
  email: string;
  full_name: string;
  department: string;
  role: UserRole;
  password_hash: string;
  is_active: number;
  created_at: string;
}

export interface DocumentRecord {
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

export interface TicketRecord {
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

export interface FeedbackRecord {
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

export interface AuditRecord {
  id: string;
  tenant_id: string;
  actor_id: string;
  actor_email: string;
  action: string;
  resource_type: string;
  resource_id: string;
  details: Record<string, unknown>;
  created_at: string;
}

const SEED_USERS: Array<[string, string, string, string, string, UserRole]> = [
  ['usr_acme_asha', 'acme', 'asha@acme.example', 'Asha Patel', 'Engineering', 'employee'],
  ['usr_acme_farid', 'acme', 'farid@acme.example', 'Farid Khan', 'Support', 'agent'],
  ['usr_acme_sunita', 'acme', 'sunita@acme.example', 'Sunita Rao', 'Finance', 'employee'],
  ['usr_acme_admin', 'acme', 'admin@acme.example', 'Elena Vance', 'IT', 'admin'],
  ['usr_globex_bob', 'globex', 'bob@globex.example', 'Bob Mercer', 'Engineering', 'employee'],
];

const SEED_DOCS: Array<[string, string, string, string, string, 'all' | 'department', string]> = [
  [
    'doc_acme_remote',
    'acme',
    'Remote and Hybrid Work Policy',
    'Workplace',
    'All',
    'all',
    `## Core Hybrid Schedule
Full-time employees in hybrid hubs work on-site Tuesday through Thursday and may work remotely on Monday and Friday. Core collaboration hours are 10:00 to 15:00 in the employee's local time zone.

## Home Office Equipment Stipend
New full-time employees receive a one-time $1,000 USD home office equipment stipend during their first 90 days for an ergonomic chair, external monitor, or standing desk. Receipts must be submitted via the Finance portal within 30 days of purchase.

## International Remote Work
Employees may work from an approved international country for up to 20 business days per calendar year with prior written approval from their manager and People Operations at least 14 days in advance.`,
  ],
  [
    'doc_acme_pto',
    'acme',
    'Paid Time Off and Parental Leave Policy',
    'Benefits',
    'All',
    'all',
    `## Annual Paid Time Off
Regular full-time employees accrue 22 days of Paid Time Off (PTO) per calendar year, prorated by start date. Up to 5 unused PTO days carry over to the next calendar year and expire on March 31.

## Sick and Wellness Leave
Employees receive 10 paid sick and mental wellness days per year separate from PTO. A medical note is only required for absences exceeding 5 consecutive business days.

## Parental Leave
Primary and secondary caregivers receive 16 weeks of 100% paid parental leave following the birth, adoption, or foster placement of a child. Parental leave may be taken continuously or in two blocks within 12 months.`,
  ],
  [
    'doc_acme_expense',
    'acme',
    'Travel and Expense Reimbursement Policy',
    'Finance',
    'All',
    'all',
    `## Meal Per Diem and Lodging
Employees traveling for company business may expense up to $75 USD per day for meals and incidentals. Standard hotel bookings are capped at $275 USD per night before taxes unless pre-approved for high-cost cities.

## Expense Submission Deadlines
Itemized receipts are required for any single expense of $25 USD or more. All expense reports must be submitted within 30 calendar days of travel completion for reimbursement on the next payroll cycle.

## Non-Reimbursable Items
Personal entertainment, alcohol outside client-hosted dinners, traffic fines, and airline seat upgrades on flights under 6 hours are not reimbursable.`,
  ],
  [
    'doc_acme_infosec',
    'acme',
    'Information Security and Device Policy',
    'Security',
    'All',
    'all',
    `## Authentication and MFA
All company accounts require phishing-resistant multi-factor authentication (MFA) using a hardware security key or managed authenticator app. Password sharing across team members is strictly prohibited.

## Lost or Stolen Devices
If a company laptop or mobile device is lost or stolen, the employee must notify Security & Compliance immediately—and no later than 2 hours after discovery—so remote lock and credential revocation can occur.

## Approved AI and Data Handling
Confidential customer records, source code secrets, and employee personal data must never be pasted into unapproved external AI tools.`,
  ],
  [
    'doc_acme_eng_oncall',
    'acme',
    'Engineering On-Call and Incident Policy',
    'Engineering',
    'Engineering',
    'department',
    `## On-Call Rotation Compensation
Engineers scheduled on primary production on-call rotation receive a $350 USD weekly stipend plus time-off-in-lieu for any page requiring more than 2 hours of off-hours mitigation.

## Incident Severity SLAs
Severity 1 customer-facing outages require incident commander assignment within 10 minutes and status updates every 30 minutes until resolved.`,
  ],
  [
    'doc_acme_fin_close',
    'acme',
    'Finance Month-End and Procurement Policy',
    'Finance',
    'Finance',
    'department',
    `## Vendor Purchase Orders
Any software or vendor contract exceeding $5,000 USD requires a signed Purchase Order approved by Finance and Security review prior to invoice payment.

## Month-End Close Freeze
Accrual adjustments and departmental reclassifications close on the 3rd business day of the following month at 17:00 UTC.`,
  ],
  [
    'doc_globex_travel',
    'globex',
    'Globex Global Travel Policy',
    'Finance',
    'All',
    'all',
    `## Globex Per Diem Rates
Globex employees receive a $90 USD daily meal allowance and must book all flights through the Globex Travel Desk at least 10 days ahead.`,
  ],
];

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export class PolicyDeskDb {
  private db: DatabaseSync;

  constructor(dbPath?: string) {
    const resolved = dbPath || process.env.DATABASE_PATH || 'var/policydesk.db';
    if (resolved !== ':memory:') {
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
    }
    this.db = new DatabaseSync(resolved);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
    this.ensureSeeded();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        full_name TEXT NOT NULL,
        department TEXT NOT NULL,
        role TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_users_tenant ON users(tenant_id);

      CREATE TABLE IF NOT EXISTS revoked_tokens (
        jti TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        department TEXT NOT NULL,
        visibility TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'active',
        content TEXT NOT NULL,
        updated_by TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_documents_tenant ON documents(tenant_id, status);

      CREATE TABLE IF NOT EXISTS document_chunks (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        doc_title TEXT NOT NULL,
        department TEXT NOT NULL,
        visibility TEXT NOT NULL,
        section_title TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        content TEXT NOT NULL,
        tokens_json TEXT NOT NULL,
        embedding_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_chunks_tenant_doc ON document_chunks(tenant_id, document_id);

      CREATE TABLE IF NOT EXISTS query_logs (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        department TEXT NOT NULL,
        found INTEGER NOT NULL,
        citations_json TEXT NOT NULL,
        latency_ms REAL NOT NULL,
        prompt_tokens INTEGER NOT NULL,
        completion_tokens INTEGER NOT NULL,
        estimated_cost_usd REAL NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        blocked_reason TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_queries_tenant ON query_logs(tenant_id, created_at);

      CREATE TABLE IF NOT EXISTS tickets (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        requester_id TEXT NOT NULL,
        requester_name TEXT NOT NULL,
        requester_department TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        queue TEXT NOT NULL,
        priority TEXT NOT NULL,
        status TEXT NOT NULL,
        assigned_to TEXT,
        resolution_note TEXT NOT NULL DEFAULT '',
        source_query_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tickets_tenant ON tickets(tenant_id, status);

      CREATE TABLE IF NOT EXISTS feedback (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        query_log_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        rating INTEGER NOT NULL,
        helpful INTEGER NOT NULL,
        comment TEXT NOT NULL DEFAULT '',
        cited_docs_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'open',
        reviewed_by TEXT,
        created_at TEXT NOT NULL,
        reviewed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_feedback_tenant ON feedback(tenant_id, status);

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        actor_email TEXT NOT NULL,
        action TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        details_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_tenant ON audit_logs(tenant_id, created_at);
    `);
  }

  private ensureSeeded(): void {
    const demoPassword = (process.env.DEMO_PASSWORD ?? '').trim();
    const pwHash = demoPassword ? hashPassword(demoPassword) : '';
    const now = new Date().toISOString();

    for (const [id, tenantId, email, fullName, dept, role] of SEED_USERS) {
      this.db
        .prepare(
          `INSERT INTO users (id, tenant_id, email, full_name, department, role, password_hash, is_active, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
           ON CONFLICT(id) DO UPDATE SET
             password_hash = CASE WHEN excluded.password_hash != '' THEN excluded.password_hash ELSE users.password_hash END`
        )
        .run(id, tenantId, email, fullName, dept, role, pwHash, now);
    }

    const docCountRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM documents').get() as {
      cnt: number;
    };
    if (docCountRow.cnt === 0) {
      for (const [id, tenantId, title, category, dept, visibility, content] of SEED_DOCS) {
        this.db
          .prepare(
            `INSERT INTO documents (id, tenant_id, title, category, department, visibility, version, status, content, updated_by, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 1, 'active', ?, ?, ?)`
          )
          .run(
            id,
            tenantId,
            title,
            category,
            dept,
            visibility,
            content,
            tenantId === 'acme' ? 'admin@acme.example' : 'system@globex.example',
            now
          );
        const chunks = chunkMarkdown({
          documentId: id,
          tenantId,
          docTitle: title,
          department: dept,
          visibility,
          content,
          updatedAt: now,
        });
        this.replaceDocumentChunks(tenantId, id, chunks);
      }
    }

    const ticketCountRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM tickets WHERE tenant_id = ?')
      .get('acme') as { cnt: number };
    if (ticketCountRow.cnt === 0) {
      this.db
        .prepare(
          `INSERT INTO tickets (
            id, tenant_id, requester_id, requester_name, requester_department,
            title, description, queue, priority, status, assigned_to,
            resolution_note, source_query_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
        )
        .run(
          'tkt_seed_101',
          'acme',
          'usr_acme_asha',
          'Asha Patel',
          'Engineering',
          'Request hardware security key replacement for Okta MFA',
          'My backup YubiKey stopped registering on macOS after OS update.',
          'IT Support',
          'medium',
          'in_progress',
          'farid@acme.example',
          'Ordered replacement USB-C security key for pickup.',
          now,
          now
        );
    }
  }

  healthCheck(): boolean {
    const row = this.db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
    return row?.ok === 1;
  }

  hasUnclaimedPasswords(): boolean {
    const row = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM users WHERE password_hash = ''")
      .get() as { cnt: number };
    return row.cnt > 0;
  }

  claimInitialPasswords(passwordHash: string): number {
    const res = this.db
      .prepare("UPDATE users SET password_hash = ? WHERE password_hash = ''")
      .run(passwordHash);
    return Number(res.changes);
  }

  getUserByEmail(email: string): UserRecord | null {
    const row = this.db
      .prepare('SELECT * FROM users WHERE lower(email) = lower(?) AND is_active = 1')
      .get(email.trim()) as unknown as UserRecord | undefined;
    return row ?? null;
  }

  getUserById(tenantId: string, userId: string): UserRecord | null {
    const row = this.db
      .prepare('SELECT * FROM users WHERE tenant_id = ? AND id = ? AND is_active = 1')
      .get(tenantId, userId) as unknown as UserRecord | undefined;
    return row ?? null;
  }

  revokeToken(jti: string, expiresAt: number): void {
    this.db
      .prepare('INSERT OR REPLACE INTO revoked_tokens (jti, expires_at) VALUES (?, ?)')
      .run(jti, expiresAt);
  }

  isTokenRevoked(jti: string): boolean {
    const row = this.db.prepare('SELECT 1 AS ok FROM revoked_tokens WHERE jti = ?').get(jti);
    return Boolean(row);
  }

  listDocuments(tenantId: string, department: string, includeAll: boolean): DocumentRecord[] {
    if (includeAll) {
      return this.db
        .prepare('SELECT * FROM documents WHERE tenant_id = ? ORDER BY updated_at DESC')
        .all(tenantId) as unknown as DocumentRecord[];
    }
    return this.db
      .prepare(
        `SELECT * FROM documents
         WHERE tenant_id = ? AND status = 'active'
           AND (visibility = 'all' OR lower(department) = lower(?))
         ORDER BY updated_at DESC`
      )
      .all(tenantId, department) as unknown as DocumentRecord[];
  }

  getDocument(tenantId: string, documentId: string): DocumentRecord | null {
    const row = this.db
      .prepare('SELECT * FROM documents WHERE tenant_id = ? AND id = ?')
      .get(tenantId, documentId) as unknown as DocumentRecord | undefined;
    return row ?? null;
  }

  upsertDocument(doc: DocumentRecord): void {
    this.db
      .prepare(
        `INSERT INTO documents (id, tenant_id, title, category, department, visibility, version, status, content, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           category = excluded.category,
           department = excluded.department,
           visibility = excluded.visibility,
           version = excluded.version,
           status = excluded.status,
           content = excluded.content,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at
         WHERE documents.tenant_id = excluded.tenant_id`
      )
      .run(
        doc.id,
        doc.tenant_id,
        doc.title,
        doc.category,
        doc.department,
        doc.visibility,
        doc.version,
        doc.status,
        doc.content,
        doc.updated_by,
        doc.updated_at
      );
  }

  deleteDocument(tenantId: string, documentId: string): boolean {
    this.db
      .prepare('DELETE FROM document_chunks WHERE tenant_id = ? AND document_id = ?')
      .run(tenantId, documentId);
    const res = this.db
      .prepare('DELETE FROM documents WHERE tenant_id = ? AND id = ?')
      .run(tenantId, documentId);
    return Number(res.changes) > 0;
  }

  replaceDocumentChunks(tenantId: string, documentId: string, chunks: ChunkRecord[]): void {
    this.db
      .prepare('DELETE FROM document_chunks WHERE tenant_id = ? AND document_id = ?')
      .run(tenantId, documentId);
    const insert = this.db.prepare(
      `INSERT INTO document_chunks (
        id, document_id, tenant_id, doc_title, department, visibility,
        section_title, chunk_index, content, tokens_json, embedding_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const c of chunks) {
      insert.run(
        c.id,
        c.document_id,
        tenantId,
        c.doc_title,
        c.department,
        c.visibility,
        c.section_title,
        c.chunk_index,
        c.content,
        JSON.stringify(c.tokens),
        JSON.stringify(c.embedding),
        c.updated_at
      );
    }
  }

  listAccessibleChunks(tenantId: string, department: string, includeAll: boolean): ChunkRecord[] {
    const rows = includeAll
      ? (this.db
          .prepare(
            `SELECT c.* FROM document_chunks c
             JOIN documents d ON d.id = c.document_id AND d.tenant_id = c.tenant_id
             WHERE c.tenant_id = ? AND d.status = 'active'`
          )
          .all(tenantId) as Array<Record<string, unknown>>)
      : (this.db
          .prepare(
            `SELECT c.* FROM document_chunks c
             JOIN documents d ON d.id = c.document_id AND d.tenant_id = c.tenant_id
             WHERE c.tenant_id = ? AND d.status = 'active'
               AND (c.visibility = 'all' OR lower(c.department) = lower(?))`
          )
          .all(tenantId, department) as Array<Record<string, unknown>>);

    return rows.map((r) => ({
      id: String(r.id),
      document_id: String(r.document_id),
      tenant_id: String(r.tenant_id),
      doc_title: String(r.doc_title),
      department: String(r.department),
      visibility: String(r.visibility),
      section_title: String(r.section_title),
      chunk_index: Number(r.chunk_index),
      content: String(r.content),
      tokens: JSON.parse(String(r.tokens_json)) as string[],
      embedding: JSON.parse(String(r.embedding_json)) as number[],
      updated_at: String(r.updated_at),
    }));
  }

  recordQueryLog(params: {
    queryId: string;
    tenantId: string;
    userId: string;
    department: string;
    found: boolean;
    citations: unknown[];
    latencyMs: number;
    promptTokens: number;
    completionTokens: number;
    estimatedCostUsd: number;
    provider: string;
    model: string;
    blockedReason: string | null;
    createdAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO query_logs (
          id, tenant_id, user_id, department, found, citations_json,
          latency_ms, prompt_tokens, completion_tokens, estimated_cost_usd,
          provider, model, blocked_reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.queryId,
        params.tenantId,
        params.userId,
        params.department,
        params.found ? 1 : 0,
        JSON.stringify(params.citations),
        params.latencyMs,
        params.promptTokens,
        params.completionTokens,
        params.estimatedCostUsd,
        params.provider,
        params.model,
        params.blockedReason,
        params.createdAt
      );
  }

  getQueryLog(tenantId: string, queryId: string): { citations: Array<{ doc_title: string; section_title: string }> } | null {
    const row = this.db
      .prepare('SELECT citations_json FROM query_logs WHERE tenant_id = ? AND id = ?')
      .get(tenantId, queryId) as { citations_json: string } | undefined;
    if (!row) return null;
    return {
      citations: JSON.parse(row.citations_json) as Array<{ doc_title: string; section_title: string }>,
    };
  }

  listTickets(tenantId: string, requesterId: string | null): TicketRecord[] {
    if (requesterId === null) {
      return this.db
        .prepare('SELECT * FROM tickets WHERE tenant_id = ? ORDER BY updated_at DESC')
        .all(tenantId) as unknown as TicketRecord[];
    }
    return this.db
      .prepare('SELECT * FROM tickets WHERE tenant_id = ? AND requester_id = ? ORDER BY updated_at DESC')
      .all(tenantId, requesterId) as unknown as TicketRecord[];
  }

  listOpenTickets(tenantId: string): TicketRecord[] {
    return this.db
      .prepare("SELECT * FROM tickets WHERE tenant_id = ? AND status IN ('open', 'in_progress', 'waiting')")
      .all(tenantId) as unknown as TicketRecord[];
  }

  getTicket(tenantId: string, ticketId: string): TicketRecord | null {
    const row = this.db
      .prepare('SELECT * FROM tickets WHERE tenant_id = ? AND id = ?')
      .get(tenantId, ticketId) as unknown as TicketRecord | undefined;
    return row ?? null;
  }

  createTicket(ticket: TicketRecord): void {
    this.db
      .prepare(
        `INSERT INTO tickets (
          id, tenant_id, requester_id, requester_name, requester_department,
          title, description, queue, priority, status, assigned_to,
          resolution_note, source_query_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        ticket.id,
        ticket.tenant_id,
        ticket.requester_id,
        ticket.requester_name,
        ticket.requester_department,
        ticket.title,
        ticket.description,
        ticket.queue,
        ticket.priority,
        ticket.status,
        ticket.assigned_to,
        ticket.resolution_note,
        ticket.source_query_id,
        ticket.created_at,
        ticket.updated_at
      );
  }

  updateTicket(ticket: TicketRecord): void {
    this.db
      .prepare(
        `UPDATE tickets
         SET status = ?, queue = ?, priority = ?, assigned_to = ?,
             resolution_note = ?, updated_at = ?
         WHERE tenant_id = ? AND id = ?`
      )
      .run(
        ticket.status,
        ticket.queue,
        ticket.priority,
        ticket.assigned_to,
        ticket.resolution_note,
        ticket.updated_at,
        ticket.tenant_id,
        ticket.id
      );
  }

  createFeedback(entry: FeedbackRecord): void {
    this.db
      .prepare(
        `INSERT INTO feedback (
          id, tenant_id, query_log_id, user_id, user_name,
          rating, helpful, comment, cited_docs_json, status,
          reviewed_by, created_at, reviewed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.id,
        entry.tenant_id,
        entry.query_log_id,
        entry.user_id,
        entry.user_name,
        entry.rating,
        entry.helpful ? 1 : 0,
        entry.comment,
        JSON.stringify(entry.cited_docs),
        entry.status,
        entry.reviewed_by,
        entry.created_at,
        entry.reviewed_at
      );
  }

  listFeedback(tenantId: string, userId: string | null): FeedbackRecord[] {
    const rows = (
      userId === null
        ? this.db
            .prepare('SELECT * FROM feedback WHERE tenant_id = ? ORDER BY created_at DESC')
            .all(tenantId)
        : this.db
            .prepare('SELECT * FROM feedback WHERE tenant_id = ? AND user_id = ? ORDER BY created_at DESC')
            .all(tenantId, userId)
    ) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      tenant_id: String(r.tenant_id),
      query_log_id: String(r.query_log_id),
      user_id: String(r.user_id),
      user_name: String(r.user_name),
      rating: Number(r.rating),
      helpful: Boolean(r.helpful),
      comment: String(r.comment),
      cited_docs: JSON.parse(String(r.cited_docs_json)) as string[],
      status: String(r.status) as 'open' | 'reviewed',
      reviewed_by: r.reviewed_by ? String(r.reviewed_by) : null,
      created_at: String(r.created_at),
      reviewed_at: r.reviewed_at ? String(r.reviewed_at) : null,
    }));
  }

  markFeedbackReviewed(
    tenantId: string,
    feedbackId: string,
    reviewerEmail: string,
    reviewedAt: string
  ): boolean {
    const res = this.db
      .prepare(
        "UPDATE feedback SET status = 'reviewed', reviewed_by = ?, reviewed_at = ? WHERE tenant_id = ? AND id = ?"
      )
      .run(reviewerEmail, reviewedAt, tenantId, feedbackId);
    return Number(res.changes) > 0;
  }

  addAuditEntry(entry: AuditRecord): void {
    this.db
      .prepare(
        `INSERT INTO audit_logs (
          id, tenant_id, actor_id, actor_email, action,
          resource_type, resource_id, details_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.id,
        entry.tenant_id,
        entry.actor_id,
        entry.actor_email,
        entry.action,
        entry.resource_type,
        entry.resource_id,
        JSON.stringify(entry.details),
        entry.created_at
      );
  }

  listAuditEntries(tenantId: string, limit = 40): AuditRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM audit_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(tenantId, limit) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      tenant_id: String(r.tenant_id),
      actor_id: String(r.actor_id),
      actor_email: String(r.actor_email),
      action: String(r.action),
      resource_type: String(r.resource_type),
      resource_id: String(r.resource_id),
      details: JSON.parse(String(r.details_json)) as Record<string, unknown>,
      created_at: String(r.created_at),
    }));
  }

  getAdminStats(tenantId: string) {
    const usersCnt = (
      this.db
        .prepare('SELECT COUNT(*) AS cnt FROM users WHERE tenant_id = ? AND is_active = 1')
        .get(tenantId) as { cnt: number }
    ).cnt;
    const docsCnt = (
      this.db
        .prepare("SELECT COUNT(*) AS cnt FROM documents WHERE tenant_id = ? AND status = 'active'")
        .get(tenantId) as { cnt: number }
    ).cnt;
    const chunksCnt = (
      this.db
        .prepare('SELECT COUNT(*) AS cnt FROM document_chunks WHERE tenant_id = ?')
        .get(tenantId) as { cnt: number }
    ).cnt;

    const qRow = this.db
      .prepare(
        `SELECT
          COUNT(*) AS total_questions,
          COALESCE(SUM(CASE WHEN found = 1 THEN 1 ELSE 0 END), 0) AS answered_questions,
          COALESCE(SUM(CASE WHEN blocked_reason IS NOT NULL THEN 1 ELSE 0 END), 0) AS blocked_queries,
          COALESCE(AVG(latency_ms), 0) AS avg_latency_ms,
          COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
          COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
          COALESCE(SUM(estimated_cost_usd), 0) AS total_cost_usd
        FROM query_logs WHERE tenant_id = ?`
      )
      .get(tenantId) as Record<string, number>;

    const latRows = this.db
      .prepare('SELECT latency_ms FROM query_logs WHERE tenant_id = ? ORDER BY latency_ms ASC')
      .all(tenantId) as Array<{ latency_ms: number }>;
    let p95Latency = 0;
    if (latRows.length > 0) {
      const idx = Math.min(latRows.length - 1, Math.floor(0.95 * (latRows.length - 1)));
      p95Latency = Number(latRows[idx].latency_ms);
    }

    const tRows = this.db
      .prepare(
        'SELECT status, queue, COUNT(*) AS cnt FROM tickets WHERE tenant_id = ? GROUP BY status, queue'
      )
      .all(tenantId) as Array<{ status: string; queue: string; cnt: number }>;
    const byStatus: Record<string, number> = {};
    const byQueue: Record<string, number> = {};
    let totalTickets = 0;
    for (const r of tRows) {
      totalTickets += r.cnt;
      byStatus[r.status] = (byStatus[r.status] ?? 0) + r.cnt;
      byQueue[r.queue] = (byQueue[r.queue] ?? 0) + r.cnt;
    }

    const fbRow = this.db
      .prepare(
        `SELECT COUNT(*) AS total, COALESCE(AVG(rating), 0) AS avg_rating,
                COALESCE(SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END), 0) AS open_cnt
         FROM feedback WHERE tenant_id = ?`
      )
      .get(tenantId) as { total: number; avg_rating: number; open_cnt: number };

    return {
      total_users: Number(usersCnt),
      active_documents: Number(docsCnt),
      indexed_chunks: Number(chunksCnt),
      total_questions: Number(qRow.total_questions),
      answered_questions: Number(qRow.answered_questions),
      blocked_queries: Number(qRow.blocked_queries),
      avg_latency_ms: Number(Number(qRow.avg_latency_ms).toFixed(2)),
      p95_latency_ms: Number(p95Latency.toFixed(2)),
      prompt_tokens: Number(qRow.prompt_tokens),
      completion_tokens: Number(qRow.completion_tokens),
      total_tokens: Number(qRow.prompt_tokens) + Number(qRow.completion_tokens),
      estimated_cost_usd: Number(Number(qRow.total_cost_usd).toFixed(6)),
      total_tickets: totalTickets,
      tickets_by_status: byStatus,
      tickets_by_queue: byQueue,
      feedback_total: Number(fbRow.total),
      feedback_avg_rating: Number(Number(fbRow.avg_rating).toFixed(2)),
      feedback_open: Number(fbRow.open_cnt),
    };
  }
}
