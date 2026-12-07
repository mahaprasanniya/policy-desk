import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type Request, type Response, type NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import { PolicyDeskDb, type UserRecord, newId } from './server/db.ts';
import {
  classifyTicket,
  getActiveProviderMode,
  synthesizePolicyAnswer,
} from './server/providers.ts';
import {
  chunkMarkdown,
  deterministicEmbed,
  hybridSearch,
  tokenize,
} from './server/search.ts';
import {
  SlidingWindowRateLimiter,
  detectPromptInjection,
  hashPassword,
  issueSessionToken,
  sanitizeUntrustedText,
  verifyPassword,
  verifySessionToken,
} from './server/security.ts';

dotenv.config();

interface AuthedRequest extends Request {
  authUser?: UserRecord;
  authJti?: string;
  authExp?: number;
}

const metrics = {
  queriesTotal: 0,
  queriesFoundTotal: 0,
  securityBlocksTotal: 0,
  tokensTotal: 0,
  ticketsCreatedTotal: 0,
  authLoginsTotal: 0,
  latencySumMs: 0,
};

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let overlap = 0;
  for (const item of a) {
    if (b.has(item)) overlap += 1;
  }
  return overlap / (a.size + b.size - overlap);
}

function bearerToken(req: Request): string | null {
  const header = req.headers.authorization ?? '';
  if (!header.toLowerCase().startsWith('bearer ')) return null;
  return header.slice(7).trim() || null;
}

