import crypto from 'node:crypto';

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'do', 'for', 'from',
  'how', 'i', 'if', 'in', 'is', 'it', 'my', 'of', 'on', 'or', 'our', 'policy',
  'the', 'to', 'what', 'when', 'where', 'which', 'who', 'with', 'you', 'your',
]);

export interface ChunkRecord {
  id: string;
  document_id: string;
  tenant_id: string;
  doc_title: string;
  department: string;
  visibility: string;
  section_title: string;
  chunk_index: number;
  content: string;
  tokens: string[];
  embedding: number[];
  updated_at: string;
}

export interface CitationResult {
  document_id: string;
  doc_title: string;
  section_title: string;
  department: string;
  excerpt: string;
  score: number;
}

export function tokenize(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return words.filter((w) => w.length > 1 && !STOPWORDS.has(w));
}

export function deterministicEmbed(text: string, dims = 64): number[] {
  const vec = new Array<number>(dims).fill(0);
  const tokens = tokenize(text);
  if (tokens.length === 0) return vec;
  for (const token of tokens) {
    const parts = [token];
    if (token.length >= 4) {
      for (let i = 0; i <= token.length - 3; i += 1) {
        parts.push(token.slice(i, i + 3));
      }
    }
    for (const item of parts) {
      const digest = crypto.createHash('sha256').update(item).digest();
      const idx = digest.readUInt32BE(0) % dims;
      const sign = (digest[4] & 1) === 0 ? 1 : -1;
      vec[idx] += sign;
    }
  }
  const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0));
  if (norm === 0) return vec;
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return Math.max(0, dot / (Math.sqrt(na) * Math.sqrt(nb)));
}

export function chunkMarkdown(params: {
  documentId: string;
  tenantId: string;
  docTitle: string;
  department: string;
  visibility: string;
  content: string;
  updatedAt: string;
}): ChunkRecord[] {
  const lines = params.content.split(/\r?\n/);
  const sections: Array<[string, string[]]> = [];
  let currentSection = 'Overview';
  let currentLines: string[] = [];

  for (const line of lines) {
    const match = line.match(/^#{1,3}\s+(.+?)\s*$/);
    if (match) {
      if (currentLines.some((ln) => ln.trim().length > 0)) {
        sections.push([currentSection, currentLines]);
      }
      currentSection = match[1].trim();
      currentLines = [];
    } else {
      currentLines.push(line);
    }
  }
  if (currentLines.some((ln) => ln.trim().length > 0)) {
    sections.push([currentSection, currentLines]);
  }
  if (sections.length === 0 && params.content.trim()) {
    sections.push(['Overview', [params.content.trim()]]);
  }

  const chunks: ChunkRecord[] = [];
  sections.forEach(([secTitle, secLines], idx) => {
    const secText = secLines.join('\n').trim();
    if (!secText) return;
    const indexText = `${params.docTitle} ${secTitle} ${secText}`;
    chunks.push({
      id: `${params.documentId}::chunk::${idx}`,
      document_id: params.documentId,
      tenant_id: params.tenantId,
      doc_title: params.docTitle,
      department: params.department,
      visibility: params.visibility,
      section_title: secTitle,
      chunk_index: idx,
      content: secText,
      tokens: tokenize(indexText),
      embedding: deterministicEmbed(indexText),
      updated_at: params.updatedAt,
    });
  });
  return chunks;
}

export function hybridSearch(params: {
  query: string;
  queryEmbedding: number[];
  chunks: ChunkRecord[];
  topK?: number;
  minScore?: number;
}): CitationResult[] {
  const { query, queryEmbedding, chunks, topK = 4, minScore = 0.34 } = params;
  if (!chunks.length) return [];
  const queryTokens = tokenize(query);
  if (!queryTokens.length) return [];

  const nDocs = chunks.length;
  const df = new Map<string, number>();
  let totalLen = 0;
  for (const chunk of chunks) {
    totalLen += Math.max(1, chunk.tokens.length);
    for (const tok of new Set(chunk.tokens)) {
      df.set(tok, (df.get(tok) ?? 0) + 1);
    }
  }
  const avgLen = totalLen / Math.max(1, nDocs);
  const qSet = new Set(queryTokens);
  const k1 = 1.4;
  const b = 0.75;

  const scored: Array<{ score: number; chunk: ChunkRecord }> = [];
  for (const chunk of chunks) {
    const tfCounts = new Map<string, number>();
    for (const tok of chunk.tokens) {
      tfCounts.set(tok, (tfCounts.get(tok) ?? 0) + 1);
    }
    const dl = Math.max(1, chunk.tokens.length);
    let bm25 = 0;
    let matchedTerms = 0;

    for (const term of qSet) {
      const tf = tfCounts.get(term) ?? 0;
      if (tf > 0) {
        matchedTerms += 1;
        const docFreq = df.get(term) ?? 0;
        const idf = Math.log(1 + (nDocs - docFreq + 0.5) / (docFreq + 0.5));
        const denom = tf + k1 * (1 - b + b * (dl / avgLen));
        bm25 += idf * ((tf * (k1 + 1)) / Math.max(1e-6, denom));
      }
    }

    const lexicalScore = bm25 > 0 ? 1 - Math.exp(-0.35 * bm25) : 0;
    const coverage = matchedTerms / Math.max(1, qSet.size);
    const headingTokens = new Set(tokenize(`${chunk.doc_title} ${chunk.section_title}`));
    let headingMatches = 0;
    for (const term of qSet) {
      if (headingTokens.has(term)) headingMatches += 1;
    }
    const headingOverlap = headingMatches / Math.max(1, qSet.size);
    const vecScore = cosineSimilarity(queryEmbedding, chunk.embedding);
    const combined =
      0.45 * lexicalScore + 0.25 * coverage + 0.20 * vecScore + 0.10 * headingOverlap;

    const minCoverage = qSet.size >= 3 ? 0.40 : 0.50;
    if (matchedTerms > 0 && coverage >= minCoverage && combined >= minScore) {
      scored.push({ score: combined, chunk });
    }
  }

  scored.sort((a, bItem) => bItem.score - a.score);
  return scored.slice(0, topK).map(({ score, chunk }) => {
    const flat = chunk.content.trim().replace(/\s+/g, ' ');
    const excerpt = flat.length > 280 ? `${flat.slice(0, 277).trimEnd()}...` : flat;
    return {
      document_id: chunk.document_id,
      doc_title: chunk.doc_title,
      section_title: chunk.section_title,
      department: chunk.department,
      excerpt,
      score: Number(score.toFixed(4)),
    };
  });
}
