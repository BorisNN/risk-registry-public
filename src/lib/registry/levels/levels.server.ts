import { pyrusLevelEnabled, sendLevelFacts } from "./pyrus.server";
import { getSql } from "@/lib/db";
import { canAccessLevels } from "@/lib/registry/access";
import { mskToday } from "@/lib/registry/audit/monitoring";
import { logDecision } from "@/lib/registry/audit/programs";
import { exchangeError } from "@/lib/registry/exchange-error";
import { validateThreshold } from "@/lib/registry/on/resilience";
import { validated } from "@/lib/registry/on/tech.server";
import { textField } from "@/lib/registry/on/tech";
import { saveThreshold } from "@/lib/registry/on/threshold-data";
import { fetchAccess } from "@/lib/registry/store";
import { buildLevel, getLevel, listLevels, listPacks, saveLevel, SEED_PACK, stepLevel } from "./data";
import { exportLevel } from "./export";
import type { Activity, Calendar, Proposal } from "./model";
import { integerId, validateActivity, validateCalendar, validateLevel, validatePack, validateProposal } from "./validation";

async function scope(userId: string) {
  const access = await fetchAccess(userId);
  if (!canAccessLevels(access)) throw exchangeError(403, "Определение уровня недоступно для вашей роли");
  const sql = await getSql();
  const [config] = await sql<{ approverRole: "sur_head" | "eio"; allowSelf: boolean }>`
    select approver_role as "approverRole",allow_self_approval as "allowSelf" from on_level_config where id`;
  const owner = access.role === "owner" && !access.isAdmin;
  return { sql, owner, config, admin: access.isAdmin, edit: !access.isAdmin && ["sur", "sur_head"].includes(access.role)
    && Boolean(access.allows["act.on_report"]), approve: !access.isAdmin && access.role === config.approverRole,
    actor: { id: userId, label: access.label } };
}

export async function readLevels(userId: string) {
  const { sql, owner, edit, approve, admin, config } = await scope(userId);
  const [processes, facts] = await Promise.all([
    sql<{ id: string; name: string; code: string | null }>`select id,name,tech_process_code as code from processes
      where archived_at is null and (${!owner} or coalesce(on_event_owner_id,created_by) = ${userId}) order by name,id`,
    sql<{ processId: string; author: string; evidence: { activity: Activity; proposal: Proposal | null } }>`
      select f.process_id as "processId",f.author_id as author,f.evidence from on_level_facts f join processes p on p.id=f.process_id
      where p.archived_at is null and (${!owner} or coalesce(p.on_event_owner_id,p.created_by) = ${userId}) order by f.process_id`,
  ]);
  const [rows, packs, calendars] = owner ? [[], [], []] : await Promise.all([listLevels(sql), listPacks(sql),
    sql<(Calendar & { source: string })>`select version,year,array(select d::text from unnest(working_days) d order by d) as "workingDays",source from on_level_calendars order by year desc,version desc`]);
  const previousThresholds = owner ? [] : await sql<{ code: string; effective: string; downtime: number; total: number; degradationPct: number; determinationId: number | null }>`
    select distinct on (tech_process_code) tech_process_code as code,period_from::text as effective,allowed_downtime_minutes as downtime,
      allowed_total_downtime_minutes_12m as total,100 * allowed_degradation_share::float8 as "degradationPct",level_determination_id as "determinationId"
    from on_thresholds where status = 'approved' and period_from <= ${mskToday()}::date order by tech_process_code,period_from desc,version desc`;
  return { processes, facts, rows, packs, calendars, previousThresholds, pyrusEnabled: edit && pyrusLevelEnabled(), today: mskToday(), rights: { owner, edit, approve, admin, ...config } };
}

