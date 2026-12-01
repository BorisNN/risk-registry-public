import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import type { ExerciseInput, PlanInput } from "./model";

export const getContinuity = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./continuity.server")).readContinuity(context.userId));
export const putContinuity = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: PlanInput) => data).handler(async ({ context, data }) => (await import("./continuity.server")).writeContinuity(context.userId, data));
export const actContinuity = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: { id: number; action: string; comment?: string }) => data)
  .handler(async ({ context, data }) => (await import("./continuity.server")).changeContinuity(context.userId, data));
export const getConsolidation = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./continuity.server")).readConsolidation(context.userId));
export const putConsolidation = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: { title?: string; action?: "record" | "sequence" | "approve"; id?: number; sequence?: unknown; conflicts?: unknown }) => data)
  .handler(async ({ context, data }) => (await import("./continuity.server")).writeConsolidation(context.userId, data));
export const getContinuityChoices = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./continuity.server")).readContinuityChoices(context.userId));
export const getExercises = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .validator((data: number | undefined) => data).handler(async ({ context, data }) => (await import("./continuity.server")).readExercises(context.userId, data));
export const putExercise = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: ExerciseInput) => data).handler(async ({ context, data }) => (await import("./continuity.server")).writeExercise(context.userId, data));
