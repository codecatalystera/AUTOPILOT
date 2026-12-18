import React, { useEffect, useMemo, useRef, useState } from "react";
import { Info, Loader2, Mic, Plus, RotateCcw, Sparkles, Square, Trash2, X } from "lucide-react";
import { ConfirmModal } from "../components/ConfirmModal";
import { HindsightSuggestionCard } from "../components/HindsightSuggestionCard";
import { ShellLayout } from "../components/ShellLayout";
import { bugStatusBadgeClass, severityBadgeClass, useWorkspace } from "../context/WorkspaceContext";
import { BugSeverity } from "../types";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error("Failed to read recorded audio."));
    reader.readAsDataURL(blob);
  });
}

function formatSeconds(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function BugManagementPage() {
  const {
    bugs,
    addBug,
    deleteBug,
    globalSearch,
    navigate,
    aiConfigured,
    suggestSolutionForTask,
    currentUser,
    activeProject,
  } = useWorkspace();
  const isDemoWorkspace = ["dhanraj@codecatalyst.dev", "codecatalystera@gmail.com"].includes(currentUser.email.toLowerCase()) && activeProject.id === "proj-core";

  const [severityFilter, setSeverityFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [localSearch, setLocalSearch] = useState("");

  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newSeverity, setNewSeverity] = useState<BugSeverity>("Critical");
  const [newPriority, setNewPriority] = useState("P0 - Immediate");
  const [newRelatedTest, setNewRelatedTest] = useState("TEST-211");
  const [newSuggestedFix, setNewSuggestedFix] = useState("");

  // Voice recording & speech-to-text state
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [interimTranscript, setInterimTranscript] = useState("");
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const timerRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const speechCapturedRef = useRef<boolean>(false);

  const revokeAudioUrl = (url: string | null) => {
    if (url) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
  };

  const cleanupRecordingHardware = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    setIsRecording(false);
    setInterimTranscript("");
  };

  useEffect(() => {
    return () => {
      cleanupRecordingHardware();
      revokeAudioUrl(audioUrl);
    };
  }, [audioUrl]);

  useEffect(() => {
    if (!createOpen) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        resetModalState();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [createOpen]);

  const filteredBugs = useMemo(() => {
    const q = (localSearch || globalSearch).trim().toLowerCase();
    return bugs.filter((b) => {
      const okSev = severityFilter === "all" || b.severity === severityFilter;
      const okStat = statusFilter === "all" || b.status === statusFilter;
      const okQ =
        !q ||
        b.id.toLowerCase().includes(q) ||
        b.title.toLowerCase().includes(q) ||
        b.relatedTest.toLowerCase().includes(q);
      return okSev && okStat && okQ;
    });
  }, [bugs, severityFilter, statusFilter, localSearch, globalSearch]);

  // Hindsight live solution suggestion as user types or dictates bug report
  const hindsightSuggestion = useMemo(() => {
    const query = `${newTitle} ${newDescription}`.trim();
    if (query.length < 4) return null;
    return suggestSolutionForTask(query);
  }, [newTitle, newDescription, suggestSolutionForTask]);

  const transcribeAudioWithGroq = async (blob: Blob) => {
    setTranscribing(true);
    setVoiceError(null);
    setVoiceStatus("Sending recorded audio to Groq transcription...");
    try {
      const base64 = await blobToBase64(blob);
      const resp = await fetch("/api/ai/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          audioBase64: base64,
          mimeType: blob.type || "audio/webm",
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data?.error || `Audio transcription failed (${resp.status})`);
      }
      const text = (data.transcript || "").trim();
      if (text) {
        setNewDescription((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
        setNewTitle((prev) =>
          prev.trim() ? prev : text.split(/[.!?\n]/)[0].trim().slice(0, 72)
        );
        setVoiceStatus("Transcribed voice recording via Groq.");
      } else {
        setVoiceStatus("Audio processed, but no speech words were detected.");
      }
    } catch (err) {
      setVoiceError(
        err instanceof Error ? err.message : "Failed to transcribe audio with Groq."
      );
      setVoiceStatus(null);
    } finally {
      setTranscribing(false);
    }
  };

  const handleStartVoiceRecording = async () => {
    if (isRecording) return;
    setVoiceError(null);
    setVoiceStatus(null);
    speechCapturedRef.current = false;

    if (!navigator.mediaDevices?.getUserMedia) {
      setVoiceError("Microphone recording is not supported in this browser context.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      chunksRef.current = [];
      revokeAudioUrl(audioUrl);
      setAudioUrl(null);
      setAudioBlob(null);

      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const mime = recorder.mimeType || "audio/webm";
        const recorded = new Blob(chunksRef.current, { type: mime });
        setAudioBlob(recorded);
        const url = URL.createObjectURL(recorded);
        setAudioUrl(url);

        if (mediaStreamRef.current) {
          mediaStreamRef.current.getTracks().forEach((t) => t.stop());
          mediaStreamRef.current = null;
        }

        if (!speechCapturedRef.current) {
          if (aiConfigured) {
            void transcribeAudioWithGroq(recorded);
          } else {
            setVoiceStatus(
              "Audio recorded. Live speech-to-text did not detect text—replay audio, type details, or configure GROQ_API_KEY for audio transcription."
            );
          }
        }
      };

      recorder.start(250);
      setIsRecording(true);
      setRecordingSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);

      const SpeechCtor = getSpeechRecognitionCtor();
      if (SpeechCtor) {
        const recognition = new SpeechCtor();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = "en-US";

        recognition.onresult = (event) => {
          let finalized = "";
          let interim = "";
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const phrase = event.results[i][0]?.transcript || "";
            if (event.results[i].isFinal) {
              finalized += `${phrase} `;
            } else {
              interim += phrase;
            }
          }
          if (finalized.trim()) {
            speechCapturedRef.current = true;
            const cleanFinal = finalized.trim();
            setNewDescription((prev) =>
              prev.trim() ? `${prev.trim()} ${cleanFinal}` : cleanFinal
            );
            setNewTitle((prev) =>
              prev.trim() ? prev : cleanFinal.split(/[.!?\n]/)[0].trim().slice(0, 72)
            );
          }
          setInterimTranscript(interim.trim());
        };

        recognition.onerror = (ev) => {
          if (ev.error && ev.error !== "no-speech" && ev.error !== "aborted") {
            setVoiceStatus(
              `Recording audio (${ev.error} on live browser speech-to-text); you can transcribe with Groq after stopping.`
            );
          }
        };

        recognitionRef.current = recognition;
        try {
          recognition.start();
          setVoiceStatus("Listening... speak your bug description clearly.");
        } catch {
          setVoiceStatus("Recording microphone audio...");
        }
      } else {
        setVoiceStatus(
          "Recording microphone audio. Live SpeechRecognition is unavailable here—stop recording to transcribe via Groq or playback."
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Microphone permission was denied or no audio input device was found.";
      setVoiceError(`Microphone access error: ${msg}`);
      cleanupRecordingHardware();
    }
  };

  const handleStopVoiceRecording = () => {
    if (!isRecording) return;
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
    setInterimTranscript("");
  };

  const resetModalState = () => {
    cleanupRecordingHardware();
    revokeAudioUrl(audioUrl);
    setAudioUrl(null);
    setAudioBlob(null);
    setRecordingSeconds(0);
    setVoiceError(null);
    setVoiceStatus(null);
    setNewTitle("");
    setNewDescription("");
    setNewSuggestedFix("");
    setCreateOpen(false);
  };

  const handleCreateBug = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const desc =
      newDescription.trim() ||
      "Reported in Bug Management workspace for triage and automated regression verification.";
    const fixText =
      newSuggestedFix.trim() ||
      hindsightSuggestion?.suggestedFixCode ||
      "Add explicit guard/validation and verify with rerun.";
    addBug({
      title: newTitle.trim(),
      description: desc,
      severity: newSeverity,
      status: "Open",
      priority: newPriority,
      relatedTest: newRelatedTest.trim() || "TEST-211",
      stepsToReproduce: [
        "Execute the failing scenario in AI Testing Workspace.",
        "Observe assertion failure and inspect server logs.",
      ],
      expectedResult: "Request completes cleanly with deterministic state.",
      actualResult: desc,
      suggestedFix: fixText,
      linkedMemory: hindsightSuggestion?.matchedMemories[0]?.memory.memId,
    });

    resetModalState();
  };

  const openCreateDialog = (startVoice = false) => {
    setCreateOpen(true);
    setVoiceError(null);
    setVoiceStatus(null);
    if (startVoice) {
      window.setTimeout(() => {
        void handleStartVoiceRecording();
      }, 60);
    }
  };

  return (
    <ShellLayout breadcrumbLabel="Bug Reports" searchPlaceholder="Search bugs by ID or title...">
      {isDemoWorkspace && <div role="note" className="rounded border border-warning bg-surface-secondary px-gutter-md py-gutter-sm text-body-sm text-text-secondary">Demo records: seeded bug reports are examples for this default workspace, not confirmed defects in your application.</div>}
      {/* Header & Create Bug Buttons */}
      <section className="flex flex-col md:flex-row md:items-center md:justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <h2 className="font-headline text-headline-lg text-on-surface">Bug Management</h2>
            <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-0.5 rounded-full bg-surface-card border border-info text-info">
              <Info className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="font-label text-label-md">{bugs.length} Tracked</span>
            </span>
          </div>
          <p className="font-body text-body-md text-text-secondary">
            Track defects linked to AI test executions, dictate voice-to-text bug reports, and recall Hindsight fixes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm shrink-0">
          <button
            type="button"
            onClick={() => openCreateDialog(true)}
            className="inline-flex items-center gap-gutter-sm px-gutter-md py-gutter-sm rounded bg-surface-elevated text-secondary border border-outline hover:border-secondary transition-colors duration-state-change whitespace-nowrap"
          >
            <Mic className="w-4 h-4" aria-hidden="true" />
            <span className="font-label text-label-lg">Voice Bug Report</span>
          </button>

          <button
            type="button"
            onClick={() => openCreateDialog(false)}
            className="inline-flex items-center gap-gutter-sm px-gutter-md py-gutter-sm rounded bg-primary text-on-primary hover:opacity-90 transition-opacity duration-state-change whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span className="font-label text-label-lg">Create Bug Report</span>
          </button>
        </div>
      </section>

      {/* Filters & Search Bar */}
      <section className="bg-surface-card border border-outline rounded-md p-gutter-md flex flex-col lg:flex-row lg:items-center justify-between gap-gutter-md">
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <label className="flex items-center gap-gutter-xs">
            <span className="font-label text-label-md text-text-secondary">Severity:</span>
            <select
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
              className="px-gutter-sm py-gutter-xs rounded bg-surface-secondary border border-outline text-body-sm text-on-surface focus:outline-none focus:border-primary"
            >
              <option value="all">All</option>
              <option value="Critical">Critical</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
          </label>

          <label className="flex items-center gap-gutter-xs">
            <span className="font-label text-label-md text-text-secondary">Status:</span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-gutter-sm py-gutter-xs rounded bg-surface-secondary border border-outline text-body-sm text-on-surface focus:outline-none focus:border-primary"
            >
              <option value="all">All</option>
              <option value="Open">Open</option>
              <option value="In Progress">In Progress</option>
              <option value="Resolved">Resolved</option>
              <option value="Closed">Closed</option>
              <option value="Reopened">Reopened</option>
            </select>
          </label>
        </div>

        <div className="w-full lg:w-72">
          <input
            type="search"
            value={localSearch}
            onChange={(e) => setLocalSearch(e.target.value)}
            placeholder="Filter by title, ID, or test..."
            className="w-full px-gutter-md py-gutter-xs rounded bg-surface-secondary border border-outline text-body-sm text-on-surface placeholder-text-muted focus:outline-none focus:border-secondary"
          />
        </div>
      </section>

      {/* Bug Table */}
      <section className="bg-surface-card border border-outline rounded-md overflow-hidden">
        <div className="w-full overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-surface-secondary border-b border-outline">
              <tr>
                <th scope="col" className="px-gutter-lg py-gutter-sm text-text-secondary">
                  <span className="font-label text-label-md">ID</span>
                </th>
                <th scope="col" className="px-gutter-md py-gutter-sm text-text-secondary">
                  <span className="font-label text-label-md">Bug Title</span>
                </th>
                <th scope="col" className="px-gutter-md py-gutter-sm text-text-secondary">
                  <span className="font-label text-label-md">Severity</span>
                </th>
                <th scope="col" className="px-gutter-md py-gutter-sm text-text-secondary">
                  <span className="font-label text-label-md">Status</span>
                </th>
                <th scope="col" className="px-gutter-md py-gutter-sm text-text-secondary">
                  <span className="font-label text-label-md">Related Test</span>
                </th>
                <th scope="col" className="px-gutter-md py-gutter-sm text-text-secondary">
                  <span className="font-label text-label-md">Updated</span>
                </th>
                <th scope="col" className="px-gutter-lg py-gutter-sm text-text-secondary text-right">
                  <span className="font-label text-label-md">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline">
              {filteredBugs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-gutter-lg py-gutter-lg text-center text-body-sm text-text-secondary">
                    No bug reports match the selected filters.
                  </td>
                </tr>
              ) : (
                filteredBugs.map((bug) => (
                  <tr key={bug.id} className="hover:bg-surface-elevated transition-colors duration-state-change">
                    <td className="px-gutter-lg py-gutter-md font-mono text-secondary">
                      <span className="font-mono text-mono-sm">{bug.id}</span>
                    </td>
                    <td className="px-gutter-md py-gutter-md text-on-surface">
                      <button
                        type="button"
                        onClick={() => navigate("bug-detail", bug.id)}
                        className="font-body text-body-md text-on-surface hover:text-secondary text-left"
                      >
                        {bug.title}
                      </button>
                    </td>
                    <td className="px-gutter-md py-gutter-md">
                      <span className={`inline-flex items-center px-gutter-sm py-0.5 rounded-full ${severityBadgeClass(bug.severity)}`}>
                        <span className="font-label text-label-md">{bug.severity}</span>
                      </span>
                    </td>
                    <td className="px-gutter-md py-gutter-md">
                      <span className={`inline-flex items-center px-gutter-sm py-0.5 rounded-full ${bugStatusBadgeClass(bug.status)}`}>
                        <span className="font-label text-label-md">{bug.status}</span>
                      </span>
                    </td>
                    <td className="px-gutter-md py-gutter-md text-text-secondary font-mono">
                      <span className="font-mono text-mono-sm">{bug.relatedTest}</span>
                    </td>
                    <td className="px-gutter-md py-gutter-md text-text-secondary font-mono tabular-nums">
                      <span className="font-mono text-mono-sm">{bug.updated.split(" ")[0]}</span>
                    </td>
                    <td className="px-gutter-lg py-gutter-md text-right">
                      <div className="inline-flex items-center gap-gutter-xs">
                        <button
                          type="button"
                          onClick={() => navigate("bug-detail", bug.id)}
                          className="px-gutter-sm py-gutter-xs rounded bg-surface-secondary border border-outline text-secondary hover:border-secondary"
                        >
                          <span className="font-label text-label-md">Details</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteId(bug.id)}
                          aria-label={`Delete ${bug.id}`}
                          className="p-gutter-xs rounded text-text-secondary hover:text-error"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Create Bug Modal with Microphone Audio Recording & Voice-to-Text */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 bg-surface/80 flex items-center justify-center p-gutter-md overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-bug-modal-title"
        >
          <div className="w-full max-w-2xl bg-surface-card border border-outline rounded-lg p-gutter-lg flex flex-col gap-gutter-md my-auto">
            <header className="flex items-center justify-between pb-gutter-sm border-b border-outline">
              <h3 id="create-bug-modal-title" className="font-title text-title-lg text-on-surface">
                Create Bug Report
              </h3>
              <button
                type="button"
                onClick={resetModalState}
                aria-label="Close dialog"
                className="p-gutter-xs rounded text-text-secondary hover:text-on-surface"
              >
                <X className="w-4 h-4" />
              </button>
            </header>

            <form onSubmit={handleCreateBug} className="flex flex-col gap-gutter-md">
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-on-surface">Bug Title</span>
                <input
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Null pointer on empty cart checkout"
                  className="px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface focus:outline-none focus:border-primary"
                />
              </label>

              {/* Voice-to-Text Audio Recording Controls */}
              <div className="flex flex-col gap-gutter-xs">
                <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                  <span className="font-label text-label-md text-on-surface">
                    Description (Type or Dictate via Microphone)
                  </span>

                  <div className="flex flex-wrap items-center gap-gutter-xs">
                    {!isRecording ? (
                      <button
                        type="button"
                        onClick={handleStartVoiceRecording}
                        className="inline-flex items-center gap-gutter-xs px-gutter-sm py-1 rounded bg-surface-elevated border border-secondary text-secondary hover:opacity-90 font-label text-label-sm"
                      >
                        <Mic className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Record Voice</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleStopVoiceRecording}
                        className="inline-flex items-center gap-gutter-xs px-gutter-sm py-1 rounded bg-surface border border-error text-error hover:opacity-90 font-label text-label-sm tabular-nums"
                      >
                        <Square className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Stop ({formatSeconds(recordingSeconds)})</span>
                      </button>
                    )}

                    {audioBlob && !isRecording && (
                      <button
                        type="button"
                        disabled={transcribing || aiConfigured === false}
                        title={
                          aiConfigured === false
                            ? "Configure GROQ_API_KEY in Secrets to enable Groq audio transcription"
                            : "Transcribe recorded audio via Groq"
                        }
                        onClick={() => void transcribeAudioWithGroq(audioBlob)}
                        className="inline-flex items-center gap-gutter-xs px-gutter-sm py-1 rounded bg-surface-secondary border border-outline text-on-surface hover:border-primary disabled:opacity-50 font-label text-label-sm"
                      >
                        {transcribing ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                        )}
                        <span>
                          {transcribing
                            ? "Transcribing..."
                            : aiConfigured === false
                            ? "Groq Key Not Set"
                            : "Transcribe Audio (Groq)"}
                        </span>
                      </button>
                    )}

                    {(audioUrl || newDescription) && !isRecording && (
                      <button
                        type="button"
                        onClick={() => {
                          revokeAudioUrl(audioUrl);
                          setAudioUrl(null);
                          setAudioBlob(null);
                          setVoiceStatus(null);
                          setVoiceError(null);
                        }}
                        className="inline-flex items-center gap-gutter-xs px-gutter-xs py-1 rounded text-text-secondary hover:text-on-surface font-label text-label-sm"
                        title="Clear audio clip"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                <textarea
                  rows={3}
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Describe failing scenario or click Record Voice to dictate bug details..."
                  className="px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-sm text-on-surface focus:outline-none focus:border-primary"
                />

                {interimTranscript && (
                  <p className="font-mono text-mono-sm text-secondary px-gutter-sm py-1 rounded bg-surface border border-outline">
                    Live dictation: {interimTranscript}
                  </p>
                )}

                {voiceStatus && (
                  <p className="font-body text-body-sm text-secondary">{voiceStatus}</p>
                )}

                {voiceError && (
                  <p role="alert" className="font-body text-body-sm text-error">
                    {voiceError}
                  </p>
                )}

                {audioUrl && (
                  <div className="p-gutter-sm rounded bg-surface-secondary border border-outline flex flex-col gap-1">
                    <span className="font-mono text-mono-sm text-text-secondary">
                      Recorded Voice Clip ({formatSeconds(recordingSeconds)})
                    </span>
                    <audio controls src={audioUrl} className="w-full h-9" />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-on-surface">Severity</span>
                  <select
                    value={newSeverity}
                    onChange={(e) => setNewSeverity(e.target.value as BugSeverity)}
                    className="px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface"
                  >
                    <option value="Critical">Critical</option>
                    <option value="High">High</option>
                    <option value="Medium">Medium</option>
                    <option value="Low">Low</option>
                  </select>
                </label>

                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-on-surface">Priority</span>
                  <select
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value)}
                    className="px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface"
                  >
                    <option value="P0 - Immediate">P0 - Immediate</option>
                    <option value="P1 - High">P1 - High</option>
                    <option value="P2 - Normal">P2 - Normal</option>
                  </select>
                </label>

                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-on-surface">Related Test</span>
                  <input
                    type="text"
                    value={newRelatedTest}
                    onChange={(e) => setNewRelatedTest(e.target.value)}
                    className="px-gutter-md py-gutter-sm rounded bg-surface-secondary border border-outline text-body-md text-on-surface"
                  />
                </label>
              </div>

              {/* Hindsight Suggested Solution from Prior User Tasks */}
              {hindsightSuggestion && (
                <HindsightSuggestionCard
                  suggestion={hindsightSuggestion}
                  contextLabel="Hindsight Suggested Fix (from Prior Tasks)"
                  applyLabel="Use Suggested Fix"
                  onApplyFix={(fix) => setNewSuggestedFix(fix)}
                />
              )}

              {newSuggestedFix && (
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-success">Applied Fix Note</span>
                  <input
                    type="text"
                    value={newSuggestedFix}
                    onChange={(e) => setNewSuggestedFix(e.target.value)}
                    className="px-gutter-md py-gutter-xs rounded bg-surface border border-success font-mono text-mono-sm text-on-surface"
                  />
                </label>
              )}

              <footer className="flex items-center justify-end gap-gutter-sm pt-gutter-sm border-t border-outline">
                <button
                  type="button"
                  onClick={resetModalState}
                  className="px-gutter-md py-gutter-sm rounded text-text-secondary hover:text-on-surface"
                >
                  <span className="font-label text-label-lg">Cancel</span>
                </button>
                <button type="submit" className="px-gutter-md py-gutter-sm rounded bg-primary text-on-primary">
                  <span className="font-label text-label-lg">Save Bug Report</span>
                </button>
              </footer>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Delete Modal */}
      <ConfirmModal
        open={Boolean(pendingDeleteId)}
        title={`Delete Bug ${pendingDeleteId || ""}?`}
        description="This will remove the bug report from your workspace tracker. This action cannot be undone."
        confirmLabel="Delete Bug"
        onCancel={() => setPendingDeleteId(null)}
        onConfirm={() => {
          if (pendingDeleteId) deleteBug(pendingDeleteId);
          setPendingDeleteId(null);
        }}
      />
    </ShellLayout>
  );
}
