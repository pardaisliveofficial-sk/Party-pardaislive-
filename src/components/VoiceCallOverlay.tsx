import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Crown,
  Mic,
  MicOff,
  Phone,
  PhoneIncoming,
  PhoneOff,
  UserRound,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { IAgoraRTCClient, ILocalAudioTrack, IRemoteAudioTrack } from 'agora-rtc-sdk-ng';
import { api, resolveMediaUrl } from '../lib/apiClient';
import { auth } from '../firebase';
import {
  createLiveAgoraClient,
  createProductionMicTrack,
  isMicPermissionDeniedError,
  joinAgoraChannelSafely,
  registerRemoteAudioTrack,
  safeLeaveAgoraClient,
  unlockAgoraAudioPlayback,
  unregisterRemoteAudioTrack,
} from '../lib/agoraClient';
import { realtimeClient } from '../lib/realtimeClient';
import { VerifiedBadge } from './VerifiedBadge';

export interface VoiceCallPeer {
  uid: string;
  displayName: string;
  photoURL?: string;
  level?: number;
  vipLabel?: string;
  verifiedTag?: boolean;
}

export interface ActiveVoiceCall {
  callId: string;
  channel: string;
  direction: 'outgoing' | 'incoming';
  phase: 'ringing' | 'connecting' | 'connected';
  peer: VoiceCallPeer;
  startedAtMs?: number;
  connectedAtMs?: number;
  peerMuted?: boolean;
}

interface Props {
  activeCall: ActiveVoiceCall | null;
  onUpdateCall: (updater: (prev: ActiveVoiceCall | null) => ActiveVoiceCall | null) => void;
  onCallFinished?: (info: {
    callId: string;
    peerUid: string;
    peerName: string;
    reason: 'ended' | 'declined' | 'missed' | 'busy' | 'cancelled';
    durationSec: number;
    direction: 'outgoing' | 'incoming';
  }) => void;
  notify: (msg: string) => void;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function VoiceCallOverlay({
  activeCall,
  onUpdateCall,
  onCallFinished,
  notify,
}: Props) {
  const [minimized, setMinimized] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [speakerLoud, setSpeakerLoud] = useState(true);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [audioHint, setAudioHint] = useState('');

  const agoraClientRef = useRef<IAgoraRTCClient | null>(null);
  const micTrackRef = useRef<ILocalAudioTrack | null>(null);
  const remoteTracksRef = useRef<Map<string | number, IRemoteAudioTrack>>(new Map());
  const joinedChannelRef = useRef<string>('');
  const toneTimerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const ringTimeoutRef = useRef<number | null>(null);
  const endingRef = useRef(false);
  const activeCallRef = useRef<ActiveVoiceCall | null>(activeCall);

  const stopRingtones = useCallback(() => {
    if (toneTimerRef.current !== null) {
      window.clearInterval(toneTimerRef.current);
      toneTimerRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        void audioCtxRef.current.close();
      } catch {
        // ignore
      }
      audioCtxRef.current = null;
    }
    try {
      navigator.vibrate?.(0);
    } catch {
      // ignore
    }
  }, []);

  const cleanupAgoraAudio = useCallback(async () => {
    joinedChannelRef.current = '';
    remoteTracksRef.current.forEach((tr) => unregisterRemoteAudioTrack(tr));
    remoteTracksRef.current.clear();
    const mic = micTrackRef.current;
    micTrackRef.current = null;
    if (mic) {
      try {
        mic.stop();
      } catch {
        // ignore
      }
      try {
        mic.close();
      } catch {
        // ignore
      }
    }
    const client = agoraClientRef.current;
    agoraClientRef.current = null;
    await safeLeaveAgoraClient(client);
  }, []);

  useEffect(() => {
    activeCallRef.current = activeCall;
    if (!activeCall) {
      setMinimized(false);
      setMicMuted(false);
      setSpeakerLoud(true);
      setElapsedSec(0);
      setAudioHint('');
      endingRef.current = false;
      stopRingtones();
      if (ringTimeoutRef.current !== null) {
        window.clearTimeout(ringTimeoutRef.current);
        ringTimeoutRef.current = null;
      }
      void cleanupAgoraAudio();
    }
  }, [activeCall, cleanupAgoraAudio, stopRingtones]);

  // Cleanup everything on unmount
  useEffect(() => {
    return () => {
      stopRingtones();
      if (ringTimeoutRef.current !== null) {
        window.clearTimeout(ringTimeoutRef.current);
        ringTimeoutRef.current = null;
      }
      void cleanupAgoraAudio();
    };
  }, [cleanupAgoraAudio, stopRingtones]);

