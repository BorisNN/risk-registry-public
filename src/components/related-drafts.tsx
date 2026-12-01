import { useEffect, useState } from "react";
import { makeDraftKey, makeRequestKey } from "@/lib/registry/related-card";

export type DraftAnchor =
  | { kind: "process"; processId: string; subprocessId: string; ownerKey: string }
  | { kind: "risk"; riskId: string; ownerKey: string }
  | { kind: "control"; controlId: string; ownerKey: string }
  | { kind: "kri"; kriId: string; ownerKey: string }
  | { kind: "it" | "os"; assetId: string; itId?: string; ownerKey: string };

export type EntityDraft = {
  key: string;
  entity: "risk" | "control" | "process" | "kri" | "it" | "os";
  sourceSaved: boolean;
  anchor: DraftAnchor;
  requestKey: string;
  payload: Record<string, unknown>;
  expectedUpdatedAt: string;
  serverId: string;
  localAccepted: boolean;
  note: string;
};

const drafts = new Map<string, EntityDraft>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function createEntityDraft(input: {
  entity: EntityDraft["entity"];
  sourceSaved: boolean;
  anchor: DraftAnchor;
  payload: Record<string, unknown>;
  note: string;
}) {
  const draft: EntityDraft = {
    ...input,
    key: makeDraftKey(),
    requestKey: makeRequestKey(),
    expectedUpdatedAt: "",
    serverId: "",
    localAccepted: false,
  };
  drafts.set(draft.key, draft);
  emit();
  return draft;
}

export function patchEntityDraft(key: string, partial: Partial<EntityDraft>) {
  const current = drafts.get(key);
  if (!current) return;
  drafts.set(key, { ...current, ...partial, key: current.key, requestKey: current.requestKey });
  emit();
}

export function dropEntityDraft(key: string) {
  if (!drafts.delete(key)) return;
  for (const [child, draft] of [...drafts]) {
    if (draft.anchor.ownerKey === key) drafts.delete(child);
  }
  emit();
}

export function dropDraftsForOwner(ownerKey: string) {
  for (const [key, draft] of [...drafts]) {
    if (draft.anchor.ownerKey === ownerKey) drafts.delete(key);
  }
  emit();
}

export function draftsForOwner(ownerKey: string) {
  return [...drafts.values()].filter((draft) => draft.anchor.ownerKey === ownerKey);
}

export function readDraft(key: string) {
  return drafts.get(key);
}

export function useEntityDraft(key: string | undefined) {
  const [draft, setDraft] = useState<EntityDraft | undefined>(() => (key ? drafts.get(key) : undefined));
  useEffect(() => {
    const pull = () => setDraft(key ? drafts.get(key) : undefined);
    listeners.add(pull);
    pull();
    return () => {
      listeners.delete(pull);
    };
  }, [key]);
  return draft;
}

export function useOwnerDrafts(ownerKey: string) {
  const [rows, setRows] = useState<EntityDraft[]>(() => draftsForOwner(ownerKey));
  useEffect(() => {
    const pull = () => setRows(draftsForOwner(ownerKey));
    listeners.add(pull);
    pull();
    return () => {
      listeners.delete(pull);
    };
  }, [ownerKey]);
  return rows;
}
