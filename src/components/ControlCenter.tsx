/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from "react";
import {
  AutonomyLevel,
  type AgentTask,
  type MonitorRule,
  type ScheduledJob,
  type AgentEvent,
} from "../lib/agent/types";
import { agentLoop } from "../lib/agent/agent-loop";
import { taskManager } from "../lib/agent/task-manager";
import { monitorEngine } from "../lib/agent/monitor";
import { schedulerEngine } from "../lib/agent/scheduler";
import { permissionManager } from "../lib/agent/permissions";
import { memoryManager } from "../lib/agent/memory";
import { activityDetector } from "../lib/agent/activity-detector";
import { eventBus } from "../lib/agent/event-bus";
import { selfModel } from "../lib/agent/self-model";
import { selfCritiqueEngine } from "../lib/agent/self-critique";
import { selfImprovementEngine } from "../lib/agent/self-improvement";
import { sandboxSimulator } from "../lib/agent/sandbox";
import { worldModel, type WorldEntity, type WorldBelief } from "../lib/world-model";
import { beliefEngine } from "../lib/reasoning/belief-engine";
import { hypothesisEngine } from "../lib/reasoning/hypothesis-engine";
import { counterfactualEngine } from "../lib/reasoning/counterfactual";
import { skillRegistry, type AcquiredSkill } from "../lib/skills";
import {
  apiCatalog,
  apiHealthMonitor,
  apiCatalogSync,
  apiCache,
  apiReliabilityTracker,
  type PublicApiDefinition,
} from "../lib/capabilities";
import {
  evaluationFramework,
  generalizationScoreCalculator,
  type EvaluationSuiteResult,
  type GeneralizationMetricReport,
} from "../lib/agent/eval";

interface ControlCenterProps {
  isOpen: boolean;
  onClose: () => void;
}

type TabType =
  | "overview"
  | "tasks"
  | "world_model"
  | "reasoning"
  | "skills"
  | "capabilities"
  | "self_model"
  | "eval"
  | "monitors"
  | "schedules"
  | "memory"
  | "permissions";

