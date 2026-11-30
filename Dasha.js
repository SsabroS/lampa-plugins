(function () {
    'use strict';

    if (!window.Lampa || window.dashenkaUnifiedStarted) return;
    window.dashenkaUnifiedStarted = true;

    var adapters = {};
    window.dashenkaUnifiedAdapters = adapters;

    var sources = [
        {
            id: 'skaz',
            name: 'Skaz',
            url: 'https://cdn.jsdelivr.net/gh/SsabroS/lampa-plugins@149884ac17a7d9886cc3ef8a9340d5f0b4b768f5/plugin_final.js'
        },
        {
            id: 'xsena',
            name: 'Xsena',
            url: 'https://e.xsena.red/'
        }
    ];

    function prepareScript(code, source) {
        var menuBlock = /function add\(\)\s*\{[\s\S]*?function init\(\)\s*\{([\s\S]*?)(?=\r?\n\s*if \(window\.appready\) init\(\);)/;
        var entryPoint = 'function startPlugin() {';

        if (!menuBlock.test(code) || code.indexOf(entryPoint) === -1) {
            throw new Error('Изменилась структура плагина ' + source.name);
        }

        code = code.replace(menuBlock, function (block, initBody) {
            if (source.id === 'xsena') {
                return 'function init() { addFilter(); }';
            }

            return 'function init() {' + initBody.replace(/^\s*add\(\);/, '');
        });

        if (source.id === 'xsena') {
            code = code
                .replace(/lampac_sisiname/g, 'xsena_sisiname')
                .replace(/sisi_add_param_ready/g, 'xsena_add_param_ready')
                .replace(/component: 'sisi'/g, "component: 'xsena'")
                .replace(/sisi_preview/g, 'xsena_preview')
                .replace(/sisi_history/g, 'xsena_history');
        } else {
            code = code.replace(/Клубничка/g, 'Дашенька');
        }

        return code.replace(entryPoint, function () {
            return entryPoint +
                '\nwindow.dashenkaUnifiedAdapters[' + JSON.stringify(source.id) + '] = {' +
                'menu: function (ok, fail) { Api.menu(ok, fail); },' +
                'key: Defined.use_api,' +
                'view: function (object, ok, fail) { Api.view(object, ok, fail); },' +
                'play: function (element) { Utils.hidePreview(); Utils.play(element); },' +
                'cardMenu: Utils.menu,' +
                'format: Utils.sourceTitle' +
                (source.id === 'xsena' ? ', showError: modal' : '') +
                '};';
        });
    }

    function installSource(source) {
        return fetch(source.url).then(function (response) {
            if (!response.ok) throw new Error('HTTP ' + response.status);
            return response.text();
        }).then(function (code) {
            var prepared = prepareScript(code, source);

            return new Promise(function (resolve, reject) {
                var url = URL.createObjectURL(new Blob([prepared], {
                    type: 'application/javascript'
                }));
                var script = document.createElement('script');

                function finish(error) {
                    URL.revokeObjectURL(url);
                    if (script.parentNode) script.parentNode.removeChild(script);
                    if (error) reject(error);
                    else resolve();
                }

                script.src = url;
                script.onload = function () {
                    finish(adapters[source.id] ? null : new Error('Источник не зарегистрирован'));
                };
                script.onerror = function () {
                    finish(new Error('Не удалось запустить скрипт'));
                };
                document.head.appendChild(script);
            });
        }).catch(function (error) {
            console.error('Дашенька: ' + source.name, error);
        });
    }

    function readSites(source) {
        return new Promise(function (resolve) {
            var adapter = adapters[source.id];

            function unavailable(message) {
                resolve([{
                    title: source.name + ' — сведения о доступе',
                    open: function () {
                        if (adapter && adapter.showError && typeof message === 'string') {
                            adapter.showError(message);
                        } else {
                            Lampa.Noty.show(
                                typeof message === 'string' ? message : 'Источник недоступен'
                            );
                        }
                    }
                }]);
            }

            if (!adapter) {
                unavailable();
                return;
            }

            var timer = setTimeout(unavailable, 10000);

            try {
                adapter.menu(function (sites) {
                    clearTimeout(timer);
                    if (!Array.isArray(sites)) {
                        unavailable();
                        return;
                    }

                    resolve(sites.map(function (site) {
                        var title = typeof site.title === 'string' && site.title
                            ? adapter.format(site.title)
                            : source.name;

                        return {
                            title: title,
                            playlistUrl: site.playlist_url,
                            adapter: adapter,
                            open: function () {
                                Lampa.Activity.push({
                                    url: site.playlist_url || '',
                                    title: title,
                                    component: (site.playlist_url ? 'sisi_view_' : 'sisi_') + adapter.key,
                                    page: 1
                                });
                            }
                        };
                    }));
                }, function (message) {
                    clearTimeout(timer);
                    unavailable(message);
                });
            } catch (error) {
                clearTimeout(timer);
                unavailable();
            }
        });
    }

    var savedComponent = 'dashenka_saved';

    function savedKind(item) {
        if (!item.playlistUrl) return '';
        var title = item.title.trim().toLowerCase();
        if (/\/(?:bookmarks?)(?:[/?#]|$)/i.test(item.playlistUrl) ||
            /^( закладки|bookmarks?)$/.test(title)) return 'Закладки';
        if (/\/history(?:[/?#]|$)/i.test(item.playlistUrl) ||
            /^(история(?: просмотров)?|history)$/.test(title)) return 'История';
        return '';
    }

    function groupSavedItems(items) {
        var groups = {};
        var result = [];

        items.forEach(function (item) {
            var kind = savedKind(item);
            if (!kind) {
                result.push(item);
                return;
            }

            if (!groups[kind]) {
                var entries = groups[kind] = [];
                result.push({
                    title: kind,
                    open: function () {
                        Lampa.Activity.push({
                            component: savedComponent,
                            title: kind,
                            entries: entries,
                            page: 1
                        });
                    }
                });
            }

            groups[kind].push(item);
        });

        return result;
    }

    function SavedView(object) {
        var comp = new Lampa.InteractionCategory(object);
        var origin = new WeakMap();

        function readPage(page, resolve, reject) {
            Promise.all(object.entries.map(function (entry) {
                return new Promise(function (done) {
                    var timer = setTimeout(function () { done(null); }, 12000);

                    function finish(data) {
                        clearTimeout(timer);
                        done(data || null);
                    }

                    try {
                        entry.adapter.view({url: entry.playlistUrl, page: page}, finish, function () {
                            finish(null);
                        });
                    } catch (error) {
                        finish(null);
                    }
                }).then(function (data) {
                    if (!data || !Array.isArray(data.results)) return null;
                    data.results.forEach(function (card) { origin.set(card, entry.adapter); });
                    return data;
                });
            })).then(function (groups) {
                var results = [];
                var totalPages = 1;
                var success = false;

                groups.forEach(function (group) {
                    if (!group) return;
                    success = true;
                    results = results.concat(group.results);
                    totalPages = Math.max(totalPages, Number(group.total_pages) || 1);
                });

                if (success) resolve({results: results, total_pages: totalPages, collection: true});
                else reject();
            });
        }

        comp.create = function () {
            var view = this;
            this.activity.loader(true);
            readPage(1, function (data) { view.build(data); }, this.empty.bind(this));
        };

        comp.nextPageReuest = function (params, resolve, reject) {
            readPage(params.page, resolve.bind(this), reject.bind(this));
        };

        comp.cardRender = function (params, element, card) {
            var adapter = origin.get(element);
            if (!adapter) return;
            card.onEnter = function () { adapter.play(element); };
            card.onMenu = function (target) { return adapter.cardMenu(target, element); };
        };

        return comp;
    }

    var opening = false;

    function dedupeTitles(items) {
        // Группируем только обычные сайты (не Закладки/Историю)
        var regular = [];
        var special = [];

        items.forEach(function (item) {
            if (savedKind(item)) {
                special.push(item);
            } else {
                regular.push(item);
            }
        });

        var groups = {};
        var order = [];

        regular.forEach(function (item) {
            var key = (item.title || '').trim().toLowerCase();
            if (!groups[key]) {
                groups[key] = [];
                order.push(key);
            }
            groups[key].push(item);
        });

        var result = [];
        order.forEach(function (key) {
            var list = groups[key];
            if (list.length === 1) {
                result.push(list[0]);
            } else {
                list.forEach(function (item, index) {
                    var newTitle = item.title + ' V' + (index + 1);
                    item.title = newTitle;

                    // Переопределяем open — оригинальный title захвачен в замыкании
                    if (item.playlistUrl && item.adapter) {
                        item.open = function () {
                            Lampa.Activity.push({
                                url: item.playlistUrl || '',
                                title: newTitle,
                                component: (item.playlistUrl ? 'sisi_view_' : 'sisi_') + item.adapter.key,
                                page: 1
                            });
                        };
                    }
                    result.push(item);
                });
            }
        });

        // Сначала обычные сайты (с дедупликацией), потом специальные
        return result.concat(special);
    }

    function openMenu() {
        if (opening) return;
        opening = true;

        Promise.all(sources.map(readSites)).then(function (groups) {
            opening = false;
            var items = [].concat.apply([], groups);

            if (!items.length) {
                Lampa.Noty.show('Список сайтов пуст');
                return;
            }

            items = dedupeTitles(items);

            Lampa.Select.show({
                title: 'Дашенька',
                items: groupSavedItems(items),
                onSelect: function (item) { item.open(); },
                onBack: function () { Lampa.Controller.toggle('menu'); }
            });
        });
    }


    // Масштабирование карточек исключительно внутри активностей плагина Дашенька.
    // Используем отдельные ключи, чтобы настройки соседнего Styling не пересекались.
    var tileScaleKey = 'dashenka_plugin_card_scale_percent';
    var tileScaleModeKey = 'dashenka_plugin_card_scale_mode';
    var tileScaleStyleId = 'dashenka-plugin-card-scale';

    function getTileScalePercent() {
        var value = parseInt(Lampa.Storage.field(tileScaleKey), 10);
        return [25, 50, 75, 100, 125, 150, 175, 200].indexOf(value) !== -1 ? value : 100;
    }

    function getTileScaleMode() {
        var mode = Lampa.Storage.field(tileScaleModeKey);
        return mode === 'zoom' || mode === 'transform' || mode === 'combined' ? mode : 'zoom';
    }

    var tileScaleObserver = null;

    function applyTileScale() {
        var style = document.getElementById(tileScaleStyleId);
        var factor = getTileScalePercent() / 100;
        var mode = getTileScaleMode();
        var zoom = factor;
        var scale = 1;

        if (mode === 'transform') {
            zoom = 1;
            scale = factor;
        } else if (mode === 'combined') {
            zoom = Math.sqrt(factor);
            scale = Math.sqrt(factor);
        }

        if (!style) {
            style = document.createElement('style');
            style.id = tileScaleStyleId;
            document.head.appendChild(style);
        }

        // Масштабируем только карточки, найденные внутри активностей Дашеньки.
        // JS-разметка класса надёжнее сложного CSS :not() и не зависит
        // от того, как Lampa перестраивает контейнеры сетки.
        style.textContent = [
            '.dashenka-plugin-card-scale-card {',
            '    zoom: ' + zoom + ' !important;',
            '    transform: scale(' + scale + ') !important;',
            '    transform-origin: top left !important;',
            '}'
        ].join('\\n');

        function markCards() {
            var activities = document.querySelectorAll('[class*="activity--sisi_"], .activity--dashenka_saved');
            var cards = document.querySelectorAll('.dashenka-plugin-card-scale-card');

            Array.prototype.forEach.call(cards, function (card) {
                var inDashenka = false;
                Array.prototype.forEach.call(activities, function (activity) {
                    if (activity.contains(card)) inDashenka = true;
                });
                if (!inDashenka) card.classList.remove('dashenka-plugin-card-scale-card');
            });

            Array.prototype.forEach.call(activities, function (activity) {
                var items = activity.querySelectorAll('.card');
                Array.prototype.forEach.call(items, function (card) {
                    card.classList.add('dashenka-plugin-card-scale-card');
                });
            });
        }

        markCards();

        if (!tileScaleObserver && document.body) {
            tileScaleObserver = new MutationObserver(function () {
                markCards();
            });
            tileScaleObserver.observe(document.body, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['class']
            });
        }
    }

    function registerTileScaleSetting() {
        if (!Lampa.SettingsApi || !Lampa.Storage) return;

        Lampa.SettingsApi.addParam({
            component: 'sisi',
            param: {
                name: tileScaleModeKey,
                type: 'select',
                default: 'zoom',
                values: {
                    'zoom': 'Вариант 1 — Zoom (учитывает сетку)',
                    'transform': 'Вариант 2 — Transform (визуальный)',
                    'combined': 'Вариант 3 — Комбинированный'
                }
            },
            field: {
                name: 'Метод масштабирования',
                description: 'Выбери способ изменения размера плиток только в Дашеньке.'
            },
            onChange: function (value) {
                if (value === 'zoom' || value === 'transform' || value === 'combined') {
                    if (Lampa.Storage.set) Lampa.Storage.set(tileScaleModeKey, value);
                }
                applyTileScale();
            }
        });

        Lampa.SettingsApi.addParam({
            component: 'sisi',
            param: {
                name: tileScaleKey,
                type: 'select',
                default: '100',
                values: {
                    '25': 'Очень мелкие — 25%',
                    '50': 'Мелкие — 50%',
                    '75': 'Уменьшенные — 75%',
                    '100': 'Оригинал — 100%',
                    '125': 'Увеличенные — 125%',
                    '150': 'Крупные — 150%',
                    '175': 'Очень крупные — 175%',
                    '200': 'Максимальные — 200%'
                }
            },
            field: {
                name: 'Масштаб плиток',
                description: 'Размер карточек в процентах. Действует только внутри Дашеньки.'
            },
            onChange: function (value) {
                var percent = parseInt(value, 10);
                if ([25, 50, 75, 100, 125, 150, 175, 200].indexOf(percent) !== -1) {
                    if (Lampa.Storage.set) Lampa.Storage.set(tileScaleKey, String(percent));
                }
                applyTileScale();
            }
        });

        applyTileScale();
    }

    function start() {
        var style = document.createElement('style');
        style.textContent = [
            '.ad-preroll { display: none !important; }'
        ].join('\n');
        document.head.appendChild(style);

        Lampa.Component.add(savedComponent, SavedView);

        Promise.all(sources.map(installSource)).then(function () {
            registerTileScaleSetting();
            Lampa.Menu.addButton('<span aria-hidden="true" style="display:inline-block;color:#ff1744;font-size:2.5em;font-weight:700;line-height:0.8;text-shadow:0 0 5px rgba(255,23,68,.35);">♥</span>', 'Дашенька', openMenu);
        });
    }

    if (window.appready) {
        start();
    } else {
        Lampa.Listener.follow('app', function (event) {
            if (event.type === 'ready') start();
        });
    }
})();
