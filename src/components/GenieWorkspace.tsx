"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  Mic,
  Minus,
  Plus,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Square,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  Wrench,
} from "lucide-react";
import { Navbar } from "./Navbar";
import { RichText } from "./RichText";
import { LiveOrderCard } from "./LiveOrderCard";
import { ProfileModal } from "./ProfileModal";
import type { CartView, OrderPreview, OrderRecord, ToolTraceEntry, UserProfile } from "@/lib/types";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  tool_calls: ToolTraceEntry[];
  preview?: OrderPreview | null;
  order?: OrderRecord | null;
  high_value_prompt?: boolean;
  ignored_injection?: boolean;
  engine?: string;
}

interface SuggestionPayload {
  time_of_day: string;
  weather: { label: string; temp_c: number; icon: string };
  chips: Array<{ label: string; prompt: string; tag: string }>;
}

export function GenieWorkspace({ initialUser }: { initialUser: UserProfile }) {
  const [user, setUser] = useState<UserProfile>(initialUser);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [liveStatus, setLiveStatus] = useState<string | null>(null);
  const [liveTools, setLiveTools] = useState<ToolTraceEntry[]>([]);
  const [cart, setCart] = useState<CartView | null>(null);
  const [suggestions, setSuggestions] = useState<SuggestionPayload | null>(null);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const [showProfile, setShowProfile] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [groupLink, setGroupLink] = useState<string | null>(null);
  const [copiedGroup, setCopiedGroup] = useState(false);
  const [creatingGroup, setCreatingGroup] = useState(false);

  const chatEndRef = useRef<HTMLDivElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const cancelRecordingRef = useRef(false);
  const sendMessageRef = useRef<typeof sendMessage>(null!);

  async function refreshCart() {
    const res = await fetch("/api/cart");
    if (res.ok) setCart(await res.json());
  }

  async function refreshSuggestions() {
    const res = await fetch("/api/suggestions");
    if (res.ok) setSuggestions(await res.json());
  }

  useEffect(() => {
    refreshCart();
    refreshSuggestions();
    fetch("/api/chat")
      .then((r) => (r.ok ? r.json() : { messages: [] }))
      .then((data) => {
        if (Array.isArray(data.messages)) {
          setMessages(
            data.messages.map((m: Record<string, unknown>) => ({
              id: String(m.id),
              role: m.role as "user" | "assistant",
              content: String(m.content),
              tool_calls: (m.tool_calls as ToolTraceEntry[]) || [],
              preview: (m.metadata as Record<string, unknown>)?.preview as OrderPreview | null | undefined,
              high_value_prompt: Boolean((m.metadata as Record<string, unknown>)?.high_value_prompt),
              ignored_injection: Boolean((m.metadata as Record<string, unknown>)?.ignored_injection),
              engine: String((m.metadata as Record<string, unknown>)?.engine || ""),
            }))
          );
        }
      });
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, liveTools, streaming]);

  function speak(text: string) {
    if (!ttsEnabled || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const clean = text.replace(/\*\*|`|_/g, "").replace(/₹/g, "rupees ").slice(0, 260);
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = "en-IN";
    window.speechSynthesis.speak(utter);
  }

  async function sendMessage(
    rawText: string,
    confirm?: { confirmation_id?: string; high_value_confirmed?: boolean }
  ) {
    const text = rawText.trim();
    if (!text || streaming) return;

    const userMsg: ChatMessage = {
      id: `local_u_${Date.now()}`,
      role: "user",
      content: text,
      tool_calls: [],
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setStreaming(true);
    setLiveStatus("Finding the best options...");
    setLiveTools([]);

    const streamMsgId = `local_a_${Date.now()}`;
    let accumulated = "";
    const collectedTools: ToolTraceEntry[] = [];

    setMessages((prev) => [
      ...prev,
      { id: streamMsgId, role: "assistant", content: "", tool_calls: [] },
    ]);

    try {
      const resp = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({ message: text, confirm }),
      });

      if (!resp.ok || !resp.body) {
        throw new Error(`Chat error (${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const eventMatch = frame.match(/^event:\s*(.+)$/m);
          const dataMatch = frame.match(/^data:\s*(.+)$/m);
          if (!eventMatch || !dataMatch) continue;
          const eventName = eventMatch[1].trim();
          const data = JSON.parse(dataMatch[1]);

          if (eventName === "status") {
            setLiveStatus(data.message);
          } else if (eventName === "tool_call") {
            collectedTools.push(data);
            setLiveTools([...collectedTools]);
            setMessages((prev) =>
              prev.map((m) => (m.id === streamMsgId ? { ...m, tool_calls: [...collectedTools] } : m))
            );
          } else if (eventName === "token") {
            accumulated += data.text;
            setLiveStatus(null);
            setMessages((prev) =>
              prev.map((m) => (m.id === streamMsgId ? { ...m, content: accumulated } : m))
            );
          } else if (eventName === "done") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === streamMsgId
                  ? {
                      ...m,
                      content: data.reply,
                      tool_calls: data.tool_calls || collectedTools,
                      preview: data.preview || null,
                      order: data.order || null,
                      high_value_prompt: Boolean(data.high_value_prompt),
                      ignored_injection: Boolean(data.ignored_injection),
                      engine: data.engine,
                    }
                  : m
              )
            );
            if (data.cart) setCart(data.cart);
            else refreshCart();
            if (data.order) refreshSuggestions();
            speak(data.reply);
          } else if (eventName === "error") {
            setMessages((prev) =>
              prev.map((m) => (m.id === streamMsgId ? { ...m, content: `Error: ${data.message}` } : m))
            );
          }
        }
      }
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === streamMsgId
            ? { ...m, content: `Something went wrong: ${err instanceof Error ? err.message : "Network error"}` }
            : m
        )
      );
    } finally {
      setStreaming(false);
      setLiveStatus(null);
      setLiveTools([]);
    }
  }

  sendMessageRef.current = sendMessage;

  function releaseMediaResources() {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    setListening(false);
    setRecordSeconds(0);
  }

  function stopVoiceRecording(discard = false) {
    cancelRecordingRef.current = discard;
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        rec.stop();
      } catch {
        releaseMediaResources();
      }
    } else {
      releaseMediaResources();
    }
  }

  useEffect(() => {
    return () => {
      stopVoiceRecording(true);
    };
  }, []);

  async function handleVoiceToggle() {
    setVoiceError(null);

    // If recording, stop ONCE and transcribe the single complete audio clip
    if (mediaRecorderRef.current) {
      stopVoiceRecording(false);
      return;
    }

    if (streaming || transcribing) return;

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setVoiceError("Audio recording is not supported in this browser.");
      return;
    }

    // Cancel any TTS playback so the mic never records Genie's own voice
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setVoiceError("Microphone access denied. Allow mic permission in your browser and try again.");
      return;
    }

    const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
    const mimeType = candidates.find((m) => MediaRecorder.isTypeSupported(m));
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);

    mediaStreamRef.current = stream;
    mediaRecorderRef.current = recorder;
    audioChunksRef.current = [];
    cancelRecordingRef.current = false;
    setRecordSeconds(0);
    setListening(true);

    const startedAt = Date.now();
    recordTimerRef.current = setInterval(() => {
      const secs = Math.floor((Date.now() - startedAt) / 1000);
      setRecordSeconds(secs);
      // Auto-stop at 30 seconds to keep clips crisp
      if (secs >= 30 && mediaRecorderRef.current?.state === "recording") {
        stopVoiceRecording(false);
      }
    }, 250);

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        audioChunksRef.current.push(e.data);
      }
    };

    recorder.onstop = async () => {
      const shouldDiscard = cancelRecordingRef.current;
      const blobType = recorder.mimeType || mimeType || "audio/webm";
      const chunks = [...audioChunksRef.current];
      audioChunksRef.current = [];
      releaseMediaResources();

      if (shouldDiscard || chunks.length === 0) return;

      const audioBlob = new Blob(chunks, { type: blobType });
      if (audioBlob.size < 400) {
        setVoiceError("Recording was too short. Hold/speak a bit longer, then click Stop.");
        return;
      }

      setTranscribing(true);
      try {
        const fd = new FormData();
        const ext = blobType.includes("mp4") ? "mp4" : blobType.includes("ogg") ? "ogg" : "webm";
        fd.append("audio", audioBlob, `order.${ext}`);

        const res = await fetch("/api/transcribe", {
          method: "POST",
          body: fd,
        });
        const data = (await res.json()) as { transcript?: string; message?: string };
        if (!res.ok) {
          setVoiceError(data.message || "Could not transcribe audio.");
          return;
        }
        const transcript = (data.transcript || "").trim();
        if (!transcript) {
          setVoiceError("Didn't catch any speech — please try again.");
          return;
        }
        setInput(transcript);
        sendMessageRef.current(transcript);
      } catch {
        setVoiceError("Network error while transcribing audio.");
      } finally {
        setTranscribing(false);
      }
    };

    recorder.start();
  }

  async function updateQty(dishId: string, nextQty: number) {
    const res = await fetch(`/api/cart/items/${encodeURIComponent(dishId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ quantity: nextQty }),
    });
    if (res.ok) setCart(await res.json());
  }

  async function handleClearCart() {
    const res = await fetch("/api/cart", { method: "DELETE" });
    if (res.ok) setCart(await res.json());
  }

  async function handleResetChat() {
    await fetch("/api/chat", { method: "DELETE" });
    setMessages([]);
  }

  async function handleStartGroupOrder() {
    if (!cart?.restaurant_id) return;
    setCreatingGroup(true);
    try {
      const res = await fetch("/api/group", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restaurant_id: cart.restaurant_id }),
      });
      const data = await res.json();
      if (res.ok && data.code) {
        setGroupLink(`${window.location.origin}/group/${data.code}`);
      }
    } finally {
      setCreatingGroup(false);
    }
  }

  function copyGroupLink() {
    if (!groupLink) return;
    navigator.clipboard.writeText(groupLink);
    setCopiedGroup(true);
    setTimeout(() => setCopiedGroup(false), 2000);
  }

  return (
    <div className="flex min-h-screen flex-col">
      <Navbar user={user} onProfileClick={() => setShowProfile(true)} />

      <main className="mx-auto grid w-full max-w-[1440px] flex-1 grid-cols-1 gap-5 px-4 py-5 lg:grid-cols-[1fr_370px] sm:px-6">
        {/* LEFT: Streaming Genie Chat */}
        <section className="flex h-[calc(100vh-112px)] min-h-[540px] flex-col overflow-hidden rounded-2xl border border-[#e7e5df] bg-white shadow-xs">
          {/* Chat Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#efede7] px-5 py-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#f2542d] to-[#ff8c42] text-white shadow-xs">
                <Sparkles className="h-4.5 w-4.5" />
              </div>
              <div>
                <h1 className="text-sm font-bold text-[#16171d]">Genie</h1>
                <p className="text-[11px] text-[#646775]">
                  Your personal food ordering assistant
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {suggestions && (
                <span className="hidden rounded-full bg-[#faf9f6] border border-[#e7e5df] px-2.5 py-1 text-[11px] font-medium text-[#585b68] sm:inline-flex items-center gap-1">
                  <span>{suggestions.weather.icon}</span>
                  <span>{user.city} {suggestions.weather.temp_c}°C • {suggestions.weather.label}</span>
                </span>
              )}
              <button
                onClick={() => setTtsEnabled((v) => !v)}
                className={`rounded-lg border p-1.5 transition ${
                  ttsEnabled
                    ? "border-[#f2542d] bg-[#fff1ec] text-[#dc431e]"
                    : "border-[#e7e5df] text-[#646775] hover:bg-[#f2f0ea]"
                }`}
                title="Toggle voice read-aloud"
              >
                {ttsEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              </button>
              <button
                onClick={handleResetChat}
                className="inline-flex items-center gap-1 rounded-lg border border-[#e7e5df] px-2.5 py-1.5 text-xs font-medium text-[#585b68] hover:bg-[#f2f0ea]"
                title="New conversation"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset
              </button>
            </div>
          </div>

          {/* Messages */}
          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
            {messages.length === 0 && (
              <div className="mx-auto flex max-w-xl flex-col items-center justify-center py-8 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#fff1ec] text-[#f2542d]">
                  <Sparkles className="h-7 w-7" />
                </div>
                <h2 className="mt-4 text-xl font-bold tracking-tight text-[#16171d]">
                  What are you craving, {user.name.split(" ")[0]}?
                </h2>
                <p className="mt-1.5 text-sm text-[#646775]">
                  Ask in English or Hinglish. Genie filters every dish against your{" "}
                  <strong className="capitalize text-[#16171d]">{user.diet}</strong> diet
                  {user.allergens.length > 0 && (
                    <> and avoids <strong className="text-rose-700">{user.allergens.join(", ")}</strong></>
                  )}
                  , then always asks before placing an order.
                </p>

                <div className="mt-6 grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
                  {(suggestions?.chips ?? [
                    {
                      label: "Spicy under ₹300 in 30 mins",
                      prompt: "order something spicy under 300 that arrives in 30 minutes",
                      tag: "Fast",
                    },
                    {
                      label: "Hinglish: teekha kuch bhej do",
                      prompt: "kuch teekha 350 ke andar bhej do",
                      tag: "Hinglish",
                    },
                  ]).map((chip, idx) => (
                    <button
                      key={idx}
                      onClick={() => sendMessage(chip.prompt)}
                      className="flex flex-col items-start rounded-xl border border-[#e7e5df] bg-[#faf9f6] p-3 text-left transition hover:border-[#f2542d] hover:bg-[#fff8f5]"
                    >
                      <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-[#dc431e] border border-[#f5d5cb]">
                        {chip.tag}
                      </span>
                      <span className="mt-1.5 text-xs font-semibold text-[#16171d]">{chip.label}</span>
                      <span className="mt-0.5 line-clamp-1 text-[11px] text-[#7a7d8a]">“{chip.prompt}”</span>
                    </button>
                  ))}
                  <button
                    onClick={() => sendMessage("order 10 paneer biryanis for the office")}
                    className="flex flex-col items-start rounded-xl border border-[#e7e5df] bg-[#faf9f6] p-3 text-left transition hover:border-amber-400 hover:bg-amber-50/40"
                  >
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                      Team Order
                    </span>
                    <span className="mt-1.5 text-xs font-semibold text-[#16171d]">Order for the office</span>
                    <span className="mt-0.5 line-clamp-1 text-[11px] text-[#7a7d8a]">
                      “order 10 paneer biryanis for the office”
                    </span>
                  </button>
                </div>
              </div>
            )}

            {messages.map((msg) => {
              const isUser = msg.role === "user";
              const traceOpen = expandedTraces[msg.id] ?? false;

              return (
                <div key={msg.id} className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}>
                  {/* Tool trace chip bar (G1) */}
                  {!isUser && msg.tool_calls && msg.tool_calls.length > 0 && (
                    <div className="mb-1.5 max-w-[92%]">
                      <button
                        onClick={() =>
                          setExpandedTraces((prev) => ({ ...prev, [msg.id]: !traceOpen }))
                        }
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#e7e5df] bg-[#faf9f6] px-2.5 py-1 text-[11px] font-medium text-[#585b68] transition hover:bg-[#f1efe9]"
                      >
                        <Wrench className="h-3 w-3 text-[#f2542d]" />
                        <span>
                          {msg.tool_calls.length} action{msg.tool_calls.length > 1 ? "s" : ""}
                        </span>
                        <span className="text-[#8e919d]">
                          ({msg.tool_calls.reduce((s, t) => s + t.duration_ms, 0)} ms)
                        </span>
                        {msg.ignored_injection && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-1.5 py-0.2 text-[10px] font-semibold text-amber-800">
                            <ShieldAlert className="h-2.5 w-2.5" />
                            Filtered
                          </span>
                        )}
                        {traceOpen ? (
                          <ChevronDown className="h-3 w-3" />
                        ) : (
                          <ChevronRight className="h-3 w-3" />
                        )}
                      </button>

                      {traceOpen && (
                        <div className="mt-1.5 space-y-1.5 rounded-xl border border-[#e7e5df] bg-[#faf9f6] p-2.5">
                          {msg.tool_calls.map((tc) => (
                            <div
                              key={tc.id}
                              className={`rounded-lg border bg-white p-2 text-[11px] ${
                                tc.is_error ? "border-rose-200" : "border-[#e7e5df]"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 font-mono font-semibold">
                                  <span
                                    className={`h-2 w-2 rounded-full ${
                                      tc.is_error ? "bg-rose-500" : "bg-emerald-500"
                                    }`}
                                  />
                                  <span className="text-[#16171d]">{tc.tool}</span>
                                </div>
                                <span className="text-[#8e919d]">{tc.duration_ms} ms</span>
                              </div>
                              <div className="mt-1 font-mono text-[10px] text-[#646775] break-all">
                                args: {JSON.stringify(tc.args)}
                              </div>
                              {tc.is_error && (
                                <div className="mt-1 font-mono text-[10px] text-rose-600 break-all">
                                  {JSON.stringify(tc.result)}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Chat bubble */}
                  <div
                    className={`max-w-[90%] rounded-2xl px-4 py-3 sm:max-w-[78%] ${
                      isUser
                        ? "bg-[#16171d] text-white"
                        : "border border-[#efede7] bg-[#faf9f6] text-[#16171d]"
                    }`}
                  >
                    {msg.content ? (
                      isUser ? (
                        <p className="text-[14px] leading-relaxed">{msg.content}</p>
                      ) : (
                        <RichText text={msg.content} />
                      )
                    ) : (
                      <div className="flex items-center gap-2 text-xs text-[#646775]">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#f2542d]" />
                        <span>{liveStatus || "Working..."}</span>
                      </div>
                    )}
                  </div>

                  {/* Inline Confirmation Preview Action Card */}
                  {!isUser && msg.preview && (
                    <div className="mt-2 w-full max-w-md rounded-2xl border border-[#f5cfc4] bg-[#fff8f5] p-3.5 shadow-xs">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-[#16171d]">Ready to place your order?</span>
                      </div>
                      <p className="mt-1 text-xs text-[#585b68]">
                        {msg.preview.restaurant_name} • <strong>₹{msg.preview.total}</strong> • ETA{" "}
                        {msg.preview.eta_minutes} mins
                      </p>
                      {msg.preview.requires_high_value_confirmation && (
                        <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-amber-100/80 px-2.5 py-1.5 text-[11px] font-medium text-amber-900">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>Large order over ₹2,000 — please confirm to proceed.</span>
                        </div>
                      )}
                      <div className="mt-3 flex gap-2">
                        <button
                          disabled={streaming}
                          onClick={() =>
                            sendMessage(
                              msg.preview!.requires_high_value_confirmation
                                ? `Yes, confirm ₹${msg.preview!.total}`
                                : "Yes, place my order",
                              {
                                confirmation_id: msg.preview!.confirmation_id,
                                high_value_confirmed: msg.preview!.requires_high_value_confirmation,
                              }
                            )
                          }
                          className="flex-1 rounded-xl bg-[#f2542d] px-3 py-2 text-xs font-bold text-white transition hover:bg-[#dc431e] disabled:opacity-50"
                        >
                          {msg.preview.requires_high_value_confirmation
                            ? `Confirm ₹${msg.preview.total} Order`
                            : `Confirm & Place Order (₹${msg.preview.total})`}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Inline Live SSE Order Tracker (G3) */}
                  {!isUser && msg.order && (
                    <div className="mt-2 w-full max-w-md">
                      <LiveOrderCard initialOrder={msg.order} compact />
                    </div>
                  )}
                </div>
              );
            })}
            <div ref={chatEndRef} />
          </div>

          {/* Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (mediaRecorderRef.current) {
                stopVoiceRecording(false);
                return;
              }
              sendMessage(input);
            }}
            className="border-t border-[#efede7] bg-[#faf9f6] p-3"
          >
            {(listening || transcribing || voiceError) && (
              <div
                className={`mb-2 flex items-center justify-between rounded-xl px-3 py-1.5 text-[11px] font-medium ${
                  voiceError
                    ? "border border-rose-200 bg-rose-50 text-rose-700"
                    : "border border-[#f5cfc4] bg-[#fff1ec] text-[#dc431e]"
                }`}
              >
                <span className="flex items-center gap-1.5">
                  {listening && <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />}
                  {transcribing && <Loader2 className="h-3 w-3 animate-spin" />}
                  {voiceError ??
                    (transcribing
                      ? "Processing your voice order…"
                      : `Recording… 0:${String(recordSeconds).padStart(2, "0")} — click Stop (■) when done to send`)}
                </span>
                {listening && (
                  <button
                    type="button"
                    onClick={() => stopVoiceRecording(true)}
                    className="ml-2 underline"
                  >
                    Cancel
                  </button>
                )}
                {voiceError && (
                  <button
                    type="button"
                    onClick={() => setVoiceError(null)}
                    className="ml-2 underline"
                  >
                    Dismiss
                  </button>
                )}
              </div>
            )}
            <div className="flex items-center gap-2 rounded-2xl border border-[#dcd9d0] bg-white px-3 py-2 shadow-xs focus-within:border-[#f2542d] focus-within:ring-2 focus-within:ring-[#f2542d]/10">
              <button
                type="button"
                onClick={handleVoiceToggle}
                disabled={streaming || transcribing}
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition disabled:opacity-40 ${
                  listening
                    ? "bg-rose-500 text-white hover:bg-rose-600"
                    : transcribing
                      ? "bg-[#fff1ec] text-[#dc431e]"
                      : "bg-[#f4f2ec] text-[#585b68] hover:bg-[#e8e5dc]"
                }`}
                title={listening ? "Stop recording & send" : "Start voice recording (single clip)"}
              >
                {transcribing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : listening ? (
                  <Square className="h-3.5 w-3.5 fill-white" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>

              <input
                value={input}
                onChange={(e) => {
                  if (mediaRecorderRef.current) stopVoiceRecording(true);
                  setInput(e.target.value);
                }}
                placeholder={
                  listening
                    ? "Recording your order… click ■ to stop & send"
                    : transcribing
                      ? "Transcribing…"
                      : 'Ask Genie… e.g. "spicy under ₹300 in 30 min" or "kuch teekha bhej do"'
                }
                className="flex-1 bg-transparent text-sm text-[#16171d] outline-none placeholder:text-[#90939f]"
                disabled={streaming || transcribing}
              />

              <button
                type="submit"
                disabled={streaming || !input.trim()}
                className="flex h-9 items-center gap-1.5 rounded-xl bg-[#f2542d] px-4 text-xs font-bold text-white transition hover:bg-[#dc431e] disabled:opacity-40"
              >
                {streaming ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    <Send className="h-3.5 w-3.5" />
                    Send
                  </>
                )}
              </button>
            </div>
          </form>
        </section>

        {/* RIGHT: Live Cart + Guardrail Profile */}
        <aside className="flex flex-col gap-4">
          {/* Live Cart Panel */}
          <div className="rounded-2xl border border-[#e7e5df] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShoppingBag className="h-4.5 w-4.5 text-[#f2542d]" />
                <h2 className="text-sm font-bold text-[#16171d]">Live Cart</h2>
                {cart && cart.item_count > 0 && (
                  <span className="rounded-full bg-[#fff1ec] px-2 py-0.5 text-[11px] font-bold text-[#dc431e]">
                    {cart.item_count}
                  </span>
                )}
              </div>
              {cart && cart.items.length > 0 && (
                <button
                  onClick={handleClearCart}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#7a7d8a] hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear
                </button>
              )}
            </div>

            {!cart || cart.items.length === 0 ? (
              <div className="mt-6 rounded-xl border border-dashed border-[#dfdCD4] bg-[#faf9f6] px-4 py-8 text-center">
                <ShoppingBag className="mx-auto h-7 w-7 text-[#b8b5ab]" />
                <p className="mt-2 text-xs font-medium text-[#585b68]">Your cart is empty</p>
                <p className="mt-0.5 text-[11px] text-[#8e919d]">
                  Chat with Genie or{" "}
                  <Link href="/restaurants" className="font-semibold text-[#f2542d] hover:underline">
                    browse restaurants
                  </Link>
                  .
                </p>
              </div>
            ) : (
              <div className="mt-3 space-y-3">
                <div className="flex items-center justify-between rounded-xl bg-[#faf9f6] px-3 py-2 text-xs">
                  <span className="font-bold text-[#16171d]">{cart.restaurant_name}</span>
                  {cart.eta_minutes && (
                    <span className="font-medium text-[#585b68]">{cart.eta_minutes} mins ETA</span>
                  )}
                </div>

                <div className="max-h-[260px] space-y-2 overflow-y-auto pr-1">
                  {cart.items.map((item) => (
                    <div
                      key={item.dish_id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[#efede7] px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              item.veg_type === "veg"
                                ? "bg-emerald-600"
                                : item.veg_type === "egg"
                                  ? "bg-amber-500"
                                  : "bg-rose-600"
                            }`}
                          />
                          <span className="truncate text-xs font-semibold text-[#16171d]">
                            {item.name}
                          </span>
                        </div>
                        <span className="text-[11px] text-[#646775]">
                          ₹{item.unit_price} × {item.quantity} = ₹{item.line_total}
                        </span>
                      </div>

                      <div className="flex items-center gap-1 rounded-lg border border-[#e7e5df] bg-[#faf9f6] px-1 py-0.5">
                        <button
                          onClick={() => updateQty(item.dish_id, item.quantity - 1)}
                          className="rounded p-0.5 text-[#585b68] hover:bg-white"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="w-5 text-center text-xs font-bold">{item.quantity}</span>
                        <button
                          onClick={() => updateQty(item.dish_id, item.quantity + 1)}
                          className="rounded p-0.5 text-[#585b68] hover:bg-white"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Totals */}
                <div className="space-y-1 border-t border-[#efede7] pt-3 text-xs text-[#585b68]">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span>₹{cart.subtotal}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Delivery fee</span>
                    <span>₹{cart.delivery_fee}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Taxes (5%)</span>
                    <span>₹{cart.taxes}</span>
                  </div>
                  <div className="flex justify-between pt-1.5 text-sm font-bold text-[#16171d]">
                    <span>Total</span>
                    <span>₹{cart.total}</span>
                  </div>
                </div>

                {cart.requires_high_value_confirmation && (
                  <div className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] font-medium text-amber-900">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>Large order over ₹2,000 — we&apos;ll double-check before placing it.</span>
                  </div>
                )}

                <button
                  onClick={() => sendMessage("preview my order")}
                  disabled={streaming}
                  className="w-full rounded-xl bg-[#16171d] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#2a2c38] disabled:opacity-50"
                >
                  Review &amp; Checkout
                </button>

                {/* Bonus: Group Order Share */}
                <button
                  onClick={handleStartGroupOrder}
                  disabled={creatingGroup}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#e7e5df] bg-[#faf9f6] px-3 py-2 text-xs font-semibold text-[#424552] transition hover:bg-[#f0eee8]"
                >
                  <Users className="h-3.5 w-3.5 text-[#f2542d]" />
                  Start Group Order Link
                </button>

                {groupLink && (
                  <div className="rounded-xl border border-[#e7e5df] bg-[#faf9f6] p-2.5">
                    <div className="text-[10px] font-semibold text-[#646775] uppercase">Share with friends</div>
                    <div className="mt-1 flex items-center gap-1.5">
                      <input
                        readOnly
                        value={groupLink}
                        className="flex-1 truncate rounded-lg border border-[#e2dfd8] bg-white px-2 py-1 font-mono text-[10px]"
                      />
                      <button
                        onClick={copyGroupLink}
                        className="rounded-lg bg-[#16171d] p-1.5 text-white hover:bg-[#2c2e3a]"
                      >
                        {copiedGroup ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Dietary Preferences Card */}
          <div className="rounded-2xl border border-[#e7e5df] bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#16171d]">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                Your Preferences
              </div>
              <button
                onClick={() => setShowProfile(true)}
                className="text-[11px] font-semibold text-[#f2542d] hover:underline"
              >
                Edit
              </button>
            </div>
            <div className="mt-2.5 space-y-1.5 text-xs text-[#585b68]">
              <div className="flex justify-between">
                <span>Diet</span>
                <span className="font-semibold capitalize text-emerald-700">{user.diet}</span>
              </div>
              <div className="flex justify-between">
                <span>Avoiding</span>
                <span className="font-semibold text-rose-700">
                  {user.allergens.length > 0 ? user.allergens.join(", ") : "None"}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Budget</span>
                <span className="font-semibold text-[#16171d]">₹{user.default_budget}</span>
              </div>
            </div>
          </div>
        </aside>
      </main>

      {showProfile && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onSaved={(updated) => {
            setUser(updated);
            refreshCart();
            refreshSuggestions();
          }}
        />
      )}
    </div>
  );
}

