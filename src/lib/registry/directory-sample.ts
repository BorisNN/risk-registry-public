/**
 * Учебный снимок каталога. Тот же вид, что у будущего чтения
 * Active Directory, Keycloak или справочника людей Pyrus:
 * устойчивый ключ, почта, подразделение и группа.
 * Это не подключение и не выдача прав.
 */
export const DIRECTORY_SAMPLE = {
  provider: "file" as const,
  people: [
    { id: "EMP-ORL", externalKey: "person:orlova", name: "Орлова Мария Сергеевна", email: "orlova@riskbase.test", title: "Руководитель казначейства", unitName: "Казначейство", unitExternalKey: "ou:treasury", managerExternalKey: "", active: true },
    { id: "EMP-SOK", externalKey: "person:sokolov", name: "Соколов Илья Петрович", email: "sokolov@riskbase.test", title: "Главный бухгалтер", unitName: "Бухгалтерия", unitExternalKey: "ou:accounting", managerExternalKey: "", active: true },
    { id: "EMP-VOL", externalKey: "person:volkov", name: "Волков Павел Андреевич", email: "volkov@riskbase.test", title: "Руководитель сопровождения", unitName: "Отдел сопровождения ИС", unitExternalKey: "ou:it-ops", managerExternalKey: "", active: true },
    { id: "EMP-KUZ", externalKey: "person:kuznetsova", name: "Кузнецова Елена Викторовна", email: "kuznetsova@riskbase.test", title: "Руководитель ИБ", unitName: "Служба информационной безопасности", unitExternalKey: "ou:infosec", managerExternalKey: "", active: true },
    { id: "EMP-BEL", externalKey: "person:belov", name: "Белов Андрей Николаевич", email: "a.belov@example.test", title: "Сотрудник СУР", unitName: "Управление рисками", unitExternalKey: "ou:sur", managerExternalKey: "", active: true },
    { id: "EMP-SMI", externalKey: "person:smirnov", name: "Смирнов Кирилл Олегович", email: "", title: "Специалист казначейства", unitName: "Казначейство", unitExternalKey: "ou:treasury", managerExternalKey: "person:orlova", active: true },
    { id: "EMP-LEB", externalKey: "person:lebedeva", name: "Лебедева Анна Игоревна", email: "a.lebedeva@example.test", title: "Специалист казначейства", unitName: "Казначейство", unitExternalKey: "ou:treasury", managerExternalKey: "person:orlova", active: false },
    { id: "EMP-IVP", externalKey: "person:ivanov-pay", name: "Иванов Иван Петрович", email: "i.ivanov.pay@example.test", title: "Специалист казначейства", unitName: "Казначейство", unitExternalKey: "ou:treasury", managerExternalKey: "person:orlova", active: true },
    { id: "EMP-IVI", externalKey: "person:ivanov-it", name: "Иванов Иван Петрович", email: "i.ivanov.it@example.test", title: "Специалист сопровождения", unitName: "Отдел сопровождения ИС", unitExternalKey: "ou:it-ops", managerExternalKey: "person:volkov", active: true },
  ],
  groups: [
    { key: "grp:process-owners", label: "Владельцы процессов", memberKeys: ["person:orlova", "person:volkov", "person:kuznetsova"] },
    { key: "grp:sur", label: "Служба управления рисками", memberKeys: ["person:belov"] },
  ],
  mappings: [
    { id: "RM-OWN", sourceKind: "group" as const, sourceKey: "grp:process-owners", sourceLabel: "Владельцы процессов", profile: "owner" },
    { id: "RM-SUR", sourceKind: "group" as const, sourceKey: "grp:sur", sourceLabel: "Служба управления рисками", profile: "sur" },
  ],
};
