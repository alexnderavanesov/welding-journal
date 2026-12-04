# Покрытие браузерного инвентаря · 02.12.2026

119 строк относятся к экранам и действиям, ещё шесть — к общим свойствам истории. Колонка большой базы указывает конкретный проверенный маршрут либо действие. Несколько операций могут входить в одну строку исходного плана. Открытие окна подтверждает отображение содержимого. Запись, отмена, проверка конфликтов и браузерная история отмечаются по отдельным сценариям. [Исходный инвентарь](browser-navigation-inventory-2026-11-27.md)

[Основные экраны](../outputs/systemic-audit-2026-12-02/chrome-comparison/final-core.json) содержат итоговое локальное сравнение Chrome. [Совместная работа](../outputs/systemic-audit-2026-12-02/mixed-operators/matched-candidate-observations.json) содержит результаты операторов с импортом и без него. [Вложенные окна](../outputs/systemic-audit-2026-12-02/business/nested-navigation.json) относятся к отдельному функциональному клону кандидата. [Действия оператора](systemic-browser-comparison-2026-12-02.md) относятся к расширенному профилю. Машиночитаемая [привязка сценариев](../outputs/systemic-audit-2026-12-02/business/navigation-inventory.json) содержит названия прошедших проверок и их сборку.

На обычной базе указан файл браузерного сценария. Для пометки версии или «02.12» проверяется, что соответствующий пользовательский тест прошёл и обращается к этому действию или экрану. Пометка «код» означает, что подтверждённый результат 02.12 для указанного файла в этом срезе отсутствует. Пустая ячейка большого профиля означает отсутствие индивидуальной привязки результата к этому фрагменту.

Для 119 из 119 строк получен отдельный пользовательский результат на большом фоне.
На большом фоне также подтверждены 6 из 6 общих условий истории. В строке 88 сборка `v10` сохранила два заключения ПВК и в Chrome показала их даты и исходные стыки в составе документов. [Итоговые результаты ЛНК](../outputs/systemic-audit-2026-12-02/business/pvk-save-timing.json)
На сборке `v12` отдельный проход Chrome подтвердил фильтр, сортировку, положение, фактический состав двух заявок и возврат из окна состава. В таблице и протоколе сохранены номера сборок ранее проведённых рабочих операций. [Окончательный маршрут реестра](../outputs/systemic-audit-2026-12-02/business/document-composition-reload-large.json)
Чистые роли сметчика и двух специалистов дополнительно прошли свои штатные операции на большой базе с рабочим набором прав. [Права, документы и выгрузка](../outputs/systemic-audit-2026-12-02/business/restricted-operators-large.json)
В истории ПСТО три выпуска проверены из одного начального состояния. Перед открытием оператор увидел одинаковые общий счётчик и первую страницу. [Оба цикла и первоначальная выборка](../outputs/systemic-audit-2026-12-02/business/psto-history-matched-aligned.json)
В Chrome на обычной базе сборки v12 другой сотрудник сохранил стык, изменил назначение и удалил один из 100 чек-листов. При возврате все пять разделов показали обновлённый результат. [Протокол возвратов после действий коллеги](../outputs/systemic-audit-2026-12-02/business/return-after-peer-save.json)
Пять возвратов после записи другим оператором дополнительно подтверждены на `v13` в Chrome на обычной базе. В реестре чек-листов осталось 99 документов из 100. На отдельной большой базе в `v13` подтверждены состав и промежуточная недоступность удаления заявки ЛНК. [Проверка 500 010 стыков](../outputs/systemic-audit-2026-12-02/chrome-comparison/release13-request-guard.json)
В обоих проходах Chrome открыл все 27 рабочих адресов. На каждом подтверждены кадр с результатом и пересечение с реальной транзакцией записи другого оператора. На 26 адресах в каждом проходе чтение также пересекалось с интервалом между изменением строки и фиксацией транзакции. [Без импорта, v9](../outputs/systemic-audit-2026-12-02/mixed-operators/v9-reads-timings.json) · [С импортом, v10](../outputs/systemic-audit-2026-12-02/mixed-operators/v10-import-reads-timings.json)

