# Важные ссылки production

Сохранено 30 октября 2026 года. Логины и ссылки для управления рабочим сайтом, БД, почтой и инфраструктурой. Пароли и секретные ключи сюда не записываются.

**Последний завершённый выпуск — 07.12.2026.** Установлен `50c79895`. Схема осталась на 0080, диспетчер пересчитан по версии 90. Журнал доступен. Локально проверены оба полных резерва и все 17 Excel-шаблонов. [Результат выпуска и сверка данных](production-release-2026-12-07.md). [Предыдущий переход на 0080](production-release-2026-12-04.md).

| Сервис | Логин | Ссылка | Примечание |
| --- | --- | --- | --- |
| Рабочий сайт | `a.avanesov@yums.ru` | [Открыть сайт](https://welding-journal-test.yums.ru/journal) | Это production, несмотря на «test» в адресе. |
| Selectel — БД, сервер и резервные копии | **Нужно дописать номер аккаунта / логин** | [Панель Selectel](https://my.selectel.ru/) | БД: `welding_journal`. Сервер: `welding-journal-app`, `176.53.227.78`. |
| Coolify — управление приложением | `a.avanesov@yums.ru` | [Приложение](https://app.coolify.io/project/7jpenlbfggp1llmlwyaxc2bs/environment/mzvmsbpchulhtqcyrgyr0s5z/application/6cvnnrqfx9zaso7so13ndq1v) | Команда `yums`, проект `welding-journal`, окружение `production`. |
| Coolify — управление сервером | `a.avanesov@yums.ru` | [Сервер](https://app.coolify.io/server/0psbdvkjemit2fvo6uzrqmdy) | Сервер `welding-journal-app`, `176.53.227.78`. |
| Coolify — настройки почты и авторизации | `a.avanesov@yums.ru` | [Переменные окружения](https://app.coolify.io/project/7jpenlbfggp1llmlwyaxc2bs/environment/mzvmsbpchulhtqcyrgyr0s5z/application/6cvnnrqfx9zaso7so13ndq1v/environment-variables) | Здесь хранятся серверные настройки и ключи. |
| Coolify — история обновлений | `a.avanesov@yums.ru` | [Деплои](https://app.coolify.io/project/7jpenlbfggp1llmlwyaxc2bs/environment/mzvmsbpchulhtqcyrgyr0s5z/application/6cvnnrqfx9zaso7so13ndq1v/deployment) | Push в `main` автоматически запускает production-деплой. |
| Yandex Postbox — отправка писем | `m.avanesov@yums.ru` | [Домен yums.ru в Postbox](https://console.yandex.cloud/folders/b1g633av3p06ofqpjbim/postbox/identity/egtqho9j05dna1kbq55c/overview) | Вход администратора облака. Отправитель писем: `system@yums.ru`. |
| Yandex Cloud — ключ Postbox | `m.avanesov@yums.ru` | [Служебный аккаунт](https://console.yandex.cloud/folders/b1g633av3p06ofqpjbim/iam/service-account/aje7bccjj2un6r9otd5k/overview) | `welding-postbox-sender` — служебный аккаунт приложения, не логин человека. |
| Yandex Cloud — баланс и оплата | `m.avanesov@yums.ru` | [Платёжный аккаунт cloud-ums](https://center.yandex.cloud/billing/accounts/dn2ah99jp7h6gr08631i/overview) | Облако `cloud-mavanesovyumsru`. |
| Яндекс Почта — служебный ящик | `system@yums.ru` | [Открыть почту](https://mail.yandex.ru/) | Пароль ящика отличается от ключа Postbox. |
| Beget — DNS домена yums.ru | **Нужно дописать логин у системного администратора** | [Панель Beget](https://cp.beget.com/) | Здесь опубликованы DNS-записи. Регистратор и место оплаты самого домена отдельно не проверялись. |
| GitHub — исходный код | `alexnderavanesov` — владелец репозитория | [Репозиторий welding-journal](https://github.com/alexnderavanesov/welding-journal) | Ветка production: `main`. Пароли и ключи в репозитории не хранятся. |

Логины Selectel и Beget пока не подтверждены. Логин веб-панели Selectel и пользователь PostgreSQL — разные учётные записи.

БД production находится в **Selectel**. Старые параметры БД Yandex Cloud в локальной `.env` устарели. Актуальные параметры подключения приложения находятся в `DATABASE_URL` и `DATABASE_SSL_CA` в Coolify; полный `DATABASE_URL` содержит пароль и не должен копироваться в эту памятку.

Исторический выпуск **12.11.2026, `7ac71600`**: подготовка НК до ТО завершена, существующие отметки, документы, результаты и разметка сохранены. [Отчёт выпуска и резерв](production-release-2026-11-12.md).

Решение пользователя от 12.11.2026: перед каждым отдельно разрешённым production-push/deploy делать свежий локальный резерв БД и проверять читаемость. **PDF из S3 локально не резервировать**; координаты, размеры и обозначения сохраняются в полном резерве БД. Существующие удалённые правила резервирования этим решением не изменяются.

## Отдельное S3-хранилище PDF — 11.11.2026

По прямому поручению пользователя создан новый бакет для рабочих PDF; пользователь выполнял настройку в Selectel по скриншотам. Позднее отдельно разрешены настройка runtime, проверка одного PDF и выпуск. **Бакет подключён к production при выпуске 11.11.2026**, см. [отчёт](production-release-2026-11-11.md).

- Бакет: `welding-journal-schemes-production`, проект `Welding-journal`, регион `ru-1`. Экран после создания показывает приватный пустой бакет. В форме создания выбраны стандартное хранение, vHosted, версионирование включено, Object Lock выключен.
- Вкладка «Подключение» подтверждена пользовательским скриншотом: endpoint `https://s3.ru-1.storage.selcloud.ru`, порт `443`, регион `ru-1`, бакет `welding-journal-schemes-production`. Это базовый endpoint S3; имя бакета задаётся отдельно.
- Сервисный пользователь: `welding-journal-schemes-production`, роль `s3.bucket.user` только в проекте `Welding-journal`, без групп и дополнительных разрешений.
- Правило `SchemesProductionFiles`: разрешение этому пользователю для `welding-journal-schemes-production` и `welding-journal-schemes-production/*`. Предписаны ровно `GetObject`, `PutObject`, `DeleteObject`, `ListBucket`. Скриншот формы показывает первые два и ещё два скрытых пункта; пользователь получил указание проверить их перед сохранением. Загрузка, чтение и удаление одного тестового PDF впоследствии успешно проверены через API. Полный сохранённый набор прав и запреты на другие ресурсы отдельно не аудировались.
- Имя S3-ключа: `schemes-production-app`. Пользователь сохранил Access key / Secret key и самостоятельно ввёл их в Coolify. Секреты в репозиторий не записывались; временные реквизиты проверок удалены.

Шесть production runtime-переменных S3 сохранены в Coolify и подтверждены в новом контейнере релиза `40b86f1c`; драйвер `s3`, бакет `welding-journal-schemes-production`. Проверка одного PDF до выпуска подтвердила запись, точное чтение и обычное удаление; при версионировании старая версия и маркер удаления остаются. БД остаётся отдельной, S3 хранит PDF; прежние тестовые PDF не переносились. Включение нового бакета в резервирование отдельно не подтверждено; проверку существующих бэкапов пользователь остановил, приняв подтверждение сисадмина. [Результат локального восстановления и границы проверки](s3-backup-restore-2026-11-11.md).
