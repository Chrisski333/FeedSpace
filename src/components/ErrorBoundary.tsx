import { Component, type ReactNode } from 'react';
import { Icon } from '../icons/Icon';

interface State {
  error: Error | null;
}

/**
 * Fängt Fehler in der Oberfläche ab und zeigt eine Fehlermeldung statt einer
 * leeren Seite. „key“ (z. B. der aktuelle Pfad) setzt die Anzeige beim Navigieren zurück.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    console.error('Fehler in der Oberfläche:', error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="empty" role="alert">
        <Icon name="warning" />
        <h3>Hier ist etwas schiefgelaufen</h3>
        <p>Dieser Bereich konnte nicht angezeigt werden. Der Rest der App funktioniert weiter.</p>
        <pre className="small" style={{ whiteSpace: 'pre-wrap', textAlign: 'left', maxWidth: 520, margin: '0 auto 16px', color: 'var(--muted)' }}>
          {error.message}
        </pre>
        <div className="row" style={{ justifyContent: 'center' }}>
          <button className="btn outline" onClick={() => this.setState({ error: null })}>
            Erneut versuchen
          </button>
          <button className="btn primary" onClick={() => (location.href = '/')}>
            Zur Startseite
          </button>
        </div>
      </div>
    );
  }
}
