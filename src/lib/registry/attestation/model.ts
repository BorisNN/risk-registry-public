export type AttestationResult = "works" | "not_works";
export type AttestationInput = {
  controlId: string; processId: string; result: AttestationResult; comment: string;
  attestedOn: string; periodMonths: number; requestKey: string;
};
export type Attestation = Omit<AttestationInput, "requestKey"> & {
  id: number; processName: string; attestedLabel: string; nextDueOn: string; overdue: boolean;
};
export type AttestationCard = { editable: boolean; processes: { id: string; name: string }[]; rows: Attestation[]; today: string };
export type AttestationSignal = Attestation & { controlName: string };
export type AttestationSummary = {
  rows: AttestationSignal[]; total: number; overdue: number; notWorks: number; signalCount: number;
};

export const ATTESTATION_RESULT: Record<AttestationResult, string> = {
  works: "Работает", not_works: "Не работает",
};

export function attestationDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "1900-01-01") return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function attestationId(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.length > 80) throw new Error("Укажите номер карточки");
  return value.trim();
}

export function validateAttestation(raw: unknown, today: string): AttestationInput {
  const input = (raw ?? {}) as Partial<AttestationInput>;
  const controlId = attestationId(input.controlId);
  const processId = attestationId(input.processId);
  const { result, attestedOn, periodMonths, requestKey } = input;
  if (result !== "works" && result !== "not_works") throw new Error("Выберите результат аттестации");
  if (!attestationDate(attestedOn) || attestedOn > today) throw new Error("Укажите действительную дату аттестации, не позже сегодняшней");
  const comment = typeof input.comment === "string" ? input.comment.trim() : "";
  if (comment.length > 2000) throw new Error("Комментарий должен быть не длиннее 2000 символов");
  if (result === "not_works" && !comment) throw new Error("Опишите, почему контроль не работает");
  if (typeof periodMonths !== "number" || !Number.isInteger(periodMonths) || periodMonths < 1 || periodMonths > 36) {
    throw new Error("Укажите период от 1 до 36 месяцев");
  }
  if (typeof requestKey !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestKey)) {
    throw new Error("Откройте форму аттестации заново");
  }
  return { controlId, processId, result, comment, attestedOn, periodMonths, requestKey };
}