  // Play soft Web Audio ringtone (incoming) or ringback (outgoing) during 'ringing' phase
  useEffect(() => {
    stopRingtones();
    if (!activeCall || activeCall.phase !== 'ringing') return;

    const playBurst = () => {
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = audioCtxRef.current || new AudioCtx();
        audioCtxRef.current = ctx;
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => undefined);
        }
        const now = ctx.currentTime;
        const gain = ctx.createGain();
        gain.connect(ctx.destination);
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        osc1.type = 'sine';
        osc2.type = 'sine';
        if (activeCall.direction === 'incoming') {
          // Gentle two-note chime for incoming call
          osc1.frequency.setValueAtTime(523.25, now);
          osc2.frequency.setValueAtTime(659.25, now);
          gain.gain.setValueAtTime(0.001, now);
          gain.gain.exponentialRampToValueAtTime(0.09, now + 0.05);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
          osc1.connect(gain);
          osc2.connect(gain);
          osc1.start(now);
          osc2.start(now);
          osc1.stop(now + 0.68);
          osc2.stop(now + 0.68);
          try {
            navigator.vibrate?.([260, 180, 260]);
          } catch {
            // ignore
          }
        } else {
          // Soft US-style ringback for outgoing call
          osc1.frequency.setValueAtTime(440, now);
          osc2.frequency.setValueAtTime(480, now);
          gain.gain.setValueAtTime(0.001, now);
          gain.gain.exponentialRampToValueAtTime(0.035, now + 0.04);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
          osc1.connect(gain);
          osc2.connect(gain);
          osc1.start(now);
          osc2.start(now);
          osc1.stop(now + 0.92);
          osc2.stop(now + 0.92);
        }
      } catch {
        // Ignore audio autoplay restrictions until user interacts
      }
    };

    playBurst();
    toneTimerRef.current = window.setInterval(
      playBurst,
      activeCall.direction === 'incoming' ? 2200 : 3200,
    );

    return () => {
      stopRingtones();
    };
  }, [activeCall?.callId, activeCall?.phase, activeCall?.direction, stopRingtones]);

  // Elapsed timer when connected
  useEffect(() => {
    if (!activeCall || activeCall.phase !== 'connected') {
      setElapsedSec(0);
      return;
    }
    const base = activeCall.connectedAtMs || Date.now();
    const tick = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [activeCall?.callId, activeCall?.phase, activeCall?.connectedAtMs]);

  const finishCallLocally = useCallback(
    async (
      reason: 'ended' | 'declined' | 'missed' | 'busy' | 'cancelled',
      notifyServer = true,
    ) => {
      const current = activeCallRef.current;
      if (!current || endingRef.current) return;
      endingRef.current = true;

      stopRingtones();
      if (ringTimeoutRef.current !== null) {
        window.clearTimeout(ringTimeoutRef.current);
        ringTimeoutRef.current = null;
      }

      const durationSec =
        current.phase === 'connected' && current.connectedAtMs
          ? Math.max(1, Math.floor((Date.now() - current.connectedAtMs) / 1000))
          : 0;

      await cleanupAgoraAudio();

      if (notifyServer) {
        try {
          if (reason === 'declined' || reason === 'busy') {
            realtimeClient.sendCallDecline(current.peer.uid, current.callId, reason);
          } else if (reason === 'missed' || reason === 'cancelled') {
            realtimeClient.sendCallCancel(current.peer.uid, current.callId);
          } else {
            realtimeClient.sendCallEnd(current.peer.uid, current.callId, durationSec);
          }
          const firebaseToken = await auth.currentUser?.getIdToken().catch(() => '');
          if (firebaseToken) {
            if (reason === 'declined' || reason === 'busy') {
              void api
                .post('/api/chat/call/respond', {
                  firebaseToken,
                  callId: current.callId,
                  action: reason === 'busy' ? 'busy' : 'decline',
                  targetUid: current.peer.uid,
                  channel: current.channel,
                })
                .catch(() => undefined);
            } else {
              void api
                .post('/api/chat/call/end', {
                  firebaseToken,
                  callId: current.callId,
                  targetUid: current.peer.uid,
                  reason: reason === 'cancelled' ? 'missed' : reason,
                  durationSec,
                })
                .catch(() => undefined);
            }
          }
        } catch {
          // ignore cleanup errors
        }
      }

      onUpdateCall(() => null);
      onCallFinished?.({
        callId: current.callId,
        peerUid: current.peer.uid,
        peerName: current.peer.displayName,
        reason,
        durationSec,
        direction: current.direction,
      });
    },
    [cleanupAgoraAudio, onCallFinished, onUpdateCall, stopRingtones],
  );

  // 45s ring timeout if unanswered
  useEffect(() => {
    if (ringTimeoutRef.current !== null) {
      window.clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = null;
    }
    if (!activeCall || activeCall.phase !== 'ringing') return;
    ringTimeoutRef.current = window.setTimeout(() => {
      if (activeCallRef.current?.callId === activeCall.callId && activeCallRef.current.phase === 'ringing') {
        notify(
          activeCall.direction === 'outgoing'
            ? `${activeCall.peer.displayName} did not answer.`
            : 'Missed voice call.',
        );
        void finishCallLocally('missed', activeCall.direction === 'outgoing');
      }
    }, 45_000);
    return () => {
      if (ringTimeoutRef.current !== null) {
        window.clearTimeout(ringTimeoutRef.current);
        ringTimeoutRef.current = null;
      }
    };
  }, [activeCall?.callId, activeCall?.phase, activeCall?.direction, activeCall?.peer.displayName, finishCallLocally, notify]);

  // Connect Agora Audio when call enters 'connecting' or 'connected'
  const joinAgoraVoiceChannel = useCallback(
    async (call: ActiveVoiceCall) => {
      if (!call.channel || joinedChannelRef.current === call.channel) return;
      joinedChannelRef.current = call.channel;
      setAudioHint('Connecting voice audio…');

      try {
        const firebaseToken = await auth.currentUser?.getIdToken();
        if (!firebaseToken) throw new Error('Please sign in first.');

        const tokenRes = await api.post('/api/agora/token', {
          firebaseToken,
          channel: call.channel,
          role: 'publisher',
        });
        const rtc = tokenRes.data || {};
        if (!rtc.appId || !rtc.token) {
          throw new Error('Voice call server token unavailable.');
        }

        if (activeCallRef.current?.callId !== call.callId) return;

        const client = createLiveAgoraClient();
        agoraClientRef.current = client;

        const subscribePeerAudio = async (user: any) => {
          try {
            await client.subscribe(user, 'audio');
            const track = user.audioTrack as IRemoteAudioTrack | undefined;
            if (track) {
              remoteTracksRef.current.set(user.uid, track);
              registerRemoteAudioTrack(track);
              unlockAgoraAudioPlayback();
              track.setVolume(speakerLoud ? 100 : 45);
              track.play();
            }
          } catch {
            // ignore transient subscribe error
          }
        };

        client.on('user-published', async (user, mediaType) => {
          if (mediaType !== 'audio') return;
          await subscribePeerAudio(user);
        });

        client.on('user-unpublished', (user, mediaType) => {
          if (mediaType === 'audio') {
            unregisterRemoteAudioTrack(remoteTracksRef.current.get(user.uid));
            remoteTracksRef.current.delete(user.uid);
          }
        });

        client.on('user-left', (user) => {
          unregisterRemoteAudioTrack(remoteTracksRef.current.get(user.uid));
          remoteTracksRef.current.delete(user.uid);
          // If the other side leaves the channel after connected, end gracefully
          if (activeCallRef.current?.callId === call.callId && activeCallRef.current.phase === 'connected') {
            notify('Call ended.');
            void finishCallLocally('ended', false);
          }
        });

        await client.setClientRole('host');
        const joinOutcome = await joinAgoraChannelSafely(
          client,
          {
            appId: rtc.appId,
            channel: rtc.channel || call.channel,
            token: rtc.token,
            uid: rtc.uid,
            fallbackRtc: (rtc as any).fallbackRtc || null,
          },
          { role: 'host' },
        );
        if (!joinOutcome.ok) {
          throw new Error(joinOutcome.message);
        }

        if (activeCallRef.current?.callId !== call.callId) {
          await cleanupAgoraAudio();
          return;
        }

        // Subscribe to any peer already publishing audio in this channel
        for (const existingPeer of client.remoteUsers || []) {
          if (existingPeer?.hasAudio) {
            await subscribePeerAudio(existingPeer);
          }
        }

        try {
          const micTrack = await createProductionMicTrack();
          if (activeCallRef.current?.callId !== call.callId) {
            micTrack.stop();
            micTrack.close();
            await cleanupAgoraAudio();
            return;
          }
          await micTrack.setEnabled(true);
          await client.publish([micTrack]);
          micTrackRef.current = micTrack;
          setMicMuted(false);
          setAudioHint('');
        } catch (micErr) {
          setMicMuted(true);
          setAudioHint('Tap Mic button below to enable your microphone.');
          notify(
            isMicPermissionDeniedError(micErr)
              ? 'Please allow microphone access to speak on this call.'
              : 'Tap Mic to activate your microphone.',
          );
        }

        onUpdateCall((prev) =>
          prev && prev.callId === call.callId
            ? { ...prev, phase: 'connected', connectedAtMs: prev.connectedAtMs || Date.now() }
            : prev,
        );
      } catch (err) {
        joinedChannelRef.current = '';
        notify(err instanceof Error ? err.message : 'Could not connect voice call audio.');
        void finishCallLocally('ended', true);
      }
    },
    [cleanupAgoraAudio, finishCallLocally, notify, onUpdateCall, speakerLoud],
  );

  useEffect(() => {
    if (!activeCall) return;
    if (activeCall.phase === 'connecting' || activeCall.phase === 'connected') {
      void joinAgoraVoiceChannel(activeCall);
    }
  }, [activeCall?.callId, activeCall?.phase, joinAgoraVoiceChannel]);

  const handleAcceptIncoming = async () => {
    if (!activeCall || activeCall.direction !== 'incoming') return;
    stopRingtones();
    onUpdateCall((prev) =>
      prev && prev.callId === activeCall.callId
        ? { ...prev, phase: 'connecting' }
        : prev,
    );
    realtimeClient.sendCallAccept(activeCall.peer.uid, activeCall.callId, activeCall.channel);
    try {
      const firebaseToken = await auth.currentUser?.getIdToken().catch(() => '');
      if (firebaseToken) {
        await api
          .post('/api/chat/call/respond', {
            firebaseToken,
            callId: activeCall.callId,
            action: 'accept',
            targetUid: activeCall.peer.uid,
            channel: activeCall.channel,
          })
          .catch(() => undefined);
      }
    } catch {
      // ignore
    }
  };

  const handleToggleMute = async () => {
    unlockAgoraAudioPlayback();
    const nextMuted = !micMuted;
    const client = agoraClientRef.current;

    if (!nextMuted) {
      let track = micTrackRef.current;
      const ended = track?.getMediaStreamTrack?.()?.readyState === 'ended';
      if (!track || ended) {
        if (track) {
          try { track.stop(); } catch { /* ignore */ }
          try { track.close(); } catch { /* ignore */ }
          micTrackRef.current = null;
        }
        try {
          track = await createProductionMicTrack();
          await track.setEnabled(true);
          if (client && client.connectionState === 'CONNECTED') {
            await client.setClientRole('host');
            await client.publish([track]);
          }
          micTrackRef.current = track;
          setAudioHint('');
        } catch (err) {
          setMicMuted(true);
          notify(
            isMicPermissionDeniedError(err)
              ? 'Microphone permission blocked — allow microphone in device/browser settings.'
              : 'Could not enable microphone. Tap Mic again.',
          );
          return;
        }
      } else {
        try {
          await track.setEnabled(true);
          if (client && client.connectionState === 'CONNECTED' && !client.localTracks.includes(track)) {
            await client.publish([track]);
          }
          setAudioHint('');
        } catch {
          // ignore
        }
      }
      setMicMuted(false);
    } else {
      setMicMuted(true);
      if (micTrackRef.current) {
        try {
          await micTrackRef.current.setEnabled(false);
        } catch {
          // ignore
        }
      }
    }

    if (activeCall) {
      realtimeClient.sendCallMute(activeCall.peer.uid, activeCall.callId, nextMuted);
    }
  };

  const handleToggleSpeaker = () => {
    const nextLoud = !speakerLoud;
    setSpeakerLoud(nextLoud);
    remoteTracksRef.current.forEach((track) => {
      try {
        track.setVolume(nextLoud ? 100 : 45);
      } catch {
        // ignore
      }
    });
  };

  if (!activeCall) return null;

  const peerPhoto = activeCall.peer.photoURL ? resolveMediaUrl(activeCall.peer.photoURL) : '';
  const statusLabel =
    activeCall.phase === 'ringing'
      ? activeCall.direction === 'incoming'
        ? 'Incoming Voice Call…'
        : 'Calling…'
      : activeCall.phase === 'connecting'
        ? 'Connecting audio…'
        : activeCall.peerMuted
          ? `${formatDuration(elapsedSec)} · Peer muted`
          : formatDuration(elapsedSec);

  if (minimized && activeCall.phase !== 'ringing') {
    return (
      <div
        className="pp-call-mini-bar"
        role="button"
        tabIndex={0}
        onClick={() => setMinimized(false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') setMinimized(false);
        }}
      >
        <span className="pp-call-mini-dot" />
        <div className="pp-call-mini-meta">
          <b>{activeCall.peer.displayName}</b>
          <small>{statusLabel}</small>
        </div>
        <button
          type="button"
          className={`pp-call-mini-btn ${micMuted ? 'muted' : ''}`}
          aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
          onClick={(e) => {
            e.stopPropagation();
            void handleToggleMute();
          }}
        >
          {micMuted ? <MicOff size={15} /> : <Mic size={15} />}
        </button>
        <button
          type="button"
          className="pp-call-mini-btn end"
          aria-label="End voice call"
          onClick={(e) => {
            e.stopPropagation();
            void finishCallLocally('ended', true);
          }}
        >
          <PhoneOff size={15} />
        </button>
      </div>
    );
  }

  return (
    <div className="pp-call-backdrop" role="dialog" aria-modal="true" aria-label="Voice Call">
      <section className="pp-call-sheet">
        <div className="pp-call-top-row">
          <span className="pp-call-brand">
            <Phone size={13} /> PARDAIS VOICE CALL
          </span>
          {activeCall.phase !== 'ringing' && (
            <button
              type="button"
              className="pp-call-minimize-btn"
              onClick={() => setMinimized(true)}
              aria-label="Minimize call"
            >
              <ChevronDown size={18} />
            </button>
          )}
        </div>

        <div className="pp-call-peer-stage">
          <div className={`pp-call-avatar-rings ${activeCall.phase}`}>
            <span className="pp-call-ring r1" />
            <span className="pp-call-ring r2" />
            <div className="pp-call-avatar">
              {peerPhoto ? (
                <img src={peerPhoto} alt={activeCall.peer.displayName} referrerPolicy="no-referrer" />
              ) : (
                <UserRound size={42} />
              )}
            </div>
          </div>

          <div className="pp-call-peer-name">
            <h2>{activeCall.peer.displayName}</h2>
            <VerifiedBadge verified={activeCall.peer.verifiedTag} size="sm" />
            {typeof activeCall.peer.level === 'number' && (
              <span className="pp-lvl-chip">Lv.{activeCall.peer.level}</span>
            )}
            {activeCall.peer.vipLabel && (
              <span className="pp-vip-chip has-vip">
                <Crown size={10} /> {activeCall.peer.vipLabel}
              </span>
            )}
          </div>

          <p className={`pp-call-status ${activeCall.phase}`}>{statusLabel}</p>
          {audioHint && <small className="pp-call-hint">{audioHint}</small>}
        </div>

        {activeCall.phase === 'ringing' && activeCall.direction === 'incoming' ? (
          <div className="pp-call-actions incoming">
            <button
              type="button"
              className="pp-call-action-btn decline"
              onClick={() => void finishCallLocally('declined', true)}
            >
              <span>
                <PhoneOff size={24} />
              </span>
              <small>Decline</small>
            </button>
            <button
              type="button"
              className="pp-call-action-btn accept"
              onClick={() => void handleAcceptIncoming()}
            >
              <span>
                <PhoneIncoming size={24} />
              </span>
              <small>Answer</small>
            </button>
          </div>
        ) : (
          <div className="pp-call-actions active">
            <button
              type="button"
              className={`pp-call-action-btn control ${micMuted ? 'toggled' : ''}`}
              onClick={() => void handleToggleMute()}
            >
              <span>{micMuted ? <MicOff size={22} /> : <Mic size={22} />}</span>
              <small>{micMuted ? 'Unmute' : 'Mute'}</small>
            </button>

            <button
              type="button"
              className="pp-call-action-btn decline"
              onClick={() =>
                void finishCallLocally(
                  activeCall.phase === 'ringing' ? 'cancelled' : 'ended',
                  true,
                )
              }
            >
              <span>
                <PhoneOff size={24} />
              </span>
              <small>{activeCall.phase === 'ringing' ? 'Cancel' : 'End Call'}</small>
            </button>

            <button
              type="button"
              className={`pp-call-action-btn control ${speakerLoud ? 'loud' : ''}`}
              onClick={handleToggleSpeaker}
            >
              <span>{speakerLoud ? <Volume2 size={22} /> : <VolumeX size={22} />}</span>
              <small>{speakerLoud ? 'Speaker' : 'Quiet'}</small>
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
