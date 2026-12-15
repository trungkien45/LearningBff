import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import * as signalR from "@microsoft/signalr";
import "@chatscope/chat-ui-kit-styles/dist/default/styles.min.css";
import "./chat-widget.css";
import {
  MainContainer,
  Sidebar,
  Search,
  ConversationList,
  Conversation,
  ChatContainer,
  ConversationHeader,
  MessageList,
  Message,
  MessageInput,
  InputToolbox,
  MessageSeparator,
  Avatar,
} from "@chatscope/chat-ui-kit-react";

const PAGE_SIZE = 50;

function abpRequest(options) {
  if (window.abp && window.abp.ajax) {
    return Promise.resolve(window.abp.ajax(options));
  }
  return fetch(options.url, {
    method: options.type || "GET",
    headers: options.contentType ? { "Content-Type": options.contentType } : undefined,
    body: options.data,
  }).then((res) => {
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (res.status === 204) return null;
    return res.json();
  });
}

async function fileToBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function notifyIncomingMessage(_msg, _conv) {
  // TODO: Implement notification behavior (e.g., update document.title, play sound, or show toast) when !conv?.isMuted.
}

function sameId(a, b) {
  return a != null && b != null && String(a).toLowerCase() === String(b).toLowerCase();
}

function getConversationTypeLabel(type) {
  if (type === 2 || String(type).toLowerCase() === "group") return "Nhóm";
  if (type === 1 || String(type).toLowerCase() === "private") return "Cá nhân";
  return "Hội thoại";
}

function conversationTitle(conv) {
  return conv?.title || conv?.titleDisplay || "Hội thoại";
}

function senderName(msg) {
  return msg?.senderFullName || msg?.senderUserName || msg?.senderName || "";
}

function isRecall(msg) {
  return msg?.messageType === 3 || String(msg?.messageType).toLowerCase() === "recall";
}

function isSystem(msg) {
  return msg?.messageType === 2 || String(msg?.messageType).toLowerCase() === "system";
}

function lastMessagePreview(conv) {
  const last = conv?.lastMessage;
  if (!last) return "";
  if (typeof last === "string") return last;
  if (isRecall(last)) return "Tin nhắn đã được thu hồi";
  if (last.attachments?.length && !last.content) return "[Tệp đính kèm]";
  return last.content || "";
}

function formatTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
}

function formatDateLabel(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const sameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(date, today)) return "Hôm nay";
  if (sameDay(date, yesterday)) return "Hôm qua";
  return date.toLocaleDateString("vi-VN");
}