Метки `v12` опираются на поштучно сохранённую серию из 424 файлов. На итоговой v13 эти же 424 файла прошли обычную проверку. После перезагрузки хоста сохранились общие счётчики. В таблице отдельная отметка v13 относится к действию с собственным сохранённым протоколом. [Итоги обычной матрицы v13](../outputs/systemic-audit-2026-12-02/precommit/browser-precommit-resume-summary.json)

## Настройки

| № | Экран или действие | 500 000 стыков | Отдельный сценарий |
|---:|---|---|---|
| 1 | Документы | Основные экраны | [settings-drafts](../e2e/tests/settings-drafts.spec.ts) · v12 |
| 2 | Заявки и заключения | Вложенные окна / Действия оператора | [stage-naming-precommit](../e2e/tests/stage-naming-precommit.spec.ts) · v12 |
| 3 | Данные | Совместная работа / Действия оператора | [data-settings](../e2e/tests/data-settings.spec.ts) · v12 |
| 4 | Системные индексы | Действия оператора | [settings-drafts](../e2e/tests/settings-drafts.spec.ts) · v12 |
| 5 | Правила и проверки | Вложенные окна / Действия оператора | [settings-drafts](../e2e/tests/settings-drafts.spec.ts) · v12 |
| 6 | Расчет дюймов | Вложенные окна / Действия оператора | [settings-drafts](../e2e/tests/settings-drafts.spec.ts) · v12 |
| 7 | Процессы контроля | Вложенные окна / Действия оператора | [control-process-settings](../e2e/tests/control-process-settings.spec.ts) · v12 |
| 8 | Документы → группа и шаблон | Вложенные окна | [template-control-stage](../e2e/tests/template-control-stage.spec.ts) · v12 |
| 9 | Настройки шаблонов → Общие | Вложенные окна | [settings-drafts](../e2e/tests/settings-drafts.spec.ts) · v12 · только другие действия / [line-welding-journals](../e2e/tests/line-welding-journals.spec.ts) · v13 |
| 10 | Настройки шаблонов → Пользовательские | Вложенные окна | [custom-documents](../e2e/tests/custom-documents.spec.ts) · v12 |
| 11 | Настройки шаблонов → Системные | Вложенные окна | [template-control-stage](../e2e/tests/template-control-stage.spec.ts) · v12 |
| 12 | Конструктор конкретного шаблона | Вложенные окна | [template-control-stage](../e2e/tests/template-control-stage.spec.ts) · v12 |
| 13 | Заявки и заключения → вид и этап | Вложенные окна | [stage-naming-precommit](../e2e/tests/stage-naming-precommit.spec.ts) · v12 |
| 14 | Правила и проверки → Системные правила | Вложенные окна / Действия оператора | [settings-drafts](../e2e/tests/settings-drafts.spec.ts) · v12 · только другие действия / [rule-reclassification](../e2e/tests/rule-reclassification.spec.ts) · v12 |
| 15 | Правила и проверки → Защиты ввода | Вложенные окна | [settings-drafts](../e2e/tests/settings-drafts.spec.ts) · v12 |
| 16 | Правила и проверки → Задачи диспетчера | Вложенные окна | [settings-drafts](../e2e/tests/settings-drafts.spec.ts) · v12 |
| 17 | Правила и проверки → Предупреждения | Вложенные окна | [accepted-warnings-settings](../e2e/tests/accepted-warnings-settings.spec.ts) · v12 · только другие действия / [assignment-warnings](../e2e/tests/assignment-warnings.spec.ts) · v12 |
| 18 | Правила и проверки → Принятые исключения | Вложенные окна | [accepted-warnings-settings](../e2e/tests/accepted-warnings-settings.spec.ts) · v12 |
| 19 | Правила и проверки → Параметры | Вложенные окна | [settings-drafts](../e2e/tests/settings-drafts.spec.ts) · v12 · только другие действия / [rule-reclassification](../e2e/tests/rule-reclassification.spec.ts) · v12 |
| 20 | Переход непосредственно к правилу | Вложенные окна | [rule-reclassification](../e2e/tests/rule-reclassification.spec.ts) · v12 / [workspace-registry-navigation](../e2e/tests/workspace-registry-navigation.spec.ts) · v12 · только другие действия |
| 21 | Справочные таблицы WDI и РК | Вложенные окна | [application-dialog-smoothness-audit](../e2e/tests/application-dialog-smoothness-audit.spec.ts) · v12 · только другие действия / [control-process-settings](../e2e/tests/control-process-settings.spec.ts) · v12 |
| 22 | Предпросмотр пересчёта WDI, пересборка, замена шаблона | Вложенные окна | [settings-drafts](../e2e/tests/settings-drafts.spec.ts) · v12 · только другие действия / [template-recovery](../e2e/tests/template-recovery.spec.ts) · v12 / [Отмена пересчёта WDI](../outputs/systemic-audit-2026-12-02/business/wdi-preview-small.json) · v13 |