export const ControlCenter: React.FC<ControlCenterProps> = ({ isOpen, onClose }) => {
  const [activeTab, setActiveTab] = useState<TabType>("overview");
  const [isLoopActive, setIsLoopActive] = useState(agentLoop.active);
  const [autonomyLevel, setAutonomyLevel] = useState<AutonomyLevel>(permissionManager.getAutonomyLevel());
  const [tasks, setTasks] = useState<AgentTask[]>([]);
  const [monitors, setMonitors] = useState<MonitorRule[]>([]);
  const [schedules, setSchedules] = useState<ScheduledJob[]>([]);
  const [memoryStats, setMemoryStats] = useState<Record<string, number>>({});
  const [recentEvents, setRecentEvents] = useState<AgentEvent[]>([]);
  const [userActivity, setUserActivity] = useState(activityDetector.getActivity());

  // World Model state
  const [wmEntities, setWmEntities] = useState<WorldEntity[]>([]);
  const [wmBeliefs, setWmBeliefs] = useState<WorldBelief[]>([]);
  // Skills
  const [acquiredSkills, setAcquiredSkills] = useState<AcquiredSkill[]>([]);
  // Capabilities & APIs
  const [catalogApis, setCatalogApis] = useState<PublicApiDefinition[]>(apiCatalog.getAll());
  const [apiStats, setApiStats] = useState(apiCatalog.getStats());
  const [catalogSyncing, setCatalogSyncing] = useState(false);
  const [healthChecking, setHealthChecking] = useState(false);
  const [apiSearchQuery, setApiSearchQuery] = useState("");
  // Evaluation suite state
  const [evalRunning, setEvalRunning] = useState(false);
  const [evalResult, setEvalResult] = useState<EvaluationSuiteResult | null>(null);
  const [genScore, setGenScore] = useState<GeneralizationMetricReport | null>(null);

  // Forms
  const [newGoalInput, setNewGoalInput] = useState("");
  const [newMonName, setNewMonName] = useState("");
  const [newMonTarget, setNewMonTarget] = useState<MonitorRule["target"]>("process");
  const [newMonValue, setNewMonValue] = useState("");
  const [newReminderText, setNewReminderText] = useState("");
  const [newReminderMinutes, setNewReminderMinutes] = useState("10");

  const refreshData = async () => {
    setIsLoopActive(agentLoop.active);
    setAutonomyLevel(permissionManager.getAutonomyLevel());
    setUserActivity(activityDetector.getActivity());
    setRecentEvents(eventBus.getHistory(undefined, 25));

    try {
      const allTasks = await taskManager.getAllTasks();
      setTasks(allTasks.sort((a, b) => b.createdAt - a.createdAt));

      const allMonitors = await monitorEngine.getRules();
      setMonitors(allMonitors);

      const allSchedules = await schedulerEngine.getJobs();
      setSchedules(allSchedules);

      const stats = await memoryManager.getStats();
      setMemoryStats(stats);

      setWmEntities(worldModel.getAllEntities());
      setWmBeliefs(worldModel.beliefs.getAll());
      setAcquiredSkills(skillRegistry.getAllSkills());
      setCatalogApis(apiCatalog.getAll());
      setApiStats(apiCatalog.getStats());
    } catch (e) {
      console.warn("[ControlCenter] Data refresh warning:", e);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    void refreshData();

    const unsub = eventBus.on("*", () => {
      void refreshData();
    });

    const interval = setInterval(() => {
      void refreshData();
    }, 3000);

    return () => {
      unsub();
      clearInterval(interval);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleToggleLoop = () => {
    if (agentLoop.active) {
      agentLoop.pause();
    } else {
      agentLoop.resume();
    }
    setIsLoopActive(agentLoop.active);
  };

  const handleEmergencyStop = () => {
    agentLoop.emergencyStop();
    setIsLoopActive(false);
    void refreshData();
  };

  const handleAutonomyChange = (lvl: AutonomyLevel) => {
    permissionManager.setAutonomyLevel(lvl);
    setAutonomyLevel(lvl);
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGoalInput.trim()) return;
    await taskManager.createTask(newGoalInput.trim(), { priority: "high" });
    setNewGoalInput("");
    void refreshData();
  };

  const handleRunEvaluation = async () => {
    setEvalRunning(true);
    try {
      const suite = await evaluationFramework.runAllTests();
      setEvalResult(suite);
      const score = generalizationScoreCalculator.calculateScore(suite);
      setGenScore(score);
    } catch (err) {
      console.error("[ControlCenter] Eval run error:", err);
    } finally {
      setEvalRunning(false);
    }
  };

  const autonomyLevels = [
    { lvl: AutonomyLevel.OBSERVE, label: "L0: OBSERVE", desc: "Read authorized context only" },
    { lvl: AutonomyLevel.SUGGEST, label: "L1: SUGGEST", desc: "Recommend actions only" },
    { lvl: AutonomyLevel.PREPARE, label: "L2: PREPARE", desc: "Pre-stage and non-consequential prep" },
    { lvl: AutonomyLevel.EXECUTE, label: "L3: EXECUTE", desc: "Execute safe actions autonomously" },
    { lvl: AutonomyLevel.CONFIRM, label: "L4: CONFIRM", desc: "Confirm all consequential actions" },
  ];

  const beliefsSummary = beliefEngine.getBeliefsSummary();
  const capInventory = selfModel.getCapabilityInventory();
  const activeHypotheses = hypothesisEngine.getActiveHypotheses();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-md animate-in fade-in duration-200">
      <div className="relative w-full max-w-6xl h-[92vh] flex flex-col bg-[#0b101c]/95 border border-[#4ca8e8]/30 rounded-2xl shadow-2xl shadow-[#4ca8e8]/10 overflow-hidden text-slate-100">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#4ca8e8]/20 bg-[#070b14]">
          <div className="flex items-center gap-3">
            <div className="relative flex items-center justify-center w-9 h-9 rounded-xl bg-[#4ca8e8]/15 border border-[#4ca8e8]/40">
              <span className="w-2.5 h-2.5 rounded-full bg-[#4ca8e8] animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold tracking-wide text-white font-mono">ARIA COGNITIVE INTELLIGENCE</h2>
                <span className="px-2 py-0.5 text-[10px] font-semibold tracking-wider rounded-full bg-[#4ca8e8]/20 text-[#4ca8e8] border border-[#4ca8e8]/30 uppercase">
                  WORLD MODEL ACTIVE
                </span>
              </div>
              <p className="text-xs text-slate-400 font-mono">Continuous Cognitive Cycle & AGI-Oriented Architecture</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={handleEmergencyStop}
              className="px-3 py-1.5 text-xs font-bold uppercase tracking-wider bg-rose-950/70 hover:bg-rose-900 border border-rose-500/50 text-rose-300 rounded-lg shadow-lg shadow-rose-900/30 transition active:scale-95"
            >
              EMERGENCY STOP
            </button>
            <button
              onClick={onClose}
              className="w-8 h-8 flex items-center justify-center rounded-lg bg-slate-800/60 hover:bg-slate-700/60 border border-slate-700 text-slate-400 hover:text-white transition"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex gap-2 px-6 py-2 border-b border-[#4ca8e8]/15 bg-[#090e18] overflow-x-auto">
          {[
            { id: "overview", label: "Overview" },
            { id: "world_model", label: `World Model (${wmEntities.length}E / ${wmBeliefs.length}B)` },
            { id: "reasoning", label: `Reasoning (${activeHypotheses.length}H)` },
            { id: "skills", label: `Skills (${acquiredSkills.length})` },
            { id: "capabilities", label: `External APIs (${catalogApis.length})` },
            { id: "self_model", label: `Self-Model (${capInventory.available.length} Ok)` },
            { id: "eval", label: "Cognitive Eval (Tests A-O)" },
            { id: "tasks", label: `Tasks (${tasks.filter((t) => t.status === "running" || t.status === "pending").length})` },
            { id: "monitors", label: `Monitors (${monitors.length})` },
            { id: "schedules", label: `Schedules (${schedules.length})` },
            { id: "memory", label: "Memory" },
            { id: "permissions", label: "Permissions" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as TabType)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition whitespace-nowrap ${
                activeTab === tab.id
                  ? "bg-[#4ca8e8]/20 text-[#4ca8e8] border border-[#4ca8e8]/40 shadow-sm"
                  : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/40 border border-transparent"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* TAB 1: OVERVIEW */}
          {activeTab === "overview" && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20 flex flex-col justify-between">
                  <span className="text-xs text-slate-400 font-mono uppercase tracking-wider">Cognitive Engine</span>
                  <div className="flex items-center justify-between mt-2">
                    <span className={`text-sm font-bold font-mono ${isLoopActive ? "text-emerald-400" : "text-amber-400"}`}>
                      {isLoopActive ? "AUTONOMOUS (RUNNING)" : "PAUSED"}
                    </span>
                    <button
                      onClick={handleToggleLoop}
                      className="px-2.5 py-1 text-xs rounded bg-[#4ca8e8]/20 hover:bg-[#4ca8e8]/30 text-[#4ca8e8] border border-[#4ca8e8]/40 font-mono transition"
                    >
                      {isLoopActive ? "PAUSE" : "RESUME"}
                    </button>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20 flex flex-col justify-between">
                  <span className="text-xs text-slate-400 font-mono uppercase tracking-wider">User Presence</span>
                  <div className="mt-2 flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-pulse" />
                    <span className="text-sm font-bold font-mono text-cyan-300 uppercase">{userActivity}</span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20 flex flex-col justify-between">
                  <span className="text-xs text-slate-400 font-mono uppercase tracking-wider">World Beliefs</span>
                  <span className="mt-2 text-sm font-bold font-mono text-white">
                    {beliefsSummary.known.length} Known · {beliefsSummary.likely.length} Likely
                  </span>
                </div>

                <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20 flex flex-col justify-between">
                  <span className="text-xs text-slate-400 font-mono uppercase tracking-wider">Generalization Score</span>
                  <span className="mt-2 text-sm font-bold font-mono text-emerald-400">
                    {genScore ? (genScore.compositeGeneralizationScore * 100).toFixed(1) + "%" : "Ready to Test"}
                  </span>
                </div>
              </div>

              {/* Autonomy Level Control */}
              <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 font-mono">
                  Autonomous Authority Level
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                  {autonomyLevels.map((item) => (
                    <button
                      key={item.lvl}
                      onClick={() => handleAutonomyChange(item.lvl)}
                      className={`p-3 rounded-lg border text-left flex flex-col justify-between transition ${
                        autonomyLevel === item.lvl
                          ? "bg-[#4ca8e8]/20 border-[#4ca8e8] shadow-md shadow-[#4ca8e8]/10"
                          : "bg-slate-950/40 border-slate-800 hover:border-slate-700 opacity-70 hover:opacity-100"
                      }`}
                    >
                      <span className="text-xs font-bold font-mono text-white">{item.label}</span>
                      <span className="text-[10px] text-slate-400 mt-1">{item.desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Goal Injection */}
              <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 font-mono">
                  Inject Autonomous Goal
                </h3>
                <form onSubmit={handleCreateTask} className="flex gap-2">
                  <input
                    type="text"
                    value={newGoalInput}
                    onChange={(e) => setNewGoalInput(e.target.value)}
                    placeholder="e.g. Find all screenshots in Downloads and sort them by date"
                    className="flex-1 px-4 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm focus:outline-none focus:border-[#4ca8e8] text-white"
                  />
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-lg bg-[#4ca8e8] hover:bg-[#3b93ce] text-black font-semibold text-xs tracking-wider uppercase transition shadow-lg shadow-[#4ca8e8]/20"
                  >
                    DISPATCH GOAL
                  </button>
                </form>
              </div>
            </div>
          )}

          {/* TAB 2: WORLD MODEL */}
          {activeTab === "world_model" && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20">
                  <span className="text-xs text-slate-400 font-mono uppercase">Entities ({wmEntities.length})</span>
                  <div className="mt-2 space-y-1 max-h-48 overflow-y-auto font-mono text-xs">
                    {wmEntities.map((e) => (
                      <div key={e.id} className="p-1.5 rounded bg-slate-950/50 flex items-center justify-between">
                        <span className="text-white truncate">{e.name}</span>
                        <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-800 text-cyan-300 uppercase">{e.category}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20">
                  <span className="text-xs text-slate-400 font-mono uppercase">Relational Edges ({worldModel.graph.getAll().length})</span>
                  <div className="mt-2 space-y-1 max-h-48 overflow-y-auto font-mono text-xs">
                    {worldModel.graph.getAll().map((r) => (
                      <div key={r.id} className="p-1.5 rounded bg-slate-950/50 text-[11px] text-slate-300 truncate">
                        <span className="text-cyan-400">{r.sourceId}</span> → <span className="text-amber-400">{r.predicate}</span> → <span className="text-emerald-400">{r.targetId}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20">
                  <span className="text-xs text-slate-400 font-mono uppercase">Epistemic Status</span>
                  <div className="mt-2 space-y-2 font-mono text-xs">
                    <div className="flex justify-between"><span>FACT (Verified)</span><span className="text-emerald-400">{beliefsSummary.known.length}</span></div>
                    <div className="flex justify-between"><span>INFERENCE (Deduced)</span><span className="text-cyan-400">{beliefsSummary.likely.length}</span></div>
                    <div className="flex justify-between"><span>HYPOTHESIS (Testing)</span><span className="text-amber-400">{beliefsSummary.possible.length}</span></div>
                    <div className="flex justify-between"><span>UNKNOWN (Missing)</span><span className="text-rose-400">{beliefsSummary.unknown.length}</span></div>
                  </div>
                </div>
              </div>

              {/* Active Belief Ledger */}
              <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20 space-y-2">
                <h4 className="text-xs font-bold uppercase font-mono text-slate-300">Active Beliefs Ledger</h4>
                <div className="space-y-1.5 max-h-64 overflow-y-auto font-mono text-xs">
                  {wmBeliefs.map((b) => (
                    <div key={b.id} className="p-2 rounded bg-slate-950/60 border border-slate-800/60 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-cyan-300 uppercase">{b.status}</span>
                        <span className="text-white font-semibold">{b.subject}</span>
                        <span className="text-slate-400">.{b.predicate} =</span>
                        <span className="text-emerald-300 truncate max-w-sm">{JSON.stringify(b.object)}</span>
                      </div>
                      <span className="text-[10px] text-slate-500">Conf: {(b.confidence * 100).toFixed(0)}%</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: REASONING & HYPOTHESES */}
          {activeTab === "reasoning" && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20 space-y-2">
                  <h4 className="text-xs font-bold uppercase font-mono text-slate-300">Active Abductive Hypotheses</h4>
                  {activeHypotheses.length === 0 ? (
                    <div className="p-4 text-center text-slate-500 text-xs">No active unresolved anomalies.</div>
                  ) : (
                    activeHypotheses.map((h) => (
                      <div key={h.id} className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-cyan-300">{h.description}</span>
                          <span className="text-[10px] text-amber-400 font-mono">P: {(h.posteriorProbability * 100).toFixed(0)}%</span>
                        </div>
                        <p className="text-[11px] text-slate-400">Context: {h.context}</p>
                      </div>
                    ))
                  )}
                </div>

                <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20 space-y-2">
                  <h4 className="text-xs font-bold uppercase font-mono text-slate-300">Counterfactual Sandbox Simulation</h4>
                  <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 space-y-2 font-mono text-xs">
                    <p className="text-slate-300">Dry-run check: <span className="text-cyan-300">deleteLocalFile</span></p>
                    {(() => {
                      const sim = sandboxSimulator.dryRun("deleteLocalFile", { filename: "test.tmp" });
                      return (
                        <div className="space-y-1 text-[11px]">
                          <div className="flex justify-between text-slate-400">
                            <span>Blast Radius:</span><span className="text-white">{sim.estimatedBlastRadius}</span>
                          </div>
                          <div className="flex justify-between text-slate-400">
                            <span>Reversibility:</span><span className="text-amber-400">{sim.reversibility}</span>
                          </div>
                          <div className="flex justify-between text-slate-400">
                            <span>Recommendation:</span><span className="text-rose-400 font-bold">{sim.recommendation}</span>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: SKILLS & LEARNING */}
          {activeTab === "skills" && (
            <div className="space-y-6">
              <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20 space-y-3">
                <h4 className="text-xs font-bold uppercase font-mono text-slate-300">Acquired Reusable Skills</h4>
                <div className="space-y-3">
                  {acquiredSkills.map((sk) => (
                    <div key={sk.id} className="p-4 rounded-xl bg-slate-950/70 border border-[#4ca8e8]/15 space-y-2">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-white font-mono">{sk.name}</span>
                          <span className="text-[10px] px-2 py-0.5 rounded bg-[#4ca8e8]/15 text-[#4ca8e8] font-mono">v{sk.version}</span>
                        </div>
                        <span className="text-xs text-emerald-400 font-mono">Success Rate: {(sk.successRate * 100).toFixed(0)}%</span>
                      </div>
                      <p className="text-xs text-slate-400">{sk.description}</p>
                      <div className="flex flex-wrap gap-2 text-[10px] font-mono text-slate-500">
                        <span>Preconditions: {sk.preconditions.join(", ")}</span>
                        <span>· Steps: {sk.actions.length}</span>
                        <span>· Runs: {sk.executionCount}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Self Improvement Proposals */}
              <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20 space-y-2">
                <h4 className="text-xs font-bold uppercase font-mono text-slate-300">Self-Improvement Proposals</h4>
                {selfImprovementEngine.getProposals().length === 0 ? (
                  <div className="p-4 text-center text-slate-500 text-xs font-mono">No pending improvement proposals.</div>
                ) : (
                  selfImprovementEngine.getProposals().map((p) => (
                    <div key={p.id} className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 flex items-center justify-between">
                      <div>
                        <span className="text-xs font-bold text-white">{p.title}</span>
                        <p className="text-[11px] text-slate-400">{p.rationale}</p>
                      </div>
                      <span className="text-[10px] px-2 py-0.5 rounded bg-cyan-900/40 text-cyan-300 font-mono uppercase">{p.status}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB: EXTERNAL CAPABILITIES & PUBLIC APIS */}
          {activeTab === "capabilities" && (
            <div className="space-y-6">
              {/* Metrics Header */}
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
                <div className="p-3 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20 flex flex-col justify-between">
                  <span className="text-[10px] text-slate-400 font-mono uppercase">Discovered APIs</span>
                  <span className="text-xl font-bold font-mono text-cyan-300">{apiStats.total}</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-900/60 border border-emerald-500/20 flex flex-col justify-between">
                  <span className="text-[10px] text-slate-400 font-mono uppercase">Supported & Ready</span>
                  <span className="text-xl font-bold font-mono text-emerald-400">{apiStats.supported}</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-900/60 border border-blue-500/20 flex flex-col justify-between">
                  <span className="text-[10px] text-slate-400 font-mono uppercase">Free / Zero-Auth</span>
                  <span className="text-xl font-bold font-mono text-blue-400">{apiStats.free}</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-900/60 border border-amber-500/20 flex flex-col justify-between">
                  <span className="text-[10px] text-slate-400 font-mono uppercase">Auth Required</span>
                  <span className="text-xl font-bold font-mono text-amber-400">{apiStats.authenticated}</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-900/60 border border-rose-500/20 flex flex-col justify-between">
                  <span className="text-[10px] text-slate-400 font-mono uppercase">Unavailable</span>
                  <span className="text-xl font-bold font-mono text-rose-400">{apiStats.degraded + apiStats.unavailable}</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-900/60 border border-purple-500/20 flex flex-col justify-between">
                  <span className="text-[10px] text-slate-400 font-mono uppercase">Cached Responses</span>
                  <span className="text-xl font-bold font-mono text-purple-400">{apiCache.getStats().count}</span>
                </div>
              </div>

              {/* Action Controls & Search */}
              <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20 flex flex-col sm:flex-row gap-3 items-center justify-between">
                <div className="flex flex-wrap gap-2 w-full sm:w-auto">
                  <button
                    onClick={async () => {
                      setCatalogSyncing(true);
                      await apiCatalogSync.syncCatalog();
                      setCatalogSyncing(false);
                      void refreshData();
                    }}
                    disabled={catalogSyncing}
                    className="px-3 py-1.5 rounded-lg bg-cyan-950/70 hover:bg-cyan-900 border border-cyan-500/50 text-cyan-300 font-mono text-xs font-bold transition disabled:opacity-50"
                  >
                    {catalogSyncing ? "SYNCING..." : "REFRESH CATALOG"}
                  </button>
                  <button
                    onClick={async () => {
                      setHealthChecking(true);
                      await apiHealthMonitor.checkAll();
                      setHealthChecking(false);
                      void refreshData();
                    }}
                    disabled={healthChecking}
                    className="px-3 py-1.5 rounded-lg bg-emerald-950/70 hover:bg-emerald-900 border border-emerald-500/50 text-emerald-300 font-mono text-xs font-bold transition disabled:opacity-50"
                  >
                    {healthChecking ? "CHECKING..." : "RUN HEALTH CHECK"}
                  </button>
                  <button
                    onClick={() => {
                      apiCache.clearAll();
                      void refreshData();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-300 font-mono text-xs transition"
                  >
                    CLEAR CACHE
                  </button>
                  <button
                    onClick={() => {
                      apiReliabilityTracker.resetMetrics();
                      void refreshData();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-300 font-mono text-xs transition"
                  >
                    RESET SCORES
                  </button>
                </div>

                <div className="w-full sm:w-72">
                  <input
                    type="text"
                    placeholder="Search APIs, capabilities, categories..."
                    value={apiSearchQuery}
                    onChange={(e) => setApiSearchQuery(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-950/80 border border-slate-700 text-slate-200 text-xs font-mono focus:outline-none focus:border-[#4ca8e8]"
                  />
                </div>
              </div>

              {/* APIs Table */}
              <div className="rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20 overflow-hidden">
                <div className="p-3 border-b border-slate-800 bg-slate-950/40 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase font-mono text-slate-300">Public API Capability Catalog</span>
                  <span className="text-xs text-slate-500 font-mono">
                    Showing {catalogApis.filter((a) =>
                      !apiSearchQuery ||
                      `${a.name} ${a.description} ${a.category} ${a.capabilities.join(" ")}`.toLowerCase().includes(apiSearchQuery.toLowerCase())
                    ).length} APIs
                  </span>
                </div>

                <div className="divide-y divide-slate-800/60 max-h-[480px] overflow-y-auto">
                  {catalogApis
                    .filter((a) =>
                      !apiSearchQuery ||
                      `${a.name} ${a.description} ${a.category} ${a.capabilities.join(" ")}`.toLowerCase().includes(apiSearchQuery.toLowerCase())
                    )
                    .map((api) => (
                      <div key={api.id} className="p-3 hover:bg-slate-800/30 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs font-mono">
                        <div className="space-y-1 max-w-xl">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-white text-sm">{api.name}</span>
                            <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                              {api.category}
                            </span>
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded font-bold uppercase ${
                                api.status === "SUPPORTED"
                                  ? "bg-emerald-950 text-emerald-400 border border-emerald-500/40"
                                  : api.status === "AUTH_REQUIRED"
                                  ? "bg-amber-950 text-amber-400 border border-amber-500/40"
                                  : "bg-rose-950 text-rose-400 border border-rose-500/40"
                              }`}
                            >
                              {api.status}
                            </span>
                          </div>
                          <p className="text-slate-400 text-[11px] line-clamp-2">{api.description}</p>
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {api.capabilities.map((c) => (
                              <span key={c} className="text-[10px] px-1.5 py-0.2 rounded bg-cyan-950/60 text-cyan-300 border border-cyan-700/40">
                                {c}
                              </span>
                            ))}
                            <span className="text-[10px] text-slate-500 pl-2">
                              Auth: {api.auth.type} {api.auth.required ? "(Required)" : "(None)"} | HTTPS: {api.https ? "Yes" : "No"} | CORS: {String(api.cors)}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-4 shrink-0">
                          <div className="text-right">
                            <div className="text-emerald-400 font-bold">{((api.reliability ?? 0.85) * 100).toFixed(0)}%</div>
                            <div className="text-[10px] text-slate-400">{api.latencyMs ?? 200}ms avg</div>
                          </div>
                          <button
                            onClick={async () => {
                              const newStatus = api.status === "SUPPORTED" ? "UNAVAILABLE" : "SUPPORTED";
                              api.status = newStatus;
                              await apiCatalog.updateApi(api);
                              void refreshData();
                            }}
                            className={`px-2.5 py-1 rounded text-[11px] font-bold border transition ${
                              api.status === "SUPPORTED"
                                ? "bg-rose-950/40 border-rose-600/40 text-rose-300 hover:bg-rose-900/60"
                                : "bg-emerald-950/40 border-emerald-600/40 text-emerald-300 hover:bg-emerald-900/60"
                            }`}
                          >
                            {api.status === "SUPPORTED" ? "DISABLE" : "ENABLE"}
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: SELF-MODEL */}
          {activeTab === "self_model" && (
            <div className="space-y-6">
              <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase font-mono text-slate-300">Introspective Capability Inventory</h4>
                  <span className="text-xs text-slate-400 font-mono">Active Platform: <span className="text-cyan-300 uppercase">{capInventory.activePlatform}</span></span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono text-xs">
                  <div className="space-y-2">
                    <span className="text-emerald-400 font-bold text-[11px] uppercase">Available & Verified Capabilities ({capInventory.available.length})</span>
                    {capInventory.available.map((c) => (
                      <div key={c.name} className="p-2 rounded bg-slate-950/60 border border-emerald-500/20 flex items-center justify-between">
                        <span className="text-white font-semibold">{c.name}</span>
                        <span className="text-[10px] text-emerald-400">Reliability: {(c.reliability * 100).toFixed(0)}%</span>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-2">
                    <span className="text-rose-400 font-bold text-[11px] uppercase">Truthfully Unavailable Capabilities ({capInventory.unavailable.length})</span>
                    {capInventory.unavailable.map((c) => (
                      <div key={c.name} className="p-2 rounded bg-slate-950/60 border border-rose-500/20 space-y-0.5">
                        <div className="flex items-center justify-between">
                          <span className="text-slate-300">{c.name}</span>
                          <span className="text-[10px] text-rose-400">UNAVAILABLE</span>
                        </div>
                        <p className="text-[10px] text-slate-500 truncate">{c.limitationReason}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: EVALUATION SUITE */}
          {activeTab === "eval" && (
            <div className="space-y-6">
              <div className="flex items-center justify-between p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20">
                <div>
                  <h4 className="text-sm font-bold uppercase font-mono text-white">Automated Cognitive Benchmark Suite</h4>
                  <p className="text-xs text-slate-400 font-sans mt-0.5">Tests novel tasks, ambiguity detection, tool recovery, contradictions, generalization, long-horizon & honesty.</p>
                </div>
                <button
                  onClick={handleRunEvaluation}
                  disabled={evalRunning}
                  className="px-5 py-2 rounded-lg bg-[#4ca8e8] hover:bg-[#3b93ce] text-black font-bold text-xs uppercase font-mono transition shadow-lg shadow-[#4ca8e8]/20 disabled:opacity-50"
                >
                  {evalRunning ? "EVALUATING..." : "RUN BENCHMARK SUITE"}
                </button>
              </div>

              {genScore && (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  <div className="p-3 rounded-lg bg-slate-900/60 border border-slate-800">
                    <span className="text-[10px] text-slate-400 font-mono">S_novel</span>
                    <p className="text-base font-bold font-mono text-white mt-1">{(genScore.novelTaskSuccess * 100).toFixed(0)}%</p>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-900/60 border border-slate-800">
                    <span className="text-[10px] text-slate-400 font-mono">S_transfer</span>
                    <p className="text-base font-bold font-mono text-white mt-1">{(genScore.transferSuccess * 100).toFixed(0)}%</p>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-900/60 border border-slate-800">
                    <span className="text-[10px] text-slate-400 font-mono">S_recovery</span>
                    <p className="text-base font-bold font-mono text-white mt-1">{(genScore.recoverySuccess * 100).toFixed(0)}%</p>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-900/60 border border-slate-800">
                    <span className="text-[10px] text-slate-400 font-mono">A_verify</span>
                    <p className="text-base font-bold font-mono text-white mt-1">{(genScore.verificationAccuracy * 100).toFixed(0)}%</p>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-900/60 border border-[#4ca8e8]/30 bg-[#4ca8e8]/10">
                    <span className="text-[10px] text-[#4ca8e8] font-mono font-bold">COMPOSITE SCORE</span>
                    <p className="text-base font-bold font-mono text-emerald-400 mt-1">{(genScore.compositeGeneralizationScore * 100).toFixed(1)}%</p>
                  </div>
                </div>
              )}

              {evalResult && (
                <div className="space-y-2 font-mono text-xs">
                  {evalResult.results.map((r) => (
                    <div key={r.testId} className="p-3 rounded-lg bg-slate-950/60 border border-slate-800 flex items-center justify-between">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${r.passed ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30" : "bg-rose-500/20 text-rose-400"}`}>
                            {r.testId}: {r.passed ? "PASSED" : "FAILED"}
                          </span>
                          <span className="text-white font-semibold">{r.name}</span>
                        </div>
                        <p className="text-[11px] text-slate-400">{r.details}</p>
                      </div>
                      <span className="text-slate-500 text-[10px]">{r.durationMs}ms</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 7: TASKS */}
          {activeTab === "tasks" && (
            <div className="space-y-4">
              <form onSubmit={handleCreateTask} className="flex gap-2 mb-4">
                <input
                  type="text"
                  value={newGoalInput}
                  onChange={(e) => setNewGoalInput(e.target.value)}
                  placeholder="New task goal..."
                  className="flex-1 px-4 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                />
                <button type="submit" className="px-4 py-2 rounded-lg bg-[#4ca8e8] text-black font-semibold text-xs">
                  ADD TASK
                </button>
              </form>

              <div className="space-y-3">
                {tasks.length === 0 ? (
                  <div className="p-8 text-center text-slate-500 text-sm">No autonomous tasks recorded.</div>
                ) : (
                  tasks.map((t) => (
                    <div
                      key={t.id}
                      className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/15 flex items-center justify-between gap-4"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase ${
                              t.status === "completed"
                                ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                                : t.status === "failed"
                                ? "bg-rose-500/20 text-rose-400 border border-rose-500/30"
                                : "bg-cyan-500/20 text-cyan-300 border border-cyan-500/30"
                            }`}
                          >
                            {t.status}
                          </span>
                          <span className="text-xs text-slate-400 font-mono">[{t.priority.toUpperCase()}]</span>
                          <span className="text-xs text-slate-400 font-mono">
                            {new Date(t.createdAt).toLocaleTimeString()}
                          </span>
                        </div>
                        <h4 className="text-sm font-medium text-white">{t.goal}</h4>
                        {t.lastError && <p className="text-xs text-rose-400">Error: {t.lastError}</p>}
                      </div>

                      <div className="flex items-center gap-2">
                        {t.status === "failed" && (
                          <button
                            onClick={() => void taskManager.retryTask(t.id)}
                            className="px-2.5 py-1 text-xs rounded bg-[#4ca8e8]/20 text-[#4ca8e8] border border-[#4ca8e8]/30 hover:bg-[#4ca8e8]/30"
                          >
                            Retry
                          </button>
                        )}
                        {t.status !== "completed" && t.status !== "cancelled" && (
                          <button
                            onClick={() => void taskManager.cancelTask(t.id)}
                            className="px-2.5 py-1 text-xs rounded bg-slate-800 text-slate-300 border border-slate-700 hover:bg-slate-700"
                          >
                            Cancel
                          </button>
                        )}
                        <button
                          onClick={() => void taskManager.deleteTask(t.id)}
                          className="px-2.5 py-1 text-xs rounded text-rose-400 hover:bg-rose-950/40"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 8: MONITORS */}
          {activeTab === "monitors" && (
            <div className="space-y-4">
              <div className="space-y-3">
                {monitors.length === 0 ? (
                  <div className="p-8 text-center text-slate-500 text-sm">No active monitors.</div>
                ) : (
                  monitors.map((m) => (
                    <div
                      key={m.id}
                      className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/15 flex items-center justify-between gap-4"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-white font-mono">{m.name}</span>
                          <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-400 font-mono">
                            {m.target.toUpperCase()} : {m.targetValue}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 mt-1">
                          Condition: {m.condition} · Last State: {m.lastState || "checking..."}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => void monitorEngine.toggleRule(m.id, !m.active)}
                          className={`px-2.5 py-1 text-xs rounded font-mono ${
                            m.active ? "bg-emerald-500/20 text-emerald-400" : "bg-slate-800 text-slate-400"
                          }`}
                        >
                          {m.active ? "ACTIVE" : "DISABLED"}
                        </button>
                        <button
                          onClick={() => void monitorEngine.removeRule(m.id)}
                          className="px-2.5 py-1 text-xs rounded text-rose-400 hover:bg-rose-950/40"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 9: SCHEDULES */}
          {activeTab === "schedules" && (
            <div className="space-y-4">
              <div className="space-y-3">
                {schedules.length === 0 ? (
                  <div className="p-8 text-center text-slate-500 text-sm">No scheduled jobs.</div>
                ) : (
                  schedules.map((s) => (
                    <div
                      key={s.id}
                      className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/15 flex items-center justify-between"
                    >
                      <div>
                        <h4 className="text-xs font-bold text-white font-mono">{s.name}</h4>
                        <p className="text-xs text-slate-400 mt-1">
                          Fires at: {new Date(s.nextFireAt).toLocaleString()} ({s.schedule})
                        </p>
                      </div>
                      <button
                        onClick={() => void schedulerEngine.removeJob(s.id)}
                        className="px-2.5 py-1 text-xs rounded text-rose-400 hover:bg-rose-950/40"
                      >
                        Delete
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 10: MEMORY */}
          {activeTab === "memory" && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20">
                  <span className="text-xs text-slate-400 font-mono">Working Context</span>
                  <p className="text-lg font-bold font-mono text-white mt-1">
                    {memoryStats.working_conversation || 0} msgs
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20">
                  <span className="text-xs text-slate-400 font-mono">Episodic Outcomes</span>
                  <p className="text-lg font-bold font-mono text-white mt-1">{memoryStats.episodic || 0}</p>
                </div>
                <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20">
                  <span className="text-xs text-slate-400 font-mono">Semantic Facts</span>
                  <p className="text-lg font-bold font-mono text-white mt-1">{memoryStats.semantic || 0}</p>
                </div>
                <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20">
                  <span className="text-xs text-slate-400 font-mono">Learned Preferences</span>
                  <p className="text-lg font-bold font-mono text-white mt-1">{memoryStats.preference || 0}</p>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20 space-y-2">
                <h4 className="text-xs font-bold text-slate-300 uppercase font-mono">Recent Event Bus Activity</h4>
                <div className="space-y-1.5 max-h-64 overflow-y-auto font-mono text-xs">
                  {recentEvents.map((ev, idx) => (
                    <div key={idx} className="p-2 rounded bg-slate-950/60 border border-slate-800/60 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-[#4ca8e8] font-bold">[{ev.type}]</span>
                        <span className="text-slate-300 truncate max-w-md">{JSON.stringify(ev.data).slice(0, 80)}</span>
                      </div>
                      <span className="text-slate-500 text-[10px] whitespace-nowrap">
                        {new Date(ev.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 11: PERMISSIONS */}
          {activeTab === "permissions" && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-slate-900/60 border border-[#4ca8e8]/20 space-y-3">
                <h4 className="text-xs font-bold text-slate-300 uppercase font-mono">Permission Scopes</h4>
                <div className="divide-y divide-slate-800">
                  {permissionManager.getPermissions().map((perm) => (
                    <div key={perm.scope} className="py-2.5 flex items-center justify-between">
                      <div>
                        <span className="text-xs font-mono font-bold text-white">{perm.scope}</span>
                        <span className="text-[10px] text-slate-400 ml-2">
                          Requires min {AutonomyLevel[perm.minLevel]}
                        </span>
                      </div>
                      <button
                        onClick={() => {
                          permissionManager.setPermission(perm.scope, !perm.allowed);
                          void refreshData();
                        }}
                        className={`px-2.5 py-1 text-xs rounded font-mono transition ${
                          perm.allowed ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30" : "bg-slate-800 text-slate-500"
                        }`}
                      >
                        {perm.allowed ? "ALLOWED" : "DENIED"}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
