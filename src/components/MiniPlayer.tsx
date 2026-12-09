import { useEffect, useRef, useState } from 'react';
import { Icon } from '../icons/Icon';
import { usePlayer } from '../state/player';
import { formatDuration } from '../lib/time';

/** Dauerhafter Audio-Player (Podcasts, Audio-Anhänge) – läuft beim Navigieren weiter */
export function MiniPlayer() {
  const { track, playing, setPlaying, stop, positions, savePosition } = usePlayer();
  const ref = useRef<HTMLAudioElement>(null);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState(1);

  useEffect(() => {
    const a = ref.current;
    if (!a || !track) return;
    a.src = track.url;
    const start = positions[track.url];
    if (start && start > 5) a.currentTime = start - 2;
    a.play().catch(() => setPlaying(false));
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.subtitle,
        artwork: track.artwork ? [{ src: track.artwork, sizes: '512x512' }] : [],
      });
      navigator.mediaSession.setActionHandler('seekbackward', () => (a.currentTime -= 15));
      navigator.mediaSession.setActionHandler('seekforward', () => (a.currentTime += 30));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.url]);

  useEffect(() => {
    const a = ref.current;
    if (!a || !track) return;
    if (playing && a.paused) a.play().catch(() => setPlaying(false));
    if (!playing && !a.paused) a.pause();
  }, [playing, track, setPlaying]);

  useEffect(() => {
    if (ref.current) ref.current.playbackRate = rate;
  }, [rate]);

  if (!track) return null;
  return (
    <div className="mini-player" role="region" aria-label="Audio-Player">
      <audio
        ref={ref}
        onTimeUpdate={(e) => {
          const t = e.currentTarget.currentTime;
          setTime(t);
          if (Math.floor(t) % 10 === 0) savePosition(track.url, t);
        }}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => savePosition(track.url, 0)}
      />
      {track.artwork ? <img className="art" src={track.artwork} alt="" referrerPolicy="no-referrer" /> : <span className="art" />}
      <div className="meta">
        <div className="t" title={track.title}>
          {track.link ? (
            <a href={track.link} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>
              {track.title}
            </a>
          ) : (
            track.title
          )}
        </div>
        <div className="progress">
          <span>{formatDuration(time)}</span>
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={1}
            value={time}
            onChange={(e) => {
              if (ref.current) ref.current.currentTime = Number(e.target.value);
            }}
            aria-label="Position"
          />
          <span>{formatDuration(duration)}</span>
        </div>
      </div>
      <button className="icon-btn sm" onClick={() => ref.current && (ref.current.currentTime -= 15)} aria-label="15 Sekunden zurück">
        <Icon name="skip-back" size={20} />
      </button>
      <button className="round-play" onClick={() => setPlaying(!playing)} aria-label={playing ? 'Pause' : 'Abspielen'} style={{ width: 40, height: 40 }}>
        <Icon name={playing ? 'pause' : 'play'} size={18} />
      </button>
      <button className="icon-btn sm" onClick={() => ref.current && (ref.current.currentTime += 30)} aria-label="30 Sekunden vor">
        <Icon name="skip-forward" size={20} />
      </button>
      <button className="btn sm ghost desktop-only" onClick={() => setRate(rate >= 2 ? 0.8 : Math.round((rate + 0.2) * 10) / 10)} title="Geschwindigkeit">
        {rate}×
      </button>
      <button
        className="icon-btn sm"
        onClick={() => {
          if (ref.current) savePosition(track.url, ref.current.currentTime);
          stop();
        }}
        aria-label="Player schließen"
      >
        <Icon name="close" size={18} />
      </button>
    </div>
  );
}