## Документы

| № | Экран или действие | 500 000 стыков | Отдельный сценарий |
|---:|---|---|---|
| 23 | ЖСР | Основные экраны / Действия оператора | [line-welding-journals](../e2e/tests/line-welding-journals.spec.ts) · v13 |
| 24 | Чек-лист | Совместная работа / Действия оператора | [document-generation-selection](../e2e/tests/document-generation-selection.spec.ts) · v13 |
| 25 | ЗНИ | Действия оператора | [document-generation-selection](../e2e/tests/document-generation-selection.spec.ts) · v12 · только другие действия / [manual-document-current-cycle](../e2e/tests/manual-document-current-cycle.spec.ts) · v12 |
| 26 | Персонал | Действия оператора | [custom-documents](../e2e/tests/custom-documents.spec.ts) · v12 |
| 27 | Заявка Ремонт | Действия оператора | [custom-documents](../e2e/tests/custom-documents.spec.ts) · v12 |
| 28 | Заявка ЛНК | Совместная работа / Вложенные окна / Действия оператора | [lnk-registry-scope](../e2e/tests/lnk-registry-scope.spec.ts) · v12 · только другие действия / [document-joint-composition](../e2e/tests/document-joint-composition.spec.ts) · v12 |
| 29 | Заключения ЛНК | Вложенные окна / Действия оператора | [document-method-column-filter](../e2e/tests/document-method-column-filter.spec.ts) · v13 |
| 30 | Заявка ПСТО | Вложенные окна / Действия оператора | [psto-grid-workflows](../e2e/tests/psto-grid-workflows.spec.ts) · v12 |
| 31 | Заключение ПСТО | Вложенные окна / Действия оператора | [psto-tvmt-lifecycle](../e2e/tests/psto-tvmt-lifecycle.spec.ts) · v12 |
| 32 | Заявка ТВМТ | Вложенные окна / Действия оператора | [psto-tvmt-lifecycle](../e2e/tests/psto-tvmt-lifecycle.spec.ts) · v12 |
| 33 | Заключение ТВМТ | Вложенные окна / Действия оператора | [psto-tvmt-lifecycle](../e2e/tests/psto-tvmt-lifecycle.spec.ts) · v12 |
| 34 | Послойный ВИК | Действия оператора | [layered-control-documents](../e2e/tests/layered-control-documents.spec.ts) · v12 |
| 35 | Послойный ПВК | Действия оператора | [layered-control-documents](../e2e/tests/layered-control-documents.spec.ts) · v12 |
| 36 | История | Действия оператора | [generated-history-search](../e2e/tests/generated-history-search.spec.ts) · v13 |
| 37 | Формирование | Действия оператора | [document-generation-selection](../e2e/tests/document-generation-selection.spec.ts) · v13 |
| 38 | Заключения ЛНК → ВИК | Вложенные окна | [document-method-column-filter](../e2e/tests/document-method-column-filter.spec.ts) · v13 / [Вкладки методов и состав](../outputs/systemic-audit-2026-12-02/business/lnk-document-method-tabs.json) · v13 Chrome и WebKit |
| 39 | Заключения ЛНК → РК | Вложенные окна | [document-method-column-filter](../e2e/tests/document-method-column-filter.spec.ts) · v13 / [Вкладки методов и состав](../outputs/systemic-audit-2026-12-02/business/lnk-document-method-tabs.json) · v13 Chrome и WebKit |
| 40 | Заключения ЛНК → УЗК | Вложенные окна | [document-method-column-filter](../e2e/tests/document-method-column-filter.spec.ts) · v12 · только другие действия / [Вкладки методов и состав](../outputs/systemic-audit-2026-12-02/business/lnk-document-method-tabs.json) · v13 Chrome и WebKit |
| 41 | Заключения ЛНК → ПВК | Вложенные окна | [document-method-column-filter](../e2e/tests/document-method-column-filter.spec.ts) · v12 · только другие действия / [Вкладки методов и состав](../outputs/systemic-audit-2026-12-02/business/lnk-document-method-tabs.json) · v13 Chrome и WebKit |
| 42 | Сохранённый документ | Совместная работа / Вложенные окна / Действия оператора | [document-history-preview](../e2e/tests/document-history-preview.spec.ts) · v12 |
| 43 | Просмотр, состав, связи и специалисты документа | Совместная работа / Вложенные окна / Действия оператора | [document-joint-composition](../e2e/tests/document-joint-composition.spec.ts) · v12 / [specialist-results](../e2e/tests/specialist-results.spec.ts) · v12 |
| 44 | Операции над документами | Совместная работа / Действия оператора | [document-operations](../e2e/tests/document-operations.spec.ts) · v12 |

