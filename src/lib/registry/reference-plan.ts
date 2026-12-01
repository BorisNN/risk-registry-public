import { REFERENCE_GROUPS, type ReferenceInput, type ReferenceRow } from "./reference.ts";

export type ReferenceChange = { before?: ReferenceRow; after: ReferenceRow; line: string };

export function planReferences(current: ReferenceRow[], input: ReferenceInput[], allowLocalEmployees = true) {
  const ids = new Map(current.map(row => [row.id, row]));
  const reserved = new Set(current.map(dictionaryKey));
  const rowKeys = new Map<string, string>();
  const seen = new Set<string>();
  const errors: string[] = [];
  const changes: ReferenceChange[] = [];
  let unchanged = 0;
  const staged = input.map((row, index) => ({ row, line: row.line || `Строка ${index + 1}`, id: row.id || `new:${index}` }));
  for (const { row, line, id } of staged) {
    if (!row.key) continue;
    if (row.id || ids.has(row.key) || rowKeys.has(row.key)) errors.push(`${line} · Ключ строки · Укажите уникальный ключ только для новой записи.`);
    else rowKeys.set(row.key, id);
  }
  const parents = ["risk_type", "unit"];
  const ordered = [...staged.filter(item => parents.includes(item.row.kind)), ...staged.filter(item => !parents.includes(item.row.kind))];
  for (const { row, line, id } of ordered) {
    const before = row.id ? ids.get(row.id) : undefined;
    const fail = (column: string, cause: string) => errors.push(`${line} · ${column} · ${cause}`);
    if (!REFERENCE_GROUPS.some(group => group.kind === row.kind)) {
      fail("Справочник", "Выберите поддерживаемый справочник.");
      continue;
    }
    if (row.id && (!before || before.kind !== row.kind || seen.has(id))) {
      fail("ID", "Используйте существующий ID этого справочника один раз или оставьте поле пустым для новой записи.");
      continue;
    }
    seen.add(id);
    if (before && before.version !== row.version) {
      fail("Версия", "Запись изменилась. Выгрузите свежую версию или перезагрузите таблицу.");
      continue;
    }
    const name = (row.name ?? before?.name ?? "").trim();
    const parent = ["risk_subtype", "employee"].includes(row.kind) ? (rowKeys.get(row.parent ?? "") ?? row.parent ?? before?.parent ?? "") : "";
    const supplied = row.employee;
    const data = before?.employee ?? { email: "", title: "", unitName: "", provider: "local", externalId: "", state: "local", available: true };
    const employee = row.kind === "employee" ? {
      ...data, email: supplied?.email ?? data.email, title: supplied?.title ?? data.title,
    } : undefined;
    if (employee) {
      if (!before && !allowLocalEmployees) {
        fail("Источник", "В централизованном режиме сотрудников создаёт источник.");
        continue;
      }
      if (supplied && (["provider", "externalId", "state"] as const).some(key => supplied[key] !== undefined && supplied[key] !== data[key])) {
        fail("Источник", "Внешнюю идентичность и состояние изменяет источник.");
        continue;
      }
      if (data.provider !== "local" && (employee.email !== data.email || employee.title !== data.title || name !== before?.name)) {
        fail("ФИО, Почта или Должность", "Поля управляются источником. Верните выгруженные значения.");
        continue;
      }
      if (name !== before?.name && name.length > 200 || employee.email !== data.email && (employee.email.length > 200 || (employee.email && !/^[^\s@]+@[^\s@]+$/.test(employee.email))) || employee.title !== data.title && employee.title.length > 200) {
        fail("ФИО, Почта или Должность", "Проверьте адрес почты и длину полей (до 200 символов).");
        continue;
      }
      if (parent && parent !== before?.parent && (ids.get(parent)?.kind !== "unit" || !ids.get(parent)?.active || (ids.get(parent)?.name.length ?? 0) > 200)) {
        fail("ID подразделения", "Выберите действующее подразделение или укажите ключ новой строки подразделения.");
        continue;
      }
    }
    const after: ReferenceRow = {
      id, kind: row.kind, name, parent, active: row.active ?? before?.active ?? true,
      ...(employee ? { employee } : {}),
      version: before?.version ?? 0, changedAt: before?.changedAt ?? "", changedBy: before?.changedBy ?? null,
    };
    if (before && name === before.name && parent === before.parent && after.active === before.active && employee?.email === before.employee?.email && employee?.title === before.employee?.title) {
      unchanged += 1;
      continue;
    }
    if (!name || name.length > 300 || (["risk_type", "risk_subtype"].includes(row.kind) && /[|;›]/.test(name))) {
      fail("Наименование", "Укажите непустое допустимое наименование длиной до 300 символов.");
      continue;
    }
    if (row.kind === "risk_subtype") {
      const parentRow = ids.get(parent);
      if (parentRow?.kind !== "risk_type" || (!parentRow.active && parent !== before?.parent)) {
        fail("ID типа риска", "Выберите существующий активный тип или укажите ключ нового типа из этой книги.");
        continue;
      }
      if (parentRow.name.length + name.length >= 300) {
        fail("Наименование", "Сократите тип и подтип до 300 символов в сумме с разделителем.");
        continue;
      }
    }
    const key = dictionaryKey(after);
    if (key !== (before && dictionaryKey(before)) && reserved.has(key)) {
      fail("Наименование", "Возможный дубль. Укажите другое имя или используйте ID существующей записи.");
      continue;
    }
    reserved.add(key);
    ids.set(id, after);
    changes.push({ before, after, line });
  }
  return { changes, unchanged, errors };
}

function dictionaryKey(row: ReferenceRow) {
  return JSON.stringify([row.kind, row.parent, row.name.toLowerCase()]);
}
