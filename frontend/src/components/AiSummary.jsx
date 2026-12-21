import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import { api } from "../api/client";
import { Icon } from "./Icon";
import { formatTimeAgo } from "../utils/formatters";

const TONE_LABEL = { critical: "Urgent", warning: "Attention", info: "Note", good: "Fine" };

function writtenWhen(iso) {
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return formatTimeAgo(iso).toLowerCase();
}

export function AiSummary({ className = "" }) {
  const navigate = useNavigate();
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const fetchSummary = useCallback(async (refresh) => {
    try {
      setSummary(await api.get(`/api/assistant/summary${refresh ? "?refresh=true" : ""}`));
      setError(null);
    } catch (err) {
      setError(err.message || "The summary could not be written just now.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchSummary(false);
  }, [fetchSummary]);

  const load = (refresh) => {
    setRefreshing(true);
    setError(null);
    fetchSummary(refresh);
  };

  return (
    <div className={`dashboard-card ai-summary-card ${className}`.trim()}>
      <div className="card-header">
        <div>
          <h2 className="card-title ai-summary-title">
            <span className="ai-summary-badge">
              <Icon name="sparkles" size={14} />
            </span>
            AI Summary
          </h2>
          {summary && !loading && <p className="card-subtitle">Updated {writtenWhen(summary.generated_at)}</p>}
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm ai-summary-refresh"
          onClick={() => load(true)}
          disabled={loading || refreshing}
          title="Write a new summary"
          aria-label="Write a new summary"
        >
          <Icon name="refresh" size={14} className={refreshing ? "is-spinning" : ""} />
        </button>
      </div>

      {loading || (refreshing && !summary) ? (
        <div className="ai-summary-loading" aria-live="polite">
          <span className="ai-summary-shimmer is-headline" />
          <span className="ai-summary-shimmer" />
          <span className="ai-summary-shimmer" />
          <span className="ai-summary-shimmer is-short" />
          <span className="ai-summary-loading-text">Reading your inventory records…</span>
        </div>
      ) : error && !summary ? (
        <div className="ai-summary-error">
          <p>{error}</p>
          <div className="ai-summary-error-actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => load(false)}>
              Try again
            </button>
            <button type="button" className="btn btn-link btn-sm" onClick={() => navigate("/alerts?status=active")}>
              View alerts instead →
            </button>
          </div>
        </div>
      ) : (
        <>
          {summary.stale && (
            <p className="ai-summary-stale">
              <Icon name="info" size={13} /> Written before your latest changes. A new summary could not be written
              just now.
            </p>
          )}
          {error && <p className="ai-summary-stale">{error}</p>}

          {summary.headline && (
            <p className="ai-summary-headline" title={summary.headline}>
              {summary.headline}
            </p>
          )}

          <ul className="ai-summary-points">
            {summary.points.map((point, index) => {
              const content = (
                <>
                  <span className={`alert-row-mark sev-${point.tone}`} aria-hidden="true" />
                  <span className="ai-summary-point-text" title={point.text}>
                    <span className="sr-only">{TONE_LABEL[point.tone]}: </span>
                    {point.text}
                  </span>
                  {point.product_id && <Icon name="chevronRight" size={15} className="alert-row-chevron" />}
                </>
              );
              return (
                <li key={index}>

                  {point.product_id ? (
                    <button
                      type="button"
                      className="ai-summary-point is-link"
                      onClick={() => navigate(`/products/${point.product_id}`)}
                      title={`Open ${point.sku}`}
                    >
                      {content}
                    </button>
                  ) : (
                    <div className="ai-summary-point">{content}</div>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="ai-summary-footer">
            <button type="button" className="btn btn-link btn-sm" onClick={() => navigate("/ai-assistant")}>
              <Icon name="sparkles" size={13} /> Ask a follow-up
            </button>
            <button type="button" className="btn btn-link btn-sm" onClick={() => navigate("/alerts?status=active")}>
              View all alerts →
            </button>
          </div>
        </>
      )}
    </div>
  );
}
