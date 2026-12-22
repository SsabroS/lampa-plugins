# Lampa Plugins — SsabroS

Плагины для Lampa. Основная ветка: `main`.

## Постоянные адреса

| Плагин | Назначение | CDN jsDelivr | GitHub Raw |
| --- | --- | --- | --- |
| Dasha.js | Дашенька — рабочая сборка V5 | [CDN](https://cdn.jsdelivr.net/gh/SsabroS/lampa-plugins@main/Dasha.js) | [Raw](https://raw.githubusercontent.com/SsabroS/lampa-plugins/main/Dasha.js) |
| qnap-stable.js | HOME Media — QNAP | [CDN](https://cdn.jsdelivr.net/gh/SsabroS/lampa-plugins@main/qnap-stable.js) | [Raw](https://raw.githubusercontent.com/SsabroS/lampa-plugins/main/qnap-stable.js) |
| syno-ds118.js | HOME Media — Synology DS118 | [CDN](https://cdn.jsdelivr.net/gh/SsabroS/lampa-plugins@main/syno-ds118.js) | [Raw](https://raw.githubusercontent.com/SsabroS/lampa-plugins/main/syno-ds118.js) |
| styling.js | Стилизация интерфейса | [CDN](https://cdn.jsdelivr.net/gh/SsabroS/lampa-plugins@main/styling.js) | [Raw](https://raw.githubusercontent.com/SsabroS/lampa-plugins/main/styling.js) |

## Dasha

Постоянный файл: `Dasha.js`. Исходная сборка `Dasha-cherry-random-v5.js` сохранена для совместимости со старыми ссылками. На 22.12.2026 оба файла имеют одинаковый Git blob SHA: `c9a866b97b1f4a514ee9ed7748505130fddf7bc0`.

Сохраняемые источники: VKVideo18, Cherry, Strawberry, ab2024.ru, SKAZ. Не подключайте одновременно оба файла Dasha. При обновлениях сохраняйте постоянное имя, используйте историю Git для версий. CDN может кэшировать предыдущую сборку; GitHub Raw — альтернативный адрес.

## Экспериментальные ветки

Сравнение с main до изменений 22.12.2026:

| Ветка | Уникальные коммиты | Отставание | Изменённые файлы |
| --- | ---: | ---: | --- |
| backup-before-restore-20261209 | 0 | 110 | — |
| css-only-interface-experiment | 2 | 147 | lan-media.js |
| dashenka-video-sources | 5 | 119 | Dasha.js |
| lan-media-layouts | 10 | 133 | lan-media-safe-log-collector.js |
| public-catalogs | 1 | 119 | Dasha.js |
| qnap-syno-ui-test | 8 | 133 | lan-media-safe-log-collector.js, qnap-syno-ui.js |
| remove-rch | 1 | 318 | plugin_final.js |

Ветки с уникальными коммитами сохранены. Резервная копия перед сменой имени Dasha: `backup-before-stable-names-20261222`. Файл `lan-media.js` отсутствует в main и не включён в список рабочих адресов.

## Проверка

Наличие четырёх основных файлов и идентичность двух сборок Dasha проверены через GitHub API. Доступность CDN и воспроизведение на устройствах требуют отдельной проверки.
