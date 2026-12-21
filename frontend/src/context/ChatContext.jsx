import { createContext, useContext, useState } from "react";

import { useAuth } from "./AuthContext";

export const READING_RECORDS = "Reading your inventory records…";

export const welcome = (name) => ({
  id: "msg-welcome",
  sender: "ai",
  text:
    `Hello ${name || "there"}! I am your inventory assistant.\n\n` +
    "Ask me in plain language about stock levels, what to reorder, supplier lead times, expiry dates or what your stock is worth. " +
    "I answer from your live inventory records.\n\n" +
    "I can also make changes for you — \u201cadd 10 tins of Coca-Cola\u201d, \u201ccreate a product called Pepsi under Beverages\u201d, \u201cchange the price of Instant Coffee to RM9.50\u201d — and I will prepare each one for you to confirm.",
  sources: [],
  timestamp: new Date().toISOString()
});

const ChatContext = createContext(null);

export function ChatProvider({ children }) {
  const { user } = useAuth();
  const [messages, setMessages] = useState(() => [welcome(user?.full_name)]);
  const [noteStates, setNoteStates] = useState({});
  const [actionStates, setActionStates] = useState({});
  const [conversationId, setConversationId] = useState(null);
  const [isTyping, setIsTyping] = useState(false);
  const [typingText, setTypingText] = useState(READING_RECORDS);

  return (
    <ChatContext.Provider
      value={{
        messages,
        setMessages,
        noteStates,
        setNoteStates,
        actionStates,
        setActionStates,
        conversationId,
        setConversationId,
        isTyping,
        setIsTyping,
        typingText,
        setTypingText,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
}

export function useChat() {
  const context = useContext(ChatContext);
  if (!context) {
    throw new Error("useChat must be used within a ChatProvider");
  }
  return context;
}
