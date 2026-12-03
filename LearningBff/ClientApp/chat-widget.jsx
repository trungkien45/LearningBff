import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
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
} from "@chatscope/chat-ui-kit-react";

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
    return res.json();
  });
}

function getConversationTypeLabel(type) {
  if (type === 2 || String(type).toLowerCase() === "group") return "Nhóm";
  if (type === 1 || String(type).toLowerCase() === "private") return "Cá nhân";
  return "Hội thoại";
}

function ChatWidget() {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [conversations, setConversations] = useState([]);
  const [loadingConvs, setLoadingConvs] = useState(false);
  const [activeConv, setActiveConv] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);

  const hubRef = useRef(null);
  const activeConvRef = useRef(null);
  activeConvRef.current = activeConv;

  const currentUserId = window.abp?.currentUser?.id || null;

  useEffect(() => {
    if (!window.signalR?.HubConnectionBuilder) return;

    const connection = new window.signalR.HubConnectionBuilder()
      .withUrl("/signalr-hubs/chat")
      .withAutomaticReconnect()
      .build();

    connection.on("ReceiveMessage", (msg) => {
      if (!msg) return;
      const currentActive = activeConvRef.current;

      if (currentActive && msg.conversationId === currentActive.id) {
        setMessages((prev) => {
          if (msg.id && prev.some((m) => m.id === msg.id)) return prev;
          return [...prev, msg];
        });
      }

      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== msg.conversationId) return c;
          const isCurrent = currentActive && currentActive.id === c.id;
          return {
            ...c,
            lastMessage: msg.content || c.lastMessage,
            unreadCount: isCurrent ? 0 : (c.unreadCount || 0) + 1,
          };
        })
      );
    });

    connection.start().catch(() => {});
    hubRef.current = connection;

    return () => {
      connection.stop().catch(() => {});
      hubRef.current = null;
    };
  }, []);

  useEffect(() => {
    const conn = hubRef.current;
    const convId = activeConv?.id;
    if (!conn || !convId || conn.state !== "Connected") return;

    conn.invoke("JoinConversation", convId).catch(() => {});
    return () => {
      if (conn.state === "Connected") {
        conn.invoke("LeaveConversation", convId).catch(() => {});
      }
    };
  }, [activeConv?.id]);

  useEffect(() => {
    if (!isOpen) return;

    let cancelled = false;
    setLoadingConvs(true);

    const params = new URLSearchParams({
      skipCount: "0",
      maxResultCount: "30",
    });
    if (searchQuery.trim()) {
      params.append("filter", searchQuery.trim());
    }

    abpRequest({
      url: `/api/app/conversation/conversations?${params.toString()}`,
      type: "GET",
      abpHandleError: false,
    })
      .then((result) => {
        if (cancelled) return;
        setConversations(result?.items || []);
      })
      .catch(() => {
        if (!cancelled) setConversations([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingConvs(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, searchQuery]);

  const handleSelectConversation = (conv) => {
    setActiveConv(conv);
    setConversations((prev) =>
      prev.map((c) => (c.id === conv.id ? { ...c, unreadCount: 0 } : c))
    );

    setLoadingMsgs(true);
    const params = new URLSearchParams({
      conversationId: String(conv.id),
      skipCount: "0",
      maxResultCount: "50",
    });

    abpRequest({
      url: `/api/app/message/messages?${params.toString()}`,
      type: "GET",
      abpHandleError: false,
    })
      .then((result) => {
        const items = (result?.items || []).slice().reverse();
        setMessages(items);
      })
      .catch(() => {
        setMessages([]);
      })
      .finally(() => {
        setLoadingMsgs(false);
      });
  };

  const handleSend = (text) => {
    const content = text.trim();
    if (!activeConv || !content) return;

    abpRequest({
      url: "/api/app/message/send-message",
      type: "POST",
      contentType: "application/json",
      data: JSON.stringify({
        conversationId: activeConv.id,
        content,
      }),
      abpHandleError: true,
    }).then((msg) => {
      if (msg) {
        setMessages((prev) => {
          if (msg.id && prev.some((m) => m.id === msg.id)) return prev;
          return [...prev, msg];
        });
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: Date.now(),
            content,
            senderId: currentUserId,
            senderName: "Me",
          },
        ]);
      }
      setConversations((prev) =>
        prev.map((c) => (c.id === activeConv.id ? { ...c, lastMessage: content } : c))
      );
    });
  };

  const totalUnread = conversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0);

  return (
    <div className="lbff-chat-dock">
      {activeConv && (
        <div className="lbff-chat-window">
          <MainContainer>
            <ChatContainer>
              <ConversationHeader>
                <ConversationHeader.Content
                  userName={activeConv.title || activeConv.titleDisplay || "Hội thoại"}
                  info={`${getConversationTypeLabel(activeConv.type)} · ${loadingMsgs ? "Đang tải..." : "Đang hoạt động"}`}
                />
                <ConversationHeader.Actions>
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
              <MessageList loading={loadingMsgs}>
                {messages.map((msg, idx) => (
                  <Message
                    key={msg.id || idx}
                    model={{
                      message: msg.content || "",
                      sender: msg.senderName || "",
                      direction:
                        currentUserId && msg.senderId === currentUserId
                          ? "outgoing"
                          : "incoming",
                    }}
                  />
                ))}
              </MessageList>
              <MessageInput
                placeholder="Nhập tin nhắn..."
                onSend={handleSend}
                attachButton={false}
              />
            </ChatContainer>
          </MainContainer>
        </div>
      )}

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
            <MainContainer>
              <Sidebar position="right" style={{ width: "100%", maxWidth: "100%" }}>
                <Search
                  placeholder="Tìm kiếm hội thoại..."
                  value={searchQuery}
                  onChange={(v) => setSearchQuery(v)}
                  onClearClick={() => setSearchQuery("")}
                />
                <ConversationList loading={loadingConvs}>
                  {conversations.map((conv) => (
                    <Conversation
                      key={conv.id}
                      name={conv.title || conv.titleDisplay || "Hội thoại"}
                      info={`${getConversationTypeLabel(conv.type)}${conv.lastMessage ? ` · ${conv.lastMessage}` : ""}`}
                      unreadCnt={conv.unreadCount || 0}
                      active={activeConv?.id === conv.id}
                      onClick={() => handleSelectConversation(conv)}
                    />
                  ))}
                </ConversationList>
              </Sidebar>
            </MainContainer>
          </div>
        )}
      </div>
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
