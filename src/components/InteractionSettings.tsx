import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getClient } from '../api/registry';
import type { UPost } from '../api/types';
import { errorMessage, toast } from '../state/ui';
import { Loading, Modal, Switch } from './ui';

/**
 * Bluesky: nachträglich festlegen, wer auf einen eigenen Beitrag antworten und
 * ihn zitieren darf (Threadgate und Postgate).
 */
export function InteractionSettingsDialog({ post, onClose }: { post: UPost; onClose: () => void }) {
  const client = getClient(post.sourceId);
  const current = useQuery({ queryKey: ['interactionSettings', post.id], queryFn: () => client.getInteractionSettings!(post), gcTime: 0 });
  const lists = useQuery({ queryKey: ['lists', post.sourceId], queryFn: () => client.getLists() });
  const [mode, setMode] = useState<'everyone' | 'nobody' | 'some'>('everyone');
  const [rules, setRules] = useState<string[]>([]);
  const [quotesDisabled, setQuotesDisabled] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const s = current.data;
    if (!s) return;
    setMode(s.replies === null ? 'everyone' : s.replies.length ? 'some' : 'nobody');
    setRules(s.replies ?? []);
    setQuotesDisabled(s.quotesDisabled);
  }, [current.data]);

  const toggle = (r: string) => setRules((prev) => (prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r]));
  const curated = (lists.data ?? []).filter((l) => l.purpose !== 'moderation' && l.purpose !== 'reference');

  const save = async () => {
    setBusy(true);
    try {
      const replies = mode === 'everyone' ? null : mode === 'nobody' ? [] : rules;
      await client.setInteractionSettings!(post, { replies, quotesDisabled });
      toast('Einstellungen gespeichert', 'success');
      onClose();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const option = (id: string, label: string) => (
    <label key={id} className="check-row">
      <input type="checkbox" checked={rules.includes(id)} onChange={() => toggle(id)} /> {label}
    </label>
  );

  return (
    <Modal
      title="Wer darf interagieren?"
      size="sm"
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={busy || !current.data || (mode === 'some' && !rules.length)} onClick={save}>
          Speichern
        </button>
      }
    >
      {current.isLoading ? (
        <Loading />
      ) : (
        <div className="modal-body">
          <div className="field-label">Antworten erlaubt für</div>
          <div className="chips mt">
            <button className={`chip${mode === 'everyone' ? ' active' : ''}`} onClick={() => setMode('everyone')}>
              Alle
            </button>
            <button className={`chip${mode === 'nobody' ? ' active' : ''}`} onClick={() => setMode('nobody')}>
              Niemanden
            </button>
            <button className={`chip${mode === 'some' ? ' active' : ''}`} onClick={() => setMode('some')}>
              Ausgewählte
            </button>
          </div>
          {mode === 'some' && (
            <div className="mt">
              {option('mention', 'Erwähnte Personen')}
              {option('following', 'Personen, denen du folgst')}
              {option('followers', 'Deine Follower')}
              {curated.map((l) => option(`list:${l.id}`, `Liste „${l.name}“`))}
            </div>
          )}
          <div className="row mt">
            <span className="grow">Zitieren erlauben</span>
            <Switch checked={!quotesDisabled} onChange={(v) => setQuotesDisabled(!v)} label="Zitieren erlauben" />
          </div>
          <p className="hint">Gilt sofort für neue Antworten und Zitate. Bestehende Antworten bleiben erhalten; einzelne kannst du über ihr Menü ausblenden.</p>
        </div>
      )}
    </Modal>
  );
}