## Программа линий и схемы

| № | Экран или действие | 500 000 стыков | Отдельный сценарий |
|---:|---|---|---|
| 45 | Все линии | Основные экраны / Совместная работа | [line-program-unified](../e2e/tests/line-program-unified.spec.ts) · v12 |
| 46 | 100%-ные линии | Действия оператора | [line-program-unified](../e2e/tests/line-program-unified.spec.ts) · v12 |
| 47 | 100%-ные линии → К назначению | Действия оператора | [line-program-global-filters](../e2e/tests/line-program-global-filters.spec.ts) · v12 |
| 48 | Процентные линии | Действия оператора | [line-program-unified](../e2e/tests/line-program-unified.spec.ts) · v12 |
| 49 | Опоры | Действия оператора | [line-program-unified](../e2e/tests/line-program-unified.spec.ts) · v12 · только другие действия / [t-op-program](../e2e/tests/t-op-program.spec.ts) · v12 |
| 50 | Новая линия | Вложенные окна | [line-program-target-reveal](../e2e/tests/line-program-target-reveal.spec.ts) · v12 |
| 51 | Конкретная линия | Совместная работа / Вложенные окна / Действия оператора | [line-program-ag-grid](../e2e/tests/line-program-ag-grid.spec.ts) · v12 |
| 52 | Расчёт итогов раздела | Совместная работа / Действия оператора | [line-program-section-calculation](../e2e/tests/line-program-section-calculation.spec.ts) · v12 |
| 53 | Детали линии | Совместная работа / Действия оператора | [line-program-assignments-ag-grid](../e2e/tests/line-program-assignments-ag-grid.spec.ts) · v12 / [line-program-stamp-virtualization](../e2e/tests/line-program-stamp-virtualization.spec.ts) · v13 |
| 54 | Сводка по линиям или клеймам | Вложенные окна | [line-program-followup](../e2e/tests/line-program-followup.spec.ts) · v12 |
| 55 | Схема линии → рабочий чертёж | Основные экраны / Совместная работа / Вложенные окна | [line-schemes](../e2e/tests/line-schemes.spec.ts) · v12 |
| 56 | Файлы и архив, конкретная редакция | Вложенные окна | [line-schemes](../e2e/tests/line-schemes.spec.ts) · v12 |
| 57 | Схема → лист и боковая вкладка | Совместная работа / Действия оператора | [line-scheme-dimensions](../e2e/tests/line-scheme-dimensions.spec.ts) · v12 |
| 58 | Схема → загрузка и разметка | Совместная работа | [line-schemes](../e2e/tests/line-schemes.spec.ts) · v12 / [line-scheme-annotations](../e2e/tests/line-scheme-annotations.spec.ts) · v12 |

## Справочники

