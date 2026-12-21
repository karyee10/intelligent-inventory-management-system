import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { READING_RECORDS, useChat, welcome } from "../context/ChatContext";
import { useInventory } from "../context/InventoryContext";
import { Icon } from "../components/Icon";
import { Select } from "../components/Select";
import { useConfirm } from "../components/ConfirmDialog";
import { formatCurrency, formatDateOnly } from "../utils/formatters";
import { ACCEPTED_FILES, FILE_KINDS, fileKind, orderFromScan, receiveBlockers, scanFile, suppliedBefore } from "../utils/deliveryScan";


function renderInline(line) {
  return line.split(/(\*\*[^*]+\*\*)/g).map((part, index) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={index}>{part.slice(2, -2)}</strong> : part
  );
}

function MessageText({ text }) {
  const blocks = [];
  text.split("\n").forEach((raw) => {
    const bullet = raw.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/);
    const last = blocks[blocks.length - 1];
    if (bullet) {
      if (last?.type === "list") last.items.push(bullet[1]);
      else blocks.push({ type: "list", items: [bullet[1]] });
    } else if (raw.trim()) {
      blocks.push({ type: "text", text: raw.trim() });
    }
  });
  return blocks.map((block, index) =>
    block.type === "list" ? (
      <ul key={index} className="message-list">
        {block.items.map((item, itemIndex) => (
          <li key={itemIndex}>{renderInline(item)}</li>
        ))}
      </ul>
    ) : (
      <p key={index}>{renderInline(block.text)}</p>
    )
  );
}

const asInput = (value) => (value === null || value === undefined ? "" : String(value));

function fromInput(type, text) {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  if (type === "number" || type === "money") {
    const n = Number(trimmed);
    return Number.isNaN(n) ? trimmed : n;
  }
  return trimmed;
}

