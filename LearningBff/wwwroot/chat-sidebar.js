/**
 * Chat Sidebar — Conversation list with scroll-paging & collapse toggle
 * Relies on abp.ajax and the ConversationAppService endpoint.
 */
(function () {
    'use strict';

    // ── State ─────────────────────────────────────────────────────
    const PAGE_SIZE = 20;
    let page         = 0;       // how many pages already loaded
    let isLoading    = false;
    let hasMore      = true;
    let searchTimer  = null;
    let searchFilter = '';

    // ── DOM refs (populated after DOMContentLoaded) ───────────────
    let sidebar, toggleBtn, body, list, loading, empty, sentinel, searchInput, totalUnreadBadge, tabUnread;

    // ── Inject sidebar HTML into body ─────────────────────────────
    function injectSidebarHtml() {
        // Only inject when user is logged in (abp.currentUser is populated after abp.js runs)
        if (!abp || !abp.currentUser || !abp.currentUser.isAuthenticated) return;
        if (document.getElementById('chat-sidebar')) return; // already injected

        const html = `
<div id="chat-sidebar" class="chat-sidebar collapsed">
  <!-- Toggle tab on the left edge -->
  <div id="chat-sidebar-tab" title="Mở / đóng danh sách tin nhắn">
    <i class="fa-solid fa-comments tab-icon"></i>
    <span class="tab-unread" id="chat-tab-unread" style="display:block;">0</span>
    <i class="fa-solid fa-chevron-left tab-arrow"></i>
  </div>
  <!-- Header -->
  <div class="chat-sidebar-header">
    <span class="chat-sidebar-title"><i class="fa-solid fa-comments me-2"></i>Tin nhắn</span>
    <span class="chat-sidebar-badges">
      <span class="chat-unread-badge" id="chat-total-unread" style="display:inline;">0</span>
      <button type="button" class="chat-sidebar-close-btn" id="chat-sidebar-close" title="Thu gọn">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </span>
  </div>
  <!-- Body -->
  <div class="chat-sidebar-body" id="chat-sidebar-body">
    <div class="chat-search-wrap">
      <div class="input-group input-group-sm">
        <span class="input-group-text bg-light border-end-0"><i class="fa-solid fa-search text-muted small"></i></span>
        <input type="text" id="chat-search-input" class="form-control form-control-sm bg-light border-start-0 ps-0" placeholder="Tìm kiếm hội thoại...">
      </div>
    </div>
    <div class="chat-conv-list" id="chat-conv-list"></div>
    <div class="chat-loading text-center py-2" id="chat-loading" style="display:none;">
      <div class="spinner-border spinner-border-sm text-secondary" role="status"></div>
    </div>
    <div id="chat-conv-sentinel"></div>
    <div class="chat-empty text-center text-muted py-3 small" id="chat-empty" style="display:none;">
      <i class="fa-regular fa-comment-dots d-block fs-4 mb-1"></i>Chưa có hội thoại nào
    </div>
  </div>
</div>`;

        document.body.insertAdjacentHTML('beforeend', html);
    }

    // ── Init ──────────────────────────────────────────────────────
    function init() {
        // Inject sidebar HTML dynamically (works on all pages without touching Razor layout)
        injectSidebarHtml();

        sidebar           = document.getElementById('chat-sidebar');
        toggleBtn         = document.getElementById('chat-sidebar-tab');
        body              = document.getElementById('chat-sidebar-body');
        list              = document.getElementById('chat-conv-list');
        loading           = document.getElementById('chat-loading');
        empty             = document.getElementById('chat-empty');
        sentinel          = document.getElementById('chat-conv-sentinel');
        searchInput       = document.getElementById('chat-search-input');
        totalUnreadBadge  = document.getElementById('chat-total-unread');
        tabUnread         = document.getElementById('chat-tab-unread');

        if (!sidebar) return;   // not logged-in → abp.currentUser.isAuthenticated = false

        restoreState();
        bindEvents();
        setupIntersectionObserver();

        // Load first page
        loadPage();
    }

    // ── Persist collapse state ────────────────────────────────────
    function restoreState() {
        const saved = localStorage.getItem('chatSidebarCollapsed');
        // Default: collapsed
        if (saved === 'false') {
            expand();
        } else {
            collapse();
        }
    }

    function expand() {
        sidebar.classList.remove('collapsed');
        sidebar.classList.add('expanded');
        localStorage.setItem('chatSidebarCollapsed', 'false');
        // Notify chat-window.js of sidebar width so windows position correctly
        if (window.ChatWindowManager && window.ChatWindowManager.onSidebarExpanded) {
            window.ChatWindowManager.onSidebarExpanded(280);
        }
    }

    function collapse() {
        sidebar.classList.add('collapsed');
        sidebar.classList.remove('expanded');
        localStorage.setItem('chatSidebarCollapsed', 'true');
        if (window.ChatWindowManager && window.ChatWindowManager.onSidebarExpanded) {
            window.ChatWindowManager.onSidebarExpanded(0);
        }
    }

    // ── Event bindings ────────────────────────────────────────────
    function bindEvents() {
        // Tab click = toggle
        toggleBtn.addEventListener('click', function () {
            if (sidebar.classList.contains('collapsed')) {
                expand();
            } else {
                collapse();
            }
        });

        // Close button in header = collapse
        const closeBtn = document.getElementById('chat-sidebar-close');
        if (closeBtn) {
            closeBtn.addEventListener('click', function () {
                collapse();
            });
        }

        searchInput.addEventListener('input', function () {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(function () {
                searchFilter = searchInput.value.trim();
                resetAndReload();
            }, 350);
        });
    }

    // ── IntersectionObserver for infinite scroll ──────────────────
    function setupIntersectionObserver() {
        const observer = new IntersectionObserver(function (entries) {
            if (entries[0].isIntersecting && hasMore && !isLoading) {
                loadPage();
            }
        }, { root: list, threshold: 0 });

        observer.observe(sentinel);
    }

    // ── Reset list and reload from first page ─────────────────────
    function resetAndReload() {
        page    = 0;
        hasMore = true;
        list.innerHTML = '';
        empty.style.display = 'none';
        loadPage();
    }

    // ── Load one page from the API ─────────────────────────────────
    function loadPage() {
        if (isLoading || !hasMore) return;

        isLoading = true;
        loading.style.display = 'block';

        const params = new URLSearchParams({
            skipCount:      page * PAGE_SIZE,
            maxResultCount: PAGE_SIZE,
        });
        if (searchFilter) params.append('filter', searchFilter);

        // Use abp.ajax which handles CSRF + auth tokens automatically
        abp.ajax({
            url:    '/api/app/conversation/conversations?' + params.toString(),
            type:   'GET',
            abpHandleError: false,
        }).then(function (result) {
            loading.style.display = 'none';
            isLoading = false;

            const items = result.items || [];
            const total = result.totalCount || 0;

            renderItems(items);

            page++;

            if (page * PAGE_SIZE >= total || items.length < PAGE_SIZE) {
                hasMore = false;
            }

            if (total === 0) {
                empty.style.display = 'block';
            }

            updateTotalUnread(result);

        }).catch(function () {
            loading.style.display = 'none';
            isLoading = false;
        });
    }

    // ── Render conversation items ─────────────────────────────────
    function renderItems(items) {
        items.forEach(function (conv) {
            const el = buildConvItem(conv);
            list.appendChild(el);
        });
    }

    function buildConvItem(conv) {
        const el = document.createElement('a');
        el.className = 'chat-conv-item' + (conv.unreadCount > 0 ? ' has-unread' : '');
        el.href = '#';
        el.addEventListener('click', function (e) {
            e.preventDefault();
            if (window.ChatWindowManager) {
                window.ChatWindowManager.openWindow(conv);
            }
        });

        // Avatar
        const avatarWrap = document.createElement('div');
        avatarWrap.className = 'chat-conv-avatar';

        if (conv.avatarUrl) {
            const img = document.createElement('img');
            img.src = conv.avatarUrl;
            img.alt = conv.title;
            avatarWrap.appendChild(img);
        } else {
            const circle = document.createElement('div');
            circle.className = 'avatar-circle';
            circle.textContent = getInitials(conv.title);
            avatarWrap.appendChild(circle);
        }

        // Type badge icon
        const typeBadge = document.createElement('span');
        typeBadge.className = 'conv-type-badge';
        typeBadge.innerHTML = conv.type === 2   // Group
            ? '<i class="fa-solid fa-users"></i>'
            : '<i class="fa-solid fa-user"></i>';
        avatarWrap.appendChild(typeBadge);

        // Info
        const info = document.createElement('div');
        info.className = 'chat-conv-info';

        const name = document.createElement('div');
        name.className = 'chat-conv-name';
        name.textContent = conv.title || '(Hội thoại)';
        info.appendChild(name);

        const lastMsg = document.createElement('div');
        lastMsg.className = 'chat-conv-last-msg';
        if (conv.lastMessage) {
            const sender = conv.lastMessage.senderFullName || conv.lastMessage.senderUserName || '';
            const content = conv.lastMessage.content || '';
            lastMsg.textContent = (sender ? sender + ': ' : '') + content;
        } else {
            lastMsg.textContent = 'Chưa có tin nhắn';
        }
        info.appendChild(lastMsg);

        // Unread count badge
        const dot = document.createElement('span');
        dot.className = 'chat-conv-unread';
        const unread = conv.unreadCount || 0;
        dot.textContent = unread > 99 ? '99+' : String(unread);

        el.appendChild(avatarWrap);
        el.appendChild(info);
        el.appendChild(dot);

        return el;
    }

    // ── Update total unread badge in header ───────────────────────
    function updateTotalUnread(result) {
        if (!result || typeof result.totalUnreadCount !== 'number') return;
        const total = result.totalUnreadCount;
        const label = total > 99 ? '99+' : String(total);
        totalUnreadBadge.textContent = label;
        totalUnreadBadge.style.display = 'inline';
        if (tabUnread) {
            tabUnread.textContent = label;
            tabUnread.style.display = 'block';
        }
    }

    // ── Utilities ─────────────────────────────────────────────────
    function getInitials(title) {
        if (!title) return '?';
        const words = title.trim().split(/\s+/);
        if (words.length === 1) return words[0].substring(0, 2).toUpperCase();
        return (words[0][0] + words[words.length - 1][0]).toUpperCase();
    }

    // ── Boot ──────────────────────────────────────────────────────
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();
