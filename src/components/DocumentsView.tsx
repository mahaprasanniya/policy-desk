import React, { useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, Search, Trash2, Edit3, AlertCircle, CheckCircle2 } from 'lucide-react';
import { api, ApiError } from '../api';
import type { AuthUser, PolicyDocument } from '../types';

interface DocumentsViewProps {
  user: AuthUser;
  initialDocId?: string | null;
}

export const DocumentsView: React.FC<DocumentsViewProps> = ({ user, initialDocId }) => {
  const [docs, setDocs] = useState<PolicyDocument[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialDocId ?? null);
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('All');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const [editing, setEditing] = useState<{
    id?: string;
    title: string;
    category: string;
    department: string;
    visibility: 'all' | 'department';
    status: 'active' | 'archived';
    content: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);

  const isAdmin = user.role === 'admin';

  async function loadDocuments() {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listDocuments();
      setDocs(res.documents);
      if (initialDocId && res.documents.some((d) => d.id === initialDocId)) {
        setSelectedId(initialDocId);
      } else if (!selectedId && res.documents.length > 0) {
        setSelectedId(res.documents[0].id);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load policy documents.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDocuments();
  }, [initialDocId]);

  const departments = useMemo(() => {
    const set = new Set(docs.map((d) => d.department));
    return ['All', ...Array.from(set).sort()];
  }, [docs]);

  const filtered = useMemo(() => {
    return docs.filter((d) => {
      const matchesDept = deptFilter === 'All' || d.department === deptFilter;
      const q = search.trim().toLowerCase();
      const matchesSearch =
        !q ||
        d.title.toLowerCase().includes(q) ||
        d.category.toLowerCase().includes(q) ||
        d.content.toLowerCase().includes(q);
      return matchesDept && matchesSearch;
    });
  }, [docs, deptFilter, search]);

  const selectedDoc = useMemo(
    () => docs.find((d) => d.id === selectedId) ?? filtered[0] ?? null,
    [docs, selectedId, filtered]
  );

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!editing || saving) return;
    setSaving(true);
    setError(null);
    setBanner(null);
    try {
      const res = await api.saveDocument(editing);
      setBanner(
        `"${res.document.title}" (v${res.document.version}) saved and search index updated.`
      );
      setEditing(null);
      await loadDocuments();
      setSelectedId(res.document.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save document.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(doc: PolicyDocument) {
    setError(null);
    setBanner(null);
    try {
      await api.deleteDocument(doc.id);
      setBanner(`Deleted "${doc.title}" and removed its indexed chunks.`);
      setSelectedId(null);
      await loadDocuments();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete document.');
    }
  }

  async function handleReindex() {
    setError(null);
    setBanner(null);
    try {
      const res = await api.reindexDocuments();
      setBanner(`Reindexed ${res.indexed_chunks} policy section chunks.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to reindex policies.');
    }
  }

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-1 items-center gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter policy titles or text..."
              className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
            />
          </div>
          <select
            aria-label="Filter by department"
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
          >
            {departments.map((d) => (
              <option key={d} value={d}>
                {d === 'All' ? 'All Departments' : d}
              </option>
            ))}
          </select>
        </div>

        {isAdmin && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleReindex}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Reindex Search</span>
            </button>
            <button
              type="button"
              onClick={() =>
                setEditing({
                  title: '',
                  category: 'Workplace',
                  department: 'All',
                  visibility: 'all',
                  status: 'active',
                  content: '## Overview\nEnter policy rules here.',
                })
              }
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C68] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0B3B52] cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Policy</span>
            </button>
          </div>
        )}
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

      {/* Editor Panel (Admin) */}
      {editing && isAdmin && (
        <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900">
              {editing.id ? 'Edit Policy Document' : 'Add Policy Document'}
            </h3>
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700">Title</label>
              <input
                type="text"
                required
                value={editing.title}
                onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Category</label>
              <input
                type="text"
                required
                value={editing.category}
                onChange={(e) => setEditing({ ...editing, category: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Department</label>
              <input
                type="text"
                required
                value={editing.department}
                onChange={(e) => setEditing({ ...editing, department: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Access Visibility</label>
              <select
                value={editing.visibility}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    visibility: e.target.value as 'all' | 'department',
                  })
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="all">All organization employees</option>
                <option value="department">Restricted to department</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Status</label>
              <select
                value={editing.status}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    status: e.target.value as 'active' | 'archived',
                  })
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="active">Active (Indexed)</option>
                <option value="archived">Archived (Excluded from search)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Policy Markdown Content (use ## Headings for section citations)
            </label>
            <textarea
              rows={8}
              required
              value={editing.content}
              onChange={(e) => setEditing({ ...editing, content: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular text-xs"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="submit"
              disabled={saving}
              className="min-h-[40px] rounded-lg bg-[#0F4C68] px-4 py-2 text-sm font-medium text-white hover:bg-[#0B3B52] disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Saving & Indexing...' : 'Save & Update Index'}
            </button>
          </div>
        </form>
      )}

      {/* Split Document Browser + Reader */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
          {loading ? (
            <div className="p-6 text-sm text-slate-500">Loading policies...</div>
          ) : filtered.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">
              No matching policy documents accessible for your account.
            </div>
          ) : (
            filtered.map((doc) => {
              const active = selectedDoc?.id === doc.id;
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => setSelectedId(doc.id)}
                  className={`w-full text-left p-4 transition-colors cursor-pointer ${
                    active ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 truncate">
                      {doc.title}
                    </span>
                    <span className="font-mono-tabular text-[11px] text-slate-500 shrink-0">
                      v{doc.version}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {doc.category} · {doc.department} ·{' '}
                    {doc.visibility === 'department' ? 'Department Only' : 'Org-Wide'}
                    {doc.status === 'archived' ? ' · Archived' : ''}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
          {selectedDoc ? (
            <div>
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200">
                <div>
                  <h3 className="text-lg font-bold text-slate-900">{selectedDoc.title}</h3>
                  <div className="mt-1 text-xs text-slate-500">
                    {selectedDoc.category} · {selectedDoc.department} · Version{' '}
                    <span className="font-mono-tabular">{selectedDoc.version}</span> · Updated by{' '}
                    {selectedDoc.updated_by}
                  </div>
                </div>
                {isAdmin && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setEditing({
                          id: selectedDoc.id,
                          title: selectedDoc.title,
                          category: selectedDoc.category,
                          department: selectedDoc.department,
                          visibility: selectedDoc.visibility,
                          status: selectedDoc.status,
                          content: selectedDoc.content,
                        })
                      }
                      className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(selectedDoc)}
                      className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="mt-5 space-y-4 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                {selectedDoc.content}
              </div>
            </div>
          ) : (
            <div className="text-sm text-slate-500">Select a policy document to read.</div>
          )}
        </div>
      </div>
    </div>
  );
};
