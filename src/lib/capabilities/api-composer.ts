/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ApiExecutionResult } from "./api-schema";
import { apiCatalog } from "./api-catalog";
import { apiExecutor } from "./api-executor";
import { apiEvaluator } from "./api-evaluator";

export interface PipelineStep {
  id: string;
  name: string;
  type: "api_call" | "transform" | "reasoning";
  apiId?: string;
  capability?: string;
  args: Record<string, unknown>;
  inputMapping?: Record<string, string>; // Maps output keys of previous step to input keys of this step
}

export interface CompositionPipeline {
  id: string;
  goal: string;
  steps: PipelineStep[];
}

export interface PipelineExecutionResult {
  pipelineId: string;
  success: boolean;
  stepResults: Array<{ stepId: string; success: boolean; result: unknown; latencyMs: number }>;
  finalData: unknown;
  totalLatencyMs: number;
  error?: string;
}

/**
 * Multi-API Composition Engine.
 * Constructs and executes dependency chains combining multiple public APIs and transformation primitives.
 */
export class ApiComposer {
  /**
   * Synthesize a multi-step composition pipeline for compound goals.
   */
  synthesizePipeline(goal: string): CompositionPipeline {
    const lower = goal.toLowerCase();
    const steps: PipelineStep[] = [];
    const pipelineId = `pipe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    // Pattern 1: Weather + Temperature Unit Conversion / Recommendation
    if (lower.includes("weather") && (lower.includes("fahrenheit") || lower.includes("celsius") || lower.includes("umbrella"))) {
      // Step 1: Discover weather provider
      const weatherApis = apiCatalog.findByCapability("weather.lookup");
      const bestWeather = apiEvaluator.selectBestProvider(weatherApis, "weather.lookup") || weatherApis[0];

      steps.push({
        id: "step_weather",
        name: "Fetch Weather Data",
        type: "api_call",
        apiId: bestWeather?.id || "api_open_meteo",
        capability: "weather.lookup",
        args: { latitude: 12.9716, longitude: 77.5946, current_weather: true },
      });

      // Step 2: Unit conversion / extraction transform
      steps.push({
        id: "step_transform",
        name: "Convert Units & Extract Rain Probability",
        type: "transform",
        args: {
          convertTo: lower.includes("fahrenheit") ? "Fahrenheit" : "Celsius",
          checkRain: lower.includes("umbrella") || lower.includes("rain"),
        },
        inputMapping: { current_weather: "weatherData" },
      });

      return { id: pipelineId, goal, steps };
    }

    // Pattern 2: Currency Exchange + Comparison
    if (lower.includes("convert") && (lower.includes("currency") || lower.includes("usd") || lower.includes("inr") || lower.includes("eur"))) {
      const fxApis = apiCatalog.findByCapability("currency.convert");
      const bestFx = apiEvaluator.selectBestProvider(fxApis, "currency.convert") || fxApis[0];

      steps.push({
        id: "step_fx",
        name: "Fetch Foreign Exchange Rates",
        type: "api_call",
        apiId: bestFx?.id || "api_frankfurter",
        capability: "currency.convert",
        args: { from: "USD", to: "INR", amount: 1 },
      });

      steps.push({
        id: "step_transform",
        name: "Format Currency Output",
        type: "transform",
        args: { format: "currency" },
      });

      return { id: pipelineId, goal, steps };
    }

    // General fallback: Single API step
    const generalApis = apiCatalog.search(goal);
    const topApi = generalApis[0] || apiCatalog.getAll()[0];
    steps.push({
      id: "step_primary",
      name: `Query ${topApi.name}`,
      type: "api_call",
      apiId: topApi.id,
      capability: topApi.capabilities[0],
      args: {},
    });

    return { id: pipelineId, goal, steps };
  }

  /**
   * Executes a composed multi-API pipeline sequentially with data propagation.
   */
  async executePipeline(pipeline: CompositionPipeline): Promise<PipelineExecutionResult> {
    const startTime = Date.now();
    const stepResults: PipelineExecutionResult["stepResults"] = [];
    let previousOutput: unknown = null;

    for (const step of pipeline.steps) {
      const stepStart = Date.now();

      if (step.type === "api_call" && step.apiId) {
        const api = apiCatalog.getById(step.apiId);
        if (!api) {
          return {
            pipelineId: pipeline.id,
            success: false,
            stepResults,
            finalData: null,
            totalLatencyMs: Date.now() - startTime,
            error: `API provider ${step.apiId} not found in catalog`,
          };
        }

        // Map inputs from previous step if configured
        const resolvedArgs = { ...step.args };
        if (step.inputMapping && previousOutput && typeof previousOutput === "object") {
          for (const [outKey, inKey] of Object.entries(step.inputMapping)) {
            const mappedVal = (previousOutput as Record<string, unknown>)[outKey];
            if (mappedVal !== undefined) {
              resolvedArgs[inKey] = mappedVal;
            }
          }
        }

        const res: ApiExecutionResult = await apiExecutor.execute(api, resolvedArgs);
        stepResults.push({
          stepId: step.id,
          success: res.success,
          result: res.data,
          latencyMs: Date.now() - stepStart,
        });

        if (!res.success) {
          return {
            pipelineId: pipeline.id,
            success: false,
            stepResults,
            finalData: null,
            totalLatencyMs: Date.now() - startTime,
            error: `Pipeline failed at step ${step.name}: ${res.error}`,
          };
        }

        previousOutput = res.data;
      } else if (step.type === "transform") {
        // Run transformations on previous output
        const transformed = this.applyTransformation(previousOutput, step.args);
        stepResults.push({
          stepId: step.id,
          success: true,
          result: transformed,
          latencyMs: Date.now() - stepStart,
        });
        previousOutput = transformed;
      }
    }

    return {
      pipelineId: pipeline.id,
      success: true,
      stepResults,
      finalData: previousOutput,
      totalLatencyMs: Date.now() - startTime,
    };
  }

  private applyTransformation(data: unknown, args: Record<string, unknown>): unknown {
    if (!data) return data;
    const res: Record<string, unknown> = typeof data === "object" ? { ...(data as Record<string, unknown>) } : { raw: data };

    // Unit conversion: Celsius to Fahrenheit
    if (args.convertTo === "Fahrenheit") {
      const tempC = (data as Record<string, unknown>)?.temperature ?? (data as Record<string, unknown>)?.temp;
      if (typeof tempC === "number") {
        res.temperatureFahrenheit = Number(((tempC * 9) / 5 + 32).toFixed(1));
      }
    }

    // Rain advice
    if (args.checkRain) {
      const code = (data as Record<string, unknown>)?.weathercode;
      const willRain = typeof code === "number" && (code >= 51 || code === 80 || code === 81);
      res.umbrellaRecommendation = willRain
        ? "Rain expected. Carrying an umbrella is strongly recommended."
        : "Weather looks clear. Umbrella likely not needed.";
    }

    return res;
  }
}

export const apiComposer = new ApiComposer();