| № | Экран или действие | 500 000 стыков | Отдельный сценарий |
|---:|---|---|---|
| 59 | Клейма | Основные экраны / Вложенные окна | [welder-permit-editor](../e2e/tests/welder-permit-editor.spec.ts) · v12 |
| 60 | Специалисты | Основные экраны / Совместная работа / Вложенные окна | [specialists](../e2e/tests/specialists.spec.ts) · v12 |
| 61 | Технологические карты | Основные экраны / Совместная работа / Вложенные окна | [technology-cards](../e2e/tests/technology-cards.spec.ts) · v12 |
| 62 | Конкретное клеймо | Действия оператора | [welder-permit-editor](../e2e/tests/welder-permit-editor.spec.ts) · v12 / [suspension-draft](../e2e/tests/suspension-draft.spec.ts) · v13 |
| 63 | Конкретный специалист | Вложенные окна | [specialist-certificates](../e2e/tests/specialist-certificates.spec.ts) · v12 |
| 64 | Конкретная технологическая карта | Вложенные окна | [technology-cards](../e2e/tests/technology-cards.spec.ts) · v12 |
| 65 | Создание записи справочника | Вложенные окна | [technology-cards](../e2e/tests/technology-cards.spec.ts) · v12 · только другие действия / [specialists](../e2e/tests/specialists.spec.ts) · v12 · только другие действия / [welder-permit-editor](../e2e/tests/welder-permit-editor.spec.ts) · v12 |
| 66 | Подбор и назначение ТК | Действия оператора | [technology-cards](../e2e/tests/technology-cards.spec.ts) · v12 |

## Сварочный журнал и общие окна отчётов

| № | Экран или действие | 500 000 стыков | Отдельный сценарий |
|---:|---|---|---|
| 67 | Сварочный журнал, ЛНК, ПСТО | Основные экраны / Совместная работа | [workspace-navigation](../e2e/tests/workspace-navigation.spec.ts) · v12 · 1 усл. проп. |
| 68 | Картина конкретного стыка | Основные экраны / Совместная работа | [workspace-report-navigation](../e2e/tests/workspace-report-navigation.spec.ts) · v12 |
| 69 | Картина → Стык | Основные экраны / Совместная работа | [workspace-report-navigation](../e2e/tests/workspace-report-navigation.spec.ts) · v12 |
| 70 | Картина → Требует действия | Основные экраны | [workspace-report-navigation](../e2e/tests/workspace-report-navigation.spec.ts) · v12 |
| 71 | Картина → Картина линии | Вложенные окна | [workspace-report-navigation](../e2e/tests/workspace-report-navigation.spec.ts) · v12 |
| 72 | Создание и редактирование стыка | Основные экраны / Совместная работа / Вложенные окна | [systemic-user-walkthrough](../e2e/tests/systemic-user-walkthrough.spec.ts) · v12 · 1 усл. проп. / [weld-form-input](../e2e/tests/weld-form-input.spec.ts) · v12 |
| 73 | Форма стыка → Стык | Основные экраны / Вложенные окна | [weld-form-input](../e2e/tests/weld-form-input.spec.ts) · v12 |
| 74 | Форма стыка → Назначение контроля | Вложенные окна | [weld-form-input](../e2e/tests/weld-form-input.spec.ts) · v12 · только другие действия / [control-inheritance-and-excess](../e2e/tests/control-inheritance-and-excess.spec.ts) · v12 |
| 75 | Форма стыка → Сварочный материал и ТК | Вложенные окна | [technology-cards](../e2e/tests/technology-cards.spec.ts) · v12 |
| 76 | Форма стыка → Испытания | Вложенные окна | [work-closures](../e2e/tests/work-closures.spec.ts) · v12 |
| 77 | Форма стыка → Закрытие работ | Вложенные окна | [work-closures](../e2e/tests/work-closures.spec.ts) · v12 |
| 78 | Импорт Excel | Совместная работа | [import-retry](../e2e/tests/import-retry.spec.ts) · v13 / [import-error-navigation](../e2e/tests/import-error-navigation.spec.ts) · v12 |
| 79 | Формирование документа из журнала | Вложенные окна | [document-generation-selection](../e2e/tests/document-generation-selection.spec.ts) · v13 / [custom-documents](../e2e/tests/custom-documents.spec.ts) · v12 |
| 80 | Таблица → отдельное поле или диапазон | Совместная работа / Вложенные окна | [journal-inline-edit](../e2e/tests/journal-inline-edit.spec.ts) · v12 / [journal-copy-ranges](../e2e/tests/journal-copy-ranges.spec.ts) · v12 |
| 81 | Закрытие работ | Вложенные окна / Действия оператора | [work-closures](../e2e/tests/work-closures.spec.ts) · v12 |
| 82 | Диспетчер | Совместная работа / Действия оператора | [dispatcher-navigation](../e2e/tests/dispatcher-navigation.spec.ts) · v12 |
| 83 | Виды отчёта и задание прорабу | Вложенные окна | [lnk-waiting-repair-report](../e2e/tests/lnk-waiting-repair-report.spec.ts) · v12 |
| 84 | Именованный вид таблицы и отбор | Вложенные окна | [workspace-named-views](../e2e/tests/workspace-named-views.spec.ts) · v12 |

