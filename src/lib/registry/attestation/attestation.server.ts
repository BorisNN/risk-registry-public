import { getSql } from "@/lib/db";
import { controlAttestationScope } from "@/lib/registry/access";
import { mskToday } from "@/lib/registry/audit/monitoring";
import { exchangeError } from "@/lib/registry/exchange-error";
import { fetchAccess } from "@/lib/registry/store";
import { attestationSignals, readAttestations, writeAttestation } from "./data";
import { attestationId, validateAttestation, type AttestationCard } from "./model";

function checked<T>(validate: () => T): T {
  try { return validate(); }
  catch (error) { throw exchangeError(400, (error as Error).message); }
}

export async function getAttestationCard(userId: string, raw: unknown): Promise<AttestationCard | null> {
  const scope = controlAttestationScope(await fetchAccess(userId));
  if (!scope) return null;
  const today = mskToday();
  const card = await readAttestations(await getSql(), checked(() => attestationId(raw)), scope === "owner" ? userId : null, today);
  return card ? { ...card, editable: scope === "owner", today } : null;
}

export async function saveAttestation(userId: string, raw: unknown) {
  const access = await fetchAccess(userId);
  if (controlAttestationScope(access) !== "owner") throw exchangeError(403, "Аттестацию проводит владелец контроля");
  const input = checked(() => validateAttestation(raw, mskToday()));
  return (await getSql()).transaction(async tx => {
    const result = await writeAttestation(tx, { id: userId, label: access.label }, input);
    if (!result) throw exchangeError(403, "Можно аттестовать только свой контроль, связанный с выбранным процессом");
    if (result === "conflict") throw exchangeError(409, "Откройте новую форму, чтобы записать другой результат");
    return result;
  });
}

export async function getAttestationSignals(userId: string) {
  const scope = controlAttestationScope(await fetchAccess(userId));
  if (!scope) throw exchangeError(403, "Для вашей роли аттестации недоступны");
  return attestationSignals(await getSql(), scope === "owner" ? userId : null, mskToday());
}