function CardField({ field, value, onChange }) {
  const id = `card-field-${field.key}`;
  let control;
  if (field.type === "category" || field.type === "supplier") {
    control = (
      <Select
        id={id}
        value={value}
        options={field.options.map((name) => ({ value: name, label: name }))}
        onChange={onChange}
      />
    );
  } else if (field.type === "textarea") {
    control = <textarea id={id} rows="2" value={value} onChange={(e) => onChange(e.target.value)} />;
  } else {
    const inputType = { number: "number", money: "number", date: "date" }[field.type] || "text";
    control = (
      <input
        id={id}
        type={inputType}
        step={field.type === "money" ? "0.01" : field.type === "number" ? "1" : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  return (
    <div className={`form-field action-edit-field ${field.type === "textarea" ? "is-wide" : ""}`.trim()}>
      <label htmlFor={id}>{field.label}</label>
      {control}
    </div>
  );
}

const MATCH_LOOK = {
  exact: ["Matched", "tone-green"],
  likely: ["Check match", "tone-amber"],
  none: ["Not in your products", "tone-red"],
};

function DeliveryNoteCard({ result, fileName, state, onReview, onReceive, onOpen }) {
  const { products, movements } = useInventory();
  const blockers = receiveBlockers(result, { products, movements });
  const working = state?.status === "working";
  const total = result.items.reduce((sum, item) => sum + (item.quantity && item.unit_cost != null ? item.quantity * item.unit_cost : 0), 0);

  if (state?.status === "received") {
    return (
      <div className="action-card action-done">
        <p className="action-result">
          <Icon name="check" /> {state.message}
        </p>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpen(state.link)}>
          <Icon name="truck" size={14} /> Open delivery order
        </button>
      </div>
    );
  }

  return (
    <div className="action-card note-card">
      <div className="note-card-head">
        <span className={`note-file-icon kind-${fileKind(fileName).toLowerCase()}`}>
          <Icon name="fileText" size={18} />
        </span>
        <span className="note-card-title">
          <strong>{result.do_number || "No DO number on the note"}</strong>
          <span>
            {result.matched_supplier_name || result.supplier_name || "Supplier not found"}
            {result.delivery_date ? ` · ${formatDateOnly(result.delivery_date)}` : ""} · {fileName}
          </span>
        </span>
      </div>

      <ul className="note-lines">
        {result.items.map((item, index) => {
          const product = products.find((p) => p.id === item.product_id);
          const unusual = product && !suppliedBefore(product, result.supplier_id, movements);
          const [label, tone] = unusual ? ["Other supplier", "tone-amber"] : MATCH_LOOK[item.product_id ? item.match : "none"];
          return (
            <li key={index}>
              <span className="note-line-name">
                <span>{item.product_name || item.description}</span>
                {item.product_name && item.product_name !== item.description && <em>On note: {item.description}</em>}
                {unusual && <em className="note-line-warn">Usually from {product.supplier_name}; never from this supplier</em>}
              </span>
              <span className="note-line-qty">{item.quantity ? `×${item.quantity}` : "No qty"}</span>
              <span className="note-line-cost">{item.unit_cost != null ? formatCurrency(item.unit_cost) : ""}</span>
              <span className={`batch-pill ${tone}`}>{label}</span>
            </li>
          );
        })}
      </ul>

      {total > 0 && (
        <p className="note-total">
          {result.items.length} line{result.items.length === 1 ? "" : "s"} · Total <strong>{formatCurrency(total)}</strong>
        </p>
      )}

      {result.warnings?.map((warning) => (
        <p key={warning} className="action-warning">
          <Icon name="warning" /> {warning}
        </p>
      ))}
      {state?.error && <p className="action-error">{state.error}</p>}

      <div className="action-buttons">
        <button type="button" className="btn btn-primary btn-sm" onClick={onReview} disabled={working}>
          <Icon name="edit" size={14} /> Review &amp; Receive
        </button>
        {blockers.length === 0 ? (
          <button type="button" className="btn btn-success btn-sm" onClick={onReceive} disabled={working}>
            <Icon name="stockIn" size={14} /> {working ? "Receiving…" : "Receive Now"}
          </button>
        ) : (
          <span className="note-blocked">Review first: {blockers.join(", ")}.</span>
        )}
      </div>
    </div>
  );
}

function ActionCard({ action, state, onConfirm, onCancel, onOpen, onEdit }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState(null);

  if (state?.status === "confirmed") {
    return (
      <div className="action-card action-done">
        <p className="action-result">
          <Icon name="check" /> {state.message}
        </p>
        {state.link && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpen(state.link)}>
            {state.linkLabel || "Open it"}
          </button>
        )}
      </div>
    );
  }

  if (state?.status === "cancelled") {
    return (
      <div className="action-card action-cancelled">
        <p className="action-result">Cancelled. Nothing was changed.</p>
      </div>
    );
  }

  if (state?.status === "replaced") {
    return (
      <div className="action-card action-cancelled">
        <p className="action-result">
          <Icon name="refresh" /> Replaced by the updated card below. Nothing was saved from this one.
        </p>
      </div>
    );
  }

  const working = state?.status === "working";
  const canEdit = action.fields?.length > 0;

  const startEditing = () => {
    setDraft(Object.fromEntries(action.fields.map((f) => [f.key, asInput(f.value)])));
    setEditError(null);
    setEditing(true);
  };

  const saveEdits = async () => {
    const changes = {};
    for (const field of action.fields) {
      if (draft[field.key] !== asInput(field.value)) changes[field.key] = fromInput(field.type, draft[field.key]);
    }
    if (Object.keys(changes).length === 0) {
      setEditing(false);
      return;
    }
    setSaving(true);
    setEditError(null);
    try {
      await onEdit(changes);
      setEditing(false);
    } catch (err) {
      setEditError(err.message || "Those changes could not be applied.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={`action-card ${editing ? "is-editing" : ""}`.trim()}>
      <span className="action-title">
        <Icon name={editing ? "edit" : "movements"} />{" "}
        {editing ? "Editing — nothing is saved until you confirm" : "Ready to record — please confirm"}
        {action.edited && !editing && <span className="action-edited-tag">Edited</span>}
      </span>

      <p className="action-summary">{action.summary}</p>

      {editing ? (
        <div className="action-edit-grid">
          {action.fields.map((field) => (
            <CardField
              key={field.key}
              field={field}
              value={draft[field.key] ?? ""}
              onChange={(value) => setDraft((d) => ({ ...d, [field.key]: value }))}
            />
          ))}
        </div>
      ) : (
        <dl className="action-details">
          {action.details.map((detail) => (
            <div key={detail.label} className="action-detail">
              <dt>{detail.label}</dt>
              <dd>{detail.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {!editing &&
        action.warnings?.map((warning) => (
          <p key={warning} className="action-warning">
            <Icon name="warning" /> {warning}
          </p>
        ))}

      {editing && editError && <p className="action-error">{editError}</p>}
      {!editing && state?.error && <p className="action-error">{state.error}</p>}

      <div className="action-buttons">
        {editing ? (
          <>
            <button type="button" className="btn btn-primary btn-sm" onClick={saveEdits} disabled={saving}>
              {saving ? "Checking…" : "Save changes"}
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(false)} disabled={saving}>
              Discard
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-primary btn-sm" onClick={onConfirm} disabled={working}>
              {working ? "Recording…" : "Confirm and record"}
            </button>
            {canEdit && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={startEditing} disabled={working}>
                <Icon name="edit" size={14} /> Edit
              </button>
            )}
            <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel} disabled={working}>
              Cancel
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export function AiAssistant() {
  const { user } = useAuth();
  const { confirmAssistantAction, cancelAssistantAction, receiveDeliveryOrder, products } = useInventory();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const fileInput = useRef(null);

  const {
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
  } = useChat();
  const [inputMessage, setInputMessage] = useState("");

  const streamRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    const stream = streamRef.current;
    if (stream) stream.scrollTo({ top: stream.scrollHeight, behavior: "smooth" });
  }, [messages, isTyping]);

  const sampleQueries = [
    "Which products are running low on stock?",
    "What is my total stock worth?",
    "Show items expiring soon or expired",
    "Which items are overstocked?",
    "List my suppliers and their lead times",
    "Record a delivery I have just received",
    "Add a new product to my catalogue"
  ];

  const handleSendMessage = async (textToSend) => {
    const text = (textToSend || inputMessage).trim();
    if (!text || isTyping) return;

    setMessages((prev) => [
      ...prev,
      { id: `user-${Date.now()}`, sender: "user", text, timestamp: new Date().toISOString() }
    ]);
    setInputMessage("");
    setIsTyping(true);

    try {
      const response = await api.post("/api/assistant/chat", {
        message: text,
        conversation_id: conversationId
      });
      setConversationId(response.conversation_id);
      if (response.replaced_action_ids?.length) {
        setActionStates((prev) => {
          const next = { ...prev };
          for (const id of response.replaced_action_ids) next[id] = { ...next[id], status: "replaced" };
          return next;
        });
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `ai-${Date.now()}`,
          sender: "ai",
          text: response.reply,
          sources: response.sources || [],
          action: response.action || null,
          choices: response.choices || [],
          timestamp: new Date().toISOString()
        }
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          sender: "ai",
          text: err.message || "Sorry, I could not reach the assistant. Please try again.",
          sources: [],
          timestamp: new Date().toISOString(),
          isError: true
        }
      ]);
    } finally {
      setIsTyping(false);
    }
  };

  const handleAttach = async (file) => {
    if (!file || isTyping) return;
    const now = new Date().toISOString();
    setMessages((prev) => [
      ...prev,
      { id: `user-${Date.now()}`, sender: "user", text: file.name, attachment: fileKind(file.name), timestamp: now }
    ]);
    setTypingText(`Reading ${file.name}…`);
    setIsTyping(true);
    try {
      const result = await scanFile(file);
      const found = result.items.length;
      const matched = result.items.filter((item) => item.product_id).length;
      const text = found
        ? `I read **${result.do_number || "a delivery note"}**${
            result.matched_supplier_name || result.supplier_name ? ` from **${result.matched_supplier_name || result.supplier_name}**` : ""
          }${result.delivery_date ? `, dated ${formatDateOnly(result.delivery_date)}` : ""}. ` +
          `It lists ${found} product line${found === 1 ? "" : "s"}; ${matched === found ? "all" : matched} matched your products. Nothing has been received yet.`
        : "I opened that file but found no product lines on it. Check it is the delivery note and try again.";
      setMessages((prev) => [
        ...prev,
        {
          id: `ai-${Date.now()}`,
          sender: "ai",
          text,
          delivery: found ? { result, fileName: file.name } : null,
          timestamp: new Date().toISOString()
        }
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { id: `err-${Date.now()}`, sender: "ai", text: err.message, sources: [], isError: true, timestamp: new Date().toISOString() }
      ]);
    } finally {
      setIsTyping(false);
      setTypingText(READING_RECORDS);
    }
  };

  const reviewNote = (delivery) =>
    navigate("/movements/delivery-orders/new", { state: { scan: { result: delivery.result, fileName: delivery.fileName } } });

  const receiveNote = async (messageId, delivery) => {
    const order = orderFromScan(delivery.result, products);
    const units = order.items.reduce((sum, item) => sum + item.quantity, 0);
    const ok = await confirm({
      title: order.do_number ? `Receive ${order.do_number}?` : "Receive this delivery?",
      message: `${order.items.length} product line${order.items.length === 1 ? "" : "s"}, ${units} units, will be added to stock as read from ${delivery.fileName}.${order.do_number ? "" : " It has no DO number, so it will be given the next number in your sequence."} To change anything first, choose Review & Receive instead.`,
      confirmLabel: "Receive now"
    });
    if (!ok) return;
    setNoteStates((prev) => ({ ...prev, [messageId]: { status: "working" } }));
    try {
      const saved = await receiveDeliveryOrder(order);
      setNoteStates((prev) => ({
        ...prev,
        [messageId]: {
          status: "received",
          message: `Received ${saved.do_number}: ${saved.line_count} product line${saved.line_count === 1 ? "" : "s"}, ${saved.total_quantity} units now in stock.`,
          link: `/movements/delivery-orders/${saved.id}`
        }
      }));
    } catch (err) {
      setNoteStates((prev) => ({ ...prev, [messageId]: { status: "pending", error: err.message } }));
    }
  };

  const setActionState = (id, state) => setActionStates((prev) => ({ ...prev, [id]: { ...prev[id], ...state } }));

  const handleEditAction = async (action, changes) => {
    const result = await api.patch(`/api/assistant/actions/${action.id}`, { changes });
    setMessages((prev) =>
      prev.map((m) => (m.action?.id === action.id ? { ...m, action: result.action, text: result.reply } : m))
    );
    setActionState(action.id, { error: null });
  };

  const handleConfirmAction = async (action) => {
    setActionState(action.id, { status: "working", error: null });
    try {
      const result = await confirmAssistantAction(action.id);
      setActionState(action.id, {
        status: "confirmed",
        message: result.message,
        link: result.link,
        linkLabel: result.link_label
      });
    } catch (err) {
      setActionState(action.id, {
        status: "pending",
        error: err.message || "That could not be recorded. Please try again."
      });
    }
  };

  const handleCancelAction = async (action) => {
    setActionState(action.id, { status: "working", error: null });
    try {
      await cancelAssistantAction(action.id);
    } catch {
    }
    setActionState(action.id, { status: "cancelled" });
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const clearChat = () => {
    setConversationId(null);
    setMessages([welcome(user?.full_name)]);
    setActionStates({});
    setNoteStates({});
  };

  return (
    <div className="page-container chat-page-container">
      <div className="page-header chat-header">
        <div>
          <h1 className="page-title">
            <Icon name="sparkles" /> AI Inventory Assistant
          </h1>
          <p className="page-subtitle">Answers grounded in your live inventory records</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={clearChat} disabled={isTyping}>
            <Icon name="refresh" /> New Chat
          </button>
        </div>
      </div>

      <div className="chat-card">
        <div className="chat-messages-stream" ref={streamRef}>
          {messages.map((msg, index) => (
            <div key={msg.id} className={`chat-message-row ${msg.sender === "user" ? "user-row" : "ai-row"}`}>
              <div className="message-avatar">
                {msg.sender === "user" ? (
                  <span>
                    <Icon name="user" />
                  </span>
                ) : (
                  <span className="ai-badge-icon">
                    <Icon name="sparkles" />
                  </span>
                )}
              </div>

              <div className="message-bubble-wrapper">
                <div
                  className={`message-bubble ${msg.sender === "user" ? "bubble-user" : "bubble-ai"} ${msg.isError ? "bubble-error" : ""}`}
                >
                  {msg.attachment ? (
                    <span className="message-attachment">
                      <Icon name="paperclip" size={15} /> {msg.text}
                      <span className="message-attachment-kind">{msg.attachment}</span>
                    </span>
                  ) : (
                    <div className="message-text">
                      <MessageText text={msg.text} />
                    </div>
                  )}

                  {msg.delivery && (
                    <DeliveryNoteCard
                      result={msg.delivery.result}
                      fileName={msg.delivery.fileName}
                      state={noteStates[msg.id]}
                      onReview={() => reviewNote(msg.delivery)}
                      onReceive={() => receiveNote(msg.id, msg.delivery)}
                      onOpen={(link) => navigate(link)}
                    />
                  )}

                  {msg.choices?.length > 0 && index === messages.length - 1 && (
                    <div className="reply-choices" role="group" aria-label="Choose an answer">
                      {msg.choices.map((choice) => (
                        <button
                          key={choice}
                          type="button"
                          className="reply-choice"
                          onClick={() => handleSendMessage(choice)}
                          disabled={isTyping}
                        >
                          {choice}
                        </button>
                      ))}

                      <button
                        type="button"
                        className="reply-choice is-other"
                        onClick={() => inputRef.current?.focus()}
                        disabled={isTyping}
                      >
                        Something else…
                      </button>
                    </div>
                  )}

                  {msg.action && (
                    <ActionCard
                      action={msg.action}
                      state={actionStates[msg.action.id]}
                      onConfirm={() => handleConfirmAction(msg.action)}
                      onCancel={() => handleCancelAction(msg.action)}
                      onOpen={(link) => navigate(link)}
                      onEdit={(changes) => handleEditAction(msg.action, changes)}
                    />
                  )}

                  {msg.sources && msg.sources.length > 0 && (
                    <div className="rag-sources-box">
                      <span className="sources-title">
                        <Icon name="database" /> Answered from these records:
                      </span>
                      <div className="sources-pills">
                        {msg.sources.map((src, i) => (
                          <span key={i} className="source-pill">
                            {src.sku ? `${src.sku} · ${src.name}` : src.name}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
                <span className="message-time">
                  {new Date(msg.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </span>
              </div>
            </div>
          ))}

          {isTyping && (
            <div className="chat-message-row ai-row">
              <div className="message-avatar">
                <span className="ai-badge-icon">
                  <Icon name="sparkles" />
                </span>
              </div>
              <div className="message-bubble-wrapper">
                <div className="message-bubble bubble-ai typing-bubble">
                  <span className="typing-dot"></span>
                  <span className="typing-dot"></span>
                  <span className="typing-dot"></span>
                  <span className="typing-text">{typingText}</span>
                </div>
              </div>
            </div>
          )}

        </div>

        <div className="suggested-queries-bar">
          <span className="suggested-title">
            <Icon name="bulb" /> Try asking:
          </span>
          <div className="chips-scroll">
            {sampleQueries.map((q) => (
              <button key={q} type="button" className="chip-btn" onClick={() => handleSendMessage(q)} disabled={isTyping}>
                {q}
              </button>
            ))}
          </div>
        </div>

        <div className="chat-input-container">
          <input
            ref={fileInput}
            type="file"
            accept={ACCEPTED_FILES}
            hidden
            onChange={(e) => {
              handleAttach(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            className="btn-attach"
            onClick={() => fileInput.current?.click()}
            disabled={isTyping}
            title={`Attach a delivery note: ${FILE_KINDS}`}
            aria-label="Attach a delivery note"
          >
            <Icon name="paperclip" size={19} />
          </button>
          <textarea
            ref={inputRef}
            className="chat-textarea"
            placeholder="Ask about stock, reorders, suppliers or expiry dates, or attach a delivery note with the paperclip..."
            rows="2"
            maxLength={1000}
            value={inputMessage}
            onChange={(e) => setInputMessage(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isTyping}
          />
          <button
            type="button"
            className="btn btn-primary btn-send"
            onClick={() => handleSendMessage()}
            disabled={!inputMessage.trim() || isTyping}
          >
            Send <Icon name="sparkles" />
          </button>
        </div>
      </div>
    </div>
  );
}