## ЛНК, ПСТО и ТВМТ

| № | Экран или действие | 500 000 стыков | Отдельный сценарий |
|---:|---|---|---|
| 85 | ЛНК → Все заявки | Совместная работа / Действия оператора | [lnk-registry-scope](../e2e/tests/lnk-registry-scope.spec.ts) · v12 · только другие действия / [lnk-request-extension](../e2e/tests/lnk-request-extension.spec.ts) · v13 / [Удаление после загрузки состава](../outputs/systemic-audit-2026-12-02/business/request-composition-readiness.json) · v13 |
| 86 | ЛНК → Все результаты | Совместная работа / Действия оператора | [lnk-registry-scope](../e2e/tests/lnk-registry-scope.spec.ts) · v12 · только другие действия / [lnk-result-registry-empty-page](../e2e/tests/lnk-result-registry-empty-page.spec.ts) · v12 |
| 87 | ЛНК → Новая заявка / Добавить позиции | Вложенные окна / Действия оператора | [lnk-request-extension](../e2e/tests/lnk-request-extension.spec.ts) · v13 |
| 88 | ЛНК → Внести результаты / Редактировать выбранные | Вложенные окна | [lnk-result-policy](../e2e/tests/lnk-result-policy.spec.ts) · v12 / [lnk-result-staged-changes](../e2e/tests/lnk-result-staged-changes.spec.ts) · v12 · только другие действия |
| 89 | ЛНК → НК до ТО / НК | Совместная работа / Действия оператора | [psto-tvmt-lifecycle](../e2e/tests/psto-tvmt-lifecycle.spec.ts) · v12 |
| 90 | Рабочее окно заявки или результата → Стыки | Вложенные окна / Действия оператора | [psto-tvmt-lifecycle](../e2e/tests/psto-tvmt-lifecycle.spec.ts) · v12 · только другие действия / [psto-request-history](../e2e/tests/psto-request-history.spec.ts) · v13 |
| 91 | Рабочее окно заявки или результата → Документы | Совместная работа / Действия оператора | [lnk-result-staged-changes](../e2e/tests/lnk-result-staged-changes.spec.ts) · v12 |
| 92 | Рабочее окно заявки или результата → Специалисты | Вложенные окна | [workflow-details-smoothness-audit](../e2e/tests/workflow-details-smoothness-audit.spec.ts) · v12 |
| 93 | ЛНК → Дубль-контроль | Вложенные окна | [duplicate-control-pagination](../e2e/tests/duplicate-control-pagination.spec.ts) · v12 |
| 94 | ЛНК → Официальность, параметры РК, быстрое заполнение НК до ТО | Вложенные окна | [duplicate-officiality-protection](../e2e/tests/duplicate-officiality-protection.spec.ts) · v12 · только другие действия / [pre-heat-treatment-audit](../e2e/tests/pre-heat-treatment-audit.spec.ts) · v12 · только другие действия / [lnk-result-policy](../e2e/tests/lnk-result-policy.spec.ts) · v12 |
| 95 | ПСТО → Заявки | Вложенные окна / Действия оператора | [psto-request-history](../e2e/tests/psto-request-history.spec.ts) · v13 / [Удаление после загрузки состава](../outputs/systemic-audit-2026-12-02/business/request-composition-readiness.json) · v13 |
| 96 | ПСТО → Внесение результатов | Вложенные окна | [psto-tvmt-lifecycle](../e2e/tests/psto-tvmt-lifecycle.spec.ts) · v12 |
| 97 | ПСТО → История ПСТО и ТВМТ | Совместная работа / Вложенные окна / Действия оператора | [psto-tvmt-lifecycle](../e2e/tests/psto-tvmt-lifecycle.spec.ts) · v12 |
| 98 | ТВМТ → Новая заявка / Внести результаты | Вложенные окна | [psto-tvmt-lifecycle](../e2e/tests/psto-tvmt-lifecycle.spec.ts) · v12 |
| 99 | Повторные ПСТО и ТВМТ | Вложенные окна / Действия оператора | [psto-tvmt-lifecycle](../e2e/tests/psto-tvmt-lifecycle.spec.ts) · v12 |
| 100 | Программа ПСТО → Линии | Совместная работа / Действия оператора | [psto-program-opening](../e2e/tests/psto-program-opening.spec.ts) · v12 |
| 101 | Программа ПСТО → Исключения | Совместная работа / Вложенные окна / Действия оператора | [psto-chain-exceptions](../e2e/tests/psto-chain-exceptions.spec.ts) · v12 · 1 усл. проп. |
| 102 | Назначение линии и карточка исключения | Вложенные окна | [psto-chain-exceptions](../e2e/tests/psto-chain-exceptions.spec.ts) · v12 · 1 усл. проп. |
| 103 | Исправления и согласования по цепочке | Вложенные окна | [psto-contextual-stage-correction](../e2e/tests/psto-contextual-stage-correction.spec.ts) · v12 / [coil-correction-helper](../e2e/tests/coil-correction-helper.spec.ts) · v12 |

