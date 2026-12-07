from __future__ import annotations

import hashlib
import math
import re
from collections import Counter

from app.domain import Citation, DocumentChunk

_STOPWORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "by",
        "can",
        "do",
        "for",
        "from",
        "how",
        "i",
        "if",
        "in",
        "is",
        "it",
        "my",
        "of",
        "on",
        "or",
        "our",
        "policy",
        "the",
        "to",
        "what",
        "when",
        "where",
        "which",
        "who",
        "with",
        "you",
        "your",
    }
)


def tokenize(text: str) -> list[str]:
    words = re.findall(r"[a-z0-9]+", text.lower())
    return [w for w in words if len(w) > 1 and w not in _STOPWORDS]


def deterministic_embed(text: str, dims: int = 64) -> list[float]:
    vec = [0.0] * dims
    tokens = tokenize(text)
    if not tokens:
        return vec
    for token in tokens:
        # Unigram + character trigram projection for lexical robustness
        parts = [token]
        if len(token) >= 4:
            parts.extend(token[i : i + 3] for i in range(len(token) - 2))
        for item in parts:
            digest = hashlib.blake2b(item.encode("utf-8"), digest_size=8).digest()
            idx = int.from_bytes(digest[:4], "big") % dims
            sign = 1.0 if (digest[4] & 1) == 0 else -1.0
            vec[idx] += sign
    norm = math.sqrt(sum(v * v for v in vec))
    if norm == 0.0:
        return vec
    return [round(v / norm, 6) for v in vec]


def cosine_similarity(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b, strict=False))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return max(0.0, dot / (na * nb))


def chunk_markdown(
    *,
    document_id: str,
    tenant_id: str,
    doc_title: str,
    department: str,
    visibility: str,
    content: str,
    updated_at: str,
    embedder_fn=deterministic_embed,
) -> list[DocumentChunk]:
    lines = content.splitlines()
    sections: list[tuple[str, list[str]]] = []
    current_section = "Overview"
    current_lines: list[str] = []

    for line in lines:
        heading_match = re.match(r"^#{1,3}\s+(.+?)\s*$", line)
        if heading_match:
            if any(ln.strip() for ln in current_lines):
                sections.append((current_section, current_lines))
            current_section = heading_match.group(1).strip()
            current_lines = []
        else:
            current_lines.append(line)

    if any(ln.strip() for ln in current_lines):
        sections.append((current_section, current_lines))

    if not sections and content.strip():
        sections.append(("Overview", [content.strip()]))

    chunks: list[DocumentChunk] = []
    for idx, (sec_title, sec_lines) in enumerate(sections):
        sec_text = "\n".join(sec_lines).strip()
        if not sec_text:
            continue
        index_text = f"{doc_title} {sec_title} {sec_text}"
        tokens = tokenize(index_text)
        embedding = embedder_fn(index_text)
        chunks.append(
            DocumentChunk(
                id=f"{document_id}::chunk::{idx}",
                document_id=document_id,
                tenant_id=tenant_id,
                doc_title=doc_title,
                department=department,
                visibility=visibility,
                section_title=sec_title,
                chunk_index=idx,
                content=sec_text,
                tokens=tokens,
                embedding=embedding,
                updated_at=updated_at,
            )
        )
    return chunks


def hybrid_search(
    *,
    query: str,
    query_embedding: list[float],
    chunks: list[DocumentChunk],
    top_k: int = 4,
    min_score: float = 0.34,
) -> list[Citation]:
    if not chunks:
        return []
    query_tokens = tokenize(query)
    if not query_tokens:
        return []

    # Document frequency for BM25-style IDF
    n_docs = len(chunks)
    df: Counter[str] = Counter()
    avg_len = sum(max(1, len(c.tokens)) for c in chunks) / max(1, n_docs)
    for chunk in chunks:
        for tok in set(chunk.tokens):
            df[tok] += 1

    q_set = set(query_tokens)
    scored: list[tuple[float, DocumentChunk]] = []
    k1 = 1.4
    b = 0.75

    for chunk in chunks:
        tf_counts = Counter(chunk.tokens)
        dl = max(1, len(chunk.tokens))
        bm25 = 0.0
        matched_terms = 0
        for term in q_set:
            tf = tf_counts.get(term, 0)
            if tf > 0:
                matched_terms += 1
                idf = math.log(1.0 + (n_docs - df[term] + 0.5) / (df[term] + 0.5))
                denom = tf + k1 * (1.0 - b + b * (dl / avg_len))
                bm25 += idf * ((tf * (k1 + 1.0)) / max(1e-6, denom))

        # Normalize lexical score smoothly to [0, 1]
        lexical_score = 1.0 - math.exp(-0.35 * bm25) if bm25 > 0 else 0.0
        coverage = matched_terms / max(1, len(q_set))

        # Exact title/section boost
        heading_tokens = set(tokenize(f"{chunk.doc_title} {chunk.section_title}"))
        heading_overlap = len(q_set & heading_tokens) / max(1, len(q_set))

        vec_score = cosine_similarity(query_embedding, chunk.embedding)
        combined = 0.45 * lexical_score + 0.25 * coverage + 0.20 * vec_score + 0.10 * heading_overlap

        min_coverage = 0.40 if len(q_set) >= 3 else 0.50
        if matched_terms > 0 and coverage >= min_coverage and combined >= min_score:
            scored.append((combined, chunk))

    scored.sort(key=lambda item: item[0], reverse=True)
    results: list[Citation] = []
    for score, chunk in scored[:top_k]:
        excerpt = chunk.content.strip().replace("\n", " ")
        if len(excerpt) > 280:
            excerpt = excerpt[:277].rstrip() + "..."
        results.append(
            Citation(
                document_id=chunk.document_id,
                doc_title=chunk.doc_title,
                section_title=chunk.section_title,
                department=chunk.department,
                excerpt=excerpt,
                score=round(score, 4),
            )
        )
    return results
