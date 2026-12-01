import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Clock3,
  Crown,
  MessageCircle,
  Search,
  Send,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import { api, resolveMediaUrl } from './lib/apiClient';
import { auth } from './firebase';
import { VerifiedBadge } from './components/VerifiedBadge';

export type ChatPerson = {
  uid: string;
  displayName: string;
  username: string;
  photoURL: string;
  publicId: string;
  level: number;
  vipLabel: string;
  verifiedTag?: boolean;
  isFollowing?: boolean;
  followsMe?: boolean;
  isFriend?: boolean;
  relationship?: 'none' | 'following' | 'friends';
  chatStatus?: 'none' | 'chat' | 'pending_outgoing' | 'pending_incoming';
  lastMessage?: string;
  requestId?: string;
  direction?: 'incoming' | 'outgoing';
};

type Message = { id: string; fromUid: string; text: string; createdAt: string };

type VisitProfilePayload = {
  id: string;
  uid: string;
  username: string;
  name: string;
  level: number;
  vip: string;
  dp: string;
  verifiedTag?: boolean;
  relationship?: 'none' | 'following' | 'friends';
};

type Props = {
  notify: (message: string) => void;
  onVisitProfile?: (member: VisitProfilePayload) => void;
  initialTarget?: ChatPerson | null;
  onClearInitialTarget?: () => void;
};