async function startServer() {
  const db = new PolicyDeskDb();
  const limiter = new SlidingWindowRateLimiter();
  const rateLimit = Number(process.env.RATE_LIMIT_PER_MINUTE || 30);
  const loginLimit = Number(process.env.LOGIN_LIMIT_PER_MINUTE || 10);

  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
    const token = bearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const payload = verifySessionToken(token);
    if (!payload || db.isTokenRevoked(payload.jti)) {
      res.status(401).json({ error: 'Invalid or expired session.' });
      return;
    }
    const user = db.getUserById(payload.tenant_id, payload.sub);
    if (!user) {
      res.status(401).json({ error: 'Account not found or inactive.' });
      return;
    }
    req.authUser = user;
    req.authJti = payload.jti;
    req.authExp = payload.exp;
    next();
  }

  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.get('/readyz', (_req, res) => {
    const ok = db.healthCheck();
    res.status(ok ? 200 : 503).json({ status: ok ? 'ready' : 'degraded' });
  });

  app.get('/metrics', (req, res) => {
    const expected = (process.env.METRICS_TOKEN ?? '').trim();
    const provided = bearerToken(req);
    if (
      !expected ||
      !provided ||
      expected.length !== provided.length ||
      !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(provided))
    ) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const avg = metrics.queriesTotal > 0 ? metrics.latencySumMs / metrics.queriesTotal : 0;
    res
      .type('text/plain')
      .send(
        [
          '# HELP policydesk_queries_total Total policy assistant queries processed.',
          '# TYPE policydesk_queries_total counter',
          `policydesk_queries_total ${metrics.queriesTotal}`,
          '# HELP policydesk_queries_found_total Total queries with grounded citations.',
          '# TYPE policydesk_queries_found_total counter',
          `policydesk_queries_found_total ${metrics.queriesFoundTotal}`,
          '# HELP policydesk_security_blocks_total Total blocked prompt injection or unauthorized requests.',
          '# TYPE policydesk_security_blocks_total counter',
          `policydesk_security_blocks_total ${metrics.securityBlocksTotal}`,
          '# HELP policydesk_monthly_tokens_used Total tokens consumed across policy queries.',
          '# TYPE policydesk_monthly_tokens_used counter',
          `policydesk_monthly_tokens_used ${metrics.tokensTotal}`,
          '# HELP policydesk_tickets_created_total Total approved helpdesk tickets created.',
          '# TYPE policydesk_tickets_created_total counter',
          `policydesk_tickets_created_total ${metrics.ticketsCreatedTotal}`,
          '# HELP policydesk_auth_logins_total Total successful logins.',
          '# TYPE policydesk_auth_logins_total counter',
          `policydesk_auth_logins_total ${metrics.authLoginsTotal}`,
          '# HELP policydesk_query_latency_avg_ms Average policy query latency in milliseconds.',
          '# TYPE policydesk_query_latency_avg_ms gauge',
          `policydesk_query_latency_avg_ms ${avg.toFixed(2)}`,
        ].join('\n') + '\n'
      );
  });

  app.get('/api/auth/bootstrap', (_req, res) => {
    res.json({ needs_setup: db.hasUnclaimedPasswords() });
  });

  app.post('/api/auth/claim', (req, res) => {
    if (!db.hasUnclaimedPasswords()) {
      res.status(409).json({ error: 'Workspace accounts are already initialized.' });
      return;
    }
    const password = String(req.body?.password ?? '');
    try {
      const pwHash = hashPassword(password);
      const count = db.claimInitialPasswords(pwHash);
      res.json({ initialized_accounts: count });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid password.' });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    const ip = req.ip || 'local';
    if (!limiter.allow(`login:${ip}`, loginLimit)) {
      res.status(429).json({ error: 'Too many login attempts. Please wait a minute.' });
      return;
    }
    const email = String(req.body?.email ?? '');
    const password = String(req.body?.password ?? '');
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    const user = db.getUserByEmail(email);
    if (!user || !user.password_hash || !verifyPassword(password, user.password_hash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    const session = issueSessionToken({
      userId: user.id,
      tenantId: user.tenant_id,
      role: user.role,
      department: user.department,
    });
    metrics.authLoginsTotal += 1;
    db.addAuditEntry({
      id: newId('aud'),
      tenant_id: user.tenant_id,
      actor_id: user.id,
      actor_email: user.email,
      action: 'auth.login',
      resource_type: 'session',
      resource_id: session.jti,
      details: { role: user.role },
      created_at: new Date().toISOString(),
    });
    res.json({
      token: session.token,
      expires_at: session.exp,
      user: {
        id: user.id,
        tenant_id: user.tenant_id,
        email: user.email,
        full_name: user.full_name,
        department: user.department,
        role: user.role,
      },
    });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    db.revokeToken(req.authJti!, req.authExp!);
    db.addAuditEntry({
      id: newId('aud'),
      tenant_id: user.tenant_id,
      actor_id: user.id,
      actor_email: user.email,
      action: 'auth.logout',
      resource_type: 'session',
      resource_id: req.authJti!,
      details: {},
      created_at: new Date().toISOString(),
    });
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    res.json({
      id: user.id,
      tenant_id: user.tenant_id,
      email: user.email,
      full_name: user.full_name,
      department: user.department,
      role: user.role,
    });
  });

  app.post('/api/assistant/ask', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (!limiter.allow(`ask:${user.id}`, rateLimit)) {
      res.status(429).json({ error: 'Rate limit exceeded. Please wait before asking more questions.' });
      return;
    }

    const started = performance.now();
    const question = sanitizeUntrustedText(String(req.body?.question ?? ''));
    const injectionReason = detectPromptInjection(question);
    const mode = getActiveProviderMode();

    if (injectionReason) {
      metrics.securityBlocksTotal += 1;
      const qid = newId('qry');
      db.recordQueryLog({
        queryId: qid,
        tenantId: user.tenant_id,
        userId: user.id,
        department: user.department,
        found: false,
        citations: [],
        latencyMs: Number((performance.now() - started).toFixed(2)),
        promptTokens: 0,
        completionTokens: 0,
        estimatedCostUsd: 0,
        provider: mode.provider,
        model: mode.model,
        blockedReason: injectionReason,
        createdAt: new Date().toISOString(),
      });
      db.addAuditEntry({
        id: newId('aud'),
        tenant_id: user.tenant_id,
        actor_id: user.id,
        actor_email: user.email,
        action: 'security.prompt_injection_blocked',
        resource_type: 'query',
        resource_id: qid,
        details: { reason: injectionReason },
        created_at: new Date().toISOString(),
      });
      res.status(400).json({
        error: 'Your request could not be processed because it triggered PolicyDesk input safety rules.',
        details: { reason: injectionReason },
      });
      return;
    }

    try {
      const includeAll = user.role === 'admin' || user.role === 'agent';
      const chunks = db.listAccessibleChunks(user.tenant_id, user.department, includeAll);
      const queryEmbedding = deterministicEmbed(question);
      const citations = hybridSearch({ query: question, queryEmbedding, chunks });
      const synth = await synthesizePolicyAnswer(question, citations);
      const found = citations.length > 0;
      const latencyMs = Number((performance.now() - started).toFixed(2));
      const qid = newId('qry');

      db.recordQueryLog({
        queryId: qid,
        tenantId: user.tenant_id,
        userId: user.id,
        department: user.department,
        found,
        citations,
        latencyMs,
        promptTokens: synth.promptTokens,
        completionTokens: synth.completionTokens,
        estimatedCostUsd: synth.estimatedCostUsd,
        provider: synth.provider,
        model: synth.model,
        blockedReason: null,
        createdAt: new Date().toISOString(),
      });

      metrics.queriesTotal += 1;
      if (found) metrics.queriesFoundTotal += 1;
      metrics.latencySumMs += latencyMs;
      metrics.tokensTotal += synth.promptTokens + synth.completionTokens;

      const triage = classifyTicket(question, synth.answer);
      res.json({
        query_id: qid,
        found,
        answer: synth.answer,
        citations,
        latency_ms: latencyMs,
        prompt_tokens: synth.promptTokens,
        completion_tokens: synth.completionTokens,
        estimated_cost_usd: synth.estimatedCostUsd,
        provider: synth.provider,
        model: synth.model,
        suggested_ticket: {
          title: question.slice(0, 90).trim(),
          description: `Policy inquiry needing follow-up:\n${question}\n\nAssistant summary: ${synth.answer}`,
          queue: triage.queue,
          priority: triage.priority,
          requires_approval: true,
        },
      });
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? `AI provider error: ${err.message}`
            : 'Unable to process policy request.',
      });
    }
  });

  app.get('/api/documents', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const includeAll = user.role === 'admin' || user.role === 'agent';
    const docs = db.listDocuments(user.tenant_id, user.department, includeAll);
    res.json({ documents: docs });
  });

  app.get('/api/documents/:documentId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const doc = db.getDocument(user.tenant_id, String(req.params.documentId));
    if (!doc) {
      res.status(404).json({ error: 'Policy document not found.' });
      return;
    }
    if (user.role !== 'admin' && user.role !== 'agent') {
      if (
        doc.status !== 'active' ||
        (doc.visibility !== 'all' && doc.department.toLowerCase() !== user.department.toLowerCase())
      ) {
        res.status(403).json({ error: 'You do not have access to this policy document.' });
        return;
      }
    }
    res.json({ document: doc });
  });

  function handleSaveDoc(req: AuthedRequest, res: Response) {
    const user = req.authUser!;
    if (user.role !== 'admin') {
      res.status(403).json({ error: 'Administrator permissions required to manage documents.' });
      return;
    }
    const title = sanitizeUntrustedText(String(req.body?.title ?? ''));
    const content = sanitizeUntrustedText(String(req.body?.content ?? ''));
    const category = sanitizeUntrustedText(String(req.body?.category ?? 'General')) || 'General';
    const department = sanitizeUntrustedText(String(req.body?.department ?? 'All')) || 'All';
    const visibility = String(req.body?.visibility ?? 'all');
    const status = String(req.body?.status ?? 'active');

    if (!title || !content) {
      res.status(400).json({ error: 'Document title and content are required.' });
      return;
    }
    if (visibility !== 'all' && visibility !== 'department') {
      res.status(400).json({ error: "Visibility must be 'all' or 'department'." });
      return;
    }
    if (status !== 'active' && status !== 'archived') {
      res.status(400).json({ error: "Status must be 'active' or 'archived'." });
      return;
    }

    const docIdParam = req.params.documentId ? String(req.params.documentId) : req.body?.id ? String(req.body.id) : null;
    const existing = docIdParam ? db.getDocument(user.tenant_id, docIdParam) : null;
    const now = new Date().toISOString();
    const doc = {
      id: existing ? existing.id : newId('doc'),
      tenant_id: user.tenant_id,
      title,
      category,
      department,
      visibility: visibility as 'all' | 'department',
      version: existing ? existing.version + 1 : 1,
      status: status as 'active' | 'archived',
      content,
      updated_by: user.email,
      updated_at: now,
    };

    db.upsertDocument(doc);
    if (doc.status === 'active') {
      const chunks = chunkMarkdown({
        documentId: doc.id,
        tenantId: doc.tenant_id,
        docTitle: doc.title,
        department: doc.department,
        visibility: doc.visibility,
        content: doc.content,
        updatedAt: now,
      });
      db.replaceDocumentChunks(doc.tenant_id, doc.id, chunks);
    } else {
      db.replaceDocumentChunks(doc.tenant_id, doc.id, []);
    }

    db.addAuditEntry({
      id: newId('aud'),
      tenant_id: user.tenant_id,
      actor_id: user.id,
      actor_email: user.email,
      action: existing ? 'document.updated' : 'document.created',
      resource_type: 'document',
      resource_id: doc.id,
      details: { title: doc.title, department: doc.department, version: doc.version },
      created_at: now,
    });
    res.status(existing ? 200 : 201).json({ document: doc });
  }

  app.post('/api/documents', requireAuth, handleSaveDoc);
  app.put('/api/documents/:documentId', requireAuth, handleSaveDoc);

  app.delete('/api/documents/:documentId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'admin') {
      res.status(403).json({ error: 'Administrator permissions required.' });
      return;
    }
    const docId = String(req.params.documentId);
    const doc = db.getDocument(user.tenant_id, docId);
    if (!doc) {
      res.status(404).json({ error: 'Policy document not found.' });
      return;
    }
    db.deleteDocument(user.tenant_id, docId);
    db.addAuditEntry({
      id: newId('aud'),
      tenant_id: user.tenant_id,
      actor_id: user.id,
      actor_email: user.email,
      action: 'document.deleted',
      resource_type: 'document',
      resource_id: docId,
      details: { title: doc.title },
      created_at: new Date().toISOString(),
    });
    res.json({ ok: true });
  });

  app.post('/api/documents/reindex', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'admin') {
      res.status(403).json({ error: 'Administrator permissions required.' });
      return;
    }
    const docs = db.listDocuments(user.tenant_id, user.department, true);
    const now = new Date().toISOString();
    let totalChunks = 0;
    for (const doc of docs) {
      if (doc.status === 'active') {
        const chunks = chunkMarkdown({
          documentId: doc.id,
          tenantId: doc.tenant_id,
          docTitle: doc.title,
          department: doc.department,
          visibility: doc.visibility,
          content: doc.content,
          updatedAt: now,
        });
        db.replaceDocumentChunks(doc.tenant_id, doc.id, chunks);
        totalChunks += chunks.length;
      } else {
        db.replaceDocumentChunks(doc.tenant_id, doc.id, []);
      }
    }
    db.addAuditEntry({
      id: newId('aud'),
      tenant_id: user.tenant_id,
      actor_id: user.id,
      actor_email: user.email,
      action: 'document.reindexed',
      resource_type: 'index',
      resource_id: user.tenant_id,
      details: { documents: docs.length, chunks: totalChunks },
      created_at: now,
    });
    res.json({ indexed_chunks: totalChunks });
  });

  app.post('/api/tickets/draft', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const title = sanitizeUntrustedText(String(req.body?.title ?? ''));
    const description = sanitizeUntrustedText(String(req.body?.description ?? ''));
    if (!title || !description) {
      res.status(400).json({ error: 'Title and description are required to draft a ticket.' });
      return;
    }
    const triage = classifyTicket(title, description);
    const candidate = new Set(tokenize(`${title} ${description}`));
    const openTickets = db.listOpenTickets(user.tenant_id).filter((t) => t.requester_id === user.id);
    const dup = openTickets.find(
      (t) => jaccard(candidate, new Set(tokenize(`${t.title} ${t.description}`))) >= 0.65
    );
    res.json({
      draft: {
        title,
        description,
        queue: triage.queue,
        priority: triage.priority,
        requires_approval: true,
        duplicate_warning: dup
          ? `Similar open ticket found (${dup.id}: ${dup.title}).`
          : null,
        existing_ticket_id: dup ? dup.id : null,
      },
    });
  });

  app.get('/api/tickets', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const requesterFilter = user.role === 'admin' || user.role === 'agent' ? null : user.id;
    res.json({ tickets: db.listTickets(user.tenant_id, requesterFilter) });
  });

  app.post('/api/tickets', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (!req.body?.approved) {
      res.status(400).json({ error: 'Explicit user approval is required before creating a ticket.' });
      return;
    }
    const title = sanitizeUntrustedText(String(req.body?.title ?? ''));
    const description = sanitizeUntrustedText(String(req.body?.description ?? ''));
    if (!title || !description) {
      res.status(400).json({ error: 'Ticket title and description are required.' });
      return;
    }

    const candidate = new Set(tokenize(`${title} ${description}`));
    const openTickets = db.listOpenTickets(user.tenant_id).filter((t) => t.requester_id === user.id);
    const dup = openTickets.find(
      (t) => jaccard(candidate, new Set(tokenize(`${t.title} ${t.description}`))) >= 0.65
    );
    if (dup && !req.body?.confirm_duplicate) {
      res.status(409).json({
        error: `Possible duplicate of open ticket ${dup.id}: '${dup.title}'.`,
        details: { existing_ticket_id: dup.id, existing_title: dup.title },
      });
      return;
    }

    const triage = classifyTicket(title, description);
    const now = new Date().toISOString();
    const ticket = {
      id: newId('tkt'),
      tenant_id: user.tenant_id,
      requester_id: user.id,
      requester_name: user.full_name,
      requester_department: user.department,
      title,
      description,
      queue: sanitizeUntrustedText(String(req.body?.queue ?? '')) || triage.queue,
      priority: (req.body?.priority || triage.priority) as 'low' | 'medium' | 'high' | 'urgent',
      status: 'open' as const,
      assigned_to: null,
      resolution_note: '',
      source_query_id: req.body?.source_query_id ? String(req.body.source_query_id) : null,
      created_at: now,
      updated_at: now,
    };
    db.createTicket(ticket);
    metrics.ticketsCreatedTotal += 1;
    db.addAuditEntry({
      id: newId('aud'),
      tenant_id: user.tenant_id,
      actor_id: user.id,
      actor_email: user.email,
      action: 'ticket.created',
      resource_type: 'ticket',
      resource_id: ticket.id,
      details: { queue: ticket.queue, priority: ticket.priority },
      created_at: now,
    });
    res.status(201).json({ ticket });
  });

  app.patch('/api/tickets/:ticketId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'admin' && user.role !== 'agent') {
      res.status(403).json({ error: 'Support Agent or Administrator permissions required.' });
      return;
    }
    const existing = db.getTicket(user.tenant_id, String(req.params.ticketId));
    if (!existing) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }
    const now = new Date().toISOString();
    const updated = {
      ...existing,
      status: (req.body?.status || existing.status) as typeof existing.status,
      queue: req.body?.queue ? sanitizeUntrustedText(String(req.body.queue)) : existing.queue,
      priority: (req.body?.priority || existing.priority) as typeof existing.priority,
      assigned_to:
        req.body?.assigned_to !== undefined
          ? req.body.assigned_to
            ? sanitizeUntrustedText(String(req.body.assigned_to))
            : null
          : existing.assigned_to,
      resolution_note:
        req.body?.resolution_note !== undefined
          ? sanitizeUntrustedText(String(req.body.resolution_note))
          : existing.resolution_note,
      updated_at: now,
    };
    db.updateTicket(updated);
    db.addAuditEntry({
      id: newId('aud'),
      tenant_id: user.tenant_id,
      actor_id: user.id,
      actor_email: user.email,
      action: 'ticket.updated',
      resource_type: 'ticket',
      resource_id: updated.id,
      details: { status: updated.status, queue: updated.queue },
      created_at: now,
    });
    res.json({ ticket: updated });
  });

  app.get('/api/feedback', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const filterUser = user.role === 'admin' || user.role === 'agent' ? null : user.id;
    res.json({ feedback: db.listFeedback(user.tenant_id, filterUser) });
  });

  app.post('/api/feedback', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const queryLogId = String(req.body?.query_log_id ?? '');
    const rating = Number(req.body?.rating ?? 0);
    const helpful = Boolean(req.body?.helpful ?? true);
    const comment = sanitizeUntrustedText(String(req.body?.comment ?? '')).slice(0, 600);

    if (rating < 1 || rating > 5) {
      res.status(400).json({ error: 'Rating must be between 1 and 5.' });
      return;
    }
    const qlog = db.getQueryLog(user.tenant_id, queryLogId);
    if (!qlog) {
      res.status(404).json({ error: 'Referenced query log not found.' });
      return;
    }
    const now = new Date().toISOString();
    const entry = {
      id: newId('fbk'),
      tenant_id: user.tenant_id,
      query_log_id: queryLogId,
      user_id: user.id,
      user_name: user.full_name,
      rating,
      helpful,
      comment,
      cited_docs: qlog.citations.map((c) => `${c.doc_title} § ${c.section_title}`),
      status: 'open' as const,
      reviewed_by: null,
      created_at: now,
      reviewed_at: null,
    };
    db.createFeedback(entry);
    db.addAuditEntry({
      id: newId('aud'),
      tenant_id: user.tenant_id,
      actor_id: user.id,
      actor_email: user.email,
      action: 'feedback.submitted',
      resource_type: 'feedback',
      resource_id: entry.id,
      details: { rating, helpful },
      created_at: now,
    });
    res.status(201).json({ feedback: entry });
  });

  app.post('/api/feedback/:feedbackId/review', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'admin') {
      res.status(403).json({ error: 'Administrator permissions required to review feedback.' });
      return;
    }
    const now = new Date().toISOString();
    const ok = db.markFeedbackReviewed(
      user.tenant_id,
      String(req.params.feedbackId),
      user.email,
      now
    );
    if (!ok) {
      res.status(404).json({ error: 'Feedback entry not found.' });
      return;
    }
    db.addAuditEntry({
      id: newId('aud'),
      tenant_id: user.tenant_id,
      actor_id: user.id,
      actor_email: user.email,
      action: 'feedback.reviewed',
      resource_type: 'feedback',
      resource_id: String(req.params.feedbackId),
      details: {},
      created_at: now,
    });
    res.json({ ok: true });
  });

  app.get('/api/admin/dashboard', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'admin') {
      res.status(403).json({ error: 'Administrator permissions required.' });
      return;
    }
    const stats = db.getAdminStats(user.tenant_id);
    const mode = getActiveProviderMode();
    const budget = Number(process.env.MONTHLY_TOKEN_BUDGET || 2000000);
    res.json({
      stats,
      monthly_token_budget: budget,
      provider: mode.provider,
      model: mode.model,
      embedding_provider: (process.env.EMBEDDING_PROVIDER ?? 'offline').trim() || 'offline',
      health: { database: db.healthCheck(), status: 'healthy' },
      audit_logs: db.listAuditEntries(user.tenant_id, 40),
    });
  });

  const distDir = path.resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`PolicyDesk server running on http://0.0.0.0:${port}`);
  });
}

startServer();
