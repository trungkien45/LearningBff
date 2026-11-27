/**
 * ChatWindowManager — Facebook-style popup chat windows
 *
 * Public API (exposed as window.ChatWindowManager):
 *   openWindow(conv)   — open/focus a chat window for a conversation object
 *   closeWindow(id)    — close a window by conversation id
 */
(function () {
    'use strict';

    // ── Constants ─────────────────────────────────────────────────
    const WINDOW_WIDTH = 300;   // px, must match CSS .chat-window width
    const GAP          = 8;     // px gap between windows
    const SIDEBAR_EXPANDED_WIDTH  = 280;   // must match --chat-sidebar-width in CSS
    const SIDEBAR_TAB_WIDTH       = 32;    // visible tab when collapsed
    const PAGE_SIZE               = 30;

    // Current right offset base (depends on sidebar state)
    let sidebarOffset = SIDEBAR_TAB_WIDTH; // start collapsed by default

    // ── State — keyed by conversationId ──────────────────────────
    const windows = {};  // { [convId]: { el, conv, page, hasMore, loading } }

    // ── Current right base offset (sidebar + gap) ─────────────────
    function getRightBase() {
        return sidebarOffset + GAP;
    }

    // ── Current user id from abp ──────────────────────────────────
    function currentUserId() {
        return abp && abp.currentUser ? abp.currentUser.id : null;
    }

    // ── Calculate right position for a new window ─────────────────
    function calcRight() {
        const count = Object.keys(windows).length;
        return getRightBase() + count * (WINDOW_WIDTH + GAP);
    }

    // ── Open or focus a chat window ───────────────────────────────
    function openWindow(conv) {
        const id = conv.id;

        if (windows[id]) {
            // Already open → just expand if collapsed
            const state = windows[id];
            if (state.el.classList.contains('cw-collapsed')) {
                state.el.classList.remove('cw-collapsed');
                state.el.classList.add('cw-expanded');
            }
            focusInput(state.el);
            return;
        }

        const right = calcRight();
        const el    = buildWindowEl(conv, right);
        document.body.appendChild(el);

        windows[id] = { el, conv, page: 0, hasMore: true, loading: false };

        // Load messages
        loadMessages(id);
    }

    // ── Close a window ────────────────────────────────────────────
    function closeWindow(id) {
        if (!windows[id]) return;
        windows[id].el.remove();
        delete windows[id];
        repackWindows();
    }

    // ── Repack windows to fill gaps after a close ─────────────────
    function repackWindows() {
        Object.values(windows).forEach(function (state, idx) {
            const right = getRightBase() + idx * (WINDOW_WIDTH + GAP);
            state.el.style.right = right + 'px';
        });
    }

    // ── Build the window DOM element ──────────────────────────────
    function buildWindowEl(conv, right) {
        const el = document.createElement('div');
        el.className = 'chat-window cw-expanded';
        el.dataset.convId = conv.id;
        el.style.right = right + 'px';

        const initials = getInitials(conv.title);

        el.innerHTML = `
<div class="cw-header" data-action="toggle">
  <div class="cw-avatar-sm">${conv.avatarUrl
    ? `<img src="${esc(conv.avatarUrl)}" alt="">`
    : esc(initials)}</div>
  <span class="cw-title" title="${esc(conv.title)}">${esc(conv.title)}</span>
  <div class="cw-actions">
    <button class="cw-btn" data-action="toggle" title="Thu gọn"><i class="fa-solid fa-minus"></i></button>
    <button class="cw-btn" data-action="close"  title="Đóng"><i class="fa-solid fa-xmark"></i></button>
  </div>
</div>
<div class="cw-messages" id="cw-msgs-${conv.id}">
  <div class="cw-msg-loading"><div class="spinner-border spinner-border-sm text-secondary" role="status"></div></div>
</div>
<div class="cw-input-area">
  <textarea class="cw-input" id="cw-input-${conv.id}" rows="1"
    placeholder="Nhập tin nhắn..." maxlength="4000"></textarea>
  <button class="cw-send-btn" id="cw-send-${conv.id}" disabled title="Gửi">
    <i class="fa-solid fa-paper-plane"></i>
  </button>
</div>`;

        bindWindowEvents(el, conv);
        return el;
    }

    // ── Bind events inside a window ───────────────────────────────
    function bindWindowEvents(el, conv) {
        const id = conv.id;

        // Header / toggle / close
        el.addEventListener('click', function (e) {
            const action = e.target.closest('[data-action]')?.dataset.action;
            if (action === 'toggle') {
                toggleWindow(el);
            } else if (action === 'close') {
                e.stopPropagation();
                closeWindow(id);
            }
        });

        // Input auto-grow & enable/disable send button
        const input   = el.querySelector('.cw-input');
        const sendBtn = el.querySelector('.cw-send-btn');

        input.addEventListener('input', function () {
            input.style.height = 'auto';
            input.style.height = Math.min(input.scrollHeight, 72) + 'px';
            sendBtn.disabled = !input.value.trim();
        });

        // Send on Enter (Shift+Enter = newline)
        input.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (!sendBtn.disabled) sendMessage(id);
            }
        });

        // Send button click
        sendBtn.addEventListener('click', function () {
            sendMessage(id);
        });

        // Scroll to top → load older messages
        const msgBody = el.querySelector('.cw-messages');
        msgBody.addEventListener('scroll', function () {
            if (msgBody.scrollTop === 0 && windows[id] && windows[id].hasMore && !windows[id].loading) {
                loadMessages(id, true);
            }
        });
    }

    // ── Toggle collapse/expand ────────────────────────────────────
    function toggleWindow(el) {
        if (el.classList.contains('cw-collapsed')) {
            el.classList.remove('cw-collapsed');
            el.classList.add('cw-expanded');
        } else {
            el.classList.add('cw-collapsed');
            el.classList.remove('cw-expanded');
        }
    }

    // ── Load messages (paged) ─────────────────────────────────────
    function loadMessages(id, prepend) {
        const state = windows[id];
        if (!state || state.loading || !state.hasMore) return;

        state.loading = true;
        const msgBody = document.getElementById('cw-msgs-' + id);

        if (!prepend) {
            msgBody.innerHTML = '<div class="cw-msg-loading"><div class="spinner-border spinner-border-sm text-secondary" role="status"></div></div>';
        } else {
            // Show "load more" spinner at top
            const spinner = document.createElement('div');
            spinner.className = 'cw-msg-loading';
            spinner.id = 'cw-top-spinner-' + id;
            spinner.innerHTML = '<div class="spinner-border spinner-border-sm text-secondary" role="status"></div>';
            msgBody.prepend(spinner);
        }

        const params = new URLSearchParams({
            conversationId: id,
            skipCount:      state.page * PAGE_SIZE,
            maxResultCount: PAGE_SIZE,
        });

        abp.ajax({
            url:            '/api/app/message/messages?' + params.toString(),
            type:           'GET',
            abpHandleError: false,
        }).then(function (result) {
            state.loading = false;
            const items = (result.items || []).reverse(); // oldest first
            const total = result.totalCount || 0;

            state.page++;
            if (state.page * PAGE_SIZE >= total || items.length < PAGE_SIZE) {
                state.hasMore = false;
            }

            if (!prepend) {
                msgBody.innerHTML = '';
                if (items.length === 0) {
                    msgBody.innerHTML = '<div class="cw-no-msg"><i class="fa-regular fa-comment-dots fs-3"></i>Chưa có tin nhắn nào</div>';
                    return;
                }
            } else {
                document.getElementById('cw-top-spinner-' + id)?.remove();
            }

            const prevScrollHeight = msgBody.scrollHeight;
            const prevScrollTop    = msgBody.scrollTop;

            renderMessages(msgBody, items, prepend, state.hasMore);

            if (prepend) {
                // Keep scroll position after prepend
                msgBody.scrollTop = msgBody.scrollHeight - prevScrollHeight + prevScrollTop;
            } else {
                // Scroll to bottom on first load
                msgBody.scrollTop = msgBody.scrollHeight;
            }
        }).catch(function () {
            state.loading = false;
            const spinner = document.getElementById('cw-top-spinner-' + id);
            if (spinner) spinner.remove();
        });
    }

    // ── Render message items into msgBody ─────────────────────────
    function renderMessages(msgBody, items, prepend, hasMore) {
        const uid = currentUserId();
        const fragment = document.createDocumentFragment();

        // "Load more" button at top if still has older messages
        if (prepend && hasMore) {
            // already handled by scroll event, no button needed
        } else if (!prepend && hasMore) {
            const loadMoreEl = document.createElement('div');
            loadMoreEl.className = 'cw-load-more';
            loadMoreEl.id = 'cw-load-more-' + (msgBody.closest('.chat-window')?.dataset.convId);
            loadMoreEl.innerHTML = '<button type="button">Tải tin nhắn cũ hơn</button>';
            loadMoreEl.querySelector('button').addEventListener('click', function () {
                const convId = msgBody.closest('.chat-window')?.dataset.convId;
                if (convId) loadMessages(parseInt(convId), true);
            });
            fragment.appendChild(loadMoreEl);
        }

        let lastDateLabel = '';

        items.forEach(function (msg) {
            // Date separator
            const dateLabel = formatDateLabel(msg.creationTime);
            if (dateLabel !== lastDateLabel) {
                const sep = document.createElement('div');
                sep.className = 'cw-date-sep';
                sep.textContent = dateLabel;
                fragment.appendChild(sep);
                lastDateLabel = dateLabel;
            }

            const isMine   = uid && msg.senderId && String(msg.senderId).toLowerCase() === String(uid).toLowerCase();
            const isSystem = msg.messageType === 3; // MessageType.System

            const msgEl = document.createElement('div');
            msgEl.className = 'cw-msg' + (isMine ? ' cw-mine' : '') + (isSystem ? ' cw-system' : '');
            msgEl.dataset.msgId = msg.id;

            if (!isMine && !isSystem) {
                // Avatar with initials
                const av = document.createElement('div');
                av.className = 'cw-msg-avatar';
                av.textContent = getInitials(msg.senderFullName || msg.senderUserName || '?');
                av.title = msg.senderFullName || msg.senderUserName || '';
                msgEl.appendChild(av);
            }

            const bubble = document.createElement('div');
            bubble.className = 'cw-bubble';

            if (msg.messageType === 2) { // Recall
                const recalled = document.createElement('em');
                recalled.style.color = '#aaa';
                recalled.textContent = 'Tin nhắn đã được thu hồi';
                bubble.appendChild(recalled);
            } else {
                bubble.textContent = msg.content;
            }

            const meta = document.createElement('div');
            meta.className = 'cw-msg-meta';
            meta.textContent = formatTime(msg.creationTime);

            const wrap = document.createElement('div');
            wrap.style.maxWidth = '100%';
            wrap.appendChild(bubble);
            wrap.appendChild(meta);

            msgEl.appendChild(wrap);
            fragment.appendChild(msgEl);
        });

        if (prepend) {
            const firstChild = msgBody.firstChild;
            msgBody.insertBefore(fragment, firstChild);
        } else {
            msgBody.appendChild(fragment);
        }
    }

    // ── Append a single new message (from SignalR or send response) ─
    function appendMessage(convId, msg) {
        const state = windows[convId];
        if (!state) return;

        const msgBody = document.getElementById('cw-msgs-' + convId);
        if (!msgBody) return;

        const uid    = currentUserId();
        const isMine = uid && msg.senderId && String(msg.senderId).toLowerCase() === String(uid).toLowerCase();
        const isSystem = msg.messageType === 3;

        const msgEl = document.createElement('div');
        msgEl.className = 'cw-msg' + (isMine ? ' cw-mine' : '') + (isSystem ? ' cw-system' : '');
        msgEl.dataset.msgId = msg.id;

        if (!isMine && !isSystem) {
            const av = document.createElement('div');
            av.className = 'cw-msg-avatar';
            av.textContent = getInitials(msg.senderFullName || msg.senderUserName || '?');
            av.title = msg.senderFullName || msg.senderUserName || '';
            msgEl.appendChild(av);
        }

        const bubble = document.createElement('div');
        bubble.className = 'cw-bubble';
        bubble.textContent = msg.content;

        const meta = document.createElement('div');
        meta.className = 'cw-msg-meta';
        meta.textContent = formatTime(msg.creationTime);

        const wrap = document.createElement('div');
        wrap.appendChild(bubble);
        wrap.appendChild(meta);
        msgEl.appendChild(wrap);

        // Remove "no messages" placeholder if present
        const noMsg = msgBody.querySelector('.cw-no-msg');
        if (noMsg) noMsg.remove();

        msgBody.appendChild(msgEl);

        // Auto-scroll to bottom only if already near bottom
        const threshold = 60;
        if (msgBody.scrollHeight - msgBody.scrollTop - msgBody.clientHeight < threshold) {
            msgBody.scrollTop = msgBody.scrollHeight;
        }
    }

    // ── Send message ──────────────────────────────────────────────
    function sendMessage(id) {
        const state = windows[id];
        if (!state) return;

        const input   = document.getElementById('cw-input-' + id);
        const sendBtn = document.getElementById('cw-send-' + id);
        const content = input.value.trim();
        if (!content) return;

        sendBtn.disabled = true;
        input.disabled   = true;

        abp.ajax({
            url:            '/api/app/message/send-message',
            type:           'POST',
            contentType:    'application/json',
            data:           JSON.stringify({ conversationId: id, content: content }),
            abpHandleError: true,
        }).then(function (msg) {
            input.value          = '';
            input.style.height   = '';
            input.disabled       = false;
            sendBtn.disabled     = true;
            input.focus();
            // appendMessage will be called via SignalR ReceiveMessage
            // but if SignalR not connected, append manually:
            appendMessage(id, msg);
        }).catch(function () {
            input.disabled   = false;
            sendBtn.disabled = false;
        });
    }

    // ── Focus input ───────────────────────────────────────────────
    function focusInput(el) {
        const input = el.querySelector('.cw-input');
        if (input) input.focus();
    }

    // ── Utilities ─────────────────────────────────────────────────
    function getInitials(title) {
        if (!title) return '?';
        const words = title.trim().split(/\s+/);
        if (words.length === 1) return words[0].substring(0, 2).toUpperCase();
        return (words[0][0] + words[words.length - 1][0]).toUpperCase();
    }

    function esc(str) {
        if (!str) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function formatTime(isoStr) {
        if (!isoStr) return '';
        try {
            const d = new Date(isoStr);
            return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
        } catch (e) { return ''; }
    }

    function formatDateLabel(isoStr) {
        if (!isoStr) return '';
        try {
            const d   = new Date(isoStr);
            const now = new Date();
            const isToday = d.toDateString() === now.toDateString();
            if (isToday) return 'Hôm nay';
            const yesterday = new Date(now);
            yesterday.setDate(now.getDate() - 1);
            if (d.toDateString() === yesterday.toDateString()) return 'Hôm qua';
            return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
        } catch (e) { return ''; }
    }

    // ── Called by chat-sidebar.js when sidebar expands/collapses ──
    function onSidebarExpanded(width) {
        sidebarOffset = width > 0 ? width : SIDEBAR_TAB_WIDTH;
        repackWindows();
    }

    // ── Expose public API ─────────────────────────────────────────
    window.ChatWindowManager = {
        openWindow:        openWindow,
        closeWindow:       closeWindow,
        appendMessage:     appendMessage,
        onSidebarExpanded: onSidebarExpanded,
    };

})();
