import { render }                        from 'preact';
import { useState, useEffect, useRef }   from 'preact/hooks';
import { html }                          from 'htm/preact';

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatTime(isoString) {
  const d   = new Date(isoString);
  const now = new Date();
  const hm  = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth()    === now.getMonth()    &&
    d.getDate()     === now.getDate();
  return sameDay
    ? hm
    : d.toLocaleDateString([], { day: '2-digit', month: '2-digit' }) + ' ' + hm;
}

// ── Components ────────────────────────────────────────────────────────────────

function JoinModal({ onJoin, serverError }) {
  const [chatId,   setChatId]   = useState('');
  const [username, setUsername] = useState('');
  const [error,    setError]    = useState('');

  const displayError = error || serverError;

  function submit() {
    if (!chatId.trim())   { setError('Please enter a Chat ID.'); return; }
    if (!username.trim()) { setError('Please enter a display name.'); return; }
    setError('');
    onJoin(chatId.trim(), username.trim());
  }

  const onKey = e => e.key === 'Enter' && submit();

  return html`
    <div class="overlay">
      <div class="join-card">
        <h1>Anon<span>Chat</span></h1>
        <p>
          Messages are end-to-end encrypted with a key derived from your Chat ID.
          Share the Chat ID with others to let them in.
          Your identity is forgotten when you close the tab.
        </p>

        <div class="field">
          <label for="chat-id-input">Chat ID</label>
          <input
            id="chat-id-input"
            type="text"
            placeholder="e.g. my-secret-room-42"
            autocomplete="off"
            value=${chatId}
            onInput=${e => setChatId(e.target.value)}
            onKeyDown=${onKey}
          />
        </div>

        <div class="field">
          <label for="username-input">Display name</label>
          <input
            id="username-input"
            type="text"
            placeholder="e.g. Alice"
            autocomplete="off"
            value=${username}
            onInput=${e => setUsername(e.target.value)}
            onKeyDown=${onKey}
          />
        </div>

        ${displayError && html`<div class="join-error">${displayError}</div>`}
        <button class="join-btn" onClick=${submit}>Join</button>
      </div>
    </div>
  `;
}

function ReconnectBanner({ onReconnect, reconnecting }) {
  return html`
    <div class="reconnect-banner">
      <span>Connection lost.</span>
      <button class="reconnect-btn" onClick=${onReconnect} disabled=${reconnecting}>
        ${reconnecting ? 'Connecting…' : 'Reconnect'}
      </button>
    </div>
  `;
}

function SystemMessage({ text }) {
  return html`<div class="sys-msg">${text}</div>`;
}

function ChatMessage({ item, currentUsername }) {
  const isMe = item.username === currentUsername;
  return html`
    <div class=${'msg-row ' + (isMe ? 'me' : 'oth')}>
      <div class="msg-meta">
        ${isMe
          ? formatTime(item.timestamp)
          : `${item.username}  ·  ${formatTime(item.timestamp)}`}
      </div>
      <div class="bubble">${item.message}</div>
    </div>
  `;
}

function MessageList({ items, currentUsername, endRef }) {
  return html`
    <div id="messages">
      ${items.map((item, i) =>
        item.type === 'system'
          ? html`<${SystemMessage} key=${i} text=${item.text} />`
          : html`<${ChatMessage}   key=${i} item=${item} currentUsername=${currentUsername} />`
      )}
      <div ref=${endRef}></div>
    </div>
  `;
}

function MessageInput({ onSend }) {
  const [text, setText] = useState('');
  const ref = useRef(null);

  function send() {
    const trimmed = text.trim();
    if (!trimmed) return;
    onSend(trimmed);
    setText('');
    if (ref.current) ref.current.style.height = 'auto';
  }

  function onKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  }

  function onInput(e) {
    setText(e.target.value);
    e.target.style.height = 'auto';
    e.target.style.height = Math.min(e.target.scrollHeight, 140) + 'px';
  }

  return html`
    <div id="input-bar">
      <textarea
        id="msg-input"
        ref=${ref}
        rows="1"
        placeholder="Type a message… (Enter to send, Shift+Enter for newline)"
        value=${text}
        onInput=${onInput}
        onKeyDown=${onKeyDown}
      ></textarea>
      <button id="send-btn" onClick=${send} title="Send">
        <svg viewBox="0 0 24 24"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>
      </button>
    </div>
  `;
}

function ChatView({ chatId, username, items, phase, onSend, onReconnect, reconnecting }) {
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [items]);

  return html`
    <div id="app">
      ${phase === 'disconnected' && html`
        <${ReconnectBanner} onReconnect=${onReconnect} reconnecting=${reconnecting} />
      `}
      <div id="header">
        <h2>AnonChat</h2>
        <div class="badge">${chatId}</div>
      </div>
      <${MessageList} items=${items} currentUsername=${username} endRef=${endRef} />
      <${MessageInput} onSend=${onSend} />
    </div>
  `;
}

// ── Root ──────────────────────────────────────────────────────────────────────

function App() {
  const [phase,       setPhase]       = useState('joining');
  const [chatId,      setChatId]      = useState(null);
  const [username,    setUsername]    = useState(null);
  const [items,       setItems]       = useState([]);
  const [reconnecting, setReconnecting] = useState(false);
  const [serverError, setServerError] = useState('');
  const socketRef = useRef(null);

  useEffect(() => {
    const socket = window.io({ autoConnect: false, reconnection: false });
    socketRef.current = socket;

    socket.on('history', ({ messages: msgs }) => {
      const history = msgs.length === 0
        ? [{ type: 'system', text: 'No messages yet. Say hello!' }]
        : msgs.map(m => ({ type: 'message', ...m }));

      setItems([...history, { type: 'system', text: 'You joined the chat' }]);
      setPhase('chatting');
      setReconnecting(false);
    });

    socket.on('message', msg => {
      setItems(prev => [...prev, { type: 'message', ...msg }]);
    });

    socket.on('system', ({ message }) => {
      setItems(prev => [...prev, { type: 'system', text: message }]);
    });

    socket.on('error', ({ message }) => {
      setServerError(message);
      setPhase('joining');
      socket.disconnect();
    });

    socket.on('disconnect', () => {
      setPhase(prev => prev !== 'joining' ? 'disconnected' : prev);
      setItems(prev => prev.length > 0
        ? [...prev, { type: 'system', text: 'Disconnected from server.' }]
        : prev
      );
    });

    return () => socket.disconnect();
  }, []);

  function join(cid, uname) {
    setChatId(cid);
    setUsername(uname);
    setServerError('');
    const socket = socketRef.current;
    socket.once('connect', () => socket.emit('join', { chatId: cid, username: uname }));
    socket.connect();
  }

  function reconnect() {
    setReconnecting(true);
    const socket = socketRef.current;
    socket.once('connect', () => socket.emit('join', { chatId, username }));
    socket.connect();
  }

  function sendMessage(text) {
    socketRef.current.emit('send_message', { chatId, username, message: text });
  }

  if (phase === 'joining') {
    return html`<${JoinModal} onJoin=${join} serverError=${serverError} />`;
  }

  return html`
    <${ChatView}
      chatId=${chatId}
      username=${username}
      items=${items}
      phase=${phase}
      onSend=${sendMessage}
      onReconnect=${reconnect}
      reconnecting=${reconnecting}
    />
  `;
}

render(html`<${App} />`, document.getElementById('root'));
