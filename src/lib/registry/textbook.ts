import type { Sql } from "@/lib/db";
import { DIRECTORY_SAMPLE } from "@/lib/registry/directory-sample";

type Actor = { id: string; label: string };

/** Таблицы реестра. Учётные записи, роли, каталог мер и коды технологических процессов не входят. */
const REGISTRY_TABLES = [
  "assess_work_rows", "assess_results", "assess_rows", "assess_history", "assess_tasks", "assess_registries", "assess_periods", "assess_campaigns",
  "stress_findings", "stress_protocols", "stress_runs", "continuity_plans", "report_packs", "stress_scenarios",
  "control_reviews", "reassessments", "acceptance_acts", "acceptances", "transfers", "incident_links", "incidents",
  "audit_plan_items", "audit_plans", "recommendations", "decision_log", "framework_tag_batches", "work_drafts", "ai_uses",
  "continuity_impact_tasks", "continuity_consolidations",
  "expert_request_events", "expert_requests",
  "route_events", "route_participants", "route_cases",
  "acceptance_review_signals", "acceptance_signers", "acceptance_document_links",
  "acceptance_review_tasks", "acceptance_document_events", "acceptance_document_risks", "acceptance_documents",
  "control_it_links", "control_process_links", "control_links", "kri_links", "risk_links", "it_links", "os_links", "process_members", "process_units",
  "assessments", "subprocesses", "process_tech_codes", "process_dependencies", "processes", "risks", "controls", "kris", "it_systems", "outsource", "pyrus_links",
  "public_endpoints", "cloud_solutions", "tech_process_profiles", "on_thresholds", "on_level_determinations", "appetite_plan_signals", "risk_appetite_versions",
  "contracts", "counterparties", "unit_links",
];

async function wipeForTextbook(sql: Sql) {
  for (const table of REGISTRY_TABLES) await sql.query(`delete from ${table}`);
  await sql`delete from audit_events`;
  await sql`delete from directory_group_members`;
  await sql`delete from acting_assignments`;
  await sql`update employees set manager_employee_id = null`;
  await sql`delete from employees`;
  await sql`delete from org_links`;
  await sql`delete from dictionaries`;
  await sql`
    insert into dictionaries (kind, value)
    select kind, canonical from dict_aliases
    on conflict (kind, value) do nothing
  `;
}

async function dict(sql: Sql, kind: string, value: string) {
  const v = value.trim();
  if (!v) return;
  await sql`insert into dictionaries (kind, value) values (${kind}, ${v}) on conflict (kind, value) do nothing`;
}

/**
 * Удаляет справочники и данные реестра и записывает один учебный контур.
 * Учётные записи, роли и нормативные каталоги не меняются.
 */