export default function ChatScreen({
  notify,
  onVisitProfile,
  initialTarget,
  onClearInitialTarget,
}: Props) {
  const [tab, setTab] = useState<'Chats' | 'Requests'>('Chats');
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const [directory, setDirectory] = useState<ChatPerson[]>([]);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [chats, setChats] = useState<ChatPerson[]>([]);
  const [requests, setRequests] = useState<ChatPerson[]>([]);
  const [active, setActive] = useState<ChatPerson | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [requestTarget, setRequestTarget] = useState<ChatPerson | null>(null);
  const [requestText, setRequestText] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  const token = async () => {
    if (!auth.currentUser) throw new Error('Please sign in first.');
    return auth.currentUser.getIdToken();
  };

  const loadInbox = useCallback(async () => {
    try {
      const firebaseToken = await token();
      const r = await api.post('/api/chat/inbox', { firebaseToken });
      setChats(Array.isArray(r.data?.chats) ? r.data.chats : []);
      setRequests(Array.isArray(r.data?.requests) ? r.data.requests : []);
      setErrorText('');
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : 'Could not load chats.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDirectory = useCallback(async () => {
    if (!auth.currentUser) return;
    setDirectoryLoading(true);
    try {
      const firebaseToken = await token();
      const r = await api.post('/api/people/search', {
        firebaseToken,
        query: '',
        limit: 500,
      });
      setDirectory(Array.isArray(r.data?.users) ? r.data.users : []);
    } catch {
      setDirectory([]);
    } finally {
      setDirectoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInbox();
    const t = window.setInterval(() => void loadInbox(), 8000);
    return () => window.clearInterval(t);
  }, [loadInbox]);

  useEffect(() => {
    if (!searchExpanded && !query.trim()) return;
    if (directory.length === 0) {
      void loadDirectory();
    }
  }, [searchExpanded, query, directory.length, loadDirectory]);

  const loadMessages = useCallback(
    async (person: ChatPerson) => {
      setActive(person);
      setMessages([]);
      try {
        const firebaseToken = await token();
        const r = await api.post('/api/chat/messages', {
          firebaseToken,
          targetUid: person.uid,
        });
        setMessages(Array.isArray(r.data?.messages) ? r.data.messages : []);
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Could not load messages.');
      }
    },
    [notify]
  );

  // Handle opening a chat or message request directly from Global Search / Visited Profile
  useEffect(() => {
    if (!initialTarget || !initialTarget.uid) return;
    const existingChat = chats.find((c) => c.uid === initialTarget.uid);
    if (existingChat || initialTarget.chatStatus === 'chat') {
      void loadMessages(existingChat || initialTarget);
    } else if (initialTarget.chatStatus === 'pending_incoming') {
      setTab('Requests');
      notify(`${initialTarget.displayName} sent you a message request. Tap Accept to start chatting.`);
    } else if (initialTarget.chatStatus === 'pending_outgoing') {
      setTab('Requests');
      notify(`Waiting for ${initialTarget.displayName} to accept your message request.`);
    } else {
      setRequestTarget(initialTarget);
      setRequestText('');
    }
    onClearInitialTarget?.();
  }, [initialTarget, chats, loadMessages, notify, onClearInitialTarget]);

  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(async () => {
      try {
        const firebaseToken = await token();
        const r = await api.post('/api/chat/messages', {
          firebaseToken,
          targetUid: active.uid,
        });
        setMessages(Array.isArray(r.data?.messages) ? r.data.messages : []);
      } catch {
        // ignore transient poll error
      }
    }, 4000);
    return () => window.clearInterval(t);
  }, [active?.uid]);

  const chatUidSet = useMemo(() => new Set(chats.map((c) => c.uid)), [chats]);
  const incomingByUid = useMemo(() => {
    const m = new Map<string, ChatPerson>();
    requests.forEach((r) => {
      if (r.direction === 'incoming') m.set(r.uid, r);
    });
    return m;
  }, [requests]);
  const outgoingUidSet = useMemo(
    () => new Set(requests.filter((r) => r.direction === 'outgoing').map((r) => r.uid)),
    [requests]
  );

  const filteredDirectory = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = directory.filter((p) => {
      if (!q) return true;
      return [p.displayName, p.username, p.publicId, p.uid].some((v) =>
        String(v || '').toLowerCase().includes(q)
      );
    });
    return list;
  }, [directory, query]);

  const submitMessageRequest = async (person: ChatPerson, customText?: string) => {
    setBusy(true);
    try {
      const firebaseToken = await token();
      const text =
        (customText || '').trim() ||
        'Hi! I would like to connect with you on Pardais Party.';
      const res = await api.post('/api/chat/request', {
        firebaseToken,
        targetUid: person.uid,
        text,
      });
      setRequestTarget(null);
      setRequestText('');
      await loadInbox();
      if (searchExpanded) void loadDirectory();
      if (res.data?.chat) {
        notify('Chat opened!');
        await loadMessages(person);
      } else {
        notify(`Message request sent to ${person.displayName}. Chat begins once accepted.`);
        setTab('Requests');
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not send request.');
    } finally {
      setBusy(false);
    }
  };

  const respond = async (person: ChatPerson, action: 'accept' | 'decline') => {
    if (!person.requestId) return;
    setBusy(true);
    try {
      const firebaseToken = await token();
      await api.post('/api/chat/respond', {
        firebaseToken,
        requestId: person.requestId,
        action,
      });
      notify(action === 'accept' ? 'Request accepted! Chat started.' : 'Request declined.');
      await loadInbox();
      if (searchExpanded) void loadDirectory();
      if (action === 'accept') await loadMessages(person);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not update request.');
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    if (!active || !draft.trim() || busy) return;
    setBusy(true);
    try {
      const firebaseToken = await token();
      await api.post('/api/chat/send', {
        firebaseToken,
        targetUid: active.uid,
        text: draft.trim(),
      });
      setDraft('');
      const r = await api.post('/api/chat/messages', {
        firebaseToken,
        targetUid: active.uid,
      });
      setMessages(Array.isArray(r.data?.messages) ? r.data.messages : []);
      await loadInbox();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Message could not be sent.');
    } finally {
      setBusy(false);
    }
  };

  const visitUser = (p: ChatPerson) => {
    if (!onVisitProfile) return;
    const avatarSrc = p.photoURL ? resolveMediaUrl(p.photoURL) : '';
    onVisitProfile({
      id: p.publicId || p.uid.slice(0, 8),
      uid: p.uid,
      username: p.username || 'member',
      name: p.displayName || 'Pardais Member',
      level: p.level || 1,
      vip: p.vipLabel || '',
      dp: avatarSrc,
      verifiedTag: Boolean(p.verifiedTag),
      relationship: p.relationship,
    });
  };

  const avatar = (p: ChatPerson, clickable = true) => {
    const src = p.photoURL ? resolveMediaUrl(p.photoURL) : '';
    const inner = src ? (
      <img src={src} alt={p.displayName || 'Member'} referrerPolicy="no-referrer" />
    ) : (
      <UserRound />
    );
    if (clickable && onVisitProfile) {
      return (
        <span
          role="button"
          tabIndex={0}
          className="chat-avatar chat-avatar-clickable"
          title={`Visit ${p.displayName}'s profile`}
          onClick={(e) => {
            e.stopPropagation();
            visitUser(p);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.stopPropagation();
              visitUser(p);
            }
          }}
        >
          {inner}
        </span>
      );
    }
    return <span className="chat-avatar">{inner}</span>;
  };

  const personLine = (p: ChatPerson) => (
    <span className="chat-person-label">
      <b style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
        <span>{p.displayName || 'Pardais Member'}</span>
        <VerifiedBadge verified={p.verifiedTag} size="xs" />
        <span className="pp-lvl-chip">Lv.{p.level || 1}</span>
        {p.vipLabel && (
          <span className="pp-vip-chip has-vip">
            <Crown size={9} /> {p.vipLabel}
          </span>
        )}
      </b>
      <small>
        @{p.username || 'member'} · ID {p.publicId || p.uid.slice(0, 8)}
        {p.relationship === 'friends'
          ? ' · Friends'
          : p.relationship === 'following'
            ? ' · Following'
            : ''}
      </small>
    </span>
  );

  if (active) {
    return (
      <section className="chat-page chat-thread">
        <div className="chat-thread-head">
          <button type="button" className="chat-back" onClick={() => setActive(null)}>
            ‹
          </button>
          <div
            className="chat-thread-person"
            role="button"
            tabIndex={0}
            onClick={() => visitUser(active)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') visitUser(active);
            }}
          >
            {avatar(active, false)}
            {personLine(active)}
          </div>
        </div>
        <div className="chat-thread-body">
          {messages.length ? (
            messages.map((m) => (
              <div
                key={m.id}
                className={
                  'chat-bubble-row ' + (m.fromUid === auth.currentUser?.uid ? 'mine' : '')
                }
              >
                <div className="chat-bubble">
                  {m.text}
                  <small>
                    {m.createdAt
                      ? new Date(m.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : ''}
                  </small>
                </div>
              </div>
            ))
          ) : (
            <div className="video-empty-card">
              <MessageCircle />
              <b>No messages yet</b>
              <small>Start the conversation.</small>
            </div>
          )}
        </div>
        <div className="chat-composer">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void send();
            }}
            placeholder="Write a message…"
          />
          <button
            type="button"
            className="chat-send-btn"
            disabled={!draft.trim() || busy}
            onClick={() => void send()}
          >
            <Send />
          </button>
        </div>
      </section>
    );
  }

  const showDirectory = searchExpanded || query.trim().length > 0;

  return (
    <section className="chat-page">
      <div className="chat-page-heading">
        <div>
          <span className="eyebrow">PARDAIS PARTY</span>
          <h1>Messages</h1>
          <p>Search any member ID &amp; send a message request to start chatting.</p>
        </div>
        <button
          type="button"
          className={`chat-global-search-toggle ${showDirectory ? 'active' : ''}`}
          aria-label="Global Member Search"
          onClick={() => {
            const next = !showDirectory;
            setSearchExpanded(next);
            if (next) {
              void loadDirectory();
              window.setTimeout(() => searchInputRef.current?.focus(), 60);
            } else {
              setQuery('');
            }
          }}
        >
          <Search size={17} />
          <span>{showDirectory ? 'Close' : 'Search All'}</span>
        </button>
      </div>

      <div className="chat-search-wrap">
        <Search />
        <input
          ref={searchInputRef}
          value={query}
          onFocus={() => {
            setSearchExpanded(true);
            if (directory.length === 0) void loadDirectory();
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!searchExpanded) setSearchExpanded(true);
          }}
          placeholder="Search all users by name, @username or ID…"
        />
        {(query || searchExpanded) && (
          <button
            type="button"
            aria-label="Close search"
            onClick={() => {
              setQuery('');
              setSearchExpanded(false);
            }}
          >
            <X />
          </button>
        )}
      </div>

      {requestTarget && (
        <div className="pp-inbox-req-card">
          <div className="pp-inbox-req-head">
            <div className="pp-inbox-req-user">
              {avatar(requestTarget)}
              {personLine(requestTarget)}
            </div>
            <button
              type="button"
              className="pp-inbox-req-close"
              aria-label="Cancel message request"
              onClick={() => setRequestTarget(null)}
            >
              <X size={15} />
            </button>
          </div>
          <small>
            Send a message request. Once <b>{requestTarget.displayName}</b> accepts, your chat
            will start automatically.
          </small>
          <div className="pp-inbox-req-row">
            <input
              autoFocus
              value={requestText}
              onChange={(e) => setRequestText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submitMessageRequest(requestTarget, requestText);
              }}
              placeholder="Write your first message…"
              maxLength={400}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void submitMessageRequest(requestTarget, requestText)}
            >
              <Send size={14} />
              <span>{busy ? 'Sending…' : 'Send Request'}</span>
            </button>
          </div>
        </div>
      )}

      {showDirectory && (
        <div className="chat-directory">
          <div className="chat-section-label">
            <span>
              {query.trim()
                ? `MATCHING MEMBERS · ${filteredDirectory.length}`
                : `ALL REGISTERED MEMBERS · ${filteredDirectory.length}`}
            </span>
            <small>Tap photo to visit profile</small>
          </div>
          {directoryLoading && !directory.length ? (
            <small className="chat-dir-note">Loading all Pardais Party accounts…</small>
          ) : filteredDirectory.length === 0 ? (
            <small className="chat-dir-note">No matching members found.</small>
          ) : (
            <div className="chat-directory-scroll">
              {filteredDirectory.map((p) => {
                const isChat = chatUidSet.has(p.uid) || p.chatStatus === 'chat';
                const incomingReq = incomingByUid.get(p.uid);
                const isIncoming =
                  Boolean(incomingReq) || p.chatStatus === 'pending_incoming';
                const isOutgoing =
                  outgoingUidSet.has(p.uid) || p.chatStatus === 'pending_outgoing';

                return (
                  <div className="chat-person-row" key={p.uid}>
                    {avatar(p)}
                    <div
                      className="chat-person-click-area"
                      role="button"
                      tabIndex={0}
                      onClick={() => visitUser(p)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') visitUser(p);
                      }}
                    >
                      {personLine(p)}
                    </div>
                    {isChat ? (
                      <button
                        type="button"
                        className="chat-mini-action is-chat"
                        disabled={busy}
                        onClick={() => void loadMessages(p)}
                      >
                        Open Chat
                      </button>
                    ) : isIncoming ? (
                      <button
                        type="button"
                        className="chat-mini-action is-accept"
                        disabled={busy}
                        onClick={() =>
                          void respond(
                            incomingReq || { ...p, requestId: p.requestId },
                            'accept'
                          )
                        }
                      >
                        Accept
                      </button>
                    ) : isOutgoing ? (
                      <span className="chat-mini-pill">Requested</span>
                    ) : (
                      <button
                        type="button"
                        className="chat-mini-action"
                        disabled={busy}
                        onClick={() => {
                          setRequestTarget(p);
                          setRequestText('');
                        }}
                      >
                        Message Request
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="chat-tabs">
        <button
          type="button"
          className={tab === 'Chats' ? 'active' : ''}
          onClick={() => setTab('Chats')}
        >
          Chats <span>{chats.length}</span>
        </button>
        <button
          type="button"
          className={tab === 'Requests' ? 'active' : ''}
          onClick={() => setTab('Requests')}
        >
          Requests <span>{requests.length}</span>
        </button>
      </div>

      {loading ? (
        <p>Loading messages…</p>
      ) : errorText ? (
        <p>{errorText}</p>
      ) : tab === 'Chats' ? (
        <div className="chat-list">
          {chats.map((p) => (
            <button
              type="button"
              className="chat-list-row"
              key={p.uid}
              onClick={() => void loadMessages(p)}
            >
              {avatar(p)}
              {personLine(p)}
              <small className="chat-last-preview">{p.lastMessage || 'Open chat'}</small>
              <ChevronRight />
            </button>
          ))}
          {!chats.length && (
            <div className="video-empty-card">
              <MessageCircle />
              <b>No chats yet</b>
              <small>Tap Search All above to find any member and send a message request.</small>
            </div>
          )}
        </div>
      ) : (
        <div className="chat-list">
          {requests.map((p) => (
            <article className="chat-request-card" key={p.requestId}>
              {avatar(p)}
              <div className="chat-request-meta">
                {personLine(p)}
                <small>
                  {p.direction === 'incoming'
                    ? p.lastMessage || 'Wants to message you'
                    : p.lastMessage || 'Waiting for acceptance'}
                </small>
              </div>
              {p.direction === 'incoming' ? (
                <div className="chat-request-actions">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void respond(p, 'accept')}
                  >
                    <Check /> Accept
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void respond(p, 'decline')}
                  >
                    Decline
                  </button>
                </div>
              ) : (
                <span className="chat-request-pending">
                  <Clock3 size={14} /> Pending
                </span>
              )}
            </article>
          ))}
          {!requests.length && (
            <div className="video-empty-card">
              <Users />
              <b>No message requests</b>
              <small>Incoming and sent message requests will appear here.</small>
            </div>
          )}
        </div>
      )}
    </section>
  );
}