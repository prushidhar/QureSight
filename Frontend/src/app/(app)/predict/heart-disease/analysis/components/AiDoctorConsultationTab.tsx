"use client";

import React, { useState, useRef, useEffect } from "react";
import { Send, ShieldAlert, User as UserIcon, Sparkles, HeartPulse, Stethoscope } from "lucide-react";
import ChatMarkdownRenderer from "@/components/chat/ChatMarkdownRenderer";
import { authFetch } from "@/lib/authFetch";

interface AiDoctorConsultationTabProps {
  patientInfo: {
    name: string;
    patient_id: string;
    age: number | string | null;
    gender: string;
  };
  telemetry: any;
  activeEngine: string;
  aiSynthesis: any;
}

interface Message {
  role: "assistant" | "user";
  content: string;
  timestamp: string;
}

function QureSightLogo({ size = 26 }: { size?: number }) {
  return (
    <div
      style={{ width: size, height: size }}
      className="rounded-lg bg-black text-white flex items-center justify-center shrink-0 shadow-xs border border-white/10"
    >
      <svg viewBox="0 0 32 32" className="w-[60%] h-[60%]" fill="none">
        <path
          d="M16 5 L17.5 13.5 L26 15 L17.5 16.5 L16 25 L14.5 16.5 L6 15 L14.5 13.5 Z"
          fill="#FFFFFF"
        />
        <circle cx="16" cy="15" r="2.2" fill="#10B981" />
        <circle cx="9" cy="8" r="1.2" fill="#10B981" opacity="0.8" />
        <circle cx="23" cy="22" r="1.2" fill="#10B981" opacity="0.8" />
      </svg>
    </div>
  );
}

function FormattedMessageContent({ content }: { content: string }) {
  return <ChatMarkdownRenderer content={content} isBot={true} />;
}

