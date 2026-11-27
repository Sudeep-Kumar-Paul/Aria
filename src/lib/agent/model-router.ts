/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type ModelTier = "fast" | "reasoning" | "live_audio" | "vision" | "offline_heuristic";

export interface ModelRouteDecision {
  selectedModel: string;
  tier: ModelTier;
  rationale: string;
  isLocalOnly: boolean;
}

/**
 * Intelligent Model Router.
 * Directs tasks to optimal models based on latency, complexity, modality, and network status.
 */
export class ModelRouter {
  private primaryLiveModel = "gemini-3.1-flash-live-preview";
  private fallbackLiveModel = "gemini-2.5-flash-native-audio-latest";
  private reasoningModel = "gemini-2.5-pro";
  private fastModel = "gemini-2.5-flash";

  route(taskType: "voice" | "planning" | "vision" | "fast_query" | "general", isOnline = true): ModelRouteDecision {
    if (!isOnline) {
      return {
        selectedModel: "local_heuristic_engine",
        tier: "offline_heuristic",
        rationale: "Network disconnected: falling back to local heuristic execution.",
        isLocalOnly: true,
      };
    }

    switch (taskType) {
      case "voice":
        return {
          selectedModel: this.primaryLiveModel,
          tier: "live_audio",
          rationale: "Real-time bidirectional audio stream requires Gemini Live WebSocket.",
          isLocalOnly: false,
        };

      case "planning":
        return {
          selectedModel: this.reasoningModel,
          tier: "reasoning",
          rationale: "Hierarchical goal decomposition and counterfactual evaluation.",
          isLocalOnly: false,
        };

      case "vision":
        return {
          selectedModel: this.fastModel,
          tier: "vision",
          rationale: "Multimodal screenshot analysis with low latency.",
          isLocalOnly: false,
        };

      case "fast_query":
      default:
        return {
          selectedModel: this.fastModel,
          tier: "fast",
          rationale: "Low-latency response for standard command execution.",
          isLocalOnly: false,
        };
    }
  }

  getLiveModelFallback(): string {
    return this.fallbackLiveModel;
  }
}

export const modelRouter = new ModelRouter();
