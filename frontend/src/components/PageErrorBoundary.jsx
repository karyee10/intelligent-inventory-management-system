import { Component } from "react";

export class PageErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error("A screen failed to draw:", error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="page-container">
        <div className="error-container page-crash">
          <h2>This page could not be shown</h2>
          <p>Something went wrong while drawing it. Nothing was saved or changed.</p>
          <pre>{String(this.state.error?.message || this.state.error)}</pre>
          <div className="page-crash-actions">
            <button type="button" className="btn btn-primary" onClick={() => window.history.back()}>
              Go back
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => window.location.reload()}>
              Reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}