export async function changeLevels(userId: string, raw: unknown) {
  const { sql, owner, edit, approve, admin, config, actor } = await scope(userId);
  const row = (raw ?? {}) as Record<string, unknown>;
  const id = () => validated(() => integerId(row.id));
  const note = () => validated(() => textField(row.note ?? "", 4000, "Комментарий"));
  const denied = () => { throw exchangeError(403, "Действие недоступно для вашей роли"); };
  switch (row.action) {
    case "evaluate":
    case "save": {
      if (!edit) denied();
      const input = validated(() => validateLevel(row.input));
      const version = validated(() => textField(row.version, 80, "Пакет правил", true));
      if (row.action === "evaluate") return buildLevel(sql, input, version);
      const currentId = row.id == null ? undefined : id();
      const revision = currentId ? validated(() => integerId(row.revision)) : undefined;
      return sql.transaction(tx => saveLevel(tx, actor, input, version, currentId, revision));
    }
    case "submit": case "return": case "approve": {
      if (!edit && !approve) denied();
      const revision = validated(() => integerId(row.revision));
      return sql.transaction(tx => stepLevel(tx, actor, { edit, approve, allowSelf: config.allowSelf }, id(), revision, row.action as string, note(), mskToday()));
    }
    case "threshold": {
      if (!edit) denied();
      const level = await getLevel(sql, id());
      const proposal = level.snapshot.input.proposals.find(item => item.code === row.code);
      if (!proposal) throw exchangeError(404, "Предложение по порогу не найдено");
      const input = validated(() => validateThreshold({ ...proposal, effective: row.effective, determinationId: level.id }));
      return sql.transaction(tx => saveThreshold(tx, actor, input));
    }
    case "threshold-import": {
      if (!edit) denied();
      if (!Array.isArray(row.items) || !row.items.length || row.items.length > 50) throw exchangeError(422, "Укажите от 1 до 50 порогов");
      const items = row.items.map(item => validated(() => validateThreshold(item))).sort((a, b) => a.code.localeCompare(b.code));
      if (new Set(items.map(item => item.code)).size !== items.length || items.some(item => item.id || !item.determinationId)) {
        throw exchangeError(422, "Для импорта нужны новые версии с заключением и уникальным кодом ТПр");
      }
      return sql.transaction(async tx => {
        const saved = [];
        for (const item of items) saved.push(await saveThreshold(tx, actor, item));
        return saved;
      });
    }
    case "pyrus-facts": {
      if (!edit) denied();
      const processId = validated(() => textField(row.processId, 80, "Процесс", true));
      const ruleId = validated(() => textField(row.ruleId, 80, "Основание", true));
      return sendLevelFacts(sql, actor, id(), processId, ruleId);
    }
    case "facts": {
      if (!owner) denied();
      const process = validated(() => textField(row.processId, 80, "Процесс", true));
      const activity = validated(() => validateActivity(row.activity));
      return sql.transaction(async tx => {
        const [owned] = await tx<{ code: string | null }>`select tech_process_code as code from processes
          where id = ${process} and archived_at is null and coalesce(on_event_owner_id,created_by) = ${userId} for share`;
        if (!owned) throw exchangeError(403, "Факты можно вносить только по своему процессу");
        if (row.proposal != null && !owned.code) throw exchangeError(422, "Для предложения порога у процесса должен быть код ТПр");
        const proposal = row.proposal == null ? null : validated(() => validateProposal({ ...(row.proposal as Proposal), code: owned.code }, process));
        await tx`insert into on_level_facts (process_id,author_id,evidence) values (${process},${userId},${JSON.stringify({ activity, proposal })}::jsonb)
          on conflict (process_id) do update set author_id = excluded.author_id,evidence = excluded.evidence,updated_at = now()`;
        await logDecision(tx, actor, "process", process, "level-facts", "Сохранены факты для оценки уровня ЗИ");
        return { id: process };
      });
    }
    case "pack": {
      if (!admin) denied();
      const seed = (await listPacks(sql)).find(pack => pack.version === SEED_PACK)!;
      const pack = validated(() => validatePack(row.pack, seed));
      return sql.transaction(async tx => {
        const [saved] = await tx`insert into on_level_rulepacks (version,rules,created_by)
          values (${pack.version},${JSON.stringify(pack.rules)}::jsonb,${userId}) on conflict do nothing returning version`;
        if (!saved) throw exchangeError(409, "Версия пакета уже существует");
        await tx`insert into on_level_caps (code,appendix_row,short_name,standard_minutes,minimal_minutes,pack_version)
          select code,appendix_row,short_name,standard_minutes,minimal_minutes,${pack.version} from on_level_caps where pack_version=${seed.version}`;
        await logDecision(tx, actor, "on", pack.version, "level-pack-upload", "Загружена версия правил уровня ЗИ");
        return saved;
      });
    }
    case "verify-pack": {
      if (!approve) denied();
      const version = validated(() => textField(row.version, 80, "Версия", true));
      return sql.transaction(async tx => {
        const [saved] = await tx`update on_level_rulepacks set verified_by = ${userId},verified_at = now()
          where version = ${version} and verified_at is null and created_by <> ${userId} returning version`;
        if (!saved) throw exchangeError(409, "Версия недоступна для независимой проверки");
        await logDecision(tx, actor, "on", version, "level-pack-verify", "Подтверждена версия правил уровня ЗИ");
        return saved;
      });
    }
    case "calendar": {
      if (!admin) denied();
      const cal = validated(() => validateCalendar(row.calendar));
      return sql.transaction(async tx => {
        const [saved] = await tx`insert into on_level_calendars (version,year,working_days,source,created_by)
          values (${cal.version},${cal.year},${cal.workingDays}::date[],${cal.source},${userId}) on conflict do nothing returning version`;
        if (!saved) throw exchangeError(409, "Версия календаря уже существует");
        await logDecision(tx, actor, "on", cal.version, "level-calendar", "Загружен производственный календарь", { source: cal.source, year: cal.year });
        return saved;
      });
    }
    case "config": {
      if (!admin) denied();
      if ((row.role !== "eio" && row.role !== "sur_head") || typeof row.allowSelf !== "boolean") throw exchangeError(422, "Проверьте настройки утверждения");
      return sql.transaction(async tx => {
        await tx`update on_level_config set approver_role = ${row.role},allow_self_approval = ${row.allowSelf} where id`;
        await logDecision(tx, actor, "on", "level-config", "level-config", "Изменены настройки утверждения заключений",
          { before: config, after: { approverRole: row.role, allowSelf: row.allowSelf } });
        return { ok: true };
      });
    }
    default: throw exchangeError(400, "Выберите действие");
  }
}

export async function downloadLevel(userId: string, rawId: unknown, format: unknown) {
  const { sql, owner } = await scope(userId);
  if (owner) throw exchangeError(403, "Для владельца доступны только факты его процессов");
  if (format !== "html" && format !== "docx") throw exchangeError(400, "Выберите формат заключения");
  const level = await getLevel(sql, validated(() => integerId(rawId)));
  if (!["approved", "superseded", "scenario"].includes(level.state)) throw exchangeError(409, "Экспорт доступен для утверждённого заключения или сценария");
  return exportLevel(level, format);
}
