(function () {
    'use strict';

    var KEY = 'ssabros_card_scale_columns';
    var COMPONENT = 'ssabros_card_scale';
    var STYLE_ID = 'ssabros-card-scale-style';

    if (!window.Lampa || window.ssabrosCardScaleStarted) return;
    window.ssabrosCardScaleStarted = true;

    function getColumns() {
        var value = parseInt(Lampa.Storage.field(KEY), 10);
        return value >= 2 && value <= 8 ? value : 4;
    }

    function applyScale() {
        var columns = getColumns();
        var width = (100 / columns).toFixed(4) + '%';
        var style = document.getElementById(STYLE_ID);

        if (!style) {
            style = document.createElement('style');
            style.id = STYLE_ID;
            document.head.appendChild(style);
        }

        style.textContent = [
            '.layer--grid .card,',
            '.items-cards .card,',
            '.category-full .card,',
            '.scroll--mask .card {',
            '    width: ' + width + ' !important;',
            '    max-width: ' + width + ' !important;',
            '    flex: 0 0 ' + width + ' !important;',
            '}'
        ].join('\n');
    }

    function registerSettings() {
        if (!Lampa.SettingsApi || !Lampa.Storage) return;

        if (!(Lampa.SettingsApi.getComponent && Lampa.SettingsApi.getComponent(COMPONENT))) {
            Lampa.SettingsApi.addComponent({
                component: COMPONENT,
                name: 'Размер карточек',
                icon: '<svg><use xlink:href="#sprite-settings"></use></svg>',
                after: 'interface'
            });
        }

        Lampa.SettingsApi.addParam({
            component: COMPONENT,
            param: {
                name: KEY,
                type: 'select',
                default: '4',
                values: [
                    { title: 'Очень крупные — 2 в ряд', value: '2' },
                    { title: 'Крупные — 3 в ряд', value: '3' },
                    { title: 'Стандартные — 4 в ряд', value: '4' },
                    { title: 'Меньше — 5 в ряд', value: '5' },
                    { title: 'Компактные — 6 в ряд', value: '6' },
                    { title: 'Мелкие — 7 в ряд', value: '7' },
                    { title: 'Очень мелкие — 8 в ряд', value: '8' }
                ]
            },
            field: {
                name: 'Масштаб постеров',
                description: 'Выбери количество карточек в одном ряду. Изменение применяется сразу.'
            },
            onChange: function (value) {
                // Некоторые версии Lampa сохраняют значение до вызова onChange,
                // поэтому перед применением используем переданное значение, если оно есть.
                var columns = parseInt(value, 10);
                if (columns >= 2 && columns <= 8 && Lampa.Storage.set) {
                    Lampa.Storage.set(KEY, String(columns));
                }
                applyScale();
            }
        });
    }

    function start() {
        registerSettings();
        applyScale();
    }

    if (window.appready) {
        start();
    } else if (Lampa.Listener && Lampa.Listener.follow) {
        Lampa.Listener.follow('app', function (event) {
            if (event.type === 'ready') start();
        });
    }
})();