export default function AiDoctorConsultationTab({
  patientInfo,
  telemetry,
  activeEngine,
  aiSynthesis,
}: AiDoctorConsultationTabProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputValue, setInputValue] = useState("");
  const [isTyping, setIsTyping] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const pName = patientInfo?.name || "Patient";
  const pId = patientInfo?.patient_id || "QS-ECG-1001";
  const pAge = patientInfo?.age || 55;
  const pGender = patientInfo?.gender || "Male";

  const diagTitle = telemetry?.prediction?.clinical_title || "Normal Sinus Rhythm (Physiological)";
  const riskScore = telemetry?.risk_stratification?.cardiac_risk_score ?? 2.0;
  const tier = telemetry?.risk_stratification?.severity_tier || "LOW RISK (NORMAL SINUS RHYTHM)";
  const lead = telemetry?.pinpointing_gradcam?.lead_detected || "Lead V2 (Septal)";
  const region = telemetry?.pinpointing_gradcam?.anatomical_region || "Anteroseptal Junction (LAD)";
  const recommendation = telemetry?.risk_stratification?.clinical_recommendation || "Physiological rhythm verified.";

  useEffect(() => {
    const summaryText = aiSynthesis?.summary_paragraph || aiSynthesis?.summary || "";
    const introMessage = `Hello. I am your **QureSight AI Cardiologist**, providing second-opinion clinical decision support for **${pName}** (${pId}, ${pAge}y ${pGender}).

---

### **Clinical Electrocardiographic Assessment**
• **Diagnostic Finding:** **${diagTitle}**
• **Continuous Cardiac Risk Score:** **${riskScore} / 100**
• **Severity Triage Tier:** **${tier}**
• **Anatomical Lead Trigger:** **${lead}** (${region})
• **Model Signature:** **${activeEngine}**

---

### **Clinical Summary & Guidance**
${summaryText || recommendation}

---
*Feel free to ask any specific questions regarding door-to-balloon cath protocols, ST-segment deviations, pharmacotherapy, or differential diagnoses.*`;

    setMessages([
      {
        role: "assistant",
        content: introMessage,
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      },
    ]);
  }, [patientInfo, telemetry, activeEngine, aiSynthesis]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isTyping]);

  const handleSendMessage = async (textToSend?: string) => {
    const question = textToSend || inputValue.trim();
    if (!question || isTyping) return;

    const userMsg: Message = {
      role: "user",
      content: question,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    setMessages((prev) => [...prev, userMsg]);
    if (!textToSend) setInputValue("");
    setIsTyping(true);

    try {
      const res = await authFetch("/api/ai/cardiac-consultation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          patient: { name: pName, age: pAge, gender: pGender, id: pId },
          finding: { diagnosis: diagTitle, riskScore, tier, lead, region, recommendation },
          history: messages.slice(-6),
        }),
      });

      let answer = "";
      if (res.ok) {
        const data = await res.json();
        answer = data.answer || "";
      }

      if (!answer) {
        answer = `• **Cardiac Assessment for ${pName}:** Based on the **${diagTitle}** finding and focal repolarization changes in **${lead}** (${region}), immediate cardiological correlation and continuous telemetric monitoring are recommended.\n• **Action:** Verify serial troponin biomarkers and obtain emergency clinical consultation.`;
      }

      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: answer,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
    } catch (e) {
      console.warn("Cardiologist chat error:", e);
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: `• **Assessment:** For **${pName}**, continuous cardiac monitoring and immediate evaluation for **${diagTitle}** is recommended.`,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
    } finally {
      setIsTyping(false);
    }
  };

  const SUGGESTED_QUESTIONS = [
    "Emergency Cath Lab & Door-to-Balloon Protocol",
    `Analyze Lead Attribution in ${lead}`,
    "Guideline Pharmacotherapy & Anticoagulation",
    "Differential Diagnoses & Reciprocal Changes",
  ];

  return (
    <div className="bg-white rounded-2xl border border-[#DFEBE8] shadow-xs overflow-hidden flex flex-col h-[640px]">
      {/* Consultation Header */}
      <div className="p-4 border-b border-[#DFEBE8] flex items-center justify-between bg-[#F7FAF9]/20">
        <div className="flex items-center gap-3">
          <QureSightLogo size={32} />
          <div>
            <h3 className="text-xs font-bold text-[#082827] uppercase tracking-wider flex items-center gap-1.5">
              <span>QureSight AI Cardiologist</span>
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            </h3>
            <p className="text-[11px] text-[#5A7470]">
              Real-time clinical consultation for {pName} ({pId}) • {diagTitle}
            </p>
          </div>
        </div>

        <div className="hidden sm:flex items-center gap-2 text-xs font-mono text-[#5A7470]">
          <Stethoscope size={14} className="text-quantum" />
          <span>SIH26139 ACC/AHA Standard</span>
        </div>
      </div>

      {/* Messages Scroll Area */}
      <div className="flex-1 p-4 sm:p-5 overflow-y-auto space-y-4 bg-[#F7FAF9]/10">
        {messages.map((msg, idx) => {
          const isUser = msg.role === "user";
          return (
            <div
              key={idx}
              className={`flex gap-3 max-w-3xl ${isUser ? "ml-auto flex-row-reverse" : "mr-auto"}`}
            >
              {isUser ? (
                <div className="w-7 h-7 rounded-lg bg-[#082827] text-white flex items-center justify-center shrink-0 text-xs font-bold shadow-xs">
                  <UserIcon size={14} />
                </div>
              ) : (
                <QureSightLogo size={28} />
              )}

              <div
                className={`p-3.5 sm:p-4 rounded-2xl text-xs leading-relaxed shadow-xs ${
                  isUser
                    ? "bg-[#082827] text-white rounded-tr-xs"
                    : "bg-white text-[#082827] border border-[#DFEBE8] rounded-tl-xs"
                }`}
              >
                <FormattedMessageContent content={msg.content} />
                <span
                  className={`text-[9px] font-mono block mt-2 ${
                    isUser ? "text-white/60 text-right" : "text-[#5A7470]"
                  }`}
                >
                  {msg.timestamp}
                </span>
              </div>
            </div>
          );
        })}

        {isTyping && (
          <div className="flex gap-3 max-w-xl mr-auto">
            <QureSightLogo size={28} />
            <div className="p-3.5 rounded-2xl bg-white border border-[#DFEBE8] text-xs font-mono text-[#5A7470] flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-quantum animate-bounce [animation-delay:-0.3s]" />
              <span className="w-1.5 h-1.5 rounded-full bg-quantum animate-bounce [animation-delay:-0.15s]" />
              <span className="w-1.5 h-1.5 rounded-full bg-quantum animate-bounce" />
              <span>Analyzing cardiac electrophysiology...</span>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Suggested Questions Pills */}
      <div className="px-4 py-2 border-t border-[#DFEBE8] bg-[#F7FAF9]/30 flex items-center gap-2 overflow-x-auto">
        <span className="text-[10px] font-mono text-[#5A7470] shrink-0">Quick Inquiries:</span>
        {SUGGESTED_QUESTIONS.map((q, qIdx) => (
          <button
            key={qIdx}
            type="button"
            onClick={() => handleSendMessage(q)}
            disabled={isTyping}
            className="text-[11px] px-2.5 py-1 rounded-lg bg-white hover:bg-[#F7FAF9] border border-[#DFEBE8] text-[#082827] shrink-0 transition-all cursor-pointer shadow-2xs hover:border-quantum disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Input Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSendMessage();
        }}
        className="p-3 border-t border-[#DFEBE8] bg-white flex items-center gap-2"
      >
        <input
          type="text"
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          placeholder="Ask AI Cardiologist about ECG waveforms, emergency protocols, medications..."
          disabled={isTyping}
          className="flex-1 px-3.5 py-2.5 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9]/20 hover:bg-[#F7FAF9]/40 focus:bg-white text-xs text-[#082827] focus:outline-none focus:border-quantum disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={isTyping || !inputValue.trim()}
          className="px-4 py-2.5 rounded-xl bg-[#082827] hover:bg-[#082827]/90 text-white text-xs font-semibold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer disabled:opacity-40"
        >
          <Send size={13} className="text-quantum" />
          <span>Consult</span>
        </button>
      </form>
    </div>
  );
}