## Статистика, профиль и руководство

| № | Экран или действие | 500 000 стыков | Отдельный сценарий |
|---:|---|---|---|
| 104 | Статистика → Общая | Основные экраны / Совместная работа / Действия оператора | [statistics-general-production](../e2e/tests/statistics-general-production.spec.ts) · v13 |
| 105 | Статистика → ЛНК | Действия оператора | [statistics-filter-focus](../e2e/tests/statistics-filter-focus.spec.ts) · v12 · только другие действия / [line-program-statistics-navigation](../e2e/tests/line-program-statistics-navigation.spec.ts) · v12 |
| 106 | Статистика → ПСТО | Совместная работа / Действия оператора | [statistics-filter-focus](../e2e/tests/statistics-filter-focus.spec.ts) · v12 · только другие действия / [t-op-statistics](../e2e/tests/t-op-statistics.spec.ts) · v12 |
| 107 | Статистика → Сварщики | Действия оператора | [statistics-filter-focus](../e2e/tests/statistics-filter-focus.spec.ts) · v12 |
| 108 | Статистика → Опоры | Действия оператора | [statistics-filter-focus](../e2e/tests/statistics-filter-focus.spec.ts) · v12 · только другие действия / [line-program-statistics-navigation](../e2e/tests/line-program-statistics-navigation.spec.ts) · v12 / [t-op-statistics](../e2e/tests/t-op-statistics.spec.ts) · v12 |
| 109 | Статистика → Полинейная сводка | Действия оператора | [line-summary-schemes](../e2e/tests/line-summary-schemes.spec.ts) · v12 |
| 110 | Статистика → показатель → стыки | Совместная работа / Действия оператора | [line-program-statistics-navigation](../e2e/tests/line-program-statistics-navigation.spec.ts) · v12 |
| 111 | Профиль → Мой профиль | Основные экраны / Совместная работа | [account-title](../e2e/tests/account-title.spec.ts) · v12 |
| 112 | Профиль → Пользователи и права | Основные экраны / Совместная работа / Вложенные окна | [account-users-grid](../e2e/tests/account-users-grid.spec.ts) · v12 |
| 113 | Профиль → Журнал действий | Основные экраны / Совместная работа | [account-activity](../e2e/tests/account-activity.spec.ts) · v12 · только другие действия / [activity-readable-details](../e2e/tests/activity-readable-details.spec.ts) · v12 |
| 114 | Профиль → Правила системы | Основные экраны / Совместная работа / Вложенные окна | [account-navigation](../e2e/tests/account-navigation.spec.ts) · v12 · только другие действия / [t-op-reference-access](../e2e/tests/t-op-reference-access.spec.ts) · v13 |
| 115 | Профиль → Руководство | Основные экраны / Совместная работа / Вложенные окна | [workspace-navigation](../e2e/tests/workspace-navigation.spec.ts) · v12 · 1 усл. проп. |
| 116 | Пользователи и права → конкретный пользователь | Вложенные окна / Действия оператора | [account-users-grid](../e2e/tests/account-users-grid.spec.ts) · v12 |
| 117 | Журнал действий → стык или операция | Действия оператора | [activity-readable-details](../e2e/tests/activity-readable-details.spec.ts) · v12 |
| 118 | Правила системы → Соединения / Параметры проверки / Назначения и расчёты | Основные экраны / Вложенные окна | [assignment-calculation-rules](../e2e/tests/assignment-calculation-rules.spec.ts) · v12 / [welder-stamp-check-parameters](../e2e/tests/welder-stamp-check-parameters.spec.ts) · v12 |
| 119 | Руководство → Кратко / Все правила → глава | Вложенные окна | [workspace-navigation](../e2e/tests/workspace-navigation.spec.ts) · v12 · 1 усл. проп. |

