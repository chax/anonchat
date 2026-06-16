import os
import hashlib
import base64
from datetime import datetime, timezone

from flask import Flask, render_template, request
from flask_socketio import SocketIO, join_room, emit
from cryptography.fernet import Fernet
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
import sqlite3

app = Flask(__name__)
app.config['SECRET_KEY'] = 'anonchat-dev-secret-change-in-prod'
socketio = SocketIO(app)

DB_PATH = os.path.join(os.path.dirname(__file__), 'chat.db')

# Fixed salt: same chatID always derives the same encryption key.
# The salt is not secret — its purpose is domain separation, not secrecy.
FIXED_SALT = b'anonchat-kdf-salt-v1'

# In-memory session tracking: sid -> {chat_id_hash, username}
_sessions: dict[str, dict] = {}

# Cache derived Fernet instances so KDF only runs once per unique chatID
_fernet_cache: dict[str, Fernet] = {}


# ---------------------------------------------------------------------------
# DB helpers
# ---------------------------------------------------------------------------

def get_db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    with get_db() as conn:
        conn.execute('''
            CREATE TABLE IF NOT EXISTS messages (
                id                INTEGER PRIMARY KEY AUTOINCREMENT,
                chat_id_hash      TEXT NOT NULL,
                username          TEXT NOT NULL,
                encrypted_message TEXT NOT NULL,
                timestamp         TEXT NOT NULL
            )
        ''')
        conn.execute(
            'CREATE INDEX IF NOT EXISTS idx_chat ON messages(chat_id_hash, id)'
        )


# ---------------------------------------------------------------------------
# Crypto helpers
# ---------------------------------------------------------------------------

def hash_chat_id(chat_id: str) -> str:
    """SHA-256 of the chatID — used as the database lookup key."""
    return hashlib.sha256(chat_id.encode('utf-8')).hexdigest()


def derive_fernet(chat_id: str) -> Fernet:
    """
    Deterministically derive a Fernet key from chatID using PBKDF2-SHA256.
    Same chatID → same key, always.  Cannot be reversed.
    Result is cached so the expensive KDF only runs once per chatID.
    """
    cache_key = hash_chat_id(chat_id)
    if cache_key not in _fernet_cache:
        kdf = PBKDF2HMAC(
            algorithm=hashes.SHA256(),
            length=32,
            salt=FIXED_SALT,
            iterations=260_000,
        )
        key = base64.urlsafe_b64encode(kdf.derive(chat_id.encode('utf-8')))
        _fernet_cache[cache_key] = Fernet(key)
    return _fernet_cache[cache_key]


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@app.route('/')
def index():
    return render_template('index.html')


# ---------------------------------------------------------------------------
# SocketIO events
# ---------------------------------------------------------------------------

@socketio.on('join')
def on_join(data):
    chat_id = (data.get('chatId') or '').strip()
    username = (data.get('username') or '').strip()

    if not chat_id or not username:
        emit('error', {'message': 'chatId and username are required.'})
        return

    chat_id_hash = hash_chat_id(chat_id)
    fernet = derive_fernet(chat_id)

    join_room(chat_id_hash)
    _sessions[request.sid] = {'chat_id_hash': chat_id_hash, 'username': username}

    # Load and decrypt history for this room
    with get_db() as conn:
        rows = conn.execute(
            'SELECT username, encrypted_message, timestamp '
            'FROM messages WHERE chat_id_hash = ? ORDER BY id',
            (chat_id_hash,)
        ).fetchall()

    history = []
    for row in rows:
        try:
            decrypted_username = fernet.decrypt(row['username'].encode()).decode('utf-8')
            decrypted_message = fernet.decrypt(row['encrypted_message'].encode()).decode('utf-8')
            history.append({
                'username': decrypted_username,
                'message': decrypted_message,
                'timestamp': row['timestamp'],
            })
        except Exception:
            pass  # skip any message that can't be decrypted (wrong key / corrupt)

    emit('history', {'messages': history})

    # Notify others in the room
    emit(
        'system',
        {'message': f'{username} joined the chat'},
        to=chat_id_hash,
        include_self=False,
    )


@socketio.on('send_message')
def on_message(data):
    chat_id = (data.get('chatId') or '').strip()
    username = (data.get('username') or '').strip()
    message = (data.get('message') or '').strip()

    if not chat_id or not username or not message:
        return

    chat_id_hash = hash_chat_id(chat_id)
    fernet = derive_fernet(chat_id)
    encrypted_message = fernet.encrypt(message.encode('utf-8')).decode()
    encrypted_username = fernet.encrypt(username.encode('utf-8')).decode()
    timestamp = datetime.now(timezone.utc).isoformat()

    with get_db() as conn:
        conn.execute(
            'INSERT INTO messages (chat_id_hash, username, encrypted_message, timestamp) '
            'VALUES (?, ?, ?, ?)',
            (chat_id_hash, encrypted_username, encrypted_message, timestamp),
        )

    emit('message', {
        'username': username,
        'message': message,
        'timestamp': timestamp,
    }, to=chat_id_hash)


@socketio.on('disconnect')
def on_disconnect():
    session = _sessions.pop(request.sid, None)
    if session:
        emit(
            'system',
            {'message': f"{session['username']} left the chat"},
            to=session['chat_id_hash'],
        )


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

# Called at import time so both `python app.py` and Gunicorn initialize the DB
init_db()

if __name__ == '__main__':
    socketio.run(app, debug=True, host='0.0.0.0', port=5000)
