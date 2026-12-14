import React, { useEffect, useState } from 'react';
import { AlertCircle, Clock3, Redo2, RotateCcw, Undo2, X } from 'lucide-react';
import {
  DatasetHistoryState,
  DatasetVersion,
  getDatasetHistory,
  MAX_DATASET_VERSIONS,
} from '../core/workspaceHistory';
import { useTheme } from '../core/theme';

interface DatasetHistoryModalProps {
  isOpen: boolean;
  datasetId: string | null;
  datasetName: string;
  onClose: () => void;
  onMoveHistory: (datasetId: string, direction: 'undo' | 'redo') => Promise<void>;
  onRestoreVersion: (datasetId: string, versionId: string) => Promise<void>;
}

export const DatasetHistoryModal: React.FC<DatasetHistoryModalProps> = ({
  isOpen,
  datasetId,
  datasetName,
  onClose,
  onMoveHistory,
  onRestoreVersion,
}) => {
  const { theme } = useTheme();
  const [history, setHistory] = useState<DatasetHistoryState | null>(null);
  const [loading, setLoading] = useState(false);
  const [actionPending, setActionPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !datasetId) return;
    let active = true;
    setLoading(true);
    setError(null);
    getDatasetHistory(datasetId)
      .then((result) => {
        if (active) setHistory(result);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, datasetId]);

  if (!isOpen || !datasetId) return null;

  const performAction = async (action: () => Promise<void>) => {
    setActionPending(true);
    setError(null);
    try {
      await action();
      setHistory(await getDatasetHistory(datasetId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setActionPending(false);
    }
  };

  const panelClass = theme === 'light'
    ? 'bg-white border-[#D4DFD3] text-stone-900'
    : 'bg-[#101917] border-stone-800 text-stone-100';
  const mutedClass = theme === 'light' ? 'text-stone-600' : 'text-stone-400';
  const versions = history?.versions ?? [];

  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="dataset-history-title"
        className={`flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border shadow-2xl ${panelClass}`}
      >
        <header className="flex items-start justify-between border-b border-current/10 p-5">
          <div>
            <h2 id="dataset-history-title" className="font-display text-lg font-bold">Version history</h2>
            <p className={`mt-1 truncate text-sm ${mutedClass}`}>{datasetName}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close version history" className="rounded-lg p-2 hover:bg-current/10">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex flex-wrap gap-2 border-b border-current/10 p-4">
          <button
            type="button"
            disabled={!history?.canUndo || actionPending || loading}
            onClick={() => void performAction(() => onMoveHistory(datasetId, 'undo'))}
            className="inline-flex items-center gap-2 rounded-lg border border-current/15 px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Undo2 className="h-4 w-4" /> Undo
          </button>
          <button
            type="button"
            disabled={!history?.canRedo || actionPending || loading}
            onClick={() => void performAction(() => onMoveHistory(datasetId, 'redo'))}
            className="inline-flex items-center gap-2 rounded-lg border border-current/15 px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Redo2 className="h-4 w-4" /> Redo
          </button>
          <span className={`ml-auto self-center text-xs ${mutedClass}`}>
            {versions.length} of {MAX_DATASET_VERSIONS} versions retained
          </span>
        </div>

        {error && (
          <div role="alert" className="mx-4 mt-4 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-500">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {loading ? (
            <p className={`py-8 text-center text-sm ${mutedClass}`}>Loading versions…</p>
          ) : versions.length === 0 ? (
            <p className={`py-8 text-center text-sm ${mutedClass}`}>No saved versions for this dataset yet.</p>
          ) : (
            <ol className="space-y-2">
              {versions.map((version: DatasetVersion) => {
                const isCurrent = version.id === history?.currentVersionId;
                return (
                  <li key={version.id} className={`rounded-xl border p-3 ${isCurrent ? 'border-emerald-500/50 bg-emerald-500/5' : 'border-current/10'}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold">Version {version.revision}</span>
                          {isCurrent && <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-500">Current</span>}
                        </div>
                        <p className="mt-1 text-sm">{version.label}</p>
                        <p className={`mt-1 flex items-center gap-1 text-xs ${mutedClass}`}>
                          <Clock3 className="h-3 w-3" />
                          {new Date(version.createdAt).toLocaleString()}
                          <span className="mx-1">·</span>
                          {version.dataset.featureCount.toLocaleString()} features
                          {version.dataset.detectedCRS?.code ? ` · ${version.dataset.detectedCRS.code}` : ''}
                        </p>
                      </div>
                      {!isCurrent && (
                        <button
                          type="button"
                          disabled={actionPending}
                          onClick={() => void performAction(() => onRestoreVersion(datasetId, version.id))}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-current/15 px-2.5 py-2 text-xs hover:bg-current/5 disabled:opacity-40"
                        >
                          <RotateCcw className="h-3.5 w-3.5" /> Restore
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </section>
    </div>
  );
};
