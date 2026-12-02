"use client";

import React, { useEffect, useState } from "react";
import { AlertCircle, Loader2, RotateCcw, Sparkles, X } from "lucide-react";

const EXAMPLE_PROMPTS = [
  "Create a user authentication flow",
  "Generate an e-commerce system architecture diagram",
  "Create a customer journey flowchart",
  "Generate an activity diagram for user registration",
];

interface AiAssistantModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialPrompt?: string;
  isRegenerating?: boolean;
  isGenerating: boolean;
  error: string | null;
  onClearError: () => void;
  onGenerate: (prompt: string) => Promise<void>;
}

function AiAssistantDialog({
  onClose,
  initialPrompt = "",
  isRegenerating = false,
  isGenerating,
  error,
  onClearError,
  onGenerate,
}: Omit<AiAssistantModalProps, "isOpen">) {
  const [prompt, setPrompt] = useState(initialPrompt);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isGenerating) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isGenerating, onClose]);

  const trimmedPrompt = prompt.trim();
  const canSubmit = trimmedPrompt.length >= 3 && !isGenerating;

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!canSubmit) return;
    await onGenerate(trimmedPrompt);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isGenerating) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-assistant-title"
        className="w-full max-w-xl bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden text-slate-800 font-sans"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shadow-xs">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2
                id="ai-assistant-title"
                className="text-sm font-semibold text-slate-900"
              >
                AI Diagram Assistant
              </h2>
              <p className="text-[11px] text-slate-500">
                Describe the diagram you want to generate. It opens as a preview draft before saving.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isGenerating}
            aria-label="Close AI Assistant"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div>
            <label
              htmlFor="ai-diagram-prompt"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Diagram prompt
            </label>
            <textarea
              id="ai-diagram-prompt"
              rows={4}
              autoFocus
              disabled={isGenerating}
              value={prompt}
              onChange={(e) => {
                setPrompt(e.target.value);
                if (error) onClearError();
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder="Describe the nodes, flow, entities, or architecture you want..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 outline-none resize-none disabled:bg-slate-50 disabled:text-slate-500"
            />
            <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
              <span>Press Ctrl+Enter to generate</span>
              <span>{prompt.length}/2000</span>
            </div>
          </div>

          {/* Example Prompt Chips */}
          <div>
            <p className="text-[11px] font-medium text-slate-500 uppercase tracking-wider mb-2">
              Example prompts
            </p>
            <div className="flex flex-wrap gap-1.5">
              {EXAMPLE_PROMPTS.map((example) => (
                <button
                  key={example}
                  type="button"
                  disabled={isGenerating}
                  onClick={() => {
                    setPrompt(example);
                    if (error) onClearError();
                  }}
                  className="text-left text-xs px-2.5 py-1.5 rounded-full border border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {example}
                </button>
              ))}
            </div>
          </div>

          {/* Error Feedback */}
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs text-red-700"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                disabled={!canSubmit}
                onClick={() => void handleSubmit()}
                className="shrink-0 inline-flex items-center gap-1 font-medium text-red-700 hover:text-red-900 underline disabled:opacity-40"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Retry</span>
              </button>
            </div>
          )}

          {/* Footer Actions */}
          <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-3">
            <div className="text-xs text-slate-500 flex items-center gap-2">
              {isGenerating && (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />
                  <span>Generating diagram layout...</span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={isGenerating}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!canSubmit}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-xs"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Generating...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{isRegenerating ? "Regenerate" : "Generate Diagram"}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

export function AiAssistantModal({
  isOpen,
  initialPrompt = "",
  ...rest
}: AiAssistantModalProps) {
  if (!isOpen) return null;
  return <AiAssistantDialog key={initialPrompt} initialPrompt={initialPrompt} {...rest} />;
}