function formatFileSize(bytes) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function initials(name) {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function messageBody(msg) {
  if (isRecall(msg)) return "Tin nhắn đã được thu hồi";
  return msg?.content || "";
}

function ChatWidget() {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [conversations, setConversations] = useState([]);
  const [totalUnread, setTotalUnread] = useState(0);
  const [loadingConvs, setLoadingConvs] = useState(false);
  const [activeConv, setActiveConv] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState("");
  const [typingUsers, setTypingUsers] = useState([]);
  const [hasMoreConversations, setHasMoreConversations] = useState(false);
  const [userSearch, setUserSearch] = useState("");
  const [userResults, setUserResults] = useState([]);
  const [showNewChat, setShowNewChat] = useState(false);
  const [newChatError, setNewChatError] = useState("");
  const [groupTitle, setGroupTitle] = useState("");
  const [groupMembers, setGroupMembers] = useState([]);
  const [replyMessage, setReplyMessage] = useState(null);
  const [showParticipantsDialog, setShowParticipantsDialog] = useState(false);
  const [conversationDetail, setConversationDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [showAddMemberDialog, setShowAddMemberDialog] = useState(false);
  const [addMemberSearch, setAddMemberSearch] = useState("");
  const [addMemberResults, setAddMemberResults] = useState([]);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [showRenameGroup, setShowRenameGroup] = useState(false);
  const [renameGroupTitle, setRenameGroupTitle] = useState("");
  const [renamingGroup, setRenamingGroup] = useState(false);
  const [showDeleteGroupConfirm, setShowDeleteGroupConfirm] = useState(false);

  const hubRef = useRef(null);
  const activeConvRef = useRef(null);
  const hasMoreRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const readyForMoreRef = useRef(false);
  const messagesRef = useRef([]);
  const selectedFilesRef = useRef([]);
  const fileInputRef = useRef(null);
  const conversationDetailRef = useRef(null);
  const conversationsRef = useRef(conversations);
  activeConvRef.current = activeConv;
  hasMoreRef.current = hasMore;
  loadingMoreRef.current = loadingMore;
  messagesRef.current = messages;
  selectedFilesRef.current = selectedFiles;
  conversationDetailRef.current = conversationDetail;
  conversationsRef.current = conversations;

  const currentUserId = window.abp?.currentUser?.id || null;
  const activeConversationDetail = conversationDetail && sameId(conversationDetail.id, activeConv?.id)
    ? conversationDetail
    : null;
  const currentParticipant = activeConversationDetail?.participants?.find((p) => sameId(p.userId, currentUserId));
  const currentParticipantRole = String(currentParticipant?.role ?? activeConv?.currentUserRole).toLowerCase();
  const isGroupConversation = Boolean(activeConv &&
    (activeConv.type === 2 || String(activeConv.type).toLowerCase() === "group"));
  const isSubjectConversation = activeConv?.subjectId != null;
  const canManageParticipants = isGroupConversation && (isSubjectConversation
    ? Number(currentParticipant?.role ?? activeConv?.currentUserRole) === 2 || currentParticipantRole === "teacher"
    : Number(currentParticipant?.role ?? activeConv?.currentUserRole) === 3 || currentParticipantRole === "admin");
  const canRenameGroup = canManageParticipants && !isSubjectConversation;

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery), 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const joinConversation = useCallback((convId) => {
    const conn = hubRef.current;
    if (!conn || !convId || conn.state !== "Connected") return;
    conn.invoke("JoinConversation", Number(convId)).catch(() => {});
  }, []);

  const markAsRead = useCallback((conversationId, lastReadMessageId) => {
    if (!conversationId || !lastReadMessageId) return;
    abpRequest({
      url: `/api/app/message/mark-as-read?conversationId=${conversationId}&lastReadMessageId=${lastReadMessageId}`,
      type: "POST",
      abpHandleError: false,
    }).catch(() => {});
  }, []);

  const applyIncomingMessage = useCallback(
    (msg) => {
      if (!msg) return;
      const currentActive = activeConvRef.current;
      const isCurrent = currentActive && sameId(msg.conversationId, currentActive.id);
      const isMine = sameId(msg.senderId, currentUserId);

      if (isCurrent) {
        setMessages((prev) => {
          if (msg.id && prev.some((m) => sameId(m.id, msg.id))) return prev;
          return [...prev, msg];
        });
        if (msg.id) markAsRead(msg.conversationId, msg.id);
      }

      setConversations((prev) => {
        const idx = prev.findIndex((c) => sameId(c.id, msg.conversationId));
        if (idx === -1) return prev;
        const updated = {
          ...prev[idx],
          lastMessage: msg,
          unreadCount: isCurrent || isMine ? 0 : (prev[idx].unreadCount || 0) + 1,
        };
        return [updated, ...prev.filter((_, i) => i !== idx)];
      });

      if (!isCurrent && !isMine) {
        setTotalUnread((count) => count + 1);
        const targetConv = conversations.find((c) => sameId(c.id, msg.conversationId));
        if (!targetConv?.isMuted) {
          notifyIncomingMessage(msg, targetConv);
        }
      }
    },
    [markAsRead, currentUserId]
  );

  useEffect(() => {
    const HubConnectionBuilder = window.signalR?.HubConnectionBuilder || signalR?.HubConnectionBuilder;
    if (!HubConnectionBuilder) return;

    const connection = new HubConnectionBuilder()
      .withUrl("/signalr-hubs/chat")
      .withAutomaticReconnect()
      .build();

    connection.on("ReceiveMessage", applyIncomingMessage);
    connection.on("NewConversationMessage", applyIncomingMessage);
    const handleUserTyping = (event) => {
      if (!sameId(event?.conversationId, activeConvRef.current?.id) || sameId(event?.userId, currentUserId)) return;
      setTypingUsers((prev) => event.isTyping
        ? [...new Set([...prev, event.userName || "Thành viên"])]
        : prev.filter((name) => name !== (event.userName || "Thành viên")));
    };
    const handleMessageRecalled = (event) => {
      setMessages((prev) => prev.map((message) => sameId(message.id, event?.messageId) ? { ...message, messageType: 3 } : message));
      setConversations((prev) => prev.map((conv) => sameId(conv.id, event?.conversationId) && sameId(conv.lastMessage?.id, event?.messageId)
        ? { ...conv, lastMessage: { ...conv.lastMessage, messageType: 3 } } : conv));
    };
    const handleConversationRenamed = (event) => {
      if (!event?.conversationId || !event?.title) return;
      setConversations((prev) => prev.map((conv) => sameId(conv.id, event.conversationId)
        ? { ...conv, title: event.title }
        : conv));
      setActiveConv((prev) => prev && sameId(prev.id, event.conversationId)
        ? { ...prev, title: event.title }
        : prev);
      setConversationDetail((prev) => prev && sameId(prev.id, event.conversationId)
        ? { ...prev, title: event.title }
        : prev);
    };
    const handleConversationDeleted = (event) => {
      const conversationId = event?.conversationId;
      if (!conversationId) return;

      const deletedConversation = conversationsRef.current.find((conv) => sameId(conv.id, conversationId));
      if (deletedConversation?.unreadCount) {
        setTotalUnread((count) => Math.max(0, count - deletedConversation.unreadCount));
      }
      setConversations((prev) => prev.filter((conv) => !sameId(conv.id, conversationId)));

      if (sameId(activeConvRef.current?.id, conversationId)) {
        setActiveConv(null);
        setMessages([]);
        setConversationDetail(null);
        setShowParticipantsDialog(false);
        setShowDeleteGroupConfirm(false);
      }
    };
    const handleUserLeftConversation = (event) => {
      const currentActive = activeConvRef.current;

      if (sameId(event?.conversationId, currentActive?.id) && sameId(event?.userId, currentUserId)) {
        // Current user was removed from conversation (e.g., after unregistering subject)
        setActiveConv(null);
        setConversations((prev) => prev.filter((c) => !sameId(c.id, event?.conversationId)));
        setShowParticipantsDialog(false);
        setConversationDetail(null);
      }
      if (sameId(event?.conversationId, currentActive?.id) && !sameId(event?.userId, currentUserId)) {
        setConversationDetail((detail) => detail ? {
          ...detail,
          participants: (detail.participants || []).filter((participant) => !sameId(participant.userId, event?.userId)),
        } : detail);
      }
    };
    connection.on("UserTyping", handleUserTyping);
    connection.on("MessageRecalled", handleMessageRecalled);
    connection.on("ConversationRenamed", handleConversationRenamed);
    connection.on("ConversationDeleted", handleConversationDeleted);
    connection.on("UserLeftConversation", handleUserLeftConversation);

    const start = () =>
      connection
        .start()
        .then(() => {
          const convId = activeConvRef.current?.id;
          if (convId) joinConversation(convId);
        })
        .catch(() => {});

    connection.onreconnected(() => {
      const convId = activeConvRef.current?.id;
      if (convId) joinConversation(convId);
    });

    start();
    hubRef.current = connection;

    return () => {
      connection.off("ReceiveMessage", applyIncomingMessage);
      connection.off("NewConversationMessage", applyIncomingMessage);
      connection.off("UserTyping", handleUserTyping);
      connection.off("MessageRecalled", handleMessageRecalled);
      connection.off("ConversationRenamed", handleConversationRenamed);
      connection.off("ConversationDeleted", handleConversationDeleted);
      connection.off("UserLeftConversation", handleUserLeftConversation);
      connection.stop().catch(() => {});
      hubRef.current = null;
    };
  }, [applyIncomingMessage, joinConversation]);

  useEffect(() => {
    const conn = hubRef.current;
    const convId = activeConv?.id;
    if (!conn || !convId) return;

    joinConversation(convId);
    return () => {
      if (conn.state === "Connected") {
        conn.invoke("LeaveConversation", convId).catch(() => {});
      }
    };
  }, [activeConv?.id, joinConversation]);

  useEffect(() => {
    if (!isOpen) return;

    let cancelled = false;
    setLoadingConvs(true);

    const params = new URLSearchParams({
      skipCount: "0",
      maxResultCount: "30",
    });
    if (debouncedSearch.trim()) {
      params.append("filter", debouncedSearch.trim());
    }

    abpRequest({
      url: `/api/app/conversation/conversations?${params.toString()}`,
      type: "GET",
      abpHandleError: false,
    })
      .then((result) => {
        if (cancelled) return;
        setConversations(result?.items || []);
        setHasMoreConversations((result?.items || []).length === 30 && (result?.items || []).length < (result?.totalCount || 0));
        setTotalUnread(result?.totalUnreadCount ?? 0);
      })
      .catch(() => {
        if (!cancelled) {
          setConversations([]);
          setTotalUnread(0);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingConvs(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, debouncedSearch]);

  useEffect(() => {
    if (!showNewChat || userSearch.trim().length < 2) { setUserResults([]); return; }
    let cancelled = false;
    const timer = setTimeout(() => abpRequest({ url: `/api/app/conversation/search-users?filter=${encodeURIComponent(userSearch.trim())}&maxResultCount=20`, type: "GET", abpHandleError: false })
      .then((users) => { if (!cancelled) setUserResults(users || []); })
      .catch(() => { if (!cancelled) setUserResults([]); }), 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [showNewChat, userSearch]);

  const startPrivateChat = async (user) => {
    try {
      const conv = await abpRequest({ url: `/api/app/conversation/start-private-conversation/${encodeURIComponent(user.id)}`, type: "POST", abpHandleError: true });
      setConversations((prev) => [conv, ...prev.filter((c) => !sameId(c.id, conv.id))]);
      setShowNewChat(false); setNewChatError(""); setUserSearch(""); handleSelectConversation(conv);
    } catch { setNewChatError("Không thể mở cuộc trò chuyện."); }
  };

  const createGroup = async () => {
    if (!groupTitle.trim() || groupMembers.length === 0) {
      setNewChatError("Nhập tên nhóm và chọn ít nhất một thành viên.");
      return;
    }
    setNewChatError("");
    try {
      const conv = await abpRequest({ url: "/api/app/conversation/group-conversation", type: "POST", contentType: "application/json", data: JSON.stringify({ title: groupTitle.trim(), memberIds: groupMembers.map((u) => u.id) }), abpHandleError: true });
      setConversations((prev) => [conv, ...prev.filter((c) => !sameId(c.id, conv.id))]);
      setGroupTitle(""); setGroupMembers([]); setShowNewChat(false); setNewChatError(""); handleSelectConversation(conv);
    } catch { setNewChatError("Không thể tạo nhóm chat."); }
  };

  const loadMoreConversations = () => {
    if (loadingConvs || !hasMoreConversations) return;
    setLoadingConvs(true);
    abpRequest({ url: `/api/app/conversation/conversations?skipCount=${conversations.length}&maxResultCount=30${debouncedSearch.trim() ? `&filter=${encodeURIComponent(debouncedSearch.trim())}` : ""}`, type: "GET", abpHandleError: false })
      .then((result) => {
        const more = result?.items || [];
        setConversations((prev) => [...prev, ...more.filter((item) => !prev.some((existing) => sameId(existing.id, item.id)))]);
        setHasMoreConversations(more.length === 30 && conversations.length + more.length < (result?.totalCount || 0));
      })
      .catch(() => setChatError("Không tải thêm được hội thoại."))
      .finally(() => setLoadingConvs(false));
  };

  function loadMessages(conv, { beforeMessageId } = {}) {
      const isOlder = Boolean(beforeMessageId);
      if (isOlder) {
        if (loadingMoreRef.current || !hasMoreRef.current) return;
        loadingMoreRef.current = true;
        setLoadingMore(true);
      } else {
        setLoadingMsgs(true);
      }

      const params = new URLSearchParams({
        conversationId: String(conv.id),
        skipCount: "0",
        maxResultCount: String(PAGE_SIZE),
      });
      if (beforeMessageId) {
        params.append("beforeMessageId", String(beforeMessageId));
      }

      abpRequest({
        url: `/api/app/message/messages?${params.toString()}`,
        type: "GET",
        abpHandleError: false,
      })
        .then((result) => {
          const items = (result?.items || []).slice().reverse();
          const total = result?.totalCount || 0;

          if (isOlder) {
            setMessages((prev) => {
              const existing = new Set(prev.map((m) => String(m.id)));
              const older = items.filter((m) => !existing.has(String(m.id)));
              return [...older, ...prev];
            });
            setHasMore(items.length >= PAGE_SIZE && items.length < total);
          } else {
            setMessages(items);
            setHasMore(items.length < total);
            readyForMoreRef.current = false;
            window.setTimeout(() => {
              readyForMoreRef.current = true;
            }, 400);
            const newest = items[items.length - 1];
            if (newest?.id) markAsRead(conv.id, newest.id);
          }
        })
        .catch(() => {
          if (!isOlder) setMessages([]);
        })
        .finally(() => {
          if (isOlder) {
            loadingMoreRef.current = false;
            setLoadingMore(false);
          } else {
            setLoadingMsgs(false);
          }
        });
  }

  // Listen for custom event to open subject chat after loadMessages is initialized.
  useEffect(() => {
    const handleOpenSubjectChat = (event) => {
      const conversation = event.detail;
      if (!conversation) return;

      setIsOpen(true);
      setConversations((prev) => {
        const exists = prev.some((c) => sameId(c.id, conversation.id));
        return exists
          ? [conversation, ...prev.filter((c) => !sameId(c.id, conversation.id))]
          : [conversation, ...prev];
      });
      setActiveConv(conversation);
      setConversationDetail(null);
      setTypingUsers([]);
      setHasMore(false);
      readyForMoreRef.current = false;
      loadMessages(conversation);
    };

    window.addEventListener("openSubjectChat", handleOpenSubjectChat);
    return () => window.removeEventListener("openSubjectChat", handleOpenSubjectChat);
  }, [loadMessages]);

  const handleSelectConversation = (conv) => {
    setActiveConv(conv);
    setConversationDetail(null);
    setShowRenameGroup(false);
    setShowDeleteGroupConfirm(false);
    setTypingUsers([]);
    setConversations((prev) =>
      prev.map((c) => (sameId(c.id, conv.id) ? { ...c, unreadCount: 0 } : c))
    );
    setTotalUnread((count) => Math.max(0, count - (conv.unreadCount || 0)));
    setHasMore(false);
    readyForMoreRef.current = false;
    loadMessages(conv);
  };

  const handleLoadOlder = () => {
    const conv = activeConvRef.current;
    const first = messagesRef.current[0];
    if (!conv || !first || !readyForMoreRef.current) return;
    loadMessages(conv, { beforeMessageId: first.id });
  };

  const handleSend = async (text) => {
    const content = text.trim();
    const filesToSend = selectedFilesRef.current;
    if (!activeConv || (!content && !filesToSend.length) || sending) return;
    const isPrivate = activeConv.type === 1 || String(activeConv.type).toLowerCase() === "private";
    const targetUserId = activeConv.targetUserId || activeConv.TargetUserId;
    if (isPrivate && !targetUserId) {
      setChatError("Không xác định được người nhận của cuộc trò chuyện.");
      return;
    }

    setSending(true); setChatError("");
    try {
      const payload = {
        conversationId: activeConv.id,
        targetUserId: isPrivate ? targetUserId : null,
        content,
        replyToMessageId: replyMessage?.id || null,
        attachments: await Promise.all(filesToSend.map(async (file) => ({
          fileName: file.name,
          contentType: file.type || "application/octet-stream",
          fileBytes: await fileToBase64(file),
        }))),
      };
      const msg = await abpRequest({
        url: "/api/app/message/send-message",
        type: "POST",
        data: JSON.stringify(payload),
        contentType: "application/json",
        abpHandleError: false,
      });
      if (msg) applyIncomingMessage(msg);
      setSelectedFiles([]);
      setReplyMessage(null);
    } catch (error) {
      setChatError(error.message || "Không gửi được tin nhắn.");
    } finally {
      setSending(false);
    }
  };

  const handleTyping = (value) => {
    const conn = hubRef.current;
    if (activeConv && conn?.state === "Connected") conn.invoke("Typing", activeConv.id, Boolean(value)).catch(() => {});
  };

  const loadConversationDetail = async (convId) => {
    setLoadingDetail(true);
    try {
      const detail = await abpRequest({
        url: `/api/app/conversation/conversation-detail/${encodeURIComponent(convId)}`,
        type: "GET",
        abpHandleError: true,
      });
      setConversationDetail(detail);
    } catch (error) {
      setChatError("Không tải được thông tin cuộc trò chuyện.");
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleOpenParticipants = () => {
    if (!activeConv) return;
    setShowParticipantsDialog(true);
    loadConversationDetail(activeConv.id);
  };

  const handleAddMember = async (userId) => {
    if (!activeConv) return;
    try {
      await abpRequest({
        url: `/api/app/conversation/member?conversationId=${activeConv.id}&userId=${encodeURIComponent(userId)}`,
        type: "POST",
        abpHandleError: true,
      });
      loadConversationDetail(activeConv.id);
      setAddMemberSearch("");
      setAddMemberResults([]);
    } catch (error) {
      setChatError("Không thêm được thành viên.");
    }
  };

  const handleRemoveMember = async (userId) => {
    if (!activeConv) return;
    try {
      await abpRequest({
        url: `/api/app/conversation/member?conversationId=${activeConv.id}&userId=${encodeURIComponent(userId)}`,
        type: "DELETE",
        abpHandleError: true,
      });
      loadConversationDetail(activeConv.id);
    } catch (error) {
      setChatError("Không xóa được thành viên.");
    }
  };

  const handleSetRole = async (userId, role) => {
    if (!activeConv) return;
    try {
      await abpRequest({
        url: `/api/app/conversation/set-role?conversationId=${activeConv.id}&userId=${userId}&role=${role}`,
        type: "POST",
        abpHandleError: true,
      });
      loadConversationDetail(activeConv.id);
    } catch (error) {
      setChatError("Không thay đổi được vai trò.");
    }
  };

  const handleRenameGroup = async (event) => {
    event?.preventDefault();
    if (!activeConv || !renameGroupTitle.trim()) return;
    setRenamingGroup(true);
    try {
      const renamed = await abpRequest({
        url: "/api/app/conversation/rename-group-conversation",
        type: "POST",
        contentType: "application/json",
        data: JSON.stringify({ conversationId: activeConv.id, title: renameGroupTitle.trim() }),
        abpHandleError: true,
      });
      const title = renamed?.title || renameGroupTitle.trim();
      setActiveConv((prev) => prev ? { ...prev, title } : prev);
      setConversations((prev) => prev.map((conv) => sameId(conv.id, activeConv.id) ? { ...conv, title } : conv));
      setConversationDetail((prev) => prev ? { ...prev, title } : prev);
      setShowRenameGroup(false);
    } catch (error) {
      setChatError(error.message || "Không đổi được tên nhóm.");
    } finally {
      setRenamingGroup(false);
    }
  };

  const handleDeleteGroup = async () => {
    if (!activeConv) return;
    try {
      await abpRequest({
        url: `/api/app/conversation/delete-group-conversation?conversationId=${encodeURIComponent(activeConv.id)}`,
        type: "DELETE",
        abpHandleError: true,
      });
      setConversations((prev) => prev.filter((conv) => !sameId(conv.id, activeConv.id)));
      setActiveConv(null);
      setMessages([]);
      setConversationDetail(null);
      setShowParticipantsDialog(false);
      setShowDeleteGroupConfirm(false);
    } catch (error) {
      setChatError(error.message || "Không xóa được nhóm chat.");
    }
  };

  const handleLeaveConversation = async () => {
    if (!activeConv) return;
    try {
      await abpRequest({
        url: `/api/app/conversation/leave-conversation/${encodeURIComponent(activeConv.id)}`,
        type: "POST",
        abpHandleError: true,
      });
      setActiveConv(null);
      setConversations((prev) => prev.filter((c) => !sameId(c.id, activeConv.id)));
      setShowLeaveConfirm(false);
      setShowParticipantsDialog(false);
    } catch (error) {
      setChatError("Không rời được cuộc trò chuyện.");
    }
  };

  useEffect(() => {
    if (!showAddMemberDialog || addMemberSearch.trim().length < 2) {
      setAddMemberResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(
      () =>
        abpRequest({
          url: `/api/app/conversation/search-users?filter=${encodeURIComponent(addMemberSearch.trim())}&maxResultCount=20`,
          type: "GET",
          abpHandleError: false,
        })
          .then((users) => {
            if (!cancelled) setAddMemberResults(users || []);
          })
          .catch(() => {
            if (!cancelled) setAddMemberResults([]);
          }),
      250
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [showAddMemberDialog, addMemberSearch]);

  const renderMessages = () => {
    const nodes = [];
    let lastDate = "";

    messages.forEach((msg, idx) => {
      const dateLabel = formatDateLabel(msg.creationTime);
      if (dateLabel && dateLabel !== lastDate) {
        nodes.push(
          <MessageSeparator key={`sep-${dateLabel}-${msg.id || idx}`}>{dateLabel}</MessageSeparator>
        );
        lastDate = dateLabel;
      }

      if (isSystem(msg)) {
        nodes.push(
          <MessageSeparator key={msg.id || `sys-${idx}`}>{msg.content || ""}</MessageSeparator>
        );
        return;
      }

      const mine = sameId(msg.senderId, currentUserId);
      nodes.push(
        <Message
          key={msg.id || idx}
          model={{
            message: messageBody(msg),
            sentTime: formatTime(msg.creationTime),
            sender: senderName(msg),
            direction: mine ? "outgoing" : "incoming",
            position: "single",
            type: isRecall(msg) ? "custom" : "text",
          }}
        >
          {!mine && (
            <Avatar name={senderName(msg) || "?"}>{initials(senderName(msg) || conversationTitle(activeConv))}</Avatar>
          )}
          {msg.replyToMessage && !isRecall(msg) && (
            <Message.Header
              sender={`Trả lời ${senderName(msg.replyToMessage) || "tin nhắn"}`}
              sentTime={msg.replyToMessage.content || "[Tệp đính kèm]"}
            />
          )}
          {isRecall(msg) && (
            <Message.CustomContent>
              <em className="lbff-msg-recalled">Tin nhắn đã được thu hồi</em>
            </Message.CustomContent>
          )}
          {msg.attachments?.length > 0 && !isRecall(msg) && (
            <Message.CustomContent>
              {msg.content && <div>{msg.content}</div>}
              <div className="lbff-msg-attachments">
                {msg.attachments.map((file) => (
                  <a
                    key={file.id}
                    href={file.fileUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="lbff-msg-file"
                  >
                    {file.fileName}
                    {file.fileSize ? ` (${formatFileSize(file.fileSize)})` : ""}
                  </a>
                ))}
              </div>
            </Message.CustomContent>
          )}
          {!isRecall(msg) && <Message.Footer><div className="lbff-message-actions"><button type="button" onClick={() => setReplyMessage(msg)}>Trả lời</button>{mine && <button type="button" onClick={() => abpRequest({ url: `/api/app/message/recall-message/${encodeURIComponent(msg.id)}`, type: "POST", abpHandleError: true }).then(() => setMessages((prev) => prev.map((item) => sameId(item.id, msg.id) ? { ...item, messageType: 3 } : item))).catch(() => setChatError("Không thu hồi được tin nhắn."))}>Thu hồi</button>}</div></Message.Footer>}
        </Message>
      );
    });

    return nodes;
  };

  return (
    <div className="lbff-chat-dock">
      {activeConv && (
        <div className="lbff-chat-window" style={{ display: "flex", flexDirection: "column" }}>
          <MainContainer style={{ flex: 1, minHeight: 0, height: "auto" }}>
            <ChatContainer>
              <ConversationHeader>
                {activeConv.avatarUrl && <Avatar src={activeConv.avatarUrl} name={conversationTitle(activeConv)} />}
                <ConversationHeader.Content
                  userName={conversationTitle(activeConv)}
                  info={`${getConversationTypeLabel(activeConv.type)}${loadingMsgs ? " · Đang tải..." : ""}`}
                />
                <ConversationHeader.Actions>
                  {activeConv.type !== 1 && String(activeConv.type).toLowerCase() !== "private" && (
                    <button type="button" className="lbff-chat-action" onClick={handleOpenParticipants}>
                      {canManageParticipants ? "Quản lý nhóm" : "Thành viên"}
                    </button>
                  )}
                  <button type="button" className="lbff-chat-action" onClick={() => abpRequest({ url: `/api/app/conversation/toggle-mute-conversation/${encodeURIComponent(activeConv.id)}`, type: "POST", abpHandleError: true }).then((res) => { const nextMuted = typeof res === "boolean" ? res : !activeConv.isMuted; setActiveConv((prev) => prev ? { ...prev, isMuted: nextMuted } : prev); setConversations((prev) => prev.map((c) => sameId(c.id, activeConv.id) ? { ...c, isMuted: nextMuted } : c)); }).catch(() => setChatError("Không cập nhật được thông báo."))}>{activeConv.isMuted ? "Bật thông báo" : "Tắt thông báo"}</button>
                  <button type="button" className="lbff-chat-action" onClick={() => abpRequest({ url: `/api/app/conversation/toggle-hide-conversation/${encodeURIComponent(activeConv.id)}`, type: "POST", abpHandleError: true }).then((isHide) => { if (isHide) { setActiveConv(null); setConversations((prev) => prev.filter((c) => !sameId(c.id, activeConv.id))); } else { setActiveConv((prev) => prev ? { ...prev, isHide: false } : prev); setConversations((prev) => prev.map((c) => sameId(c.id, activeConv.id) ? { ...c, isHide: false } : c)); } }).catch(() => setChatError("Không cập nhật được trạng thái hội thoại."))}>{activeConv.isHide ? "Hiện" : "Ẩn"}</button>
                  <button
                    type="button"
                    className="lbff-chat-close-btn"
                    onClick={() => setActiveConv(null)}
                    title="Đóng"
                  >
                    ×
                  </button>
                </ConversationHeader.Actions>
              </ConversationHeader>
              <MessageList
                loading={loadingMsgs}
                loadingMore={loadingMore}
                onYReachStart={handleLoadOlder}
                autoScrollToBottom
                autoScrollToBottomOnMount
              >
                {!loadingMsgs && messages.length === 0 && (
                  <div className="lbff-chat-empty">Chưa có tin nhắn nào</div>
                )}
                {typingUsers.length > 0 && <div className="lbff-chat-typing">{typingUsers.join(", ")} đang nhập…</div>}
                {renderMessages()}
              </MessageList>
              <MessageInput
                placeholder={sending ? "Đang gửi..." : "Nhập tin nhắn..."}
                onSend={handleSend}
                onChange={handleTyping}
                attachButton={true}
                onAttachClick={() => fileInputRef.current?.click()}
                disabled={sending}
              />
            </ChatContainer>
          </MainContainer>
          {(replyMessage || chatError || selectedFiles.length > 0) && (
            <div className="lbff-chat-status-bar" style={{ flexShrink: 0, background: "#fff", borderTop: "1px solid #e9ecef", zIndex: 2 }}>
              {replyMessage && (
                <div className="lbff-chat-replying">
                  Đang trả lời: {replyMessage.content || "Tệp đính kèm"}
                  <button type="button" onClick={() => setReplyMessage(null)}>×</button>
                </div>
              )}
              {chatError && <div className="lbff-chat-error" role="alert">{chatError}</div>}
              {selectedFiles.length > 0 && (
                <div className="lbff-chat-selected-files">
                  {selectedFiles.map((file, index) => (
                    <span key={`${file.name}-${index}`}>
                      {file.name}
                      <button
                        type="button"
                        onClick={() => {
                          const next = selectedFilesRef.current.filter((_, i) => i !== index);
                          selectedFilesRef.current = next;
                          setSelectedFiles(next);
                        }}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        style={{ display: "none" }}
        onChange={(event) => {
          const added = Array.from(event.target.files || []);
          const next = [...selectedFilesRef.current, ...added];
          selectedFilesRef.current = next;
          setSelectedFiles(next);
          event.target.value = "";
        }}
      />
      <div className="lbff-chat-sidebar">
        <div
          className="lbff-chat-sidebar-header"
          onClick={() => setIsOpen((prev) => !prev)}
          title={isOpen ? "Thu gọn" : "Mở rộng"}
        >
          <span>
            Tin nhắn
            {totalUnread > 0 && <span className="lbff-unread-pill">{totalUnread}</span>}
          </span>
          <span>{isOpen ? "▼" : "▲"}</span>
        </div>

        {isOpen && (
          <div className="lbff-chat-sidebar-body">
            <div className="lbff-chat-new-actions">
              <button
                type="button"
                onClick={() => {
                  setShowNewChat((isShowing) => !isShowing);
                  setNewChatError("");
                  setChatError("");
                }}
              >
                Tin nhắn mới / Tạo nhóm
              </button>
            </div>
            {showNewChat && (
              <div className="lbff-chat-new-panel">
                <input
                  placeholder="Tìm người dùng (tên hoặc tài khoản)"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                />
                {userResults.map((user) => (
                  <div className="lbff-chat-user-result" key={user.id}>
                    <span>{user.displayName || user.userName}</span>
                    <button type="button" onClick={() => startPrivateChat(user)}>Chat riêng</button>
                    <button
                      type="button"
                      onClick={() => {
                        setGroupMembers((prev) => prev.some((x) => sameId(x.id, user.id)) ? prev : [...prev, user]);
                        setNewChatError("");
                      }}
                    >
                      Thêm nhóm
                    </button>
                  </div>
                ))}
                <input
                  placeholder="Tên nhóm"
                  value={groupTitle}
                  onChange={(e) => {
                    setGroupTitle(e.target.value);
                    setNewChatError("");
                  }}
                />
                <div>Thành viên: {groupMembers.map((u) => u.displayName || u.userName).join(", ") || "chưa chọn"}</div>
                {newChatError && <div className="lbff-chat-error" role="alert">{newChatError}</div>}
                <button type="button" onClick={createGroup}>Tạo nhóm</button>
              </div>
            )}
            <MainContainer>
              <Sidebar position="right" style={{ width: "100%", maxWidth: "100%" }}>
                <Search
                  placeholder="Tìm kiếm hội thoại..."
                  value={searchQuery}
                  onChange={(v) => setSearchQuery(v)}
                  onClearClick={() => setSearchQuery("")}
                />
                <ConversationList loading={loadingConvs}>
                  {!loadingConvs && conversations.length === 0 && (
                    <div className="lbff-chat-empty">Không có hội thoại</div>
                  )}
                  {conversations.map((conv) => (
                    <Conversation
                      key={conv.id}
                      className={conv.unreadCount > 0 ? "lbff-conv-unread" : undefined}
                      name={conversationTitle(conv)}
                      lastSenderName=""
                      info={lastMessagePreview(conv) || getConversationTypeLabel(conv.type)}
                      unreadCnt={conv.unreadCount || 0}
                      active={sameId(activeConv?.id, conv.id)}
                      onClick={() => handleSelectConversation(conv)}
                    >
                      {conv.avatarUrl ? (
                        <Avatar src={conv.avatarUrl} name={conversationTitle(conv)} />
                      ) : (
                        <Avatar name={conversationTitle(conv)}>{initials(conversationTitle(conv))}</Avatar>
                      )}
                    </Conversation>
                  ))}
                  {hasMoreConversations && <button type="button" className="lbff-chat-load-more" onClick={loadMoreConversations}>Tải thêm hội thoại</button>}
                </ConversationList>
              </Sidebar>
            </MainContainer>
          </div>
        )}
      </div>

      {/* Participants Dialog */}
      {showParticipantsDialog && (
        <div className="lbff-dialog-overlay" onClick={() => setShowParticipantsDialog(false)}>
          <div className="lbff-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="lbff-dialog-header">
              <div className="lbff-dialog-heading">
                <h3>{canManageParticipants ? "Quản lý nhóm" : "Thành viên nhóm"}</h3>
                <div className="lbff-dialog-subtitle">
                  {conversationDetail?.title || activeConv?.title || "Nhóm chat"} · {conversationDetail?.participants?.length || 0} thành viên
                </div>
              </div>
              <button type="button" className="lbff-dialog-close" onClick={() => setShowParticipantsDialog(false)}>
                ×
              </button>
            </div>
            <div className="lbff-dialog-body">
              {loadingDetail ? (
                <div className="lbff-dialog-loading">Đang tải...</div>
              ) : (
                <>
                  {showRenameGroup && canRenameGroup && (
                    <form className="lbff-rename-group-form" onSubmit={handleRenameGroup}>
                      <input
                        type="text"
                        className="lbff-dialog-input"
                        maxLength={100}
                        value={renameGroupTitle}
                        onChange={(e) => setRenameGroupTitle(e.target.value)}
                        aria-label="Tên nhóm mới"
                        autoFocus
                      />
                      <button type="submit" className="lbff-dialog-btn" disabled={renamingGroup || !renameGroupTitle.trim()}>
                        {renamingGroup ? "Đang lưu..." : "Lưu tên"}
                      </button>
                      <button type="button" className="lbff-dialog-btn lbff-secondary" onClick={() => setShowRenameGroup(false)}>
                        Hủy
                      </button>
                    </form>
                  )}
                  <div className="lbff-participants-list">
                    {conversationDetail?.participants?.map((p) => (
                    <div key={p.id} className="lbff-participant-item">
                      <div className="lbff-participant-info">
                        <Avatar name={p.userFullName || p.userName}>{initials(p.userFullName || p.userName)}</Avatar>
                        <div>
                          <div className="lbff-participant-name">{p.userFullName || p.userName}</div>
                          <div className="lbff-participant-role">
                            {p.role === 3 || String(p.role).toLowerCase() === "admin"
                              ? "Admin"
                              : p.role === 2 || String(p.role).toLowerCase() === "teacher"
                              ? "Giáo viên"
                              : "Thành viên"}
                          </div>
                        </div>
                      </div>
                      {sameId(p.userId, currentUserId) ? (
                        !isSubjectConversation && (
                          <button
                            type="button"
                            className="lbff-participant-action lbff-danger"
                            onClick={() => setShowLeaveConfirm(true)}
                          >
                            Rời nhóm
                          </button>
                        )
                      ) : canManageParticipants ? (
                        <div className="lbff-participant-actions">
                          {!isSubjectConversation && (
                            <select
                              value={p.role}
                              onChange={(e) => handleSetRole(p.userId, e.target.value)}
                              className="lbff-role-select"
                            >
                              <option value="1">Thành viên</option>
                              <option value="3">Admin</option>
                            </select>
                          )}
                          <button
                            type="button"
                            className="lbff-participant-action lbff-danger"
                            onClick={() => handleRemoveMember(p.userId)}
                          >
                            Xóa
                          </button>
                        </div>
                      ) : null}
                    </div>
                    ))}
                  </div>
                </>
              )}
            </div>
            <div className="lbff-dialog-footer">
              {canRenameGroup && !showRenameGroup && (
                <button
                  type="button"
                  className="lbff-dialog-btn lbff-secondary"
                  onClick={() => {
                    setRenameGroupTitle(conversationDetail?.title || activeConv?.title || "");
                    setShowRenameGroup(true);
                  }}
                >
                  Đổi tên nhóm
                </button>
              )}
              {canRenameGroup && (
                <button
                  type="button"
                  className="lbff-dialog-btn lbff-danger"
                  onClick={() => setShowDeleteGroupConfirm(true)}
                >
                  Xóa nhóm
                </button>
              )}
              {canManageParticipants && (
                <button type="button" className="lbff-dialog-btn" onClick={() => setShowAddMemberDialog(true)}>
                  Thêm thành viên
                </button>
              )}
              <button type="button" className="lbff-dialog-btn lbff-secondary" onClick={() => setShowParticipantsDialog(false)}>
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Member Dialog */}
      {showAddMemberDialog && (
        <div className="lbff-dialog-overlay" onClick={() => setShowAddMemberDialog(false)}>
          <div className="lbff-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="lbff-dialog-header">
              <h3>Thêm thành viên</h3>
              <button type="button" className="lbff-dialog-close" onClick={() => setShowAddMemberDialog(false)}>
                ×
              </button>
            </div>
            <div className="lbff-dialog-body">
              <input
                type="text"
                placeholder="Tìm người dùng (tên hoặc tài khoản)"
                value={addMemberSearch}
                onChange={(e) => setAddMemberSearch(e.target.value)}
                className="lbff-dialog-input"
              />
              <div className="lbff-user-results">
                {addMemberResults.map((user) => (
                  <div key={user.id} className="lbff-user-result">
                    <span>{user.displayName || user.userName}</span>
                    <button type="button" className="lbff-user-result-btn" onClick={() => handleAddMember(user.id)}>
                      Thêm
                    </button>
                  </div>
                ))}
              </div>
            </div>
            <div className="lbff-dialog-footer">
              <button type="button" className="lbff-dialog-btn lbff-secondary" onClick={() => setShowAddMemberDialog(false)}>
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Leave Confirm Dialog */}
      {showLeaveConfirm && (
        <div className="lbff-dialog-overlay" onClick={() => setShowLeaveConfirm(false)}>
          <div className="lbff-dialog lbff-confirm" onClick={(e) => e.stopPropagation()}>
            <div className="lbff-dialog-header">
              <h3>Xác nhận rời nhóm</h3>
            </div>
            <div className="lbff-dialog-body">
              <p>Bạn có chắc muốn rời khỏi cuộc trò chuyện này không?</p>
            </div>
            <div className="lbff-dialog-footer">
              <button type="button" className="lbff-dialog-btn lbff-danger" onClick={handleLeaveConversation}>
                Rời nhóm
              </button>
              <button type="button" className="lbff-dialog-btn lbff-secondary" onClick={() => setShowLeaveConfirm(false)}>
                Hủy
              </button>
            </div>
          </div>
        </div>
      )}

      {showDeleteGroupConfirm && (
        <div className="lbff-dialog-overlay" onClick={() => setShowDeleteGroupConfirm(false)}>
          <div className="lbff-dialog lbff-confirm" onClick={(e) => e.stopPropagation()}>
            <div className="lbff-dialog-header">
              <h3>Xác nhận xóa nhóm</h3>
            </div>
            <div className="lbff-dialog-body">
              <p>Bạn có chắc muốn xóa nhóm “{conversationTitle(activeConv)}” không? Tin nhắn và tệp đính kèm trong nhóm cũng sẽ bị xóa.</p>
            </div>
            <div className="lbff-dialog-footer">
              <button type="button" className="lbff-dialog-btn lbff-danger" onClick={handleDeleteGroup}>
                Xóa nhóm
              </button>
              <button type="button" className="lbff-dialog-btn lbff-secondary" onClick={() => setShowDeleteGroupConfirm(false)}>
                Hủy
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function mountChatWidget() {
  if (!window.abp?.currentUser?.isAuthenticated) return;
  let rootEl = document.getElementById("chat-root");
  if (!rootEl) {
    rootEl = document.createElement("div");
    rootEl.id = "chat-root";
    document.body.appendChild(rootEl);
  }
  createRoot(rootEl).render(<ChatWidget />);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mountChatWidget);
} else {
  mountChatWidget();
}