export async function loadTextbook(sql: Sql, actor: Actor): Promise<{ added: number }> {
  await wipeForTextbook(sql);
  const label = "Учебный набор";
  let added = 0;

  const people = DIRECTORY_SAMPLE.people;
  const byKey = new Map(people.map((person) => [person.externalKey, person]));

  for (const person of people) {
    const manager = person.managerExternalKey ? byKey.get(person.managerExternalKey) : undefined;
    await sql`
      insert into employees (
        id, name, unit, email, title, active, provider, external_key, unit_key, manager_employee_id, source, synced_at
      ) values (
        ${person.id}, ${person.name}, ${person.unitName}, ${person.email}, ${person.title}, ${person.active}, 'file',
        ${person.externalKey}, ${person.unitExternalKey}, ${manager?.id ?? null}, 'directory', now()
      )
    `;
    await dict(sql, "employee", person.name);
    await dict(sql, "unit", person.unitName);
    await sql`insert into org_links (employee, unit) values (${person.name}, ${person.unitName}) on conflict do nothing`;
    added += 1;
  }

  for (const group of DIRECTORY_SAMPLE.groups) {
    await sql`
      insert into directory_groups (key, label, provider) values (${group.key}, ${group.label}, 'file')
      on conflict (key) do update set label = ${group.label}, provider = 'file'
    `;
    for (const key of group.memberKeys) {
      const member = byKey.get(key);
      if (!member) continue;
      await sql`
        insert into directory_group_members (group_key, employee_id) values (${group.key}, ${member.id})
        on conflict do nothing
      `;
    }
  }
  for (const mapping of DIRECTORY_SAMPLE.mappings) {
    await sql`
      insert into role_mappings (id, source_kind, source_key, source_label, profile, status, note)
      values (${mapping.id}, ${mapping.sourceKind}, ${mapping.sourceKey}, ${mapping.sourceLabel}, ${mapping.profile}, 'proposed',
              'Учебное предложение. Право не выдано: учётная запись появится из входа, а не из каталога.')
      on conflict (id) do nothing
    `;
  }
  await sql`
    insert into directory_runs (id, status, source, message, created_n, actor_label)
    values (
      'DIR-SAMPLE', 'applied', 'file',
      'Учебный снимок каталога. Это не чтение Active Directory, Keycloak или справочника Pyrus.',
      ${people.length}, ${label}
    )
    on conflict (id) do update set message = excluded.message, created_n = excluded.created_n, created_at = now()
  `;

  const directions = ["Финансы", "Информационные технологии", "Управление рисками"];
  for (const value of directions) await dict(sql, "direction", value);
  for (const value of ["Высокий", "Средний", "Низкий", "Не оценено"]) await dict(sql, "level", value);
  for (const value of ["Черновик", "На оценке", "Принят", "Закрыт"]) await dict(sql, "status", value);
  for (const value of ["Да", "Нет"]) await dict(sql, "pd", value);
  for (const value of ["Не связан", "Доступ к ИС и реестр пользователей", "Выпуск ЦФА в ИС"]) await dict(sql, "tp", value);
  for (const value of ["Операционный", "Регуляторный (комплаенс-риск)"]) await dict(sql, "risk_type", value);
  await dict(sql, "risk_subtype", "Операционный|Операционный риск платёжной системы");
  await dict(sql, "risk_subtype", "Операционный|Риск информационной безопасности");
  await dict(sql, "risk_subtype", "Регуляторный (комплаенс-риск)|Нарушение порядка выпуска ЦФА");
  for (const value of ["Предупреждающий", "Выявляющий", "Корректирующий"]) await dict(sql, "control_type", value);
  for (const value of ["Ручной", "Автоматизированный"]) await dict(sql, "kri_type", value);
  for (const value of ["При каждом действии", "Ежедневно", "Ежеквартально", "По заявкам"]) await dict(sql, "frequency", value);

  async function process(
    id: string,
    name: string,
    ownerId: string,
    direction: string,
    unit: string,
    description: string,
    isPd = "Нет",
    isTp = "Не связан",
  ) {
    const owner = people.find((item) => item.id === ownerId)!;
    await sql`
      insert into processes (
        id, name, description, owner, owner_employee_id, direction, primary_unit, is_pd, is_tp, comment,
        author_label, created_by, updated_by
      ) values (
        ${id}, ${name}, ${description}, ${owner.name}, ${owner.id}, ${direction}, ${unit}, ${isPd}, ${isTp}, 'Учебный пример',
        ${label}, ${actor.id}, ${actor.id}
      )
    `;
    await sql`insert into process_units (unit_name, process_id) values (${unit}, ${id}) on conflict do nothing`;
    added += 1;
  }

  async function sub(id: string, parent: string, name: string, ownerId: string, parentSub = "", description = "") {
    const owner = people.find((item) => item.id === ownerId)!;
    await sql`
      insert into subprocesses (
        id, parent_id, parent_sub_id, name, description, owner, owner_employee_id, is_pd, is_tp, comment,
        author_label, created_by, updated_by
      ) values (
        ${id}, ${parent}, ${parentSub}, ${name}, ${description}, ${owner.name}, ${owner.id}, 'Нет', 'Не связан', '',
        ${label}, ${actor.id}, ${actor.id}
      )
    `;
    added += 1;
  }

  await process("PR-PAY", "Исполнение исходящих платежей", "EMP-ORL", "Финансы", "Казначейство", "Исходящие платежи юридического лица в клиент-банке.");
  await sub("SPR-PAY-1", "PR-PAY", "Подготовка платежа", "EMP-ORL", "", "Платёж создают по основанию и карточке контрагента.");
  await sub("SPR-PAY-2", "PR-PAY", "Подтверждение платежа", "EMP-ORL", "SPR-PAY-1", "Второе лицо сверяет получателя, счёт, сумму и назначение до отправки.");
  await process("PR-CFA", "Выпуск цифровых финансовых активов", "EMP-VOL", "Информационные технологии", "Отдел сопровождения ИС", "Приём заявки и внесение записи о выпуске в информационной системе оператора.", "Да", "Выпуск ЦФА в ИС");
  await sub("SPR-CFA-1", "PR-CFA", "Приём заявки на выпуск", "EMP-VOL", "", "Заявку принимают вместе с решением о выпуске и сведениями о выпускающем.");
  await sub("SPR-CFA-2", "PR-CFA", "Внесение записи оператором", "EMP-VOL", "SPR-CFA-1", "Оператор вносит запись только после проверки полноты оснований.");
  await process("PR-ACC", "Управление доступом к информационным системам", "EMP-KUZ", "Информационные технологии", "Служба информационной безопасности", "Заявка, согласование владельцем и отзыв прав после смены роли.", "Да", "Доступ к ИС и реестр пользователей");
  await sub("SPR-ACC-1", "PR-ACC", "Выдача и отзыв прав", "EMP-KUZ", "", "Права выдают по заявке и снимают при увольнении или смене роли.");

  async function system(id: string, name: string, ownerId: string, processId: string, subprocessId: string, description: string, isPd = "Нет") {
    const owner = people.find((item) => item.id === ownerId)!;
    await sql`
      insert into it_systems (id, name, description, owner, is_pd, is_tp, comment, author_label, created_by, updated_by)
      values (${id}, ${name}, ${description}, ${owner.name}, ${isPd}, 'Не связан', 'Учебный пример', ${label}, ${actor.id}, ${actor.id})
    `;
    await sql`
      insert into it_links (it_id, process_id, subprocess_id, created_by)
      values (${id}, ${processId}, ${subprocessId}, ${actor.id})
    `;
    added += 1;
  }

  await system("IT-BANK", "Клиент-банк", "EMP-ORL", "PR-PAY", "SPR-PAY-2", "Отправка исходящих платежей и выписка.");
  await system("IT-CFA", "Информационная система оператора ЦФА", "EMP-VOL", "PR-CFA", "SPR-CFA-2", "Записи о выпуске и обращении цифровых финансовых активов.", "Да");
  await system("IT-IAM", "Каталог учётных записей", "EMP-KUZ", "PR-ACC", "SPR-ACC-1", "Доменные учётные записи и состав прав.", "Да");

  await sql`
    insert into outsource (id, name, description, owner, is_pd, is_tp, comment, author_label, created_by, updated_by)
    values (
      'OS-PROC', 'Процессинговый центр «Контур»', 'Внешняя обработка части исходящих платежей.',
      'Орлова Мария Сергеевна', 'Нет', 'Не связан', 'Учебный пример', ${label}, ${actor.id}, ${actor.id}
    )
  `;
  await sql`
    insert into os_links (os_id, process_id, subprocess_id, created_by)
    values ('OS-PROC', 'PR-PAY', 'SPR-PAY-1', ${actor.id})
  `;
  added += 1;

  const risks = [
    {
      id: "RS-PAY",
      name: "Ошибочный исходящий платёж",
      owner: "EMP-ORL",
      type: "Операционный › Операционный риск платёжной системы",
      status: "Принят",
      before: "Высокий",
      after: "Средний",
      unit: "Казначейство",
      scope: "Исходящие платежи в клиент-банке.",
      causes: "Устаревшая карточка контрагента или платёж без второго подтверждения.",
      event: "Деньги уходят на неверные реквизиты.",
      consequences: "Прямой ущерб и задержка расчётов с контрагентом.",
      processId: "PR-PAY",
      subId: "SPR-PAY-2",
    },
    {
      id: "RS-CFA",
      name: "Выпуск ЦФА без полного основания",
      owner: "EMP-VOL",
      type: "Регуляторный (комплаенс-риск) › Нарушение порядка выпуска ЦФА",
      status: "На оценке",
      before: "Высокий",
      after: "Высокий",
      unit: "Отдел сопровождения ИС",
      scope: "Записи о выпуске в информационной системе оператора.",
      causes: "Заявку проводят без решения о выпуске или со сведениями, которые не сверили.",
      event: "В системе появляется запись, для которой нет полного комплекта оснований.",
      consequences: "Нарушение порядка учёта и претензия к оператору.",
      processId: "PR-CFA",
      subId: "SPR-CFA-2",
    },
    {
      id: "RS-ACC",
      name: "Избыточные права доступа",
      owner: "EMP-KUZ",
      type: "Операционный › Риск информационной безопасности",
      status: "Принят",
      before: "Средний",
      after: "Низкий",
      unit: "Служба информационной безопасности",
      scope: "Права в клиент-банке, системе оператора и каталоге учётных записей.",
      causes: "Права копят и не пересматривают после смены роли.",
      event: "Сотрудник сохраняет доступ шире текущих обязанностей.",
      consequences: "Несанкционированное действие и раскрытие данных.",
      processId: "PR-ACC",
      subId: "SPR-ACC-1",
    },
  ] as const;

  for (const risk of risks) {
    const owner = people.find((item) => item.id === risk.owner)!;
    await sql`
      insert into risks (
        id, name, description, owner, owner_employee_id, level_before, level_after, comment, risk_type, status, treatment,
        unit, scope, causes, event_text, consequences, source, basis, next_review,
        author_label, created_by, updated_by
      ) values (
        ${risk.id}, ${risk.name}, ${risk.event}, ${owner.name}, ${owner.id}, ${risk.before}, ${risk.after}, 'Учебный пример',
        ${risk.type}, ${risk.status}, 'reduce',
        ${risk.unit}, ${risk.scope}, ${risk.causes}, ${risk.event}, ${risk.consequences}, 'Самооценка процесса', '', '2027-04-01',
        ${label}, ${actor.id}, ${actor.id}
      )
    `;
    await sql`
      insert into risk_links (risk_id, process_id, subprocess_id, created_by)
      values (${risk.id}, ${risk.processId}, ${risk.subId}, ${actor.id})
    `;
    added += 1;
  }

  const controls = [
    {
      id: "CTRL-PAY",
      name: "Независимое подтверждение платежа",
      type: "Предупреждающий",
      frequency: "При каждом действии",
      owner: "EMP-ORL",
      executor: "EMP-SOK",
      reviewer: "Орлова Мария Сергеевна",
      action: "Предупреждающий",
      automation: "Полуавтоматизированный",
      goal: "Не допустить отправку платежа с ошибочными реквизитами или без основания.",
      procedure: "Второй сотрудник сверяет получателя, счёт, сумму и назначение с карточкой контрагента до отправки.",
      coverage: "Все исходящие платежи выше порога, установленного казначейством.",
      trigger: "Платёж переведён на подтверждение в клиент-банке.",
      exception: "Платежи внутри установленных шаблонов и лимита подтверждает один уполномоченный сотрудник.",
      evidence: "Отметка подтверждающего и время отправки в клиент-банке.",
      place: "Журнал клиент-банка",
      deviation: "Платёж возвращают составителю и не отправляют.",
      impl: "Внедрён",
      sur: "Результативный",
      audit: "Частично результативный",
      source: "Клиент-банк",
      risk: "RS-PAY",
      it: "IT-BANK",
    },
    {
      id: "CTRL-CFA",
      name: "Проверка оснований выпуска",
      type: "Предупреждающий",
      frequency: "По заявкам",
      owner: "EMP-VOL",
      executor: "EMP-VOL",
      reviewer: "Белов Андрей Николаевич",
      action: "Предупреждающий",
      automation: "Ручной",
      goal: "Не внести запись о выпуске без полного комплекта оснований.",
      procedure: "До записи сверяют решение о выпуске, сведения о выпускающем и параметры выпуска.",
      coverage: "Каждая заявка на выпуск.",
      trigger: "Заявка поступила в информационную систему оператора.",
      exception: "Нет.",
      evidence: "Лист проверки оснований, приложенный к заявке.",
      place: "Карточка заявки в информационной системе оператора",
      deviation: "Запись не вносят и возвращают заявку инициатору.",
      impl: "Внедряется",
      sur: "Частично результативный",
      audit: "",
      source: "Информационная система оператора ЦФА",
      risk: "RS-CFA",
      it: "IT-CFA",
    },
    {
      id: "CTRL-ACC",
      name: "Ежеквартальная ревизия прав",
      type: "Выявляющий",
      frequency: "Ежеквартально",
      owner: "EMP-KUZ",
      executor: "EMP-KUZ",
      reviewer: "Белов Андрей Николаевич",
      action: "Выявляющий",
      automation: "Полуавтоматизированный",
      goal: "Снять права, которые шире текущей роли.",
      procedure: "Владельцы систем подтверждают или снимают права по списку раз в квартал.",
      coverage: "Учётные записи клиент-банка, системы оператора и каталога.",
      trigger: "Наступление квартальной даты ревизии.",
      exception: "Технические учётные записи ревизует руководитель ИТ отдельно.",
      evidence: "Подписанный протокол ревизии.",
      place: "Папка ревизий службы информационной безопасности",
      deviation: "Лишние права снимают до закрытия протокола.",
      impl: "Внедрён",
      sur: "Результативный",
      audit: "Результативный",
      source: "Каталог учётных записей",
      risk: "RS-ACC",
      it: "IT-IAM",
    },
  ] as const;

  for (const control of controls) {
    const owner = people.find((item) => item.id === control.owner)!;
    const executor = people.find((item) => item.id === control.executor)!;
    await sql`
      insert into controls (
        id, name, description, frequency, executor, executor_employee_id, source, comment, control_type,
        goal, procedure_text, coverage, owner, owner_employee_id, reviewer, automation, action_kind, trigger_text,
        exception_rule, evidence, evidence_place, deviation_action, impl_status, basis,
        sur_result, audit_result, author_label, created_by, updated_by
      ) values (
        ${control.id}, ${control.name}, ${control.goal}, ${control.frequency}, ${executor.name}, ${executor.id}, ${control.source}, 'Учебный пример', ${control.type},
        ${control.goal}, ${control.procedure}, ${control.coverage}, ${owner.name}, ${owner.id}, ${control.reviewer}, ${control.automation}, ${control.action}, ${control.trigger},
        ${control.exception}, ${control.evidence}, ${control.place}, ${control.deviation}, ${control.impl}, 'Учебное положение о внутреннем контроле',
        ${control.sur}, ${control.audit}, ${label}, ${actor.id}, ${actor.id}
      )
    `;
    await sql`
      insert into control_links (control_id, risk_id, created_by) values (${control.id}, ${control.risk}, ${actor.id})
    `;
    await sql`
      insert into control_it_links (control_id, it_id, created_by) values (${control.id}, ${control.it}, ${actor.id})
    `;
    added += 1;
  }

  const kris = [
    {
      id: "KRI-PAY",
      name: "Доля платежей с расхождениями сверки",
      metric: "% платежей дня",
      frequency: "Ежедневно",
      owner: "EMP-SOK",
      indicators: "Сигнал 1%. Контроль 3%.",
      risk: "RS-PAY",
    },
    {
      id: "KRI-ACC",
      name: "Учётные записи без входа более 90 дней",
      metric: "штук",
      frequency: "Ежеквартально",
      owner: "EMP-KUZ",
      indicators: "Сигнал 5. Контроль 15.",
      risk: "RS-ACC",
    },
  ] as const;

  for (const kri of kris) {
    const owner = people.find((item) => item.id === kri.owner)!;
    await sql`
      insert into kris (
        id, name, metric, frequency, owner, owner_employee_id, source, indicators, comment, kri_type,
        author_label, created_by, updated_by
      ) values (
        ${kri.id}, ${kri.name}, ${kri.metric}, ${kri.frequency}, ${owner.name}, ${owner.id}, 'Учебный расчёт', ${kri.indicators}, 'Учебный пример', 'Ручной',
        ${label}, ${actor.id}, ${actor.id}
      )
    `;
    await sql`insert into kri_links (kri_id, risk_id, created_by) values (${kri.id}, ${kri.risk}, ${actor.id})`;
    added += 1;
  }

  await sql`
    insert into incidents (id, name, happened_on, description, risk_id, impact, status, unit, author_label, created_by, updated_by)
    values (
      'INC-PAY', 'Платёж на устаревшие реквизиты', '2026-09-12',
      'Платёж ушёл на счёт из старой карточки. Деньги вернули на следующий день.',
      'RS-PAY', 'Средний', 'Открыт', 'Казначейство', ${label}, ${actor.id}, ${actor.id}
    )
  `;
  await sql`
    insert into ai_uses (id, name, goal, process_id, author_label, created_by, updated_by)
    values (
      'AI-PAY', 'Черновик назначения платежа',
      'Сформулировать назначение по договору. Человек проверяет текст до отправки.',
      'PR-PAY', ${label}, ${actor.id}, ${actor.id}
    )
  `;
  added += 2;

  await sql`
    insert into org_units (id, name)
    select 'OU-' || substr(md5(lower(btrim(name))), 1, 12), btrim(name)
    from (
      select primary_unit as name from processes where btrim(primary_unit) <> ''
      union
      select unit_name from process_units where btrim(unit_name) <> ''
      union
      select unit from employees where btrim(unit) <> ''
    ) names
    on conflict (name) do nothing
  `;
  await sql`
    update employees e set unit_id = u.id
    from org_units u
    where btrim(e.unit) <> '' and lower(u.name) = lower(btrim(e.unit))
      and e.unit_id is distinct from u.id
  `;
  await sql`
    insert into unit_links (unit_id, kind, target_id, relation, created_by)
    select u.id, 'process', p.id, 'primary', ${actor.id}
    from processes p
    join org_units u on lower(u.name) = lower(btrim(p.primary_unit))
    where btrim(p.primary_unit) <> ''
    on conflict (unit_id, kind, target_id) do nothing
  `;
  await sql`
    insert into unit_links (unit_id, kind, target_id, relation, created_by)
    select u.id, 'process', pu.process_id, 'member', ${actor.id}
    from process_units pu
    join org_units u on lower(u.name) = lower(btrim(pu.unit_name))
    on conflict (unit_id, kind, target_id) do nothing
  `;

  await sql`
    delete from org_units u
    where not exists (select 1 from employees e where e.unit_id = u.id)
      and not exists (select 1 from unit_links l where l.unit_id = u.id)
      and not exists (select 1 from assess_registries r where r.unit_id = u.id)
      and not exists (select 1 from assess_tasks t where t.unit_id = u.id)
  `;

  await sql`
    insert into audit_events (entity, entity_id, action, summary, actor_id, actor_label)
    values ('seed', 'textbook', 'replace', 'Справочники заменены учебным снимком каталога. Это не чтение внешнего справочника.', ${actor.id}, ${actor.label || label})
  `;
  return { added };
}
