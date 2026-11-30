(function () {
    'use strict';

    if (!window.Lampa || window.dashenkaUnifiedStarted) return;
    window.dashenkaUnifiedStarted = true;

    var adapters = {};
    window.dashenkaUnifiedAdapters = adapters;

    var source = {
        id: 'skaz',
        name: 'Skaz',
        url: 'https://cdn.jsdelivr.net/gh/SsabroS/lampa-plugins@04cfa79b4a8cf7b4e70bfdc74eab44742bc3878a/plugin_final.js'
    };

    function prepareScript(code) {
        var menuBlock = /function add\(\)\s*\{[\s\S]*?function init\(\)\s*\{([\s\S]*?)(?=\r?\n\s*if \(window\.appready\) init\(\);)/;
        var entryPoint = 'function startPlugin() {';

        if (!menuBlock.test(code) || code.indexOf(entryPoint) === -1) {
            throw new Error('Не удалось распознать структуру SKAZ');
        }

        code = code.replace(menuBlock, function (block, initBody) {
            return 'function init() {' + initBody.replace(/^\s*add\(\);/, '');
        });

        code = code.replace(/Клубничка/g, 'Дашенька');

        return code.replace(entryPoint, function () {
            return entryPoint +
                '\nwindow.dashenkaUnifiedAdapters["skaz"] = {' +
                'menu: function (ok, fail) { Api.menu(ok, fail); },' +
                'key: Defined.use_api,' +
                'view: function (object, ok, fail) { Api.view(object, ok, fail); },' +
                'play: function (element) { Utils.hidePreview(); Utils.play(element); },' +
                'cardMenu: Utils.menu,' +
                'format: Utils.sourceTitle' +
                '};';
        });
    }

    function fetchSource() {
        return fetch(source.url).then(function (response) {
            if (!response.ok) throw new Error('HTTP ' + response.status);
            return response.text();
        });
    }

    function installSource() {
        return fetchSource().then(function (code) {
            var prepared = prepareScript(code);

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
                    finish(adapters.skaz ? null : new Error('SKAZ адаптер не зарегистрирован'));
                };
                script.onerror = function () {
                    finish(new Error('Не удалось запустить скрипт SKAZ'));
                };
                document.head.appendChild(script);
            });
        });
    }

    function readSites(source) {
        return new Promise(function (resolve) {
            var adapter = adapters[source.id];

            function unavailable(message) {
                resolve([{
                    title: source.name + ' — сведения о доступе',
                    open: function () {
                        Lampa.Noty.show(
                            typeof message === 'string' ? message : 'Источник недоступен'
                        );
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
            /^(закладки|bookmarks?)$/.test(title)) return 'Закладки';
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

    function showSourceMenu() {
        Lampa.Select.show({
            title: 'Дашенька',
            items: [{
                title: 'SKAZ',
                open: function () { openSource(source); }
            }],
            onSelect: function (item) { item.open(); },
            onBack: function () { Lampa.Controller.toggle('menu'); }
        });
    }

    function openSource(source) {
        if (opening) return;
        opening = true;

        readSites(source).then(function (items) {
            opening = false;

            if (!items.length) {
                Lampa.Noty.show('Список сайтов пуст');
                showSourceMenu();
                return;
            }

            items = dedupeTitles(items);

            Lampa.Select.show({
                title: 'Дашенька — ' + source.name,
                items: groupSavedItems(items),
                onSelect: function (item) { item.open(); },
                onBack: showSourceMenu
            });
        });
    }

    function openMenu() {
        showSourceMenu();
    }


    function start() {
        // Кнопка Дашеньки добавляется независимо от успешной загрузки SKAZ,
        // чтобы ошибка источника не скрывала название и сердечко в меню.
        Lampa.Menu.addButton(
            '<span aria-hidden="true" style="display:inline-block;color:#ff1744;font-size:2.5em;font-weight:700;line-height:0.8;text-shadow:0 0 5px rgba(255,23,68,.35);">♥</span>',
            'Дашенька',
            openMenu
        );

        installSource().catch(function (error) {
            console.error('Дашенька: SKAZ', error);
            Lampa.Noty.show('SKAZ не загрузился: ' + (error.message || error));
        });

        Lampa.Component.add(savedComponent, SavedView);
    }

    if (window.appready) {
        start();
    } else {
        Lampa.Listener.follow('app', function (event) {
            if (event.type === 'ready') start();
        });
    }
})();
