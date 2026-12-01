import { useContext } from "react";
import { AssetDraftCard } from "@/components/asset-draft";
import { ProcessEditor } from "@/components/process-editor";
import { ControlEditor } from "@/components/control-editor";
import { KriDraftCard } from "@/components/kri-draft";
import { RiskEditor } from "@/components/risk-editor";
import {
  CardFrame,
  InlineCardForm,
  cardRegistry,
  type CardTarget,
} from "@/components/card-navigation";
import { EmptyState, PageSkeleton } from "@/components/ui";
import { readDraft } from "@/components/related-drafts";
import { AcceptanceRegistry } from "@/routes/acceptances";
import { Stress } from "@/routes/stress";
import { AssetsScreen } from "@/routes/assets";
import { AuditScreen } from "@/routes/audits.$id";
import { Bia } from "@/routes/bia";
import { ContinuityPage } from "@/routes/bcp";
import { IncidentsScreen } from "@/routes/incidents";
import { KriScreen } from "@/routes/kri";
import { LineScreen } from "@/routes/plan_.lines.$id";
import { RecommendationScreen } from "@/routes/recommendations_.$id";
import { getAccess } from "@/lib/registry/api";
import { useAuthedQuery } from "@/lib/registry/use-data";

export default function CardContent({ target }: { target: CardTarget }) {
  const access = useAuthedQuery(["access"], () => getAccess());
  const close = useContext(CardFrame);
  if (access.isPending) return <PageSkeleton />;
  if (!access.data?.isAdmin && !access.data?.allows[cardRegistry[target.kind].view]) {
    return (
      <EmptyState title="Карточка недоступна" body="У вашей роли нет доступа к этому разделу." />
    );
  }

  if (target.draftKey) {
    const entity = readDraft(target.draftKey)?.entity;
    if (entity === "control") return <ControlEditor id={null} mode="modal" draftKey={target.draftKey} />;
    if (entity === "process") return <ProcessEditor id={null} stay draftKey={target.draftKey} focusSubId={target.focus} />;
    if (entity === "kri") return <KriDraftCard draftKey={target.draftKey} />;
    if (entity === "it" || entity === "os") return <AssetDraftCard draftKey={target.draftKey} />;
    return <RiskEditor id={null} mode="modal" draftKey={target.draftKey} />;
  }

  const { kind, id } = target;
  switch (kind) {
    case "process":
      return <ProcessEditor id={id} stay focusSubId={target.focus} />;
    case "risk":
      return <RiskEditor id={id} mode="modal" focusTransfer={target.focus} />;
    case "recommendation":
      return <RecommendationScreen id={id} />;
    case "audit":
      return <AuditScreen id={id} />;
    case "line":
      return <LineScreen id={id} />;
    case "bia":
      return (
        <InlineCardForm.Provider value>
          <Bia linkedProcess={id} />
        </InlineCardForm.Provider>
      );
    case "biaVersion":
      return (
        <InlineCardForm.Provider value>
          <Bia linkedVersion={Number(id)} />
        </InlineCardForm.Provider>
      );
    case "acceptance":
      return <AcceptanceRegistry linkedDocId={id} />;
    case "stress":
      return (
        <InlineCardForm.Provider value>
          <Stress linkedScenario={Number(id)} />
        </InlineCardForm.Provider>
      );
    case "stressRun":
      return (
        <InlineCardForm.Provider value>
          <Stress linkedRun={Number(id)} />
        </InlineCardForm.Provider>
      );
    case "bcpProcess":
      return (
        <InlineCardForm.Provider value>
          <ContinuityPage linkedProcess={id} />
        </InlineCardForm.Provider>
      );
    case "control":
      return <ControlEditor id={id} mode="modal" />;
    case "asset":
      return (
        <InlineCardForm.Provider value>
          <AssetsScreen linkedCardId={id} />
        </InlineCardForm.Provider>
      );
    case "kri":
      return (
        <InlineCardForm.Provider value>
          <KriScreen linkedCardId={id} />
        </InlineCardForm.Provider>
      );
    case "incident":
      return (
        <InlineCardForm.Provider value>
          <IncidentsScreen linkedCardId={id} />
        </InlineCardForm.Provider>
      );
    case "bcp":
      return (
        <InlineCardForm.Provider value>
          <ContinuityPage linkedPlanId={Number(id)} closeLinked={close ?? undefined} />
        </InlineCardForm.Provider>
      );
  }
}