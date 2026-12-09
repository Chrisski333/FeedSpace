import { useState } from 'react';
import type { ReportReason, UPost, UProfile } from '../api/types';
import { report } from '../lib/actions';
import { errorMessage, toast } from '../state/ui';
import { Modal } from './ui';

const REASONS: { id: ReportReason; label: string; desc: string }[] = [
  { id: 'spam', label: 'Spam', desc: 'Werbung, Massennachrichten, Betrug' },
  { id: 'violation', label: 'Regelverstoß', desc: 'Verstößt gegen die Serverregeln oder Gesetze' },
  { id: 'misleading', label: 'Irreführend', desc: 'Falschinformationen, Identitätsdiebstahl' },
  { id: 'sexual', label: 'Unerwünschte sexuelle Inhalte', desc: 'Nicht oder falsch gekennzeichnet' },
  { id: 'rude', label: 'Belästigung / Hass', desc: 'Beleidigungen, Hetze, Mobbing' },
  { id: 'other', label: 'Sonstiges', desc: 'Ein anderes Problem' },
];

export function ReportDialog({ sourceId, target, onClose }: { sourceId: string; target: { post?: UPost; profile?: UProfile }; onClose: () => void }) {
  const [reason, setReason] = useState<ReportReason>('spam');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={target.post ? 'Beitrag melden' : 'Konto melden'}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Abbrechen
          </button>
          <button
            className="btn danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await report(sourceId, target, reason, comment);
                onClose();
              } catch (e) {
                toast(errorMessage(e), 'error');
              } finally {
                setBusy(false);
              }
            }}
          >
            Melden
          </button>
        </>
      }
    >
      <div className="modal-body" onClick={(e) => e.stopPropagation()}>
        <div className="stack">
          {REASONS.map((r) => (
            <label key={r.id} className="row" style={{ alignItems: 'flex-start', cursor: 'pointer' }}>
              <input type="radio" name="reason" checked={reason === r.id} onChange={() => setReason(r.id)} style={{ marginTop: 4 }} />
              <span>
                <span className="bold">{r.label}</span>
                <br />
                <span className="small muted">{r.desc}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="field mt">
          <label htmlFor="report-comment">Weitere Informationen (optional)</label>
          <textarea id="report-comment" className="textarea" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} />
        </div>
      </div>
    </Modal>
  );
}
