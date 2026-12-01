import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import type { AttestationInput } from "./model";

export const getControlAttestation = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: string) => data)
  .handler(async ({ context, data }) => (await import("./attestation.server")).getAttestationCard(context.userId, data));

export const submitControlAttestation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: AttestationInput) => data)
  .handler(async ({ context, data }) => (await import("./attestation.server")).saveAttestation(context.userId, data));

export const listControlAttestationSignals = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./attestation.server")).getAttestationSignals(context.userId));