## Границы истории

| № | Экран или действие | 500 000 стыков | Отдельный сценарий |
|---:|---|---|---|
| 120 | Применённые фильтры и поиск | Вложенные окна / Действия оператора | [workspace-long-filters](../e2e/tests/workspace-long-filters.spec.ts) · v12 |
| 121 | Сортировка, группировка и положение списка | Вложенные окна / Действия оператора | [workspace-navigation](../e2e/tests/workspace-navigation.spec.ts) · v12 · 1 усл. проп. |
| 122 | Настройки таблицы, ширина столбцов, темы, масштаб, подсказки и меню | Действия оператора | [shared-grid-layout-audit](../e2e/tests/shared-grid-layout-audit.spec.ts) · v12 · пропуск / [grid-header-keyboard](../e2e/tests/grid-header-keyboard.spec.ts) · v12 · 1 усл. проп. |
| 123 | Несохранённые значения, выбранный файл, пакет ID, вставка, выделение ячеек | Вложенные окна | [workspace-report-navigation](../e2e/tests/workspace-report-navigation.spec.ts) · v12 / [workspace-registry-navigation](../e2e/tests/workspace-registry-navigation.spec.ts) · v12 |
| 124 | Печать, скачивание, формирование, сохранение, пересчёт, удаление и подтверждение | Действия оператора | [document-operations](../e2e/tests/document-operations.spec.ts) · v12 / [report-output-completeness](../e2e/tests/report-output-completeness.spec.ts) · v12 |
| 125 | Вход, восстановление доступа, приглашение | Вложенные окна | [authentication](../e2e/tests/authentication.spec.ts) · v12 · 2 усл. проп. |

Пометки под обычным профилем относятся к конкретному пройденному действию. «v12 · только другие действия» означает успешные тесты того же файла с другими шагами. Сокращение «усл. проп.» показывает число условно пропущенных сценариев указанного файла и браузера без успешного повтора. Их названия и остальные результаты приведены в поле `v12FileCases` подробного протокола. [Матрица Chrome и WebKit v12](../outputs/systemic-audit-2026-12-02/precommit/chrome-and-webkit-v12.json)

У строк, объединяющих несколько действий, масштаб относится к конкретному пройденному действию. В № 44 на большой базе выполнена корректировка дат из рабочих документов ЛНК и ПСТО. Исторические объединение, разделение и перенос позиций проверяются отдельными сценариями. В № 58 на большом фоне сохраняли разметку и открывали проверенную редакцию PDF. Загрузка и замена самого файла проверены на обычной базе. В № 65 на большом фоне проверен черновик новой технологической карты с отказом от выхода. Документы для специалистов и сварщиков имеют отдельные сценарии.

Старые адреса правил сохраняют назначение, которое действовало до изменения нумерации. Например, прежний якорь `system-rule-sp-05` ведёт к нынешнему СП-07 по допустимым результатам. Нынешний СП-05 о последовательности методов использует `system-rule-method-sequence`. [Проверка прежних ссылок](../e2e/tests/rule-reclassification.spec.ts)

Для каждого из шести общих правил истории таблица указывает маршрут и уровень проверки. По одной проверенной кнопке «Назад» нельзя судить о восстановлении формы или прокрутки при другом переходе. Межрелизное время и интервалы кадров принимаются только для сопоставимых действий, для которых есть отдельные измерения.
