(function () {
    'use strict';

    if (!window.Lampa || window.dashenkaUnifiedStarted) return;
    window.dashenkaUnifiedStarted = true;
    window.dashenkaUnifiedVersion = 'Dasha clean + Strawberry v1';

    var adapters = {};
    window.dashenkaUnifiedAdapters = adapters;

    // Independent SKAZ-compatible API clients. No third-party script loading.
    var source = {id: 'skaz', name: 'SKAZ · оригинал', key: 'lampac',
        endpoint: 'http://si.skaz.tv/sisi', search: true};
    var skazVariants = [
        {id:'strawberry_clean',name:'Strawberry · очищенный',key:'strawclean',endpoint:'http://si.skaz.tv/sisi',clean:true},
        {id:'skaz_https',name:'SKAZ · HTTPS тест',key:'skazssl',endpoint:'https://si.skaz.tv/sisi',clean:true},
        {id:'bwa_sisi',name:'SISI · BWA тест',key:'bwasafe',endpoint:'https://rc.bwa.to/sisi',clean:true}
    ];
    var skazAll = [source].concat(skazVariants);
    var extensions = [
        // Confirmed working on Android; keep existing SISI client and endpoint.
        {title: 'SISI · ab2024.ru', install: installDashenkaSisi},
        {title: 'Cherry', component: 'dashenka_cherry_main', install: installDashenkaCherry},
        {title: 'VKVideo18', component: 'dashenka_vkvideo18_main', install: installDashenkaVK}
    ];

    function openExtension(extension) {
        try {
            if (!extension.ready) {
                extension.open = extension.install();
                extension.ready = true;
            }

            if (extension.open) return extension.open();
            Lampa.Activity.push({component: extension.component, title: extension.title, url: '', page: 1});
        } catch (error) {
            Lampa.Noty.show(extension.title + ': ' + (error.message || 'Ошибка источника'));
            showSourceMenu();
        }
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
                                    component: (site.playlist_url ? 'dashenka_skaz_view_' : 'dashenka_skaz_') + adapter.key,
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
                                component: (item.playlistUrl ? 'dashenka_skaz_view_' : 'dashenka_skaz_') + item.adapter.key,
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
                title: 'SKAZ · оригинал',
                open: function () {openSource(source);}
            }].concat(extensions.map(function (extension) {
                return {title: extension.title, open: function () {openExtension(extension);}};
            })).concat([{
                title:'SISI / SKAZ · экспериментальные',
                open:showExperimentalSources
            },{
                title:'Strawberry · очищенный',
                open:function () {openSource(skazVariants[0]);}
            }]),
            onSelect: function (item) {item.open();},
            onBack: function () {Lampa.Controller.toggle('menu');}
        });
    }

    function showExperimentalSources() {
        Lampa.Select.show({
            title: 'Экспериментальные SISI / SKAZ',
            items: skazVariants.slice(1).map(function (mode) {
                return {title:mode.name, open:function () {openSource(mode);}};
            }).concat([{
                title:'Проверить каталоги и ролики (DIAG 3)',
                open:checkSisiSources
            }]),
            onSelect: function (item) {item.open();},
            onBack: showSourceMenu
        });
    }

    function checkSisiSources() {
        var targets = skazAll.map(function (m) {return {name:m.name,base:m.endpoint,mode:m,open:function () {openSource(m);}};});
        targets.push({name:'SISI · ab2024.ru',base:'https://ab2024.ru/sisi',open:function () {
            var e = extensions.filter(function (x) {return x.title === 'SISI · ab2024.ru';})[0];
            if (e) openExtension(e);
        }});
        function request(url,good,bad) {
            var net = new Lampa.Reguest(), closed = false;
            var timer = setTimeout(function () {fail('тайм-аут');},11000);
            function end(fn,value) {
                if (closed) return;
                closed=true;clearTimeout(timer);fn(value);
            }
            function fail(msg) {end(bad,msg);}
            try {
                if (net.timeout) net.timeout(10000);
                var fn = typeof net.native === 'function' ? net.native : net.silent;
                fn.call(net,url,function (value) {
                    if (typeof value === 'string') {
                        try {value=JSON.parse(value);}
                        catch(e) {return fail('не JSON');}
                    }
                    end(good,value);
                },function (e) {
                    fail('сеть' + (e && (e.status||e.message) ? ': '+String(e.status||e.message).slice(0,34) : ''));
                },false,{dataType:'text',timeout:10000});
            } catch(e) {fail('ошибка запроса');}
        }
        function check(t) {
            return new Promise(function (resolve) {
                function finish(status) {resolve({title:t.name,state:status,open:t.open});}
                request(t.base,function (data) {
                    if (!data || !Array.isArray(data.channels)) {
                        return finish('нет каталога' + (data && data.denymsg ? ': '+String(data.denymsg).slice(0,35) : ''));
                    }
                    var channels=data.channels.filter(function (x) {return x && x.playlist_url;});
                    var results=[],index=0,samples=channels.slice(0,3);
                    function next() {
                        if (index===samples.length) return finish(channels.length+' разделов | ролики: '+(results.join(', ')||'нет разделов'));
                        var item=samples[index++],url=String(item.playlist_url);
                        if (t.mode && t.mode.id!=='skaz') {
                            url=url.replace(/^https?:\/\/si\.skaz\.tv(?=\/|$)/i,t.base.replace(/\/sisi\/?$/,''));
                        }
                        url += (url.indexOf('?')<0?'?':'&')+'pg=1';
                        var uid=Lampa.Storage.get('lampac_unic_id',''),mac=Lampa.Storage.get('sisi_unic_id','');
                        if (uid && url.indexOf('uid=')<0) url+='&uid='+encodeURIComponent(uid);
                        if (mac && url.indexOf('box_mac=')<0) url+='&box_mac='+encodeURIComponent(mac);
                        request(url,function (page) {
                            if (page && page.accsdb) results.push('отказ доступа');
                            else if (page && Array.isArray(page.list)) results.push(''+page.list.length);
                            else if (page && (page.denymsg||page.msg)) results.push(String(page.denymsg||page.msg).slice(0,35));
                            else results.push('нет list');
                            next();
                        },function (err) {results.push(err);next();});
                    }
                    next();
                },function (err) {finish('каталог: '+err);});
            });
        }
        Lampa.Noty.show('SKAZ DIAG 3: проверка каталогов и роликов…');
        Promise.all(targets.map(check)).then(function (items) {
            Lampa.Select.show({title:'SKAZ DIAG 3 · каталоги / ролики',
                items:items.map(function (x) {return {title:x.title+' — '+x.state,open:x.open};}),
                onSelect:function (x) {x.open();},onBack:showSourceMenu});
        });
    }

    function openSource(source) {
        if (opening) return;
        opening = true;
        if (!adapters[source.id]) {
            try { installDashenkaSkaz(source); }
            catch (error) {
                opening = false;
                Lampa.Noty.show(source.name + ': ошибка инициализации ' + (error.message || error));
                return;
            }
        }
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

        try { installDashenkaSkaz(source); }
        catch (error) { console.error('Дашенька: SKAZ init', error); }

        Lampa.Component.add(savedComponent, SavedView);
    }

    function isFreeVideo(item) {
        return !!item && !item.vip && !item.is_vip && !item.premium &&
            !item.isPremium && !item.requiresSubscription &&
            !/\/vip\.mp4(?:[?#]|$)/i.test(item.video || '');
    }

    if (window.appready) {
        start();
    } else {
        Lampa.Listener.follow('app', function (event) {
            if (event.type === 'ready') start();
        });
    }

    // SKAZ, pinned revision 04cfa79.
    function installDashenkaSkaz(mode) {
  mode = mode || source;
  'use strict';

  var Defined = {
    use_api: mode.key,
    localhost: mode.endpoint,
    framework: ''
  };

  var luid = Lampa.Storage.get('lampac_unic_id', '');
  if (!luid) {
    luid = Lampa.Utils.uid(8).toLowerCase();
    Lampa.Storage.set('lampac_unic_id', luid);
  }

  Lampa.Lang.add({
    lampac_sisiname: {
      ru: 'Дашенька',
      en: 'Strawberry',
      uk: 'Полуничка',
      zh: '草莓'
    }
  });

  var network = new Lampa.Reguest();
  var preview_timer, preview_video;

  function sourceTitle(title) { return Lampa.Utils.capitalizeFirstLetter(title.split('.')[0]); }

  function getAndroidVersion() {
    if (Lampa.Platform.is('android')) {
      try { var current = AndroidJS.appVersion().split('-'); return parseInt(current.pop()); } catch (e) { return 0; }
    } else { return 0; }
  }

  function qualityDefault(qualitys) {
    var preferably = Lampa.Storage.get('video_quality_default', '1080') + 'p'; var url;
    if (qualitys) { for (var q in qualitys) { if (q.indexOf(preferably) == 0) url = qualitys[q]; } if (!url) url = qualitys[Lampa.Arrays.getKeys(qualitys)[0]]; }
    return url;
  }

  function play(element) {
    if (!isFreeVideo(element)) {
      Lampa.Noty.show('Доступ к ролику ограничен сервером');
      return;
    }
    var controller_enabled = Lampa.Controller.enabled().name;
    // No automatic watch-history POST to SKAZ; explicit bookmark actions remain.
    if (element.json) {
      Lampa.Loading.start(function() { network.clear(); Lampa.Loading.stop(); });
      Api.qualitys(element.video, function(data) {
        if (data.error) { Lampa.Noty.show(Lampa.Lang.translate('torrent_parser_nofiles')); Lampa.Loading.stop(); return; }
        var qualitys = data.qualitys || data; var recomends = data.recomends || []; Lampa.Loading.stop();
        for (var i in qualitys) { qualitys[i] = Api.account(qualitys[i], true); }
        var video = { title: element.name, url: Api.account(qualityDefault(qualitys), true), url_reserve: data.qualitys_proxy ? Api.account(qualityDefault(data.qualitys_proxy), true) : false, quality: qualitys, headers: data.headers_stream };
        Lampa.Player.play(video);
        if (recomends.length) {
          recomends.forEach(function(a) {
            a.title = Lampa.Utils.shortText(a.name, 50); a.icon = '<img class="size-youtube" src="' + a.picture + '" />'; a.template = 'selectbox_icon';
            a.url = function(call) { if (a.json) { Api.qualitys(a.video, function(data) { a.quality = data.qualitys; a.url = Api.account(qualityDefault(data.qualitys), true); if (data.qualitys_proxy) a.url_reserve = Api.account(qualityDefault(data.qualitys_proxy), true); call(); }); } else { a.url = a.video; call(); } };
          });
          Lampa.Player.playlist(recomends);
        } else Lampa.Player.playlist([video]);
        Lampa.Player.callback(function() { Lampa.Controller.toggle(controller_enabled); });
      }, function() { Lampa.Noty.show(Lampa.Lang.translate('torrent_parser_nofiles')); Lampa.Loading.stop(); });
    } else {
      if (element.qualitys) { for (var i in element.qualitys) { element.qualitys[i] = Api.account(element.qualitys[i], true); } }
      var video = { title: element.name, url: Api.account(qualityDefault(element.qualitys) || element.video, true), url_reserve: Api.account(qualityDefault(element.qualitys_proxy) || element.video_reserve || '', true), quality: element.qualitys };
      Lampa.Player.play(video); Lampa.Player.playlist([video]);
      Lampa.Player.callback(function() { Lampa.Controller.toggle(controller_enabled); });
    }
  }

  function fixCards(json) { json.forEach(function(m) { m.background_image = m.picture; m.poster = m.picture; m.img = m.picture; m.name = Lampa.Utils.capitalizeFirstLetter(m.name).replace(/\&(.*?);/g, ''); }); }
  function hidePreview() { clearTimeout(preview_timer); if (preview_video) { var vid = preview_video.find('video'); var pausePromise; try { pausePromise = vid.pause() } catch(e) { } if (pausePromise !== undefined) { pausePromise.then(function(){}).catch(function(e){}); } preview_video.addClass('hide'); preview_video = false; } }
  function preview(target, element) {
    hidePreview();
    preview_timer = setTimeout(function() {
      if (!element.preview || !Lampa.Storage.field('sisi_preview')) return;
      var video = target.find('video'); var container = target.find('.sisi-video-preview');
      if (!video) {
        video = document.createElement('video'); container = document.createElement('div'); container.addClass('sisi-video-preview');
        container.style.position = 'absolute'; container.style.width = '100%'; container.style.height = '100%'; container.style.left = '0'; container.style.top = '0'; container.style.overflow = 'hidden'; container.style.borderRadius = '1em';
        video.style.position = 'absolute'; video.style.width = '100%'; video.style.height = '100%'; video.style.left = '0'; video.style.top = '0'; video.style.objectFit = 'cover';
        container.append(video); target.find('.card__view').append(container); video.src = element.preview;
        video.addEventListener('ended', function() { container.addClass('hide') }); video.load();
      }
      preview_video = container; var playPromise; try { playPromise = video.play() } catch(e) { }
      if (playPromise !== undefined) { playPromise.then(function(){}).catch(function(e){}); }
      container.removeClass('hide');
    }, 1500);
  }

  function fixList(list) { list = list.filter(isFreeVideo); list.forEach(function(a) { if (!a.quality && a.time) a.quality = a.time; }); return list; }

  function menu$2(target, card_data) {
    if (!card_data.bookmark) return;
    var cm = [{ title: !card_data.bookmark.uid ? 'В закладки' : 'Удалить из закладок' }];
    if (card_data.history_uid) cm.push({ title: 'Удалить из истории', history: true });
    if (card_data.related) cm.push({ title: 'Похожие', related: true });
    if (card_data.model) cm.push({ title: card_data.model.name, model: true });
    if (Lampa.Platform.is('android') && Lampa.Storage.field('player') !== 'inner') cm.push({ title: 'Плеер Lampa', lampaplayer: true });
    Lampa.Select.show({
      title: 'Меню', items: cm,
      onSelect: function onSelect(m) {
        if (m.model) Lampa.Activity.push({ url: Defined.localhost.replace('/sisi', '') + '/' + card_data.model.uri, title: 'Модель - ' + card_data.model.name, component: 'dashenka_skaz_view_' + Defined.use_api, page: 1 });
        else if (m.related) Lampa.Activity.push({ url: card_data.video + '&related=true', title: 'Похожие - ' + card_data.title, component: 'dashenka_skaz_view_' + Defined.use_api, page: 1 });
        else if (m.history) { Api.history(card_data, function(status) { Lampa.Noty.show('Успешно'); }); Lampa.Controller.toggle('content'); }
        else if (m.lampaplayer) { Lampa.Controller.toggle('content'); play(card_data); }
        else { Api.bookmark(card_data, !card_data.bookmark.uid, function(status) { Lampa.Noty.show('Успешно'); }); Lampa.Controller.toggle('content'); }
      },
      onBack: function onBack() { Lampa.Controller.toggle('content'); }
    });
  }

  var Utils = { sourceTitle: sourceTitle, play: play, fixCards: fixCards, preview: preview, hidePreview: hidePreview, fixList: fixList, menu: menu$2 };
  var menu$1;

  function ApiPWA() {
    var _this = this; var network = new Lampa.Reguest();
    this.menu = function(success, error) { if (menu$1) return success(menu$1); DotNet.invokeMethodAsync("JinEnergy", 'sisi', '').then(function(data) { if (data) { menu$1 = data; success(menu$1); } else error(data.msg); })["catch"](function() { error(); }); };
    this.view = function(params, success, error) { var u = this.account(Lampa.Utils.addUrlComponent(params.url, 'pg=' + (params.page || 1))); DotNet.invokeMethodAsync("JinEnergy", u.path, u.query).then(function(json) { if (json.list) { json.results = Utils.fixList(json.list); json.collection = true; json.total_pages = json.total_pages || 30; Utils.fixCards(json.results); delete json.list; success(json); } else error(); })["catch"](function() { error(); }); };
    this.bookmark = function(element, add, call) { call(true); };
    this.playlist = function(add_url_query, oncomplite, error) {
      var load = function load() {
        var status = new Lampa.Status(menu$1.length);
        status.onComplite = function(data) { var items = []; menu$1.forEach(function(m) { if (data[m.playlist_url] && data[m.playlist_url].results.length) items.push(data[m.playlist_url]); }); if (items.length) oncomplite(items); else error(); };
        menu$1.forEach(function(m) { var separator = m.playlist_url.indexOf('?') !== -1 ? '&' : '?'; var url_query = add_url_query.indexOf('?') !== -1 || add_url_query.indexOf('&') !== -1 ? add_url_query.substring(1) : add_url_query; var u = _this.account(m.playlist_url + separator + url_query); var b = false; var w = setTimeout(function() { b = true; status.error(); }, 1000 * 8); DotNet.invokeMethodAsync("JinEnergy", u.path, u.query).then(function(json) { clearTimeout(w); if (b) return; if (json.list) { json.title = Utils.sourceTitle(m.title); json.results = Utils.fixList(json.list); json.url = m.playlist_url; json.collection = true; json.line_type = 'none'; json.card_events = { onMenu: Utils.menu, onEnter: function(card, element) { Utils.hidePreview(); Utils.play(element); } }; Utils.fixCards(json.results); delete json.list; status.append(m.playlist_url, json); } else status.error(); })["catch"](function() { clearTimeout(w); status.error(); }); });
      };
      if (menu$1) load(); else _this.menu(load, error);
    };
    this.main = function(params, oncomplite, error) { this.playlist('', oncomplite, error); };
    this.search = function(params, oncomplite, error) { this.playlist('?search=' + encodeURIComponent(params.query), oncomplite, error); };
    this.qualitys = function(video_url, oncomplite, error) { var u = this.account(video_url + '&json=true'); DotNet.invokeMethodAsync("JinEnergy", u.path, u.query).then(oncomplite)["catch"](function(e) { error(); }); };
    this.clear = function() { network.clear(); };
  }

  var ApiPWA$1 = new ApiPWA(); var menu;

  function ApiHttp() {
    var _this = this; var network = new Lampa.Reguest();
    function send(url,success,error,body,options) {
      var methods=[],active=false,attempt=0;
      var android=!!(window.Android || window.AndroidJS ||
        (Lampa.Platform && Lampa.Platform.is && Lampa.Platform.is('android')) ||
        /Android/i.test(navigator.userAgent||''));
      var req=new Lampa.Reguest();
      if (android && typeof req.native==='function') methods.push('native');
      if (typeof req.silent==='function') methods.push('silent');
      if (!android && typeof req.native==='function') methods.push('native');
      function next(reason) {
        if (active) return;
        if (attempt>=methods.length) {active=true;return error(reason||'Ошибка HTTP');}
        var curr=++attempt;
        var timer=setTimeout(function () {if (!active && curr===attempt) next('тайм-аут');},11500);
        try {
          if (req.timeout) req.timeout(10500);
          req[methods[curr-1]](url,function (data) {
            if (active||curr!==attempt) return;
            clearTimeout(timer);
            if (typeof data==='string') {
              try {data=JSON.parse(data);}
              catch(e) {return next('некорректный JSON');}
            }
            if (!data||typeof data!=='object') return next('пустой ответ');
            active=true;success(data);
          },function (e) {
            if (active||curr!==attempt) return;
            clearTimeout(timer);
            next(e&&(e.message||e.status)||'ошибка сети');
          },body||false,options||{dataType:'text',timeout:10500});
        } catch(e) {clearTimeout(timer);next(e.message);}
      }
      next();
    }
    function relinkUrl(url) {
      if (typeof url !== 'string') return url;
      if (mode.id === 'skaz') return url;
      // The known original API hostname may appear in menus served by mirrors.
      return url.replace(/^https?:\/\/si\.skaz\.tv(?=\/|$)/i,
                         Defined.localhost.replace(/\/sisi\/?$/, ''));
    }
    this.menu = function(success, error) {
      if (menu) return success(menu);
      send(this.account(Defined.localhost), function(data) {
        if (!data || !Array.isArray(data.channels))
          return error(data && (data.denymsg || data.msg) || 'Сервер не отдал channels');
        menu = data.channels.map(function(m) {
          var o = {};
          Object.keys(m).forEach(function(k) {o[k] = m[k];});
          o.playlist_url = relinkUrl(m.playlist_url);
          return o;
        }).filter(function(m) {return !!m.playlist_url;});
        if (menu.length) success(menu);
        else error('Нет разделов');
      }, function () {error('Нет связи с ' + Defined.localhost);});
    };
    this.view = function(params, success, error) {
      var u = Lampa.Utils.addUrlComponent(params.url, 'pg=' + (params.page || 1));
      send(this.account(u), function(json) { if (json.accsdb) { error(); Lampa.Noty.show(json.denymsg || json.msg, {style: 'error', time: 8000}); } else if (json.list) { json.results = Utils.fixList(json.list); json.collection = true; json.total_pages = json.total_pages || 30; Utils.fixCards(json.results); delete json.list; success(json); } else error(); }, error);
    };
    this.bookmark = function(element, add, call) { var u = Defined.localhost + '/bookmark/' + (add ? 'add' : 'remove?id=' + element.bookmark.uid); send(this.account(u), function(e) { call(true); }, function() { call(false); }, JSON.stringify(element), { headers: { 'Content-Type': 'application/json' } }); };
    this.history = function(element, call) { var u = Defined.localhost + '/history/remove?id=' + element.history_uid; send(this.account(u), function(e) { call(true); }, function() { call(false); }); };
    this.account = function(u) {
      u = u.replace(/^[\?&]+/, '').replace(/[\?&]+$/, '');
      if (u.indexOf(Defined.localhost.replace('/sisi', '')) === -1 && window.location.hostname !== 'localhost') return u;
      var unic_id = Lampa.Storage.get('sisi_unic_id', ''); var uid = Lampa.Storage.get('lampac_unic_id', '');
      if (u.indexOf('box_mac=') === -1) u = Lampa.Utils.addUrlComponent(u, 'box_mac=' + unic_id);
      if (uid && u.indexOf('uid=') === -1) u = Lampa.Utils.addUrlComponent(u, 'uid=' + encodeURIComponent(uid));
      // Do not send unrelated Lampa profile identifiers to third-party APIs.
      return u;
    };
    this.playlist = function(add_url_query, oncomplite, error) {
      var load = function load() {
        var status = new Lampa.Status(menu.length);
        status.onComplite = function(data) {
          var items = [];
          menu.forEach(function(m) {
            if (data[m.playlist_url] && data[m.playlist_url].results.length) items.push(data[m.playlist_url]);
          });
          if (items.length) oncomplite(items);
          else {
            Lampa.Noty.show(mode.name+': сервер не вернул доступных роликов');
            error('Ролики отсутствуют или доступ ограничен');
          }
        };
        menu.forEach(function(m) {
          var separator = m.playlist_url.indexOf('?') !== -1 ? '&' : '?';
          var query = add_url_query.replace(/^[\\?&]+/, '');
          send(_this.account(m.playlist_url.replace(/[\\?&]+$/, '') + separator + query), function(json) {
            if (json.accsdb) {
              status.error();
              Lampa.Noty.show(json.denymsg || json.msg, {style: 'error', time: 8000});
            } else if (json.list) {
              json.title = Utils.sourceTitle(m.title);
              json.results = Utils.fixList(json.list);
              json.url = m.playlist_url;
              json.collection = true;
              json.line_type = 'none';
              json.card_events = {
                onMenu: Utils.menu,
                onEnter: function(card, element) { Utils.hidePreview(); Utils.play(element); }
              };
              Utils.fixCards(json.results);
              delete json.list;
              status.append(m.playlist_url, json);
            } else status.error();
          }, status.error.bind(status));
        });
      };
      if (menu) load(); else _this.menu(load, error);
    };
    this.main = function(params, oncomplite, error) { this.playlist('', oncomplite, error); };
    this.search = function(params, oncomplite, error) { this.playlist('?search=' + encodeURIComponent(params.query), oncomplite, error); };
    this.qualitys = function(video_url, oncomplite, error) {
      send(this.account(video_url + '&json=true'), function(json) {
        if (json.accsdb) {
          error();
          Lampa.Noty.show(json.denymsg || json.msg, {style: 'error', time: 8000});
        } else oncomplite(json);
      }, error);
    };
    this.clear = function() { network.clear(); };
  }

  var ApiHttp$1 = new ApiHttp(); var Api = ApiHttp$1;

  function Sisi(object) {
    var comp = new Lampa.InteractionMain(object);
    comp.create = function() { this.activity.loader(true); Api.main(object, this.build.bind(this), this.empty.bind(this)); return this.render(); };
    comp.empty = function(er) { var _this = this; var empty = new Lampa.Empty({ descr: typeof er == 'string' ? er : Lampa.Lang.translate('empty_text_two') }); Lampa.Activity.all().forEach(function(active) { if (_this.activity == active.activity) active.activity.render().find('.activity__body > div')[0].appendChild(empty.render(true)); }); this.start = empty.start.bind(empty); this.activity.loader(false); this.activity.toggle(); };
    comp.onMore = function(data) { Lampa.Activity.push({ url: data.url, title: data.title, component: 'dashenka_skaz_view_' + Defined.use_api, page: 2 }); };
    comp.onAppend = function(line, element) { line.onAppend = function(card) { var origFocus = card.onFocus; card.onFocus = function(target, card_data) { origFocus(target, card_data); Utils.preview(target, card_data); }; }; };
    return comp;
  }

  function View(object) {
    var comp = new Lampa.InteractionCategory(object); var menu;
    comp.create = function() {
      var _this = this;
      this.activity.loader(true);
      Api.view(object, function(data) {
        menu = data.menu;
        if (menu) { menu.forEach(function(m) { var spl = m.title.split(':'); m.title = spl[0].trim(); if (spl[1]) m.subtitle = Lampa.Utils.capitalizeFirstLetter(spl[1].trim().replace(/all/i, 'Любой')); if (m.submenu) { m.submenu.forEach(function(s) { s.title = Lampa.Utils.capitalizeFirstLetter(s.title.trim().replace(/all/i, 'Любой')); }); } }); }
        _this.build(data);
        comp.render().find('.category-full').addClass('mapping--grid cols--3');
        if (!data.results.length && object.url.indexOf('/bookmarks')) { Lampa.Noty.show('Удерживайте ОК на видео для добавления в закладки.', { time: 10000 }); }
      }, this.empty.bind(this));
    };
    comp.nextPageReuest = function(object, resolve, reject) { Api.view(object, resolve.bind(this), reject.bind(this)); };
    comp.cardRender = function(object, element, card) { card.onMenu = function(target, card_data) { return Utils.menu(target, card_data); }; card.onEnter = function() { Utils.hidePreview(); Utils.play(element); }; var origFocus = card.onFocus; card.onFocus = function(target, card_data) { origFocus(target, card_data); Utils.preview(target, element); }; };
    comp.filter = function() {
      if (menu) {
        var items = menu.filter(function(m) { return !m.search_on; });
        var search = menu.find(function(m) { return m.search_on; });
        if (!search) search = object.search_start;
        if (!items.length && !search) return;
        if (search) { Lampa.Arrays.insert(items, 0, { title: 'Найти', onSelect: function onSelect() { $('body').addClass('ambience--enable'); Lampa.Input.edit({ title: 'Поиск', value: '', free: true, nosave: true }, function (value) { $('body').removeClass('ambience--enable'); Lampa.Controller.toggle('content'); if (value) { var separator = search.playlist_url.indexOf('?') !== -1 ? '&' : '?'; Lampa.Activity.push({ url: search.playlist_url + separator + 'search=' + encodeURIComponent(value), title: 'Поиск - ' + value, component: 'dashenka_skaz_view_' + Defined.use_api, search_start: search, page: 1 }); } }); } }); }
        Lampa.Select.show({ title: 'Фильтр', items: items, onBack: function onBack() { Lampa.Controller.toggle('content'); }, onSelect: function onSelect(a) { menu.forEach(function(m) { m.selected = m == a ? true : false; }); if (a.submenu) { Lampa.Select.show({ title: a.title, items: a.submenu, onBack: function onBack() { comp.filter(); }, onSelect: function onSelect(b) { Lampa.Activity.push({ title: object.title, url: b.playlist_url, component: 'dashenka_skaz_view_' + Defined.use_api, page: 1 }); } }); } else { comp.filter(); } } });
      }
    };
    comp.onRight = comp.filter.bind(comp); return comp;
  }

  var Search = {
    title: 'Дашенька',
    search: function search(params, oncomplite) { Api.search(params, oncomplite); },
    onCancel: function onCancel() { Api.clear(); },
    params: { lazy: true, align_left: true, card_events: { onMenu: function onMenu() {} } },
    onMore: function onMore(params, close) { close(); var url = Lampa.Utils.addUrlComponent(params.data.url, 'search=' + encodeURIComponent(params.query)); Lampa.Activity.push({ url: url, title: 'Поиск - ' + params.query, component: 'dashenka_skaz_view_' + Defined.use_api, page: 2 }); },
    onSelect: function onSelect(params, close) { Utils.play(params.element); },
    onAppend: function onAppend(card) { card.render().addClass('card--collection'); }
  };

  function startPlugin() {
    window.dashenkaUnifiedAdapters[mode.id] = {
      menu: Api.menu.bind(Api),
      key: Defined.use_api,
      view: Api.view.bind(Api),
      play: function (element) { Utils.hidePreview(); Utils.play(element); },
      cardMenu: Utils.menu,
      format: Utils.sourceTitle
    };
    var unic_id = Lampa.Storage.get('sisi_unic_id', '');
    if (!unic_id) { unic_id = Lampa.Utils.uid(8).toLowerCase(); Lampa.Storage.set('sisi_unic_id', unic_id); }

    Lampa.Component.add('dashenka_skaz_' + Defined.use_api, Sisi);
    Lampa.Component.add('dashenka_skaz_view_' + Defined.use_api, View);

    if (mode.search) { try { Lampa.Search.addSource(Search); } catch(e) {} }

    function init() {

      if (Lampa.SettingsApi && Lampa.SettingsApi.addComponent && Lampa.SettingsApi.addParam && !window.sisi_add_param_ready) {
        window.sisi_add_param_ready = true;
        Lampa.SettingsApi.addComponent({ component: 'sisi', name: Lampa.Lang.translate('lampac_sisiname'), icon: "<svg width=\"200\" height=\"243\" viewBox=\"0 0 200 243\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M187.714 130.727C206.862 90.1515 158.991 64.2019 100.983 64.2019C42.9759 64.2019 -4.33044 91.5669 10.875 130.727C26.0805 169.888 63.2501 235.469 100.983 234.997C138.716 234.526 168.566 171.303 187.714 130.727Z\" stroke=\"currentColor\" stroke-width=\"15\"/></svg>" });
        Lampa.SettingsApi.addParam({ component: 'sisi', param: { name: 'sisi_preview', type: 'trigger', values: '', "default": true }, field: { name: 'Предпросмотр', description: 'Показывать предпросмотр при наведение на карточку' } });
        Lampa.SettingsApi.addParam({ component: 'sisi', param: { name: 'sisi_history', type: 'trigger', values: '', "default": true }, field: { name: 'История', description: 'Сохранять историю просмотров' } });
      }
    }

    if (window.appready) init();
    else Lampa.Listener.follow('app', function(e) { if (e.type == 'ready') init(); });
  }

  startPlugin();

    }

    // Cherry 0.13.81 — aawersom.github.io/cherry-plugin/plugin.js
    function installDashenkaCherry() {
  'use strict';



  // Build version (semantic) — shown ONLY in Lampa Settings → «Cherry · vX.Y.Z» so a TV can
  // confirm it loaded the latest plugin (Lampa caches plugins). Bump on every deploy:
  // patch (0.9.1→0.9.2) for fixes, minor (0.9.x→0.10.0) for features.
  var CHERRY_VERSION = '0.13.81';

  // ============================================================
  // CONFIG — user sets these after deploying their proxy
  // ============================================================
  var PROXY_URL = 'https://cherry-proxy.aawersom.workers.dev';
  // Secondary proxy on a self-hosted VPS (stable IP, unmetered bandwidth). Runs the Deno proxy
  // script (workers/cherry-proxy-deno) via systemd behind the server's Caddy/TLS. Used for sites
  // that block CF datacenter IPs + KVS sites whose CDN tokens are IP-bound (one stable egress IP).
  // Since 2026-11-04 the VPS also carries the owner's VPN: its address AND its own secret key live
  // on the device only (Lampa storage `cherry_vps_url` / `cherry_vps_key`) — this public file names
  // neither, and a server move needs no release. Empty = no VPS: its sites go through the CF worker.
  var PROXY_URL_2 = String(Lampa.Storage.get('cherry_vps_url', '') || '').replace(/\/+$/, '');
  // Tertiary proxy — VPS with rotating residential IPs (set to '' if not deployed)
  // Deploy workers/cherry-proxy-vps/index.js on Beget VPS, then fill in your IP:PORT
  var PROXY_URL_3 = '';
  // Val.town free HTTP val (workers/cherry-proxy-valtown/main.ts) — its egress IP passes
  // Cloudflare's bot-challenge (like Deno did) where the VPS/CF datacenter IPs get a
  // "Just a moment" 403. Used ONLY for spankbang's light LISTING (KB) — keeps usage far
  // under the free tier; spankbang video stays off it (and is broken anyway / needs a browser).
  var PROXY_URL_VT = 'https://aawersom--0d56e6a4635611f1a1321607ee4eb77e.web.val.run';
  var PROXY_URL_VT_HOSTS = {
    'ru.spankbang.com': 1, 'spankbang.com': 1, 'www.spankbang.com': 1
  };

  var PROXY_URL_2_HOSTS = {
    // xnxx: CF Worker IPs blocked at ASN level; Deno works
    'xnxx.com': 1, 'www.xnxx.com': 1,
    // xvideos: the page is native first; its proxy fallback went to CF, whose Accept-Language is Russian → xvideos served
    // machine-translated titles (CF 1637 Cyrillic words vs VPS 0, 2026-10-12). The VPS asks for English. HLS stays raw.
    'xvideos2.com': 1, 'www.xvideos2.com': 1, 'xvideos.com': 1, 'www.xvideos.com': 1,
    // youjizz: rate-limits CF datacenter IPs (page + all *.youjizz.com CDN via regex below)
    'www.youjizz.com': 1, 'youjizz.com': 1,
    // hqporner: CF datacenter IPs are intermittently blocked (catalog drops to 0).
    // Streams are on mydaddy.cc / *.bigcdn.cc (both already → VPS), so page+stream
    // co-locate on the VPS egress IP.
    'hqporner.com': 1, 'www.hqporner.com': 1,
    // tizam.org: rate-limits rapid sequential CF datacenter requests
    'tv4.tizam.org': 1,
    // pornone/porntrex: Deno — KVS IP-bound tokens require page+CDN on same fixed IP
    'pornone.com': 1, 'www.pornone.com': 1,
    'porntrex.com': 1, 'www.porntrex.com': 1,
    // pornve: KVS get_file token is IP-bound and its host sends no CORS — the inner player
    // needs the proxy, so page + get_file must leave from the SAME fixed IP (2026-10-10)
    'pornve.com': 1, 'www.pornve.com': 1,
    // 3movs: same as pornve — IP-bound get_file, no CORS on its host
    'www.3movs.com': 1, '3movs.com': 1,
    // eporner: SOCKS5 instability — revert to Deno
    'www.eporner.com': 1,
    // spankbang: now routed to Val.town (PROXY_URL_VT) — the VPS datacenter IP gets
    // Cloudflare's "Just a moment" 403; Val.town's IP passes it. (Was here on Deno.)
    // mydaddy.cc: bigcdn tokens IP-bound to mydaddy.cc fetch IP — must use same proxy as bigcdn
    'mydaddy.cc': 1,
    // bigcdn.cc all subdomains covered by /\.bigcdn\.cc$/ regex in buildProxyUrl
    // perfektdamen KVS CDN — IP-bound tokens require consistent egress IP
    'www.perfektdamen.co': 1,
    // ebun's player embed + stream host: the get_file v-acctoken is bound to the IP that
    // fetched the EMBED, and the CDN rejects any foreign Referer (403 for the WebView's
    // lampa.mx). VPS = one stable IP for embed + stream, and the proxy sends no Referer.
    '666-emded.com': 1,
    // ebun's own pages (listing www1., video pages x.ebun.top): 403 to the home VPN exit (TV 2026-11-18) → their
    // fallback went to the CF worker while the embed + stream sat on the VPS → 403 on the stream. All of ebun on the VPS.
    'www1.ebun.tv': 1, 'x.ebun.top': 1,
    // pornhub video PAGE (2026-09-05): the flashvars are HLS-only now and the SEGMENT tokens
    // (ipa=1) are bound to the IP that fetched the page. The CF worker's egress differs
    // between requests → 470 on every segment (playlist loads, video never starts). The VPS
    // is one IP for page + playlist + segments and rewrites the m3u8 (*.phncdn.com is routed
    // here too — regex below). The webmasters API stays on the device IP (thumbs IP-bound).
    'www.pornhub.com': 1, 'rt.pornhub.com': 1,
    // familyporn: its get_file (IP-bound KVS token) 302s to a CDN that rejects hosting-range
    // IPs (stand: 403; via the VPS with page + stream on one IP: 206). Page + stream here.
    'familyporn.tv': 1,
    // huyamba: mobile UAs are 302'd into a dead mobile mirror (rt.huyamba.xyz) — the VPS
    // fetches with a desktop UA. Its get_file token is NOT IP-bound (stream stays raw).
    'play.huyamba.mobi': 1,
    // xhamster: the device's native fetch of listings trips on HTTP 103 (Early Hints) and the
    // CF worker got a 503 from it once; the VPS is steady. Only the PAGE host — the HLS stream
    // (video-nss.xhcdn.com) is not IP-bound and stays raw.
    'ru.xhamster.com': 1, 'xhamster.com': 1
    // NB: hellporno stays on CF (Deno returns 0 cards for it even when up; CF gives 60).
    // hqporner is blocked on CF datacenter IPs and Deno doesn't help — it needs a
    // residential route (PROXY_URL_3). Neither is routed to Deno.
  };

  // Domains that need residential IP — routed via PROXY_URL_3 when available
  var PROXY_URL_3_HOSTS = {
    'www.pornhub.com': 1,
    'rt.pornhub.com': 1
  };

  function getProxyKey() {
    return Lampa.Storage.get('cherry_proxy_key', '1206');
  }
  // The VPS has a key of its own (not an open proxy on a server shared with a VPN); the others keep the default.
  function _keyFor(base) {
    return base === PROXY_URL_2 ? Lampa.Storage.get('cherry_vps_key', '') : getProxyKey();
  }

  // ============================================================
  // PROXY HELPERS
  // ============================================================

  /** @param {string} url @param {string=} referer @returns {string} */
  function buildProxyUrl(url, referer, forceCF) {
    var base = PROXY_URL;
    // forceCF: failover path — ignore secondary routing, go straight to the CF worker.
    if (!forceCF) {
      if (PROXY_URL_VT) {
        try { if (PROXY_URL_VT_HOSTS[new URL(url).hostname]) base = PROXY_URL_VT; } catch (e) {}
      }
      if (base === PROXY_URL && PROXY_URL_3) {
        try { if (PROXY_URL_3_HOSTS[new URL(url).hostname]) base = PROXY_URL_3; } catch (e) {}
      }
      if (base === PROXY_URL && PROXY_URL_2) {
        try {
          var h = new URL(url).hostname;
          // Registered-domain regexes co-locate a site's page + its stream-CDN
          // subdomains on the same VPS egress IP. KVS/CDN tokens are IP-bound: if the
          // page is fetched from the VPS but the stream CDN goes via CF (different IP),
          // the token mismatches → 410/buffering. youjizz streams on *.youjizz.com
          // (e.g. cdne-mobile.youjizz.com); porntrex streams on *.cdntrex.com.
          if (PROXY_URL_2_HOSTS[h] || /\.bigcdn\.cc$/.test(h) || /(?:^|\.)pornone\.com$/.test(h) ||
              /(?:^|\.)youjizz\.com$/.test(h) || /\.cdntrex\.com$/.test(h) || /(?:^|\.)tnaflix\.com$/.test(h) ||
              /(?:^|\.)phncdn\.com$/.test(h)) base = PROXY_URL_2;   // pornhub HLS: same IP as its page (see PROXY_URL_2_HOSTS)
        } catch (e) {}
      }
    }
    return _proxyVia(base, url, referer);
  }

  /** @param {string} base proxy origin @param {string} url @param {string=} referer @returns {string} */
  function _proxyVia(base, url, referer) {
    var key = _keyFor(base);
    var p = base + '/proxy?url=' + encodeURIComponent(url);
    if (key)     p += '&key=' + encodeURIComponent(key);
    if (referer) p += '&referer=' + encodeURIComponent(referer);
    return p;
  }

  // A saved card's poster may be a VPS-proxied link, which carries this device's VPS address and key — and saved cards
  // go to the synced bucket and to every device on the PIN. Kept as `vps:` + the path without the key, rebuilt on read
  // with the reading device's VPS (its raw link where there is none).
  var _VPS_TAG = 'vps:';
  function _thumbStore(u) {
    u = String(u || '');
    if (!PROXY_URL_2 || u.indexOf(PROXY_URL_2 + '/proxy?') !== 0) return u;
    return _VPS_TAG + u.slice(PROXY_URL_2.length).replace(/&key=[^&]*/, '');
  }
  function _thumbLoad(u) {
    u = String(u || '');
    if (u.indexOf(_VPS_TAG) !== 0) return u;
    var rest = u.slice(_VPS_TAG.length);
    if (PROXY_URL_2) return PROXY_URL_2 + rest + '&key=' + encodeURIComponent(_keyFor(PROXY_URL_2));
    var m = rest.match(/[?&]url=([^&]*)/);
    return m ? decodeURIComponent(m[1]) : '';
  }

  // True when this URL is routed to a SECONDARY proxy (Deno/VPS), so a failover to
  // the primary CF worker is meaningful (e.g. when Deno is over-quota / 503).
  function _hasProxyFailover(url, referer) {
    return buildProxyUrl(url, referer) !== buildProxyUrl(url, referer, true);
  }

  // Hosts that block the device's home IP (so on Android the native device-IP fetch
  // returns empty/challenge) AND whose stream co-locates with the page proxy — so we
  // can safely force BOTH page and stream through the proxy on Android without an
  // IP-affinity mismatch. hqporner → VPS (its bigcdn stream is already VPS-routed);
  // hellporno → CF (page + get_file stream share the same host). NOT general: sites
  // whose CDN lives on a separate unrouted domain (xnxx-cdn, youjizz CDN) must stay
  // native device-IP for page+stream, so they are deliberately excluded.
  // Hosts proxied on Android ONLY when Lampa's inner player is selected (see _forceProxyAndroid).
  var _ANDROID_INNER_PROXY = {
    'pornve.com': 1, 'www.pornve.com': 1,
    'www.3movs.com': 1, '3movs.com': 1,
    'pornone.com': 1, 'www.pornone.com': 1
  };

  var _ANDROID_FORCE_PROXY = {
    'hqporner.com': 1, 'www.hqporner.com': 1,
    // hqporner's player embed (mydaddy.cc) + its CDN (*.bigcdn.cc) block the device home IP
    // (mydaddy returns a 181-byte stub → no stream → "doesn't open"). Force both through the
    // proxy so the embed loads AND the bigcdn mp4 token co-locates on the same proxy IP.
    'mydaddy.cc': 1,
    'hellporno.com': 1, 'www.hellporno.com': 1,
    // lenporno + eporner: the device-IP native fetch of the PAGE gets redirected/blocked
    // (lenporno → mirror redirect, 0 cards; eporner → 369-byte block, no stream hash), but
    // the page loads via the proxy. Only the page host is forced — their stream CDNs
    // (cdnv365 / eporner CDN) are on separate hosts → stay raw device-IP (signed-token,
    // not IP-bound) so playback still works.
    'www.lenporno.net': 1, 'lenporno.net': 1,
    'www.eporner.com': 1, 'eporner.com': 1,
    // ebun: the 666-emded.com embed issues an IP-bound stream token and its CDN rejects
    // foreign Referers — the inner WebView player (Referer lampa.mx) got 403 while the
    // external player played. Forcing embed + get_file through the proxy (→ VPS) gives one
    // IP for both and a Referer-less fetch. Stand: inner player currentTime > 0.
    '666-emded.com': 1,
    // ebun's pages too (403 to the home VPN exit, 2026-11-18): page, embed and stream all on the VPS, one IP
    'www1.ebun.tv': 1, 'x.ebun.top': 1,
    // huyamba: the device (mobile UA) is redirected to the dead rt.huyamba.xyz → 0 cards
    // natively; via the proxy (desktop UA) the listing loads. Stream token not IP-bound.
    'play.huyamba.mobi': 1,
    // xhamster: native listing fetch fails intermittently (HTTP 103 Early Hints surfaces as an
    // error) → page via the proxy (VPS). HLS stream host stays raw (token not IP-bound).
    'ru.xhamster.com': 1, 'xhamster.com': 1,
    // ebalovo: the brand domain 301s mobile UAs to a mobile mirror whose stream tokens 404, and
    // even desktop-mirror tokens are UA-bound (404 with the WebView/ExoPlayer UA). All page
    // fetches are on the brand domain (cards are normalised to it) → proxied here with a
    // desktop UA; the stream itself is proxied via the adapter's `androidProxyStream` flag
    // (the mirror host rotates, so no host entry can name it).
    'www.ebalovo.porn': 1,
    // lenkino: same family as ebalovo (UA-bound tokens, mobile mirror) — page here, stream via
    // the adapter's androidProxyStream flag.
    'www.lenkino.adult': 1,
    // lenkino's newer videos play in an embed of ebalovo's engine — the same UA-bound tokens
    'www.ebembed.in': 1,
    // porno666: get_file tokens are IP-bound and the CDN 403s foreign Referers (ebun's farm) —
    // page and get_file share this host, so both go through the proxy with no Referer.
    'porno666.link': 1,
    // familyporn: the device's get_file → CDN redirect answered 403 on the stand's hosting IP;
    // page + get_file share this host, so both go through the VPS (one IP for the token).
    'familyporn.tv': 1,
    // spankbang: Cloudflare challenges the device home IP too → force the page through
    // the proxy (routes to Val.town via PROXY_URL_VT, which passes the challenge).
    'ru.spankbang.com': 1, 'spankbang.com': 1, 'www.spankbang.com': 1,
    // porntrex: the device native fetch returns a degraded page (empty card titles → Lampa
    // shows the "add to favorites" fallback) and the KVS get_file stream token is bound to
    // that device IP → no playback. Browser (proxy→VPS) works. porntrex's get_file stream is
    // on the SAME host (www.porntrex.com), so forcing the page → VPS co-locates page+stream
    // on one IP, matching the working browser path.
    'www.porntrex.com': 1, 'porntrex.com': 1
    // pornhub is deliberately NOT here: its webmasters API (www.pornhub.com) returns JSON and
    // works on the device IP — routing it through the residential proxy returns an empty catalog.
    // Only the *.phncdn.com stream CDN is auto-forced (suffix match below); the video PAGE is
    // proxied EXPLICITLY in pornhub.getStream() with referer=www.pornhub.com so the page + m3u8 +
    // segments all exit from the SAME proxy IP (ipa=1 token) while the catalog stays device-IP.
  };
  // Stream hosts that throttle ordinary IPs while the CF edge reads them at full speed. tizam (video1…5.tizam.cc)
  // gives the TV 0.8–1.1 Mbit/s after a short burst (its line does 14.8), the VPS ~4, the CF worker 21.5 sustained
  // (2026-10-13) — 2-hour films at 0.7 Mbit/s stalled. The files carry no IP-bound token, so CF is a preference, not a
  // requirement: CF not answering (daily quota spent, worker down) → the direct URL, as before (playVideo _cfCheck).
  function _cfFaster(url) {
    try { return /(^|\.)tizam\.cc$/.test(new URL(url).hostname); } catch (e) { return false; }
  }
  var _cfDownUntil = 0;   // CF failed a stream probe: skip it (no 4-second wait per play) for the next 10 min
  // With an EXTERNAL player (MX) these channels leave the TV directly — page natively, stream raw — instead of through
  // the VPS. Owner's TV, 2026-11-18: the router sends Cherry's domains through a VPN with ONE fixed exit, so page and
  // stream share an IP (their IP-bound tokens hold), and video stays off the VPS, which sits behind Cloudflare now.
  // Measured on the TV: porntrex (85 titled cards), familyporn, perfektdamen (raw HLS) play directly. The inner player
  // keeps the VPS (these CDNs send no CORS). Not here, with the reason: pornhub (the page natively = age gate, no
  // flashvars), ebun (403 to the VPN exit), hqporner (0 cards from the native page), tnaflix (the Lampa app
  // percent-encodes the token's comma for MX → 403; needs the proxy either way). A failed native page still falls back
  // to the proxy and the stream follows it (_fallbackBase).
  var _ANDROID_DIRECT_EXT = {
    'porntrex.com': 1, 'www.porntrex.com': 1,
    'familyporn.tv': 1,
    'www.perfektdamen.co': 1
  };
  function _directExt(url) {
    try { return _isAndroid() && !_innerPlayerSelected() && !!_ANDROID_DIRECT_EXT[new URL(url).hostname]; } catch (e) { return false; }
  }
  function _forceProxyAndroid(url) {
    try {
      var h = new URL(url).hostname;
      if (_directExt(url)) return false;
      if (_ANDROID_FORCE_PROXY[h]) return true;
      // pornhub stream CDN subdomains vary (em-h, im-h, ev-h, hm-h…) on *.phncdn.com — suffix
      // match so the m3u8 + segments route through the proxy. pornhub.com is intentionally NOT
      // matched here: the catalog API (www.pornhub.com) must stay on the device IP, and the
      // video PAGE is proxied explicitly in getStream (with referer) — see the map comment.
      if (/(^|\.)phncdn\.com$/.test(h)) return true;
      // hqporner CDN: *.bigcdn.cc (s1, s42…) — proxy the mp4 too so it co-locates on the VPS
      // egress IP with the mydaddy.cc embed fetch (bigcdn token is bound to that IP).
      if (/(^|\.)bigcdn\.cc$/.test(h)) return true;
      // CORS-only hosts: their CDN sends no Access-Control-Allow-Origin, which only Lampa's INNER player
      // needs (crossorigin <video>). With the inner player, page AND stream (pornone's CDN sNNNN.pornone.com
      // included) go through the VPS together — one egress IP for the IP-bound token, plus the proxy's CORS.
      // With an external player (MX) both stay on the device IP: the token still matches and MX reads the
      // CDN at full speed instead of the VPS's ~5.7 Mbit/s (TV 2026-10-11: pornone 17 s start via the VPS).
      if (_innerPlayerSelected() && (_ANDROID_INNER_PROXY[h] || /(^|\.)pornone\.com$/.test(h))) return true;
    } catch (e) {}
    return false;
  }

  function _innerPlayerSelected() {
    try { return Lampa.Storage.get('player', 'inner') === 'inner'; } catch (e) { return true; }
  }

  function _isAndroid() {
    try {
      return !!(window.Lampa && window.Lampa.Platform &&
                typeof window.Lampa.Platform.is === 'function' &&
                window.Lampa.Platform.is('android'));
    } catch (e) { return false; }
  }

  function _nativeFetch(url) {
    return new Promise(function(resolve, reject) {
      var req = new window.Lampa.Reguest();
      req.native(url, function(data) {
        resolve(typeof data === 'object' ? JSON.stringify(data) : String(data));
        req.clear();
      }, function(err) {
        req.clear();
        reject(err);
      }, false, { dataType: 'text', timeout: 4000, headers: { 'Accept-Language': 'en-US,en;q=0.9,ru;q=0.8' } });   // original titles: sites translate into the asked language (xnxx)
    });
  }

  // Every proxy request is bounded: a hung proxy/CDN used to leave the spinner forever (only the
  // native path had a timeout). Covers headers AND body; rejects Error('HTTP n') carrying `.body`
  // (status-tolerant callers still get the page) or Error('timeout').
  var FETCH_TIMEOUT_MS = 15000;
  function _getText(u, opts) {
    return new Promise(function (resolve, reject) {
      var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
      var o = opts || {};
      if (ctl) o.signal = ctl.signal;
      var timer = setTimeout(function () {
        try { if (ctl) ctl.abort(); } catch (e) {}
        reject(new Error('timeout'));
      }, FETCH_TIMEOUT_MS);
      fetch(u, o).then(function (r) {
        return r.text().then(function (t) {
          clearTimeout(timer);
          if (r.ok) return resolve(t);
          var err = new Error('HTTP ' + r.status);
          err.body = t;
          reject(err);
        });
      }).catch(function (e) { clearTimeout(timer); reject(e); });
    });
  }

  // Can this URL deliver bytes? GET with a 2-byte Range (a CDN that refuses the token answers 4xx
  // before any body), bounded like every request; the body is dropped, never read.
  function _probeOk(u, ms) {
    return new Promise(function (resolve) {
      var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
      var timer = setTimeout(function () { try { if (ctl) ctl.abort(); } catch (e) {} resolve(false); }, ms || FETCH_TIMEOUT_MS);
      fetch(u, { headers: { Range: 'bytes=0-1' }, signal: ctl ? ctl.signal : undefined }).then(function (r) {
        clearTimeout(timer);
        try { if (ctl) ctl.abort(); } catch (e) {}
        resolve(r.ok);
      }, function () { clearTimeout(timer); resolve(false); });
    });
  }

  // Short page cache: one view used to download the same page three times (getStream, the
  // related probe, then the «Похожие» grid) — slower, and enough to trip a site's rate limit
  // (pornhub, 2026-10-08). Same url+referer within 3 min shares one request; failures are not kept.
  // A RETRY that expects a different body (bot page, other signing) must call _cherryFetchNow —
  // through the cache it would get the same page back.
  var HTML_CACHE_MS = 180000, HTML_CACHE_MAX = 6, _htmlCache = {}, _htmlOrder = [];

  // Monotonic count of page requests that FAILED (network, timeout, proxy/site 5xx / 403 …) —
  // a 404/410 is an answer, not a failure. Adapters swallow errors into an empty list (72
  // `.catch(→ {items:[]})`), so a dead connection looked like «ничего не найдено»; _gridLoad
  // compares this counter before/after a load to tell «error, retry» from «really empty».
  var _netFails = 0;
  function _countFail(err) {
    if (!/^HTTP 4(04|10)$/.test((err && err.message) || '')) _netFails++;
    throw err;
  }

  /** @param {string} url @param {string=} referer @returns {Promise<string>} */
  function cherryFetch(url, referer) {
    var key = url + '|' + (referer || ''), hit = _htmlCache[key];
    if (hit && Date.now() - hit.t < HTML_CACHE_MS) {
      if (hit.fb) _noteFallback(url, referer);   // a cached fallback page still binds its video to the proxy
      return hit.p;
    }
    var entry = { t: Date.now() };
    var p = entry.p = _cherryFetchNow(url, referer, entry);
    _htmlCache[key] = entry;
    _htmlOrder = _htmlOrder.filter(function (k) { return k !== key; });
    _htmlOrder.push(key);
    while (_htmlOrder.length > HTML_CACHE_MAX) delete _htmlCache[_htmlOrder.shift()];
    p.catch(function () { if (_htmlCache[key] && _htmlCache[key].p === p) delete _htmlCache[key]; });
    return p.catch(_countFail);
  }

  // ---- Route follow-up (Android) ----
  // A native page fetch that fails (device IP blocked, 4 s timeout on a slow line) is served through the proxy
  // instead. The stream must then leave from that proxy too: KVS/CDN tokens are bound to the IP that fetched the
  // page, and a raw stream from the device IP gets 403 — «иногда не открывается». Each fallback is recorded with
  // its site and proxy origin; playVideo routes the stream of the SAME site through that origin.
  var _fallbacks = [], _fallbackSeq = 0;
  function _siteOf(u) {
    try { return new URL(u).hostname.split('.').slice(-2).join('.'); } catch (e) { return ''; }
  }
  function _noteFallback(url, referer) {
    var base = buildProxyUrl(url, referer).split('/proxy?')[0];
    _fallbacks.push({ seq: ++_fallbackSeq, site: _siteOf(url), base: base });
    if (_fallbacks.length > 20) _fallbacks.shift();
    return base;
  }
  /** Proxy origin of the latest fallback after `seq0` for the site of any of `urls`, else null. */
  function _fallbackBase(seq0, urls) {
    var sites = urls.map(_siteOf).filter(Boolean);
    for (var i = _fallbacks.length - 1; i >= 0 && _fallbacks[i].seq > seq0; i--) {
      if (sites.indexOf(_fallbacks[i].site) >= 0) return _fallbacks[i].base;
    }
    return null;
  }
  // ---- end route follow-up ----

  function _cherryFetchNow(url, referer, entry) {
    if (_isAndroid()) {
      // Sites that block the device home IP → fetch the page via the proxy (clean IP)
      // instead of native, so it co-locates with the (also proxied) stream.
      if (_forceProxyAndroid(url)) return _proxyText(url, referer);
      return _nativeFetch(url).catch(function () {
        var base = _noteFallback(url, referer);
        if (entry) entry.fb = base;
        return _proxyText(url, referer);
      });
    }
    return _proxyText(url, referer);
  }

  // Proxy GET → text, with one secondary→CF failover. If the URL routes to a secondary
  // proxy (VPS) and that fails (down, timeout), retry via the CF worker so a dead
  // secondary proxy doesn't take down its channels.
  function _proxyText(url, referer) {
    return _getText(buildProxyUrl(url, referer)).catch(function(err) {
      if (!_hasProxyFailover(url, referer)) throw err;
      return _getText(buildProxyUrl(url, referer, true));
    });
  }

  /**
   * Status-tolerant fetch: returns body text regardless of HTTP status.
   * Needed for sites (e.g. 3movs) that serve a valid full page body with a
   * 404 status header on category pagination (page > 1).
   * @param {string} url @param {string=} referer @returns {Promise<string>}
   */
  function _fetchAny(url, referer) {
    if (_isAndroid()) {
      return _nativeFetch(url).catch(function () {
        _noteFallback(url, referer);
        return _proxyTextAny(url, referer);
      }).catch(_countFail);
    }
    return _proxyTextAny(url, referer).catch(_countFail);
  }

  // Status-tolerant proxy GET with the same failover as _proxyText: a non-2xx page is still
  // returned (its body), a network error / timeout is not.
  function _proxyTextAny(url, referer) {
    function bodyOf(err) { if (err && err.body != null) return err.body; throw err; }
    return _getText(buildProxyUrl(url, referer)).catch(function (err) {
      if (_hasProxyFailover(url, referer)) return _getText(buildProxyUrl(url, referer, true)).catch(bodyOf);
      return bodyOf(err);
    });
  }

  /**
   * POST via proxy using native fetch (Lampa.Reguest does not expose POST).
   * @param {string} url
   * @param {string} body  application/x-www-form-urlencoded string
   * @returns {Promise<string>}
   */
  function cherryPost(url, body) {
    return _getText(buildProxyUrl(url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body
    }).catch(_countFail);
  }

  /**
   * POST a JSON body DIRECTLY to a worker-origin URL (NOT wrapped in /proxy?url=).
   * Used by Sync for `${PROXY_URL}/favs` — the worker is CORS-open (sends `*`),
   * so a plain fetch works on web/TV. On Android plain fetch may be blocked, so
   * fall back to Lampa.Reguest's native POST when available.
   * @param {string} url   absolute worker URL (already carries pin/key params)
   * @param {Object} obj   JSON-serialisable body
   * @returns {Promise<Object>}  parsed JSON response
   */

  // Picks the best available quality URL (highest numeric label wins).
  function bestQualityUrl(quality) {
    var keys = Object.keys(quality || {});
    if (!keys.length) return '';
    var best = 0, bestUrl = '';
    keys.forEach(function (k) {
      var n = parseInt(k, 10) || 0;
      if (n > best) { best = n; bestUrl = quality[k]; }
    });
    return bestUrl || quality[keys[0]];
  }

  // Track blob URLs created by proxyM3u8 so they can be revoked on player close.
  var _blobUrls = [];

  // Related video panel state (REQ-4).
  var _relatedGeneration = 0;
  var _pendingRelated    = [];   // non-empty marker that page-1 related exists
  var _relatedSrc        = null;
  var _relatedVideo      = null; // the video whose related grid we push on close

  // Watch-history state: Cherry videos played in this session by their Lampa timeline hash. Every position Lampa
  // saves for such a hash is mirrored into Hist (the Timeline listener in init).
  var _histByHash = {};

  // RESUME surface: every position Lampa saves passes through Lampa.Timeline.update, which announces it here —
  // the inner player while playing (saveTimeView), an external player on return (the Lampa app calls
  // Timeline.update with MX's position; no player events fire for MX, so «Продолжить» used to stay at 0),
  // another device. Positions of Cherry videos are mirrored into Hist («Продолжить», on-card progress bars).
  function _followTimeline() {
    if (Lampa.Timeline && Lampa.Timeline.listener && Lampa.Timeline.listener.follow) {
      Lampa.Timeline.listener.follow('update', function (e) {
        var d = e && e.data, video = d && _histByHash[d.hash];
        if (!video || !d.road) return;
        if (d.road.time > 0 || d.road.duration > 0) Hist.mark(video, d.road.time || 0, d.road.duration || video.duration || 0);
      });
    }
  }

  // Fetches an HLS m3u8 through the proxy and rewrites all non-comment lines:
  //   - Sub-playlist lines (.m3u8) → recursively proxied → inner blob URL
  //   - Segment lines (.ts, etc.) → direct proxy URL
  // Handles multi-level HLS (master → index → segments) so hls.js resolves
  // segment paths against a blob URL that already has correct proxied paths.
  function proxyM3u8(m3u8Url, referer) {
    if (_isAndroid()) return Promise.resolve(m3u8Url);
    return cherryFetch(m3u8Url, referer).then(function (content) {
      var basePath = m3u8Url.split('?')[0];
      var baseUrl = basePath.substring(0, basePath.lastIndexOf('/') + 1);

      var lines = content.split('\n');
      var promises = lines.map(function (line) {
        var l = line.trim();
        if (!l || l[0] === '#') return Promise.resolve(line);
        var abs = (l.indexOf('http') === 0) ? l : baseUrl + l;
        // Sub-playlist: proxy recursively so its segments are also rewritten.
        if (/\.m3u8/.test(abs.split('?')[0])) {
          return proxyM3u8(abs, referer).catch(function () {
            return buildProxyUrl(abs, referer);
          });
        }
        return Promise.resolve(buildProxyUrl(abs, referer));
      });

      return Promise.all(promises).then(function (rewrittenLines) {
        var blob = new Blob([rewrittenLines.join('\n')], { type: 'application/vnd.apple.mpegurl' });
        var blobUrl = URL.createObjectURL(blob);
        _blobUrls.push(blobUrl);
        return blobUrl;
      });
    });
  }

  // ============================================================
  // SOURCES — adapters register here
  // ============================================================

  /**
   * @typedef {Object} VideoCard
   * @property {string} id
   * @property {string} source
   * @property {string} title
   * @property {string} thumb
   * @property {string} url
   * @property {number} [duration]
   * @property {number} [views]
   */

  /**
   * @typedef {Object} BrowseResult
   * @property {VideoCard[]} items
   * @property {number} total_pages
   */

  /**
   * @typedef {Object} StreamResult
   * @property {string} url
   * @property {Object.<string,string>} quality  e.g. { '1080p': 'https://...' }
   */

  /**
   * @typedef {Object} SourceAdapter
   * @property {string} id
   * @property {string} name
   * @property {string} host
   * @property {function(string, number): Promise<BrowseResult>} search
   * @property {function(string, number): Promise<BrowseResult>} browse
   * @property {function(VideoCard): Promise<StreamResult>}     getStream
   */

  /** @type {SourceAdapter[]} */
  var SOURCES = [
    // Adapters are defined at the bottom of this file and push themselves here.
  ];

  // ============================================================
  // FAVORITES  (timestamped records + tombstones, for cross-device sync)
  // ============================================================
  // Storage key `cherry_favs` now holds an array of RECORDS:
  //   { id, source, title, thumb, url, duration, views, added, deleted }
  // A record is ACTIVE when added > deleted. Deleting keeps the record and
  // stamps `deleted` (a tombstone) so a later remote pull can't resurrect it
  // and so last-write-wins merges resolve deterministically across devices.
  // The PUBLIC API (all/has/toggle) keeps its old contract — callers
  // (_gridLoad is_favorites path, cardRender, onMenu) are unchanged.
  var Fav = {
    _key: 'cherry_favs',

    /**
     * Raw record array, migrating the legacy plain-item format on first read.
     * Legacy items lack `added`/`deleted`; wrap each as {added:1, deleted:0}.
     * added=1 ("old, low priority") loses to any real remote action's Date.now()
     * stamp, so a deletion made on another device wins after a sync.
     * @returns {Array}
     */
    _records: function () {
      var list = Lampa.Storage.get(this._key, []);
      if (!Array.isArray(list)) return [];
      var migrated = false;
      // Search-query records share the sync bucket; a v0.13.27-or-older device merges them in
      // as favorites — drop them here so they never show as cards (and heal such a device).
      var n = list.length;
      list = list.filter(function (v) { return v && v.id != null && v.source !== _RECENT_SRC; });
      if (list.length !== n) migrated = true;
      var recs = list.map(function (v) {
        var t = _thumbStore(v.thumb);
        if (t !== (v.thumb || '') && v.thumb) { v.thumb = t; migrated = true; }   // a VPS link saved before v0.13.74
        if (typeof v.added === 'number' && typeof v.deleted === 'number') return v;
        migrated = true;
        return {
          id:       v.id,
          source:   v.source,
          title:    v.title    || '',
          thumb:    v.thumb    || '',
          url:      v.url      || '',
          duration: v.duration || 0,
          views:    v.views    || 0,
          added:    1,
          deleted:  0
        };
      });
      if (migrated) Lampa.Storage.set(this._key, recs);
      return recs;
    },

    /** @returns {VideoCard[]} ACTIVE records mapped to the card shape. */
    all: function () {
      // Newest first by `added`, regardless of how a record arrived: local toggles unshift,
      // but _merge APPENDS records pulled from another device — without this sort a video
      // favorited elsewhere landed at the very bottom of the grid ("не появился").
      return this._records()
        .filter(function (r) { return r.added > r.deleted; })
        .sort(function (a, b) { return (b.added || 0) - (a.added || 0); })
        .map(function (r) {
          return {
            id:       r.id,
            source:   r.source,
            // Repaired on read, never rewritten: cards saved before the parser fixes keep
            // «&#039;» / mojibake in the bucket, and rewriting them would race other devices' LWW.
            title:    _cleanTitle(r.title),
            // Legacy records saved before v0.13.11 may hold the unsubstituted xvideos/xnxx
            // hover template (…/xv_THUMBNUM_t.jpg) — a 404 as a poster. Normalize on read.
            thumb:    _thumbLoad(r.thumb).replace(/THUMBNUM/g, '1'),
            url:      r.url      || '',
            duration: r.duration || 0,
            views:    r.views    || 0
          };
        });
    },

    /** @param {VideoCard} video @returns {boolean} active (added>deleted) check. */
    has: function (video) {
      return this._records().some(function (r) {
        return r.id === video.id && r.source === video.source && r.added > r.deleted;
      });
    },

    /**
     * Toggle favorite status.
     * @param {VideoCard} video
     * @returns {boolean} true if now active (added), false if removed (tombstoned)
     */
    toggle: function (video) {
      var list = this._records();
      var rec = null;
      list.forEach(function (r) {
        if (r.id === video.id && r.source === video.source) rec = r;
      });
      // Stamps never go backwards: a record stamped by a device whose clock ran ahead stays
      // toggleable here (LWW compares max(added, deleted); a plain `now` could lose to it).
      var now = Date.now();
      var active;
      if (rec && rec.added > rec.deleted) {
        // Currently active → tombstone (keep the record).
        rec.deleted = Math.max(now, (rec.added || 0) + 1);
        active = false;
      } else {
        // Absent or tombstoned → (re)activate + refresh fields.
        if (!rec) {
          rec = { id: video.id, source: video.source };
          list.unshift(rec);
        }
        rec.title    = video.title    || '';
        rec.thumb    = _thumbStore(video.thumb);
        rec.url      = video.url      || '';
        rec.duration = video.duration || 0;
        rec.views    = video.views    || 0;
        rec.added    = Math.max(now, (rec.deleted || 0) + 1);
        rec.deleted  = 0;
        active = true;
      }
      Lampa.Storage.set(this._key, list);
      return active;
    },

    /**
     * Merge remote records into local by id@source, last-write-wins on the
     * newer of max(added,deleted). Persists the merged set.
     * @param {Array} remote
     */
    _merge: function (remote) {
      if (!Array.isArray(remote) || !remote.length) return;
      var local = this._records();
      var index = {};
      local.forEach(function (r) { index[r.id + '@' + r.source] = r; });
      remote.forEach(function (rr) {
        if (!rr || rr.id == null) return;
        if (rr.thumb) rr.thumb = _thumbStore(rr.thumb);
        var key = rr.id + '@' + rr.source;
        var cur = index[key];
        if (!cur) {
          local.push(rr);
          index[key] = rr;
          return;
        }
        var curT = Math.max(cur.added || 0, cur.deleted || 0);
        var remT = Math.max(rr.added || 0, rr.deleted || 0);
        if (remT >= curT) {
          // Remote is newer (or equal) → take its state.
          cur.title    = rr.title    || cur.title    || '';
          cur.thumb    = rr.thumb    || cur.thumb    || '';
          cur.url      = rr.url      || cur.url      || '';
          cur.duration = rr.duration || cur.duration || 0;
          cur.views    = rr.views    || cur.views    || 0;
          cur.added    = rr.added    || 0;
          cur.deleted  = rr.deleted  || 0;
        }
      });
      Lampa.Storage.set(this._key, local);
    }
  };

  // ============================================================
  // WATCH HISTORY  (Resume / «Продолжить» / progress bars)
  // ============================================================
  // Storage key `cherry_history` holds an array of RECORDS:
  //   { id, source, title, thumb, url, duration, position, ts }
  // Resume position itself is owned by Lampa's NATIVE timeline (see playVideo:
  // it passes timeline:Lampa.Timeline.view(hash) so Lampa auto-persists and
  // restores the scrubber). `Hist` is the SURFACE layer — it powers the home
  // «Продолжить» tile + grid and the on-card progress bar. We snapshot the
  // timeline's position/duration on player progress/destroy. Mirrors Fav's
  // record/migration robustness (legacy entries lacking ts are tolerated).
  var Hist = {
    _key: 'cherry_history',
    _cap: 100,

    /** Stable per-video key shared with the native timeline hash. */
    _hashKey: function (element) {
      return (element.source || '') + ':' + (element.id != null ? element.id : (element.url || ''));
    },

    /**
     * Raw record array. Tolerates legacy/partial shapes by defaulting fields;
     * drops entries without an id (unusable as a key).
     * @returns {Array}
     */
    _records: function () {
      var list = Lampa.Storage.get(this._key, []);
      if (!Array.isArray(list)) return [];
      return list.filter(function (r) {
        return r && r.id != null;
      }).map(function (r) {
        return {
          id:       r.id,
          source:   r.source   || '',
          title:    r.title    || '',
          thumb:    r.thumb    || '',
          url:      r.url      || '',
          duration: r.duration || 0,
          position: r.position || 0,
          ts:       r.ts       || 0
        };
      });
    },

    /**
     * Upsert a watch record (by source+id), stamping ts = now. Capped to _cap
     * most-recent entries so storage can't grow unbounded.
     * @param {VideoCard} element
     * @param {number} position  seconds watched
     * @param {number} duration  total seconds
     */
    mark: function (element, position, duration) {
      if (!element || element.id == null) return;
      var list = this._records();
      var key  = this._hashKey(element);
      var self = this;
      var rec  = null;
      list.forEach(function (r) { if (self._hashKey(r) === key) rec = r; });
      if (!rec) {
        rec = { id: element.id, source: element.source || '' };
        list.unshift(rec);
      }
      rec.title    = element.title || rec.title || '';
      rec.thumb    = element.thumb || rec.thumb || '';
      rec.url      = element.url   || rec.url   || '';
      rec.position = position || 0;
      if (duration) rec.duration = duration;
      else rec.duration = rec.duration || 0;
      rec.ts       = Date.now();
      // Keep newest first; cap.
      list.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
      if (list.length > this._cap) list = list.slice(0, this._cap);
      Lampa.Storage.set(this._key, list);
    },

    /** @returns {VideoCard[]} records sorted by ts desc (newest first). */
    all: function () {
      return this._records()
        .sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); })
        .slice(0, this._cap)
        .map(function (r) { r.title = _cleanTitle(r.title); return r; });
    },

    /** @param {VideoCard} element @returns {Object|null} the matching record. */
    get: function (element) {
      if (!element || element.id == null) return null;
      var key  = this._hashKey(element);
      var self = this;
      var hit  = null;
      this._records().forEach(function (r) { if (self._hashKey(r) === key) hit = r; });
      return hit;
    },

    /** @param {VideoCard} element @returns {number} 0..100 watched percent. */
    percent: function (element) {
      var r = this.get(element);
      if (!r || !r.duration) return 0;
      var p = Math.round((r.position / r.duration) * 100);
      if (p < 0) p = 0;
      if (p > 100) p = 100;
      return p;
    }
  };

  // ============================================================
  // AVAIL — is a saved video still playable? (device-local, favorites only)
  // ============================================================
  // `cherry_avail` = { 'id@source': { f: consecutive failed checks, t: last check ms } }.
  // A failed play or background check counts; a success resets it. «Недоступно» needs TWO
  // consecutive failures (a site's brief rate limit must not label a live video), and a check
  // that met a network failure is inconclusive (not counted). Not synced: it is an observation of
  // this device's route, and the bucket schema stays untouched.
  var Avail = {
    _key: 'cherry_avail',
    DEAD_AFTER: 2,
    OK_RECHECK_MS: 3 * 86400000,      // a playable video is re-checked after 3 days
    BAD_RECHECK_MS: 10 * 60000,       // a failed one on the next open ≥ 10 min later
    _map: function () { var m = Lampa.Storage.get(this._key, {}); return (m && typeof m === 'object' && !Array.isArray(m)) ? m : {}; },
    _k: function (v) { return v.id + '@' + v.source; },
    dead: function (v) { var e = this._map()[this._k(v)]; return !!(e && e.f >= this.DEAD_AFTER); },
    due: function (v, now) {
      var e = this._map()[this._k(v)];
      if (!e) return true;
      return (now - e.t) > (e.f ? this.BAD_RECHECK_MS : this.OK_RECHECK_MS);
    },
    /** @param {VideoCard} v @param {boolean} ok @returns {boolean} dead after this record */
    record: function (v, ok) {
      var m = this._map(), k = this._k(v), e = m[k] || { f: 0, t: 0 };
      e.f = ok ? 0 : (e.f || 0) + 1;
      e.t = Date.now();
      m[k] = e;
      Lampa.Storage.set(this._key, m);
      return e.f >= this.DEAD_AFTER;
    },
    /** Drop entries of videos no longer in favorites (keeps the map bounded). */
    prune: function (keep) {
      var m = this._map(), want = {}, self = this, changed = false;
      keep.forEach(function (v) { want[self._k(v)] = 1; });
      Object.keys(m).forEach(function (k) { if (!want[k]) { delete m[k]; changed = true; } });
      if (changed) Lampa.Storage.set(this._key, m);
    }
  };

  // «Найти копию»: the same video re-uploaded elsewhere — an all-channels search on the title's
  // distinctive words (up to 8, relevance-ranked by the global search), not the 4-word «Похожие названия».
  function _findCopy(element) {
    Lampa.Activity.push({
      component:   'dashenka_cherry_grid',
      title:       Lampa.Lang.translate('cherry_find_copy') + ': ' + element.title,
      source_id:   element.source,
      query:       _searchKeywords(_cleanTitle(element.title), 8),
      all_sources: true,
      page:        1
    });
  }

  // ============================================================
  // UTILS
  // ============================================================

  /**
   * Convert seconds to M:SS string.
   * @param {number|string} s
   * @returns {string}
   */
  function secToTime(s) {
    s = parseInt(s, 10) || 0;
    var m   = Math.floor(s / 60);
    var sec = s % 60;
    return m + ':' + (sec < 10 ? '0' : '') + sec;
  }

  /**
   * Format view count for display (e.g. 1200 → "1K").
   * @param {number} n
   * @returns {string}
   */
  function formatViews(n) {
    if (!n || isNaN(n)) return '';
    if (n >= 1000000) return Math.floor(n / 1000000) + 'M';
    if (n >= 1000)    return Math.floor(n / 1000) + 'K';
    return String(n);
  }

  /**
   * Lookup adapter by id.
   * @param {string} id
   * @returns {SourceAdapter|null}
   */
  function sourceById(id) {
    for (var i = 0; i < SOURCES.length; i++) {
      if (SOURCES[i].id === id) return SOURCES[i];
    }
    return null;
  }

  // «Все видео» promises the newest videos: the channel's «Свежее» sort, wherever it sits in the
  // list (sorts[0] is «По популярности» on youjizz, xhamster, huyamba, ebalovo, porno666, lenkino,
  // pornobriz, ebun). No such sort → '' = the site's own default listing (home / latest-updates).
  // «Все видео» shows each channel's POPULAR videos (owner 2026-10-14; was the newest): the week's popular where the site
  // has it (no all-time classics forever on top), else «По популярности», else any popular / best / top sort, else the
  // site's default. Label-driven: every adapter names its sorts in Russian.
  function _popularSort(src) {
    var sorts = (src && src.cfg && src.cfg.sorts) || [];
    var tests = [/попул.*недел/i, /(лучш|топ).*недел/i, /^за неделю$/i, /^по популярности$/i, /популяр|лучш|топ/i];
    for (var t = 0; t < tests.length; t++) {
      for (var i = 0; i < sorts.length; i++) if (tests[t].test(sorts[i].label)) return sorts[i].id;
    }
    return '';
  }

  // «Fetish» (owner 2026-10-16: BDSM / fetish, fisting / toys, pissing / squirt / feet, rough / group): each channel's
  // OWN categories on those themes, matched by label (EN and RU adapters alike). A channel without one sits it out.
  var _FETISH_RX = /bdsm|бдсм|bondage|бондаж|femdom|фемдом|госпож|доминир|strap|страпон|pegging|latex|латекс|fetish|фетиш|spank|fist|фистинг|toy|игрушк|dildo|piss|писс|squirt|сквирт|feet|foot|ступн|gang ?bang|групп|bukkake|буккаке|double pen|двойное прон|rough|жестк|жёстк|deepthroat|extreme/i;
  function _fetishCats(src) {
    if (!src._fetish) src._fetish = ((src.cfg && src.cfg.categories) || []).filter(function (c) { return _FETISH_RX.test(c.label); }).map(function (c) { return c.id; });
    return src._fetish;
  }
  // Page p of the «Fetish» feed for the i-th channel: its categories in turn — the channels start on different themes
  // (i shifts the turn), each category's site page 1 before any page 2.
  function _fetishPage(src, i, page) {
    var cats = _fetishCats(src), j = page - 1;
    return { cat: cats[(j + i) % cats.length], page: Math.floor(j / cats.length) + 1 };
  }
  // Inside a category: the popular sort among the ones a category page takes (cfg.catSorts; [] = none).
  function _fetishSort(src) {
    var c = (src && src.cfg) || {};
    return c.catSorts ? _popularSort({ cfg: { sorts: c.catSorts } }) : _popularSort(src);
  }

  // Sources offered to the user — tiles, «Все видео» / global search fan-out, health dots.
  // A `disabled: true` adapter (site down) stays registered so favorites/history/related
  // for its cards still resolve through sourceById, but it is not shown as a channel.
  function _activeSources() {
    var on = SOURCES.filter(function (s) { return !s.disabled; });
    // `first: true` leads the channels (owner 2026-10-23: Pornolab right after the action tiles) — tiles and fan-out rounds alike
    return on.filter(function (s) { return s.first; }).concat(on.filter(function (s) { return !s.first; }));
  }

  /**
   * Resolve stream for a video and hand off to Lampa.Player,
   * showing a quality picker when multiple streams exist.
   * @param {VideoCard}     video
   * @param {SourceAdapter} source
   */
  // Only the LAST play request may open the player: a second Enter (or another card) while
  // getStream is still pending used to start two players / snapshot progress into the wrong card.
  var _playGen = 0;

  // One retry after a short pause when the first attempt throws or yields nothing playable —
  // transient proxy/CDN hiccups (and a site's brief rate limit) otherwise showed «Ошибка».
  function _streamWithRetry(video, source) {
    function playable(st) { return st && (st.url || bestQualityUrl(st.quality)); }
    function once() {
      return Promise.resolve(source.getStream(video)).then(function (st) {
        if (!playable(st)) throw new Error('no stream');
        return st;
      });
    }
    return once().catch(function () {
      return new Promise(function (r) { setTimeout(r, 1500); }).then(once);
    });
  }

  // Lampa's INNER player loads the stream with crossorigin="anonymous", so a CDN that sends no
  // Access-Control-Allow-Origin fails as «Format error» while a bare <video> plays the very same URL
  // (youjizz cdne-mobile, analdin get_file — stand 2026-10-10). External players don't care. So when
  // the inner player will play a raw URL, ask the CDN once (CORS fetch, aborted at the headers) and
  // without CORS hand the stream through the proxy, which adds it.
  // MX hands the played URL back to the Lampa app with ',' percent-encoded, and the app finds the playlist item by
  // an exact string match before saving the position — a raw comma (xvideos/xnxx HLS «…==,1791755351/…») never
  // matched, so MX's position was dropped. Hand MX the form it returns (TV 2026-10-11).
  function _extPlayerUrl(u) { return u ? String(u).replace(/,/g, '%2C') : u; }

  function _isProxied(u) {
    return !!u && ((PROXY_URL_3 && u.indexOf(PROXY_URL_3) === 0) || (PROXY_URL_2 && u.indexOf(PROXY_URL_2) === 0) || u.indexOf(PROXY_URL) === 0);
  }
  function _viaProxy(u) { return (!u || _isProxied(u) || u.indexOf('blob:') === 0) ? u : buildProxyUrl(u); }
  function _corsBlocked(u, inner) {
    if (!inner || !u || _isProxied(u) || u.indexOf('blob:') === 0) return Promise.resolve(false);
    return new Promise(function (resolve) {
      var ctl = (typeof AbortController === 'function') ? new AbortController() : null, done = false;
      var timer = setTimeout(function () { fin(false); }, 4000);   // no answer in time: leave it as is
      function fin(blocked) {
        if (done) return;
        done = true; clearTimeout(timer);
        try { if (ctl) ctl.abort(); } catch (e) {}
        resolve(blocked);
      }
      fetch(u, { mode: 'cors', signal: ctl ? ctl.signal : undefined }).then(function () { fin(false); }, function () { fin(true); });
    });
  }

  // Default-quality ceiling (owner 2026-10-11: without a pick the best rung but never above 1080p; the
  // «Смотреть в качестве…» list keeps every rung, 1440p/2160p included). A label's height:
  // '1080p' → 1080, '4K'/'UHD' → 2160; words without a number (High/auto) count as within the ceiling.
  var MAX_HEIGHT = 1080;
  function _labelHeight(label) {
    if (/4k|uhd/i.test(label)) return 2160;
    return parseInt(label, 10) || 0;
  }
  /** The quality map without entries above MAX_HEIGHT — unless that would leave nothing (the default's pool). */
  function _capQuality(quality) {
    var out = {}, keys = Object.keys(quality || {});
    keys.forEach(function (k) { if (_labelHeight(k) <= MAX_HEIGHT) out[k] = quality[k]; });
    return Object.keys(out).length ? out : (quality || {});
  }

  /** The picked rung and every lower one: Lampa plays the map's top entry, the inner player can still step down. */
  function _qualityUpTo(quality, label) {
    var h = _labelHeight(label), out = {};
    Object.keys(quality).forEach(function (k) {
      if (k === label || (h && _labelHeight(k) && _labelHeight(k) < h)) out[k] = quality[k];
    });
    return out;
  }

  // HLS master → its variants as a quality ladder (H.264 preferred per height): `best` = the highest rung within
  // MAX_HEIGHT (its own media playlist), `map` = every rung { '2160p': url, '1080p': url, … } for the pick list.
  // Players start on the FIRST-listed variant and climb slowly or never (TV 2026-10-11, MX decoder: xhamster
  // 144p, xvideos/xnxx 854x480, perfektdamen 640x360 — the best variant handed directly played 1920x1080 /
  // 1280x720 and started faster). Anything unclear (not a master, one variant, no answer in 4 s, no CORS) →
  // { best: the URL as it was, map: null }.
  function _hlsLadder(u) {
    var none = { best: u, map: null };
    if (!u || !/\.m3u8/i.test(decodeURIComponent(u))) return Promise.resolve(none);
    return new Promise(function (resolve) {
      var done = false, timer = setTimeout(function () { finish(none); }, 4000);
      function finish(v) { if (done) return; done = true; clearTimeout(timer); resolve(v); }
      _getText(u).then(function (txt) {
        var lines = String(txt || '').split('\n'), byH = {}, count = 0;
        for (var i = 0; i < lines.length; i++) {
          if (!/^#EXT-X-STREAM-INF/.test(lines[i])) continue;
          var h = parseInt((lines[i].match(/RESOLUTION=\d+x(\d+)/) || [])[1], 10) || 0;
          var codecs = (lines[i].match(/CODECS="([^"]*)"/) || [])[1] || '';
          var avc = !codecs || /avc1|mp4a/.test(codecs) && !/av01|hev1|hvc1/.test(codecs);
          var uri = (lines[i + 1] || '').trim();
          if (!uri || uri.charAt(0) === '#') continue;
          count++;
          if (!byH[h] || (avc && !byH[h].avc)) byH[h] = { avc: avc, uri: uri };
        }
        // One variant (pornhub: 1080p only) — nothing to choose, and the master path is what plays in MX.
        if (count < 2) return finish(none);
        var hs = Object.keys(byH).map(Number).sort(function (a, b) { return b - a; });
        // H.264 first: an AV1/HEVC-only rung loses to the H.264 ones (xhamster AV1 never decodes on the TV)
        var avcHs = hs.filter(function (h) { return byH[h].avc; });
        if (avcHs.length) hs = avcHs;
        var within = hs.filter(function (h) { return h <= MAX_HEIGHT; });
        var bestH = within.length ? within[0] : hs[0], map = {};
        try {
          hs.forEach(function (h) { map[(h || 'auto') + (h ? 'p' : '')] = new URL(byH[h].uri, u).href; });
          finish({ best: new URL(byH[bestH].uri, u).href, map: map });
        } catch (e) { finish(none); }
      }, function () { finish(none); });
    });
  }

  /** @param {Object=} opts { pickQuality: true } → the quality list (≤1080p) is offered before the player starts */
  function playVideo(video, source, opts) {
    // a torrent tracker's card is a release, not a stream: Lampa's torrent screen takes it (pornolab)
    if (source && source.playTorrent) { source.playTorrent(video); return; }
    var gen = ++_playGen, seq0 = _fallbackSeq;
    Lampa.Noty.show(Lampa.Lang.translate('cherry_loading'));

    _streamWithRetry(video, source).then(function (stream) {
      if (gen !== _playGen) return;
      if (Fav.has(video)) try { Avail.record(video, true); } catch (e) {}
      var quality = stream.quality || {};
      // The QUALITY MAP is the contract: it holds only what may be played, and its best entry is
      // the default (Lampa itself switches to the entry matching «video_quality_default», 1080 by
      // default, and otherwise keeps this url). Adapters that must avoid a file drop it from the
      // map (pornve AV1 1080p, youjizz >720p, pornhub unplayable playlists, ebun's 360p cut).
      // v0.13.25 preferred `stream.url` here, and adapters whose url was merely the FIRST file
      // parsed then played 240p/360p (youjizz, jopaonline, perfektdamen — stand 2026-10-07).
      var url = bestQualityUrl(_capQuality(quality)) || stream.url;   // the default: best rung ≤1080p (owner)
      // This video's page came through the proxy instead of natively → its stream leaves from the same proxy.
      var fbBase = _isAndroid() && url ? _fallbackBase(seq0, [video.url, url]) : null;

      if (!url) {
        Lampa.Noty.show(Lampa.Lang.translate('cherry_error'), { style: 'warn' });
        return;
      }

      // Proxy non-blob stream URLs so that tokens bound to the proxy IP stay valid.
      function px(u, noCf) {
        if (!u) return u;
        // Normalize protocol-relative URLs (e.g. YouJizz returns //cdne-mobile.youjizz.com/...)
        // BEFORE any early return — the native Android player can't resolve a bare
        // `//host/...` URL (shows the "choose player" dialog), so it must get a
        // proper `https://` URL too.
        if (u.indexOf('//') === 0) u = 'https:' + u;
        if (u.indexOf('blob:') === 0) return u;
        if (PROXY_URL_3 && u.indexOf(PROXY_URL_3) === 0) return u; // skip VPS-proxied URLs
        if (PROXY_URL_2 && u.indexOf(PROXY_URL_2) === 0) return u; // skip Deno-proxied URLs
        if (u.indexOf(PROXY_URL) === 0) return u; // skip CF Worker-proxied URLs
        // Android: native player loads the stream directly from the device's home
        // (residential) IP. Since the page was also fetched natively from the same IP,
        // IP-bound CDN tokens (KVS get_file) stay valid with NO proxy → hand raw URL.
        // EXCEPT force-proxy hosts (device IP blocked): proxy the stream so it
        // co-locates with the proxied page on the same egress IP.
        // An adapter may also declare `androidProxyStream: true` when its stream tokens are
        // UA-bound (desktop UA only) on a rotating mirror host that no host map can name
        // (ebalovo): the proxy fetches with a desktop UA, so the token stays valid.
        if (_isAndroid()) {
          if (fbBase) return _proxyVia(fbBase, u);
          if (!noCf && _cfFaster(u)) return buildProxyUrl(u, null, true);
          return (_forceProxyAndroid(u) || (source.androidProxyStream && !_directExt(u))) ? buildProxyUrl(u) : u;
        }
        return buildProxyUrl(u);
      }
      var proxiedQuality = {};
      Object.keys(quality).forEach(function(k) { proxiedQuality[k] = px(quality[k]); });

      // RESUME (native): a stable hash per video lets Lampa's timeline persist
      // and restore the scrubber position automatically. We hash on source+id
      // (falling back to url), mirror it as Hist's key, and hand the timeline
      // VIEW object to the player so it resumes at the saved spot and auto-saves
      // progress as the user watches — no hand-rolled timeupdate persistence.
      var histHash = Hist._hashKey(video);
      var hashId   = (Lampa.Utils && Lampa.Utils.hash)
        ? Lampa.Utils.hash(histHash)
        : histHash;
      var timeline = (Lampa.Timeline && Lampa.Timeline.view)
        ? Lampa.Timeline.view(hashId)
        : undefined;

      _histByHash[hashId] = video;   // Lampa's saved positions for this hash reach Hist (Timeline listener)

      var _finalUrl = px(url);
      // The user's own player choice is final — HLS included. Cherry used to switch HLS to the inner player
      // (an external app without HLS support → chooser), so MX never opened on pornhub/xvideos/xnxx/xhamster;
      // MX plays all of them (TV 2026-10-11).
      var _inner = _isAndroid() && Lampa.Storage.get('player', 'inner') === 'inner';
      // A CF-preferred stream (_cfFaster) plays direct when CF does not answer the 2-byte probe in 4 s or answers
      // with an error (free-tier quota spent → 429, worker down).
      function _cfCheck() {
        if (!_isAndroid() || _finalUrl.indexOf(PROXY_URL) !== 0 || !_cfFaster(url)) return Promise.resolve();
        return (Date.now() < _cfDownUntil ? Promise.resolve(false) : _probeOk(_finalUrl, 4000)).then(function (ok) {
          if (ok) return;
          _cfDownUntil = Date.now() + 600000;
          _finalUrl = px(url, true);
          Object.keys(quality).forEach(function (k) { proxiedQuality[k] = px(quality[k], true); });
        });
      }
      return _cfCheck().then(function () { return _hlsLadder(_finalUrl); }).then(function (lad) {
        if (lad.map) {
          // the HLS master becomes its variants: the best one plays, all of them (≤1080p) ARE the «Качество» menu
          // (side MP4 files of the same video, xvideos «High», would only add an unlabelled duplicate)
          proxiedQuality = lad.map;
          _finalUrl = lad.best;
        }
        return _corsBlocked(_finalUrl, _inner);
      }).then(function (blocked) {
        if (gen !== _playGen) return;
        if (blocked) {
          _finalUrl = _viaProxy(_finalUrl);
          Object.keys(proxiedQuality).forEach(function (k) { proxiedQuality[k] = _viaProxy(proxiedQuality[k]); });
        }
        if (_isAndroid() && !_inner) {
          // the Lampa app percent-encodes ',' in whatever it hands MX (TV 2026-10-16), and a CDN that checks its token
          // with the literal comma (cfg.literalComma: tnaflix «secure=…==,exp») answers that with 403 — MX gets such a
          // stream through the proxy, whose url= carries the comma encoded and sends it on raw
          var lit = source && source.cfg && source.cfg.literalComma;
          var ext = function (u) { return lit && String(u).indexOf(',') !== -1 ? _viaProxy(u) : _extPlayerUrl(u); };
          _finalUrl = ext(_finalUrl);
          Object.keys(proxiedQuality).forEach(function (k) { proxiedQuality[k] = ext(proxiedQuality[k]); });
        }
        // «Смотреть в качестве…»: the owner picks a rung first (MX gets one URL — the Lampa app passes no quality list
        // to it); without a pick the best rung ≤1080p plays.
        var labels = Object.keys(proxiedQuality).sort(function (a, b) { return _labelHeight(b) - _labelHeight(a); });
        if (opts && opts.pickQuality && labels.length > 1) {
          Lampa.Select.show({
            title:    Lampa.Lang.translate('cherry_quality'),
            items:    labels.map(function (l) { return { title: l, label: l }; }),
            onSelect: function (it) { Lampa.Controller.toggle('content'); launch(proxiedQuality[it.label], _qualityUpTo(proxiedQuality, it.label)); },
            onBack:   function () { Lampa.Controller.toggle('content'); }
          });
        } else {
          // Lampa plays the map's TOP entry, so the map is cut at the default rung (≤1080p)
          var defLabel = labels.filter(function (l) { return proxiedQuality[l] === _finalUrl; })[0];
          launch(_finalUrl, defLabel ? _qualityUpTo(proxiedQuality, defLabel) : _capQuality(proxiedQuality));
        }
      });

      function launch(playUrl, playQuality) {
        Lampa.Player.play({
          title:    video.title,
          url:      playUrl,
          poster:   video.thumb,
          quality:  playQuality,
          id:       hashId,
          timeline: timeline
        });

        // Seed a history record immediately (position 0) so a video opened but
        // closed before any progress event still surfaces under «Продолжить».
        try { Hist.mark(video, (timeline && timeline.time) || 0, (timeline && timeline.duration) || video.duration || 0); } catch (e) {}

        // REQ-4: reset state and kick off background related fetch.
        _relatedGeneration++;
        var myGen       = _relatedGeneration;
        _pendingRelated = [];
        _relatedSrc     = null;
        _relatedVideo   = null;

        // Probe whether this video HAS related (page 1). On player close we push a
        // PAGINATED related grid (carrying the video + source), not a fixed snapshot,
        // so the panel scrolls. We only remember the video/source when page 1 has
        // cards — an empty related means no panel.
        if (source.getRelated) {
          source.getRelated(video, 1).then(function (items) {
            if (myGen !== _relatedGeneration) return;
            if (items && items.length) {
              _pendingRelated = items;          // non-empty marker: related exists
              _relatedSrc     = source;
              _relatedVideo   = video;
            }
          }).catch(function () {});
        }
      }
    }).catch(function (err) {
      if (gen !== _playGen) return;
      console.warn('[Cherry] getStream error:', err);
      // A saved video that does not play also counts toward its «Недоступно» badge; the way out
      // («Найти копию») lives in the card's long-press menu — no extra dialog here (owner: popups are noise).
      if (Fav.has(video)) try { Avail.record(video, false); } catch (e) {}
      Lampa.Noty.show(Lampa.Lang.translate('cherry_error'), { style: 'warn' });
    });
  }

  // ============================================================
  // SCREEN ADAPTER — Cherry's two screens on Lampa's component framework.
  // Lampa (lampa.mx 2026-10) marks InteractionCategory / InteractionMain / Card as deprecated
  // («Component InteractionCategory is deprecated») and builds its own screens with
  // Lampa.Maker.make('Category', object): a module system (Items / Create / Next / Empty) with
  // onCreate / onNext / onInstance hooks; cards are configured through card.use({…}). A screen
  // describes itself as hooks and this adapter maps them onto Maker, or onto the legacy
  // InteractionCategory when Maker is absent (older Lampa builds) — the screen code exists once.
  //   hooks.cols              grid columns (5 video cards / 6 home tiles) — a count Lampa has a cols--N rule for
  //   hooks.rootClass         classes on the screen root (the Cherry CSS scope)
  //   hooks.skeleton          shimmer placeholders while page 1 loads
  //   hooks.load(page, ok, fail, append)   ok(items, total_pages); page 1 = the first screen; a
  //                           page returning no items (or total_pages <= page) ends the list.
  //                           append(items) (page 1, Maker only) adds late cards to the shown page
  //   hooks.empty(reason)     → { descr } for the empty state ('empty' | 'error')
  //   hooks.card(ui, element) ui = { html: $(card), onEnter(fn), onLong(fn), onFocus(fn(el)) }
  //   hooks.right()           RIGHT pressed at the grid's right edge
  //   hooks.pause()           screen paused / stopped / destroyed (stop hover previews)
  // ============================================================
  function _cherryScreen(object, hooks) {
    if (Lampa.Maker && typeof Lampa.Maker.make === 'function') return _makerScreen(object, hooks);
    return _legacyScreen(object, hooks);
  }

  function _skeletonOn(root) {
    var h = '<div class="cherry-skeleton">';
    for (var i = 0; i < 15; i++) h += '<div class="cherry-skeleton__card"></div>';
    try { $(root).append(h + '</div>'); } catch (e) {}
  }
  function _skeletonOff(root) { try { $(root).find('.cherry-skeleton').remove(); } catch (e) {} }

  function _makerScreen(object, hooks) {
    object.params = object.params || {};
    object.params.items = { mapping: 'grid', cols: hooks.cols, limit_view: hooks.cols * 2, limit_collection: hooks.cols * 8 };
    // Card modules: poster + title (Card), focus/enter/long events (Callback) and Release (drops
    // the template's {release_year} line when there is no year) — no TMDB badges, Lampa
    // favourites/watched marks or Lampa's own long-press menu (Cherry has its own).
    var cardModule = Lampa.Maker.module('Card').only('Card', 'Callback', 'Release');
    function prep(items) {
      (items || []).forEach(function (v) { v.params = v.params || {}; v.params.module = cardModule; });
      return items || [];
    }
    var comp = Lampa.Maker.make('Category', object);
    var built = false, gone = false;
    comp.use({
      onCreate: function () {
        var self = this;
        $(this.html).addClass(hooks.rootClass);
        if (hooks.skeleton) _skeletonOn(this.html);
        hooks.load(1, function (items, total) {
          _skeletonOff(self.html);
          if (!items || !items.length) { self.params.empty = hooks.empty('empty'); self.empty(); return; }
          self.build({ results: prep(items), total_pages: total || 1 });
          built = true;
        }, function () {
          _skeletonOff(self.html);
          self.params.empty = hooks.empty('error');
          self.empty();
        }, function (items) {
          // late cards for the page on screen: the same queue Next uses for a new page
          if (!built || gone || !items || !items.length) return;
          self.loaded.push(prep(items));
          self.emit('pushLoaded');
          self.emit('scroll');
        });
      },
      onNext: function (resolve, reject) {
        var self = this, page = this.object.page;
        hooks.load(page, function (items, total) {
          // Next does not refresh total_pages from later pages: stop it here at the end.
          if (!items || !items.length || !(total > page)) self.total_pages = page;
          resolve({ results: prep(items) });
        }, reject);
      },
      onInstance: function (card, element) {
        card.use({
          onCreate: function () {
            hooks.card({
              html: $(this.html),
              onEnter: function (fn) { card.use({ onEnter: function () { fn(); } }); },
              onLong:  function (fn) { card.use({ onLong: function () { fn(); } }); },
              onFocus: function (fn) { card.use({ onFocus: function (html) { fn(html); } }); }
            }, element);
          }
        });
      },
      onRight: function () { if (hooks.right) hooks.right(); },
      onPause: function () { if (hooks.pause) hooks.pause(); },
      onDestroy: function () { gone = true; if (hooks.pause) hooks.pause(); }
    });
    comp.stop = function () { if (hooks.pause) hooks.pause(); };
    return comp;
  }

  // Older Lampa (no Maker): the same hooks on InteractionCategory.
  function _legacyScreen(object, hooks) {
    var comp = new Lampa.InteractionCategory(object);
    var page = 1;
    comp.create = function () {
      var self = this;
      page = 1;
      this.activity.loader(true);
      if (hooks.skeleton) _skeletonOn(this.render());
      hooks.load(1, function (items, total) {
        _skeletonOff(self.render());
        self.activity.loader(false);
        if (!items || !items.length) { self.empty(hooks.empty('empty').descr); return; }
        self.build({ title: object.title, results: items, total_pages: total || 1 });
        try {
          var root = self.render();
          root.addClass(hooks.rootClass);
          root.find('.category-full').addClass('mapping--grid cols--' + hooks.cols);
        } catch (e) {}
      }, function () {
        _skeletonOff(self.render());
        self.activity.loader(false);
        self.empty(hooks.empty('error').descr);
      });
    };
    comp.nextPageReuest = function (o, resolve, reject) {
      var next = page + 1;
      hooks.load(next, function (items, total) {
        page = next;
        resolve({ title: object.title, results: items || [], total_pages: (items && items.length) ? total : next });
      }, reject);
    };
    // The base empty() may ignore a message on old builds — own it (Lampa.Empty descr).
    comp.empty = function (descr) {
      var self = this;
      try {
        var box = new Lampa.Empty({ descr: descr });
        Lampa.Activity.all().forEach(function (a) {
          if (self.activity === a.activity) {
            var body = a.activity.render().find('.activity__body > div')[0];
            if (body) body.appendChild(box.render(true));
          }
        });
        this.start = box.start.bind(box);
        this.activity.loader(false);
        this.activity.toggle();
      } catch (e) { Lampa.Noty.show(descr, { time: 8000 }); }
    };
    comp.cardRender = function (o, element, card) {
      hooks.card({
        html: card.render(),
        onEnter: function (fn) { card.onEnter = function () { fn(); }; },
        onLong:  function (fn) { card.onMenu = function () { fn(); return false; }; },
        onFocus: function (fn) { var f = card.onFocus; card.onFocus = function (t, d) { if (f) f(t, d); fn(t); }; }
      }, element);
    };
    comp.onRight = function () { if (hooks.right) hooks.right(); };
    var _bStop = comp.stop ? comp.stop.bind(comp) : null, _bPause = comp.pause ? comp.pause.bind(comp) : null;
    comp.stop  = function () { if (hooks.pause) hooks.pause(); if (_bStop) _bStop(); };
    comp.pause = function () { if (hooks.pause) hooks.pause(); if (_bPause) _bPause(); };
    return comp;
  }

  // ============================================================
  // CHERRY GRID COMPONENT
  // Shows a paginated, infinite-scroll grid of video cards.
  //
  // object properties:
  //   source_id   {string}  — adapter id
  //   query       {string}  — search query (omit for browse)
  //   all_sources {boolean} — search ALL sources in parallel
  //   is_favorites{boolean} — show favorites list
  //   title       {string}  — screen title
  //   page        {number}  — initial page (currently unused; scroll drives paging)
  // ============================================================

  /**
   * @constructor
   * @param {Object} object  Activity params
   */
  function CherryGrid(object) {

    // Paging + filter state (the base class owns scroll/focus/nav; we own data).
    // Filters live in the activity params so a change reloads via Activity.push
    // (InteractionCategory does NOT re-render on a second create() call).
    var currentSort     = object.sort || '';
    var currentCategory = object.category || '';

    var _currentPreviewEl = null;
    var _previewTimer     = null;   // dwell-timer handle (gates preview start on D-pad scroll)

    // Cross-page dedup guard. Some sites don't return empty past the last page —
    // they CLAMP (always serve a full page, e.g. pornhub API), WRAP to page 1, or
    // ignore the page param (e.g. xnxx /tags/, xvideos /best/). With a generous
    // total_pages that would scroll forever feeding DUPLICATES. So we track seen
    // id@source and drop already-seen cards; when a page yields ZERO new cards we
    // treat it as end-of-list and stop. Universal — fixes every clamp/wrap channel.
    var _seenIds = {};
    function _dedupNew(items) {
      var out = [];
      (items || []).forEach(function (v) {
        if (!v) return;
        var k = v.id + '@' + (v.source || '');
        if (_seenIds[k]) return;
        _seenIds[k] = 1;
        out.push(v);
      });
      return out;
    }

    var source      = (object.is_favorites || object.is_history) ? null : sourceById(object.source_id);
    var screenTitle = object.title || (source ? source.name : 'Cherry');

    // Right-edge action-menu applicability (Поиск → Сортировка → Категории).
    // model_url excluded: model browse is already filtered to a performer.
    // is_history (like is_favorites) is a flat local list → no menu axes.
    var _source    = source;
    var _canSearch = !object.is_favorites && !object.is_history && !object.all_sources && !object.all_videos && !object.related_video && !object.model_url && !object.models_index && !object.studio_url && !object.studios_index;
    // Server sort applies only to a single-source grid. In all-sources search the
    // resolved `source` is SOURCES[0] (which HAS cfg.sorts), so without this guard the
    // menu showed BOTH «Сортировка» (server) AND «Сортировка» (client) — a duplicate.
    // Keep ALL sorting in one entry: server-sort for single source, client-sort for all-sources.
    // A channel screen: one site's feed / category / search. «Похожие», a model's or a studio's videos are NOT — the
    // channel's sort / category would push its plain feed and drop you out of them (TV audit 2026-10-14).
    var _channelGrid = !!source && !object.all_sources && !object.all_videos && !object.is_favorites && !object.is_history &&
                       !object.related_video && !object.model_url && !object.studio_url && !object.models_index && !object.studios_index;
    // The sorts THIS screen honours: a site may sort its plain feed or its categories by fewer keys than its search —
    // cfg.feedSorts (xvideos' feed is only «best of the month» or «new»), cfg.catSorts ([] = no sort inside a category:
    // hqporner, youjizz, lenporno). An entry that changes nothing is not offered.
    function _sortList() {
      var c = (source && source.cfg) || {}, all = c.sorts || [];
      var only = object.query ? null : (currentCategory ? c.catSorts : c.feedSorts);
      return only ? all.filter(function (s) { return only.indexOf(s.id) !== -1; }) : all;
    }
    var _hasSorts  = _channelGrid && _sortList().length > 1;
    // a search ignores the category (the grid runs source.search for a query)
    var _hasCats   = _channelGrid && !object.query && !!(source.cfg && source.cfg.categories && source.cfg.categories.length);
    // «Модели»: offered only when the adapter can list a model index, and only on a
    // normal browse grid (not inside model browse / search / favorites / all-sources).
    var _hasModels = !!(source && source.getModels &&
                        !object.is_favorites && !object.is_history && !object.all_sources && !object.all_videos &&
                        !object.related_video && !object.model_url && !object.models_index &&
                        !object.studio_url && !object.studios_index);
    // «Студии»: offered when the adapter can list a studio/channel index, on a
    // normal browse grid only (mirrors _hasModels exclusions).
    var _hasStudios = !!(source && source.getStudios &&
                        !object.is_favorites && !object.is_history && !object.all_sources && !object.all_videos &&
                        !object.related_video && !object.model_url && !object.models_index &&
                        !object.studio_url && !object.studios_index);
    // A2: all_sources search has no single source to honor a server sort, so offer
    // a lightweight CLIENT-side sort (relevance/duration) applied in _gridLoad.
    // Guaranteed client sort is offered on EVERY video grid (browse, search, all_sources,
    // favorites, history, related) — NOT the model/studio index grids (those aren't videos).
    var _hasClientSort = !object.models_index && !object.studios_index;

    // ---- card mapping (adapter VideoCard → base-renderer card_data) -------
    // Mutate in place so id/url/source/preview/model/views/duration ride along
    // and surface as `element` in cardRender. source MUST be set (Fav 7-field).
    function toCard(v) {
      // One place for every adapter's titles: entities, mojibake («Saba â€“ Homemade»), zero-width
      // spaces («Fiona ​sprouts») — parsers fixed one site at a time; the screen fixes all.
      v.title  = _completeTitle(_cleanTitle(v.title), v.url);   // entities first, then a cut title finished
      v.img    = v.thumb;
      v.poster = v.thumb;
      // HD/4K no longer rides Lampa's native quality slot — it is merged into the
      // bottom-right duration pill in cardRender (e.g. "HD · 12:34"). Keeping a card
      // to at most 3 badges (source TL, views BL, dur/HD BR). v.hd stays on the
      // element so the .cherry-dur overlay can prefix it.
      v.source = v.source || object.source_id;
      return v;
    }

    function mapResult(result) {
      var items = (result && result.items) ? result.items.map(toCard) : [];
      return { items: items, total_pages: (result && result.total_pages) || 1 };
    }

    /**
     * Reproduces the legacy loading logic for every grid mode and calls
     * resolve(items, total_pages). reject() on hard failure / no source.
     * @param {Object}   object
     * @param {number}   page
     * @param {Function} resolve  (items, total_pages)
     * @param {Function} reject
     */
    // GUARANTEED client-side sort: works on whatever cards loaded, regardless of whether the
    // site's server sort honors the request (e.g. pornhub period was ignored). Applied per page.
    function _applyClientSort(items) {
      var cs = object.client_sort;
      if (cs === 'duration')          items.sort(function (a, b) { return (b.duration || 0) - (a.duration || 0); });
      else if (cs === 'duration_asc') items.sort(function (a, b) { return (a.duration || 0) - (b.duration || 0); });
      else if (cs === 'title')        items.sort(function (a, b) { return _normText(a.title).localeCompare(_normText(b.title)); });
      return items;
    }

    function _gridLoad(object, page, resolve, reject, onProgress) {
      // Favorites — single page, no paging. Pull the shared bucket FIRST (capped at 2.5 s) so
      // a video favorited on another device shows up on THIS open, not the next one; no PIN
      // or a network failure → the local list, immediately. Resolving on a later tick also
      // lets the empty-state box mount (the activity is registered by then).
      if (object.is_favorites) {
        var _favDone = false;
        var _favRender = function () {
          if (_favDone) return;
          _favDone = true;
          resolve(_applyClientSort(Fav.all().map(toCard)), 1);
        };
        _favRender();
        setTimeout(_favRender, 2500);
        return;
      }

      // History («Продолжить») — single page, newest-first, like favorites.
      if (object.is_history) {
        var hist = _applyClientSort(Hist.all().map(toCard));
        resolve(hist, 1);
        return;
      }

      // From here on every mode hits the network. An EMPTY result while page requests failed is a
      // load error («Не удалось загрузить» + Lampa's «Обновить»), not «ничего не найдено». A single
      // channel needs one failure; the all-sources fan-out (below) only when about every channel
      // failed (no connection) — one dead site among 27 must not hide a real «nothing found».
      var _fails0 = _netFails, _failNeed = 1, _ok = resolve;
      resolve = function (items, total) {
        if ((!items || !items.length) && _netFails - _fails0 >= _failNeed) { reject(new Error('network')); return; }
        _ok(items, total);
      };

      // «Похожие» — infinite scroll (REQ: scroll everywhere), one channel:
      //   page 1   → the site's related block (getRelated, a FIXED list) + the site searched for the seed, ranked together
      //   page N   → the site search, page N (the newest feed only when the search finds nothing)
      // «Похожие названия» is the all-channel counterpart (the fan-out below). The grid dedups by card id.
      // one card per video across the grid's pages (_oneCardPerVideo); page 1 starts over — a grid re-created on
      // «back» loads page 1 again and must not find its own cards «already shown»
      if (page === 1 || !object._oneCard) object._oneCard = {};
      var _ocv = object._oneCard;

      if (object.related_video) {
        var relSrc = sourceById(object.related_video_source || object.source_id);
        if (!relSrc) { resolve([], 1); return; }
        var relVideo = object.related_video;
        var relSort  = (relSrc.cfg && relSrc.cfg.sorts && relSrc.cfg.sorts[0] && relSrc.cfg.sorts[0].id) || '';
        // Title keywords for the page-2+ continuation (below). Built once from the seed.
        // distinctive seed words (names first): page 1 is RANKED by them (cards sharing the performer / words lead,
        // none dropped), the continuation searches the site for the strongest one or two of them
        var relQ     = _similarQuery(relVideo.title || '');
        // Not the seed again: same URL, or the same title (re-uploads — xnxx «Похожие» led with two
        // copies of the video just watched) — and one card per title across all related pages.
        var _relSeen = {};
        _relSeen[_normText(relVideo.title || '')] = 1;
        var _relFresh = function (v) {
          if (!v || v.url === relVideo.url) return false;
          var t = _normText(v.title || '');
          if (!t) return true;
          if (_relSeen[t]) return false;
          _relSeen[t] = 1;
          return true;
        };
        var _relDone = function (items) {
          items = (items || []).filter(_relFresh);
          items.forEach(function (v) { if (v && !v.source) v.source = relSrc.id; });
          var more = items.length;
          resolve(_applyClientSort(_oneCardPerVideo(items, relVideo.title, _ocv).map(toCard)), more ? (page + 50) : page);
        };
        // The continuation: the same site searched for the seed (_similarQuery) — similar AND paginated; the newest
        // feed only when the search is missing or empty.
        var _relFeed = function (cp) {
          var searchP = (relSrc.search && relQ)
            ? relSrc.search(relQ, cp).then(function (r) { return (r && r.items) || []; }).catch(function () { return []; })
            : Promise.resolve([]);
          searchP.then(function (items) {
            // the site's search order is by date/popularity: put the cards that share the seed's
            // title words first (same ranker as search; a no-op for a short or empty list)
            if (items && items.length) { _relDone(_similarFirst(relVideo.title || '', relVideo.url, items)); return; }
            if (!relSrc.browse) { resolve([], page); return; }
            relSrc.browse('', cp, relSort).then(function (r) { _relDone((r && r.items) || []); })
              .catch(function () { resolve([], page); });
          });
        };
        // Page 1 = the site's own «Похожие» block AND the same site searched for the seed (_similarQuery), ranked
        // together. On many sites the block is near-random (analdin, xnxx, eporner, tizam: a blind judge found half of
        // the first 20 cards unrelated, 2026-10-13); the search brings the performer / series / act. The cards that
        // share the seed's words come first, then the block's other cards, then the search's. Page N continues the
        // search at its page N.
        if (page === 1) {
          var gp = relSrc.getRelated ? Promise.resolve(relSrc.getRelated(relVideo, 1)).catch(function () { return []; }) : Promise.resolve([]);
          var sp = (relSrc.search && relQ)
            ? relSrc.search(relQ, 1).then(function (r) { return (r && r.items) || []; }, function () { return []; })
            : Promise.resolve([]);
          Promise.all([gp, sp]).then(function (res) {
            var both = (res[0] || []).filter(_relFresh).concat((res[1] || []).filter(_relFresh));
            if (!both.length) { _relFeed(1); return; }   // neither: the newest feed
            both.forEach(function (v) { if (v && !v.source) v.source = relSrc.id; });
            resolve(_oneCardPerVideo(_similarFirst(relVideo.title || '', relVideo.url, both), relVideo.title, _ocv).map(toCard), page + 50);   // always offer the continuation
          });
          return;
        }
        _relFeed(page);
        return;
      }

      // All-sources search + «Все видео» fan-out — parallel, FLAT concat. Two modes share one path:
      //   • SEARCH (all_sources + query): each source.search(query, page) + relevance filter.
      //   • «Все видео» (all_videos, no query): each source.browse('', page, defaultSort) — a
      //     mixed LATEST feed across every channel (the unified «Все видео» tab). No word filter.
      // Paginates: each source uses the SAME `page`; any full batch ⇒ more pages.
      if ((object.all_sources && object.query) || object.all_videos) {
        var _act = _activeSources();
        if (object.fetish) _act = _act.filter(function (s) { return _fetishCats(s).length; });
        // a torrent tracker (pornolab, tpb, sukebei: releases, not videos) joins a SEARCH — never a feed; a login-bound
        // one only once the owner is logged in
        _act = _act.filter(function (s) { return !s.torrent || (object.query && !(s.needsLogin && s.needsLogin())); });
        if (!_act.length) { resolve([], 1); return; }
        _failNeed = _act.length;
        var _isSearch = !!object.query;
        // A slow / hung source (or a stalled proxy) must not block the page: each source races a
        // hard cap and settles to an empty batch on timeout.
        var ALL_SRC_TIMEOUT_MS = 7000;
        // PROGRESSIVE first screen (v0.13.27, owner: «поиск ждёт самый медленный канал»): page 1
        // shows what arrived within FIRST_SCREEN_MS (or everything, if all sources answered
        // sooner); every later source is appended as it settles via `progress(cards)` — ranked
        // within its own batch and deduped against what is already on screen. Without a
        // `progress` sink (page 2+, legacy Lampa) the page waits for every source as before.
        var FIRST_SCREEN_MS = 1800;
        // RU→EN routing: a Cyrillic query is translated for English-title sources (they can't match
        // Cyrillic), while Russian-title sources keep the original. No-op for Latin queries.
        var _enQuery = _isSearch ? _translateQuery(object.query) : '';
        // Synonym-expanded word GROUPS (AND match): "blonde milf" must hit both groups; a group hits
        // if the title contains any member. BILINGUAL: a Russian word expands to [ru, stem, …EN] so
        // the same groups filter+rank Russian-title and English-title results alike.
        var _similar = !!object.similar_seed, _seed = object.similar_seed || {};
        var groups = (object.query && !_similar) ? _searchGroups(object.query) : [];
        var _isCodeQuery = !_similar && !!object.query && /[a-z]{2,}[\s-]?\d{2,}/i.test(object.query);
        function _groupHits(title) {
          var t = _normText(title), n = 0;
          for (var g = 0; g < groups.length; g++) {
            for (var k = 0; k < groups[g].length; k++) {
              if (t.indexOf(groups[g][k]) !== -1) { n++; break; }
            }
          }
          return n;
        }
        var anyFull = false, pending = _act.length, _seenKey = {};
        // One source's batch → its top cards: stamp the origin channel (so «Похожие» opens the
        // exact channel), keep cards matching ALL query groups (tag-search sources: site order,
        // marked site-relevant; an empty match falls back to the source's top-N), slice 10.
        function _pick(r) {
          if (!r || !r.items || !r.items.length) return [];
          r.items.forEach(function (v) { if (v && !v.source) v.source = r._srcId; });
          if (r.items.length >= 10) anyFull = true;      // a full raw batch ⇒ a further page exists
          var picked = r.items;
          if (_similar) {
            // «Похожие названия»: ≥2 words or a word pair shared with the seed title, most similar first; never the seed
            picked = _similarRank(_seed.title, _seed.url, r.items);
          } else if (groups.length) {
            var matched = r.items.filter(function (v) { return _groupHits(v.title) === groups.length; });
            // A code / catalogue number (SSIS-839, MOGI 159) is matched literally or not at all: a
            // tag search can't «relate» to it, so only titles that carry it are kept.
            if (_isCodeQuery) picked = matched;
            else if (_TAG_SEARCH[r._srcId]) picked.forEach(function (v) { v._siteRelevant = true; });
            else if (matched.length) picked = matched;
          }
          // _srcRank = position within its own source: score ties INTERLEAVE across sources.
          picked = picked.slice(0, 10);
          picked.forEach(function (v, k) { v._srcRank = k; });
          return picked;
        }
        // Round by round (owner 2026-10-14): every channel's 1st video, then every channel's 2nd, … — channels in home-tile
        // order within a round. A search keeps three tiers, each round by round: titles naming the whole query, then a
        // tag-search site's hits whose title lacks the words (eporner's «lagi viral di x…» for «блондинка» led round 1 on
        // a strict round), then the rest. Late batches arrive as their own rounds below the first screen.
        var _tileOrder = {};
        _act.forEach(function (s, i) { _tileOrder[s.id] = i; });
        function _byPosition(items) {
          return items.map(function (v, i) {
            var tier = (!groups.length || _groupHits(v.title) === groups.length) ? 0 : (v._siteRelevant ? 1 : 2);
            return { v: v, k: [tier, v._srcRank || 0, _tileOrder[v.source] || 0, i] };
          }).sort(function (a, b) {
            for (var j = 0; j < 4; j++) if (a.k[j] !== b.k[j]) return a.k[j] - b.k[j];
            return 0;
          }).map(function (x) { return x.v; });
        }
        // Several batches → ranked, cross-source-deduped cards. Dedup key = normalized title
        // (40 chars) + duration bucketed to 15 s — the same video posted on several sites; kept
        // across the progressive batches so a late source never repeats an on-screen video.
        function _merge(batches) {
          var flat = [];
          batches.forEach(function (r) { flat = flat.concat(_pick(r)); });
          if (_similar) flat = _similarRank(_seed.title, _seed.url, flat);
          else flat = _byPosition(flat);
          flat = _oneCardPerVideo(flat, _similar ? _seed.title : '', _ocv);
          flat = flat.filter(function (v) {
            if (!v.title) return true;
            var key = _normText(v.title).slice(0, 40) + '|' + (Math.round((v.duration || 0) / 15) * 15);
            if (_seenKey[key]) return false;
            _seenKey[key] = true;
            return true;
          });
          _applyClientSort(flat);   // optional guaranteed client-side sort
          return flat.map(toCard);
        }
        var arrived = [], firstDone = false, windowOver = false;
        function _first() {
          if (firstDone) return;
          var cards = _merge(arrived);
          // Nothing yet but sources still running → keep waiting for the first real results
          // instead of flashing «nothing found».
          if (!cards.length && pending > 0 && progress) return;
          firstDone = true;
          arrived = [];
          resolve(cards, (anyFull || pending > 0) ? (page + 50) : page);
        }
        var progress = (page === 1 && typeof onProgress === 'function') ? onProgress : null;
        if (progress) setTimeout(function () { windowOver = true; _first(); }, FIRST_SCREEN_MS);
        _act.forEach(function (src) {
          var _q = (_enQuery && !_RU_SOURCES[src.id]) ? _enQuery : object.query;
          var fp = object.fetish ? _fetishPage(src, _tileOrder[src.id], page) : null;
          var fetch = (_isSearch
            ? _searchWithHandle(src, _q, page)
            : fp ? src.browse(fp.cat, fp.page, _fetishSort(src)) : src.browse('', page, _popularSort(src))
          ).then(function (r) {
            r = r || { items: [] };
            r._srcId = src.id;
            return r;
          }).catch(function (err) {
            console.warn('[Cherry] all-sources fan-out error from ' + src.id + ':', err);
            return { items: [], total_pages: 1, _srcId: src.id };
          });
          var timeout = new Promise(function (r) {
            setTimeout(function () { r({ items: [], total_pages: 1, _srcId: src.id }); }, ALL_SRC_TIMEOUT_MS);
          });
          Promise.race([fetch, timeout]).then(function (r) {
            pending--;
            if (!firstDone) {
              arrived.push(r);
              // all answered, or the first-screen window is over and this arrival may be the
              // first non-empty one → show the first screen now
              if (pending === 0 || windowOver) _first();
              return;
            }
            var late = _merge([r]);
            if (late.length && progress) progress(late);
          }).catch(function (err) {
            console.warn('[Cherry] loadAllSources error:', err);
            pending--;
            if (pending === 0 && !firstDone) _first();
          });
        });
        return;
      }

      // Paged modes need a source adapter.
      var src = sourceById(object.source_id);
      if (!src) { resolve([], 1); return; }

      // Models INDEX mode — a grid of model cards (not videos). Each becomes a
      // _model card whose onEnter opens that model's videos via model_url.
      if (object.models_index) {
        if (!src.getModels) { resolve([], 1); return; }
        src.getModels(page).then(function (models) {
          models = models || [];
          var cards = models.map(function (m) {
            return {
              id:        'model_' + (m.url || m.name),
              source:    src.id,
              title:     m.name || _titleFromUrl(m.url),
              thumb:     m.thumb || '',
              url:       m.url,
              _model:    true,
              model_url: m.url
            };
          });
          resolve(cards.map(toCard), _derivePages(cards.length, page, 20));
        }).catch(function (err) {
          console.warn('[Cherry] models_index load error (page ' + page + '):', err);
          reject();
        });
        return;
      }

      // Studios INDEX mode — a grid of studio/channel cards (not videos). Each
      // becomes a _studio card whose onEnter opens that studio's videos via
      // studio_url. Mirrors the models_index branch above.
      if (object.studios_index) {
        if (!src.getStudios) { resolve([], 1); return; }
        src.getStudios(page).then(function (studios) {
          studios = studios || [];
          var cards = studios.map(function (s) {
            return {
              id:         'studio_' + (s.url || s.name),
              source:     src.id,
              title:      s.name || _titleFromUrl(s.url),
              thumb:      s.thumb || '',
              url:        s.url,
              _studio:    true,
              studio_url: s.url
            };
          });
          resolve(cards.map(toCard), _derivePages(cards.length, page, 20));
        }).catch(function (err) {
          console.warn('[Cherry] studios_index load error (page ' + page + '):', err);
          reject();
        });
        return;
      }

      var promise;
      if (object.studio_url) {
        if (!src.browseByStudio) { resolve([], 1); return; }
        promise = src.browseByStudio(object.studio_url, page);
      } else if (object.model_url) {
        if (!src.browseByModel) { resolve([], 1); return; }
        promise = src.browseByModel(object.model_url, page);
      } else if (object.query) {
        // Cyrillic query on an English-title channel → translated query (the same RU→EN routing
        // the all-sources search uses). Voice input on a RU TV is always Cyrillic, so without
        // this a spoken query returned 0 on eporner/youjizz/porntrex/familyporn… (stand 2026-10-07).
        var _chQ = (!_RU_SOURCES[src.id] && _translateQuery(object.query)) || object.query;
        promise = _searchWithHandle(src, _chQ, page, currentSort);
      } else {
        promise = src.browse(currentCategory, page, currentSort);
      }

      promise.then(function (result) {
        var m = mapResult(result);
        // Search: relevance-rank per page (site search is often date-, not relevance-sorted).
        // Applied BEFORE the explicit client sort so a chosen sort (longest/A-Z) still wins.
        if (object.query) m.items = _oneCardPerVideo(_rankByRelevance(m.items, object.query), '', _ocv);
        _applyClientSort(m.items);   // guaranteed client sort (longest/shortest/A-Z) per page
        resolve(m.items, m.total_pages);
      }).catch(function (err) {
        console.warn('[Cherry] grid load error (page ' + page + '):', err);
        reject();
      });
    }

    // ---- preview (best-effort, adapted to the base card's DOM node) -------

    function _stopCurrentPreview() {
      // Cancel a pending dwell-timer so a card scrolled THROUGH never starts video.
      if (_previewTimer) { clearTimeout(_previewTimer); _previewTimer = null; }
      if (_currentPreviewEl) {
        try {
          _currentPreviewEl.pause();
          _currentPreviewEl.removeAttribute('src');
          _currentPreviewEl.load();
          _currentPreviewEl.style.display = 'none';
        } catch (e) {}
        _currentPreviewEl = null;
      }
    }

    // `node` is the base card's DOM element (cardRender's `target`). The base
    // card has no <video>, so inject one on first use. Best-effort: any failure
    // is swallowed — preview is non-critical.
    function _startPreview(node, url) {
      try {
        var $node = $(node);
        var videoEl = $node.find('video.cherry-card__preview')[0];
        if (!videoEl) {
          videoEl = document.createElement('video');
          videoEl.className = 'cherry-card__preview';
          videoEl.muted = true;
          videoEl.loop = true;
          videoEl.setAttribute('playsinline', '');
          videoEl.style.position = 'absolute';
          videoEl.style.top = '0';
          videoEl.style.left = '0';
          videoEl.style.width = '100%';
          videoEl.style.height = '100%';
          videoEl.style.objectFit = 'cover';
          var holder = $node.find('.card__img, .card__view')[0] || node;
          holder.appendChild(videoEl);
        }
        // Android: hosts that block the device IP get the preview via the proxy too (the same
        // egress decision playVideo.px makes for the stream); everything else plays raw.
        videoEl.src = (_isAndroid() && _forceProxyAndroid(url)) ? buildProxyUrl(url) : url;
        videoEl.load();
        videoEl.style.display = 'block';
        videoEl.style.opacity = '0';   // fade-in: start transparent, ramp to 1 on play
        _currentPreviewEl = videoEl;
        var p = videoEl.play();
        if (p && p.then) {
          p.then(function () {
            // .25s opacity transition is defined in addStyles(); flip after play starts.
            videoEl.style.opacity = '1';
          }).catch(function () {
            if (videoEl.parentNode) videoEl.style.display = 'none';
          });
        } else {
          videoEl.style.opacity = '1';
        }
      } catch (e) {}
    }

    // ---- right-edge action menu: Поиск → Сортировка → Категории -----------

    function _findLabel(arr, id) {
      for (var i = 0; i < arr.length; i++) {
        if (arr[i].id === id) return arr[i].label;
      }
      return id;
    }

    // P3.1: surface the active sort/category in the grid header. Filters are
    // otherwise invisible once the action menu closes. Resolves labels via the
    // source cfg so the header reads e.g. "Pornhub  ·  MILF  ·  Most recent".
    // Reload with a changed filter by pushing a fresh activity. Calling
    // comp.create() again does NOT re-render an InteractionCategory grid, so
    // sort/category changes were silently ignored — push the new params instead.
    // The ACTIVITY title (top bar) carries the active filter so it stays visible
    // after the menu closes (build()'s title alone isn't shown in the header).
    function _filteredTitle(sort, category) {
      // a channel screen: «Xvideos: мачеха · По рейтингу» (the query used to drop out after a sort); any other screen
      // keeps its own title — «Все видео» and the global search showed «Pornhub» (the source_id they are opened with)
      if (!_channelGrid) return screenTitle;
      var parts = [_source.name + (object.query ? ': ' + object.query : '')];
      if (_source.cfg) {
        if (category && _source.cfg.categories) parts.push(_findLabel(_source.cfg.categories, category));
        if (sort     && _source.cfg.sorts)      parts.push(_findLabel(_source.cfg.sorts, sort));
      }
      return parts.join('  ·  ');
    }
    function _pushFiltered(sort, category) {
      Lampa.Activity.push({
        component: 'dashenka_cherry_grid',
        source_id: object.source_id,
        title:     _filteredTitle(sort, category),
        query:     object.query || '',
        sort:      sort,
        category:  category,
        page:      1
      });
      Lampa.Controller.toggle('content');
    }

    function _openSearch() {
      if (!_source) return;
      // Popular quick-picks + voice + manual type (same picker as global search).
      _searchPicker(object.query || '', function (q) {
        Lampa.Activity.push({
          component: 'dashenka_cherry_grid',
          title:     _source.name + ': ' + q,
          source_id: object.source_id,
          query:     q,
          page:      1
        });
      });
    }

    // Index of the item whose id matches `id` (for Select.show active-state).
    // The active entry: Lampa.Select ticks an ITEM with selected:true and opens on it — a top-level «selected» index is
    // ignored (TV 2026-10-14: the chosen sort / category was never marked).
    function _marked(items, id) {
      items.forEach(function (it) { if (it.id === id) it.selected = true; });
      return items;
    }

    function _openSort() {
      var items = _sortList().map(function (s) { return { title: s.label, id: s.id }; });
      if (!items.length) return;
      Lampa.Select.show({
        title: Lampa.Lang.translate('cherry_sort'),
        items: _marked(items, currentSort),
        onSelect: function (item) {
          _pushFiltered(item.id, currentCategory);
        },
        onBack: function () { Lampa.Controller.toggle('content'); }
      });
    }

    function _openCat() {
      if (!_source || !_source.cfg || !_source.cfg.categories) return;
      var items = _source.cfg.categories.map(function (c) { return { title: c.label, id: c.id }; });
      items.unshift({ title: Lampa.Lang.translate('cherry_category_default'), id: '' });
      Lampa.Select.show({
        title: Lampa.Lang.translate('cherry_category'),
        items: _marked(items, currentCategory),
        onSelect: function (item) {
          _pushFiltered(currentSort, item.id);
        },
        onBack: function () { Lampa.Controller.toggle('content'); }
      });
    }

    // «Модели» — open this source's model INDEX grid (models_index mode).
    function _openModels() {
      if (!_source || !_source.getModels) return;
      Lampa.Activity.push({
        component:    'dashenka_cherry_grid',
        title:        Lampa.Lang.translate('cherry_models') + ' · ' + _source.name,
        source_id:    object.source_id,
        models_index: true,
        page:         1
      });
      Lampa.Controller.toggle('content');
    }

    // «Студии» — open this source's studio/channel INDEX grid (studios_index mode).
    function _openStudios() {
      if (!_source || !_source.getStudios) return;
      Lampa.Activity.push({
        component:     'dashenka_cherry_grid',
        title:         Lampa.Lang.translate('cherry_studios') + ' · ' + _source.name,
        source_id:     object.source_id,
        studios_index: true,
        page:          1
      });
      Lampa.Controller.toggle('content');
    }

    // A2: client-side sort for all_sources search. Re-pushes the same all_sources
    // activity with a client_sort param that _gridLoad applies after building flat.
    // Only metadata that exists on every adapter card is offered (duration);
    // 'relevance' is the natural per-source-interleaved order (client_sort unset).
    // NOTE: per-adapter search(query,page) mostly IGNORES the sort param (only
    // xvideos/pornhub/kvs honor it) — single-source search-sort is best-effort.
    function _openClientSort() {
      var items = [
        { title: Lampa.Lang.translate('cherry_sort_relevance'),     id: '' },
        { title: Lampa.Lang.translate('cherry_sort_duration'),      id: 'duration' },
        { title: Lampa.Lang.translate('cherry_sort_duration_asc'),  id: 'duration_asc' },
        { title: Lampa.Lang.translate('cherry_sort_title'),         id: 'title' }
      ];
      Lampa.Select.show({
        title: Lampa.Lang.translate('cherry_sort_guaranteed'),
        items: _marked(items, object.client_sort || ''),
        onSelect: function (item) {
          // Re-push the SAME grid (preserve source/category/query/all_sources/etc.) + client_sort,
          // so the guaranteed client sort works on browse, search and all_sources alike.
          var p = {};
          for (var k in object) if (object.hasOwnProperty(k)) p[k] = object[k];
          p.component   = 'dashenka_cherry_grid';
          p.client_sort = item.id;
          p.page        = 1;
          Lampa.Activity.push(p);
        },
        onBack: function () { Lampa.Controller.toggle('content'); }
      });
    }

    /**
     * Right-edge action menu. Opened by pressing RIGHT at the grid's right edge
     * (Lampa's native filter idiom). Items appear in fixed order:
     * Поиск → Сортировка → Категории, each only when applicable to this screen.
     * @returns {boolean} true if a menu was shown
     */
    function openActionsMenu() {
      var items = [];
      if (_canSearch)     items.push({ title: Lampa.Lang.translate('cherry_search'),   action: 'search'     });
      if (_hasSorts)      items.push({ title: Lampa.Lang.translate('cherry_sort'),     action: 'sort'       });
      if (_hasClientSort) items.push({ title: Lampa.Lang.translate('cherry_sort_guaranteed'), action: 'clientsort' });
      if (_hasCats)       items.push({ title: Lampa.Lang.translate('cherry_category'), action: 'cat'        });
      if (_hasModels)     items.push({ title: Lampa.Lang.translate('cherry_models'),   action: 'models'     });
      if (_hasStudios)    items.push({ title: Lampa.Lang.translate('cherry_studios'),  action: 'studios'    });
      if (!items.length) return false;
      Lampa.Select.show({
        // Title reflects the active filter (source · category · sort) so the menu
        // header shows the current state, matching the grid header.
        title: _filteredTitle(currentSort, currentCategory),
        items: items,
        onSelect: function (item) {
          if      (item.action === 'search')     _openSearch();
          else if (item.action === 'sort')       _openSort();
          else if (item.action === 'clientsort') _openClientSort();
          else if (item.action === 'cat')        _openCat();
          else if (item.action === 'models')     _openModels();
          else if (item.action === 'studios')    _openStudios();
        },
        onBack: function () { Lampa.Controller.toggle('content'); }
      });
      return true;
    }

    // ---- screen hooks (mapped onto Lampa.Maker / legacy by _cherryScreen) ----

    // Page loader: page 1 = the first screen (seeds the dedup set); a later page keeps only cards
    // not seen yet, and a page with no new card ends the list (sites that clamp / wrap / ignore
    // the page param). Favorites + history are single-page local lists.
    function _load(page, ok, fail, append) {
      if (page > 1 && (object.is_favorites || object.is_history)) { ok([], page); return; }
      if (page === 1) _seenIds = {};
      _gridLoad(object, page, function (items, total) {
        var fresh = _dedupNew(items);
        if (page > 1 && !fresh.length) { ok([], page); return; }
        ok(fresh, total);
      }, fail, append ? function (late) {
        var fresh = _dedupNew(late);   // progressive all-sources page 1: late sources
        if (fresh.length) append(fresh);
      } : undefined);
    }

    // Empty state: a load failure is distinct from «nothing found»; favorites get a persistent
    // hint. (Lampa's Empty adds its own «Обновить» button, which re-runs the load.)
    function _emptyState(reason) {
      return { descr: Lampa.Lang.translate(reason === 'error' ? 'cherry_load_error'
        : (object.is_favorites ? 'cherry_fav_empty_hint' : (object.query ? 'cherry_search_empty' : 'cherry_empty'))) };
    }

    // Favorites: «Недоступно» badge on cards whose video stopped playing, kept current by a light
    // background check while the screen is open (2 at a time, ≤ 20 per open, due cards only).
    var _favCards = {};           // 'id@source' → card jQuery, for live badge updates
    var _availStop = false;
    function _availBadge($card, dead) {
      $card.find('.cherry-dead').remove();
      if (dead) $card.find('.card__view').append('<div class="cherry-dead">' + Lampa.Lang.translate('cherry_unavailable') + '</div>');
    }
    function _availCheck() {
      if (!object.is_favorites) return;
      var favs = Fav.all(), now = Date.now();
      Avail.prune(favs);
      var queue = favs.filter(function (v) { return Avail.due(v, now); }).slice(0, 20);
      function next() {
        if (_availStop || !queue.length) return;
        var v = queue.shift(), src = sourceById(v.source);
        if (!src || !src.getStream) { next(); return; }   // a torrent release has no stream to probe
        var f0 = _netFails;
        Promise.race([
          Promise.resolve(src.getStream(v)).catch(function () { return null; }),
          new Promise(function (r) { setTimeout(function () { r(null); }, 30000); })
        ]).then(function (st) {
          var ok = !!(st && (st.url || bestQualityUrl(st.quality)));
          // A miss while page requests failed says nothing about the video → not counted.
          if (ok || _netFails === f0) {
            var dead = Avail.record(v, ok), $c = _favCards[v.id + '@' + v.source];
            if ($c) _availBadge($c, dead);
          }
          next();
        });
      }
      next(); next();
    }

    function _card(ui, element) {
      if (object.is_favorites && element.id != null) {
        _favCards[element.id + '@' + element.source] = ui.html;
        _availBadge(ui.html, Avail.dead(element));
      }
      ui.onEnter(function () {
        _stopCurrentPreview();
        // Model card → open that performer's videos via the model_url grid path.
        if (element._model) {
          Lampa.Activity.push({
            component: 'dashenka_cherry_grid',
            title:     element.title,
            source_id: element.source,
            model_url: element.model_url,
            page:      1
          });
          return;
        }
        // Studio card → open that studio's videos via the studio_url grid path.
        if (element._studio) {
          Lampa.Activity.push({
            component:  'dashenka_cherry_grid',
            title:      element.title,
            source_id:  element.source,
            studio_url: element.studio_url,
            page:       1
          });
          return;
        }
        var s = sourceById(element.source);
        if (s) playVideo(element, s);
        else Lampa.Noty.show(Lampa.Lang.translate('cherry_error'), { style: 'warn' });
      });

      // Tag EVERY card with its origin channel (owner requirement: source must be
      // visible in all scenarios without exception — search, favorites, history,
      // related, and single-source grids alike). Visual overlay via element.source.
      if (element.source) {
        try {
          var os = sourceById(element.source);
          if (os) {
            var $v = ui.html.find('.card__view');
            if ($v.length) $v.append('<div class="cherry-src-badge">' + os.name + '</div>');
          }
        } catch (e) {}
      }

      // The card caption is clamped to two lines; the FOCUSED card shows its whole title in an overlay laid
      // over the caption (absolute, placed before it → takes its spot), so the grid never shifts (owner: titles
      // looked cut / incomplete).
      try {
        var $t = ui.html.find('.card__title').first();
        if ($t.length && element.title) $('<div class="cherry-tfull"></div>').text(element.title).insertBefore($t);
      } catch (e) {}

      // Self-heal an expired/broken poster. Some CDNs sign thumbnails with a short TTL
      // (pornhub: ~24h IP-bound token) → a FAVORITED card's stored thumb 404s later and
      // the card goes blank. If the source can re-resolve a fresh thumb, swap it in on the
      // FIRST load error (one-shot guard so a still-broken refresh can't loop). Generic:
      // helps any transient CDN failure, not just favorites.
      try {
        var _adp = sourceById(element.source);
        if (_adp && typeof _adp.refreshThumb === 'function' && (element.thumb || _adp.lazyThumb)) {
          var _img = ui.html.find('.card__img')[0];
          if (_img && _img.tagName === 'IMG') {
            var _heal = function () {
              if (_img.getAttribute('data-cherry-refreshed')) return;
              _img.setAttribute('data-cherry-refreshed', '1');
              _adp.refreshThumb(element).then(function (u) {
                // img/poster too: Lampa's card retries the poster from them on its own errors
                if (u && u !== element.thumb) { element.thumb = element.img = element.poster = u; _img.src = u; }
              }).catch(function () {});
            };
            _img.addEventListener('error', _heal);
            // Already failed before this hook attached (lazy-loaded src set earlier); a source whose list has no posters
            // (lazyThumb: pornolab) resolves this card's now.
            if ((_img.complete && _img.naturalWidth === 0 && _img.getAttribute('src')) || !element.thumb) _heal();
          }
        }
      } catch (e) {}

      // Metadata overlays on every card: dur/HD pill (bottom-right) + views (bottom-left).
      // HD is merged INTO the duration pill ("HD · 12:34"), or shown alone if there is
      // no duration — so a card carries at most 3 badges (source TL, views BL, dur/HD BR).
      try {
        var $v2 = ui.html.find('.card__view');
        if ($v2.length) {
          if (element.duration) {
            $v2.append('<div class="cherry-dur">' + (element.hd ? element.hd + ' · ' : '') + secToTime(element.duration) + '</div>');
          } else if (element.hd) {
            $v2.append('<div class="cherry-dur">' + element.hd + '</div>');
          }
          var vstr = formatViews(element.views);
          if (vstr) {
            $v2.append('<div class="cherry-views">' + vstr + '</div>');
          }
          // RESUME progress bar: if this video has a watch record, draw a thin
          // bottom bar (width = watched %) over a faint track + dim the thumb so
          // a glance reads "seen / 60%". Shown on every grid (browse + history).
          try {
            if (Hist.get(element)) {
              var pct = Hist.percent(element);
              $v2.addClass('cherry-watched');
              $v2.append('<div class="cherry-progress-track"></div>');
              $v2.append('<div class="cherry-progress" style="width:' + pct + '%"></div>');
            }
          } catch (_p) {}
        }
      } catch (e) {}

      ui.onLong(function () {
        var isFav   = Fav.has(element);
        var cardSrc = sourceById(element.source) || sourceById(object.source_id);
        // Order: «Похожие» (site's own related, only when adapter.getRelated exists)
        //        → «Похожие названия» (keyword search, always) → «Избранное».
        var items = [];
        // 'quality' = pick the quality before the player starts (a plain Enter plays the best rung ≤1080p).
        if (cardSrc && !element._model) items.push({ title: Lampa.Lang.translate('cherry_watch_quality'), action: 'quality' });
        // 'related' = adapter.getRelated() curated list from the video page.
        if (cardSrc && cardSrc.getRelated) {
          items.push({
            title: Lampa.Lang.translate('cherry_related'),
            action: 'related'
          });
        }
        // 'similar' = keyword search across all sources by title words.
        items.push({
          title: Lampa.Lang.translate('cherry_similar_titles'),
          action: 'similar'
        });
        items.push({
          title: isFav
            ? Lampa.Lang.translate('cherry_rem_fav_action')
            : Lampa.Lang.translate('cherry_add_fav_action'),
          action: 'fav'
        });
        // A saved video: look for the same upload on the other channels (first when it is dead).
        if (isFav) {
          var copyItem = { title: Lampa.Lang.translate('cherry_find_copy'), action: 'copy' };
          if (Avail.dead(element)) items.unshift(copyItem); else items.push(copyItem);
        }
        // Browse all videos of the card's performer (only sources that surface
        // a listing-level model field — currently pornhub).
        if (element.model && element.model.name) {
          items.push({
            title: Lampa.Lang.translate('cherry_model') + ': ' + element.model.name,
            action: 'model'
          });
        }
        Lampa.Select.show({
          title: element.title,
          items: items,
          onSelect: function (item) {
            if (item.action === 'quality') {
              Lampa.Controller.toggle('content');
              playVideo(element, cardSrc, { pickQuality: true });
            } else if (item.action === 'fav') {
              Fav.toggle(element);
              Lampa.Noty.show(
                Fav.has(element)
                  ? Lampa.Lang.translate('cherry_add_fav')
                  : Lampa.Lang.translate('cherry_rem_fav')
              );
              Lampa.Controller.toggle('content');
            } else if (item.action === 'copy') {
              Lampa.Controller.toggle('content');
              _findCopy(element);
            } else if (item.action === 'similar') {
              // the sites are asked for the title's leading content words (or a spelled-out performer name); results
              // are kept and ranked by the words and word pairs they share with the WHOLE title (_similarRank) —
              // the seed itself never comes back
              Lampa.Activity.push({
                component:     'dashenka_cherry_grid',
                title:         Lampa.Lang.translate('cherry_similar_titles') + ': ' + element.title,
                source_id:     element.source,
                query:         _similarQuery(element.title) || _searchKeywords(element.title, 4),
                similar_seed:  { url: element.url, title: element.title },
                all_sources:   true,
                page:          1
              });
              Lampa.Controller.toggle('content');
            } else if (item.action === 'related') {
              // «Похожие» = the card's SOURCE-site related, opened as a PAGINATED
              // grid (carry the video + its source; the grid fetches getRelated per
              // page). On all_sources/related result cards, cardSrc resolves from
              // element.source so it opens the exact channel the card came from.
              Lampa.Controller.toggle('content');
              Lampa.Activity.push({
                component:            'dashenka_cherry_grid',
                title:                Lampa.Lang.translate('cherry_related') + ': ' + element.title,
                source_id:            cardSrc.id,
                related_video:        element,
                related_video_source: cardSrc.id,
                page:                 1
              });
            } else if (item.action === 'model') {
              Lampa.Controller.toggle('content');
              Lampa.Activity.push({
                component: 'dashenka_cherry_grid',
                title:     element.model.name,
                source_id: element.source,
                model_url: element.model.url,
                page:      1
              });
            }
          },
          onBack: function () { Lampa.Controller.toggle('content'); }
        });
      });

      ui.onFocus(function (target) {
        _stopCurrentPreview();
        // Dwell-timer: only start preview after the focus rests ~600ms on a card.
        // D-pad scrolling through a row clears the timer (in _stopCurrentPreview)
        // before it fires, so passing-through cards never trigger video.load()+play().
        // Android included (v0.13.14): the TV WebView autoplays a muted <video> without a
        // gesture — stand-verified (playing event, currentTime advances). The Settings toggle
        // is the kill switch; the dwell timer keeps D-pad scrolling free of video loads.
        if (element.preview && Lampa.Storage.get('cherry_preview_enabled', true)) {
          _previewTimer = setTimeout(function () {
            _startPreview(target, element.preview);
          }, 600);
        }
      });
    }

    var comp = _cherryScreen(object, {
      cols: 5, rootClass: 'cherry-cat', skeleton: true,   // 16:9 landscape cards, 5 per row
      load: _load, empty: _emptyState, card: _card,
      right: openActionsMenu,          // RIGHT at the edge → Поиск / Сортировка / Категории
      // no hover preview survives a pause / stop / destroy; the availability check stops with it
      pause: function () { _stopCurrentPreview(); _availStop = true; }
    });
    // Background availability check once the favorites grid is on screen.
    if (object.is_favorites) setTimeout(_availCheck, 3000);
    // P3.4: the persistent header filter button (addFilterButton) opens the same menu.
    comp.openActionsMenu = openActionsMenu;
    return comp;
  }

  // ============================================================
  // CHERRY MAIN COMPONENT
  // Source list + global search bar + favorites button.
  // ============================================================

  // Stable brand hue from a string seed → consistent per-source tile colour.
  function _tileColor(seed) {
    var h = 0, str = String(seed || '');
    for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
    return 'hsl(' + h + ',55%,38%)';
  }

  /**
   * @constructor
   * @param {Object} object  Activity params
   */
  function CherryMain(object) {

    // Channel health dots (owner: "a small green/gray dot on the channel tile so I can see
    // whether it works"). Status is cached 6h in Storage and refreshed in the background
    // AFTER the picker renders, a few sources at a time, each dot painted as its probe
    // settles. Probe = browse p1 (the very request opening the channel makes) capped at 8s;
    // ok = it returned cards. Hollow ring = not probed yet.
    var _HEALTH_KEY = 'cherry_src_health', _HEALTH_TTL = 6 * 3600 * 1000;
    var _dots = {};
    function _healthGet() { var h = Lampa.Storage.get(_HEALTH_KEY, {}); return (h && typeof h === 'object') ? h : {}; }
    function _paintDot(id, ok) {
      var $d = _dots[id];
      if (!$d) return;
      $d.removeClass('cherry-dot--ok cherry-dot--bad cherry-dot--unk')
        .addClass(ok === null ? 'cherry-dot--unk' : (ok ? 'cherry-dot--ok' : 'cherry-dot--bad'));
    }
    function _healthRefresh() {
      var cache = _healthGet(), now = Date.now();
      var _act = _activeSources();
      _act.forEach(function (s) { var e = cache[s.id]; _paintDot(s.id, e ? !!e.ok : null); });
      var stale = _act.filter(function (s) { var e = cache[s.id]; return (!e || (now - e.t) > _HEALTH_TTL) && !(s.needsLogin && s.needsLogin()); });
      var i = 0, running = 0, LIMIT = 4;
      function next() {
        while (running < LIMIT && i < stale.length) {
          (function (s) {
            running++;
            var sort0 = (s.cfg && s.cfg.sorts && s.cfg.sorts[0] && s.cfg.sorts[0].id) || '';
            var probe = Promise.resolve().then(function () { return s.browse('', 1, sort0); })
              .then(function (r) { return !!(r && r.items && r.items.length); })
              .catch(function () { return false; });
            Promise.race([probe, new Promise(function (res) { setTimeout(function () { res(false); }, 8000); })])
              .then(function (ok) {
                var c = _healthGet(); c[s.id] = { ok: ok, t: Date.now() }; Lampa.Storage.set(_HEALTH_KEY, c);
                _paintDot(s.id, ok);
                running--; next();
              });
          })(stale[i++]);
        }
      }
      next();
    }

    // ---- screen hooks -----------------------------------------------------
    // Home is a single-page source picker: [Поиск] + [Все видео] + [Избранное] + [Синхронизация]
    // + one tile per active source (+ «Продолжить»). Enter routes to the right activity.

    function _load(page, ok) {
      if (page > 1) { ok([], 1); return; }
      var results = [];
      // 1) Search entry — opens keyboard, then all-sources search grid.
      results.push({ title: Lampa.Lang.translate('cherry_search'), img: '', _kind: 'search', _initial: '⌕', _action: true });
      // 1b) «Все видео» — unified LATEST feed mixed across every channel (all_videos grid).
      results.push({ title: Lampa.Lang.translate('cherry_all_videos'), img: '', _kind: 'all_videos', _initial: '▦', _action: true });
      // 2) Favorites entry.
      results.push({ title: Lampa.Lang.translate('cherry_favorites'), img: '', _kind: 'favorites', _initial: '♥', _action: true });
      // 3) Sync entry — set the cross-device PIN; opening Cherry also auto-syncs.
      // 3b) «Fetish» — a channel of its own: every channel's fetish categories, round by round (all_videos grid).
      results.push({ title: 'Fetish', img: '', _kind: 'fetish', _initial: 'F', _color: _tileColor('fetish') });
      // 4) One card per ACTIVE source (disabled = site down, see _activeSources) — stable
      //    brand colour + first letter.
      _activeSources().forEach(function (src) {
        results.push({
          title:      src.name,
          img:        '',
          _kind:      'source',
          _source_id: src.id,
          _initial:   (src.name || '?').charAt(0).toUpperCase(),
          _color:     _tileColor(src.id)
        });
      });
      // 5) Watch history («РП») — resume surface, placed LAST (after all sources).
      // Shown only when history exists.
      if (Hist.all().length) {
        results.push({ title: Lampa.Lang.translate('cherry_continue'), img: '', _kind: 'continue', _initial: '▶', _action: true });
      }

      ok(results, 1);
      // Opening Cherry pulls the shared bucket (non-blocking, local-first).
      // Paint cached channel health, then refresh stale entries in the background.
      // Background network probing is off unless the user opts in.
      if (Lampa.Storage.get('dashenka_background_checks', false)) {
        try { _healthRefresh(); } catch (e) {}
      }
    }

    function _card(ui, element) {
      ui.onEnter(function () {
        if (element._kind === 'search') {
          // Popular quick-picks + voice + manual type — avoids D-pad typing for common queries.
          _searchPicker('', function (q) {
            Lampa.Activity.push({
              component:   'dashenka_cherry_grid',
              title:       Lampa.Lang.translate('cherry_search') + ': ' + q,
              source_id:   (SOURCES[0] && SOURCES[0].id) || '',
              query:       q,
              all_sources: true,
              page:        1
            });
          });
        } else if (element._kind === 'all_videos') {
          // Unified «Все видео» — latest mixed across every channel (all_videos grid).
          Lampa.Activity.push({
            component:  'dashenka_cherry_grid',
            title:      Lampa.Lang.translate('cherry_all_videos'),
            source_id:  (SOURCES[0] && SOURCES[0].id) || '',
            all_videos: true,
            page:       1
          });
        } else if (element._kind === 'fetish') {
          Lampa.Activity.push({
            component:  'dashenka_cherry_grid',
            title:      'Fetish',
            source_id:  (SOURCES[0] && SOURCES[0].id) || '',
            all_videos: true,
            fetish:     true,
            page:       1
          });
        } else if (element._kind === 'continue') {
          Lampa.Activity.push({
            component:  'dashenka_cherry_grid',
            title:      Lampa.Lang.translate('cherry_continue'),
            source_id:  (SOURCES[0] && SOURCES[0].id) || '',
            is_history: true,
            page:       1
          });
        } else if (element._kind === 'favorites') {
          Lampa.Activity.push({
            component:    'dashenka_cherry_grid',
            title:        Lampa.Lang.translate('cherry_favorites'),
            source_id:    (SOURCES[0] && SOURCES[0].id) || '',
            is_favorites: true,
            page:         1
          });
        } else if (element._kind === 'source') {
          var _open = function () {
            Lampa.Activity.push({
              component: 'dashenka_cherry_grid',
              title:     element.title,
              source_id: element._source_id,
              page:      1
            });
          };
          // a login-bound channel asks here, while this screen holds the remote: asked from the grid's first load, the
          // keyboard lost the remote to the grid Lampa activates right after (Pornolab, TV 2026-11-16)
          var _ls = SOURCES.filter(function (s) { return s.id === element._source_id; })[0];
          if (_ls && _ls.login && _ls.needsLogin && _ls.needsLogin()) _ls.login().then(_open, function () {});
          else _open();
        }
      });

      // Letter tile: the picker has no thumbnails, so paint a coloured initial
      // into .card__view. Search/Favorites get the brand action tint; sources
      // get a stable per-source hue. Visual only — routing above is untouched.
      try {
        var $view = ui.html.find('.card__view');
        if ($view.length) {
          var cls = 'cherry-tile' + (element._action ? ' cherry-tile--action' : '');
          var bg  = element._action ? '' : ' style="background:' + (element._color || '#444') + '"';
          $view.append('<div class="' + cls + '"' + bg + '><span>' + (element._initial || '?') + '</span></div>');
          // Health dot on source tiles (painted from cache now, refreshed by _healthRefresh).
          if (element._kind === 'source') {
            var $dot = $('<div class="cherry-dot cherry-dot--unk"></div>');
            $view.append($dot);
            _dots[element._source_id] = $dot;
            var he = _healthGet()[element._source_id];
            _paintDot(element._source_id, he ? !!he.ok : null);
          }
        }
      } catch (e) {}
    }

    // Square tiles, 6 per row across the full width (owner 2026-10-14). Lampa sizes a grid card by its cols--N class and
    // has no rule for 8: «cols: 8» fell back to the default card width — 6 tiles and an empty strip on the right.
    // .cherry-cat → tile + focus styling; .cherry-home → square aspect override.
    return _cherryScreen(object, {
      cols: 6, rootClass: 'cherry-cat cherry-home',
      load: _load, card: _card,
      empty: function () { return { descr: Lampa.Lang.translate('cherry_empty') }; }
    });
  }

  // ============================================================
  // CSS  — optimised for 1080p TV (1920×1080)
  // Base font-size on most Lampa skins ≈ 20px.
  // All em values are relative to that context.
  // ============================================================
  function addStyles() {
    var rules = [
      /* ---- 16:9 landscape cards for Cherry (override Lampa's poster card) ---- */
      /* Scoped to .cherry-cat so the rest of Lampa keeps its poster layout.    */
      '.cherry-cat .card__view {',
      '  padding-bottom: 56.25% !important;',  /* 9/16 → 16:9 box */
      '  height: 0 !important;',
      '  position: relative;',
      '}',
      '.cherry-cat .card__img {',
      '  position: absolute; top: 0; left: 0;',
      '  width: 100%; height: 100%;',
      '  object-fit: cover;',
      '}',

      /* ---- Focus: brand ring + zoom on the INNER box (.card__view), so it does */
      /* NOT double up with Lampa's outer focus frame. Larger scale + pink ring + */
      /* drop shadow make the focused card unmistakable at 10-foot distance. */
      '.cherry-cat .card{transform-origin:center;}',
      '.cherry-cat .card.focus .card__view{transform:scale(1.07);box-shadow:0 0 0 .22em #e75480, 0 .6em 1.4em rgba(0,0,0,.6);border-radius:.4em;transition:transform .18s ease, box-shadow .18s ease;}',
      /* Suppress Lampa\'s native white focus frame (.card.focus .card__view::after = 0.3em solid #fff) */
      /* so ONLY our pink ring shows — kills the double-highlight. */
      '.cherry-cat .card.focus .card__view::after, .cherry-cat .card.hover .card__view::after{display:none !important;}',

      /* ---- Home picker: small SQUARE tiles, all sources visible -- */
      '.cherry-home .card__view{padding-bottom:100% !important;height:0 !important;position:relative;}',

      /* ---- P2.2 Title legibility (2-line clamp, full white) ----- */
      '.cherry-cat .card__title{color:#fff;font-size:.9em;line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;white-space:normal;overflow:hidden;max-height:2.6em;}',
      // focused card: the whole title over the clamped caption (see the card hook) — no layout shift
      '.cherry-cat .card{position:relative;}',
      '.cherry-cat .cherry-tfull{display:none;}',
      '.cherry-cat .card.focus .cherry-tfull{display:block;position:absolute;left:0;right:0;z-index:6;color:#fff;font-size:.9em;line-height:1.3;white-space:normal;word-wrap:break-word;padding:0 .15em .35em;background:#111;border-radius:0 0 .3em .3em;}',
      // hidden only where the full title replaces it (the overlay sits right before the caption): the home channel tiles
      // have no overlay, and the plain rule blanked the focused channel's name (owner 2026-10-14)
      '.cherry-cat .card.focus .cherry-tfull + .card__title{visibility:hidden;}',

      /* ---- P2.3 Home letter tiles ------------------------------ */
      '.cherry-cat .cherry-tile{position:absolute;top:0;left:0;width:100%;height:100%;display:flex;align-items:center;justify-content:center;border-radius:.6em;}',
      '.cherry-cat .cherry-tile span{font-size:2.6em;font-weight:800;color:#fff;text-shadow:0 .05em .2em rgba(0,0,0,.4);}',
      '.cherry-cat .cherry-tile--action{background:#e75480 !important;}',
      /* ---- Channel health dot on home tiles: green = returns cards, gray = down, ring = unknown */
      '.cherry-home .cherry-dot{position:absolute;top:.55em;right:.55em;width:.6em;height:.6em;border-radius:50%;z-index:3;box-shadow:0 0 0 .12em rgba(0,0,0,.45);}',
      '.cherry-home .cherry-dot--ok{background:#3ecf6a;}',
      '.cherry-home .cherry-dot--bad{background:#8a8a8a;}',
      '.cherry-home .cherry-dot--unk{background:transparent;box-shadow:0 0 0 .12em rgba(255,255,255,.35);}',

      /* ---- Bottom gradient scrim: lifts badge contrast over light thumbnails. */
      /* Sits at z-index:1, BELOW the badges (z-index:2), pointer-events:none.   */
      '.cherry-cat .card__view::after{content:\'\';position:absolute;left:0;right:0;bottom:0;height:42%;background:linear-gradient(transparent, rgba(0,0,0,.55));pointer-events:none;z-index:1;}',

      /* ---- Preview <video> fade-in (motion) + object-fit so non-16:9 sources */
      /* (e.g. eporner medium thumbs) cover the card box instead of stretching.  */
      '.cherry-cat .cherry-card__preview, .cherry-card__preview{position:absolute;top:0;left:0;width:100%;height:100%;object-fit:cover;transition:opacity .25s ease;}',

      /* ---- P3.3 Source attribution badge + duration/views (3 corners max) --- */
      /* Larger + bolder for 10-foot legibility; sit above the scrim (z-index:2). */
      '.cherry-cat .cherry-src-badge{position:absolute;top:.4em;left:.5em;z-index:2;background:rgba(0,0,0,.85);color:#fff;font-size:.85em;font-weight:700;padding:.12em .5em;border-radius:.25em;max-width:80%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.cherry-cat .cherry-dead{position:absolute;top:.4em;right:.5em;z-index:3;background:rgba(170,30,30,.92);color:#fff;font-size:.95em;font-weight:700;padding:.18em .55em;border-radius:.25em;}',
      '.cherry-cat .cherry-dur{position:absolute;bottom:.4em;right:.5em;z-index:2;background:rgba(0,0,0,.8);color:#fff;font-size:1em;font-weight:700;padding:.18em .55em;border-radius:.25em;}',
      '.cherry-cat .cherry-views{position:absolute;bottom:.4em;left:.5em;z-index:2;background:rgba(0,0,0,.8);color:#fff;font-size:1em;font-weight:700;padding:.18em .55em;border-radius:.25em;}',

      /* ---- Larger empty/error text for 10-foot readability ----------------- */
      '.activity .empty__descr{font-size:1.5em;line-height:1.4;}',

      /* ---- Skeleton placeholders while a grid loads (perceived speed) ------- */
      '.cherry-skeleton{display:flex;flex-wrap:wrap;padding:1.5em;}',
      '.cherry-skeleton__card{width:18%;margin:1%;padding-bottom:10.1%;border-radius:.4em;background:#1c1c1c;background-image:linear-gradient(90deg,rgba(255,255,255,0) 0,rgba(255,255,255,.07) 50%,rgba(255,255,255,0) 100%);background-size:200% 100%;animation:cherry-shimmer 1.3s linear infinite;}',
      '@keyframes cherry-shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}',

      /* ---- P3.4 Cherry header filter button -------------------- */
      '.cherry-filter-btn{color:#fff;}',
      '.cherry-filter-btn.focus{color:#e75480;}',

      /* ---- Resume progress bar (watch history) ----------------- */
      /* Thin bottom bar over a faint full-width track; the brand-pink fill width */
      /* is the watched %. .cherry-watched dims the thumb slightly ("seen"). */
      '.cherry-cat .cherry-progress-track{position:absolute;left:0;right:0;bottom:0;height:.3em;background:rgba(255,255,255,.25);z-index:2;}',
      '.cherry-cat .cherry-progress{position:absolute;left:0;bottom:0;height:.3em;background:#e75480;z-index:3;}',
      '.cherry-cat .card__view.cherry-watched .card__img{opacity:.8;}',
    ];

    var style = document.createElement('style');
    style.id  = 'cherry-plugin-styles';
    style.textContent = rules.join('\n');
    document.head.appendChild(style);
  }

  // ============================================================
  // LANG
  // ============================================================
  function addLang() {
    Lampa.Lang.add({
      cherry_search:      { ru: 'Поиск',               en: 'Search'             },
      cherry_all_videos:  { ru: 'Все видео',           en: 'All videos'         },
      cherry_search_empty:     { ru: 'По запросу ничего не найдено', en: 'Nothing found'  },
      cherry_empty:            { ru: 'Здесь пока пусто',     en: 'Nothing here yet'   },
      cherry_search_type:      { ru: 'Ввести запрос',       en: 'Type a query'       },
      cherry_search_voice:     { ru: 'Голосом',             en: 'Voice'              },
      cherry_search_listening: { ru: 'Говорите…',           en: 'Listening…'         },
      cherry_search_hint: { ru: 'Введите запрос',      en: 'Enter a query'      },
      cherry_recent_clear: { ru: 'Очистить недавние',  en: 'Clear recent'       },
      cherry_sources:     { ru: 'Источники',           en: 'Sources'            },
      cherry_favorites:   { ru: 'Случайные',           en: 'Favorites'          },
      cherry_continue:    { ru: 'RP',                  en: 'Continue'           },
      cherry_no_results:  { ru: 'Нет результатов',     en: 'No results'         },
      cherry_fav_empty_hint: { ru: 'Удерживайте ОК на видео чтобы добавить в избранное', en: 'Hold OK on a video to add it to favorites' },
      cherry_loading:     { ru: 'Загрузка…',           en: 'Loading…'           },
      cherry_error:       { ru: 'Ошибка загрузки',     en: 'Load error'         },
      cherry_load_error:  { ru: 'Не удалось загрузить. Проверьте соединение.', en: 'Failed to load. Check your connection.' },
      cherry_unavailable:       { ru: 'Недоступно',            en: 'Unavailable'          },
      cherry_find_copy:         { ru: 'Найти копию',           en: 'Find a copy'          },
      cherry_watch_quality:     { ru: 'Смотреть в качестве…',  en: 'Watch in quality…'    },
      cherry_quality:           { ru: 'Качество',              en: 'Quality'              },
      cherry_add_fav:        { ru: 'Добавлено в избранное',  en: 'Added to favorites'    },
      cherry_rem_fav:        { ru: 'Убрано из избранного',   en: 'Removed from favorites' },
      cherry_add_fav_action: { ru: 'Добавить в избранное',   en: 'Add to favorites'       },
      cherry_rem_fav_action: { ru: 'Убрать из избранного',   en: 'Remove from favorites'  },
      cherry_quality:     { ru: 'Выбор качества',      en: 'Select quality'     },
      cherry_similar_titles:   { ru: 'Похожие названия',     en: 'Similar titles'     },
      cherry_sort:             { ru: 'Сортировка',          en: 'Sort'               },
      cherry_sort_default:     { ru: 'По умолчанию',        en: 'Default'            },
      cherry_sort_relevance:   { ru: 'По умолчанию',        en: 'Default'            },
      cherry_sort_duration:    { ru: 'Длинные сначала',     en: 'Longest first'      },
      cherry_sort_duration_asc:{ ru: 'Короткие сначала',    en: 'Shortest first'     },
      cherry_sort_title:       { ru: 'По названию (А-Я)',   en: 'Title (A-Z)'        },
      cherry_sort_guaranteed:  { ru: 'Сортировка (точная)', en: 'Sort (exact)'       },
      cherry_category:         { ru: 'Категория',           en: 'Category'           },
      cherry_category_default: { ru: 'Все категории',       en: 'All categories'     },
      cherry_model_videos:     { ru: 'Видео модели',        en: 'Model videos'       },
      cherry_model:            { ru: 'Модель',              en: 'Model'              },
      cherry_models:           { ru: 'Модели',              en: 'Models'             },
      cherry_studios:          { ru: 'Студии',              en: 'Studios'            },
      cherry_preview_setting:  { ru: 'Предпросмотр',        en: 'Preview'            },
      cherry_related:          { ru: 'Похожие',             en: 'Related'            },
      cherry_proxy_key_init:   { ru: 'Cherry: ключ прокси — 1206. Для смены — измените cherry_proxy_key в хранилище Lampa.', en: 'Cherry: proxy key — 1206. To change, update cherry_proxy_key in Lampa Storage.' }
    });
  }

  // ============================================================
  // P3.4 — Persistent header filter button (Cherry grids only)
  // Mirrors sisi_full.js addFilter: a focusable header action that opens the
  // same Поиск → Сортировка → Категории menu as the right edge, so filters are
  // discoverable without hunting for the right-edge gesture. Shown only while a
  // dashenka_cherry_grid activity is on top; hidden everywhere else in Lampa.
  //
  // NOTE (global search): Lampa's global-search registration API
  // (Lampa.Search component) is NOT exercised by the reference (sisi defines a
  // `Search` object but never registers it — addSourceSearch() is commented
  // out). Registering Cherry into the system-wide search bar is therefore
  // unverified and risky; left as a TODO rather than guessed. The header button
  // below is the safe, clear win that satisfies the discoverability goal.
  // TODO(global-search): register Cherry into Lampa.Search once the API is
  // confirmed on a live runtime (open the all-sources search grid for the query).
  // ============================================================
  function addFilterButton() {
    if (window.cherry_filter_btn_ready) return;
    if (!$('.head .open--search').length) return; // header not present
    window.cherry_filter_btn_ready = true;

    var activi;
    var timer;
    var button = $(
      '<div class="head__action selector cherry-filter-btn">' +
        '<svg height="36" viewBox="0 0 38 36" fill="none" xmlns="http://www.w3.org/2000/svg">' +
          '<rect x="1.5" y="1.5" width="35" height="33" rx="1.5" stroke="currentColor" stroke-width="3"></rect>' +
          '<rect x="7" y="8" width="24" height="3" rx="1.5" fill="currentColor"></rect>' +
          '<rect x="7" y="16" width="24" height="3" rx="1.5" fill="currentColor"></rect>' +
          '<rect x="7" y="25" width="24" height="3" rx="1.5" fill="currentColor"></rect>' +
          '<circle cx="13.5" cy="17.5" r="3.5" fill="currentColor"></circle>' +
          '<circle cx="23.5" cy="26.5" r="3.5" fill="currentColor"></circle>' +
          '<circle cx="21.5" cy="9.5" r="3.5" fill="currentColor"></circle>' +
        '</svg>' +
      '</div>'
    );

    button.hide().on('hover:enter', function () {
      // Resolve the live component instance (Manifest digital quirk: in newer
      // builds activity.component is the instance; in older it is a factory).
      if (!activi) return;
      var inst = (Lampa.Manifest && Lampa.Manifest.app_digital >= 300)
        ? activi.activity.component
        : (typeof activi.activity.component === 'function' ? activi.activity.component() : activi.activity.component);
      if (inst && inst.openActionsMenu) inst.openActionsMenu();
    });

    $('.head .open--search').after(button);

    Lampa.Listener.follow('activity', function (e) {
      if (e.type === 'start') activi = e.object;
      clearTimeout(timer);
      timer = setTimeout(function () {
        if (activi && activi.component !== 'dashenka_cherry_grid') {
          button.hide();
          activi = false;
        }
      }, 1000);

      if (e.type === 'start' && e.component === 'dashenka_cherry_grid') {
        button.show();
        activi = e.object;
      }
    });
  }

  // ============================================================
  // INIT
  // ============================================================
  // Lampa's «Расширения» list shows the `name` of the plugin's record and «Без названия» when
  // there is none (fresh install on Lampa 1.13.3, stand 2026-10-07). Fill it in once — only when
  // empty, so a name the user typed is kept.
  function _nameInExtensions() {
    try {
      var list = Lampa.Storage.get('plugins', []), changed = false;
      if (!Array.isArray(list)) return;
      list.forEach(function (p) {
        if (p && typeof p === 'object' && /cherry-plugin\/plugin\.js/.test(p.url || '') && !p.name) {
          p.name = 'Cherry'; if (!p.author) p.author = '@aawersom'; changed = true;
        }
      });
      if (changed) Lampa.Storage.set('plugins', list);
    } catch (e) {}
  }

  function startPlugin() {
    // First run: if key was never explicitly saved, store the default and notify user.
    if (Lampa.Storage.get('cherry_proxy_key', null) === null) {
      Lampa.Storage.set('cherry_proxy_key', '1206');
      setTimeout(function () {
        Lampa.Noty.show(Lampa.Lang.translate('cherry_proxy_key_init'), { time: 7000 });
      }, 1500);
    }

    addLang();
    addStyles();

    // UX-C: register preview toggle in Lampa settings. Long-press on the main
    // title remains as a fallback when SettingsApi is unavailable.
    if (Lampa.SettingsApi && Lampa.SettingsApi.addComponent && Lampa.SettingsApi.addParam) {
      Lampa.SettingsApi.addComponent({
        component: 'cherry',
        name: 'Cherry · v' + CHERRY_VERSION,
        icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12 21s-7-4.35-9.5-8.5C0.5 9 2 5 5.5 5c2 0 3.5 1.5 4 2.5C10 6.5 11.5 5 13.5 5 17 5 18.5 9 16.5 12.5 14 16.65 12 21 12 21z" fill="#e75480"/></svg>'
      });
      Lampa.SettingsApi.addParam({
        component: 'cherry',
        param: { name: 'cherry_preview_enabled', type: 'trigger', default: true },
        field: { name: Lampa.Lang.translate('cherry_preview_setting'), description: '' }
        // 'trigger' params auto-persist to Lampa.Storage under param.name (== our storage key),
        // so no onChange handler is needed — read path Lampa.Storage.get('cherry_preview_enabled') works.
      });
    } else if (Lampa.SettingsApi) {
      console.warn('[Cherry] SettingsApi present but addComponent/addParam unavailable — using long-press fallback');
    }

    Lampa.Component.add('dashenka_cherry_main', CherryMain);
    Lampa.Component.add('dashenka_cherry_grid', CherryGrid);

    // P3.4: persistent header filter button for dashenka_cherry_grid screens.
    try { addFilterButton(); } catch (e) { console.warn('[Cherry] addFilterButton failed', e); }

    _followTimeline();

    // Revoke HLS blob URLs on player close; push related panel if available (REQ-4).
    Lampa.Listener.follow('player', function (e) {
      if (e.type === 'destroy') {
        if (_blobUrls.length) {
          _blobUrls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (_) {} });
          _blobUrls = [];
        }
        // REQ-4: invalidate any in-flight getRelated then push a PAGINATED related
        // grid if page-1 related existed. We push the video + source (not the
        // snapshot) so the panel scrolls via _gridLoad's related_video branch.
        _relatedGeneration++;
        if (_pendingRelated.length && _relatedVideo && _relatedSrc) {
          var rSrc  = _relatedSrc;
          var rVid  = _relatedVideo;
          _pendingRelated = [];
          _relatedSrc     = null;
          _relatedVideo   = null;
          Lampa.Activity.push({
            component:            'dashenka_cherry_grid',
            title:                Lampa.Lang.translate('cherry_related'),
            source_id:            rSrc.id,
            related_video:        rVid,
            related_video_source: rSrc.id,
            page:                 1
          });
        }
      }
    });
  }

  // SOURCE ADAPTERS
  // ============================================================

// ============================================================
// CHERRY — SOURCE ADAPTERS TIER 1
// Eporner, Pornhub, Xvideos, Xnxx, Spankbang,
// Hqporner, Youjizz, Tizam, Ebalovo, HellPorno, NoodleMagazine
// ============================================================

// ---- Shared helpers ----

function parseDur(str) {
  if (!str) return 0;
  str = ('' + str).trim();
  if (/^\d+$/.test(str)) return parseInt(str, 10);
  // ISO-8601 duration (schema.org itemprop="duration" content="PT13M10S" / "PT790S").
  var iso = str.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (iso && (iso[1] || iso[2] || iso[3])) {
    return (iso[1] ? parseInt(iso[1], 10) * 3600 : 0) +
           (iso[2] ? parseInt(iso[2], 10) * 60 : 0) +
           (iso[3] ? parseInt(iso[3], 10) : 0);
  }
  // Colon form (12:34 / 1:02:03) — handle before the h/m/s scan so it isn't shadowed.
  // Only when every part is a plain number; mixed unit+colon (xozilla "17m:37s") must
  // fall through to the unit scan below, else Number("17m")=NaN poisons the result.
  if (str.indexOf(':') !== -1) {
    var p = str.split(':').map(Number);
    var allNum = p.length >= 2 && p.every(function (n) { return !isNaN(n); });
    if (allNum && p.length === 2) return p[0] * 60 + p[1];
    if (allNum && p.length === 3) return p[0] * 3600 + p[1] * 60 + p[2];
  }
  // Unit form: any of h / m(in) / s, in any combination, spaces tolerated.
  // Examples handled: "7min", "7 min", "1h2min", "1h 2m", "1h", "12m34s".
  var h = str.match(/(\d+)\s*h/i);
  var m = str.match(/(\d+)\s*m(?:in)?(?![a-z])/i);
  var s = str.match(/(\d+)\s*s(?![a-z])/i);
  if (h || m || s) {
    return (h ? parseInt(h[1], 10) * 3600 : 0) +
           (m ? parseInt(m[1], 10) * 60 : 0) +
           (s ? parseInt(s[1], 10) : 0);
  }
  return 0;
}

function parseViews(str) {
  if (!str) return 0;
  str = ('' + str).replace(/[,\s]/g, '');
  if (/k$/i.test(str)) return parseInt(str) * 1000;
  if (/m$/i.test(str)) return parseInt(str) * 1000000;
  return parseInt(str, 10) || 0;
}

// Hover/teaser clips that pages embed for OTHER cards (KVS data-preview …_preview.mp4, xhamster
// thumb-v*.xhcdn.com/…t.av1.mp4, trailers). Never a candidate for the video itself.
var _CLIP_URL_RX = /preview|trailer|teaser|thumb/i;

function extractStreams(html) {
  var quality = {};
  var url = '';
  var m;
  // KVS get_file pattern
  var kvs = html.match(/https?:\/\/[^"'\s]+get_file[^"'\s]+\.mp4[^"'\s]*/g);
  // Skip hover clips: every sidebar/related card carries data-preview="…get_file/…/{itsId}_preview.mp4"
  // — taking one played a clip of ANOTHER video (porno666, stand 2026-10-07: «не то видео»).
  // …and a site that hides the word (lenkino: get_file/27/{opaque token}.mp4/) still marks the clip by the attribute: an
  // 8-second clip of a related card played as the video (TV 2026-10-17)
  var clips = {}, cRe = /data-preview="([^"]+)"/g, cm;
  while ((cm = cRe.exec(html)) !== null) clips[cm[1]] = 1;
  if (kvs) kvs.forEach(function(u) {
    if (_CLIP_URL_RX.test(u) || clips[u]) return;
    var q = (u.match(/(\d{3,4}p)/i) || ['', 'mp4'])[1]; quality[q] = u;
  });
  // Source tags with res/label/title attribute (both orders)
  var srcRe = /<source\s[^>]*src="([^"]+)"[^>]*(?:res|label|title)="([^"]+)"/gi;
  while ((m = srcRe.exec(html)) !== null) quality[m[2]] = m[1];
  var srcRe2 = /<source\s[^>]*(?:res|label|title)="([^"]+)"[^>]*src="([^"]+)"/gi;
  while ((m = srcRe2.exec(html)) !== null) quality[m[1]] = m[2];
  // JWPlayer sources:[...] array multi-quality branch
  function findMatchingBracket(str, openIdx, openCh, closeCh) {
    var depth = 0, inStr = false, strCh = '';
    for (var i = openIdx; i < str.length; i++) {
      var c = str[i];
      if (inStr) {
        if (c === strCh) {
          var bs = 0;
          for (var j = i - 1; j >= 0 && str[j] === '\\'; j--) bs++;
          if (bs % 2 === 0) inStr = false;
        }
        continue;
      }
      if (c === '"' || c === "'") { inStr = true; strCh = c; continue; }
      // Track depth for both bracket types — handles mixed [{...}, {...}] nesting
      if (c === '{' || c === '[') { depth++; continue; }
      if (c === closeCh || c === '}' || c === ']') {
        if (--depth === 0) return i;
      }
    }
    return -1;
  }
  var srcArrayM = /sources\s*:\s*\[/i.exec(html);
  if (srcArrayM) {
    var arrOpen = html.indexOf('[', srcArrayM.index + srcArrayM[0].length - 1);
    if (arrOpen !== -1) {
      var arrClose = findMatchingBracket(html, arrOpen, '[', ']');
      if (arrClose !== -1) {
        var block = html.slice(arrOpen + 1, arrClose);
        var fileRe2  = /['"]file['"]\s*:\s*['"]([^'"]+\.(?:mp4|m3u8))['"]/i;
        var labelRe2 = /['"]label['"]\s*:\s*['"]([^'"]+)['"]/i;
        var bi = 0;
        while (bi < block.length) {
          var objStart = block.indexOf('{', bi);
          if (objStart === -1) break;
          var objEnd = findMatchingBracket(block, objStart, '{', '}');
          if (objEnd === -1) break;
          var obj = block.slice(objStart, objEnd + 1);
          var fm2 = fileRe2.exec(obj);
          var lm2 = labelRe2.exec(obj);
          if (fm2 && lm2 && !quality[lm2[1]]) quality[lm2[1]] = fm2[1];
          bi = objEnd + 1;
        }
      }
    }
  }
  // JWPlayer / generic file
  var jwRe = /['"]file['"]\s*:\s*['"]([^'"]+\.(?:mp4|m3u8))['"]/g;
  while ((m = jwRe.exec(html)) !== null) { if (!url) url = m[1]; }
  // Plain source tags
  var plainRe = /<source\s[^>]*src="([^"]+\.(?:mp4|m3u8)[^"']*)"/gi;
  while ((m = plainRe.exec(html)) !== null) { if (!url) url = m[1]; }
  // Fallback: find any mp4 URL (http/https or protocol-relative)
  if (!url && !Object.keys(quality).length) {
    var anyAll = html.match(/(?:https?:)?\/\/[^"'\s]+\.mp4[^"'\s]*/g) || [];
    for (var ai = 0; ai < anyAll.length && !url; ai++) if (!_CLIP_URL_RX.test(anyAll[ai])) url = anyAll[ai];
  }
  if (!url && Object.keys(quality).length) url = quality[Object.keys(quality)[0]];
  // Normalize protocol-relative URLs to https://
  function fixProto(u) { return (u && u.slice(0, 2) === '//') ? 'https:' + u : u; }
  url = fixProto(url);
  Object.keys(quality).forEach(function(k) { quality[k] = fixProto(quality[k]); });
  return { url: url, quality: quality };
}

// Strip HTML tags from a string
function stripTags(str) {
  // Remove tags, then fully decode entities via the shared _decodeHtml (numeric + hex +
  // named). Scraped titles routinely carry &iexcl; &uacute; &ndash; &#039; etc. — decoding
  // them HERE fixes every parser that titles through stripTags, not just one site.
  return _decodeHtml(String(str == null ? '' : str).replace(/<[^>]+>/g, ''));
}

// Final title fallback: derive a readable title from a video URL's last slug
// segment. Strips extension + leading numeric id, decodes, hyphens→spaces.
// Returns '' for purely-numeric slugs so callers keep their own fallback.
// A listing that cut the title («Rough Pregnant Sex Sophia Leone Gets It The Way She ...») is finished from the
// video URL's slug — most sites build it from the full title. The prefix words must open the slug (the last one
// may itself be cut: «fuck...» → «fucked»); added words follow the prefix's casing. Anything else stays as is.
// Search ranks and dedups by title words, so a cut title also hid videos from search.
function _completeTitle(title, url) {
  var t = String(title || ''), m = /^([\s\S]*?)\s*(?:\.\.\.|…)\s*$/.exec(t);
  if (!m || !m[1] || !url) return t;
  var seg;
  try { seg = decodeURIComponent(String(url).split('?')[0].split('#')[0].replace(/\/+$/, '').split('/').pop() || ''); }
  catch (e) { return t; }
  var sw = _normText(seg.replace(/\.(html?|php)$/i, '').replace(/[-_]+/g, ' ')).split(' ').filter(Boolean);
  var raw = m[1].split(/\s+/).filter(Boolean), pw = _normText(m[1]).split(' ').filter(Boolean);
  if (sw.length && /^\d+$/.test(sw[0]) && pw.length && !/^\d+$/.test(pw[0])) sw.shift();   // «12345-title»
  if (!pw.length || sw.length <= pw.length) return t;
  for (var i = 0; i < pw.length; i++) {
    if (sw[i] !== pw[i] && !(i === pw.length - 1 && sw[i].indexOf(pw[i]) === 0)) return t;
  }
  var start = pw.length;
  if (sw[pw.length - 1] !== pw[pw.length - 1]) {          // the last word was cut: replace it by the slug's
    start = pw.length - _normText(raw.pop()).split(' ').length;
  }
  var caps = raw.filter(function (w) { return /^[A-ZА-ЯЁ]/.test(w); }).length, letters = raw.filter(function (w) { return /^[A-Za-zА-Яа-яЁё]/.test(w); }).length;
  var titleCase = letters && caps / letters >= 0.6;
  var rest = sw.slice(start).map(function (w) { return titleCase ? w.charAt(0).toUpperCase() + w.slice(1) : w; });
  return (raw.join(' ') + ' ' + rest.join(' ')).trim();
}

function _titleFromUrl(url) {
  if (!url) return '';
  try {
    var seg = String(url).split('?')[0].split('#')[0].replace(/\/+$/, '').split('/').pop() || '';
    seg = seg.replace(/\.(html?|php)$/i, '').replace(/^\d+[-_]/, '');
    seg = decodeURIComponent(seg).replace(/[-_]+/g, ' ').trim();
    if (/^\d+$/.test(seg)) return '';
    return seg.charAt(0).toUpperCase() + seg.slice(1);
  } catch (e) { return ''; }
}

// Generic words that dilute «Похожие по названию» relevance (the "woodman"
// effect: keeping 'casting' over the model's name keys the search on the genre
// instead of the distinctive subject). Stripped BEFORE picking top keywords so
// the query leans on names/acts. EN + RU high-frequency fillers + porn-generic.
var STOP_WORDS = (function () {
  var list = ('the a an and or of to in on at for with from by as is are be ' +
    'his her she he it its they them you your my our this that these those ' +
    'hot sex porn porno video videos girl girls guy guys teen milf babe babes ' +
    'amateur scene clip full hd new free' + ' ' +
    'и в во на с со по для она его ее их они ты вы мой моя наш это эта эти тот ' +
    'как что так все всё за из от до о об у не да нет porno секс порно видео ' +
    'девушка девушки парень молодая молодые любительское сцена новое').split(/\s+/);
  var set = {};
  for (var i = 0; i < list.length; i++) if (list[i]) set[list[i]] = true;
  return set;
})();

// Build the «Похожие по названию» query from a card title: drop punctuation,
// remove STOP_WORDS, then take the top distinctive words. Robust fallback: if
// filtering empties the list, use the unfiltered top words (never empty query).
function _searchKeywords(title, limit) {
  var n = limit || 4;
  var all = (title || '').replace(/[^a-zа-яё0-9\s]/gi, '').trim().split(/\s+/).filter(Boolean);
  var kept = all.filter(function (w) { return !STOP_WORDS[w.toLowerCase()]; });
  var words = (kept.length ? kept : all).slice(0, n);
  return words.join(' ');
}

// The words that make a title THIS video, for «Похожие» / «Похожие названия». Measured on the TV (2026-10-11): the old
// query (first 4 words, ALL required) found 1–21 videos, half of them the seed again; ranking by 4 words put other
// «Daniels» above «dani daniels». Now: every content word of the title (fillers and porn-generic words dropped)
// in title order; a candidate is scored by the words AND word pairs it shares with the seed (a shared pair —
// «dani daniels», «oil foot» — is the strongest signal; a word rare in the candidate pool outweighs a common one);
// the site is asked for a performer name, else a distinctive word plus a topic word (_similarQuery).
var _SIMILAR_FILLER = (function () {
  var set = {}, list = ('fuck fucks fucked fucking gets get got getting hard big huge cock dick pussy ass tits boobs sexy horny ' +
    'gives give takes take loves love wants want first time very real really best great little bit one two three ever ' +
    'hottest hot video videos sex porn full scene part new free hd into onto over after while when were have just then ' +
    'too good rare content exclusive exclusives weekly dot com www official premium their them ' +
    // praise says nothing about the video: «Stunning Babe Lindsay Lee First Ever DP» was searched as «stunning dp» (TV 2026-10-13)
    'stunning gorgeous lovely pretty cute amazing incredible beautiful ' +
    'onlyfans fansly leaked leak leaks ' +
    'трахает трахнул ебет выебал большой большая большие красивая сочная горячая').split(/\s+/);
  for (var i = 0; i < list.length; i++) set[list[i]] = true;
  return set;
})();
// Two-letter act tags survive the length floor («first time DP» had no other content word).
var _SHORT_TAGS = { dp: 1 };
// A keyboard-mash upload name says nothing: letters mixed with digits («rya7jjb9u») or hardly a vowel («lhdstgkpjfs»,
// «ntbirsnfrply» — pornone's related block, TV 2026-10-14). Such a title has no content word → it goes last in «Похожие».
function _gibberish(w) {
  if (w.length >= 6 && /[0-9]/.test(w) && /[a-zа-я]/.test(w)) return true;
  if (w.length < 6) return false;
  var v = (w.match(/[aeiouyаеиоуыэюя]/g) || []).length;
  return v / w.length < 0.2;
}
function _similarWords(title) {
  return _normText(String(title || '').replace(/['’]s\b/gi, ''))
    .replace(/\bstep (sister|sis|brother|bro|mom|mother|dad|father|son|daughter)\b/g, 'step$1')   // «Step-sister» = «stepsister»
    .split(' ').filter(function (w) {
      return (w.length > 2 || _SHORT_TAGS[w]) && !STOP_WORDS[w] && !_SIMILAR_FILLER[w] && !/^\d+$/.test(w) && !_gibberish(w);
    });
}
// Act / theme words — the EN side of the RU→EN map and the synonym table: what a title is ABOUT, as opposed to the words
// that make it this video (names, series). Built on first use (both tables are defined further down).
var _TAGS = null;
function _isTag(w) {
  if (!_TAGS) {
    _TAGS = { dp: 1 };
    var add = function (list) {
      list.forEach(function (p) { p.split(' ').forEach(function (x) { if (x.length > 2 && !STOP_WORDS[x] && !_SIMILAR_FILLER[x]) _TAGS[x] = 1; }); });
    };
    for (var k in _RU_EN) add(_RU_EN[k]);
    for (var s in _SEARCH_SYN) add(_SEARCH_SYN[s]);
  }
  return !!_TAGS[w];
}
/** Content words in title order, de-duplicated, at most `limit` (8). */
function _similarKeywords(title, limit) {
  var out = [];
  _similarWords(title).forEach(function (w) { if (out.indexOf(w) === -1 && out.length < (limit || 8)) out.push(w); });
  return out;
}
/**
 * A performer name the title spells out: two Name-shaped words that are no topic, filler or stop word — «Sexy asian Emiri
 * Momota is banged…», «Lina Migurtt's POV…», «… With Moka Mora». In a Title Case title every word is capitalised, so
 * there only a pair framed by separators («- Anastasia Knight -», «with …», the title's start or end) counts — the old
 * «With X Y» pattern took «Hot Step» from «…With Hot Step Sister - Anastasia Knight - …».
 */
function _similarName(title) {
  var toks = String(title || '').split(/\s+/), words = [], sep = true, i;
  for (i = 0; i < toks.length; i++) {
    var raw = toks[i];
    if (!raw) continue;
    if (/^[-–|:&,+]+$/.test(raw) || /^(with|ft\.?|feat\.?|featuring|starring|and|by|vs\.?)$/i.test(raw)) {
      if (words.length) words[words.length - 1].after = true;
      sep = true;
      continue;
    }
    var w = raw.replace(/^[("'«\[]+/, '').replace(/['’]s$/i, '').replace(/[)"'»\],.:;!?|–-]+$/, '');
    words.push({ w: w, before: sep, after: /[-–|:,;!?)\]]$|['’]s$/i.test(raw) });
    sep = /[-–|:,;!?)\]]$/.test(raw);
  }
  var letters = 0, caps = 0;
  words.forEach(function (x) { if (/^[A-Za-zА-Яа-яЁё]/.test(x.w)) { letters++; if (/^[A-ZА-ЯЁ]/.test(x.w)) caps++; } });
  var titleCase = letters >= 3 && caps / letters >= 0.6;
  var shaped = /^[A-ZА-ЯЁ][a-zа-яё]+$/;
  function plain(x) { var l = x.toLowerCase(); return l.length < 3 || STOP_WORDS[l] || _SIMILAR_FILLER[l] || _isTag(l); }
  for (i = 0; i + 1 < words.length; i++) {
    var a = words[i], b = words[i + 1];
    if (a.after || !shaped.test(a.w) || !shaped.test(b.w) || plain(a.w) || plain(b.w)) continue;
    if (titleCase && !(a.before || b.after || i + 2 === words.length)) continue;
    return a.w + ' ' + b.w;
  }
  return '';
}
// What to ask a site's own search for: a spelled-out name; else one word that makes the title this video plus one
// topic word («cursed hentai» for «The cursed prince … hentai femdom»); else the two leading content words.
function _similarQuery(title) {
  var name = _similarName(title);
  if (name) return name;
  var kw = _similarKeywords(title), word = '', tag = '';
  kw.forEach(function (w) { if (_isTag(w)) { if (!tag) tag = w; } else if (!word) word = w; });
  return (word && tag) ? word + ' ' + tag : kw.slice(0, 2).join(' ');
}
function _uniqWords(list) {
  var out = [];
  for (var i = 0; i < list.length; i++) if (out.indexOf(list[i]) === -1) out.push(list[i]);
  return out;
}
/**
 * Candidates ranked by similarity to the seed; never the seed. A shared word counts by how telling it is in THIS pool —
 * rare among the candidates (a name, a series) far above one most of them carry (the words the site was searched for,
 * «asian» in an «asian» search) — plus 2 per shared word pair. Kept: two shared words or a shared pair (one, for a
 * one-word seed such as «first time DP»).
 */
function _similarRank(seedTitle, seedUrl, items) {
  var sw = _similarKeywords(seedTitle, 12), seedN = _normText(seedTitle), list = items || [];
  var words = list.map(function (v) { return _similarWords(v.title); }), df = {}, n = list.length;
  words.forEach(function (w) { _uniqWords(w).forEach(function (x) { df[x] = (df[x] || 0) + 1; }); });
  var need = Math.min(2, sw.length);
  return list.map(function (v, i) {
    var w = words[i], shared = 0, s = 0, pair = false;
    sw.forEach(function (x) { if (w.indexOf(x) !== -1) { shared++; s += Math.log((n + 1) / (df[x] + 1)) + 0.5; } });
    for (var a = 0; a < sw.length - 1; a++) {
      var p = sw[a] + ' ' + sw[a + 1];
      for (var j = 0; j < w.length - 1; j++) if (w[j] + ' ' + w[j + 1] === p) { s += 2; pair = true; break; }
    }
    return { v: v, s: s, ok: need && (shared >= need || pair), i: i };
  })
    .filter(function (x) { return x.ok && x.v.url !== seedUrl && _normText(x.v.title) !== seedN; })
    .sort(function (a, b) { return b.s - a.s || ((a.v._srcRank || 0) - (b.v._srcRank || 0)) || a.i - b.i; })
    .map(function (x) { return x.v; });
}
/**
 * One card per video on a screen. The same upload on several sites (title words ≥75% alike) — and, for «Похожие»,
 * a copy of the seed itself — took whole rows: «HER TITS CURE DEPRESSION» three times, the seed's reposts first. A repost
 * of a card already listed (`memo.seen`, kept across a grid's pages and late batches) is dropped; a short bare title
 * («Angela White», «Threesome») may be a different video, so it moves to the end of the page instead. ALL title words
 * count here, not just the content words: «Good Girls Take Dick As Breakfast» has a single content word.
 */
function _titleWords(t) {
  // a bracketed tail is the uploader's label, not the video: «… First Ever DP [4K Porn]» = «… First Ever DP (Lindsay Lee,
  // Donny Sins & Milan Ponjevic)» (three sites, one scene — TV 2026-10-13)
  var core = String(t || '').replace(/\[[^\]]*\]|\([^)]*\)/g, ' ');
  if (!_normText(core)) core = String(t || '');
  return _uniqWords(_normText(core.replace(/['’]s\b/gi, '')).split(' ').filter(Boolean));
}
function _jaccard(a, b) {
  if (!a.length || !b.length) return 0;
  var common = 0;
  a.forEach(function (x) { if (b.indexOf(x) !== -1) common++; });
  return common / (a.length + b.length - common);
}
function _oneCardPerVideo(items, seedTitle, memo) {
  memo = memo || {};
  var seen = memo.seen || (memo.seen = []), seedW = seedTitle ? _titleWords(seedTitle) : [];
  var kept = [], later = [];
  (items || []).forEach(function (v) {
    var w = _titleWords(v.title);
    if (seedW.length >= 3 && _jaccard(w, seedW) >= 0.75) return;
    for (var i = 0; i < seen.length; i++) {
      if (_jaccard(w, seen[i]) >= 0.75) { if (w.length < 3) later.push(v); return; }
    }
    seen.push(w);
    kept.push(v);
  });
  return kept.concat(later);
}
/** The site's own «Похожие»: the most similar first, the rest in the site's order (nothing dropped but the seed). */
function _similarFirst(seedTitle, seedUrl, items) {
  var top = _similarRank(seedTitle, seedUrl, items), seedN = _normText(seedTitle);
  var rest = (items || []).filter(function (v) { return top.indexOf(v) === -1 && v.url !== seedUrl && _normText(v.title) !== seedN; });
  // a title without one content word («2 cl», «麻豆», «.... ...» — pornone's end-screen uploads) says nothing: last
  var named = rest.filter(function (v) { return _similarWords(v.title).length; });
  return top.concat(named, rest.filter(function (v) { return named.indexOf(v) === -1; }));
}

/**
 * The joined handle of a name query: «amira west» → «amirawest». OnlyFans uploads go by the handle («Amirawest 026»),
 * and a site's search for the two words misses them (2026-10-16). Only for 2–3 plain Latin words that are no topic /
 * filler / stop words — «big tits» has no handle. '' otherwise.
 */
function _nameWords(query) {
  // «amira west onlyfans» → [amira, west]: stop / filler words are dropped before the join
  var w = _normText(query).split(' ').filter(function (x) { return x && !STOP_WORDS[x] && !_SIMILAR_FILLER[x]; });
  if (w.length < 2 || w.length > 3) return null;
  for (var i = 0; i < w.length; i++) if (!/^[a-z]{3,}$/.test(w[i]) || _isTag(w[i])) return null;
  return w;
}
function _nameHandle(query) { var w = _nameWords(query); return w ? w.join('') : ''; }
/** A site's search; when it names no video with every query word, the same site is asked for the joined handle too. */
function _searchWithHandle(src, query, page, sort) {
  return Promise.resolve(src.search(query, page, sort)).then(function (r) {
    r = r || { items: [] };
    var w = _nameWords(query);
    var named = function (v) { var t = _normText(v.title); return w.every(function (x) { return t.indexOf(x) !== -1; }); };
    if (!w || (r.items || []).some(named)) return r;
    return Promise.resolve(src.search(w.join(''), page, sort)).then(function (r2) {
      var seen = {}, items = [];
      ((r2 && r2.items) || []).concat(r.items || []).forEach(function (v) { if (v && !seen[v.id]) { seen[v.id] = 1; items.push(v); } });
      return { items: items, total_pages: Math.max(r.total_pages || 1, (r2 && r2.total_pages) || 1) };
    }, function () { return r; });
  });
}


// Infinite-scroll pagination without fragile markup parsing: a full page implies
// there's a next one; a short page is the last. `full` = the per-source page size
// (or a low floor). Returns the page number to report as total_pages.
function _derivePages(itemsLen, page, full) {
  // "Has more pages" if this page came back at least half-full (tolerant to per-site
  // count variance). When it does, promise a GENEROUS window ahead so the base
  // InteractionCategory keeps requesting on scroll — returning page+1 made it stop
  // after a single extra page (the infinite-scroll bug). A short/empty page caps it.
  // nextPageReuest re-derives each page, so the window re-extends as long as pages
  // stay full → effectively infinite while the site has content.
  var f = full || 12;
  var hasMore = itemsLen >= Math.max(1, Math.floor(f / 2));
  return hasMore ? (page + 50) : page;
}

// ============================================================
// CHERRY — SOURCE ADAPTERS TIER 2
// Porntrex, Xozilla, 3Movs, Analdin, PornVe, FamilyPorn,
// Porndig, CrocoTube, Huyamba, VePorn, Ebun, LenPorno,
// 24Rolika, JopaOnline, PornOne, Pornobolt, PerfektDamen, GayPornTube
// ============================================================

// ---------------------------------------------------------------------------
// Shared card parser utilities
// ---------------------------------------------------------------------------

/**
 * Extract text content from an HTML attribute or tag region.
 * @param {string} html
 * @param {RegExp} rx
 * @param {number} [group=1]
 * @returns {string}
 */
function _attr(html, rx, group) {
    var m = rx.exec(html);
    return m ? (m[group != null ? group : 1] || '').trim() : '';
}

/**
 * Decode common HTML entities found in title strings.
 * @param {string} str
 * @returns {string}
 */
// Named entities common in scraped titles (Latin accents, punctuation dashes/quotes,
// symbols). Numeric (&#233;) and hex (&#xE9;) are handled generically below, so only
// NAMED ones need a map. Unknown named entities are left literal (safe, never mangled).
var _HTML_ENTITIES = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", excl: '!', nbsp: ' ',
    // HTML5 punctuation names some sites emit (pornone «E&period;r», «&lpar;6&rpar;», xvideos &times;)
    period: '.', comma: ',', colon: ':', semi: ';', quest: '?', num: '#', percnt: '%', lpar: '(', rpar: ')',
    lsqb: '[', rsqb: ']', lbrack: '[', rbrack: ']', lcub: '{', rcub: '}', lbrace: '{', rbrace: '}', bsol: '\\', grave: '`', ast: '*', plus: '+', equals: '=', sol: '/',
    vert: '|', lowbar: '_', hyphen: '-', dash: '-', commat: '@', dollar: '$', times: '×', divide: '÷', star: '☆', hearts: '♥',
    iexcl: '¡', iquest: '¿', laquo: '«', raquo: '»', hellip: '…',
    ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
    deg: '°', middot: '·', bull: '•', copy: '©', reg: '®', trade: '™',
    euro: '€', pound: '£', cent: '¢', sect: '§',
    eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë',
    aacute: 'á', agrave: 'à', acirc: 'â', auml: 'ä', atilde: 'ã', aring: 'å',
    iacute: 'í', igrave: 'ì', icirc: 'î', iuml: 'ï',
    oacute: 'ó', ograve: 'ò', ocirc: 'ô', ouml: 'ö', otilde: 'õ', oslash: 'ø',
    uacute: 'ú', ugrave: 'ù', ucirc: 'û', uuml: 'ü', yacute: 'ý', yuml: 'ÿ',
    ntilde: 'ñ', ccedil: 'ç', szlig: 'ß',
    Eacute: 'É', Aacute: 'Á', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú',
    Ntilde: 'Ñ', Ccedil: 'Ç', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü'
};
// Repair text whose UTF-8 bytes were decoded as Windows-1252 / Latin-1 upstream (eporner's API:
// «HeiÃŸe Erwachsene … WeiÃ\u009fen» for «Heiße … Weißen», stand 2026-10-07). Only text with the
// telltale lead byte (U+00C2…U+00F4 + a continuation char) is touched; every char is mapped back to
// its byte and the bytes are re-decoded as UTF-8 — anything that does not round-trip stays as is.
// The lead range covers 3-byte UTF-8 too, so CJK titles («ç\u0088±ç\u008e©…» → «爱玩…», eporner
// 2026-10-08) are repaired; real Latin text (Ménage, Señorita) has no continuation char after it.
var _CP1252 = { 0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
    0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92,
    0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A,
    0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F };
function _fixMojibake(str) {
    str = String(str == null ? '' : str);
    if (!/[Â-ô][\u0080-¿ŒœŠšŸŽžƒˆ˜–-›€™]/.test(str)) return str;
    var hex = '';
    for (var i = 0; i < str.length; i++) {
        var c = str.charCodeAt(i), b = c <= 0xFF ? c : _CP1252[c];
        if (b === undefined) return str;
        hex += '%' + (b < 16 ? '0' : '') + b.toString(16);
    }
    try { return decodeURIComponent(hex); } catch (e) { return str; }
}

// A stored card title as it should be shown: entities decoded, mojibake repaired, and the
// «&#'s» leftover of a half-stripped «&#039;» (youjizz titles saved before v0.13.26) mended.
function _cleanTitle(str) {
    return _fixMojibake(_decodeHtml(String(str == null ? '' : str).replace(/&#'/g, "'")))
        .replace(/[​-‍⁠﻿]/g, '');
}

function _decodeHtml(str) {
    return String(str == null ? '' : str)
        .replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]*);/gi, function (m, e) {
            if (e.charAt(0) === '#') {
                var isHex = (e.charAt(1) === 'x' || e.charAt(1) === 'X');
                var code = isHex ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
                return isNaN(code) ? m : String.fromCharCode(code);
            }
            return _HTML_ENTITIES.hasOwnProperty(e) ? _HTML_ENTITIES[e] : m;  // unknown named → leave literal
        })
        .trim();
}

// Language subdomains translate a page: rt.pornhub.com (the API's card links) and ru.xhamster.com (every xhamster card
// saved before v0.13.44) render the «Похожие» block in machine Russian («Сосать Трах Сперму - Любительское
// ВосемьДвадцать»). The original host keeps the uploaders' titles.
function _origPage(u) {
  return String(u || '').replace(/^https?:\/\/[a-z]{2,3}\.pornhub\.com\//i, 'https://www.pornhub.com/')
    .replace(/^https?:\/\/[a-z]{2}\.xhamster\.com\//i, 'https://xhamster.com/');
}

// ---- Search text normalization + light synonyms (global search relevance) -------------
// Normalize for matching/dedup: lowercase, ё→е, non-alphanumeric → space, collapse.
// Parse the JSON array literal that starts at html[start] === '[' (string-aware bracket scan,
// so `];` inside a title can't cut it short). Returns the array or null.
function _jsonArrayAt(html, start) {
    if (start < 0 || html.charAt(start) !== '[') return null;
    var depth = 0, inStr = false, esc = false;
    for (var i = start; i < html.length; i++) {
        var c = html.charAt(i);
        if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
        if (c === '"') inStr = true;
        else if (c === '[' || c === '{') depth++;
        else if (c === ']' || c === '}') { depth--; if (depth === 0) { try { return JSON.parse(html.slice(start, i + 1)); } catch (e) { return null; } } }
    }
    return null;
}
function _normText(s) {
    return (s || '').toLowerCase().replace(/ё/g, 'е')
        .replace(/[^a-z0-9а-я]+/gi, ' ').trim().replace(/\s+/g, ' ');
}
// Conservative synonym groups — a query word matches a title if ANY member appears. Keeps
// recall high for equivalent terms without over-broadening (e.g. "milf" finds "mom"/"mature").
var _SEARCH_SYN = {
    milf: ['milf', 'mature', 'mom', 'mommy', 'mother'],
    mom: ['mom', 'mommy', 'mother', 'milf'],
    mature: ['mature', 'milf', 'mom'],
    teen: ['teen', 'young', 'teenage'],
    young: ['young', 'teen'],
    stepmom: ['stepmom', 'step mom', 'milf', 'mom'],
    stepsister: ['stepsister', 'step sister', 'sister'],
    wife: ['wife', 'wifey'],
    big: ['big', 'huge', 'large'],
    anal: ['anal', 'ass'],
    lesbian: ['lesbian', 'lesbians']
};
// Russian → English concept map. The user searches in Russian but ~18/24 sites have ENGLISH
// titles, so a Cyrillic query sent verbatim returns garbage there. Each RU term maps to its EN
// equivalents (first = primary, used to build the translated site query). Multi-word RU phrases
// are matched greedily BEFORE single words (see _translateQuery) so "большие сиськи" → "big tits".
var _RU_EN = {
    'большие сиськи': ['big tits', 'tits', 'busty'], 'большие титьки': ['big tits', 'tits'],
    'большая грудь': ['big tits', 'busty'], 'большая жопа': ['big ass', 'ass'],
    'большая попа': ['big ass', 'ass'], 'первый раз': ['first time', 'defloration'],
    'молодая мама': ['young mom', 'milf'], 'на публике': ['public'],
    'мама': ['mom', 'milf'], 'мамка': ['milf', 'mom'], 'мамочка': ['milf', 'mom'], 'мать': ['mom', 'milf'],
    'зрелая': ['mature', 'milf'], 'зрелые': ['mature', 'milf'], 'молодая': ['teen', 'young'],
    'молоденькая': ['teen', 'young'], 'молодые': ['teen', 'young'], 'девушка': ['girl'], 'девушки': ['girls'],
    'жена': ['wife'], 'сестра': ['sister', 'stepsister'], 'сестренка': ['sister'], 'мачеха': ['stepmom', 'milf'],
    'брат': ['brother'], 'минет': ['blowjob'], 'отсос': ['blowjob'], 'анал': ['anal'], 'анальный': ['anal'],
    'сиськи': ['tits', 'boobs'], 'титьки': ['tits'], 'грудь': ['tits'], 'жопа': ['ass', 'butt'], 'попа': ['ass', 'butt'],
    'задница': ['ass'], 'блондинка': ['blonde'], 'брюнетка': ['brunette'], 'рыжая': ['redhead'],
    'азиатка': ['asian'], 'японка': ['japanese'], 'негритянка': ['ebony'], 'латинка': ['latina'],
    'лесбиянки': ['lesbian'], 'лесби': ['lesbian'], 'массаж': ['massage'], 'любительское': ['amateur'],
    'домашнее': ['homemade', 'amateur'], 'компиляция': ['compilation'], 'кастинг': ['casting'],
    'чулки': ['stockings'], 'колготки': ['pantyhose'], 'госпожа': ['femdom', 'mistress'], 'игрушки': ['toys'],
    'сквирт': ['squirt'], 'камшот': ['cumshot'], 'групповуха': ['gangbang', 'group'], 'втроем': ['threesome'],
    'волосатая': ['hairy'], 'беременная': ['pregnant'], 'медсестра': ['nurse'], 'учительница': ['teacher'],
    'училка': ['teacher'], 'секретарша': ['secretary'], 'горничная': ['maid'], 'толстая': ['bbw'],
    'пышка': ['bbw'], 'худая': ['skinny'], 'жесткое': ['hardcore'], 'измена': ['cheating'],
    'инцест': ['taboo', 'family'], 'пикап': ['pickup'], 'русская': ['russian'], 'русское': ['russian']
};
// Known RUSSIAN-title sources — they should receive the ORIGINAL Cyrillic query, not the
// translated one (their catalog is in Russian). Everything else defaults to English-title.
var _RU_SOURCES = { tizam: 1, lenporno: 1, '24rolika': 1, ebun: 1, jopaonline: 1, pornobolt: 1, huyamba: 1, ebalovo: 1, porno666: 1, lenkino: 1, pornobriz: 1 };  // xhamster left (v0.13.44): xhamster.com titles are the originals (mostly English)
// More everyday query words (2026-10-07: voice queries like «блондинка в машине», «студентка»
// lost every word the map did not know). Added only where the key is not already mapped.
(function () {
    var extra = {
        'машина': ['car'], 'машине': ['car'], 'офис': ['office'], 'душ': ['shower'], 'ванна': ['bath'],
        'пляж': ['beach'], 'кухня': ['kitchen'], 'спальня': ['bedroom'], 'улица': ['outdoor', 'public'],
        'школьница': ['schoolgirl'], 'студентка': ['student', 'college'], 'студенты': ['college', 'student'],
        'большой': ['big'], 'огромный': ['huge'], 'член': ['cock', 'dick'], 'хуй': ['cock', 'dick'],
        'черный': ['black', 'bbc'], 'негр': ['black', 'bbc'], 'оргия': ['orgy'], 'косплей': ['cosplay'],
        'китаянка': ['chinese'], 'кореянка': ['korean'], 'индианка': ['indian'], 'арабка': ['arab'],
        'француженка': ['french'], 'немка': ['german'], 'итальянка': ['italian'], 'британка': ['british'],
        'спящая': ['sleeping'], 'пьяная': ['drunk'], 'папа': ['dad', 'daddy'], 'отчим': ['stepdad', 'dad'],
        'дочь': ['daughter', 'stepdaughter'], 'дочка': ['daughter', 'stepdaughter'], 'падчерица': ['stepdaughter'],
        'тетя': ['aunt'], 'бабушка': ['granny'], 'бабка': ['granny'], 'старуха': ['granny', 'old'],
        'врач': ['doctor'], 'доктор': ['doctor'], 'порка': ['spanking'], 'связанная': ['bondage', 'tied'],
        'бдсм': ['bdsm'], 'фемдом': ['femdom'], 'ножки': ['feet', 'legs'], 'ступни': ['feet'],
        'хентай': ['hentai'], 'аниме': ['anime', 'hentai'], 'вебкам': ['webcam'], 'соло': ['solo'],
        'мастурбация': ['masturbation'], 'дилдо': ['dildo'], 'страпон': ['strapon'], 'транс': ['trans', 'shemale'],
        'милфа': ['milf'], 'мамаша': ['milf', 'mom'], 'кремпай': ['creampie'], 'кунилингус': ['cunnilingus', 'pussy licking'],
        'фистинг': ['fisting'], 'киска': ['pussy'], 'пизда': ['pussy'], 'попка': ['ass'], 'красотка': ['beauty', 'babe'],
        'худенькая': ['skinny', 'petite'], 'миниатюрная': ['petite'], 'грудастая': ['busty', 'big tits'],
        'татуировки': ['tattoo'], 'очки': ['glasses'], 'униформа': ['uniform'], 'медсестры': ['nurse'],
        'соседка': ['neighbor'], 'подруга': ['girlfriend', 'friend'], 'парень': ['boyfriend', 'guy'],
        'муж': ['husband'], 'рогоносец': ['cuckold'], 'куколд': ['cuckold'], 'свингеры': ['swingers'],
        'двойное проникновение': ['double penetration', 'double penetrated', 'dp', 'dvp', 'dap'], 'глубокая глотка': ['deepthroat'], 'первого лица': ['pov'],
        'скрытая камера': ['hidden camera', 'voyeur'], 'русское порно': ['russian'], 'секс': ['sex']
    };
    for (var k in extra) if (!_RU_EN[k]) _RU_EN[k] = extra[k];
})();

// Russian inflection: a voice recognizer returns «блондинки», «азиатку», «зрелых», «большими
// сиськами» — none of them a dictionary key, so the query reached English-title sites verbatim
// (0 results on eporner/youjizz/porntrex…). _ruStem strips one case/number ending; _ruLookup
// falls back from the exact key to the stem (single words and two-word phrases).
var _RU_STEM_RX = /(ами|ями|ого|его|ому|ему|ыми|ими|ый|ий|ая|яя|ое|ее|ые|ие|ой|ей|ую|юю|ых|их|ам|ям|ах|ях|ов|ев|ом|ем|а|я|о|е|ы|и|у|ю|ь|й)$/;
function _ruStem(w) {
    if (!/[а-я]/.test(w) || w.length < 4) return w;
    var st = w.replace(_RU_STEM_RX, '');
    return st.length >= 3 ? st : w;
}
var _RU_EN_BY_STEM = null;
function _ruLookup(key) {
    if (_RU_EN[key]) return _RU_EN[key];
    if (!_RU_EN_BY_STEM) {
        _RU_EN_BY_STEM = {};
        for (var k in _RU_EN) {
            var sk = k.split(' ').map(_ruStem).join(' ');
            if (!_RU_EN_BY_STEM[sk]) _RU_EN_BY_STEM[sk] = _RU_EN[k];
        }
    }
    return _RU_EN_BY_STEM[key.split(' ').map(_ruStem).join(' ')] || null;
}
// Sources whose SEARCH matches by site TAGS, not title words (stand-measured share of 'blonde'
// results with the word in the title: hqporner 0%, perfektdamen 5%, porndig 17%, eporner/pornhub
// 23%, analdin 26%, xozilla 39% — yet each honours the query). Their results are site-relevant even
// when no title word matches; the global ranker credits them instead of sinking them.
// pornolab: its search reads the release's tag list («[2026, Anal, Blonde, Big Tits, Russian]»), which the card title
// drops — 7 of 45 'blonde' titles name it, 1 of 50 for 'русская', so the global search showed 1–7 of its releases (2026-11-04).
var _TAG_SEARCH = { hqporner: 1, perfektdamen: 1, porndig: 1, eporner: 1, pornhub: 1, analdin: 1, xozilla: 1, pornolab: 1 };  // xhamster left (v0.13.44): original titles → its full-text results carry the query words  // crocotube: English titles (stand-verified) — a Cyrillic query there returns 0

// Translate a Cyrillic query to English for English-title sites. Greedy multi-word phrase match
// first, then single words; untranslatable words are dropped. Returns '' if nothing translated
// (caller then keeps the original query).
function _translateQuery(query) {
    var q = _normText(query);
    if (/^[\x00-\x7f]*$/.test(q)) return '';            // already Latin
    var out = [], used = false;
    // try 2-word phrases first
    var words = q.split(' ').filter(Boolean);
    for (var i = 0; i < words.length; ) {
        var two = (i + 1 < words.length) ? (words[i] + ' ' + words[i + 1]) : '';
        var t2 = two && _ruLookup(two);
        if (t2) { out.push(t2[0]); used = true; i += 2; continue; }
        var t1 = _ruLookup(words[i]);
        if (t1) { out.push(t1[0]); used = true; }
        i += 1;
    }
    return used ? out.join(' ') : '';
}

// Turn a query into synonym-expanded word groups: [[w1,syn…],[w2,syn…]]. A title "hits" a group
// if it contains any member. Bilingual: a Russian word expands to [ru, …EN equivalents] so the
// same groups filter+rank both English-title and Russian-title results. Used in global search.
// Filler words of a spoken/typed phrase («блондинка в машине», «секс с мачехой», "sex with
// stepmom"). As AND-groups they sank every result (no English title contains «в»), so they are
// ignored whenever the query has a meaningful word too.
var _SEARCH_STOP = { 'в': 1, 'во': 1, 'на': 1, 'с': 1, 'со': 1, 'и': 1, 'у': 1, 'к': 1, 'о': 1, 'по': 1, 'из': 1,
    'за': 1, 'для': 1, 'без': 1, 'под': 1, 'от': 1, 'до': 1, 'секс': 1, 'порно': 1, 'видео': 1, 'трах': 1,
    'with': 1, 'and': 1, 'the': 1, 'in': 1, 'on': 1, 'of': 1, 'a': 1, 'an': 1, 'porn': 1, 'video': 1, 'sex': 1 };
function _searchGroups(query) {
    var q = _normText(query);
    var out = [];
    var words = q.split(' ').filter(Boolean);
    var meaningful = words.filter(function (w) { return !_SEARCH_STOP[w]; });
    if (meaningful.length && meaningful.length < words.length) {
        // keep two-word dictionary phrases that contain a filler word («от первого лица», «на публике»)
        var kept = [];
        for (var j = 0; j < words.length; j++) {
            var ph = (j + 1 < words.length) ? words[j] + ' ' + words[j + 1] : '';
            if (ph && _ruLookup(ph)) { kept.push(words[j], words[j + 1]); j++; continue; }
            if (!_SEARCH_STOP[words[j]]) kept.push(words[j]);
        }
        words = kept;
    }
    for (var i = 0; i < words.length; ) {
        var two = (i + 1 < words.length) ? (words[i] + ' ' + words[i + 1]) : '';
        var t2 = two && _ruLookup(two);
        if (t2) { out.push([two].concat(t2)); i += 2; continue; }
        var w = words[i];
        // A Russian word also matches by its stem (≥4 chars) so «блондинки» hits «блондинка».
        var st = _ruStem(w), g = (st !== w && st.length >= 4) ? [w, st] : [w];
        var t1 = _ruLookup(w);
        if (t1) out.push(g.concat(t1));
        else if (_SEARCH_SYN[w]) out.push(_SEARCH_SYN[w].slice());
        else out.push(g);
        i += 1;
    }
    return out;
}

// Relevance score of a title against pre-built query groups. Rewards matching MORE groups,
// the exact multi-word phrase, and a title that LEADS with the query; mildly penalizes very
// long titles (keyword-stuffed spam). Short tokens (≤3 chars) match on word boundary so
// "ass" doesn't hit "bass"/"class". Higher = more relevant. Shared by global + single search.
function _relScore(title, groups, phrases) {
    var t = _normText(title);
    if (!t) return -100;
    var hit = 0;
    for (var g = 0; g < groups.length; g++) {
        var members = groups[g], got = false;
        for (var k = 0; k < members.length; k++) {
            var mem = members[k];
            if (!mem) continue;
            if (mem.length <= 3) {
                if (new RegExp('(^| )' + mem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($| )').test(t)) { got = true; break; }
            } else if (t.indexOf(mem) !== -1) { got = true; break; }
        }
        if (got) hit++;
    }
    var s = hit * 10 - (groups.length - hit) * 8;
    // the exact multi-word phrase, as typed or as translated for an English title («большие сиськи» → «big tits»)
    for (var p = 0; p < phrases.length; p++) {
        if (phrases[p] && phrases[p].indexOf(' ') !== -1 && t.indexOf(phrases[p]) !== -1) { s += 6; break; }
    }
    // No bonus for a title that LEADS with the query and no length penalty (2026-10-13): both lifted bare re-uploads
    // («Angela White» ×9, «Threesome» ×9, «Dp») over the rest, and a Russian lead word sank every English title for a
    // Russian query. Equal matches keep the site's own order, interleaved across sources.
    return s;
}

// Stable relevance re-rank of search results. No-op for empty/short lists or no query so
// browse/all_videos ordering is untouched. Page-local (each page ranks independently).
function _rankByRelevance(items, query) {
    if (!query || !items || items.length < 2) return items;
    var groups = _searchGroups(query);
    if (!groups.length) return items;
    var phrases = [_normText(query), _normText(_translateQuery(query))];
    return items
        .map(function (v, i) {
            var s = _relScore(v.title, groups, phrases);
            // Site-ranked results from tag-search sources: the site matched the query (tags), only
            // the title lacks the words. They rank BELOW every title that names the whole query
            // (worst full match ≈ groups*10 − 2) but above partial matches: ranked level with full
            // matches they filled a third of the first screen with titles like «slippery pleasures»
            // for «азиатка массаж» (owner 2026-10-08: «низкое качество поиска»).
            if (v._siteRelevant) s = Math.max(s, groups.length * 10 - 5);
            return { v: v, s: s, i: i };
        })
        // Ties: interleave across sources (position within own source), then original order.
        .sort(function (a, b) { return b.s - a.s || ((a.v._srcRank || 0) - (b.v._srcRank || 0)) || a.i - b.i; })
        .map(function (x) { return x.v; });
}

// Popular search terms — quick picks so the user rarely has to type on a D-pad. RUSSIAN:
// the owner searches in Russian; every term below has an _RU_EN entry, so _translateQuery
// routes it to English-title sites while Russian-title sites get it verbatim.
var _POPULAR_TERMS = ['мамка', 'молодая', 'анал', 'блондинка', 'зрелая', 'лесби', 'японка',
    'большие сиськи', 'втроем', 'массаж', 'мачеха', 'любительское', 'азиатка', 'минет', 'русская'];

// Recent queries (last 10) — kept DISCREET on purpose: they surface ONLY inside Cherry's own
// search picker (never on the Lampa home or its global search — Cherry's Input uses nosave, so
// Lampa's search history never records them), under a neutral storage key, without a heading,
// with a one-tap clear. Shared across devices through the favorites PIN bucket (Sync.run): each
// query is a record { id: normalized query, source: _RECENT_SRC, title, added, deleted } that the
// worker merges exactly like a favorite (last write wins, a clear is a tombstone) — no worker change.
var _RECENT_KEY = 'cherry_rq', _RECENT_MAX = 10, _RECENT_KEEP = 50, _RECENT_SRC = '__rq';
function _recentTs(r) { return Math.max(r.added || 0, r.deleted || 0); }
// Raw records; plain strings from before the sync (v0.13.27 and older) become low-priority
// records in their old order, so any real action on another device wins over them.
function _recentRecords() {
    var l = Lampa.Storage.get(_RECENT_KEY, []);
    if (!Array.isArray(l)) return [];
    return l.map(function (x, i) {
        if (x && typeof x === 'object') return x;
        var q = String(x || '').trim();
        return q ? { id: _normText(q) || q.toLowerCase(), source: _RECENT_SRC, title: q, added: l.length - i, deleted: 0 } : null;
    }).filter(function (r) { return r && r.id; });
}
function _recentSave(recs) {
    recs.sort(function (a, b) { return _recentTs(b) - _recentTs(a); });
    Lampa.Storage.set(_RECENT_KEY, recs.slice(0, _RECENT_KEEP));
}
function _recentQueries() {
    if (!Lampa.Storage.get('dashenka_record_search_queries', false)) return [];
    return _recentRecords().filter(function (r) { return r.added > r.deleted; })
        .sort(function (a, b) { return b.added - a.added; })
        .slice(0, _RECENT_MAX).map(function (r) { return r.title; });
}
function _recentAdd(q) {
    q = String(q || '').trim();
    if (!q) return;
    var id = _normText(q) || q.toLowerCase();
    var recs = _recentRecords();
    // Strictly increasing stamps: two searches in the same millisecond still keep their order.
    var now = Math.max(Date.now(), recs.reduce(function (m, r) { return Math.max(m, _recentTs(r)); }, 0) + 1);
    recs = recs.filter(function (r) { return r.id !== id; });
    recs.push({ id: id, source: _RECENT_SRC, title: q, added: now, deleted: 0 });
    _recentSave(recs);
}
// Remote records from the bucket: per id the newer of max(added, deleted) wins (= worker's rule).
function _recentMerge(remote) {
    if (!Array.isArray(remote) || !remote.length) return;
    var byId = {};
    _recentRecords().forEach(function (r) { byId[r.id] = r; });
    remote.forEach(function (r) {
        if (r && r.id && r.source === _RECENT_SRC && (!byId[r.id] || _recentTs(r) > _recentTs(byId[r.id]))) byId[r.id] = r;
    });
    _recentSave(Object.keys(byId).map(function (k) { return byId[k]; }));
}
function _recentClear() {
    var now = Date.now();
    _recentSave(_recentRecords().map(function (r) {
        if (r.added > r.deleted) r.deleted = Math.max(now, r.added + 1);
        return r;
    }));
}

// Voice availability — two distinct mechanisms:
//  • NATIVE (LAMPA Android TV app): recognition runs in the app via AndroidJS.voiceStart()
//    using the REMOTE mic; the app delivers the text by calling window.voiceResult(text)
//    — the exact hook Lampa's own search keyboard registers. This is the ONLY voice that
//    works on a TV.
//  • WEB Speech API: the WebView exposes the SpeechRecognition constructor but has NO mic
//    pipeline (navigator.mediaDevices is absent on Android WebView) → rec.start() errors
//    silently. So only offer/use it where a real mic API exists (e.g. a desktop browser).
function _voiceNative() {
    return !!(window.AndroidJS && typeof window.AndroidJS.voiceStart === 'function'
              && typeof Lampa !== 'undefined' && Lampa.Android && typeof Lampa.Android.voiceStart === 'function');
}
function _voiceWeb() {
    return !!((window.SpeechRecognition || window.webkitSpeechRecognition)
              && navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
}
function _voiceAvailable() { return _voiceNative() || _voiceWeb(); }

// Start voice input → onText(query) on success. Returns false (caller falls back to the
// keyboard) when no working voice path exists.
function _voiceQuery(onText) {
    // Native Android TV — the recognizer is the app's; result arrives via window.voiceResult.
    if (_voiceNative()) {
        try {
            window.voiceResult = function (text) {
                window.voiceResult = null;
                var t = ('' + (text || '')).trim();
                if (t) onText(t);
                else { try { Lampa.Controller.toggle('content'); } catch (e2) {} }
            };
            try { Lampa.Noty.show(Lampa.Lang.translate('cherry_search_listening')); } catch (e) {}
            Lampa.Android.voiceStart();
            return true;
        } catch (e) { window.voiceResult = null; }
    }
    // Web Speech (desktop browsers with a real mic).
    if (_voiceWeb()) {
        var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        try {
            var rec = new SR();
            rec.lang = 'ru-RU';
            rec.interimResults = false;
            rec.maxAlternatives = 1;
            try { Lampa.Noty.show(Lampa.Lang.translate('cherry_search_listening')); } catch (e) {}
            rec.onresult = function (e) {
                var t = (e.results && e.results[0] && e.results[0][0] && e.results[0][0].transcript) || '';
                if (t.trim()) onText(t.trim());
                else { try { Lampa.Controller.toggle('content'); } catch (e2) {} }
            };
            rec.onerror = function () { try { Lampa.Noty.show(Lampa.Lang.translate('cherry_error'), { style: 'warn' }); Lampa.Controller.toggle('content'); } catch (e2) {} };
            rec.start();
            return true;
        } catch (e) { return false; }
    }
    return false;
}

// Search entry picker: popular quick-picks + voice + manual type. `onQuery(text)` runs the
// actual search. Avoids D-pad typing for the common case. Used by global + per-channel search.
function _searchPicker(prefill, onQuery) {
    // Every path that yields a query goes through onPick so it lands in the recents list.
    var onPick = function (q) {
        if (Lampa.Storage.get('dashenka_record_search_queries', false)) _recentAdd(q);
        onQuery(q);
      };
    function _type() {
        if (typeof Lampa.Input === 'undefined' || !Lampa.Input.edit) return;
        Lampa.Input.edit({ title: Lampa.Lang.translate('cherry_search'), value: prefill || '', free: true, nosave: true },
            function (value) {
                var q = (value || '').trim();
                if (!q) { try { Lampa.Controller.toggle('content'); } catch (e) {} return; }
                onPick(q);
            });
    }
    var items = [{ title: '✎ ' + Lampa.Lang.translate('cherry_search_type'), id: '__type__' }];
    if (_voiceAvailable()) {
        items.push({ title: '🎤 ' + Lampa.Lang.translate('cherry_search_voice'), id: '__voice__' });
    }
    // Recents first (↺, no heading), then a one-tap clear, then the popular picks.
    var recents = _recentQueries();
    recents.forEach(function (q) { items.push({ title: '↺ ' + q, id: q }); });
    if (recents.length) items.push({ title: '✕ ' + Lampa.Lang.translate('cherry_recent_clear'), id: '__clear__' });
    _POPULAR_TERMS.forEach(function (t) { items.push({ title: t.charAt(0).toUpperCase() + t.slice(1), id: t }); });
    Lampa.Select.show({
        title: Lampa.Lang.translate('cherry_search'),
        items: items,
        onSelect: function (item) {
            if (item.id === '__type__') _type();
            else if (item.id === '__voice__') { if (!_voiceQuery(onPick)) _type(); }
            else if (item.id === '__clear__') { _recentClear(); _searchPicker(prefill, onQuery); }
            else onPick(item.id);
        },
        onBack: function () { try { Lampa.Controller.toggle('content'); } catch (e) {} }
    });
}

/**
 * Split an HTML string into per-card chunks.
 * @param {string} html
 * @param {RegExp} splitRx  — pattern that marks the start of each card block
 * @returns {string[]}
 */
function _splitCards(html, splitRx) {
    var parts = html.split(splitRx);
    parts.shift(); // first element is content before first match
    return parts;
}

/**
 * Humanize a URL slug into a display name: "abella-danger" → "Abella Danger".
 * Used for model index entries whose markup carries no clean name text.
 * @param {string} slug
 * @returns {string}
 */
function _humanizeName(slug) {
    var s = String(slug || '').replace(/\.(html?|php)$/i, '').replace(/[-_]+/g, ' ').trim();
    return s.replace(/\b([a-z])/g, function (m) { return m.toUpperCase(); });
}

/**
 * Generic model-INDEX scraper shared by HTML adapters. Walks each href matching
 * `hrefRx`, derives the model page url + display name (+ optional thumb) from the
 * surrounding chunk, and dedups by url. Mirrors the per-card parser pattern but
 * returns [{name, url, thumb}] for the "Модели" discovery grid.
 *
 * @param {string} html
 * @param {Object} opts
 * @param {RegExp} opts.hrefRx       global regex; group1 = href (group used for url)
 * @param {Function} [opts.normalizeUrl]  (rawHref) → absolute model url
 * @param {Function} [opts.exclude]  (url) → true to skip (nav/pagination/sort links)
 * @param {RegExp[]} [opts.nameRx]   title/alt/span patterns tried against the chunk
 * @param {RegExp[]} [opts.thumbRx]  thumb patterns tried against the chunk
 * @param {number} [opts.window]     chunk size after the href (default 500)
 * @returns {Array<{name:string,url:string,thumb:string}>}
 */
function _parseModelIndex(html, opts) {
    var items = [];
    var seen  = {};
    var win   = opts.window || 500;
    var m;
    opts.hrefRx.lastIndex = 0;
    while ((m = opts.hrefRx.exec(html)) !== null) {
        var raw = m[1];
        var url = opts.normalizeUrl ? opts.normalizeUrl(raw, m) : raw;
        if (!url || seen[url]) continue;
        if (opts.exclude && opts.exclude(url)) continue;
        seen[url] = true;

        var chunk = html.slice(m.index, m.index + win);

        var name = '';
        var nameRx = opts.nameRx || [];
        for (var ni = 0; ni < nameRx.length; ni++) {
            name = _decodeHtml(_attr(chunk, nameRx[ni]));
            if (name) break;
        }
        if (!name) name = _humanizeName(url.replace(/\/+$/, '').split('/').pop());

        var thumb = '';
        var thumbRx = opts.thumbRx || [];
        for (var ti = 0; ti < thumbRx.length; ti++) {
            thumb = _attr(chunk, thumbRx[ti]);
            if (thumb) break;
        }

        items.push({ name: name, url: url, thumb: thumb });
    }
    return items;
}

/**
 * Pick the highest MP4 quality label from a set of KVS stream URLs.
 * Labels found in filename portion: _480p, _720p, _1080p, _2160p.
 * @param {string[]} urls
 * @returns {{url: string, quality: Object}}
 */
function _kvsPickBest(urls) {
    var order = ['2160p', '1080p', '720p', '480p', '360p', '240p'];
    var quality = {};
    var best = '';
    var bestIdx = order.length;

    urls.forEach(function (u) {
        var labelMatch = /[_-](\d+p)\./i.exec(u);
        var label = labelMatch ? labelMatch[1].toLowerCase() : 'default';
        quality[label] = u;
        var idx = order.indexOf(label);
        if (idx === -1) idx = order.length - 1;
        if (idx < bestIdx) {
            bestIdx = idx;
            best = u;
        }
    });

    if (!best && urls.length) best = urls[0];
    return { url: best, quality: quality };
}

// ---- Pornhub ----
SOURCES.push({
  id: 'pornhub',
  name: 'Pornhub',
  host: 'pornhub.com',

  _mapVideo: function(v) {
    // The webmasters API hands back the SAME frame under two signings: hash&validto
    // (host pix-cdn77) and hdnea (Akamai token, host pix-fl). hash&validto URLs are
    // IP-bound to the fetching host (our proxy), so they 404 in the device's <img>
    // (blank card); hdnea URLs are time-tokened and render from any IP. Pick the
    // first hdnea candidate across thumb/default_thumb/thumbs — verified 30/30 loads
    // on-device (was v.thumbs[last], an always-hash&validto URL → ~40% blank).
    var thumb = '';
    var cands = [];
    if (v.thumb) cands.push(v.thumb);
    if (v.default_thumb) cands.push(v.default_thumb);
    if (v.thumbs && v.thumbs.length) v.thumbs.forEach(function (t) { if (t && t.src) cands.push(t.src); });
    for (var ci = 0; ci < cands.length; ci++) { if (cands[ci].indexOf('hdnea=') !== -1) { thumb = cands[ci]; break; } }
    if (!thumb) thumb = cands[0] || '';
    // Extract video ID from URL for stable id
    var idMatch = (v.url || '').match(/viewkey=([a-z0-9]+)/i);
    var id = idMatch ? idMatch[1] : (v.video_id ? String(v.video_id) : String(Math.random()));
    var card = {
      id: id,
      source: 'pornhub',
      title: v.title || '',
      thumb: thumb,
      url: v.url ? _origPage(v.url.indexOf('http') === 0 ? v.url : 'https://www.pornhub.com' + v.url) : '',
      duration: parseDur(v.duration),
      views: parseViews(String(v.views || 0))
    };
    // Surface the performer so the card onMenu can offer "browse by model".
    // browseByModel() appends "/videos?page=P" itself, so model.url is the
    // pornstar page BASE (/pornstar/{slug}) WITHOUT a trailing /videos.
    if (v.pornstars && v.pornstars[0] && v.pornstars[0].pornstar_name) {
      var pn = v.pornstars[0].pornstar_name;
      card.model = {
        name: pn,
        url: 'https://www.pornhub.com/pornstar/' +
             pn.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
      };
    }
    return card;
  },

  // Re-resolve a FRESH poster when the stored one expired. Pornhub thumbs are IP-bound
  // signed URLs with a ~24h TTL, so a FAVORITED card's stored thumb 404s the next day →
  // blank poster. The video page re-signs its og:image on every fetch; prefer any
  // hdnea-signed candidate (pix-fl, renders from any IP) — hash&validto (pix-cdn77) is
  // IP-bound and would 404 in the device <img>. Consumed by cardRender's self-heal hook.
  refreshThumb: function (video) {
    if (!video || !video.url) return Promise.resolve('');
    return cherryFetch(video.url).then(function (html) {
      // The video's OWN poster is og:image (= the player's image_url). The first hdnea URL on the page was often a
      // related card's: 4 of 8 refreshed favorites showed another video (2026-10-16).
      // A page variant without og:image (premium layout: 2 of 17 favorites on the TV, 2026-10-16) still shows the poster
      // in the player box.
      var og = ((html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i) || [])[1] ||
        (html.match(/id="videoWrapPlayer">\s*<img src="([^"]+)"/) || [])[1] || '').replace(/&amp;/g, '&');
      var id = (og.match(/\/videos\/\d{6}\/\d{2}\/(\d+)\//) || [])[1];
      if (id && og.indexOf('hdnea=') === -1) {
        // og's hash= copy is bound to the IP that fetched the page; a time-tokened copy of the same poster loads anywhere
        var same = html.match(new RegExp('https?://[a-z0-9.-]*phncdn\\.com/[^"\'\\s<>]*/' + id + '/[^"\'\\s<>]*hdnea=[^"\'\\s<>]*', 'i'));
        if (same) return same[0].replace(/&amp;/g, '&');
        // without one, load the hash= copy the way the page came (the TV fetches pornhub through the VPS: direct → error)
        if (/[?&]hash=/.test(og)) return buildProxyUrl(og);
      }
      return og;
    }).catch(function () { return ''; });
  },

  cfg: {
    // Valid webmasters API orderings (verified distinct): mostviewed, mostrecent, rating.
    // `longest` dropped — the API silently ignored it (returned byte-identical to mostrecent).
    // Time-window sorts are COMPOSITE ids `ordering:period` (id itself carries a ':' so they
    // are appended as literal objects, NOT via _cats which splits on the first ':'). browse()/
    // search() split the id on ':' → &ordering= + &period= (no ':' = all-time, no period param).
    // Default (sorts[0]) = "popular THIS WEEK" so the listing refreshes weekly instead of
    // showing the same all-time top videos every time. All-time + rating + recent stay available.
    // The webmasters API IGNORES &period (the week/month windows returned the all-time list,
    // verified 30/30 overlap) → those period sorts were a no-op and are removed. Default to
    // mostrecent («Свежее»): it actually filters (newest first) AND refreshes constantly.
    sorts: _cats('mostrecent:Свежее,mostviewed:По популярности,rating:По рейтингу'),
    // Pornhub categories are SLUGS passed to the webmasters API (&category=), not numeric ids.
    // Slugs verified against the webmasters/categories endpoint.
    categories: _cats('18-25:Teen 18-25,ai:AI,amateur:Amateur,anal:Anal,arab:Arab,asian:Asian,babe:Babe,babysitter-18:Babysitter 18+,bbw:BBW,behind-the-scenes:Behind The Scenes,big-ass:Big Ass,big-dick:Big Dick,big-tits:Big Tits,bisexual-male:Bisexual Male,blonde:Blonde,blowjob:Blowjob,bondage:Bondage,brazilian:Brazilian,british:British,brunette:Brunette,bukkake:Bukkake,cartoon:Cartoon,casting:Casting,celebrity:Celebrity,college-18:College 18+,compilation:Compilation,cosplay:Cosplay,creampie:Creampie,cuckold:Cuckold,cumshot:Cumshot,czech:Czech,deepthroat:Deepthroat,double-penetration:Double Penetration,ebony:Ebony,euro:Euro,exclusive:Exclusive,feet:Feet,female-orgasm:Female Orgasm,fetish:Fetish,ffm:FFM,fingering:Fingering,fisting:Fisting,fmm:FMM,french:French,gangbang:Gangbang,gay:Gay,german:German,handjob:Handjob,hardcore:Hardcore,hd-porn:HD Porn,hentai:Hentai,indian:Indian,interracial:Interracial,italian:Italian,japanese:Japanese,korean:Korean,latina:Latina,lesbian:Lesbian,massage:Massage,masturbation:Masturbation,mature:Mature,milf:MILF,muscular-men:Muscular Men,old-young-18:Old/Young 18+,orgy:Orgy,parody:Parody,party:Party,pissing:Pissing,pornstar:Pornstar,pov:POV,public:Public,pussy-licking:Pussy Licking,reality:Reality,red-head:Red Head,role-play:Role Play,romantic:Romantic,rough-sex:Rough Sex,russian:Russian,school-18:School 18+,scissoring:Scissoring,small-tits:Small Tits,smoking:Smoking,solo-female:Solo Female,solo-male:Solo Male,squirt:Squirt,step-fantasy:Step Fantasy,strap-on:Strap On,striptease:Striptease,tattooed-women:Tattooed Women,threesome:Threesome,toys:Toys,trans-male:Trans Male,trans-with-girl:Trans With Girl,trans-with-guy:Trans With Guy,transgender:Transgender,twink-18:Twink 18+,uncensored:Uncensored,verified-amateurs:Verified Amateurs,verified-couples:Verified Couples,verified-models:Verified Models,vintage:Vintage,vr:VR,webcam:Webcam,wet-pussy:Wet Pussy')
  },

  // Webmasters API returns {videos:[...]} with NO total_pages key. It serves a
  // full batch of PAGE_SIZE per page, so a full batch => assume next page exists.
  _PAGE_SIZE: 30,

  // Split a (possibly composite) sort id "ordering:period" into the two API params.
  // No ':' → all-time (no &period=). Verified: &period=weekly|monthly changes results.
  _sortParams: function(sort) {
    // Default (single-channel open, no sort) → mostrecent (newest), matching pornhub's home feed
    // + cfg.sorts[0]. Was 'mostviewed' (all-time) — that contradicted the homepage-default policy.
    var parts = String(sort || 'mostrecent').split(':');
    var period = parts[1] || '';
    // The webmasters API period vocabulary is week/month/year — NOT weekly/monthly. Sending
    // 'weekly' returns {code:2001,"No Videos found!"} → empty catalog. Map our sort-id periods
    // to the API's. (Verified: period=week → 30 videos, period=weekly → 0.)
    var P = { weekly: 'week', monthly: 'month', daily: 'day', yearly: 'year' };
    return { ordering: parts[0] || 'mostviewed', period: P[period] || period };
  },

  // The webmasters API intermittently returns an empty {videos:[]} (~50% from a hammered IP) —
  // retry up to `tries` times until it yields cards, so catalog/search don't flicker to empty.
  // The webmasters API answers some IPs with a 200 HTML bot page or an empty list (the
  // device's native fetch on Android) — JSON.parse fails, no videos. Re-asking the SAME
  // route 4× only burned time; alternate native ↔ proxy between attempts instead: both
  // the CF worker and the VPS return the JSON (verified). In the browser cherryFetch is the
  // proxy already, so the alternation is a no-op there.
  _apiFetch: function(url, tries, viaProxy, retry) {
    var self = this;
    // a retry must reach the network: through the page cache it would re-read the same empty answer
    var get = (viaProxy && _isAndroid()) ? _proxyText(url) : (retry ? _cherryFetchNow(url) : cherryFetch(url));
    return get.then(function(text) {
      var data; try { data = JSON.parse(text); } catch (e) { data = null; }
      var videos = (data && (data.videos || (data.data && data.data.videos))) || [];
      if (!videos.length && tries > 0) return self._apiFetch(url, tries - 1, !viaProxy, true);
      return videos.map(function(v) { return self._mapVideo(v); });
    }).catch(function() { if (tries > 0) return self._apiFetch(url, tries - 1, !viaProxy, true); return []; });
  },

  search: function(query, page, sort) {
    var self = this;
    var p = page || 1;
    var sp = self._sortParams(sort);
    // In search the API treats «mostrecent» as relevance (same ids as no ordering); newest-first is «newest». No sort
    // chosen (global search) → no &ordering= = relevance.
    var ord = !sort ? '' : (sp.ordering === 'mostrecent' ? 'newest' : sp.ordering);
    var url = 'https://www.pornhub.com/webmasters/search?search=' + encodeURIComponent(query) +
      '&page=' + p + (ord ? '&ordering=' + ord : '') +
      (sp.period ? '&period=' + sp.period : '') + '&thumbsize=medium_hd';
    return self._apiFetch(url, 4).then(function(items) {
      return { items: items, total_pages: _derivePages(items.length, p, self._PAGE_SIZE) };
    });
  },

  browse: function(category, page, sort) {
    var self = this;
    var p = page || 1;
    var sp = self._sortParams(sort);
    var url = 'https://www.pornhub.com/webmasters/search?search=&page=' + p +
      '&ordering=' + sp.ordering + (sp.period ? '&period=' + sp.period : '') +
      '&thumbsize=medium_hd' +
      (category ? '&category=' + encodeURIComponent(category) : '');
    return self._apiFetch(url, 4).then(function(items) {
      return { items: items, total_pages: _derivePages(items.length, p, self._PAGE_SIZE) };
    });
  },

  // Parse pornhub video-listing HTML (model /videos pages AND related blocks).
  // Iterate by the canonical card container <li class="…videoblock…"> so each
  // card's thumb/preview/duration are bound to ITS block — a fixed char-window
  // around the href clipped the deeply-nested mediabook (+~1500) / duration
  // (+~3000) and yielded bare cards inside models. Field regexes mirror the API
  // _mapVideo output (source/thumb/title/url/duration/views) plus data-mediabook
  // preview, so model cards render IDENTICALLY to listing cards (now WITH preview).
  _parseHtmlCards: function(html) {
    var items = [];
    var seen = {};
    // Split into per-card blocks by the videoblock <li> boundaries. Append the
    // tail so the last card gets a full block.
    var liRx = /<li[^>]*class="[^"]*videoblock[^"]*"/g;
    var starts = [];
    var lm;
    while ((lm = liRx.exec(html)) !== null) starts.push(lm.index);
    // Fallback: no videoblock containers (markup change) → degrade to href scan
    // over the whole document so we still surface SOMETHING rather than nothing.
    if (!starts.length) starts.push(0);
    starts.push(html.length);
    for (var i = 0; i < starts.length - 1; i++) {
      var block = html.slice(starts[i], starts[i + 1]);
      var vk = block.match(/viewkey=([a-z0-9]+)/);
      if (!vk) continue;
      var vkey = vk[1];
      if (seen[vkey]) continue;
      seen[vkey] = true;
      var href = _attr(block, /href="(\/view_video\.php\?viewkey=[a-z0-9]+[^"]*)"/);
      var videoUrl = href ? 'https://www.pornhub.com' + href
                          : 'https://www.pornhub.com/view_video.php?viewkey=' + vkey;
      var thumb = _attr(block, /data-mediumthumb="([^"]+)"/) ||
                  _attr(block, /data-thumb_url="([^"]+)"/) ||
                  _attr(block, /data-image="([^"]+)"/) ||
                  _attr(block, /<img[^>]+(?:data-src|src)="(https?:\/\/[^"]*phncdn[^"]+\.jpg[^"]*)"/) || '';
      var preview = _attr(block, /data-mediabook="([^"]+)"/);
      var title = _decodeHtml(
        _attr(block, /class="[^"]*videoTitle[^"]*"[^>]*>([^<]+)/) ||
        _attr(block, /title="([^"]+)"/)
      );
      // Duration class varies (`duration` vs `bgShadeEffect duration tooltipTrig`),
      // so match the word `duration` anywhere in the <var> class.
      var duration = parseDur(_attr(block, /<var class="[^"]*\bduration\b[^"]*"[^>]*>([^<]+)</));
      var views    = parseViews(_attr(block, /class="[^"]*videoViewCount[^"]*"[^>]*>([^<]+)</));
      if (title || thumb) {
        items.push({ id: vkey, source: 'pornhub', title: title, thumb: thumb,
                     preview: preview, url: videoUrl, duration: duration, views: views });
      }
    }
    return items;
  },

  // Model videos via the webmasters API SEARCH by the performer's name (de-slugged from the
  // url). The HTML /pornstar/{slug}/videos path was doubly unreliable: the slug is GUESSED
  // from the name so it 404s on mismatches (e.g. "Lisa Canon"), and _parseHtmlCards on the
  // model page intermittently yields a single junk card. The API returns clean _mapVideo
  // cards (playable m3u8 + paginated + carrying card.model), works for ANY name, and shares
  // the same empty-retry as catalog/search. Stand-verified: 30/page, page 2 brings fresh.
  browseByModel: function(modelUrl, page) {
    var p = page || 1;
    var slug = (String(modelUrl || '').match(/\/(?:pornstar|model|channels|channel)\/([^\/?#]+)/) || [null, ''])[1] || '';
    var name = slug.replace(/[-_]+/g, ' ').trim();
    if (!name) return Promise.resolve({ items: [], total_pages: 0 });
    return this.search(name, p, 'mostrecent');
  },

  // Models: /pornstars HTML index (paginated ?page=N). Links /pornstar/{slug};
  // name in alt=, thumb in data-image. modelUrl = /pornstar/{slug} (NO /videos —
  // the existing browseByModel appends "/videos?page=P" itself).
  getModels: function(page) {
    var p = page || 1;
    var url = 'https://www.pornhub.com/pornstars' + (p > 1 ? '?page=' + p : '');
    return cherryFetch(url).then(function(html) {
      return _parseModelIndex(html, {
        hrefRx: /href="(\/pornstar\/[^"\/?#]+)"/g,
        normalizeUrl: function(raw) { return 'https://www.pornhub.com' + raw; },
        nameRx: [/alt="([^"]+)"/, /title="([^"]+)"/],
        // Most performer cards render a plain <img class="pornstarThumb" src="…phncdn…">
        // (no data-image). Fall back to the first <img src|data-thumb_url> after the href.
        thumbRx: [/data-image="(https?:\/\/[^"]+)"/i, /data-mediumthumb="(https?:\/\/[^"]+)"/i,
                  /<img[^>]+(?:data-thumb_url|src)="(https?:\/\/[^"]+\.jpg[^"]*)"/i]
      });
    }).catch(function() { return []; });
  },

  // Related block of a video page. Pornhub ships it in one of three shapes (newest first):
  //   1) `var relatedVideosData = [[thumb, title, "m:ss", rating, url, views, previewMp4,
  //      channel, channelUrl, badge, {highResThumb,…}], …]` — 2026-10 markup;
  //   2) `var relatedVideosJSON = [{…}]` — the webmasters-shaped objects (old markup);
  //   3) videoblock <li> cards (the HTML the VPS still receives).
  // Before 2026-10 only 2)+3) were known, so the new page fell through to the whole-document
  // href scan and produced ONE junk card titled «Pornhub» (stand 2026-10-07) — «похожие
  // показываются некорректно». The native page (device IP) is tried first; when it yields too
  // few cards (blocked ISP, age gate, markup drift) the VPS copy is parsed instead.
  _parseRelated: function (html, seedKey) {
    var self = this, items = [];
    var at = html.indexOf('relatedVideosData');
    var arr = at !== -1 ? _jsonArrayAt(html, html.indexOf('[', at)) : null;
    if (arr && arr.length) {
      arr.forEach(function (row) {
        if (!row || !row[4]) return;
        var meta = row[10] || {};
        var thumbs = [row[0], meta.highResThumb].filter(Boolean);
        var thumb = thumbs.filter(function (t) { return t.indexOf('hdnea=') !== -1; })[0] || thumbs[0] || '';
        var vk = (String(row[4]).match(/viewkey=([a-z0-9]+)/i) || [])[1];
        if (!vk) return;
        items.push({ id: vk, source: 'pornhub', title: _decodeHtml(String(row[1] || '')), thumb: thumb,
                     url: 'https://www.pornhub.com/view_video.php?viewkey=' + vk,
                     duration: parseDur(row[2]), views: parseViews(String(row[5] || 0)) });
      });
    }
    if (!items.length) {
      var jsonMatch = html.match(/var\s+relatedVideosJSON\s*=\s*(\[[\s\S]+?\]);\s*\n/);
      if (jsonMatch) {
        try { items = JSON.parse(jsonMatch[1]).map(function (v) { return self._mapVideo(v); }); } catch (e) { items = []; }
      }
    }
    if (!items.length) {
      // only the related listing (the whole page led with the header «Hottest» dropdown and a sidebar studio rail)
      var ra = html.indexOf('id="relatedVideosListing"'), rb = ra >= 0 ? html.indexOf('id="loadMoreRelatedVideosCenter"', ra) : -1;
      items = self._parseHtmlCards(ra >= 0 ? html.slice(ra, rb > ra ? rb : undefined) : html);
    }
    // Drop the seed itself and title-less / site-chrome entries («Pornhub» logo link).
    return items.filter(function (v) {
      return v && v.id && v.id !== seedKey && v.title && !/^pornhub(\.com)?$/i.test(v.title.trim());
    }).slice(0, 40);
  },

  getRelated: function(video) {
    var self = this;
    var seedKey = (String(video.url || '').match(/viewkey=([a-z0-9]+)/i) || [])[1] || '';
    function parse(html) { return html ? self._parseRelated(html, seedKey) : []; }
    var page = _origPage(video.url);
    return cherryFetch(page).then(parse, function () { return []; }).then(function (items) {
      if (items.length >= 4) return items;
      return cherryFetch(buildProxyUrl(page, 'https://www.pornhub.com/')).then(parse, function () { return []; })
        .then(function (viaVps) { return viaVps.length > items.length ? viaVps : items; });
    }).catch(function() { return []; });
  },

  getStream: function(video) {
    var pageUrl = video.url;
    if (!pageUrl) return Promise.resolve({ url: '', quality: {} });

    // ROUTE. The page, its playlists and segments leave through ONE exit: scheme-A tokens carry
    // ipa=1 (bound to the IP that fetched the page). The VPS first (unmetered video); when pornhub
    // answers it with a bot page (a ~1.5 KB stub without the player — the VPS IP gets flagged after
    // heavy use, 2026-10-08), the CF worker (residential exit for pornhub) for the whole chain.
    // The page host varies (rt. from the API, www. from search) — proxying normalizes both.
    var REF = 'https://www.pornhub.com/';
    function _page(viaCF, fresh) {
      if (_isAndroid()) {
        var u = buildProxyUrl(pageUrl, REF, viaCF);
        return fresh ? _cherryFetchNow(u) : cherryFetch(u);
      }
      if (viaCF) return _getText(buildProxyUrl(pageUrl, REF, true));
      // a retry must reach the network: through the page cache it would get the same page back
      return fresh ? _cherryFetchNow(pageUrl) : cherryFetch(pageUrl);
    }
    function _media(html) {
      var fvMatch = html && html.match(/var\s+flashvars_\d+\s*=\s*(\{[\s\S]+?\});\s*\n/);
      if (!fvMatch) return null;
      var flashvars;
      try { flashvars = JSON.parse(fvMatch[1]); } catch (e) { return null; }
      var hls = {}, mp4 = {};
      (flashvars.mediaDefinitions || []).forEach(function(def) {
        var qNum = parseInt(def.quality, 10) || 0;
        if (!qNum) return;
        var vUrl = (def.videoUrl || '').replace(/\\\//g, '/').replace(/\/\/\//g, '//');
        if (!vUrl) return;
        var label = def.quality + 'p';
        if (def.format === 'hls')      hls[label] = vUrl;
        else if (def.format === 'mp4') mp4[label] = vUrl;
      });
      return { hls: hls, mp4: mp4 };
    }

    // EDGE. The page's tokens play on only one of the two phncdn edges, and pornhub keeps flipping
    // which: 2026-09 hv-h answered 410 for every playlist and ev-h played; 2026-10-08 scheme A
    // (validfrom/ipa) plays on ev-h, scheme B (h/e) plays on hv-h for some videos and 410s for others,
    // while ev-h serves B's playlists but 470 for every SEGMENT. A playlist check can't see that — so
    // prove master → media playlist → first segment (2 bytes) on the page's own edge, then on the
    // other. Neither → another render (each render is signed anew; A comes ~1 in 3–5).
    var EDGE_RX = /^https?:\/\/(hv-h|ev-h)\.phncdn\.com\//;
    function _otherEdge(u) {
      return u.replace(EDGE_RX, function (m, e) { return 'https://' + (e === 'hv-h' ? 'ev-h' : 'hv-h') + '.phncdn.com/'; });
    }
    function same(u) { return u; }
    function _firstUri(text, base) {
      var line = String(text || '').split('\n').map(function (l) { return l.trim(); })
        .filter(function (l) { return l && l.charAt(0) !== '#'; })[0];
      if (!line) return '';
      try { return new URL(line, base).href; } catch (e) { return ''; }
    }
    function _delivers(master, viaCF) {
      var mu = buildProxyUrl(master, REF, viaCF);
      return _getText(mu).then(function (m) {
        var next = _firstUri(m, mu);
        if (!next) return false;
        // a master lists media playlists; a single-rendition playlist lists segments directly
        if (!/\.m3u8/i.test(decodeURIComponent(next))) return _probeOk(next);
        return _getText(next).then(function (t) {
          var seg = _firstUri(t, next);
          return seg ? _probeOk(seg) : false;
        });
      }).catch(function () { return false; });
    }
    // The proxied map on the proven edge + route, then keep only the qualities whose playlist answers:
    // hls.js has no second chance after a 410/404 manifest, and Lampa plays the HIGHEST entry of the
    // map regardless of `url`, so the map itself must hold only playable playlists.
    function _map(hls, edge, viaCF) {
      var quality = {}, labels = Object.keys(hls);
      labels.forEach(function (lbl) { quality[lbl] = buildProxyUrl(edge(hls[lbl]), REF, viaCF); });
      return Promise.all(labels.map(function (lbl) {
        return fetch(quality[lbl]).then(function (r) { return r.ok ? r.text() : ''; })
          .then(function (t) { return /^\s*#EXTM3U/.test(t); }).catch(function () { return false; });
      })).then(function (okList) {
        var playable = {};
        labels.forEach(function (lbl, i) { if (okList[i]) playable[lbl] = quality[lbl]; });
        var m = Object.keys(playable).length ? playable : quality;
        return { url: bestQualityUrl(m), quality: m };
      });
    }

    var NONE = { url: '', quality: {} };
    // One render on one route → a proven map, NONE (the page has no playable media at all), or null
    // (this route refused / no edge delivered → the caller tries another render or route).
    function _try(viaCF, rendersLeft, fresh) {
      return _page(viaCF, fresh).then(function (html) {
        var media = _media(html);
        if (!media) return null;                      // bot page: don't hammer this route
        if (Object.keys(media.mp4).length) return { url: bestQualityUrl(media.mp4), quality: media.mp4 };
        var hls = media.hls;
        if (!Object.keys(hls).length) return NONE;
        var top = bestQualityUrl(hls), alt = _otherEdge(top);
        return _delivers(top, viaCF).then(function (ok) {
          if (ok) return _map(hls, same, viaCF);
          return (alt !== top ? _delivers(alt, viaCF) : Promise.resolve(false)).then(function (okAlt) {
            if (okAlt) return _map(hls, _otherEdge, viaCF);
            return rendersLeft > 0 ? _try(viaCF, rendersLeft - 1, true) : null;
          });
        });
      }, function () { return null; });
    }
    // ≤ 3 renders via the VPS, then ≤ 4 via the CF worker (≤ 7 page fetches per play).
    return _try(false, 2, false)
      .then(function (r) { return r || _try(true, 3, true); })
      .then(function (r) { return r || NONE; })
      .catch(function () { return NONE; });
  }
});

// xvideos/xnxx video pages embed related as a JSON array `video_related=[...]`.
// `idPrefix` must match the channel's feed ids ('xv' / 'xnxx-' + the URL token = o.eid): a bare eid
// gave the same video two ids, so Fav/Hist/progress/dedup treated a related copy as a new video.
function _xvideosRelated(html, host, sourceId, idPrefix) {
  var m = html.match(/video_related\s*=\s*(\[[\s\S]*?\])\s*;/);
  if (!m) return [];
  var arr;
  try { arr = JSON.parse(m[1]); } catch (e) { return []; }
  var out = [];
  arr.forEach(function (o) {
    if (!o || !o.u) return;
    // o.d is "10 min" / "1 h 5 min" / "45 sec" (was: minutes only → a 70-min video showed 10:00)
    var ds = String(o.d || ''), dur = 0, dh = ds.match(/(\d+)\s*h/), dmn = ds.match(/(\d+)\s*min/), dsc = ds.match(/(\d+)\s*sec/);
    if (dh) dur += parseInt(dh[1], 10) * 3600;
    if (dmn) dur += parseInt(dmn[1], 10) * 60;
    if (dsc) dur += parseInt(dsc[1], 10);
    out.push({
      id:     (idPrefix || '') + (o.eid || o.id),
      // titles arrive HTML-escaped in the JSON («&amp;», «&#039;» showed on the card, stand 2026-10-07)
      title:  _decodeHtml(o.tf || o.t || ''),
      thumb:  o.i || o.il || '',
      url:    host + o.u,
      source: sourceId,
      duration: dur || undefined,
      hd:     o.hm ? 'HD' : undefined
    });
  });
  return out;
}

// ---- Xvideos ----
SOURCES.push({
  id: 'xvideos',
  name: 'Xvideos',
  host: 'xvideos2.com',

  _parseCards: function(html, page) {
    var items = [];
    // Split on thumb-block divs (handles double-space and modifier classes)
    var blocks = html.split(/<div[^>]+class="[^"]*thumb-block[^"]*"/);
    // Skip first element (it's content before the first block)
    for (var i = 1; i < blocks.length; i++) {
      var block = blocks[i];
      // New URL format: /video.TOKEN/slug  (TOKEN is alphanumeric, replaces old /video{numId}/)
      var hrefMatch = block.match(/href="(\/video\.([a-z0-9]+)\/[^"]+)"/);
      if (!hrefMatch) continue;
      var href = hrefMatch[1];
      var numId = hrefMatch[2];
      var videoUrl = 'https://www.xvideos2.com' + href;

      var thumbMatch = block.match(/data-src="([^"]+)"/) || block.match(/src="([^"]+\.jpg[^"]*)"/);
      var thumb = thumbMatch ? thumbMatch[1] : '';
      // The listing <img data-src> may hold the unsubstituted hover-frame template
      // (…/xv_THUMBNUM_t.jpg); the site's JS swaps THUMBNUM→frame index at runtime.
      // Left literal it 404s as a static poster (blank card), so mirror the site's
      // default and pin frame 1 — verified to load on-device (368×208).
      if (thumb.indexOf('THUMBNUM') !== -1) thumb = thumb.replace(/THUMBNUM/g, '1');
      // Real preview: the data-pvv attr on the card (a .../preview.mp4 CDN URL).
      // Confirmed via curl on xvideos.com listing markup. No /preview.mp4 guess.
      var pvvMatch = block.match(/data-pvv="([^"]+)"/);
      var preview = pvvMatch ? pvvMatch[1].replace(/\\\//g, '/') : '';

      var titleMatch = block.match(/<p[^>]*class="[^"]*title[^"]*"[^>]*>([^<]+)/) ||
                       block.match(/title="([^"]+)"/);
      var title = titleMatch ? stripTags(titleMatch[1]) : '';
      if (!title) title = _titleFromUrl(videoUrl);

      var durMatch = block.match(/<span[^>]*class="[^"]*duration[^"]*"[^>]*>([^<]+)/);
      var duration = durMatch ? parseDur(durMatch[1].trim()) : 0;

      // HD/4K badge: real per-card marker <span class="video-hd-mark">1080p</span>
      // (also 720p/1440p/2160p). Confirmed via curl. 2160 → '4K', else 'HD'.
      var hdMatch = block.match(/class="video-hd-mark"[^>]*>\s*(\d+)/);
      var hd = hdMatch ? (parseInt(hdMatch[1], 10) >= 2160 ? '4K' : 'HD') : '';

      if (!numId && href) {
        var idFromHref = href.match(/video(\d+)\//);
        numId = idFromHref ? idFromHref[1] : String(i);
      }

      items.push({
        id: 'xv' + numId,
        source: 'xvideos',
        title: title,
        thumb: thumb,
        preview: preview,
        hd: hd,
        url: videoUrl,
        duration: duration,
        views: 0
      });
    }
    return items;
  },

  cfg: {
    // Base sorts map 1:1 to /c/ category path segments AND to search &sort=. The faceted entries work in search
    // (&durf= &quality= &datef=) AND in categories (path segments m:/d:/q:, the site's own filter menu — v0.13.45;
    // they used to be stripped there). The global feed can only be newest or best-of-month (site limit).
    sorts: _cats('views:По популярности,uploaddate:Свежее,rating:По рейтингу,length:Длинные').concat([
      { id: 'rating~quality=hd',                 label: 'HD по рейтингу' },
      { id: 'rating~quality=1080P',              label: '1080p по рейтингу' },
      { id: 'relevance~durf=10min_more',         label: 'Длинные (10+ мин)' },
      { id: 'relevance~durf=20min_more',         label: 'Длинные (20+ мин)' },
      { id: 'relevance~durf=1-3min',             label: 'Короткие (1-3 мин)' },
      { id: 'uploaddate~datef=today',            label: 'Свежее за 3 дня' },
      { id: 'uploaddate~datef=week',             label: 'Свежее за неделю' },
      { id: 'uploaddate~datef=month',            label: 'Свежее за месяц' }
    ]),
    feedSorts: ['views', 'uploaddate'],   // the plain feed: /best (rating = the same list) or /new (every facet lands there)
    categories: _cats('AI-239:AI,Amateur-65:Amateur,Anal-12:Anal,Arab-159:Arab,Asian_Woman-32:Asian,ASMR-229:ASMR,Ass-14:Ass,bbw-51:BBW,Bi_Sexual-62:Bi,Big_Ass-24:Big Ass,Big_Cock-34:Big Cock,Big_Tits-23:Big Tits,Black_Woman-30:Black,Blonde-20:Blonde,Blowjob-15:Blowjob,Brunette-25:Brunette,Cam_Porn-58:Cam Porn,Creampie-40:Creampie,Cuckold-237:Cuckold/Hotwife,Cumshot-18:Cumshot,Femdom-235:Femdom,Fisting-165:Fisting,Fucked_Up_Family-81:Fucked Up Family,Gangbang-69:Gangbang,Gapes-167:Gapes,Indian-89:Indian,Interracial-27:Interracial,Latina-16:Latina,Lesbian-26:Lesbian,Lingerie-83:Lingerie,Mature-38:Mature,Milf-19:Milf,Oiled-22:Oiled,Redhead-31:Redhead,Solo_and_Masturbation-33:Solo,Squirting-56:Squirting,Stockings-28:Stockings,Teen-13:Teen')
  },

  // Parse a (possibly faceted) search sort id into the xvideos /?k= query params.
  // Plain sort ids (views/uploaddate/rating/length) come from the shared sort
  // dropdown and map 1:1 to &sort=. SEARCH-ONLY facets (duration/quality/date)
  // ride along as a `~durf=…~quality=…~datef=…` suffix on the id (no ':' so _cats
  // keeps the id intact). All combos curl-verified (HTTP 200 + cards) on /?k=.
  _searchFacets: function(sort) {
    var s = String(sort || '');
    var parts = s.split('~');
    var out = { sort: parts[0] || '' };
    for (var i = 1; i < parts.length; i++) {
      var kv = parts[i].split('=');
      if (kv[0] && kv[1]) out[kv[0]] = kv[1];   // durf | quality | datef
    }
    return out;
  },

  search: function(query, page, sort) {
    var self = this;
    var p = page || 1;
    // Xvideos p is 0-indexed. Search HONOURS sort + the search-only duration/
    // quality/date facets (previously the sort param was received but ignored).
    var f = self._searchFacets(sort);
    var url = 'https://www.xvideos2.com/?k=' + encodeURIComponent(query) + '&p=' + (p - 1) +
      (f.sort    ? '&sort='    + f.sort    : '') +
      (f.durf    ? '&durf='    + f.durf    : '') +
      (f.quality ? '&quality=' + f.quality : '') +
      (f.datef   ? '&datef='   + f.datef   : '');
    return cherryFetch(url).then(function(html) {
      var items = self._parseCards(html, p);
      // xvideos grid serves ~27 cards/page; full batch ⇒ next page exists.
      return { items: items, total_pages: _derivePages(items.length, p, 20) };
    }).catch(function() { return { items: [], total_pages: 0 }; });
  },

  browse: function(category, page, sort) {
    var self = this;
    var p = page || 1;
    var url;
    var fc = self._searchFacets(sort);
    if (category) {
      // /c/[s:{sort}/][m:{date}/][d:{dur}/][q:{qual}/]{Label-id}[/{p-1}] — the site's own filter menu; page is
      // 0-based, omitted on page 1. relevance = no s: segment. Default sort = views (По популярности).
      var cs = fc.sort || 'views';
      var seg = (cs !== 'relevance' ? 's:' + cs + '/' : '') + (fc.datef ? 'm:' + fc.datef + '/' : '') +
                (fc.durf ? 'd:' + fc.durf + '/' : '') + (fc.quality ? 'q:' + fc.quality + '/' : '');
      url = _buildCatUrl('https://www.xvideos.com/c/' + seg + '{slug}/{page}', category, p, 0, true);
    } else if (fc.sort === 'views' || fc.sort === 'rating') {
      // the only sorted global list: best of the last full month (/best = /best/YYYY-MM, page N = /best/YYYY-MM/{N-1})
      var bm = new Date(); bm.setDate(1); bm.setMonth(bm.getMonth() - 1);
      var ym = bm.getFullYear() + '-' + (bm.getMonth() < 9 ? '0' : '') + (bm.getMonth() + 1);
      url = 'https://www.xvideos2.com/best/' + ym + (p > 1 ? '/' + (p - 1) : '');
    } else {
      // Non-category global feed → /new/{p} (1-based; /new/0 → 404). It's the site's
      // paginating NEWEST listing. The homepage / and bare /best/ DON'T paginate
      // (page2 == page1), so route the global feed here to guarantee infinite scroll.
      // Per-sort global listings aren't paginable on xvideos — sorts apply in categories.
      // the home page IS page 1 of the newest list; /new/{N} is page N+1 — /new/{p} skipped the first page
      url = p > 1 ? 'https://www.xvideos2.com/new/' + (p - 1) : 'https://www.xvideos2.com/';
    }
    return cherryFetch(url).then(function(html) {
      var items = self._parseCards(html, p);
      return { items: items, total_pages: _derivePages(items.length, p, 20) };
    }).catch(function() { return { items: [], total_pages: 0 }; });
  },

  // Map ONE xvideos profile-videos JSON object to a card identical in shape to
  // _parseCards output (id/source/title/thumb/preview/hd/url/duration). The model
  // page does NOT server-render thumb-block cards — it loads them from the JSON
  // endpoint /profiles/{slug}/videos/best/{page}. The video URL is built from the
  // `eid` token as /video.{eid}/{slug} (same canonical form _parseCards yields, so
  // getStream is unchanged); preview is the per-card ipu (…/preview.mp4) attr.
  _mapModelVideo: function(o) {
    if (!o || !o.eid) return null;
    var dur = 0;
    var dm = o.d && String(o.d).match(/(\d+)\s*min/);
    if (dm) dur = parseInt(dm[1], 10) * 60;
    return {
      id:       'xv' + o.eid,
      source:   'xvideos',
      title:    _decodeHtml(o.tf || o.t || ''),
      thumb:    o.il || o.i || o.ip || '',
      preview:  o.ipu || '',
      hd:       o.hm ? (/2160|4k/i.test(String(o.h || '')) ? '4K' : 'HD') : '',
      // /video.{eid}/{slug}: slug is cosmetic (token resolves the page), but pull
      // the real slug from `u` (…/{eid}/{slug}) when present for a clean URL.
      url:      'https://www.xvideos.com/video.' + o.eid + '/' +
                ((String(o.u || '').match(/\/[a-z0-9]+\/([^\/?#]+)\/?$/) || [, o.eid])[1]),
      duration: dur,
      views:    parseViews(String(o.n || 0))
    };
  },

  browseByModel: function(modelUrl, page) {
    var self = this;
    var p = page || 1;
    var pageIdx = p - 1;
    // modelUrl is the /pornstars/{slug} (or /profiles/{slug}) page. Its videos are
    // served from a sibling JSON endpoint /profiles/{slug}/videos/best/{pageIdx}.
    // Normalize ANY /pornstars|/models|/profiles base to /profiles/{slug}.
    var slugM = modelUrl.replace(/\/$/, '').match(/\/(?:pornstars|models|profiles)\/([^\/?#]+)/);
    var slug = slugM ? slugM[1] : modelUrl.replace(/\/$/, '').split('/').pop();
    var base = 'https://www.xvideos.com/profiles/' + slug + '/videos/';
    // `videos` comes as an ARRAY or, when the site drops entries, as an OBJECT keyed by position ({"1":…,"3":…}) —
    // .forEach on it threw and the model opened empty (TV 2026-10-14: «Shinaryen27», 397 videos). A model whose «best»
    // page is empty while it has videos is read from «new».
    function list(data) {
      var v = (data && data.videos) || [];
      return Array.isArray(v) ? v : Object.keys(v).map(function (k) { return v[k]; });
    }
    function get(kind) {
      return cherryFetch(base + kind + '/' + pageIdx).then(function (text) {
        try { return JSON.parse(text); } catch (e) { return null; }
      });
    }
    var memo = self._xvNewOnly || (self._xvNewOnly = {});   // models read from «new», decided on their first page
    var first = memo[slug] ? get('new') : get('best').then(function (data) {
      if (list(data).length || !(data && data.nb_videos > 0)) return data;
      memo[slug] = true;
      return get('new');
    });
    return first.then(function(data) {
      var items = [];
      list(data).forEach(function(o) { var c = self._mapModelVideo(o); if (c) items.push(c); });
      // total_pages from nb_videos / nb_per_page when present, else derive.
      var total = (data && data.nb_videos && data.nb_per_page)
        ? Math.ceil(data.nb_videos / data.nb_per_page)
        : _derivePages(items.length, p, 20);
      return { items: items, total_pages: total || 1 };
    }).catch(function() { return { items: [], total_pages: 0 }; });
  },

  // Models: /pornstars-index → /pornstars/{slug} links. ONLY the /pornstars/
  // links are used (they render thumb-block cards parseable by _parseCards via
  // browseByModel); /models/{slug} pages use a non-thumb-block markup _parseCards
  // misses, so they are skipped. Each card carries the avatar in an <img src=
  // "…xvideos-cdn…"> (inside a document.write) and the name as the <a> link text.
  getModels: function() {
    return cherryFetch('https://www.xvideos.com/pornstars-index').then(function(html) {
      return _parseModelIndex(html, {
        hrefRx: /href="(\/pornstars\/[^"\/?#]+)"/g,
        normalizeUrl: function(raw) { return 'https://www.xvideos.com' + raw; },
        nameRx: [/<a[^>]*href="\/pornstars\/[^"]+"[^>]*>([^<]{2,60})<\/a>/],
        thumbRx: [/<img[^>]+src="(https?:\/\/[^"]+xvideos-cdn[^"]+\.jpg)"/i,
                  /(?:data-src|src)="(https?:\/\/[^"]+\.jpg)"/i]
      });
    }).catch(function() { return []; });
  },

  getRelated: function(video) {
    if (!video || !video.url) return Promise.resolve([]);
    return cherryFetch(video.url).then(function(html) {
      return _xvideosRelated(html, 'https://www.xvideos.com', 'xvideos', 'xv').filter(function(v) {
        return v.url !== video.url;
      }).slice(0, 20);
    }).catch(function() { return []; });
  },

  getStream: function(video) {
    return cherryFetch(video.url).then(function(html) {
      var hlsMatch = html.match(/(?:html5player\.)?setVideoHLS\s*\(\s*['"]([^'"]+)['"]\)/);
      var highMatch = html.match(/(?:html5player\.)?setVideoUrlHigh\s*\(\s*['"]([^'"]+)['"]\)/);
      var lowMatch = html.match(/(?:html5player\.)?setVideoUrlLow\s*\(\s*['"]([^'"]+)['"]\)/);

      var hlsUrl = hlsMatch ? hlsMatch[1] : '';
      var highUrl = highMatch ? highMatch[1] : '';
      var lowUrl = lowMatch ? lowMatch[1] : '';

      // Prefer HLS everywhere: its adaptive ladder carries 1080p/4K, while xvideos'
      // progressive `setVideoUrlHigh` MP4 caps at ~720p → looked "low quality" on a 4K TV.
      // Modern Android players (Google TV / ExoPlayer) play the HLS master inline. The MP4
      // High/Low entries stay in the quality map as a manual fallback for any player that
      // can't do HLS (so they're never stranded), but the default is HLS.
      var quality = {};
      if (hlsUrl) quality['HLS'] = hlsUrl;
      if (highUrl) quality['High'] = highUrl;
      if (lowUrl && lowUrl !== highUrl) quality['Low'] = lowUrl;

      var url = hlsUrl || highUrl || lowUrl;
      return url ? { url: url, quality: quality } : { url: '', quality: {} };
    }).catch(function() { return { url: '', quality: {} }; });
  }
});

// ---- Xnxx ----
SOURCES.push({
  id: 'xnxx',
  name: 'Xnxx',
  host: 'xnxx.com',

  _parseCards: function(html) {
    var items = [];
    // Narrow to the mozaique container
    var mozParts = html.split('<div class="mozaique"');
    var content = mozParts.length > 1 ? mozParts[mozParts.length - 1] : html;

    // Split on the OUTER card wrapper (thumb-block) — like xvideos — so each
    // block holds BOTH this card's .thumb image and its .thumb-under caption.
    // Splitting on the inner thumb-under caused an off-by-one: data-src (in
    // .thumb of the NEXT card) was paired with the href/title of the current.
    var blocks = content.split(/<div[^>]+class="[^"]*thumb-block[^"]*"/);
    for (var i = 1; i < blocks.length; i++) {
      var block = blocks[i];
      var hrefMatch = block.match(/href="(\/video-?([^/]+)\/[^"]+)"/);
      if (!hrefMatch) {
        hrefMatch = block.match(/href="(\/video([a-z0-9]+)[^"]*)"/) ;
      }
      if (!hrefMatch) continue;

      var href = hrefMatch[1];
      var rawId = hrefMatch[2] || '';
      var videoUrl = 'https://www.xnxx.com' + href;
      // Listing hrefs now carry a thumbnail-hover placeholder segment
      // /video-{id}/{numid}/THUMBNUM/{slug} — the literal "THUMBNUM" is never substituted,
      // so the page returns a 77-byte "Please visit xnxx.com" stub → getStream finds no
      // stream. Collapse to the canonical /video-{id}/{slug} (verified playable).
      videoUrl = videoUrl.replace(/\/\d+\/THUMBNUM\//, '/').replace('/THUMBNUM/', '/').replace('/THUMBNUM', '');

      var thumbMatch = block.match(/data-src="([^"]+)"/) || block.match(/src="([^"]+\.jpg[^"]*)"/);
      var thumb = thumbMatch ? thumbMatch[1] : '';
      // Same hover-frame template as xvideos: data-src can be …/xn_THUMBNUM_t.jpg,
      // which the site's JS substitutes at runtime. Static, it 404s (blank card) —
      // pin frame 1 to mirror the default view. Verified to load on-device (368×208).
      if (thumb.indexOf('THUMBNUM') !== -1) thumb = thumb.replace(/THUMBNUM/g, '1');
      // Real preview: the data-pvv attr on the card (a .../preview.mp4 CDN URL).
      // Confirmed via curl on xnxx.com/search listing markup. No /preview.mp4 guess.
      var pvvMatch = block.match(/data-pvv="([^"]+)"/);
      var preview = pvvMatch ? pvvMatch[1].replace(/\\\//g, '/') : '';

      var titleMatch = block.match(/class="title"[^>]*>([^<]+)/) ||
                       block.match(/title="([^"]+)"/) ||
                       block.match(/<a[^>]+>([^<]{5,})/);
      var title = titleMatch ? stripTags(titleMatch[1]) : '';
      if (!title) title = _titleFromUrl(videoUrl);

      // Duration is BARE text inside <p class="metadata"> (after the views <span>,
      // before the <span class="video-hd">): e.g. `…</span>\n5min\n<span class="video-hd">`.
      // It is NOT wrapped in its own span, so grab the first bare HH:MM / Nmin / NhNm
      // token within this card's metadata paragraph (anchored to the block chunk).
      var metaMatch = block.match(/class="metadata"[^>]*>([\s\S]*?)<\/p>/);
      var metaTxt = metaMatch ? metaMatch[1] : block;
      var durMatch = metaTxt.match(/(\d+h\s*)?\d+\s*min\b|\d+:\d+/i);
      var duration = durMatch ? parseDur(durMatch[0].trim()) : 0;

      items.push({
        id: 'xnxx-' + rawId,
        source: 'xnxx',
        title: title,
        thumb: thumb,
        preview: preview,
        url: videoUrl,
        duration: duration,
        views: 0
      });
    }
    return items;
  },

  search: function(query, page) {
    var self = this;
    var p = page || 1;
    // Space → + in URL. Pages are 0-BASED: /search/{q} = /search/{q}/0, /search/{q}/1 is the SECOND page — Cherry
    // asked for /{p} and never showed the first, most relevant page (TV 2026-10-11).
    var q = encodeURIComponent(query).replace(/%20/g, '+');
    var url = 'https://www.xnxx.com/search/' + q + '/' + (p - 1);
    return cherryFetch(url).then(function(html) {
      var items = self._parseCards(html);
      // xnxx grid serves ~27 cards/page; full batch ⇒ next page exists.
      return { items: items, total_pages: _derivePages(items.length, p, 20) };
    }).catch(function() { return { items: [], total_pages: 0 }; });
  },

  cfg: { categories: _cats('amateur:Amateur,anal:Anal,asian:Asian,bbw:BBW,big-ass:Big Ass,big-tits:Big Tits,blonde:Blonde,blowjob:Blowjob,brunette:Brunette,creampie:Creampie,cumshot:Cumshot,ebony:Ebony,gangbang:Gangbang,hardcore:Hardcore,hentai:Hentai,interracial:Interracial,japanese:Japanese,latina:Latina,lesbian:Lesbian,massage:Massage,mature:Mature,milf:MILF,pov:POV,public:Public,redhead:Redhead,step-mom:Step Mom,teen:Teen,threesome:Threesome'),
    // Sort is a FILTER prefix on the paginating /search/{filter}/{slug}/{page} route
    // (the abandoned /tags/{slug}/{sort} route ignored the page param). Verified: this
    // route returns 200 + distinct first-ids per filter AND paginates (page2 ≠ page1).
    // hits = most-viewed (популярность); month/year = top of period.
    sorts: _cats('hits:По популярности,month:Топ за месяц,year:Топ за год') },

  browse: function(category, page, sort) {
    var self = this;
    var p = page || 1;
    // xnxx categories via the /search/{slug}/{page} route, which DOES paginate
    // (the /tags/ route ignores the page number → infinite page-1 duplicates).
    // With a sort chosen, prepend it as a filter segment: /search/{sort}/{slug}/{page}.
    var prefix = sort ? encodeURIComponent(sort) + '/' : '';
    // NO category → /todays-selection (xnxx's curated cross-topic homepage feed).
    // Was /?k=new&p=N — a KEYWORD SEARCH for the word "new" (videos with "new" in the
    // title), NOT a recency feed. /todays-selection paginates /todays-selection/{p}
    // (p1 = bare, real p1≠p2), 48 cards/page, and is month-INDEPENDENT (never goes stale,
    // unlike /best/{YYYY-MM}). Curl-verified 200 + distinct paginated cross-topic cards.
    // Every route pages 0-BASED (bare = first page, /1 = second) — /{p} skipped a page (the first of every category).
    // Feed sorts (ignored until v0.13.45): hits → /hits, month → /hits/month; the site has no yearly feed
    // (/hits/year 404, /best/{year} = this month), so «Топ за год» = the yearly order of the broadest search.
    var tail = p > 1 ? '/' + (p - 1) : '';
    var feed = { hits: '/hits', month: '/hits/month', year: '/search/year/porn' }[sort] || '/todays-selection';
    var url = category
      ? 'https://www.xnxx.com/search/' + prefix + encodeURIComponent(category) + tail
      : 'https://www.xnxx.com' + feed + tail;
    return cherryFetch(url).then(function(html) {
      var items = self._parseCards(html);
      return { items: items, total_pages: _derivePages(items.length, p, 20) };
    }).catch(function() { return { items: [], total_pages: 0 }; });
  },

  getRelated: function(video) {
    if (!video || !video.url) return Promise.resolve([]);
    return cherryFetch(video.url).then(function(html) {
      return _xvideosRelated(html, 'https://www.xnxx.com', 'xnxx', 'xnxx-').filter(function(v) {
        return v.url !== video.url;
      }).slice(0, 20);
    }).catch(function() { return []; });
  },

  getStream: function(video) {
    return cherryFetch(video.url).then(function(html) {
      var hlsMatch = html.match(/(?:html5player\.)?setVideoHLS\s*\(\s*['"]([^'"]+)['"]\)/);
      var highMatch = html.match(/(?:html5player\.)?setVideoUrlHigh\s*\(\s*['"]([^'"]+)['"]\)/);
      var lowMatch = html.match(/(?:html5player\.)?setVideoUrlLow\s*\(\s*['"]([^'"]+)['"]\)/);

      var hlsUrl = hlsMatch ? hlsMatch[1] : '';
      var highUrl = highMatch ? highMatch[1] : '';
      var lowUrl = lowMatch ? lowMatch[1] : '';

      // Prefer HLS everywhere: its adaptive ladder carries 1080p/4K, while the progressive
      // `setVideoUrlHigh` MP4 caps at ~720p → "low quality" on a 4K TV. Google TV / ExoPlayer
      // plays the HLS master inline; MP4 High/Low stay in the map as a manual fallback.
      var quality = {};
      if (hlsUrl) quality['HLS'] = hlsUrl;
      if (highUrl) quality['MP4 High'] = highUrl;
      if (lowUrl) quality['MP4 Low'] = lowUrl;

      var url = hlsUrl || highUrl || lowUrl || '';
      return { url: url, quality: quality };
    }).catch(function() { return { url: '', quality: {} }; });
  },

  getModels: function(page) {
    var p = page || 1;
    var url = 'https://www.xnxx.com/pornstars' + (p > 1 ? '/' + p : '');
    return cherryFetch(url).then(function(html) {
      return _parseModelIndex(html, {
        window: 800,
        hrefRx: /href="(\/pornstar\/[^"\/?#]+)"/g,
        normalizeUrl: function(raw) { return 'https://www.xnxx.com' + raw; },
        nameRx: [/<p class="title"><a[^>]*>([^<]{2,60})<\/a>/, /<a[^>]+href="\/pornstar\/[^"]+"[^>]*>([^<]{2,60})<\/a>/],
        thumbRx: [/<img[^>]+src="(https?:\/\/[^"]+xnxx-cdn[^"]+\.jpg)"/i]
      });
    }).catch(function() { return []; });
  },

  _mapModelVideo: function(o) {
    if (!o || !o.eid) return null;
    var dm = o.d && String(o.d).match(/(\d+)\s*min/);
    var slug2 = (String(o.u||'').replace(/\/$/,'').split('/').pop()) || o.eid;
    return { id: 'xnxx-' + o.eid, source: 'xnxx', title: _decodeHtml(o.tf || o.t || ''),
      thumb: o.il || o.i || '', preview: o.ipu || '',
      url: 'https://www.xnxx.com/video-' + o.eid + '/' + slug2,
      duration: dm ? parseInt(dm[1],10)*60 : 0, views: parseViews(String(o.n||0)) };
  },

  browseByModel: function(modelUrl, page) {
    var self = this; var p = page || 1;
    var slug = (modelUrl.replace(/\/$/,'').match(/\/pornstar\/([^\/?#]+)/) || [,''])[1] || modelUrl.replace(/\/$/,'').split('/').pop();
    var url = 'https://www.xnxx.com/pornstar/' + slug + '/videos/best/' + (p - 1);
    return cherryFetch(url).then(function(text) {
      var data; try { data = JSON.parse(text); } catch(e) { data = null; }
      var vids = (data && data.videos) || []; var items = [];
      vids.forEach(function(o){ var c = self._mapModelVideo(o); if (c) items.push(c); });
      var total = (data && data.nb_videos && data.nb_per_page) ? Math.ceil(data.nb_videos/data.nb_per_page) : _derivePages(items.length, p, 50);
      return { items: items, total_pages: total || 1 };
    }).catch(function(){ return { items: [], total_pages: 0 }; });
  }
});

// eporner VIDEO pages embed related as `mbcontent` HTML cards (the JSON API,
// used by browse/_mapVideo, returns none for a video page). Each card:
//   <div class="mbcontent"><a href="/video-XXX/slug/">
//     <img ... data-src="THUMB" alt="TITLE" /></a> ... <div class="mvhdico"><span>720p</span>
// Confirmed via curl on a real video page (2026-06).
function _epornerRelated(html) {
  var out = [];
  var seen = {};
  var rx = /<div class="mbcontent"><a href="(\/video-([^/"]+)\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/g;
  var m;
  while ((m = rx.exec(html)) !== null) {
    var path = m[1];
    var id = m[2];
    var inner = m[3];
    if (seen[id]) continue;
    seen[id] = true;
    var url = 'https://www.eporner.com' + path;
    var thumb = _attr(inner, /data-src="([^"]+)"/) || _attr(inner, /src="(https?:\/\/[^"]+\.jpe?g[^"]*)"/i) || '';
    var title = _decodeHtml(_attr(inner, /alt="([^"]+)"/)) || _titleFromUrl(url);
    out.push({ id: id, source: 'eporner', title: title, thumb: thumb, url: url });
  }
  return out;
}

// ---- Eporner ----
SOURCES.push({
  id: 'eporner',
  name: 'Eporner',
  host: 'eporner.com',
  cfg: { categories: _cats('4k-porn:4K Ultra HD,vr-porn:VR Porn,amateur:Amateur,anal:Anal,asian:Asian,asmr:ASMR,bbw:BBW,bdsm:BDSM,big-ass:Big Ass,big-dick:Big Dick,big-tits:Big Tits,bisexual:Bisexual,blonde:Blonde,blowjob:Blowjob,bondage:Bondage,brunette:Brunette,bukkake:Bukkake,creampie:Creampie,cumshot:Cumshot,double-penetration:Double Penetration,ebony:Ebony,fetish:Fetish,fisting:Fisting,footjob:Footjob,for-women:For Women,group-sex:Group Sex,handjob:Handjob,hardcore:Hardcore,hentai:Hentai,homemade:Homemade,indian:Indian,interracial:Interracial,japanese:Japanese,latina:Latina,lesbians:Lesbian,lingerie:Lingerie,massage:Massage,masturbation:Masturbation,mature:Mature,milf:MILF,orgy:Orgy,outdoor:Outdoor,petite:Petite,pornstar:Pornstar,pov-porn:POV,public:Public,redhead:Redhead,shemale:Shemale,small-tits:Small Tits,squirt:Squirt,striptease:Striptease,students:Students,swingers:Swinger,teens:Teen,threesome:Threesome,toys:Toys,uniform:Uniform,vintage:Vintage,webcam:Webcam'), sorts: _cats('latest:Свежее,most-popular:По популярности,top-rated:По рейтингу,longest:Длинные,top-weekly:За неделю,top-monthly:За месяц').concat([
    // Orientation filter via the API `gay` param (0=straight default, 1=gay, 2=trans).
    // Encoded as a `~gayN` suffix on the order id (no ':' so _cats keeps it intact);
    // _orient() splits it back into {order, gay}. Curl-verified each value returns a
    // distinct content vertical. Straight is the default everywhere (gay omitted).
    { id: 'latest~gay1', label: 'Гей' },
    { id: 'latest~gay2', label: 'Транс' }
  ]) },

  // Split a (possibly orientation-suffixed) sort id "order~gayN" into the order +
  // gay API params. No suffix → straight (gay=0). Mirrors pornhub's _sortParams.
  _orient: function(sort) {
    var m = String(sort || '').match(/^(.*?)~gay([012])$/);
    if (m) return { order: m[1] || 'latest', gay: m[2] };
    // Default (no sort) → latest, matching eporner's "Most recent" home + cfg.sorts[0].
    return { order: sort || 'latest', gay: '0' };
  },

  _apiFetch: function(url) {
    // eporner JSON search/browse API has Access-Control-Allow-Origin: * — direct fetch is safe here.
    // Do NOT use for HTML page fetches (video pages, XHR endpoint) — use cherryFetch() for those.
    return fetch(url).then(function(r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    });
  },

  _mapVideo: function(v) {
    return {
      id: String(v.id),
      source: 'eporner',
      title: _fixMojibake(v.title || ''),   // the API double-encodes non-ASCII titles
      thumb: (v.default_thumb && v.default_thumb.src) ? v.default_thumb.src : '',
      url: v.url || ('https://www.eporner.com/video-' + v.id + '/'),
      duration: parseInt(v.length_sec, 10) || 0,
      views: parseInt(v.views, 10) || 0
    };
  },

  search: function(query, page, sort) {
    var self = this;
    var p = page || 1;
    // The API has NO relevance order: without &order= it returns the newest matches (2026-10-11 probe: identical to
    // order=latest, 1/30 titles naming the query). Most-popular among the matches surfaces the strong ones; the
    // global search re-ranks by title words anyway.
    // Orientation (&gay=) is honoured from the sort id's ~gayN suffix (default straight=0).
    var gay = self._orient(sort).gay;
    // …but a NAME is matched by the API itself: the plain order named it in 48 of 50 top-10 titles, most-popular in 17
    // (5 performers, 2026-10-16) — popularity pulls in the big videos that merely tag her
    var order = _nameWords(query) ? '' : '&order=most-popular';
    var url = 'https://www.eporner.com/api/v2/video/search/?query=' + encodeURIComponent(query) +
      '&per_page=30&page=' + p + order + '&thumbsize=medium&gay=' + gay + '&format=json';
    return self._apiFetch(url).then(function(text) {
      var data = JSON.parse(text);
      return { items: (data.videos || []).map(self._mapVideo), total_pages: parseInt(data.total_pages, 10) || 1 };
    }).catch(function() { return { items: [], total_pages: 0 }; });
  },

  browse: function(category, page, sort) {
    var self = this;
    var p = page || 1;
    // Category via the JSON API search (slug → keyword); reuses _mapVideo. Hyphen → space.
    var q = category ? encodeURIComponent(category.replace(/-/g, ' ')) : '';
    // Native API order param (default popular). All values curl-verified.
    // Orientation (&gay=) is carried in the sort id's ~gayN suffix (default straight=0);
    // _orient() returns the bare order for normal sorts so existing behaviour is unchanged.
    var o = self._orient(sort);
    var url = 'https://www.eporner.com/api/v2/video/search/?query=' + q + '&per_page=30&page=' + p +
      '&thumbsize=medium&order=' + o.order + '&gay=' + o.gay + '&format=json';
    return self._apiFetch(url).then(function(text) {
      var data = JSON.parse(text);
      return { items: (data.videos || []).map(self._mapVideo), total_pages: parseInt(data.total_pages, 10) || 1 };
    }).catch(function() { return { items: [], total_pages: 0 }; });
  },

  getRelated: function(video) {
    if (!video || !video.url) return Promise.resolve([]);
    return cherryFetch(video.url).then(function(html) {
      return _epornerRelated(html).filter(function(v) {
        return v.url !== video.url;
      }).slice(0, 20);
    }).catch(function() { return []; });
  },

  getStream: function(video) {
    var pageUrl = video.url;
    if (!pageUrl) return Promise.resolve({ url: '', quality: {} });
    return cherryFetch(pageUrl).then(function(html) {
      var hashM = html.match(/(?:EHH|hash)\s*[=:]\s*['"]([0-9a-f]{32})['"]/i);
      if (!hashM) throw new Error('eporner: hash not found');
      var raw = hashM[1];
      var computed = [raw.slice(0,8), raw.slice(8,16), raw.slice(16,24), raw.slice(24,32)]
        .map(function(c) { return parseInt(c, 16).toString(36); }).join('');
      var xhrUrl = 'https://www.eporner.com/xhr/video/' + video.id +
        '?hash=' + computed + '&device=generic&domain=www.eporner.com&fallback=false';
      return cherryFetch(xhrUrl);
    }).then(function(text) {
      var data = JSON.parse(text);
      var mp4 = data.sources && data.sources.mp4;
      if (!mp4) return { url: '', quality: {} };
      var quality = {};
      Object.keys(mp4).forEach(function(lbl) {
        if (mp4[lbl] && mp4[lbl].src) quality[lbl] = mp4[lbl].src;
      });
      return { url: bestQualityUrl(quality), quality: quality };
    }).catch(function() {
      return { url: '', quality: {} };
    });
  },

  getModels: function(page) {
    var p = page || 1;
    var url = 'https://www.eporner.com/pornstar-list/' + (p > 1 ? p + '/' : '');
    return cherryFetch(url).then(function(html) {
      return _parseModelIndex(html, {
        window: 400,
        hrefRx: /href="(\/pornstar\/[^"\/?#]+\/)"/g,
        normalizeUrl: function(raw) { return 'https://www.eporner.com' + raw; },
        nameRx: [/title="([^"]+)"/, /alt="([^"]+)"/, /<span>([^<]{2,60})<\/span>/],
        thumbRx: [/data-src="(https?:\/\/[^"]+\.jpe?g[^"]*)"/i]
      });
    }).catch(function() { return []; });
  },

  browseByModel: function(modelUrl, page) {
    var p = page || 1; var url = modelUrl.replace(/\/+$/,'') + '/' + p + '/';
    return cherryFetch(url).then(function(html) {
      var items = _epornerRelated(html);
      return { items: items, total_pages: _derivePages(items.length, p, 38) };
    }).catch(function(){ return { items: [], total_pages: 0 }; });
  }
});

// ---- xHamster (added v0.13.21) ----
// Every listing page embeds its cards as JSON (`window.initials` → …videoThumbProps[]): title
// (xhamster.com: the uploader's original titles; ru.xhamster.com machine-translates them), pageURL, duration (s), views, thumbURL (webp),
// trailerFallbackUrl (h264 hover clip; trailerURL is AV1 — TV WebViews can't decode it).
// URLs: feed /{p} (trending), /newest/{p}, /best[/weekly|/monthly]/{p}; categories
// /categories/{slug}[/newest|/best…]/{p}; search /search/{q}?page={p} (the site's own full-text
// search, RU or EN); pornstars /pornstars/{p} + /pornstars/{slug}/{p}.
// Stream: the video page PRELOADS the HLS master (<link rel="preload" href="…video-nss…m3u8">) —
// multi-quality, token NOT IP-bound (stand: device-issued master + segments fetched via the VPS →
// 206). The mp4 "sources" ARE IP-bound (data={ip}-dvp) → never used. m3u8 → inner player on
// Android (playVideo). The page host is VPS-routed + force-proxied on Android: the native fetch
// tripped on HTTP 103 Early Hints and the CF worker got a 503 once; the VPS is steady.
function _xhInitials(html) {
    var m = /window\.initials\s*=\s*(\{[\s\S]*?\});\s*<\/script>/.exec(html);
    if (!m) return null;
    try { return JSON.parse(m[1]); } catch (e) { return null; }
}

// xhamster hides its player sources (initials.xplayerSettings.sources) as hex strings: byte 0 picks one of seven
// 32-bit generators, bytes 1–4 are its int32 LE seed, every following byte is XORed with the generator's low byte
// (the scheme yt-dlp's XHamsterIE deciphers; all 7 seen on live pages 2026-10-11). Returns the URL or ''.
var _imul32 = Math.imul || function (a, b) {
    var al = a & 0xffff, bl = b & 0xffff;
    return (al * bl + ((((a >>> 16) * bl + al * (b >>> 16)) << 16) >>> 0)) | 0;
};
var _XH_GEN = {
    1: function (g) { return (g.s = (_imul32(g.s, 1664525) + 1013904223) | 0); },
    2: function (g) { var s = g.s; s = (s ^ (s << 13)) | 0; s = (s ^ (s >>> 17)) | 0; return (g.s = (s ^ (s << 5)) | 0); },
    3: function (g) { var s = g.s = (g.s + 0x9e3779b9) | 0; s = (s ^ (s >>> 16)) | 0; s = _imul32(s, 0x85ebca77); s = (s ^ (s >>> 13)) | 0; s = _imul32(s, 0xc2b2ae3d); return (s ^ (s >>> 16)) | 0; },
    4: function (g) { var s = g.s = (g.s + 0x6d2b79f5) | 0; s = ((s << 7) | (s >>> 25)) | 0; s = (s + 0x9e3779b9) | 0; s = (s ^ (s >>> 11)) | 0; return _imul32(s, 0x27d4eb2d); },
    5: function (g) { var s = g.s; s = (s ^ (s << 7)) | 0; s = (s ^ (s >>> 9)) | 0; s = (s ^ (s << 8)) | 0; return (g.s = (s + 0xa5a5a5a5) | 0); },
    6: function (g) { var s = g.s = (_imul32(g.s, 0x2c9277b5) + (0xac564b05 | 0)) | 0; var s2 = (s ^ (s >>> 18)) | 0; return (s2 >>> ((s >>> 27) & 31)) | 0; },
    7: function (g) { var s = g.s = (g.s + 0x9e3779b9) | 0; var e = (s ^ (s << 5)) | 0; e = _imul32(e, 0x7feb352d); e = (e ^ (e >>> 15)) | 0; return _imul32(e, 0x846ca68b); }
};
function _xhDecipher(hex) {
    if (/^https?:\/\//.test(hex || '')) return hex;
    if (!/^[0-9a-f]{12,}$/i.test(hex || '') || hex.length % 2) return '';
    var gen = _XH_GEN[parseInt(hex.substr(0, 2), 16)];
    if (!gen) return '';
    function at(i) { return parseInt(hex.substr(i * 2, 2), 16); }
    var g = { s: at(1) | (at(2) << 8) | (at(3) << 16) | (at(4) << 24) }, out = '';
    for (var i = 5; i < hex.length / 2; i++) out += String.fromCharCode(at(i) ^ (gen(g) & 0xff));
    return /^https?:\/\//.test(out) ? out : '';
}
// The H.264 HLS master («auto»: every size up to 1080p/2160p, path-token host — not IP-bound) or ''.
function _xhH264Hls(html) {
    var root = _xhInitials(html), x = root && root.xplayerSettings, src = x && x.sources;
    var list = (src && src.standard && src.standard.h264) || [];
    for (var i = 0; i < list.length; i++) {
        var u = list[i] && list[i].quality === 'auto' ? _xhDecipher(list[i].url) : '';
        if (/\.m3u8/.test(u)) return u;
    }
    var h = src && src.hls && src.hls.h264 && _xhDecipher(src.hls.h264.url);
    return /\.m3u8/.test(h || '') ? h : '';
}

// The page's main card list: the LONGEST videoThumbProps[] that is not the "moments" (shorts)
// block — pornstar pages put momentsListComponent before the real videoListProps.
function _xhThumbProps(root) {
    var best = null;
    function walk(o, path, depth) {
        if (!o || typeof o !== 'object' || depth > 6) return;
        if (Object.prototype.toString.call(o) === '[object Array]') {
            for (var i = 0; i < o.length && i < 3; i++) walk(o[i], path, depth + 1);
            return;
        }
        if (o.videoThumbProps && o.videoThumbProps.length && !/moment/i.test(path)) {
            if (!best || o.videoThumbProps.length > best.length) best = o.videoThumbProps;
        }
        for (var k in o) {
            if (o.hasOwnProperty(k) && o[k] && typeof o[k] === 'object') walk(o[k], path + '/' + k, depth + 1);
        }
    }
    walk(root, '', 0);
    return best || [];
}

function _xhCards(html) {
    var root = _xhInitials(html);
    if (!root) return [];
    var arr = _xhThumbProps(root), items = [], seen = {};
    for (var i = 0; i < arr.length; i++) {
        var v = arr[i];
        if (!v || !v.pageURL || !v.id || seen[v.id]) continue;
        seen[v.id] = true;
        items.push({
            id: 'xh-' + v.id,
            source: 'xhamster',
            title: _decodeHtml(v.title || '') || _titleFromUrl(v.pageURL),
            thumb: v.thumbURL || v.previewThumbURL || '',
            preview: v.trailerFallbackUrl || v.trailerURL || undefined,
            url: v.pageURL,
            duration: parseInt(v.duration, 10) || 0,
            views: parseInt(v.views, 10) || 0
        });
    }
    return items;
}

// Pornstar index cards: the first pornstars[] whose entries carry pageURL (layoutPage.pornstarListProps).
function _xhModels(html) {
    var root = _xhInitials(html);
    if (!root) return [];
    var list = null;
    function walk(o, depth) {
        if (list || !o || typeof o !== 'object' || depth > 5) return;
        if (Object.prototype.toString.call(o) === '[object Array]') {
            for (var i = 0; i < o.length && i < 3; i++) walk(o[i], depth + 1);
            return;
        }
        if (o.pornstars && o.pornstars.length && o.pornstars[0] && o.pornstars[0].pageURL) { list = o.pornstars; return; }
        for (var k in o) {
            if (o.hasOwnProperty(k) && o[k] && typeof o[k] === 'object') walk(o[k], depth + 1);
        }
    }
    walk(root, 0);
    var items = [], seen = {};
    for (var i = 0; list && i < list.length; i++) {
        var m = list[i];
        if (!m || !m.pageURL || seen[m.pageURL]) continue;
        seen[m.pageURL] = true;
        items.push({ name: _decodeHtml(m.name || '') || _humanizeName(m.pageURL.split('/').pop()),
                     url: m.pageURL, thumb: m.imageThumbUrl || m.logoThumbUrl || '' });
    }
    return items;
}

// lastPageNumber (feed/category/pornstar pages) or maxPages (search); else derive from fullness.
function _xhPages(html, page, itemsLen) {
    var m = /"lastPageNumber":(\d+)/.exec(html) || /"maxPages":(\d+)/.exec(html);
    return (m && parseInt(m[1], 10)) || _derivePages(itemsLen, page, 46);
}

// Sort → path segment; `trend` (site root = trending) is the «По популярности» default.
var _XH_SORT = { trend: '', newest: '/newest', best: '/best', 'best-weekly': '/best/weekly', 'best-monthly': '/best/monthly' };
function _xhUrl(category, page, sort) {
    var p = page || 1;
    var seg = _XH_SORT[sort || 'trend'];
    if (seg === undefined) seg = '';
    var path = (category ? '/categories/' + category : '') + seg;
    return 'https://xhamster.com' + path + (p > 1 ? '/' + p : (path ? '' : '/'));
}

SOURCES.push({
    id: 'xhamster',
    name: 'xHamster',
    host: 'xhamster.com',   // original titles (ru.xhamster.com translated them into Russian — owner: original language)
    cfg: { categories: _cats('russian:Русские,amateur:Любительницы,anal:Анал,asian:Азиатки,bbw:Толстушки,big-ass:Большие жопы,big-tits:Большие титьки,blonde:Блондинки,blowjob:Минет,brunette:Брюнетки,casting:Кастинг,cheating:Измена,creampie:Кримпай,cuckold:Куколд,cumshot:Камшот,double-penetration:Двойное проникновение,gangbang:Генгбенг,hairy:Волосатые,handjob:Хенджоб,hardcore:Хардкор,homemade:Домашнее,indian:Индийки,interracial:Межрасовое,latina:Латинки,lesbian:Лесбиянки,lingerie:Кружевное белье,massage:Массаж,mature:Зрелые,milf:Милфа,mom:Мамки,orgasm:Оргазм,pov:POV,redhead:Рыжая,squirting:Сквирт,stockings:В чулках,18-year-old:18 летние,threesome:Тройничок,vintage:Винтаж,webcam:Веб-камера,wife:Жена,turkish:Турки,skinny:Худые,granny:Бабушки,bdsm:БДСМ,hentai:Хентай,czech:Чешки,french:Француженки,ukrainian:Украинки,office:В офисе,nurse:Медсестра,beach:На пляже,arab:Арабки,chinese:Китаянки,thai:Тайки,british:Британки'),
           sorts: _cats('trend:По популярности,newest:Свежее,best-weekly:Лучшие за неделю,best-monthly:Лучшие за месяц,best:Лучшие за всё время') },

    search: function (query, page) {
        var p = page || 1;
        var url = 'https://xhamster.com/search/' + encodeURIComponent(query) + (p > 1 ? '?page=' + p : '');
        return cherryFetch(url).then(function (html) {
            var items = _xhCards(html);
            return { items: items, total_pages: _xhPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    browse: function (category, page, sortId) {
        var p = page || 1;
        return cherryFetch(_xhUrl(category, p, sortId)).then(function (html) {
            var items = _xhCards(html);
            return { items: items, total_pages: _xhPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    // «Похожие» = the player's own relatedVideos list on the video page (JSON).
    getRelated: function (video) {
        if (!video || !video.url) return Promise.resolve([]);
        return cherryFetch(_origPage(video.url)).then(function (html) {
            var root = _xhInitials(html);
            var rel = root && root.xplayerPluginSettings && root.xplayerPluginSettings.relatedVideos;
            if (!rel || !rel.length) return [];
            return rel.filter(function (r) { return r && r.url && r.url !== video.url; }).slice(0, 20).map(function (r) {
                return { id: 'xh-' + (r.idHash || r.url), source: 'xhamster', title: _decodeHtml(r.title || '') || _titleFromUrl(r.url),
                         thumb: r.thumbUrl || '', url: r.url, duration: parseInt(r.duration, 10) || 0,
                         views: parseInt(r.views, 10) || 0, hd: r.isHD ? 'HD' : undefined };
            });
        }).catch(function () { return []; });
    },

    // Stream order (stand 2026-10-07 — 3 of 4 pages had moved off video-nss.xhcdn.com to
    // video7 / video-nss-a / video-b, so the old host-pinned regex returned NO url → «не играет»):
    //   1) the page's direct H.264 MP4 map ("mp4":{"480p":…,"720p":…}) — plays in any TV player;
    //   2) the HLS master from <link rel=preload> on ANY *.xhcdn.com host. It is AV1
    //      (_TPL_.av1.mp4.m3u8) — black screen on TVs without AV1 decode — so try the H.264
    //      twin first (path-token hosts serve it; key= hosts answer 403 → keep AV1).
    getStream: function (video) {
        return cherryFetch(video.url).then(function (html) {
            // 0) the deciphered H.264 HLS master (2026-10-11: the open page carries only ≤720p H.264 MP4 and an AV1
            //    master; the full H.264 ladder up to 1080p sits in the hex-encoded player sources).
            var h264Hls = _xhH264Hls(html);
            if (h264Hls) return { url: h264Hls, quality: {} };
            var block = (/"mp4":\{[^{}]*\}/.exec(html) || [''])[0].replace(/\\\//g, '/');
            var quality = {}, qm, qrx = /"(\d{3,4}p)":"(https:[^"]+?\.mp4[^"]*)"/g;
            while ((qm = qrx.exec(block))) if (parseInt(qm[1], 10) >= 360) quality[qm[1]] = qm[2];
            if (Object.keys(quality).length) return { url: bestQualityUrl(quality), quality: quality };
            var m = /<link rel="preload" href="(https:\/\/[a-z0-9.-]+\.xhcdn\.com\/[^"]+\.m3u8)"/.exec(html) ||
                    /"(https:(?:\\\/\\\/|\/\/)[a-z0-9.-]+\.xhcdn\.com(?:\\\/|\/)[^"]+?\.m3u8)"/.exec(html);
            if (!m) return { url: '', quality: {} };
            var hls = m[1].replace(/\\\//g, '/');
            var h264 = hls.replace('.av1.mp4.m3u8', '.h264.mp4.m3u8');
            if (h264 === hls) {
                // key= hosts serve only the AV1 master (…/media=hls4/multi=…). On Android its picture never
                // decodes (BRAVIA 2026-10-11: MX audio only, WebView demuxer error) although the WebView claims
                // AV1 support — take the page's open H.264 MP4 (the <noscript> player, ≤480p) instead.
                var mp4 = _isAndroid() && /src="(https:\/\/video\d*\.xhcdn\.com\/key=[^"]+?(\d{3,4})p\.h264\.mp4)"/.exec(html);
                if (mp4) { var q = {}; q[mp4[2] + 'p'] = mp4[1]; return { url: mp4[1], quality: q }; }
                return { url: hls, quality: {} };
            }
            return cherryFetch(h264).then(function (t) {
                return { url: /^\s*#EXTM3U/.test(t || '') ? h264 : hls, quality: {} };
            }, function () { return { url: hls, quality: {} }; });
        }).catch(function () { return { url: '', quality: {} }; });
    },

    // Pornstar index /pornstars/{p} (547 pages, 60/page) — JSON like the cards (…pornstarListProps.pornstars[]).
    getModels: function (page) {
        var p = page || 1;
        return cherryFetch('https://xhamster.com/pornstars' + (p > 1 ? '/' + p : '')).then(_xhModels)
            .catch(function () { return []; });
    },

    browseByModel: function (modelUrl, page) {
        var p = page || 1;
        var url = modelUrl.replace(/\/+$/, '') + (p > 1 ? '/' + p : '');
        return cherryFetch(url).then(function (html) {
            var items = _xhCards(html);
            return { items: items, total_pages: _xhPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    }
});

// ---- Spankbang ----
SOURCES.push({
  id: 'spankbang',
  name: 'Spankbang',
  // Behind a Cloudflare challenge from every proxy tier (2026-10-08: listing + getStream empty,
  // all 5 favorites dead) — kept registered so its favorites/history cards still resolve.
  disabled: true,
  cfg: { categories: _cats('amateur:Любительское,anal:Анал,anime:Аниме,arab:Арабское,asian:Азиатки,ass:Жопа,babe:Красотки,bbc:BBC,bbw:BBW,bdsm:БДСМ,blonde:Блондинки,blowjob:Минет,bondage:Бондаж,british:Британское,brunette:Брюнетки,busty:Грудастые,cam:Вебкам,casting:Кастинг,cheating:Измена,chinese:Китайское,compilation:Компиляция,cosplay:Косплей,creampie:Кремпай,cuckold:Куколд,cumshot:Камшот,ebony:Чёрные,feet:Ножки,femdom:Фемдом,fetish:Фетиш,gangbang:Групповуха,hentai:Хентай,indian:Индийское,japanese:Японское,latina:Латинки,massage:Массаж,milf:MILF,pov:POV,shemale:Трансы,solo:Соло,squirt:Сквирт,stepmom:Мачеха,teen:Молодые,big+tits:Большие сиськи,big+ass:Большая жопа'),
    // GLOBAL-feed sorts: per-category sort unsupported; sort is a separate listing root /{sort}/{page}/.
    sorts: _cats('new_videos:Свежее,most_popular:По популярности,trending_videos:В тренде,upcoming:Скоро') },
  host: 'ru.spankbang.com',

  _parseCards: function(html) {
    var items = [];
    // Splits AFTER class="...video-item..." quote — data-video attr remains in each block
    var blocks = html.split(/<div[^>]+class="[^"]*video-item[^"]*"/);
    for (var i = 1; i < blocks.length; i++) {
      var block = blocks[i];
      // href pattern: /{id}/video/
      var hrefMatch = block.match(/href="\/([\w-]+)\/video\//);
      if (!hrefMatch) continue;
      var id = hrefMatch[1];
      var videoUrl = 'https://ru.spankbang.com/' + id + '/video/';

      // Only accept absolute https:// URLs — skips data: placeholders from lazy-loaders
      var thumb = '';
      var tM = block.match(/data-(?:src|original|lazy|thumb)="(https?:\/\/[^"]+\.(?:jpg|jpeg|webp|png)[^"]*)"/i) ||
               block.match(/src="(https?:\/\/tbi\.sb-cd\.com\/[^"]+)"/i) ||
               block.match(/src="(https?:\/\/[^"]+\.(?:jpg|jpeg|webp)(?:\?[^"]*)?)"/i);
      if (tM) thumb = tM[1];

      // Preview: data-video on the card div, or <source>/<video> inside card
      var previewMatch = block.match(/data-video="([^"]+)"/) ||
                         block.match(/<source[^>]+src="([^"]+\.(?:mp4|webm))"/) ||
                         block.match(/<video[^>]+src="([^"]+\.(?:mp4|webm))"/);
      var preview = previewMatch ? previewMatch[1] : '';

      // Title: class with "n" or similar label
      var titleMatch = block.match(/<div[^>]*class="[^"]*\bn\b[^"]*"[^>]*>([\s\S]*?)<\/div>/) ||
                       block.match(/title="([^"]+)"/) ||
                       block.match(/<a[^>]+title="([^"]+)"/);
      var title = titleMatch ? stripTags(titleMatch[1]) : '';
      if (!title) title = _titleFromUrl(videoUrl);

      // Duration: span class "i-f" or similar
      var durMatch = block.match(/<span[^>]*class="[^"]*i-f[^"]*"[^>]*>([^<]+)/) ||
                     block.match(/<span[^>]*class="[^"]*duration[^"]*"[^>]*>([^<]+)/);
      var duration = durMatch ? parseDur(durMatch[1].trim()) : 0;

      items.push({
        id: 'sb-' + id,
        source: 'spankbang',
        title: title,
        thumb: thumb,
        preview: preview,
        url: videoUrl,
        duration: duration,
        views: 0
      });
    }
    return items;
  },

  _parseTotalPages: function(html) {
    // Look for last page number in pagination links
    var pageNums = [];
    var re = /href="[^"]*\/(\d+)\/"[^>]*>[^<]*\d/g;
    var m;
    while ((m = re.exec(html)) !== null) {
      var n = parseInt(m[1], 10);
      if (!isNaN(n) && n > 0) pageNums.push(n);
    }
    if (pageNums.length) return Math.max.apply(null, pageNums);
    return 20;
  },

  search: function(query, page) {
    var self = this;
    var p = page || 1;
    var q = encodeURIComponent(query);
    var url = 'https://ru.spankbang.com/s/' + q + '/' + p + '/';
    return cherryFetch(url).then(function(html) {
      var items = self._parseCards(html);
      var total = self._parseTotalPages(html);
      return { items: items, total_pages: total };
    }).catch(function() { return { items: [], total_pages: 0 }; });
  },

  browse: function(category, page, sort) {
    var self = this;
    var p = page || 1;
    // CATEGORY (search-as-category) → /s/{slug}/{page}/ (no sort — site has no per-category sort).
    // NO category → GLOBAL sorted feed /{sort}/{page}/, defaulting to most_popular (По популярности).
    var url = category
      ? _buildCatUrl('https://ru.spankbang.com/s/{slug}/{page}/', category, p, 1, true)
      : 'https://ru.spankbang.com/' + (sort || 'new_videos') + '/' + p + '/';
    return cherryFetch(url).then(function(html) {
      var items = self._parseCards(html);
      var total = self._parseTotalPages(html);
      return { items: items, total_pages: total };
    }).catch(function() { return { items: [], total_pages: 0 }; });
  },

  getStream: function(video) {
    return cherryFetch(video.url).then(function(html) {
      // Phase 1 (PRIMARY): quality map JS literal
      var qMap = {};
      var qRe = /'([0-9]+(?:p|k))'\s*:\s*\['(https?:\/\/[^']+)'/gi;
      var qm;
      while ((qm = qRe.exec(html)) !== null) {
        qMap[qm[1]] = qm[2];
      }
      if (Object.keys(qMap).length) {
        return { url: bestQualityUrl(qMap), quality: qMap };
      }

      // Phase 2 (FALLBACK): streamkey POST
      var skMatch = html.match(/data-streamkey="([^"]+)"/);
      if (skMatch) {
        var streamkey = skMatch[1];
        return cherryPost(
          'https://ru.spankbang.com/api/videos/stream',
          'id=' + streamkey + '&data=0'
        ).then(function(text) {
          var data;
          try { data = JSON.parse(text); } catch (e) { return extractStreams(html); }
          var q = {};
          Object.keys(data).forEach(function(k) {
            if (typeof data[k] === 'string' && data[k].indexOf('http') === 0) q[k] = data[k];
          });
          var best = bestQualityUrl(q);
          if (best) return { url: best, quality: q };
          return extractStreams(html);
        }).catch(function() { return extractStreams(html); });
      }

      // Phase 3: generic extractStreams
      return extractStreams(html);
    }).catch(function() { return { url: '', quality: {} }; });
  },

  getModels: function(page) {
    var p = page || 1;
    var url = p > 1 ? 'https://ru.spankbang.com/pornstars/' + p : 'https://ru.spankbang.com/pornstars';
    return cherryFetch(url).then(function(html) {
      var items = []; var seen = {};
      var blocks = html.split('data-testid="hottest-models"');
      for (var i = 1; i < blocks.length; i++) {
        var b = blocks[i];
        var hrefM = b.match(/href="(\/[a-z0-9]+\/pornstar\/[^"]+\/)"/i); if (!hrefM) continue;
        var u = 'https://ru.spankbang.com' + hrefM[1]; if (seen[u]) continue; seen[u] = 1;
        var nameM = b.match(/alt="([^"]+)"/);
        var name = nameM ? nameM[1] : decodeURIComponent(hrefM[1].split('/pornstar/')[1] || '').replace(/[+\/]/g,' ').trim();
        var thumbM = b.match(/data-src="(\/\/spankbang\.com\/pornstarimg\/[^"]+)"/i);
        items.push({ name: name, url: u, thumb: thumbM ? 'https:' + thumbM[1] : '' });
      }
      return items;
    }).catch(function() { return []; });
  },

  browseByModel: function(modelUrl, page) {
    var self = this; var p = page || 1;
    var url = p > 1 ? modelUrl + p + '/' : modelUrl;
    return cherryFetch(url).then(function(html) {
      return { items: self._parseCards(html), total_pages: self._parseTotalPages(html) };
    }).catch(function(){ return { items: [], total_pages: 0 }; });
  }
});


// ---- HQPorner ----
SOURCES.push({
  id: 'hqporner',
  name: 'HQPorner',
  host: 'hqporner.com',

  _parseCards: function(html) {
    var items = [];
    var seen = {};
    // Cards are in <section class="box feature"> blocks; skip first (site header)
    var raw = html.split('<section class="box feature"');
    for (var i = 2; i < raw.length; i++) {
      var block = raw[i];
      var hrefMatch = block.match(/href="((?:https?:\/\/hqporner\.com)?\/hdporn\/[^"]+)"/);
      if (!hrefMatch) continue;
      var videoUrl = hrefMatch[1].charAt(0) === '/'
        ? 'https://hqporner.com' + hrefMatch[1]
        : hrefMatch[1];

      var idMatch = videoUrl.match(/\/hdporn\/([^/]+?)(?:\.html)?(?:\/)?$/);
      var id = idMatch ? idMatch[1] : videoUrl;
      if (seen[id]) continue;
      seen[id] = true;

      // Thumbnail: in defaultImage(...) or first img
      var thumbMatch = block.match(/defaultImage\("(\/\/[^"]+_main\.jpg)"/) ||
                       block.match(/<img[^>]*src="([^"]+)"/);
      var rawThumb = thumbMatch ? (thumbMatch[1].charAt(0) === '/' ? 'https:' + thumbMatch[1] : thumbMatch[1]) : '';
      // CDN blocks direct hotlink access — route through proxy
      var thumb = rawThumb ? buildProxyUrl(rawThumb) : '';

      // Title: in <h3 class="meta-data-title"><a>TITLE</a></h3>
      var titleMatch = block.match(/<h3[^>]*meta-data-title[^>]*><a[^>]*>([^<]+)<\/a>/) ||
                       block.match(/<h3[^>]*><a[^>]*>([^<]+)<\/a>/);
      var slug = id.replace(/^\d+-/, '').replace(/_/g, ' ');
      var title = titleMatch ? stripTags(titleMatch[1]) : slug;

      // Duration: "12m 28s" format in <span class="icon fa-clock-o...">
      var durMatch = block.match(/fa-clock-o[^>]*>([^<]+)/) ||
                     block.match(/([\d]+:[\d]{2})/);
      var duration = durMatch ? parseDur(durMatch[1].trim()) : 0;

      items.push({
        id: 'hqp-' + id,
        source: 'hqporner',
        title: title,
        thumb: thumb,
        url: videoUrl,
        duration: duration,
        views: 0
      });
    }
    return items;
  },

  search: function(query, page) {
    // Canonical GET search: form is <form method="get" action="/"> → /?q={query}&p={N}
    // with a real paginator (?q=...&p=2, &p=3). The old /search/{slug}/ route soft-404s
    // (falls back to the "anal" category → wrong cards). 50 cards/page → _derivePages(50).
    var self = this;
    var p = page || 1;
    var url = 'https://hqporner.com/?q=' + encodeURIComponent(query) + '&p=' + p;
    return cherryFetch(url).then(function(html) {
      var items = self._parseCards(html);
      return { items: items, total_pages: _derivePages(items.length, p, 50) };
    }).catch(function() { return { items: [], total_pages: 0 }; });
  },

  cfg: { categories: _cats('4k-porn:4K porn,1080p-porn:1080p porn,60fps-porn:60 FPS porn,amateur:Amateur,anal-sex-hd:Anal,asian:Asian,babe:Babe,bdsm:BDSM,beach-porn:Beach,big-ass:Big ass,big-dick:Big dick,big-tits:Big tits,bisexual:Bisexual,blonde:Blonde,blowjob:Blowjob,bondage:Bondage,brunette:Brunette,casting:Casting,creampie:Creampie,cumshot:Cumshot,deepthroat:Deepthroat,ebony:Ebony,fetish:Fetish,fingering:Fingering,fisting:Fisting,gangbang:Gangbang,group-sex:Group sex,hairy-pussy:Hairy pussy,handjob:Handjob,hentai:Hentai,interracial:Interracial,japanese-girls-porn:Japanese,latina:Latina,lesbian:Lesbian,long-hair:Long hair,masturbation:Masturbation,mature:Mature,milf:MILF,old-and-young:Old and young,orgasm:Orgasm,orgy:Orgy,outdoor:Outdoor,pickup:Pickup,pov:POV,public:Public,pussy-licking:Pussy licking,redhead:Redhead,russian:Russian,porn-massage:Sex massage,sex-parties:Sex party,shaved-pussy:Shaved pussy,shemale:Shemale,small-tits:Small tits,squirt:Squirt,stockings:Stockings,tattooed:Tattooed,teen-porn:Teen porn,threesome:Threesome,vintage:Vintage'),
    // GLOBAL-feed sorts: per-category sort unsupported; sorts are base-path swaps.
    // 'top/week'/'top/month' are slash-bearing path bases → https://hqporner.com/top/week/{p}.
    sorts: _cats('hdporn:Свежее,top:По популярности,top/week:За неделю,top/month:За месяц'), catSorts: [] },

  browse: function(category, page, sort) {
    var self = this;
    var p = page || 1;
    // CATEGORY → /category/{slug}/{page} (no sort — site has no per-category sort).
    // NO category → GLOBAL feed base /{sort} (default top = По популярности); page appended as /{p} when p>1.
    var url;
    if (category) {
      url = _buildCatUrl('https://hqporner.com/category/{slug}/{page}', category, p, 1, true);
    } else {
      var base = 'https://hqporner.com/' + (sort || 'hdporn');
      url = p > 1 ? base + '/' + p : base;
    }
    return cherryFetch(url).then(function(html) {
      var items = self._parseCards(html);
      // Generous forward window; the cross-page dedup guard caps it cleanly at the real
      // end. (The old `/hdporn/N` page-number scrape matched the leading digits of video
      // SLUGS, e.g. /hdporn/82041-... → 82041, producing a huge bogus total_pages.)
      return { items: items, total_pages: _derivePages(items.length, p, 50) };
    }).catch(function() { return { items: [], total_pages: 0 }; });
  },

  // «Similar HD porn» box on the video page (no related before 2026-10-07).
  getRelated: function(video) {
    var self = this;
    // _parseCards skips its first block (the site header); the slice has none → a placeholder keeps the first similar card
    return _relatedSection(function (h) { return self._parseCards('<section class="box feature">' + h); }, /Similar HD porn/, /<h2 class="major"|<footer/)(video);
  },

  getStream: function(video) {
    return cherryFetch(video.url).then(function(html) {
      // HQPorner loads its player via AJAX: url: '/blocks/altplayer.php?i=//mydaddy.cc/video/ID/'
      var embedM = /url:\s*['"]\/blocks\/altplayer\.php\?i=\/\/mydaddy\.cc\/video\/([^'"\/]+)\//i.exec(html);
      if (embedM) {
        return cherryFetch('https://mydaddy.cc/video/' + embedM[1] + '/').then(function(embedHtml) {
          var clean = embedHtml.replace(/\\"/g, '"');
          // bigcdn.cc serves multi-quality: //sN.bigcdn.cc/pubs/HASH/HEIGHT.mp4
          // Hash may contain dots (e.g. "6a14af53d51110.31758800") — use [^/\s"']+ instead of hex
          var bigRe = /(?:https?:)?\/\/(s\d+\.bigcdn\.cc)\/pubs\/([^\/\s"']+)\/(\d{3,4})\.mp4/gi;
          var hashM = bigRe.exec(clean);
          if (hashM) {
            var cdnHost = hashM[1], hash = hashM[2];
            // Collect all heights present in the HTML to only offer existing qualities
            bigRe.lastIndex = 0;
            var seenHeights = {};
            var hm2;
            while ((hm2 = bigRe.exec(clean)) !== null) {
              if (hm2[2] === hash) seenHeights[hm2[3]] = true;
            }
            var heights = Object.keys(seenHeights).length ? Object.keys(seenHeights) : [hashM[3]];
            heights.sort(function(a, b) { return parseInt(a, 10) - parseInt(b, 10); });
            // Return RAW stream URLs — px() in playVideo is the single proxy-decision
            // point (browser → proxied via buildProxyUrl, Android → raw device-IP fetch).
            var quality = {};
            heights.forEach(function(h) {
              quality[h + 'p'] = 'https://' + cdnHost + '/pubs/' + hash + '/' + h + '.mp4';
            });
            var best = quality[heights[heights.length - 1] + 'p'];
            return { url: best, quality: quality };
          }
          var result = extractStreams(clean);
          return result.url ? result : { url: '', quality: {} };
        }).catch(function() { return { url: '', quality: {} }; });
      }
      return extractStreams(html);
    }).catch(function() { return { url: '', quality: {} }; });
  },

  getModels: function(page) {
    if ((page || 1) > 1) return Promise.resolve([]);   // /girls is a single page
    return cherryFetch('https://hqporner.com/girls').then(function(html) {
      var sec = html; var gi = html.indexOf('<span>Girls</span>');
      if (gi >= 0) sec = html.slice(gi, html.indexOf('</section>', gi));
      var items = []; var re = /<a href="(\/actress\/[^"]+)" class="sidebar-link[^"]*">([^<]+)<\/a>/g; var m;
      while ((m = re.exec(sec)) !== null) items.push({ name: stripTags(m[2]).trim(), url: 'https://hqporner.com' + m[1], thumb: '' });
      return items;
    }).catch(function() { return []; });
  },

  browseByModel: function(modelUrl, page) {
    var self = this; var p = page || 1;
    var url = p > 1 ? modelUrl + '/' + p : modelUrl;
    return cherryFetch(url).then(function(html) {
      var items = self._parseCards(html);
      return { items: items, total_pages: _derivePages(items.length, p, 50) };
    }).catch(function(){ return { items: [], total_pages: 0 }; });
  }
});

// ---- YouJizz ----
SOURCES.push({
  id: 'youjizz',
  name: 'YouJizz',
  cfg: { categories: _cats('amateur:Amateur,anal:Anal,asian:Asian,bbc:BBC,big-ass:Big Ass,big-tits:Big Tits,blonde:Blonde,blowjob:Blowjob,casting:Casting,compilation:Compilation,creampie:Creampie,daddy:Daddy,ebony:Ebony,gangbang:Gangbang,hentai:Hentai,homemade:Homemade,interracial:Interracial,japanese:Japanese,japanese-uncensored:Japanese Uncensored,japanese-wife:Japanese Wife,latina:Latina,massage:Massage,mature:Mature,milf:MILF,mind-control:Mind Control,pinay:Pinay,pov:POV,sister:Sister,sleeping:Sleeping,stepdaughter:Stepdaughter,stepmom:Stepmom,stepmom-and-son:Stepmom And Son,stepsister:Stepsister,superheroine:Superheroine,taboo:Taboo,teen:Teen,threesome:Threesome,ai-generated:AI Generated,czech-streets:Czech Streets,private-society:Private Society'),
    // GLOBAL-feed sorts: per-category sort unsupported; sort is a separate listing root /{sort}/{page}.html.
    sorts: _cats('most-popular:По популярности,trending:В тренде,top-rated:По рейтингу,top-rated-week:Топ за неделю,top-rated-month:Топ за месяц,highdefinition:Только HD,newest-clips:Свежее'), catSorts: [] },
  host: 'youjizz.com',

  _parseCards: function(html) {
    var items = [];
    var blocks = html.split('<div class="video-thumb"');

    for (var i = 1; i < blocks.length; i++) {
      var block = blocks[i];
      var hrefMatch = block.match(/href="(\/videos\/[^"]+\.html)"/);
      if (!hrefMatch) continue;
      var href = hrefMatch[1];
      var videoUrl = 'https://www.youjizz.com' + href;

      // ID: digits from /videos/{slug}-{id}.html
      var idMatch = href.match(/(\d+)\.html/);
      var id = idMatch ? idMatch[1] : String(i);

      var thumbMatch = block.match(/data-original="([^"?#]+\.jpe?g)/i) ||
                       block.match(/data-src="([^"?#]+\.jpe?g)/i) ||
                       block.match(/src="([^"?#]+\.jpe?g)/i);
      var thumb = thumbMatch ? thumbMatch[1] : '';
      // youjizz serves protocol-relative thumbs (//cdne-pics.youjizz.com/…); normalize to
      // https:// so cards render consistently (matches every other source's absolute URL).
      if (thumb.indexOf('//') === 0) thumb = 'https:' + thumb;

      var titleMatch = block.match(/<div[^>]*class="[^"]*title[^"]*"[^>]*>([\s\S]*?)<\/div>/);
      var title = titleMatch ? stripTags(titleMatch[1]) : '';
      if (!title) {
        var altTitle = block.match(/title="([^"]+)"/);
        title = altTitle ? altTitle[1] : '';
      }
      // Decode HTML entities (&amp; etc.) like other adapters before the URL fallback.
      if (title) title = _decodeHtml(title);
      if (!title) title = _titleFromUrl(videoUrl);

      // Duration: real markup is <span class="time"><i class="fa fa-clock-o"></i>&nbsp;11:23</span>
      // (NOT class="duration"). Capture the bare HH:MM / Nmin token after the icon+&nbsp;.
      var durMatch = block.match(/class="time"[^>]*>(?:\s*<[^>]+>)*\s*(?:&nbsp;)?\s*([\d:]+(?:\s*min)?)/i) ||
                     block.match(/<div[^>]*class="[^"]*duration[^"]*"[^>]*>([^<]+)/);
      var duration = durMatch ? parseDur(durMatch[1].trim()) : 0;

      // HD badge: real per-card marker <span class="i-hd" ...>HD</span>.
      // Confirmed via curl on youjizz.com. No resolution exposed → 'HD' only.
      var hd = /class="i-hd"/.test(block) ? 'HD' : '';

      // Views: real per-card marker <span class="format-views">236827</span>.
      var viewsMatch = block.match(/class="[^"]*format-views[^"]*"[^>]*>\s*([\d.,]+)/);
      var views = viewsMatch ? parseViews(viewsMatch[1]) : 0;

      // Hover-preview mp4 — the <a class="frame video"> carries data-clip="…-clip.mp4?…".
      // URL is protocol-relative (//cdne-mobile.youjizz.com/…); prefix https:.
      var pvM = block.match(/data-clip="([^"]+\.mp4[^"]*)"/i);
      var preview = pvM ? pvM[1].replace(/^\/\//, 'https://') : '';

      items.push({
        id: 'yj-' + id,
        source: 'youjizz',
        title: title,
        thumb: thumb,
        hd: hd,
        url: videoUrl,
        duration: duration,
        views: views,
        preview: preview || undefined
      });
    }
    return items;
  },

  search: function(query, page) {
    var self = this;
    var p = page || 1;
    var q = encodeURIComponent(query);
    // youjizz search route is /search/{q}-{page}.html (NOT /search/videos/… — that 404s → 0 results).
    var url = 'https://www.youjizz.com/search/' + q + '-' + p + '.html';
    // Status-tolerant: this search route can return a non-200 whose body still holds
    // result cards (datacenter IP saw a 404); cherryFetch would throw and drop them.
    return _fetchAny(url).then(function(html) {
      var items = self._parseCards(html);
      // Pagination: look for highest page link
      var pgNums = [];
      var pgRe = /\/search\/videos\/[^"]*-(\d+)\.html/g;
      var m;
      while ((m = pgRe.exec(html)) !== null) {
        var n = parseInt(m[1], 10);
        if (!isNaN(n)) pgNums.push(n);
      }
      // Prefer the real last-page link; fall back to batch fullness (~30/page).
      var total = pgNums.length ? Math.max.apply(null, pgNums) : _derivePages(items.length, p, 20);
      return { items: items, total_pages: total };
    }).catch(function() { return { items: [], total_pages: 0 }; });
  },

  browse: function(category, page, sort) {
    var self = this;
    var p = page || 1;
    if (category) {
      // CATEGORY → /categories/{slug}-{page}.html (1-based page baked into filename; no sort).
      var curl = _buildCatUrl('https://www.youjizz.com/categories/{slug}-{page}.html', category, p, 1, false);
      return cherryFetch(curl).then(function(html) {
        var items = self._parseCards(html);
        return { items: items, total_pages: _derivePages(items.length, p, 20) };
      }).catch(function() { return { items: [], total_pages: 0 }; });
    }
    // NO category → GLOBAL sorted feed /{sort}/{page}.html (1-based), default most-popular (По популярности).
    // (Replaces the old paginationless homepage browse, which also fixes its missing pagination.)
    var url = 'https://www.youjizz.com/' + (sort || 'most-popular') + '/' + p + '.html';
    return cherryFetch(url).then(function(html) {
      var items = self._parseCards(html);
      return { items: items, total_pages: _derivePages(items.length, p, 20) };
    }).catch(function() { return { items: [], total_pages: 0 }; });
  },

  getRelated: function(video) {
    var self = this;
    if (!video || !video.url) return Promise.resolve([]);
    return cherryFetch(video.url).then(function(html) {
      return self._parseCards(html).filter(function(v) {
        return v.url !== video.url;
      }).slice(0, 20);
    }).catch(function() { return []; });
  },

  getStream: function(video) {
    return cherryFetch(video.url).then(function(html) {
      var encMatch = html.match(/Encodings\s*=\s*(\[[\s\S]+?\]);/);
      if (!encMatch) return extractStreams(html);

      var encodings;
      try { encodings = JSON.parse(encMatch[1]); } catch (e) { return extractStreams(html); }

      if (!encodings || !encodings.length) return extractStreams(html);

      // Encodings carries BOTH progressive MP4 (cdne-mobile…-h264.mp4) and HLS
      // (abre-videos…/_hls/…/master.m3u8) entries under IDENTICAL quality labels
      // (240p…1080p). Taking them indiscriminately let the later HLS entries clobber
      // the MP4 ones in the quality map, so Lampa got handed an .m3u8 it can't play
      // inline → external-player picker. Prefer the directly-playable MP4 set; the
      // px() layer normalizes //protocol-relative and proxies it for inline playback.
      var quality = {};
      var firstUrl = '';

      function isHls(u) { return /\.m3u8(\?|$)/i.test(u) || /\/_hls\//i.test(u); }

      encodings.forEach(function(enc) {
        // Each entry: { filename: 'url', quality: '720', ... }
        var u = enc.filename || enc.url || enc.file || '';
        if (!u || isHls(u)) return;            // skip HLS — keep direct MP4 only
        // youjizz's cdne-mobile CDN paces each progressive MP4 to ~1.5× its own bitrate — still above it, so 1080p
        // plays without stalls, it only fills the start buffer slower. The Android ≤720p cap is gone (owner: always
        // the maximum quality; TV 2026-10-11: 1080p started in 4.4 s with no stalls, 720p in 13–14 s; their HLS
        // started in 10.5 s or never — kept off).
        var label = enc.quality ? enc.quality + 'p' : (enc.label || enc.format || 'mp4');
        if (!firstUrl) firstUrl = u;
        quality[label] = u;
      });

      // Fallback: if a video somehow exposes ONLY HLS, surface it rather than nothing.
      if (!firstUrl) {
        encodings.forEach(function(enc) {
          var u = enc.filename || enc.url || enc.file || '';
          if (!u) return;
          var label = enc.quality ? enc.quality + 'p' : (enc.label || enc.format || 'mp4');
          if (!firstUrl) firstUrl = u;
          quality[label] = u;
        });
      }

      return { url: firstUrl, quality: quality };
    }).catch(function() { return { url: '', quality: {} }; });
  }
});

// ---- 15. PornOne ----
SOURCES.push({
    id: 'pornone',
    name: 'PornOne',
    host: 'pornone.com',
    cfg: { categories: _cats('amateur:Amateur,anal:Anal,asian:Asian,ass:Ass,babes:Babes,bbc:Bbc,bbw:BBW,bdsm:Bdsm,big-boobs:Big Boobs,big-dick:Big Dick,blonde:Blonde,blowjob:Blowjob,brunette:Brunette,bukkake:Bukkake,busty:Busty,cougar:Cougar,creampie:Creampie,cuckold:Cuckold,cumshot:Cumshot,deepthroat:Deepthroat,ebony:Ebony,fetish:Fetish,gangbang:Gangbang,granny:Granny,hairy:Hairy,handjob:Handjob,hardcore:Hardcore,hentai:Hentai,homemade:Homemade,interracial:Interracial,japanese:Japanese,latin:Latin,lesbian:Lesbian,massage:Massage,mature:Mature,milf:MILF,mom:Mom,pawg:Pawg,petite:Petite,pov:POV,public:Public,redhead:Redhead,russian:Russian,squirting:Squirting,stepmom:Stepmom,teen:Teen,threesome:Threesome,toys:Toys,webcams:Webcams,young:Young'), sorts: _cats('newest:Свежее,views:По популярности,views/week:Популярное за неделю,views/month:Популярное за месяц,rating:По рейтингу') },

    search: function (query, page) {
        var p = page || 1;
        // The site's own search form: /search/?q={q}&page={p}. The former WP REST
        // (wp-json …?search=) now returns 0 posts and its ?s= fallback IGNORES the query
        // (same generic list for anything). Stand-verified: 100% title match (35 cards),
        // page 2 disjoint.
        var url = 'https://pornone.com/search/?q=' + encodeURIComponent(query) + '&page=' + p;
        return cherryFetch(url).then(function (html) {
            var items = _pornoneCards(html);
            // Page size differs by egress: 11 cards from the device IP, 35 via the proxy —
            // use the default floor (≥6 ⇒ more pages) so device-IP paging doesn't stop at p1.
            return { items: items, total_pages: _derivePages(items.length, p, 12) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    browse: function (category, page, sort) {
        var self = this;
        var p = page || 1;
        if (category) {
            // Category browses at ROOT /{slug}/{sort}/{page}/ (HTML); reuse _pornoneCards parser.
            // Sort is a path segment after the slug. Default = newest (Свежее) — matches the
            // site homepage's "New Porn Videos" ordering; /{slug}/newest/ curl-verified distinct.
            var s = sort || 'newest';
            var curl = _buildCatUrl('https://pornone.com/{slug}/' + s + '/{page}/', category, p, 1, true);
            return cherryFetch(curl).then(function (html) {
                var items = _pornoneCards(html);
                return { items: items, total_pages: _pornonePages(html, p, items.length) };
            }).catch(function () { return { items: [], total_pages: 0 }; });
        }
        // NO category → /newest/{p}/ : the paginating "New Porn Videos" feed (same order as
        // the site homepage, but it actually scrolls). The homepage / and /page/{p}/ DON'T
        // paginate (/page/2/ → 404), which previously capped the global feed at one page.
        // the feed honours the sort as its root path (/views/, /views/week/, /rating/ …) — it was always /newest/
        var url = 'https://pornone.com/' + (sort || 'newest') + '/' + p + '/';
        return cherryFetch(url).then(function (html) {
            var items = _pornoneCards(html);
            return { items: items, total_pages: _pornonePages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    getRelated: function (video) {
        if (!video || !video.url) return Promise.resolve([]);
        return cherryFetch(video.url).then(function (html) {
            // pornone files an upload with no usable title under /pornone-sex-video-{id}/ — its cards read «2 cl», «麻豆»,
            // «.... ...» and filled the «Похожие» block with nothing; they are left out of it
            return _pornoneCards(html).filter(function (v) {
                return v.url !== video.url && !/\/pornone-sex-video-\d+\//.test(v.url || '');
            }).slice(0, 20);
        }).catch(function () { return []; });
    },

    getStream: function (video) {
        return cherryFetch(video.url).then(function (html) {
            var clean = html.replace(/\\\//g, '/').replace(/\\"/g, '"');
            // The player's <source> tags carry the REAL stream:
            //   <source src="https://sNNNN.pornone.com/vid2/.../{id}_WxH_Nk.mp4?lang=en" res="720">
            // Anchor strictly on the pornone CDN host so we never pick up the
            // gallery.vcmdiawe.com livecam ad clips (the "short video that closes fast" bug).
            var srcRx = /<source\s+src="(https?:\/\/s\d+\.pornone\.com\/vid2\/[^"]+?\.mp4[^"]*)"[^>]*?(?:res|label)="(\d+)p?"/gi;
            // Return RAW stream URLs — px() in playVideo is the single proxy-decision
            // point (browser → proxied, Android → raw device-IP fetch so IP-bound
            // KVS tokens match the natively-fetched page).
            var quality = {};
            var best = '', bestRes = -1, sm;
            while ((sm = srcRx.exec(clean)) !== null) {
                var url = sm[1], res = parseInt(sm[2], 10) || 0;
                quality[res + 'p'] = url;
                if (res > bestRes) { bestRes = res; best = url; }
            }
            if (best) {
                return { url: best, quality: quality };
            }
            // Fallback: JSON-LD contentUrl (always the real pornone CDN, never the ad clip).
            var ld = clean.match(/"contentUrl"\s*:\s*"(https?:\/\/s\d+\.pornone\.com\/vid2\/[^"]+?\.mp4[^"]*)"/i) ||
                     clean.match(/(https?:\/\/s\d+\.pornone\.com\/vid2\/[^"'\s]+?\.mp4[^"'\s]*)/i);
            if (ld) return { url: ld[1], quality: {} };
            return { url: '', quality: {} };
        }).catch(function () { return { url: '', quality: {} }; });
    }
});

function _pornoneCards(html) {
    var items = [];
    // Real video cards are <a class="…videocard…"> anchors whose href is the canonical
    // video URL  https://pornone.com/{cat}/{title-slug}/{id}/[?rr=NNN]  (34–35 per page).
    // Anchor ON the videocard class — this skips nav/lang/pagination links AND the
    // viewsIcon stat elements that the old slug-windowing parser turned into junk cards.
    var cardRx = /<a\s+href="(https?:\/\/pornone\.com\/[^"]*?\/(\d{4,})\/[^"]*)"[^>]*class="[^"]*videocard[^"]*"/gi;
    var seen = {};
    var m;
    while ((m = cardRx.exec(html)) !== null) {
        var videoUrl = m[1].replace(/[?&]rr=\d+/, '');   // strip the rotation tracker param
        var id = m[2];
        if (!id || seen[id]) continue;
        seen[id] = true;

        // Card body runs to the closing </a>; cap the lookahead so cards can't bleed.
        var end = html.indexOf('</a>', m.index);
        var chunk = html.slice(m.index, end === -1 ? m.index + 2500 : end + 4);

        // Thumb: poster .jpg lives in data-src (lazy) or a populated src; either way it
        // sits under /t/.../{b|d}NNN.jpg — match the FILE, not the data-path directory.
        // data-path + first data-thumbs frame is the final fallback.
        var thumb = _attr(chunk, /(?:data-src|src)="(https?:\/\/th-eu4\.pornone\.com\/t\/[^"]+\.jpe?g)"/i);
        if (!thumb) {
            var base = _attr(chunk, /data-path="(https?:\/\/th-eu4\.pornone\.com\/[^"]+?)"/i);
            var frame = _attr(chunk, /data-thumbs="\[(\d+)/);
            if (base && frame) thumb = base + 'b' + frame + '.jpg';
        }

        var title = _decodeHtml(
            _attr(chunk, /<div[^>]*class="[^"]*videotitle[^"]*"[^>]*>([^<]+)<\/div>/i) ||
            _attr(chunk, /th-eu4\.pornone\.com\/[^"]+"\s+alt="([^"]{6,})"/i)
        );
        if (!title) title = _titleFromUrl(videoUrl);

        // Duration sits in the .durlabel span as MM:SS (HD svg precedes the digits).
        var duration = parseDur(_attr(chunk, /class="[^"]*durlabel[^"]*"[\s\S]*?(\d{1,2}:\d{2}(?::\d{2})?)/i));
        // Views follow the <i class="…viewsIcon"></i> marker.
        var views    = parseViews(_attr(chunk, /viewsIcon[^>]*><\/i>\s*([\d.,KkMm]+)/));

        items.push({ id: id, source: 'pornone', title: title, thumb: thumb, url: videoUrl, duration: duration, views: views });
    }
    return items;
}

function _pornonePages(html, page, itemsLen) {
    // WP pagination uses ?paged=N (search) or /page/N/ (browse)
    var m = /paged=(\d+)["'][^>]*(?:last|>>)/i.exec(html) ||
            /\/page\/(\d+)\/["'][^>]*(?:last|>>)/i.exec(html);
    return m ? (parseInt(m[1], 10) || _derivePages(itemsLen, page, 20)) : _derivePages(itemsLen, page, 20);
}

// ---- 1. Porntrex ----
SOURCES.push({
    id: 'porntrex',
    name: 'Porntrex',
    host: 'porntrex.com',
    cfg: { categories: _cats('milf:Milf,teen:Teen,mature:Mature,amateur:Amateur,anal:Anal,big-tits:Big Tits,big-ass:Big Ass,blowjob:Blowjob,lesbian:Lesbian,hardcore:Hardcore,pov:POV,blonde:Blonde,brunette:Brunette,busty:Busty,hairy:Hairy,handjob:Handjob,cumshots:Cumshots,doggystyle:Doggystyle,small-tits:Small tits,petite:Petite,fetish:Fetish,bondage:Bondage,college:College,russian:Russian,hentai:Hentai,asian:Asian,japanese:Japanese,indian:Indian,latina:Latina,ebony:Ebony,black:Black,interracial:Interracial,german:German,czech:Czech,arab:Arab,homemade:Homemade,solo:Solo,masturbation:Masturbation,toys:Toys,creampie:Creampie,deepthroat:Deepthroat,gangbang:Gangbang,threesome:Threesome,orgy:Orgy,public:Public,outdoor:Outdoor,massage:Massage,casting:Casting,compilation:Compilation,squirt:Squirt,fisting:Fisting,footjob:Footjob,cuckold:Cuckold,gloryhole:Gloryhole,bukkake:Bukkake,pussy-licking:Pussy licking,ass-licking:Ass licking,double-penetration:Double Penetration (DP),red-head:Red Head,school-girl:School Girl,bbw:BBW,skinny:Skinny,lingerie:Lingerie,uniform:Uniform,office:Office,old-and-young:Old and Young,riding:Riding,fingering:Fingering,strap-on:Strap-on,celebrities:Celebrities,virtual-reality:Virtual Reality (VR)'), sorts: _cats('most-popular:По популярности,most-popular/weekly:Популярное за неделю,most-popular/monthly:Популярное за месяц,top-rated:По рейтингу,longest:Длинные,most-commented:По комментариям') },

    search: function (query, page) {
        var p = page || 1;
        // Path pagination — the site ignores ?s=…&page=N (page2 = page1). /search/{q}/{p}/.
        var url = 'https://www.porntrex.com/search/' + encodeURIComponent(query) + (p > 1 ? '/' + p + '/' : '/');
        return cherryFetch(url).then(function (html) {
            var items = _porntrexCards(html);
            return { items: items, total_pages: _porntrexPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    browse: function (category, page, sort) {
        var p = page || 1;
        // Sort is a path segment AFTER the slug, before page: /categories/{slug}/{sort}/{page}/
        // Default sort = most-popular (По популярности).
        var s = sort || 'most-popular';
        var url = category
            ? _buildCatUrl('https://www.porntrex.com/categories/{slug}/' + s + '/{page}/', category, p, 1, true)
            // a chosen sort is the feed's root path (/most-popular/weekly/, /top-rated/, /longest/ …); was always latest
            : 'https://www.porntrex.com/' + (sort ? sort : 'latest-updates') + '/' + (p > 1 ? p + '/' : '');
        return cherryFetch(url).then(function (html) {
            var items = _porntrexCards(html);
            return { items: items, total_pages: _porntrexPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    getRelated: _relatedFrom(_porntrexCards),

    // Models: /models/ index — cards <a href="/models/{slug}/" title="…"> with an
    // <img class="thumb" data-src="//ptx.cdntrex.com/contents/models/…"> avatar.
    // Grid paginates via AJAX (not URL-addressable) but a single fetch exposes the
    // full roster, so `page` is ignored. Exclude letter-nav /models/{letter}/.
    // Per-model /models/{slug}/{N}/ renders listing cards (reuse _porntrexCards).
    getModels: function () {
        return cherryFetch('https://www.porntrex.com/models/').then(function (html) {
            return _parseModelIndex(html, {
                hrefRx: /href="(https?:\/\/(?:www\.)?porntrex\.com\/models\/[a-z0-9][a-z0-9-]+\/)"/g,
                exclude: function (u) { return /\/models\/[a-z0-9]\/$/i.test(u); },
                nameRx: [/title="([^"]+)"/, /alt="([^"]+)"/, /class="info"[^>]*>([^<]+)</],
                thumbRx: [/(?:data-original|data-src|src)="((?:https?:)?\/\/[^"]+\/contents\/models\/[^"?#]+\.jpe?g)/i, /(?:data-original|data-src|src)="((?:https?:)?\/\/[^"?#]+\.jpe?g)/i]
            });
        }).catch(function () { return []; });
    },

    browseByModel: function (modelUrl, page) {
        var p = page || 1;
        var u = modelUrl.replace(/\/+$/, '');
        var url = p > 1 ? u + '/' + p + '/' : u + '/';
        return cherryFetch(url).then(function (html) {
            var items = _porntrexCards(html);
            return { items: items, total_pages: _porntrexPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    getStream: function (video) {
        return cherryFetch(video.url).then(function (html) {
            // KVS get_file — collect all MP4 URLs. Capture the FULL absolute URL
            // (scheme+host) when present so a CDN host (e.g. *.cdntrex.com) is NOT
            // dropped; only fall back to the page host for host-relative matches.
            var kvsRx = /((?:https?:)?\/\/[^\s"'<>]+\/)?get_file\/[^\s"'<>]+\.mp4[^\s"'<>]*/g;
            var found = [];
            var m;
            while ((m = kvsRx.exec(html)) !== null) {
                var candidate = m[0].replace(/['">\s]+$/, '');
                // Reconstruct absolute URL only if the match lacks scheme/host.
                // Keep the captured host (e.g. *.cdntrex.com); normalize protocol-relative.
                var full = /^\/\//.test(candidate)
                    ? 'https:' + candidate
                    : (/^https?:\/\//i.test(candidate)
                        ? candidate
                        : 'https://www.porntrex.com/' + candidate.replace(/^\//, ''));
                if (found.indexOf(full) === -1) found.push(full);
            }
            if (found.length) {
                // Return RAW stream URLs — px() in playVideo is the single proxy-decision
                // point (browser → proxied, Android → raw device-IP so IP-bound KVS
                // get_file tokens match the natively-fetched page).
                var r1 = _kvsPickBest(found);
                return { url: r1.url, quality: r1.quality };
            }

            // Fallback: JS variable assignment
            var varRx = /(video_url|video_alt_url)\s*[=:]\s*['"]([^'"]+)['"]/g;
            var varUrls = [];
            while ((m = varRx.exec(html)) !== null) {
                if (varUrls.indexOf(m[2]) === -1) varUrls.push(m[2]);
            }
            if (varUrls.length) {
                var r2 = _kvsPickBest(varUrls);
                return { url: r2.url, quality: r2.quality };
            }

            return extractStreams(html);
        }).catch(function () { return { url: '', quality: {} }; });
    }
});

function _porntrexCards(html) {
    var items = [];
    var hrefRx = /href="(https?:\/\/www\.porntrex\.com\/video\/[^"]+)"/g;
    var seen = {};
    var m;
    while ((m = hrefRx.exec(html)) !== null) {
        var videoUrl = m[1];
        var idMatch = /\/video\/(\d+)\//.exec(videoUrl);
        var id = idMatch ? idMatch[1] : videoUrl;
        if (seen[id]) continue;
        seen[id] = true;

        // Forward-only chunk. Window 2600: the screenshots-list rotator (~10 <li>)
        // sits between the href and the <div class="durations">/<div class="viewsthumb">
        // meta — the old 800 cap clipped both, so cards lost duration/views overlay.
        var chunk = html.slice(m.index, m.index + 2600);

        // PornTrex uses data-src="//ptx.cdntrex.com/...jpg?v=3" — strip query string, force https:
        // http://ptx.cdntrex.com redirects to porntrex.com homepage; TV browsers resolve // as http://
        var thumb = _attr(chunk, /(?:data-original|data-src|src)="([^"?#]+\.jpe?g)/i) ||
                    _attr(chunk, /(?:data-original|data-src|src)="([^"?#]+\.(?:webp|png))/i);
        if (thumb && thumb.charAt(0) === '/' && thumb.charAt(1) === '/') thumb = 'https:' + thumb;

        // The real title lives in the thumbnail's <img alt="…"> (the <a> has no title=). A
        // generic title="Add to Favourites" sits later in the chunk on the favourite button —
        // so the old `title="…"`-first order grabbed "Add to Favourites" for every card. Prefer
        // the img alt; fall back to title= only if it's not the favourites-button text.
        var title = _decodeHtml(
            _attr(chunk, /<img[^>]+\balt="([^"]+)"/) ||
            _attr(chunk, /<span[^>]*class="[^"]*title[^"]*"[^>]*>([^<]+)<\/span>/) ||
            _attr(chunk, /title="(?!Add to [Ff]av)([^"]+)"/)
        );
        if (!title) title = _titleFromUrl(videoUrl);

        // KVS markup: <div class="durations"><i .../> 10:11</div> (icon <i> precedes
        // the value → skip leading tags) and <div class="viewsthumb">1 views</div>.
        var duration = parseDur(
            _attr(chunk, /class="durations"[^>]*>(?:\s*<[^>]+>)*\s*([^<]+)</) ||
            _attr(chunk, /class="[^"]*(?:duration|time)[^"]*"[^>]*>(?:\s*<[^>]+>)*\s*([^<]+)</)
        );

        var views = parseViews(
            _attr(chunk, /class="viewsthumb"[^>]*>\s*([^<]+)</) ||
            _attr(chunk, /class="[^"]*views?[^"]*"[^>]*>\s*([^<]+)</)
        );

        if (title || thumb) {
            items.push({ id: id, source: 'porntrex', title: title, thumb: thumb, url: videoUrl, duration: duration, views: views });
        }
    }
    return items;
}

function _porntrexPages(html, page, itemsLen) {
    var m = /last_page=(\d+)|\/page=(\d+)"[^>]*>[^<]*>>/i.exec(html) ||
            /page=(\d+)"[^>]*(?:last|next|>>)/i.exec(html);
    if (m) return parseInt(m[1] || m[2], 10) || _derivePages(itemsLen, page, 24);
    // Regex miss: derive from batch fullness (~24 cards/page) instead of a hardcoded cap.
    return _derivePages(itemsLen, page, 24);
}

  // «Похожие» helper: build a getRelated(video) from an adapter's EXISTING
  // standalone card parser. Almost every site renders a "Related videos" block
  // on the video page using the same card markup as its listing, so running the
  // listing parser on the video-page HTML yields the site's own recommendations.
  // Drops the current video (by url) and caps at 20. Reuses the SAME page fetch
  // getStream uses but never touches stream extraction; degrades to [] on error.
  // Related cards from ONE section of the video page — the site's own «Похожие» block — so the
  // header/sidebar lists (new, popular, «смотрите также») never leak in. tizam's whole-page
  // parse returned 65% of the channel's main feed as «Похожие»; hqporner/ebun had no related at
  // all (stand 2026-10-07). markerRx = section start; it ends at endRx (or 60 KB). No section →
  // [] so the grid falls back to its title-keyword search instead of showing an unrelated list.
  function _relatedSection(parser, markerRx, endRx) {
    return function (video) {
      if (!video || !video.url) return Promise.resolve([]);
      return cherryFetch(video.url).then(function (html) {
        var m = markerRx.exec(html);
        if (!m) return [];
        var rest = html.slice(m.index + m[0].length);
        var e = endRx ? rest.search(endRx) : -1;
        return parser(e > 0 ? rest.slice(0, e) : rest.slice(0, 60000))
          .filter(function (v) { return v.url !== video.url; }).slice(0, 30);
      }).catch(function () { return []; });
    };
  }

  // The site's own related block when the page marks it (KVS id="list_videos_related_videos", «Related videos»,
  // «Рекомендуем это порно», id="related_videos"), else the whole page. Whole-page parsing put static «new / top of
  // the week» rails ABOVE the real block first: hellporno 5, porno666 3, jopaonline 5, huyamba 4 unrelated cards
  // (related audit 2026-10-11). A block that parses empty falls back to the whole page.
  var _RELATED_BLOCK = [/id="list_videos_related_videos"/, /<h[23][^>]*>\s*Related videos\s*<\/h[23]>/i, /Рекомендуем это порно/, /id="related_videos"/,
    /id="custom_list_videos_custom_related_videos"/];   // ok.xxx / pornhat skin
  function _relatedParse(parser, html) {
    for (var i = 0; i < _RELATED_BLOCK.length; i++) {
      var m = _RELATED_BLOCK[i].exec(html);
      if (!m) continue;
      var rest = html.slice(m.index + m[0].length);
      var e = rest.search(/id="list_videos_(?!related_videos)|<h3>\s*You may also like|class="footer|<footer/);
      var items = parser(e > 0 ? rest.slice(0, e) : rest.slice(0, 60000));
      if (items.length) return items;
    }
    return parser(html);
  }

  function _relatedFrom(parser) {
    return function (video) {
      if (!video || !video.url) return Promise.resolve([]);
      return cherryFetch(video.url).then(function (html) {
        return _relatedParse(parser, html).filter(function (v) {
          return v.url !== video.url;
        }).slice(0, 20);
      }).catch(function () { return []; });
    };
  }

  // ============================================================
  // KVS ENGINE — generic browse/search/card-parse for KVS sites
  // ============================================================

  // Prefer a real last-page number from the markup; when none is found, derive from
  // batch fullness (KVS grids serve ~24-30 cards/page) instead of a constant cap.
  function _kvsPages(html, pagesRxOrFn, page, itemsLen) {
    var fallback = _derivePages(itemsLen || 0, page || 1, 20);
    if (typeof pagesRxOrFn === 'function') {
      return pagesRxOrFn(html, page) || fallback;
    }
    if (pagesRxOrFn instanceof RegExp) {
      var m = pagesRxOrFn.exec(html);
      if (m) return parseInt(m[1], 10) || fallback;
      return fallback;
    }
    return fallback;
  }

  function _kvsParseCards(html, cfg) {
    if (cfg.parseCards) {
      return cfg.parseCards(html);
    }
    if (!cfg.hrefRxSrc) return [];

    var clean = cfg.stripBase64 ? html.replace(/\bsrc="data:[^"]+"/g, 'src=""') : html;
    // Optional per-site pre-slice: drop everything before the real listing container
    // so header/menu dropdowns (identical on every page) aren't harvested as cards.
    if (cfg.listScopeRx) {
      var scopeM = cfg.listScopeRx.exec(clean);
      if (scopeM) clean = clean.slice(scopeM.index);
    }
    var before = (cfg.chunkWindow && cfg.chunkWindow.before) || 0;
    var after  = (cfg.chunkWindow && cfg.chunkWindow.after !== undefined) ? cfg.chunkWindow.after : 800;

    var hrefRx = new RegExp(cfg.hrefRxSrc, 'g');
    var seen   = {};
    var items  = [];
    var m;

    while ((m = hrefRx.exec(clean)) !== null) {
      var rawUrl   = m[1];
      var videoUrl = cfg.normalizeUrl ? cfg.normalizeUrl(rawUrl, m) : rawUrl;
      var id       = cfg.idFromUrl(videoUrl, m);

      if (!id || seen[id]) continue;
      seen[id] = true;

      var chunk = clean.slice(Math.max(0, m.index - before), m.index + after);

      var thumb = '';
      var thumbRxList = cfg.thumbRx || [];
      for (var ti = 0; ti < thumbRxList.length; ti++) {
        thumb = _attr(chunk, thumbRxList[ti]);
        if (thumb) break;
      }
      if (!thumb && cfg.thumbFallback) {
        thumb = cfg.thumbFallback(id);
      }

      var titleRaw = '';
      var titleRxList = cfg.titleRx || [];
      for (var ri = 0; ri < titleRxList.length; ri++) {
        titleRaw = _attr(chunk, titleRxList[ri]);
        if (titleRaw) break;
      }
      var title = _decodeHtml(titleRaw);
      // The visible caption may be cut («…stranded coed...»); the img alt / link title often carries it whole. A caption
      // that runs into the chunk's end was cut by the window itself (xozilla's related cards: long onclick/vthumb markup
      // pushed <strong class="title"> past +1000 → «Potro De Bi», «Am»).
      var atEdge = titleRaw && chunk.lastIndexOf(titleRaw) + titleRaw.length >= chunk.length;
      if (atEdge) title += '…';
      if (/(\.\.\.|…)\s*$/.test(title)) {
        var whole = _decodeHtml(_attr(chunk, /\balt="([^"]+)"/) || _attr(chunk, /<a[^>]+\btitle="([^"]+)"/) || '');
        var cut = _normText(title.replace(/(\.\.\.|…)\s*$/, ''));
        if (whole.length > title.length && cut && _normText(whole).indexOf(cut) === 0) title = whole;
      }
      if (!title) title = _titleFromUrl(videoUrl);

      // Prefer the schema.org itemprop="duration" content="PT…S" attr (precise, locale-
      // free) over the visible text — some KVS skins render the text localized
      // (e.g. pornobolt "13 мин", which parseDur can't read). Fall back to the
      // class="duration|time" text for skins that omit the itemprop.
      // A per-site cfg.durationRx / cfg.viewsRx wins (skins without duration/views classes,
      // e.g. huyamba's <div class="box">1:41:31</div> + icon-eye <span>92K</span>).
      var durStr   = (cfg.durationRx && _attr(chunk, cfg.durationRx)) ||
                     _attr(chunk, /itemprop="duration"[^>]*content="([^"]+)"/i) ||
                     _attr(chunk, /class="[^"]*(?:duration|time)[^"]*"[^>]*>([^<]+)</);
      var duration = parseDur(durStr);

      var viewsStr = (cfg.viewsRx && _attr(chunk, cfg.viewsRx)) ||
                     _attr(chunk, /class="[^"]*views?[^"]*"[^>]*>([^<]+)</);
      var views    = parseViews(viewsStr);

      // HD/4K badge — KVS listing cards expose a per-card quality marker.
      var hd = '';
      if (/2160|\b4k\b/i.test(chunk)) hd = '4K';
      else if (/class="[^"]*\bhd\b[^"]*"|>\s*HD\s*<|is_hd|hd-(?:button|mark)/i.test(chunk)) hd = 'HD';

      // Hover-preview mp4 — KVS cards expose it via one of several per-site attrs.
      // A per-site cfg.previewRx wins; otherwise probe the known KVS variants in
      // order: data-preview, vthumb, data-trailer, data-video, then an inline
      // <video class="...trailer..." src="…mp4">. Absolute URL guaranteed by source
      // markup (all confirmed full https:// in the verification curls).
      var preview = '';
      if (cfg.previewRx) {
        preview = _attr(chunk, cfg.previewRx);
      }
      if (!preview) preview = _attr(chunk, /data-preview="([^"]+\.mp4[^"]*)"/i);
      if (!preview) preview = _attr(chunk, /\bvthumb="([^"]+\.mp4[^"]*)"/i);
      if (!preview) preview = _attr(chunk, /data-trailer="([^"]+\.mp4[^"]*)"/i);
      if (!preview) preview = _attr(chunk, /data-video="([^"]+\.mp4[^"]*)"/i);
      // Inline <video> trailer: attribute order varies (class before OR after src,
      // e.g. hellporno emits src= then class="trailer_video"), so match the trailer
      // mp4 URL directly — these are always named "…_trailer[_360p].mp4".
      if (!preview) preview = _attr(chunk, /src="([^"]+_trailer[^"]*\.mp4[^"]*)"/i);
      if (!preview) preview = _attr(chunk, /<video[^>]*class="[^"]*trailer[^"]*"[^>]*src="([^"]+\.mp4[^"]*)"/i);

      if (title || thumb) {
        items.push({ id: id, source: cfg.id, title: title, thumb: thumb,
                     url: videoUrl, duration: duration, views: views, hd: hd || undefined,
                     preview: preview || undefined });
      }
    }

    return cfg.collapse ? cfg.collapse(items) : items;   // a site's own repost spam (analdin auto-clips)
  }

  // Build a category-browse URL from a {slug}/{page} template + flags.
  // pageBase: page number for page 1 (0 or 1). page1Omit: drop the page segment on page 1.
  // Handles all site formats: /categories/{slug}/{page}/, root /{slug}/{page}/,
  // no-trailing-slash, 0-based pages, page-in-filename ({slug}-{page}.html), query (&page={page}).
  function _buildCatUrl(fmt, slug, page, pageBase, page1Omit) {
    var p = page || 1;
    var out;
    if (page1Omit && p === 1) {
      out = fmt.replace(/[-/]?\{page\}/, '');     // drop "-{page}" or "/{page}" on page 1
    } else {
      var n = (pageBase === 0) ? (p - 1) : p;
      out = fmt.replace(/\{page\}/, n);
    }
    out = out.replace(/\{slug\}/, slug);
    out = out.replace(/([^:])\/\/+/g, '$1/');     // collapse double slashes (keep scheme ://)
    return out;
  }

  // Compact category list: "slug:Label,slug:Label" → [{id,label}]. Label may contain spaces.
  function _cats(s) {
    return s.split(',').map(function (pair) {
      var i = pair.indexOf(':');
      return { id: pair.slice(0, i), label: pair.slice(i + 1) };
    });
  }

  // KVS global feeds: /latest-updates/ IGNORES ?sort_by= (xozilla, analdin, pornve, familyporn, ebun — every sort gave the
  // same newest list, TV audit 2026-10-11). The sorted global lists are /top-rated/ (rating*) and /most-popular/ (views,
  // duration, comments) WITH an explicit ?sort_by= — bare /most-popular/ is a weekly/monthly list (ebun's: id order).
  // roots: a skin that renamed the sorted feeds (fpo.xxx: /top-2/, /popular-2/ — its /top-rated/ /most-popular/ are 404)
  function _kvsSortedFeedUrl(origin, s, p, sp, roots) {
    var r = roots || { rating: '/top-rated/', other: '/most-popular/' };
    return origin + (/^rating/.test(s) ? r.rating : r.other) + (p > 1 ? p + '/' : '') + '?' + (sp || 'sort_by') + '=' + s;
  }

  function _kvsEngine(cfg) {
    if (cfg.id && !/^[a-z0-9_-]+$/i.test(cfg.id)) {
      throw new Error('Cherry _kvsEngine: cfg.id must be alphanumeric/hyphen/underscore, got: ' + cfg.id);
    }
    return {
      id:   cfg.id,
      name: cfg.name,
      host: cfg.host,
      disabled: !!cfg.disabled,   // dead site: hidden from tiles/fan-out, still resolvable
      // Expose categories/sorts so the right-edge action menu (openActionsMenu) shows them.
      cfg: { categories: cfg.categories || [], sorts: cfg.sorts || [] },

      search: function(query, page) {
        // cfg.searchUrls: a site whose own search is dead answers through several listings (analdin: its model and
        // tag pages), merged in order, one card per video; a listing that fails (a 404 model) just adds nothing.
        if (cfg.searchUrls) {
          return Promise.all(cfg.searchUrls(query, page).map(function (u) {
            return cherryFetch(u).then(function (html) { return _kvsParseCards(html, cfg); }, function () { return []; });
          })).then(function (lists) {
            var seen = {}, items = [];
            lists.forEach(function (l) { l.forEach(function (v) { if (!seen[v.id]) { seen[v.id] = 1; items.push(v); } }); });
            return { items: items, total_pages: _derivePages(items.length, page, 20) };
          });
        }
        return cherryFetch(cfg.searchUrl(query, page)).then(function(html) {
          var items = _kvsParseCards(html, cfg);
          var total = typeof cfg.searchTotalPages === 'number'
            ? cfg.searchTotalPages
            : _kvsPages(html, cfg.pagesRx, page, items.length);
          return { items: items, total_pages: total };
        }).catch(function() { return { items: [], total_pages: 0 }; });
      },

      browse: function(category, page, sort) {
        var p = page || 1;
        // Default to the first configured sort (Популярное) when the user hasn't
        // chosen one. Verified: KVS accepts ?sort_by= on BOTH category and default
        // pages (xozilla/analdin return cards either way).
        var s  = sort || (cfg.sorts && cfg.sorts[0] && cfg.sorts[0].id) || '';
        var sp = cfg.sortParam || 'sort_by';
        var url;
        if (cfg.sortMode === 'path' && category && cfg.categoryFmt) {
          // PATH sort (crocotube/ebun): /categories/{slug}/{sort}/{page}/ — sort segment
          // injected after the slug, before the page. categoryFmt MUST carry {slug}/{page}.
          // The «Свежее» default (globalLatestSort) is NOT a valid category sort segment —
          // a category's bare /categories/{slug}/{page}/ IS its latest order — so omit it.
          if (cfg.catSortQuery) {
            // Category pages that reject the /{sort}/ segment but honour ?sort_by= with the KVS
            // vocabulary (porno666): map the root-path sort id → sort_by value.
            url = _buildCatUrl(cfg.categoryFmt, category, p, cfg.catPageBase || 1, cfg.catPage1Omit !== false);
            var qsv = cfg.catSortQuery[s];
            if (qsv) url += (url.indexOf('?') >= 0 ? '&' : '?') + sp + '=' + qsv;
          } else {
            var fmt = (s && s !== cfg.globalLatestSort)
              ? cfg.categoryFmt.replace('{slug}', '{slug}/' + s)
              : cfg.categoryFmt;
            url = _buildCatUrl(fmt, category, p, cfg.catPageBase || 1, cfg.catPage1Omit !== false);
          }
        } else if (category && cfg.categoryFmt) {
          url = _buildCatUrl(cfg.categoryFmt, category, p, cfg.catPageBase || 1, cfg.catPage1Omit !== false);
          // Append sort unless the URL already carries that param (avoids ?sort=mv dupes).
          if (s && url.indexOf(sp + '=') === -1) {
            url += (url.indexOf('?') >= 0 ? '&' : '?') + sp + '=' + s;
          }
        } else if (cfg.sortedFeed && s && s !== 'post_date') {
          // NO category, sorted (xozilla/analdin): the /latest-updates/ feed IGNORES ?sort_by= — every sort
          // returned the same newest list (TV audit 2026-10-11). The sorted global lists live at /top-rated/
          // (rating*) and /most-popular/ (views, duration, comments) with the same ?sort_by=.
          url = _kvsSortedFeedUrl(cfg.browseUrl(1).replace(/^(https?:\/\/[^/]+).*/, '$1'), s, p, sp, cfg.sortedFeedRoots);
        } else if (cfg.sortMode === 'path') {
          // PATH sort, NO category (crocotube/ebun GLOBAL feed): the sort is a root
          // path segment /{sort}/{page}/, NOT a query param. The «Свежее» default
          // (cfg.globalLatestSort) is the bare latest feed → use browseUrl(p) as-is;
          // any other sort builds https://host/{sort}/{page}/ (e.g. /most-popular/{p}/).
          if (!s || s === cfg.globalLatestSort) {
            url = cfg.browseUrl(p);
          } else {
            var origin = cfg.browseUrl(1).replace(/^(https?:\/\/[^/]+).*/, '$1');
            url = p > 1 ? origin + '/' + s + '/' + p + '/' : origin + '/' + s + '/';
          }
        } else {
          url = cfg.browseUrl(p);
          if (s && url.indexOf(sp + '=') === -1) {
            url += (url.indexOf('?') >= 0 ? '&' : '?') + sp + '=' + s;
          }
        }
        return cherryFetch(url).then(function(html) {
          var items = _kvsParseCards(html, cfg);
          return {
            items:       items,
            total_pages: _kvsPages(html, cfg.pagesRx, p, items.length)
          };
        }).catch(function() { return { items: [], total_pages: 0 }; });
      },

      // «Похожие»: reuse this engine's own card parser on the video-page HTML.
      // KVS video pages render a "Related videos" block in the SAME card markup
      // as the listing, so the existing parser picks them up. Drop the current
      // video (by url) and cap at 20. Never touches stream extraction.
      getRelated: function (video) {
        // cfg.pageUrl (optional) maps a stored card URL to the live mirror (huyamba: a favorite
        // saved on a dead mirror host still gets its «Похожие»).
        var url = video && video.url && (cfg.pageUrl ? cfg.pageUrl(video.url) : video.url);
        if (!url) return Promise.resolve([]);
        return cherryFetch(url).then(function (html) {
          var items = _relatedParse(function (h) { return _kvsParseCards(h, cfg); }, html);   // the related block, not the page
          return items.filter(function (v) { return v.url !== video.url && v.url !== url; }).slice(0, 20);
        }).catch(function () { return []; });
      },

      // «Модели» — model INDEX scrape (only when the cfg declares one). Returns
      // [{name,url,thumb}] for the models_index grid. Reuses _parseModelIndex.
      getModels: cfg.modelIndex ? function (page) {
        return cherryFetch(cfg.modelIndex.url(page || 1)).then(function (html) {
          return _parseModelIndex(html, cfg.modelIndex);
        }).catch(function () { return []; });
      } : undefined,

      // browseByModel — a model's videos, reusing THIS engine's card parser
      // (KVS model pages render listing-identical cards). Never touches getStream.
      browseByModel: cfg.modelIndex ? function (modelUrl, page) {
        var p = page || 1;
        // Trailing slash is REQUIRED: KVS model pages are canonical at /models/{slug}/{n}/ —
        // the slash-less /models/{slug}/{n} 404s (verified xozilla/analdin). page1 omits the
        // page segment → /models/{slug}/ (slash kept); page2+ → /models/{slug}/{n}/.
        var url = cfg.modelIndex.videosUrl
          ? cfg.modelIndex.videosUrl(modelUrl, p)
          : _buildCatUrl(modelUrl.replace(/\/+$/, '') + '/{page}/', '', p, 1, true);
        return cherryFetch(url).then(function (html) {
          var items = _kvsParseCards(html, cfg);
          return { items: items, total_pages: _kvsPages(html, cfg.pagesRx, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
      } : undefined,

      getStream: cfg.getStream
    };
  }

// ---- 2. Xozilla ----
SOURCES.push(_kvsEngine({
    id: 'xozilla',
    name: 'Xozilla',
    host: 'xozilla.com',
    categoryFmt: 'https://www.xozilla.com/categories/{slug}/{page}/',
    catPageBase: 1, catPage1Omit: true,
    categories: _cats('amateur:Amateur,anal:Anal,asian:Asian,bbw:BBW,big-tits:Big Tits,blonde:Blonde,blowjob:Blowjob,creampie:Creampie,hairy:Hairy,hardcore:Hardcore,indian:Indian,interracial:Interracial,japanese:Japanese,lesbian:Lesbian,milf:MILF,pov:POV,stockings:Stockings,teen:Teen,threesome:Threesome,mature:Mature,granny-anal:Granny Anal,russian-anal:Russian Anal,russian-teens:Russian Teens 18+,teen-girls-18:Teen Girls 18+,muslim:Muslim,hijab:Hijab,top-rated:Top Rated,classic:Classic,milf-creampie:MILF Creampie'),
    sortedFeed: true,   // the bare feed ignores ?sort_by= → sorted feeds via /most-popular/ /top-rated/
    sorts: _cats('post_date:Свежее,video_viewed:По популярности,video_viewed_today:Популярное за день,video_viewed_week:Популярное за неделю,video_viewed_month:Популярное за месяц,rating_week:Рейтинг за неделю,rating:По рейтингу,duration:Длинные,most_commented:По комментариям'),
    searchUrl: function(query, page) {
        // KVS search is the /search/{q}/ PATH — the ?s= query param is ignored (returns the
        // homepage feed → irrelevant results). Page N = ?from_videos=N (the KVS search block's
        // own pager; the /{q}/{p}/ path came back empty through the adapter). Stand: p2 100% new.
        var q = encodeURIComponent(query);
        return page > 1 ? 'https://www.xozilla.com/search/' + q + '/?from_videos=' + page
                        : 'https://www.xozilla.com/search/' + q + '/';
    },
    browseUrl: function(page) {
        return page > 1
            ? 'https://www.xozilla.com/latest-updates/' + page + '/'
            : 'https://www.xozilla.com/latest-updates/';
    },
    hrefRxSrc: 'href="(https?://(?:www\\.)?xozilla\\.com/videos/[0-9]+/[^"]+)"',
    idFromUrl: function(url) {
        return url.replace(/^https?:\/\/[^/]+/, '').replace(/[^a-z0-9]/gi, '_');
    },
    // Models: /models/ index — clean KVS cards (href + title= + <img class="thumb">).
    // Per-model /models/{slug}/{page}/ renders listing cards (auto via browseByModel).
    modelIndex: {
        url: function(p) { return p > 1 ? 'https://www.xozilla.com/models/' + p + '/' : 'https://www.xozilla.com/models/'; },
        hrefRx: /href="(https?:\/\/(?:www\.)?xozilla\.com\/models\/[^"\/]+\/)"/g,
        nameRx: [/title="([^"]+)"/, /alt="([^"]+)"/],
        thumbRx: [/(?:data-src|src)="(https?:\/\/[^"]+\.jpe?g)"/i]
    },
    // after:1000 — the per-card duration <div class="duration"> sits at ~+786 from
    // the href (right past the old 800 cap), so listing AND model cards were losing
    // their duration overlay. Widened so duration is captured (thumb +409, preview
    // vthumb right after href all still inside). Applies to browse + browseByModel.
    chunkWindow: { before: 0, after: 1000 },
    stripBase64: true,
    thumbRx: [
        /(?:data-original|data-src|src)="([^"?#]+\.jpe?g)/i,
        /(?:data-original|data-src|src)="([^"?#]+\.(?:webp|png))/i
    ],
    titleRx: [
        /<strong[^>]*class="[^"]*title[^"]*"[^>]*>\s*([^<]+)/,
        /title="([^"]+)"/,
        /alt="([^"]+)"/
    ],
    pagesRx: /p=(\d+)"[^>]*(?:last|>>|&raquo;)/i,
    getStream: function(video) {
        return cherryFetch(video.url).then(function(html) {
            return _kvsFlashvarsQuality(html);
        }).catch(function() { return { url: '', quality: {} }; });
    }
}));

// ---- 3. 3Movs ----
SOURCES.push({
    id: '3movs',
    name: '3Movs',
    host: '3movs.com',
    cfg: { categories: _cats('milf:MILF,teen:Teens 18+,18-year-old:18 Year Old,anal:Anal,blowjob:Blowjob,big-tits:Big Tits,big-natural-tits:Big Natural Tits,amateur:Amateur,mature:Mature,asian:Asian,japanese:Japanese,lesbian:Lesbian,pov:POV,hardcore:Hardcore,threesome:Threesome,interracial:Interracial,ebony:Ebony,big-cock:Big Cock,cumshot:Cumshot,public:Public,casting:Casting,mom:Mom,squirting:Squirting,gangbang:Gangbang,russian:Russian,german:German,big-ass:Big Ass,bdsm:BDSM,massage:Massage,toys:Toys,deepthroat:Deepthroat,double-penetration:Double Penetration,handjob:Handjob,outdoor:Outdoor,pornstar:Pornstar,small-tits:Small Tits,group:Group,czech:Czech,homemade:Homemade'), sorts: _cats('latest-updates:Свежее,most-viewed/all-time:По популярности,most-viewed/week:Популярное за неделю,most-viewed/month:Популярное за месяц,top-rated/all-time:По рейтингу,top-rated/week:Топ за неделю,top-rated/month:Топ за месяц,longest:Длинные') },

    search: function (query, page) {
        var p = page || 1;
        // The site's own search form: /search_videos/?q={q}; KVS paginates the result block
        // with from_videos={p} (the page's data-parameters say "from_videos+from_albums:N";
        // &page= / &p= are ignored). The old /?s= IGNORED the query (generic list for
        // anything). Stand-verified: 83-92% title match, page 2 differs (grid dedups the
        // few relevance-tie repeats).
        var url = 'https://www.3movs.com/search_videos/?q=' + encodeURIComponent(query) + (p > 1 ? '&from_videos=' + p : '');
        return cherryFetch(url).then(function (html) {
            var items = _3movsCards(html);
            return { items: items, total_pages: _derivePages(items.length, p, 24) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    browse: function (category, page, sort) {
        var p = page || 1;
        if (category) {
            // 3movs serves a valid body with a 404 status on category page>1 —
            // use status-tolerant _fetchAny so pagination isn't dropped.
            // Sort is a path segment after the slug (e.g. most-viewed/all-time);
            // default = most-viewed/all-time (По популярности).
            var s = sort || 'most-viewed/all-time';
            var curl = _buildCatUrl('https://3movs.com/categories/{slug}/' + s + '/{page}/', category, p, 1, true);
            return _fetchAny(curl).then(function (html) {
                var items = _3movsCards(html);
                return { items: items, total_pages: _3movsPages(html, p, items.length) };
            }).catch(function () { return { items: [], total_pages: 0 }; });
        }
        // the feed honours the sort as its root path (/most-viewed/week/, /top-rated/all-time/ …) — it was always latest;
        // /longest/{p}/ answers 404 (the site's own pager link), /longest/?from={p} pages
        var fs3 = sort || 'latest-updates';
        var url = fs3 === 'longest'
            ? 'https://www.3movs.com/longest/' + (p > 1 ? '?from=' + p : '')
            : 'https://www.3movs.com/' + fs3 + '/' + (p > 1 ? p + '/' : '');
        return cherryFetch(url).then(function (html) {
            var items = _3movsCards(html);
            return { items: items, total_pages: _3movsPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    getRelated: _relatedFrom(_3movsCards),

    // Models: /pornstars/ index (25/page, paginated /pornstars/{N}/). Cards are
    // <a class="thumb album item model" title="…"> with a data-src avatar. Exclude
    // the sort-control links (title/top-rated/most-viewed/videos*). Per-model
    // /pornstars/{slug}/{N}/ renders listing cards (reuse _3movsCards).
    getModels: function (page) {
        var p = page || 1;
        var url = p > 1 ? 'https://www.3movs.com/pornstars/' + p + '/'
                        : 'https://www.3movs.com/pornstars/';
        return cherryFetch(url).then(function (html) {
            return _parseModelIndex(html, {
                hrefRx: /href="(https?:\/\/(?:www\.)?3movs\.com\/pornstars\/[a-z][a-z0-9-]+\/)"/g,
                exclude: function (u) {
                    return /\/pornstars\/(?:title|top-rated|most-viewed|videos|videos-rating|videos-views)\/$/.test(u);
                },
                nameRx: [/title="([^"]+)"/, /alt="([^"]+)"/],
                thumbRx: [/(?:data-src|data-webp|src)="(https?:\/\/[^"]+\.jpe?g)"/i]
            });
        }).catch(function () { return []; });
    },

    browseByModel: function (modelUrl, page) {
        var p = page || 1;
        var u = modelUrl.replace(/\/+$/, '');
        var url = p > 1 ? u + '/' + p + '/' : u + '/';
        return cherryFetch(url).then(function (html) {
            var items = _3movsCards(html);
            return { items: items, total_pages: _3movsPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    getStream: function (video) {
        return cherryFetch(video.url).then(function (html) {
            // labels «High Quality» / «Low Quality» (+ *_lq.mp4) — the shared reader ranks them
            return _kvsFlashvarsQuality(html);
        }).catch(function () { return { url: '', quality: {} }; });
    }
});

function _3movsCards(html) {
    var items = [];
    // Only real video URLs — /videos/{digits}/{slug}. The old broad rx matched nav
    // links like /videos/ (the index), /categories/ and /pornstars/, producing an
    // empty leading card titled "video". Requiring the numeric id drops them.
    var hrefRx = /href="(https?:\/\/(?:www\.)?3movs\.com\/videos\/\d+\/[^"?#]+)"/g;
    var seen = {};
    var m;
    while ((m = hrefRx.exec(html)) !== null) {
        var videoUrl = m[1];
        var id = videoUrl.replace(/^https?:\/\/[^/]+\//, '').replace(/[^a-z0-9]/gi, '_');
        if (!id || seen[id]) continue;
        seen[id] = true;

        // Start the chunk AT the href (back-window 0) so the title comes from the
        // card's own <a class="wrap_image"…title="…">/<a class="title">, not the
        // PREVIOUS card's "Watch Later" button (which sits before the href).
        var chunk = html.slice(m.index, m.index + 600);

        var thumb = _attr(chunk, /(?:data-src|src)="([^"]+\.jpe?g)"/i) ||
                    _attr(chunk, /(?:data-src|src)="([^"]+\.(?:webp|png))"/i);

        // Reject the watch-later / favourites button titles with a negative lookahead.
        var title = _decodeHtml(
            _attr(chunk, /title="(?!Watch Later|Add to [Ff]av)([^"]+)"/) ||
            _attr(chunk, /alt="([^"]+)"/) ||
            _attr(chunk, /<h\d[^>]*>([^<]+)<\/h\d>/)
        );
        if (!title) title = _titleFromUrl(videoUrl);

        // Duration (<div class="time">6:36</div>) sits ~945 chars past the href —
        // inside THIS card's <a class="wrap_image"> but beyond the 600-char title
        // window. Use a wider forward window (bounded by the NEXT card href, min
        // inter-card gap ~1600) so it stays card-anchored and never grabs a neighbour.
        var durChunk = html.slice(m.index, m.index + 1500);
        var duration = parseDur(_attr(durChunk, /class="[^"]*(?:duration|time)[^"]*"[^>]*>([^<]+)</));
        var views    = parseViews(_attr(durChunk, /class="[^"]*views?[^"]*"[^>]*>([^<]+)</));

        // Hover-preview mp4 — every 3movs card carries data-preview="…_preview.mp4/", but it
        // sits past the 600-char title window (alongside the thumb), so read the wider durChunk.
        var preview = _attr(durChunk, /data-preview="([^"]+\.mp4[^"]*)"/i);

        if (title || thumb) {
            items.push({ id: id, source: '3movs', title: title, thumb: thumb, url: videoUrl, duration: duration, views: views, preview: preview || undefined });
        }
    }
    return items;
}

function _3movsPages(html, page, itemsLen) {
    var m = /p=(\d+)"[^>]*(?:last|>>|&raquo;)/i.exec(html);
    return m ? (parseInt(m[1], 10) || _derivePages(itemsLen, page, 20)) : _derivePages(itemsLen, page, 20);
}

// ---- 4. Analdin ----
SOURCES.push(_kvsEngine({
    id: 'analdin',
    name: 'Analdin',
    host: 'analdin.com',
    categoryFmt: 'https://www.analdin.com/categories/{slug}/{page}/',
    catPageBase: 1, catPage1Omit: true,
    categories: _cats('sex:Sex,blowjobs:Blowjobs,hot:Hot,pussy:Pussy,ass:Ass,sexy:Sexy,hardcore:Hardcore,babes:Babes,big-tits:Big Tits,tits:Tits,brunettes:Brunettes,teens:Teens 18+,big-ass:Big Ass,amateurs:Amateurs,blondes:Blondes,doggy-style:Doggy Style,anal:Anal,big-cock:Big Cock,cumshots:Cumshots,sluts:Sluts,pussy-licking:Pussy Licking,crazy:Crazy,pornstars:Pornstars,masturbation:Masturbation,young:Young,cowgirl:Cowgirl,oral:Oral,milfs:MILFs,pov:POV,hd:HD,small-tits:Small Tits,tattoos:Tattoos,lesbians:Lesbians,homemade:Homemade,interracial:Interracial,busty:Busty,natural-tits:Natural Tits,reverse-cowgirl:Reverse Cowgirl,facial:Facial,mature:Mature'),
    sortedFeed: true,   // the bare feed ignores ?sort_by= → sorted feeds via /most-popular/ /top-rated/
    // opens on the week's popular: «Свежее» is flooded with auto-cut 5- / 8-minute excerpts of one scene (TV 2026-10-14)
    sorts: _cats('video_viewed_week:Популярное за неделю,post_date:Свежее,video_viewed:По популярности,video_viewed_today:Популярное за день,video_viewed_month:Популярное за месяц,rating_week:Рейтинг за неделю,rating:По рейтингу,duration:Длинные'),
    // one card per auto-cut scene: analdin re-cuts a scene into 300/301- and 480-second clips, each under another SEO prefix
    // («Extreme Granny Screw Two Youthfull Whores, Sydney Cole…», «Bdsm Fingering Two Youthfull Bitches, Sydney Cole…»);
    // titles differ, the performer slug ending the URL and the clip length do not
    collapse: function (items) {
        var seen = {};
        return items.filter(function (v) {
            if (v.duration !== 300 && v.duration !== 301 && v.duration !== 480) return true;
            var who = (String(v.url || '').replace(/\/$/, '').split('/').pop().match(/-([a-z]+-[a-z]+)$/) || [])[1];
            if (!who) return true;
            var k = who + '|' + (v.duration === 480 ? 480 : 300);
            if (seen[k]) return false;
            seen[k] = 1;
            return true;
        });
    },
    searchUrl: function(query, page) {
        // KVS search = /search/{q}/ PATH (the ?s= param is ignored → homepage feed). Page N =
        // ?from_videos=N — the /{q}/{p}/ path re-served page 1 (only 10% new). Stand: p2 100% new.
        var q = encodeURIComponent(query);
        return page > 1 ? 'https://www.analdin.com/search/' + q + '/?from_videos=' + page
                        : 'https://www.analdin.com/search/' + q + '/';
    },
    // analdin's own search is dead: its results block answers «There is no data in this list» for every query and sort
    // (2026-10-16, also straight from the PC). Its model and tag pages work and page as /N/: «angela white» →
    // /models/angela-white/ (30 a page) + /tags/angela-white/, «blonde» → /tags/blonde/ (100 a page).
    searchUrls: function (query, page) {
        var slug = String(query || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
        if (!slug) return [];
        var tail = page > 1 ? page + '/' : '';
        return ['https://www.analdin.com/models/' + slug + '/' + tail, 'https://www.analdin.com/tags/' + slug + '/' + tail];
    },
    browseUrl: function(page) {
        return page > 1
            ? 'https://analdin.com/latest-updates/' + page + '/'
            : 'https://analdin.com/latest-updates/';
    },
    hrefRxSrc: 'href="(https?://(?:www\\.)?analdin\\.com/videos/[0-9]+/[^"]+)"',
    idFromUrl: function(url) {
        return url.replace(/^https?:\/\/[^/]+\//, '').replace(/[^a-z0-9]/gi, '_');
    },
    // Models: /models/ index — clean KVS cards (href + title= + <img class="thumb">).
    // Per-model /models/{slug}/{page}/ renders listing cards (auto via browseByModel).
    modelIndex: {
        url: function(p) { return p > 1 ? 'https://analdin.com/models/' + p + '/' : 'https://analdin.com/models/'; },
        hrefRx: /href="(https?:\/\/(?:www\.)?analdin\.com\/models\/[^"\/]+\/)"/g,
        nameRx: [/title="([^"]+)"/, /alt="([^"]+)"/],
        thumbRx: [/(?:data-src|src)="(https?:\/\/[^"]+\.jpe?g)"/i]
    },
    chunkWindow: { before: 0, after: 1400 },
    stripBase64: true,
    thumbRx: [
        /\bthumb="([^"]+\.jpe?g)"/i,
        /data-original="([^"]+\.jpe?g)"/i,
        /(?:data-src|src)="([^"]+\.jpe?g)"/i,
        /(?:data-src|src)="([^"]+\.(?:webp|png))"/i
    ],
    titleRx: [
        /<strong[^>]*class="[^"]*title[^"]*"[^>]*>\s*([^<]+)/,
        /alt="([^"]+)"/,
        /title="([^"]+)"/
    ],
    pagesRx: /p=(\d+)"[^>]*(?:last|>>|&raquo;)/i,
    getStream: function(video) {
        return cherryFetch(video.url).then(function(html) {
            return _kvsFlashvarsQuality(html);
        }).catch(function() { return { url: '', quality: {} }; });
    }
}));

// ---- 5. PornVe ----
SOURCES.push({
    id: 'pornve',
    name: 'PornVe',
    host: 'pornve.com',
    cfg: { categories: _cats('blowjob:Blowjob,japanese:Japanese,big-tits:Big Tits,teens:Teens,asian:Asian,brunette:Brunette,hardcore:Hardcore,blonde:Blonde,milf:MILF,big-cock:Big Cock,cumshot:Cumshot,anal:Anal,big-ass:Big Ass,babes:Babes,amateur:Amateur,small-tits:Small Tits,petite:Petite,one-on-one:One on One,creampie:Creampie,threesome:Threesome,masturbation:Masturbation,lesbian:Lesbian,interracial:Interracial,facial:Facial,handjob:Handjob,pov:POV,lingerie:Lingerie,cowgirl:Cowgirl,pussy-licking:Pussy Licking,fingering:Fingering,toys:Toys,deepthroat:Deepthroat,latina:Latina,doggy:Doggy,tattoo:Tattoo,shaved-pussy:Shaved Pussy,webcam:Webcam,natural-tits:Natural Tits,fetish:Fetish,redhead:Redhead'), sorts: _cats('post_date:Свежее,video_viewed:По популярности,video_viewed_today:Популярное за день,video_viewed_week:Популярное за неделю,video_viewed_month:Популярное за месяц,rating_week:Рейтинг за неделю,rating_month:Рейтинг за месяц,rating:По рейтингу,duration:Длинные,most_commented:По комментариям') },

    search: function (query, page) {
        var q = encodeURIComponent(query).replace(/%20/g, '+');
        // The KVS search block pages with ?from_videos={N} (the site's own ajax pager, up to 300) — the path forms
        // tried earlier re-serve page 1; only page 1 was ever shown.
        var p = page || 1;
        var url = 'https://pornve.com/search/' + q + '/' + (p > 1 ? '?from_videos=' + p : '');
        return cherryFetch(url).then(function (html) {
            var items = _pornveCards(html);
            return { items: items, total_pages: _derivePages(items.length, p, 20) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    browse: function (category, page, sort) {
        var p = page || 1;
        var s = sort || (this.cfg.sorts[0] && this.cfg.sorts[0].id) || '';
        var url = category
            ? 'https://pornve.com/categories/' + category + '/' + (p > 1 ? '?from=' + p : '')   // /{N}/ stepped 16 of 20 → repeats
            // Default feed paginates by PATH (/latest-updates/{N}/), NOT ?page=N
            // (the query param is ignored → same 20 cards → no scroll). Path style
            // serves fresh cards per page (curl-verified p1/p2/p3 all unique).
            : (s && s !== 'post_date') ? _kvsSortedFeedUrl('https://pornve.com', s, p)   // /latest-updates/ ignores sort_by
            : (p > 1 ? 'https://pornve.com/latest-updates/' + p + '/'
                     : 'https://pornve.com/latest-updates/');
        if (s && url.indexOf('sort_by=') === -1) {
            url += (url.indexOf('?') >= 0 ? '&' : '?') + 'sort_by=' + s;
        }
        return cherryFetch(url).then(function (html) {
            var items = _pornveCards(html);
            return { items: items, total_pages: _pornvePages(items.length, p) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    getRelated: _relatedFrom(_pornveCards),

    // Models: /models/ index (20/page, paginated /models/{N}/). Cards are
    // <a class="item" href="/models/{slug}/" title="…"> with an <img> avatar at
    // cdn.pornve.com/contents/models/…. Per-model /models/{slug}/{N}/ renders
    // listing cards (reuse _pornveCards).
    getModels: function (page) {
        var p = page || 1;
        var url = p > 1 ? 'https://pornve.com/models/' + p + '/'
                        : 'https://pornve.com/models/';
        return cherryFetch(url).then(function (html) {
            return _parseModelIndex(html, {
                hrefRx: /href="(https?:\/\/pornve\.com\/models\/[a-z][a-z0-9-]+\/)"/g,
                nameRx: [/title="([^"]+)"/, /alt="([^"]+)"/],
                thumbRx: [/(?:data-src|src)="(https?:\/\/[^"]+\/contents\/models\/[^"]+\.jpe?g)"/i, /(?:data-src|src)="(https?:\/\/[^"]+\.jpe?g)"/i]
            });
        }).catch(function () { return []; });
    },

    browseByModel: function (modelUrl, page) {
        var p = page || 1;
        var u = modelUrl.replace(/\/+$/, '');
        var url = p > 1 ? u + '/' + p + '/' : u + '/';
        return cherryFetch(url).then(function (html) {
            var items = _pornveCards(html);
            return { items: items, total_pages: _pornvePages(items.length, p) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    getStream: function (video) {
        return cherryFetch(video.url).then(function (html) {
            var r = _kvsFlashvarsQuality(html);
            // pornve encodes 1080p in AV1 while 480p/720p are H.264 (stand codec check 2026-09-05).
            // Lampa's player takes the HIGHEST entry of the quality map regardless of `url`, so on
            // Android (TV players mostly lack AV1 decode → black screen) the 1080p entry is dropped
            // from the map — same pattern as youjizz's ≤720p cap. Browser keeps all qualities.
            if (_isAndroid() && r.quality && r.quality['720p'] && r.quality['1080p']) {
                delete r.quality['1080p'];
                r.url = r.quality['720p'];
            }
            return r;
        }).catch(function () { return { url: '', quality: {} }; });
    }
});

function _pornveCards(html) {
    var items = [];
    var hrefRx = /href="(https?:\/\/pornve\.com\/video\/[^"]+)"/g;
    var seen = {};
    var m;
    while ((m = hrefRx.exec(html)) !== null) {
        var videoUrl = m[1];
        var idMatch = /\/video\/(\d+)\//.exec(videoUrl);
        var id = idMatch ? idMatch[1] : videoUrl;
        if (seen[id]) continue;
        seen[id] = true;

        var chunk = html.slice(Math.max(0, m.index - 800), m.index + 600);

        // SisiStyle thumb: cdn.pornve.com/contents/videos_screenshots/...
        var thumb = _attr(chunk, /(?:data-src|src)="(https?:\/\/cdn\.pornve\.com\/contents\/videos_screenshots\/[^"]+)"/i) ||
                    _attr(chunk, /(?:data-src|src)="([^"]+\.jpe?g)"/i);

        var title = _decodeHtml(
            _attr(chunk, /<(?:h\d|div)[^>]*class="[^"]*(?:title|name)[^"]*"[^>]*>([^<]+)<\//) ||
            _attr(chunk, /title="([^"]+)"/) ||
            _attr(chunk, /alt="([^"]+)"/)
        );
        if (!title) title = _titleFromUrl(videoUrl);

        // Duration (<div class="time">11:10</div>) sits ~768 chars past the href —
        // beyond the 600-char forward window. Use a wider forward-only window (min
        // inter-card gap ~2700) so it stays this card's value. Match the duration
        // class explicitly (the bare \d+:\d+ fallback is dropped: it could otherwise
        // catch an unrelated timestamp in the wider span).
        var durChunk = html.slice(m.index, m.index + 1200);
        var duration = parseDur(_attr(durChunk, /class="[^"]*(?:duration|time)"[^>]*>([^<]+)</));

        var views = parseViews(_attr(durChunk, /class="[^"]*views?[^"]*"[^>]*>([^<]+)</));

        // Hover-preview mp4 — every pornve card carries data-preview="…_preview.mp4/", but on the
        // /latest-updates/ feed it sits ~+536..+609 from the href, right at the 600-char chunk edge
        // (→ flaky 10-85% extraction). Read the wider durChunk (+1200) so it's captured reliably.
        var preview = _attr(durChunk, /data-preview="([^"]+\.mp4[^"]*)"/i);

        if (title || thumb) {
            items.push({ id: id, source: 'pornve', title: title, thumb: thumb, url: videoUrl, duration: duration, views: views, preview: preview || undefined });
        }
    }
    return items;
}

// PornVe paginates via KVS (category /categories/{slug}/{N}/, latest ?page=N) with no
// reliable last-page link in the markup, so the old page=/N/-last regex never matched
// and returned a hardcoded 10, capping infinite scroll at ~10 pages (same class of bug
// as familyporn). Derive a generous window from page fill instead (24 cards/page) so
// scroll keeps requesting while the site still serves a full page.
function _pornvePages(itemsLen, page) {
    return _derivePages(itemsLen, page || 1, 24);
}

// ---- 6. FamilyPorn ----
SOURCES.push({
    id: 'familyporn',
    name: 'FamilyPorn',
    host: 'familyporn.tv',
    cfg: { categories: _cats('cousin:Cousin,grandma-grandson:Grandma & Grandson,virgin:Virgin,stepbrother-stepsister:Stepbrother & Stepsister,stepdaughter-stepdad:Stepdad & Stepdaughter,brother-sister:Brother & Sister,grandpa-granddaughter:Grandpa & Granddaughter,stepmom-stepson:Stepmom & Stepson,dad-daughter:Dad & Daughter,mother-daughter:Mother & Daughter'), sorts: _cats('post_date:Свежее,video_viewed:По популярности,rating:По рейтингу,duration:Длинные,most_commented:По комментариям') },

    search: function (query, page) {
        var p = page || 1;
        // KVS-style search block: page N = &from_videos=N (&page= re-served page 1). Stand: p2/p3 100% new.
        var url = 'https://familyporn.tv/search/?q=' + encodeURIComponent(query) + (p > 1 ? '&from_videos=' + p : '');
        return cherryFetch(url).then(function (html) {
            var items = _familypornCards(html);
            return { items: items, total_pages: _familypornPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    browse: function (category, page, sort) {
        var p = page || 1;
        var s = sort || (this.cfg.sorts[0] && this.cfg.sorts[0].id) || '';
        var url = category
            ? _buildCatUrl('https://familyporn.tv/categories/{slug}/{page}/', category, p, 1, true)
            : (s && s !== 'post_date') ? _kvsSortedFeedUrl('https://familyporn.tv', s, p)   // /latest-updates/ ignores sort_by
            : 'https://familyporn.tv/latest-updates/' + p + '/';
        if (s && url.indexOf('sort_by=') === -1) {
            url += (url.indexOf('?') >= 0 ? '&' : '?') + 'sort_by=' + s;
        }
        return cherryFetch(url).then(function (html) {
            var items = _familypornCards(html);
            return { items: items, total_pages: _familypornPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    getRelated: _relatedFrom(_familypornCards),

    // Models: single-page /models/ index lists the FULL A-Z roster (~1600) as
    // <a class="link models-link" href="/models/{slug}/" title="…"> with NO avatar
    // (name + "N video" only) → letter-tile fallback. One page, so ignore `page`.
    // Per-model /models/{slug}/{N}/ renders listing cards (reuse _familypornCards).
    getModels: function () {
        return cherryFetch('https://familyporn.tv/models/').then(function (html) {
            return _parseModelIndex(html, {
                hrefRx: /href="(https?:\/\/familyporn\.tv\/models\/[a-z][a-z0-9-]+\/)"/g,
                nameRx: [/title="([^"]+)"/, /class="name"[^>]*>([^<]+)</],
                thumbRx: [/(?:data-original|data-src|src)="(https?:\/\/[^"]+\.(?:jpe?g|webp|png))"/i]
            });
        }).catch(function () { return []; });
    },

    browseByModel: function (modelUrl, page) {
        var p = page || 1;
        var u = modelUrl.replace(/\/+$/, '');
        var url = p > 1 ? u + '/' + p + '/' : u + '/';
        return cherryFetch(url).then(function (html) {
            var items = _familypornCards(html);
            return { items: items, total_pages: _familypornPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    getStream: function (video) {
        return cherryFetch(video.url).then(function (html) {
            return _kvsFlashvarsQuality(html);
        }).catch(function () { return { url: '', quality: {} }; });
    }
});

function _familypornCards(html) {
    var items = [];
    var hrefRx = /href="(https?:\/\/familyporn\.tv\/videos\/[^"]+)"/g;
    var seen = {};
    var m;
    while ((m = hrefRx.exec(html)) !== null) {
        var videoUrl = m[1];
        // ID is derived from the slug after /videos/
        var slugMatch = /\/videos\/([^/"?]+)/.exec(videoUrl);
        var id = slugMatch ? slugMatch[1] : videoUrl;
        if (seen[id]) continue;
        seen[id] = true;

        // Look only FORWARD from href — title is in title="" attr on same <a> tag
        var chunk = html.slice(m.index, m.index + 800);

        // SisiStyle thumb path (data-original = KVS lazy-load)
        var thumb = _attr(chunk, /(?:data-original|data-src|src)="([^"?#]+\/contents\/videos_screenshots\/[^"?#]+)/i) ||
                    _attr(chunk, /(?:data-original|data-src|src)="([^"?#]+\.jpe?g)/i);

        var title = _decodeHtml(
            _attr(chunk, /title="([^"]+)"/) ||
            _attr(chunk, /<strong[^>]*class="[^"]*title[^"]*"[^>]*>\s*([^<]+)/) ||
            _attr(chunk, /alt="([^"]+)"/)
        );
        if (!title) title = _titleFromUrl(videoUrl);

        var duration = parseDur(_attr(chunk, /class="[^"]*(?:duration|time)[^"]*"[^>]*>([^<]+)</));
        var views    = parseViews(_attr(chunk, /class="[^"]*views?[^"]*"[^>]*>([^<]+)</));

        // Hover-preview mp4 — KVS cards carry data-preview="…_preview.mp4/" (same as 3movs/pornve).
        var preview = _attr(chunk, /data-preview="([^"]+\.mp4[^"]*)"/i);

        if (title || thumb) {
            items.push({ id: id, source: 'familyporn', title: title, thumb: thumb, url: videoUrl, duration: duration, views: views, preview: preview || undefined });
        }
    }
    return items;
}

// FamilyPorn paginates via KVS AJAX (data-parameters="…;from:N") — no page-numbered
// URLs or a last-link in the markup, so the old page=/N/-last regex never matched and
// returned a hardcoded 10, capping infinite scroll at ~10 pages. Derive a generous
// window from the page fill instead (24 cards/page) so scroll keeps requesting while
// the site still serves a full page.
function _familypornPages(html, page, itemsLen) {
    return _derivePages(itemsLen, page || 1, 24);
}

// ---- 7. Porndig ----
SOURCES.push({
    id: 'porndig',
    name: 'Porndig',
    host: 'porndig.com',
    // Composite slug "{id}/{name}" (porndig channels need both). Browse: /channels/{id}/{name}/page/{n}.
    cfg: { categories: _cats('33/anal:Anal,34/young:Young,35/cum-swallowing:Cum Swallowing,36/blonde:Blonde,38/asian:Asian,39/milf:MILF,40/lesbian:Lesbian,41/mature:Mature,42/orgy:Orgy,43/big-boobs:Big Boobs,45/black:Black,46/bbw:BBW,47/creampie:Creampie,48/masturbation:Masturbation,50/facial-ejaculation:Facial Ejaculation,51/hentai:Hentai,52/blowjob:Blowjob,53/interracial:Interracial,54/latina:Latina,55/bondage-bdsm:BDSM,57/fetish:Fetish,58/pov:POV,59/bukkake:Bukkake,60/redhead:Redhead,63/brunette:Brunette,64/double-penetration:Double Penetration,67/small-tits:Small Tits,68/squirters:Squirting,70/webcam:Webcam,74/massage:Massage,75/sexy-lingerie:Sexy Lingerie,799/cumshot:Cumshot,802/big-dick:Big Dick,816/stockings:Stockings,82/gangbang:GangBang,1043/threesome:Threesome,1117/european:European,1198/big-ass:Big Ass,1235/hardcore:Hardcore,1236/cuckold:Cuckold'), sorts: [] /* sort not URL-addressable (DLE/AJAX POST) */ },

    search: function (query, page) {
        var p = page || 1;
        var q = encodeURIComponent(query);
        // Page 1 = /search/{q}/ (36 cards). The pretty /page/N re-serves page 1; DLE's own
        // pager (index.php?do=search&search_start=N&result_from=…) yields the next set (stand:
        // 80% new) and may answer non-200 → status-tolerant fetch for pages 2+.
        // /search/{q}/ resolves to a tag / channel page (canonical /tag/2254/lesbian-massage, /channels/43/big-boobs);
        // its pages are {canonical}/page/{N}. The DLE index.php?do=search form served the HOME page for every query.
        var first = 'https://porndig.com/search/' + q + '/';
        var done = function (html) {
            var items = _porndigCards(html);
            return { items: items, total_pages: _derivePages(items.length, p, 36) };
        };
        if (p === 1) return cherryFetch(first).then(done).catch(function () { return { items: [], total_pages: 0 }; });
        return cherryFetch(first).then(function (html) {
            var canon = (/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i.exec(html) || [])[1];
            if (!canon || /\/search\//.test(canon)) return { items: [], total_pages: p };
            return _fetchAny(canon.replace(/\/+$/, '') + '/page/' + p).then(done);
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    browse: function (category, page) {
        var p = page || 1;
        // category is a composite "{id}/{name}" channel slug.
        // NO category → /video/ = the site-wide ALL-TOPIC feed (paginates /video/page/{n}/),
        // ordered by POPULARITY (title "Most popular sex videos"). NOTE: porndig's homepage
        // "last amateur videos" NEWEST block is a DLE async loader (load_async_container, no
        // GET-able URL — /latest-updates/, /most-recent/, /new/ all 404, ?sort=date ignored),
        // so a clean newest feed isn't reproducible; /video/ (popular all-topic) is the best
        // deterministic default. (Old default was the single ANAL channel — worse.)
        var url = category
            ? 'https://porndig.com/channels/' + category + (p > 1 ? '/page/' + p : '')
            : 'https://porndig.com/video/' + (p > 1 ? 'page/' + p + '/' : '');
        return cherryFetch(url).then(function (html) {
            var items = _porndigCards(html);
            return { items: items, total_pages: _porndigPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    // «Похожие» IS paginated: the video page bootstraps related via a DLE AJAX
    // loader (data-loader_first_url="/posts/load_related_posts/{page}/{id}") that
    // returns {success,data:{content:"<escaped HTML grid>"}} — 35 distinct cards
    // per page (curl-verified p1=236098, p2=254139… no overlap). Thread `page` into
    // that endpoint and parse data.content with the listing parser so the related
    // grid scrolls instead of stopping after the single bootstrapped block.
    getRelated: function (video, page) {
        if (!video || !video.id) return Promise.resolve([]);
        var p = page || 1;
        var url = 'https://porndig.com/posts/load_related_posts/' + p + '/' + video.id;
        return cherryFetch(url).then(function (text) {
            var content = '';
            try { content = (JSON.parse(text).data || {}).content || ''; } catch (e) { content = text; }
            return _porndigCards(content).filter(function (v) {
                return v.url !== video.url;
            });
        }).catch(function () { return []; });
    },

    // Models: /pornstars/ index (30/page, paginated /pornstars/page/{N}/). Model
    // links /pornstars/{id}/{slug}.html (relative); name in title=. Per-model page
    // renders 30 listing cards (reuse _porndigCards). Pagination /page/{N}/.
    getModels: function (page) {
        var p = page || 1;
        var url = p > 1
            ? 'https://porndig.com/pornstars/page/' + p + '/'
            : 'https://porndig.com/pornstars/';
        return cherryFetch(url).then(function (html) {
            return _parseModelIndex(html, {
                hrefRx: /href="((?:https?:\/\/porndig\.com)?\/pornstars\/\d+\/[^"]+\.html)"/g,
                normalizeUrl: function (raw) {
                    return raw.charAt(0) === '/' ? 'https://porndig.com' + raw : raw;
                },
                nameRx: [/title="([^"]+)"/, /<h3>([^<]+)<\/h3>/],
                thumbRx: [/(?:data-src|src)="(https?:\/\/[^"]+\.jpe?g[^"]*)"/i]
            });
        }).catch(function () { return []; });
    },

    browseByModel: function (modelUrl, page) {
        var p = page || 1;
        var u = modelUrl.replace(/\.html$/i, '');
        var url = p > 1 ? u + '/page/' + p + '/' : modelUrl;
        return cherryFetch(url).then(function (html) {
            var items = _porndigCards(html);
            return { items: items, total_pages: _porndigPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    getStream: function (video) {
        return cherryFetch(video.url).then(function (html) {
            var m = /src="(https?:\/\/videos\.porndig\.com\/[^"]+)"/i.exec(html);
            if (m) {
                return cherryFetch(m[1]).then(function (ihtml) {
                    // Player uses srcSet:[{src,label}] JSON — keys are double-quoted, slashes escaped as \/
                    var quality = {};
                    var sRx = /"srcSet"\s*:\s*\[([\s\S]{0,3000}?)\]/g, sm;
                    while ((sm = sRx.exec(ihtml)) !== null) {
                        var eRx = /\{[^{}]{0,600}\}/g, em;
                        while ((em = eRx.exec(sm[1])) !== null) {
                            var ent = em[0];
                            var fm = /"src"\s*:\s*"([^"]+\.mp4[^"]*)"/i.exec(ent);
                            var lm = /"label"\s*:\s*"(\d+)/i.exec(ent);
                            if (fm && lm) {
                                var u = fm[1].replace(/\\\//g, '/');
                                if (!quality[lm[1]]) quality[lm[1]] = u;
                            }
                        }
                    }
                    if (Object.keys(quality).length) return { url: bestQualityUrl(quality), quality: quality };
                    return { url: '', quality: {} };
                }).catch(function () { return { url: '', quality: {} }; });
            }
            return { url: '', quality: {} };
        }).catch(function () { return { url: '', quality: {} }; });
    }
});

function _porndigCards(html) {
    var items = [];
    var hrefRx = /href="((?:https?:\/\/porndig\.com)?\/videos\/(\d+)\/[^"]+\.html)"/g;
    // Collect card start offsets FIRST so each card's chunk can extend to the NEXT
    // card boundary. porndig renders the duration bubble ~2-3k chars past the href
    // (well beyond a fixed window), so a card-bounded chunk is the only safe reach.
    var cards = [];
    var seen = {};
    var m;
    while ((m = hrefRx.exec(html)) !== null) {
        if (seen[m[2]]) continue;
        seen[m[2]] = true;
        cards.push({ index: m.index, url: m[1], id: m[2] });
    }
    for (var c = 0; c < cards.length; c++) {
        var videoUrl = cards[c].url.charAt(0) === '/' ? 'https://porndig.com' + cards[c].url : cards[c].url;
        var id = cards[c].id;
        var end = (c + 1 < cards.length) ? cards[c + 1].index : cards[c].index + 3500;
        var chunk = html.slice(cards[c].index, Math.min(cards[c].index + 900, end));
        var durChunk = html.slice(cards[c].index, end);

        // image-cdn.porndig.com/thumbs/YYYY/MM/ID/...
        var thumb = _attr(chunk, /(?:data-original|data-src|src)="(https?:\/\/image-cdn\.porndig\.com\/thumbs\/[^"?#]+)/i) ||
                    _attr(chunk, /(?:data-original|data-src|src)="([^"?#]+\.jpe?g)/i);

        var title = _decodeHtml(
            _attr(chunk, /<div[^>]*class="[^"]*title[^"]*"[^>]*>([^<]+)<\/div>/) ||
            _attr(chunk, /title="([^"]+)"/) ||
            _attr(chunk, /alt="([^"]+)"/)
        );
        if (!title) title = _titleFromUrl(videoUrl);

        // Duration: <div class="bubble bubble_duration"><span>08:00</span></div> —
        // the value is in an inner <span>, so step past the leading inner tags.
        var duration = parseDur(_attr(durChunk, /class="[^"]*duration[^"]*"[^>]*>(?:\s*<[^>]+>)*\s*([\d:]+(?:\s*min)?)/i));
        var views    = parseViews(_attr(durChunk, /class="[^"]*views?[^"]*"[^>]*>([^<]+)</));
        // No grid preview: porndig lazy-loads the hover clip via JS (the only inline
        // …/previewclip/…mp4 attrs are in the sidebar/featured blocks, not grid cards).

        if (title || thumb) {
            items.push({ id: id, source: 'porndig', title: title, thumb: thumb, url: videoUrl, duration: duration, views: views });
        }
    }
    return items;
}

function _porndigPages(html, page, itemsLen) {
    var m = /\/page\/(\d+)["'][^>]*(?:last|>>)/i.exec(html);
    return m ? (parseInt(m[1], 10) || _derivePages(itemsLen, page, 20)) : _derivePages(itemsLen, page, 20);
}

// ---- Tizam ----
SOURCES.push({
  id: 'tizam',
  name: 'Tizam',
  host: 'tv4.tizam.org',
  // Category pages take the same zero-indexed ?p= pagination as the default feed
  // (curl-verified ?p=0..2 return distinct cards) — see browse() for the wiring.
  cfg: { categories: _cats('all_sex:Фильмы xxx,s_russkim_perevodom:С Русским переводом,russkoe_porno:Русские порнофильмы,novinki:Новинки по выбору года,polnometrazhnye:Полнометражные с сюжетом,zrelye:Зрелые женщины,podrostki_18:Молодые девушки +18,anal_seks_bol_shie_popki:Анал и Большие попки,bol_shaya_grud:Большие сиськи,minet:Оральный секс,groupvideo:Групповой секс,incest:Семейное порно,svingery:Свингеры и Измена,dominirovanie:Доминирование,zhenskaya_masturbaciya:Соло девушки,pyshechki:Пышечки,aziatki:Азиатские порнофильмы,temnokozhie:Темнокожие,italyan_porn:Итальянские порнофильмы,nemeckie_pornofil_my:Немецкие порнофильмы,klassika:Классика и Ретро'),
    // ?sort_field={f}&sort_by=desc is a plain GET (custom.js writes it into the address bar — the old «not URL-addressable»
    // note was wrong); «ord» is the site's default order (2026-10-11 probe)
    sorts: _cats('ord:По умолчанию,good:По популярности,count_video_view:По просмотрам,count_add_favorites:По избранному,video_count_comments:По комментариям') },

  _parseCards: function(html) {
    var items = [];
    var seen = {};
    // Match only 3-segment video URLs: /category/subcategory/slug/
    // [^/?#"]+ excludes ? # / " so ?p=N pagination links are never matched.
    // Host-agnostic: tv4.tizam.org 301-redirects to li.tizam.org (mirror), so hrefs may be
    // relative OR carry either host — match any *.tizam.org so a mirror change can't empty cards.
    var hrefRx = /href="((?:https?:\/\/[a-z0-9.-]*tizam\.org)?\/fil_my_dlya_vzroslyh\/[^/?#"]+\/[^/?#"]+\/)"/g;
    var m;
    while ((m = hrefRx.exec(html)) !== null) {
      var cardUrl = m[1].charAt(0) === '/' ? 'https://tv4.tizam.org' + m[1] : m[1];
      var slugMatch = cardUrl.replace(/\/$/, '').match(/\/([^/]+)$/);
      var id = slugMatch ? slugMatch[1] : cardUrl;
      if (seen[id]) continue;
      seen[id] = true;

      // Look FORWARD from href: chunk covers the <a> and the <h3> title that follows it.
      // Title element sits at ~+1200-1400, so 1200 cut it off (17/32 empty titles) —
      // 1600 captures it (0/32 empty). _titleFromUrl(cardUrl) remains the fallback.
      var chunk = html.slice(m.index, m.index + 1600);
      // Premium-only films (pin «item__pin--premium») have no player for a guest — the page says «доступно только
      // для премиум пользователей» and carries no <source>: the card always failed to open (2026-10-13, 4 of 28).
      // Only this card's own markup is checked (the chunk may run into the next card).
      if (/item__pin--premium/.test(chunk.split(/list-category-video-item|<div class="col-/)[0])) continue;

      var rawThumb = _attr(chunk, /src="([^"]+\/images\/cms\/thumbs\/[^"]+)"/) ||
                     _attr(chunk, /src="([^"?#]+\.jpe?g)"/);
      var thumb = rawThumb && rawThumb.charAt(0) === '/' ? 'https://tv4.tizam.org' + rawThumb : rawThumb;

      // Title: prefer <span class="title"> (actual video name) or <h3>, then img alt.
      // Some cards (e.g. /…_s_russkim_perevodom/{slug}/) carry no title element in the chunk —
      // fall back to a humanized slug from the URL so the card never renders title-less.
      var title = _decodeHtml(
        _attr(chunk, /<span[^>]*class="[^"]*\btitle\b[^"]*"[^>]*>([^<]+)/) ||
        _attr(chunk, /<h[23][^>]*>([^<]+)<\/h[23]>/) ||
        _attr(chunk, /itemprop="name"[^>]*>([^<]+)/) ||
        _attr(chunk, /alt="([^"]+)"/)
      ) || _titleFromUrl(cardUrl);

      if (!title && !thumb) continue;

      // Duration: <li ... umi:field-name="prodolzhitelnost"><meta itemprop="duration"
      // content="1:42:49">1:42:49</li> inside <ul class="item__meta">. Prefer the
      // clean itemprop content attr; the bare H:MM:SS text is the fallback.
      var duration = parseDur(
        _attr(chunk, /itemprop="duration"[^>]*content="([^"]+)"/i) ||
        _attr(chunk, /umi:field-name="prodolzhitelnost"[^>]*>(?:\s*<[^>]+>)*\s*([\d:]+)/i)
      );

      items.push({
        id: 'tizam-' + id,
        source: 'tizam',
        title: title,
        thumb: thumb,
        url: cardUrl,
        duration: duration,
        views: 0
      });
    }
    return items;
  },

  search: function(query, page) {
    // Real GET search form: action="/search-results/" method="GET", input name="search_string".
    // (Old /?s= generic-DLE scan returned junk slug-as-title links with no thumbs.)
    // Search results render the same 3-segment video cards as browse → reuse _parseCards.
    // The results DO page (pager «1 из 250»: ?p=1 is the second page; ?p=0 answers an empty page → omitted on page 1).
    var self = this, p = page || 1;
    var url = 'https://tv4.tizam.org/search-results/?' + (p > 1 ? 'p=' + (p - 1) + '&' : '') + 'search_string=' + encodeURIComponent(query);
    return cherryFetch(url).then(function(html) {
      var a = html.indexOf('id="container"'), b = a >= 0 ? html.indexOf('id="pagination"', a) : -1;
      var items = self._parseCards(a >= 0 ? html.slice(a, b > a ? b : undefined) : html);
      var total = parseInt((/paginator__counter[^>]*>[^<]*?(\d+)\s*<\//.exec(html) || [])[1], 10);
      return { items: items, total_pages: items.length ? (total || _derivePages(items.length, p, 11)) : 0 };
    }).catch(function() { return { items: [], total_pages: 0 }; });
  },

  browse: function(category, page, sort) {
    var self = this;
    var p = page || 1;
    var sq = (sort && sort !== 'ord') ? '&sort_field=' + encodeURIComponent(sort) + '&sort_by=desc' : '';
    // only the listing itself (id="container" … id="pagination"): the «Premium фильмы» carousel after the pager shows the
    // same 8 cards on EVERY page — they repeated on page 2, 3, … (TV audit: 8 of 32 repeated)
    var listing = function (html) {
      var a = html.indexOf('id="container"'), b = a >= 0 ? html.indexOf('id="pagination"', a) : -1;
      return a >= 0 ? html.slice(a, b > a ? b : undefined) : html;
    };
    if (category) {
      // Category pages take the SAME zero-indexed ?p= pagination as the default feed
      // (page 1 → ?p=0). Curl-verified: ?p=0 == base, ?p=1/?p=2 return distinct cards
      // (32/page, ~8 overlap p1↔p2). The prior "JS-only, single page" note was wrong —
      // the static ?p= URL exists, so thread it + derive a generous window for scroll.
      var curl = 'https://tv4.tizam.org/fil_my_dlya_vzroslyh/' + category + '/?p=' + (p - 1) + sq;
      return cherryFetch(curl).then(function(html) {
        var items = self._parseCards(listing(html));
        return { items: items, total_pages: _derivePages(items.length, p, 12) };
      }).catch(function() { return { items: [], total_pages: 0 }; });
    }
    // NO category → the broad "all_sex" (Фильмы xxx) listing. The bare root /?p={n} only
    // LOOKS paginated: it re-shows the same homepage rail on every page (leading cards
    // identical ?p=0 vs ?p=1 → no fresh cards on scroll). all_sex paginates cleanly
    // (?p=0 ≠ ?p=1), so it's the global feed that guarantees infinite scroll.
    var url = 'https://tv4.tizam.org/fil_my_dlya_vzroslyh/all_sex/?p=' + (p - 1) + sq;
    return cherryFetch(url).then(function(html) {
      var items = self._parseCards(listing(html));
      return { items: items, total_pages: _derivePages(items.length, p, 12) };
    }).catch(function() { return { items: [], total_pages: 0 }; });
  },

  // The page's «Похожие фильмы» carousel (div.row.same_video) — not the whole page.
  getRelated: function(video) {
    var self = this;
    return _relatedSection(function (h) { return self._parseCards(h); },
      /class="row same_video"/, /class="row (?!same_video)[^"]*"|<footer/)(video);
  },

  getStream: function(video) {
    return cherryFetch(video.url).then(function(html) {
      var res = extractStreams(html);
      return res.url ? res : { url: '', quality: {} };
    }).catch(function() { return { url: '', quality: {} }; });
  }
});

// ---- 17. PerfektDamen ----
SOURCES.push({
    id: 'perfektdamen',
    name: 'PerfektDamen',
    host: 'perfektdamen.co',
    // Its HLS (see getStream) is played by hls.js in the WebView: the CDN sends no CORS headers
    // (manifestLoadError http0 on the stand) → the stream goes through the proxy, which adds
    // CORS and rewrites the master/variant playlists (VPS: master 200 → variant 200 → seg 206).
    androidProxyStream: true,
    cfg: { categories: _cats('hd:HD,blowjob:Blowjob,big-tits:Big Tits,big-ass:Big Ass,big-cock:Big Cock,brunette:Brunette,doggystyle:Doggystyle,cowgirl:Cowgirl,oral:Oral,missionary:Missionary,hardcore:Hardcore,pornstar:Pornstar,blonde:Blonde,milf:MILF,amateur:Amateur,babe:Babe,masturbation:Masturbation,cumshot:Cumshot,natural-tits:Natural Tits,small-tits:Small Tits,pussy-licking:Pussy Licking,fingering:Fingering,handjob:Handjob,shaved:Shaved,anal:Anal,skinny:Skinny,pov:POV,asian:Asian,deep-throat:Deep Throat,toys:Toys,reverse-cowgirl:Reverse Cowgirl,japanese:Japanese,fetish:Fetish,lesbian:Lesbian,interracial:Interracial,petite:Petite,threesome:Threesome,solo:Solo,creampie:Creampie,lingerie:Lingerie,mature:Mature,stockings:Stockings,mom:Mom,redhead:Redhead,facial:Facial,amateur-latina:Latina,ebony:Ebony,bbw:BBW,homemade:Homemade,step-fantasy:Step Fantasy,bbc:BBC,busty:Busty'), sorts: _cats('post_date:Свежее,video_viewed:По популярности,rating:По рейтингу,duration:Длинные,most_commented:По комментариям') },

    search: function (query, page) {
        var p = page || 1;
        // Page N = &from_videos=N (the site's own /search/{p}/?q= links re-serve page 1). Stand: p2 100% new.
        var url = 'https://perfektdamen.co/search/?q=' + encodeURIComponent(query) + (p > 1 ? '&from_videos=' + p : '');
        return cherryFetch(url).then(function (html) {
            var items = _perfektCards(html);
            return { items: items, total_pages: _perfektPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    browse: function (category, page, sort) {
        var p = page || 1;
        var s = sort || (this.cfg.sorts[0] && this.cfg.sorts[0].id) || '';
        if (category) {
            var curl = _buildCatUrl('https://www.perfektdamen.co/tags/{slug}/{page}/', category, p, 1, true);
            if (s && curl.indexOf('sort_by=') === -1) {
                curl += (curl.indexOf('?') >= 0 ? '&' : '?') + 'sort_by=' + s;
            }
            return cherryFetch(curl).then(function (html) {
                var items = _perfektCards(html);
                return { items: items, total_pages: _perfektPages(html, p, items.length) };
            }).catch(function () { return { items: [], total_pages: 0 }; });
        }
        // NO category → /videos/ feed (paginated, 60 cards/page) sorted by sorts[0]
        // (post_date «Свежее» by default) — matches the homepage's recent content.
        // Was /popular/ (single-page best). /videos/{p}/?sort_by=post_date curl-verified.
        var url = (p > 1
            ? 'https://www.perfektdamen.co/videos/' + p + '/'
            : 'https://www.perfektdamen.co/videos/');
        if (s) url += (url.indexOf('?') >= 0 ? '&' : '?') + 'sort_by=' + s;
        return cherryFetch(url).then(function (html) {
            var items = _perfektCards(html);
            return { items: items, total_pages: _perfektPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    getRelated: _relatedFrom(_perfektCards),

    // Studios/channels: /channels/ index (60/page, real paysite brands w/ logos).
    // Per-channel /channels/{slug}/{page}/ renders 60 listing cards (_perfektCards).
    getStudios: function (page) {
        var p = page || 1;
        var url = p > 1 ? 'https://www.perfektdamen.co/channels/' + p + '/'
                        : 'https://www.perfektdamen.co/channels/';
        return cherryFetch(url).then(function (html) {
            return _parseModelIndex(html, {
                hrefRx: /href="((?:https?:\/\/(?:www\.)?perfektdamen\.co)?\/channels\/([a-z0-9][a-z0-9-]*)\/)"/g,
                exclude: function (u) {
                    // Drop nav (abc/favorites/videos/updated) + numeric pagination links.
                    return /\/channels\/(?:abc|favorites|videos|updated|page|\d+)\/?$/.test(u);
                },
                normalizeUrl: function (raw) {
                    return raw.charAt(0) === '/' ? 'https://www.perfektdamen.co' + raw : raw;
                },
                nameRx: [/alt="([^"]+)"/, /<p>\s*([^<]+)/],
                thumbRx: [/<img[^>]+(?:data-original|data-src|src)="([^"?#]+\.(?:jpe?g|webp|png))/i]
            });
        }).catch(function () { return []; });
    },

    browseByStudio: function (studioUrl, page) {
        var p = page || 1;
        var u = studioUrl.replace(/\/+$/, '');
        var url = p > 1 ? u + '/' + p + '/' : studioUrl;
        return cherryFetch(url).then(function (html) {
            var items = _perfektCards(html);
            return { items: items, total_pages: _perfektPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    // Models: /pornstars/ index (paginated /pornstars/{N}/). Relative links
    // /pornstars/{slug}/ with an <img data-original avatar. Exclude sort-nav
    // (abc/favorites/videos/updated) + numeric pagination links. Per-model
    // /pornstars/{slug}/{N}/ renders listing cards (reuse _perfektCards).
    getModels: function (page) {
        var p = page || 1;
        var url = p > 1 ? 'https://www.perfektdamen.co/pornstars/' + p + '/'
                        : 'https://www.perfektdamen.co/pornstars/';
        return cherryFetch(url).then(function (html) {
            return _parseModelIndex(html, {
                hrefRx: /href="((?:https?:\/\/(?:www\.)?perfektdamen\.co)?\/pornstars\/([a-z0-9][a-z0-9-]*)\/)"/g,
                exclude: function (u) {
                    return /\/pornstars\/(?:abc|favorites|videos|updated|page|\d+)\/?$/.test(u);
                },
                normalizeUrl: function (raw) {
                    return raw.charAt(0) === '/' ? 'https://www.perfektdamen.co' + raw : raw;
                },
                nameRx: [/title="([^"]+)"/, /alt="([^"]+)"/, /<p>\s*([^<]+)/],
                thumbRx: [/<img[^>]+(?:data-original|data-src|src)="([^"?#]+\.(?:jpe?g|webp|png))/i]
            });
        }).catch(function () { return []; });
    },

    browseByModel: function (modelUrl, page) {
        var p = page || 1;
        var u = modelUrl.replace(/\/+$/, '');
        var url = p > 1 ? u + '/' + p + '/' : modelUrl;
        return cherryFetch(url).then(function (html) {
            var items = _perfektCards(html);
            return { items: items, total_pages: _perfektPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    // Every get_file entry (360p / 480p / 720p / «mp4» / Auto) answers the SAME HLS master
    // (#EXTM3U with the real levels) from a «….mp4/» URL (stand 2026-10-07): an external player
    // picks the format by extension and Lampa's inner player starts hls.js only for /\.m3u8/.
    // Hand ONE master with a `#.m3u8` fragment — never sent to the server, but both playVideo
    // (inner player for HLS) and Lampa (hls.js) recognise it. hls.js then picks the level.
    getStream: function (video) {
        return cherryFetch(video.url).then(function (html) {
            var r = extractStreams(html);
            var master = bestQualityUrl(r.quality || {}) || r.url;
            return master ? { url: master + '#.m3u8', quality: {} } : r;
        }).catch(function () { return { url: '', quality: {} }; });
    }
});

function _perfektCards(html) {
    var items = [];
    var hrefRx = /href="((?:https?:\/\/(?:www\.)?perfektdamen\.co)?\/video\/(\d+)\/)"/g;
    // Collect card start offsets FIRST so each card's duration chunk can extend to the
    // NEXT card boundary: the <ul class="video-meta"> duration <span> renders ~2.3k
    // chars past the href (beyond a fixed window), so a card-bounded chunk is required.
    var cards = [];
    var seen = {};
    var m;
    while ((m = hrefRx.exec(html)) !== null) {
        if (seen[m[2]]) continue;
        seen[m[2]] = true;
        cards.push({ index: m.index, url: m[1], id: m[2] });
    }
    for (var c = 0; c < cards.length; c++) {
        var videoUrl = cards[c].url.charAt(0) === '/' ? 'https://www.perfektdamen.co' + cards[c].url : cards[c].url;
        var id = cards[c].id;
        var end = (c + 1 < cards.length) ? cards[c + 1].index : cards[c].index + 3000;

        // Forward-only: PerfektDamen uses data-original="//static.perfektdamen.co/...jpg"
        var chunk = html.slice(cards[c].index, Math.min(cards[c].index + 1000, end));
        var durChunk = html.slice(cards[c].index, end);

        var thumb = _attr(chunk, /(?:data-original|data-src|src)="([^"?#]+\.jpe?g)/i) ||
                    _attr(chunk, /(?:data-original|data-src|src)="([^"?#]+\.(?:webp|png))/i);

        var title = _decodeHtml(
            _attr(chunk, /title="([^"]+)"/) ||
            _attr(chunk, /<(?:h\d|div)[^>]*class="[^"]*(?:title|name)[^"]*"[^>]*>([^<]+)<\//) ||
            _attr(chunk, /alt="([^"]+)"/)
        );
        if (!title) title = _titleFromUrl(videoUrl);

        // Duration: <ul class="video-meta"><li><i class="fa fa-clock-o"></i> <span>24:14</span>…
        // No duration/time class — anchor to the clock icon, then the H:MM(:SS) <span>.
        // class="...duration..." kept as a fallback for any future markup variant.
        var duration = parseDur(
            _attr(durChunk, /fa-clock-o[^>]*>(?:\s*<[^>]*>)*\s*<span[^>]*>\s*([\d:]+)/i) ||
            _attr(durChunk, /class="[^"]*(?:duration|time)[^"]*"[^>]*>([^<]+)</)
        );
        var views    = parseViews(_attr(durChunk, /class="[^"]*views?[^"]*"[^>]*>([^<]+)</));

        // Hover-preview clip: data-preview-custom="…/get_file/…/{id}_preview360p.mp4/" on the card.
        // Read the card-bounded durChunk (the attr sits past the forward title window).
        var preview = _attr(durChunk, /data-preview-custom="(https?:\/\/[^"]+\.mp4[^"]*)"/i);

        if (title || thumb) {
            items.push({ id: id, source: 'perfektdamen', title: title, thumb: thumb, url: videoUrl, duration: duration, views: views, preview: preview || undefined });
        }
    }
    return items;
}

function _perfektPages(html, page, itemsLen) {
    var m = /\/search\/(\d+)\/["'][^>]*(?:last|>>)/i.exec(html);
    return m ? (parseInt(m[1], 10) || _derivePages(itemsLen, page, 20)) : _derivePages(itemsLen, page, 20);
}

// ---- HellPorno ----
SOURCES.push(_kvsEngine({
  id: 'hellporno',
  name: 'HellPorno',
  host: 'hellporno.com',
  categoryFmt: 'https://hellporno.com/{slug}/{page}/',
  catPageBase: 1, catPage1Omit: true,
  categories: _cats('mature:Mature,teen:Teen,japanese:Japanese,granny:Granny,anal:Anal,mom:Mom,solo-girl:Solo girl,group-sex:Group sex,missionary:Missionary,threesome:Threesome,masturbation:Masturbation,milf:MILF,bdsm:BDSM,russian:Russian,pissing:Pissing,gangbang:Gangbang,big-tits:Big tits,skinny:Skinny,ebony:Ebony,hairy:Hairy,asian:Asian,creampie:Creampie,interracial:Interracial,handjob:Handjob,casting:Casting,arab:Arab,teacher:Teacher,bbw:BBW,spread-legs:Spread legs,public:Public,massage:Massage,stockings:Stockings,solo:Solo,party:Party,big-ass:Big ass,old-and-young:Old and young,indian:Indian,amateur:Amateur,pov:POV,blowjob:Blowjob,office:Office,pantyhose:Pantyhose,pussy-licking:Pussy licking,doggy-style:Doggy style,cum-in-mouth:Cum in mouth,ffm:FFM,small-tits:Small tits,hd:HD,cumshot:Cumshot,double-penetration:Double penetration,outdoor:Outdoor,moaning:Moaning,babes:Babes,pornstar:Pornstar,femdom:Femdom,reality:Reality,reverse-cowgirl:Reverse cowgirl,hardcore:Hardcore,cuckold:Cuckold,riding:Riding,cartoon:Cartoon,nun:Nun,nurse:Nurse,catfight:Catfight,nylon:Nylon,catsuit:Catsuit,caught:Caught,objects:Objects,cbt:CBT,celebrity:Celebrity,oil:Oil,cfnm:CFNM,old-man:Old man,chained:Chained,on-stage:On stage,chair:Chair,oral:Oral,cheating:Cheating,orgasm:Orgasm,cheerleader:Cheerleader,orgy:Orgy,chinese:Chinese,christmas:Christmas,pain:Pain,chubby-guy:Chubby guy,cigar:Cigar,pale:Pale,cigarette:Cigarette,panties:Panties,classroom:Classroom,cleaning:Cleaning,park:Park,clit:Clit,parking:Parking,close-up:Close up,parody:Parody,clothed:Clothed,clothespins:Clothespins,club:Club,collar:Collar,peaches:Peaches,college:College,perfect-body:Perfect body,periwig:Periwig,comics:Comics,compilation:Compilation,condom:Condom,pickup:Pickup,corset:Corset,pierced-clit:Pierced clit,costume:Costume,pierced-cock:Pierced cock,coach:Coach,pierced-nipples:Pierced nipples,country:Country,pierced-tongue:Pierced tongue'),
  sorts: _cats('post_date:Свежее,video_viewed:По популярности,video_viewed_today:Популярное за день,video_viewed_week:Популярное за неделю,video_viewed_month:Популярное за месяц,rating_week:Рейтинг за неделю,rating:По рейтингу,duration:Длинные,most_commented:По комментариям'),
  searchUrl: function(query, page) {
    return 'https://hellporno.com/search/' + (page || 1) + '/?q=' + encodeURIComponent(query);
  },
  browseUrl: function(page) {
    // The global "new videos" feed is anti-bot-locked to page 1 — both /{p}/ and /new/{p}/
    // re-serve page 1 to our non-JS client (verified /new/100/ == /new/1/), while CATEGORY
    // listings paginate fine. /hd/ ≈ the whole site (almost every video is HD) and paginates
    // cleanly, so use it as the scrollable global feed → infinite scroll works. The engine
    // appends sort_by=post_date (default) so it stays newest-first.
    var p = page || 1;
    return p > 1 ? 'https://hellporno.com/hd/' + p + '/' : 'https://hellporno.com/hd/';
  },
  pagesRx: function(html, p) {
    var nums = [];
    var m;
    var brRe = /href="https?:\/\/hellporno\.com\/(\d+)\/"/g;
    while ((m = brRe.exec(html)) !== null) {
      var n = parseInt(m[1], 10);
      // 2257 is the U.S.C. 2257 legal-code footer link (/2257/), present on EVERY
      // page — never a real pager page. Excluding it stops total_pages=2257.
      if (!isNaN(n) && n !== 2257) nums.push(n);
    }
    var srRe = /\/search\/(\d+)\//g;
    while ((m = srRe.exec(html)) !== null) {
      var n = parseInt(m[1], 10);
      if (!isNaN(n) && n !== 2257) nums.push(n);
    }
    return nums.length ? Math.max.apply(null, nums) : (p + 5);
  },
  parseCards: function(html) {
    var items = [];
    var seen = {};
    var blocks = html.split('<div class="video-thumb"');
    for (var i = 1; i < blocks.length; i++) {
      var block = blocks[i];
      var hrefMatch = block.match(/href="(https?:\/\/hellporno\.com\/videos\/([^"]+))"/);
      if (!hrefMatch) continue;
      var videoUrl = hrefMatch[1];
      var slug = hrefMatch[2].replace(/\/$/, '');
      var id = slug;
      if (seen[id]) continue;
      seen[id] = true;

      var thumbMatch = block.match(/poster="([^"]+\.jpg[^"]*)"/) ||
                       block.match(/data-src="([^"]+)"/) ||
                       block.match(/src="([^"]+img\d+-hp\.hellcdn[^"]+)"/) ||
                       block.match(/src="([^"]+\.jpg[^"]*)"/);
      var thumb = thumbMatch ? thumbMatch[1] : '';

      var titleMatch = block.match(/<a[^>]*class="title"[^>]*>([^<]+)/) ||
                       block.match(/<div[^>]*class="[^"]*title[^"]*"[^>]*>([\s\S]*?)<\/div>/) ||
                       block.match(/title="([^"]+)"/);
      var title = titleMatch ? stripTags(titleMatch[1]) : slug.replace(/-/g, ' ');

      var durMatch = block.match(/<span[^>]*class="[^"]*time[^"]*"[^>]*>([^<]+)/) ||
                     block.match(/<span[^>]*class="[^"]*duration[^"]*"[^>]*>([^<]+)/) ||
                     block.match(/([\d]+:[\d]{2})/);
      var duration = durMatch ? parseDur(durMatch[1].trim()) : 0;

      // Hover-preview mp4 — each card has <video … src="…_trailer_360p.mp4" class="trailer_video">.
      // The class follows src in the live markup, so match the "_trailer_" filename directly.
      var pvM = block.match(/src="([^"]+_trailer[^"]*\.mp4[^"]*)"/i) ||
                block.match(/<video[^>]*class="[^"]*trailer[^"]*"[^>]*src="([^"]+\.mp4[^"]*)"/i);
      var preview = pvM ? pvM[1] : '';

      items.push({
        id: 'hp-' + id,
        source: 'hellporno',
        title: title,
        thumb: thumb,
        url: videoUrl,
        duration: duration,
        views: 0,
        preview: preview || undefined
      });
    }
    return items;
  },
  getStream: function(video) {
    return cherryFetch(video.url).then(function(html) {
      var quality = {};
      var url = '';
      var m;

      var chsM = html.match(/var\s+chs_object\s*=\s*(\{[\s\S]+?\});/);
      if (chsM) {
        try {
          var chs = JSON.parse(chsM[1]);
          var playerUrl = chs.urlPlayer || chs.url_player || '';
          if (playerUrl && playerUrl.indexOf('http') === 0) {
            if (/\.mp4/.test(playerUrl)) {
              return { url: playerUrl, quality: {} };
            }
            return cherryFetch(playerUrl).then(function(ihtml) {
              var iResult = extractStreams(ihtml);
              return iResult.url ? iResult : extractStreams(html);
            }).catch(function() { return extractStreams(html); });
          }
        } catch (e) {}
      }

      var srcRe = /<source\s([^>]+)>/gi;
      while ((m = srcRe.exec(html)) !== null) {
        var attrs = m[1];
        if (!/type="video\/mp4"/i.test(attrs)) continue;
        var srcM = /src="([^"]+)"/.exec(attrs);
        if (!srcM) continue;
        var labelM = /(?:res|label|title)="([^"]+)"/.exec(attrs);
        var lbl = labelM ? labelM[1] : (_kvsPickBest([srcM[1]]).quality['default'] ? 'default' : 'mp4');
        quality[lbl] = srcM[1];
        if (!url) url = srcM[1];
      }

      if (!url && !Object.keys(quality).length) {
        return extractStreams(html);
      }

      if (Object.keys(quality).length) {
        var best = Object.keys(quality).reduce(function(a, b) {
          return (parseInt(a, 10) || 0) >= (parseInt(b, 10) || 0) ? a : b;
        });
        url = quality[best];
      }

      return { url: url, quality: quality };
    }).catch(function() { return { url: '', quality: {} }; });
  }
}));

// ---- 16. Pornobolt ----
// 2026-10-07: sex.pornobolt.in times out from every egress (device, VPS, CF: 522); no live mirror
// among 20 candidate domains (pornobolt.xyz is an unrelated download site). Hidden like 24rolika —
// favorites/history for its cards still resolve through sourceById.
SOURCES.push(_kvsEngine({
    id: 'pornobolt',
    name: 'Pornobolt',
    disabled: true,
    host: 'sex.pornobolt.in',
    categoryFmt: 'https://sex.pornobolt.in/{slug}/{page}',
    catPageBase: 1, catPage1Omit: true, sortParam: 'sort',
    categories: _cats('russkoe-porno:Русские,incest:Инцест,zrelye:Зрелые,pickup:Пикап,kasting:Кастинг,vzroslye-s-molodymi:Взрослые с молодыми,molodenkie:Молоденькие,lyubitelskoe:Любительское,gruppovuha:Групповуха,anal:Анал,aziatki:Азиатки,latinki:Латинки,mezhrassovyj-seks:Межрассовый секс,tolstye:Толстые,sperma:Сперма,igrushki:Игрушки,krasotki:Красотки,lesbiyanki:Лесбиянки,minet:Минет,blondinki:Блондинки,bryunetki:Брюнетки,ryzhie:Рыжие,fetish-i-bdsm:Фетиш и БДСМ,bolshie-siski:Большие сиськи,bolshoj-chlen:Большой член,masturbaciya:Мастурбация,volosatye:Волосатые,dvojnoe-proniknovenie:Двойное проникновение,na-ulice:На улице,zhestkij-seks:Жесткий секс,china:Китайское,starushki:Старушки,milf:Милфа,korean:Корейское,granny:Бабушки,mama-druga:Мама друга,doiki:Дойки,huge-cock:Огромный член,shkola:Школа,big-ass:Большая жопа'),
    // 'date' = the site's bare homepage order (curl-verified: bare === ?sort=date,
    // and ?sort=mv differs). Default «Свежее» so page-1 lands on the newest feed,
    // not the old all-time-popular ?sort=mv. mv/mc kept after for opt-in.
    sorts: _cats('date:Свежее,mv:По популярности,mc:По комментариям'),
    // single-page search (site): /search/{q} takes no page param.
    searchUrl: function(query) {
        return 'https://sex.pornobolt.in/search/' + encodeURIComponent(query);
    },
    // BARE homepage (no ?sort=) = date order. The KVS engine appends ?sort={sorts[0].id}
    // → ?sort=date by default (≡ bare), or the user-chosen mv/mc.
    browseUrl: function(page) {
        return page > 1
            ? 'https://sex.pornobolt.in/' + page
            : 'https://sex.pornobolt.in/';
    },
    searchTotalPages: 1,
    hrefRxSrc: 'href="((?:https?://sex\\.pornobolt\\.in)?/video/([^/"]+)\\.html)"',
    idFromUrl: function(url, m) { return m[2]; },
    normalizeUrl: function(rawUrl) {
        return rawUrl.charAt(0) === '/' ? 'https://sex.pornobolt.in' + rawUrl : rawUrl;
    },
    // Models: /aktrisy index (36 models, relative /models/{name} links, name in
    // .dropdown-title, thumb in data-orig). Per-model /models/{name}/{page} cards.
    modelIndex: {
        url: function() { return 'https://sex.pornobolt.in/aktrisy'; },
        hrefRx: /href="((?:https?:\/\/sex\.pornobolt\.in)?\/models\/[^"\/]+)"/g,
        normalizeUrl: function(raw) {
            return raw.charAt(0) === '/' ? 'https://sex.pornobolt.in' + raw : raw;
        },
        nameRx: [/class="dropdown-title">([^<]+)</],
        // Featured cards lazy-load via data-orig; the rest expose the avatar as a
        // plain src= — try both so every card in the index gets a thumb.
        thumbRx: [/data-orig="(https?:\/\/[^"]+\.jpe?g)"/i, /(?:data-src|src)="(https?:\/\/[^"]+\.jpe?g)"/i],
        videosUrl: function(modelUrl, p) {
            var u = modelUrl.replace(/\/+$/, '');
            return p > 1 ? u + '/' + p : u;
        }
    },
    // after:900 (was 600) so the per-card duration block — <span class="vid-info
    // duration" itemprop="duration" content="PT…S">…</span> sits ~590-660 chars past
    // the href and was being truncated — is fully inside the chunk (min inter-card gap ~1174).
    chunkWindow: { before: 800, after: 900 },
    thumbRx: [
        /(?:data-src|src)="(https?:\/\/pbcdn\.tv\/pornobolt-kartinki\/huge-[^"]+\.jpe?g)"/i
    ],
    thumbFallback: function(id) {
        return 'https://pbcdn.tv/pornobolt-kartinki/huge-' + id + '.jpg';
    },
    titleRx: [
        /<(?:h\d|div)[^>]*class="[^"]*(?:title|name)[^"]*"[^>]*>([^<]+)<\//,
        /title="([^"]+)"/,
        /alt="([^"]+)"/
    ],
    pagesRx: function(html) {
        // Pager renders numbered links /{N}?sort=… (last visible page = real max),
        // e.g. <li class="dots">…<li><a href="/771?sort=mv">771</a>. The old
        // last/>>-adjacent regex missed them and returned a hardcoded 10. Collect all
        // numbered ?sort= links and take the max; return 0 on miss so _kvsPages falls
        // back to _derivePages(items.length, …) instead of capping at 10.
        var re = /\/(\d+)\?sort=/gi;
        var nums = [], m;
        while ((m = re.exec(html)) !== null) {
            var n = parseInt(m[1], 10);
            if (!isNaN(n)) nums.push(n);
        }
        return nums.length ? Math.max.apply(null, nums) : 0;
    },
    getStream: function(video) {
        return cherryFetch(video.url).then(function(html) {
            var pjRx = /Playerjs\s*\(\s*\{[^}]*?file\s*:\s*["']([^"']+)["']/i;
            var pm = pjRx.exec(html);
            if (pm) {
                var filePath = pm[1];
                var fileUrl = filePath.charAt(0) === '/' ? 'https://sex.pornobolt.in' + filePath : filePath;
                return { url: fileUrl, quality: {} };
            }
            var cdnRx = /['"]?(https?:\/\/pbcdn\.tv\/[^"'\s]+\.(?:mp4|m3u8))['"]/gi;
            var found = [], m;
            while ((m = cdnRx.exec(html)) !== null) {
                if (found.indexOf(m[1]) === -1) found.push(m[1]);
            }
            if (found.length) return _kvsPickBest(found);
            return extractStreams(html);
        }).catch(function() { return { url: '', quality: {} }; });
    }
}));

// ---- 8. CrocoTube ----
SOURCES.push(_kvsEngine({
    id: 'crocotube',
    name: 'CrocoTube',
    host: 'crocotube.com',
    categoryFmt: 'https://crocotube.com/categories/{slug}/{page}/',
    catPageBase: 1, catPage1Omit: true,
    categories: _cats('amateur:Amateur,anal:Anal,arab:Arab,asian:Asian,ass:Ass,babes:Babes,bbw:BBW,big-ass:Big ass,big-black-cock:Big black cock,big-cock:Big dick,big-tits:Big tits,blonde:Blonde,blowjob:Blowjob,brunette:Brunette,creampie:Creampie,cumshot:Cumshot,deepthroat:Deepthroat,double-penetration:Double penetration,ebony:Ebony,fake-tits:Fake tits,gangbang:Gangbang,granny:Granny,group-sex:Group sex,hairy:Hairy,handjob:Handjob,hardcore:Hardcore,hd:HD,indian:Indian,interracial:Interracial,japanese:Japanese,latina:Latina,mature:Mature,milf:MILF,mom:Mom,natural-tits:Natural tits,perfect-body:Perfect body,pov:POV,public:Public,pussy:Pussy,redhead:Redhead,russian:Russian,small-tits:Small tits,stockings:Stockings,teens:Teen,threesome:Threesome,webcam:Webcam'),
    sortMode: 'path',
    // GLOBAL feed «Свежее» = the bare /{page}/ root (browseUrl already serves latest).
    // globalLatestSort marks the sort id that maps to that bare root; any other sort
    // (e.g. most-popular) builds the path-based global feed /{sort}/{page}/.
    globalLatestSort: 'latest-updates',
    sorts: _cats('latest-updates:Свежее,most-popular:По популярности,top-rated:По рейтингу,longest:Длинные'),
    searchUrl: function(query, page) {
        return page > 1
            ? 'https://crocotube.com/search/' + page + '/?q=' + encodeURIComponent(query)
            : 'https://crocotube.com/search/1/?q=' + encodeURIComponent(query);
    },
    browseUrl: function(page) {
        return 'https://crocotube.com/' + (page || 1) + '/';
    },
    hrefRxSrc: 'href="(https?://crocotube\\.com/videos/[^"]+)"',
    // Pre-slice to the real listing container so the header mega-menu dropdown
    // (#menu-tab-free-videos "Last Added", identical on every page) isn't harvested
    // as ~19 duplicate cards. Start parsing at the first ct-videos-list.
    listScopeRx: /ct-videos-list/,
    idFromUrl: function(url) {
        return url.replace(/^https?:\/\/[^/]+\/videos\//, '').replace(/[^a-z0-9]/gi, '_');
    },
    // Models: /pornstars/ index (single-page, 5331 models inline). Per-model page
    // /pornstars/{slug}/ renders listing cards (reuse _kvsParseCards via browseByModel).
    modelIndex: {
        url: function() { return 'https://crocotube.com/pornstars/'; },
        hrefRx: /href="(https?:\/\/crocotube\.com\/pornstars\/[^"\/]+\/)"/g,
        nameRx: [/<span>([^<]+)<\/span>/, /alt="([^"]+)"/],
        thumbRx: [/(?:data-src|src)="(https?:\/\/[^"]+\.jpe?g)"/i],
        videosUrl: function(modelUrl, p) {
            var u = modelUrl.replace(/\/+$/, '');
            return p > 1 ? u + '/' + p + '/' : u + '/';
        }
    },
    chunkWindow: { before: 0, after: 1000 },
    thumbRx: [
        /(?:data-src|src)="(https?:\/\/img\d*-ct\.alphaxcdn\.com\/[^"]+)"/i,
        /(?:data-src|src)="([^"]+\.jpe?g)"/i
    ],
    titleRx: [
        /title="([^"]+)"/,
        /alt="([^"]+)"/,
        /<h\d[^>]*>([^<]+)<\/h\d>/
    ],
    pagesRx: function(html) {
        var m = /\/search\/(\d+)\/?["'][^>]*(?:last|>>)/i.exec(html) ||
                /\/(\d+)\/["'][^>]*(?:last|>>)/i.exec(html);
        return m ? (parseInt(m[1], 10) || 10) : 10;
    },
    getStream: function(video) {
        return cherryFetch(video.url).then(function(html) {
            var cdnRx = /['"]?(https?:\/\/cdn[^"'\s]*alphaxcdn\.com\/[^"'\s]+\.(?:mp4|m3u8))['"]/gi;
            var found = [], m;
            while ((m = cdnRx.exec(html)) !== null) {
                if (found.indexOf(m[1]) === -1) found.push(m[1]);
            }
            if (found.length) return _kvsPickBest(found);
            return extractStreams(html);
        }).catch(function() { return { url: '', quality: {} }; });
    }
}));

// ---- FPO.XXX (added v0.13.61, owner: «сайты, куда попадают и видео с OnlyFans») — KVS with renamed feed roots: newest
// /new-1/ (the home page is today's views; /latest-updates/ 404), sorted /popular-2/ + /top-2/ with ?sort_by= (/most-popular/
// /top-rated/ 404). 280 categories, ?sort_by= inside them. Search /search/{q-hyphens}/, page N ?from_videos=N (/2/ 404).
// Pages are cached one by one, so neighbours overlap — the grid dedups by id. Stream = flashvars LQ (480p, plain .mp4) / HQ
// (…_720p.mp4) on get_file → videosNN, IP-BOUND (the token carries the client IP): page and stream from one IP, as every
// KVS get_file site (native on Android; a proxied page takes its stream along). Research 2026-10-16, scratchpad/sites/fpoxxx.md.
SOURCES.push(_kvsEngine({
    id: 'fpoxxx',
    name: 'FPO.XXX',
    host: 'www.fpo.xxx',
    categoryFmt: 'https://www.fpo.xxx/categories/{slug}/{page}/',
    catPageBase: 1, catPage1Omit: true,
    categories: _cats('big-tits:Big Tits,big-ass:Big Ass,milf:MILF,anal:Anal,big-cock:Big Cock,hardcore:Hardcore,blowjobs:Blowjobs,big-natural-tits:Big Natural Tits,threesome:Threesome,bbc:BBC,lesbian:Lesbian,blonde:Blonde,interracial:Interracial,small-tits:Small Tits,babe:Babe,family:Family,brunettes:Brunette,teen:Teen,pov:POV,creampie:Creampie,handjob:Handjob,latina:Latina,cheating:Cheating,cumshots:Cumshots,double-penetration:Double Penetration,mature:Mature,facials:Facials,solo:Solo Girls,massage:Massage,ebony:Ebony,red-head:Red Head,old-young:Old and Young,masturbation:Masturbation,amateur:Amateur,asian:Asian,bbw:BBW,german:German,rough-sex:Rough Sex,gangbang:Gangbang,japanese:Japanese,squirting:Squirting,russian:Russian,stockings:Stockings,public:Public,homemade:Homemade,vintage:Vintage,fetish:Fetish,french:French'),
    sortedFeed: true,
    sortedFeedRoots: { rating: '/top-2/', other: '/popular-2/' },
    sorts: _cats('post_date:Свежее,video_viewed_week:Популярное за неделю,video_viewed_month:Популярное за месяц,video_viewed:По популярности,rating_week:Рейтинг за неделю,rating_month:Рейтинг за месяц,rating:По рейтингу,duration:Длинные,most_commented:По комментариям'),
    searchUrl: function (query, page) {
        var q = encodeURIComponent(String(query || '').trim().replace(/\s+/g, '-'));
        return 'https://www.fpo.xxx/search/' + q + '/' + (page > 1 ? '?from_videos=' + page : '');
    },
    browseUrl: function (page) {
        return page > 1 ? 'https://www.fpo.xxx/new-1/' + page + '/' : 'https://www.fpo.xxx/new-1/';
    },
    hrefRxSrc: 'href="(https://www\\.fpo\\.xxx/video/(\\d+)/[^"]+/)"',
    idFromUrl: function (url, m) { return 'fpo-' + (m && m[2] ? m[2] : url.replace(/[^0-9]/g, '')); },
    modelIndex: {
        url: function (p) { return p > 1 ? 'https://www.fpo.xxx/models-2/' + p + '/' : 'https://www.fpo.xxx/models-2/'; },
        hrefRx: /href="(https:\/\/www\.fpo\.xxx\/models\/[^"\/]+\/)"/g,
        nameRx: [/title="([^"]+)"/],
        thumbRx: [/src="(https:\/\/www\.fpo\.xxx\/contents\/models\/[^"]+\.jpg)"/]
    },
    stripBase64: true,
    chunkWindow: { before: 0, after: 1300 },
    thumbRx: [/data-original="(https?:[^"]+\.jpg)"/],
    titleRx: [/<strong class="title">\s*([^<]+?)\s*<\/strong>/, /title="([^"]+)"/, /alt="([^"]+)"/],
    pagesRx: /<li class="last"><a [^>]*data-parameters="[^"]*(?:from|from_albums):(\d+)"/,
    getStream: function (video) {
        return cherryFetch(video.url).then(function (html) {
            var r = _kvsFlashvarsQuality(html);
            // «LQ» = the plain .mp4 = 854x480 (ffprobe); «HQ» takes 720p from its file name in the reader
            if (r && r.quality && r.quality.LQ) { r.quality['480p'] = r.quality.LQ; delete r.quality.LQ; }
            return r;
        }).catch(function () { return { url: '', quality: {} }; });
    }
}));

// ---- OK.XXX + PornHat (added v0.13.61) — one network: a KVS backend in a custom skin. Newest = / then /N/ (?sort_by=
// post_date|video_viewed|rating|duration — the week / month sorts return an unsorted power-of-two id order, not offered);
// no categories → tags /tags/{slug}/{N}/ (?sort_by= inside); search /search/{q-hyphens}/{N}/ (%20 → 403). Cards: relative
// /video/{id}/ (ok.xxx) or /video/{slug}/ (pornhat), duration / views behind fa-clock-o / fa-eye, previews in
// data-preview-custom. The video page has no flashvars: its <source label=360p|480p|720p> get_file links all redirect to ONE
// multi-quality HLS master on cdn.privatehost.com whose URL has no «.m3u8» — the player would take it for an mp4, so the
// master is read and its variants (each «…/index-v1-a1.m3u8») become the quality map. Not IP-bound, CORS *, no Referer;
// links live ~2 h. Research 2026-10-16, scratchpad/sites/okxxx.md.
function _privatehostStream(video) {
    return cherryFetch(video.url).then(function (html) {
        var src = (html.match(/<source src="([^"]+get_file[^"]+)"/) || [])[1];
        if (!src) return extractStreams(html);
        return cherryFetch(src).then(function (master) {
            var quality = {}, best = '', bestH = 0, lines = String(master || '').split(/\r?\n/);
            for (var i = 0; i < lines.length - 1; i++) {
                var res = /RESOLUTION=\d+x(\d+)/.exec(lines[i]);
                if (!res) continue;
                var u = lines[i + 1].trim();
                // a master read through our proxy comes back with proxied variants: hand the player the CDN's own URL
                var inner = _isProxied(u) && /[?&]url=([^&]+)/.exec(u);
                if (inner) u = decodeURIComponent(inner[1]);
                if (!/^https?:/.test(u)) continue;
                var h = parseInt(res[1], 10);
                quality[h + 'p'] = u;
                if (h > bestH) { bestH = h; best = u; }
            }
            return best ? { url: best, quality: quality } : { url: src, quality: {} };
        });
    }).catch(function () { return { url: '', quality: {} }; });
}
function _okNetwork(id, name, origin, hrefRxSrc, idOf) {
    return _kvsEngine({
        id: id, name: name, host: origin.replace(/^https:\/\//, ''),
        categoryFmt: origin + '/tags/{slug}/{page}/',
        catPageBase: 1, catPage1Omit: true,
        categories: _cats('blowjob:Blowjob,big-tits:Big Tits,big-ass:Big Ass,big-cock:Big Cock,brunette:Brunette,blonde:Blonde,milf:MILF,amateur:Amateur,babe:Babe,masturbation:Masturbation,cumshot:Cumshot,curvy:Curvy,natural-tits:Natural Tits,small-tits:Small Tits,pussy-licking:Pussy Licking,handjob:Handjob,anal:Anal,pov:POV,skinny:Skinny,deep-throat:Deep Throat,asian:Asian,toys:Toys,japanese:Japanese,fetish:Fetish,lesbian:Lesbian,interracial:Interracial,petite:Petite,threesome:Threesome,solo:Solo,creampie:Creampie,lingerie:Lingerie,reality:Reality,rough:Rough,mature:Mature,mom:Mom,stockings:Stockings,redhead:Redhead,facial:Facial,latino:Latina,step-fantasy:Step Fantasy,ebony:Ebony,homemade:Homemade,hardcore:Hardcore,pornstar:Pornstar'),
        sorts: _cats('post_date:Свежее,video_viewed:По популярности,rating:По рейтингу,duration:Длинные'),
        searchUrl: function (query, page) {
            return origin + '/search/' + encodeURIComponent(String(query || '').trim().replace(/\s+/g, '-')) + '/' + (page > 1 ? page + '/' : '');
        },
        browseUrl: function (page) { return page > 1 ? origin + '/' + page + '/' : origin + '/'; },
        hrefRxSrc: hrefRxSrc,
        normalizeUrl: function (raw) { return origin + raw; },
        idFromUrl: function (url, m) { return idOf(m); },
        modelIndex: {
            url: function (p) { return origin + '/models/' + (p > 1 ? p + '/' : ''); },
            hrefRx: /href="(\/models\/(?!videos\/|updated\/|\d+\/)[a-z0-9-]+\/)"/g,
            nameRx: [/title="([^"]+)"/],
            thumbRx: [/data-original="([^"]+\.jpg)"/],
            videosUrl: function (modelUrl, p) {
                var u = /^https?:/.test(modelUrl) ? modelUrl : origin + modelUrl;
                return u.replace(/\/+$/, '') + '/' + (p > 1 ? p + '/' : '');
            }
        },
        stripBase64: true,
        chunkWindow: { before: 0, after: 3500 },
        thumbRx: [/data-original="(https?:[^"]+\.jpg)"/],
        // the chunk starts AT href=: «<a href=… title=» would read the NEXT card's title
        titleRx: [/^href="[^"]+" title="([^"]+)"/, /alt="([^"]+)"/],
        durationRx: /fa-clock-o"><\/i>\s*<span>([^<]+)</,
        viewsRx: /fa-eye"><\/i>\s*<span>([^<]+)</,
        previewRx: /data-preview-custom="([^"]+\.mp4[^"]*)"/,
        pagesRx: /class="pagination-last"><a href="[^"]*\/(\d+)\/"/,
        getStream: _privatehostStream
    });
}
SOURCES.push(_okNetwork('okxxx', 'OK.XXX', 'https://ok.xxx', 'href="(/video/(\\d+)/)"', function (m) { return 'okx-' + m[2]; }));
SOURCES.push(_okNetwork('pornhat', 'PornHat', 'https://www.pornhat.com', 'href="(/video/([a-z0-9-]+)/)"', function (m) { return 'phat-' + m[2]; }));

// ---- TNAFlix (added v0.13.61; the one researched site with OnlyFans uploads by name: «Amira_West_onlyfans_Sex.mp4») —
// plain HTML, no Cloudflare. Feeds /new | /featured | /toprated, page N = /{sort}/{N}; a category /{slug}/{most-recent|
// featured|top-rated}/{N}; search /search?what={q}&page={N}. Cards: <div data-vid data-num>…, full title in .video-title,
// lazy thumb data-src, duration .video-duration, hover clip data-trailer. Stream: <source src … size="1080|720|…"> mp4 in
// the page, NOT IP-bound, no Referer, token ~3 h. The page holds 48 related cards; performers at /profile/{slug}?page=N.
// Some site-rewritten titles are refusal text («I cannot assist with this request…») — such cards are dropped.
// Research 2026-10-16, scratchpad/sites/tnaflix.md.
var _TNA = 'https://www.tnaflix.com';
function _tnaCards(html, skipId) {
    var items = [], rx = /<div data-vid="(\d+)" data-num="[^>]*>([\s\S]*?)(?=<div data-vid="|<\/section>|$)/g, m;
    while ((m = rx.exec(html)) !== null) {
        var b = m[2], pick = function (r) { var x = r.exec(b); return x ? x[1] : ''; };
        var url = pick(/<a class="thumb[^"]*" href="([^"]+)"/), title = _decodeHtml(pick(/class="video-title[^"]*">\s*([\s\S]*?)\s*<\/a>/));
        if (!url || m[1] === skipId || /^i\s*(?:cannot|can(?:'|’)?t)\b/i.test(title)) continue;   // «I cant / can't / cannot assist…»
        var q = pick(/max-quality">([^<]+)</);
        items.push({ id: 'tna-' + m[1], source: 'tnaflix', title: title,
                     thumb: pick(/<img[^>]*?\bdata-src="(https?:\/\/[^"]+)"/) || pick(/<img[^>]*?\bsrc="(https?:\/\/[^"]+)"/),
                     url: url, duration: parseDur(pick(/video-duration">([\d:]+)</)), views: 0,
                     preview: _decodeHtml(pick(/data-trailer="([^"]+)"/)), hd: /2160/.test(q) ? '4K' : (/1080|720/.test(q) ? 'HD' : '') });
    }
    return items;
}
SOURCES.push({
    id: 'tnaflix',
    name: 'TNAFlix',
    host: 'tnaflix.com',
    cfg: {
        literalComma: true,
        sorts: _cats('new:Свежее,featured:По популярности,toprated:По рейтингу'),
        categories: _cats('amateur-porn:Amateur,anal-porn:Anal,asian-porn:Asian,babe-videos:Babes,bbw-porn:BBW,bdsm-porn:BDSM,big-boobs:Huge Tits,big-cock:Huge Cocks,blonde-porn:Blonde,blowjob-videos:Blowjobs,brunette-porn:Brunette,creampie-videos:Creampie,cum-videos:Cumshots,czech-porn:Czech,double-penetration:Double Penetration,ebony-porn:Ebony,euro-porn:Euro,facial-porn:Facial,feet-porn:Foot Fetish,fetish-videos:Fetish,gang-bang:Gang Bang,german-porn:German,granny-porn:Granny,group-sex:Group Sex,hairy-porn:Hairy,handjobs-porn:Handjobs,hardcore-porn:Hardcore,homemade-porn:Homemade,interracial-porn:Interracial,japanese-porn:Japanese,latina-porn:Latina,lesbian-porn:Lesbian,massage-porn:Massage,masturbation-videos:Masturbation,mature-porn:Mature,milf-porn:MILF,petite-porn:Petite,porn-stars:Porn Stars,pov-porn:POV,public-porn:Public,redhead-porn:Redhead,russian-porn:Russian,solo-porn:Solo,squirting-videos:Squirting,teen-porn:Teens (18+),threesome-sex:Threesome,toy-videos:Sex Toys,vintage-sex:Vintage,webcam-shows:Webcam,reality-porn:Reality')
    },
    browse: function (category, page, sort) {
        var p = page || 1, s = sort || 'new', url;
        if (category) url = _TNA + '/' + category + '/' + ({ 'new': 'most-recent', featured: 'featured', toprated: 'top-rated' }[s] || 'most-recent') + (p > 1 ? '/' + p : '');
        else url = _TNA + '/' + s + (p > 1 ? '/' + p : '');
        return cherryFetch(url).then(function (html) {
            var items = _tnaCards(html);
            return { items: items, total_pages: _derivePages(items.length, p, 40) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },
    search: function (query, page) {
        var p = page || 1;
        return cherryFetch(_TNA + '/search?what=' + encodeURIComponent(String(query || '').trim()).replace(/%20/g, '+') + (p > 1 ? '&page=' + p : '')).then(function (html) {
            var items = _tnaCards(html);
            return { items: items, total_pages: _derivePages(items.length, p, 40) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },
    getRelated: function (video) {
        if (!video || !video.url) return Promise.resolve([]);
        var own = (String(video.url).match(/video(\d+)/) || [])[1];
        return cherryFetch(video.url).then(function (html) { return _tnaCards(html, own).slice(0, 30); }).catch(function () { return []; });
    },
    getModels: function (page) {
        var p = page || 1;
        return cherryFetch(_TNA + '/pornstars' + (p > 1 ? '?page=' + p : '')).then(function (html) {
            var out = [], rx = /<a class="thumb bg-dark" href="(https:\/\/www\.tnaflix\.com\/profile\/[^"]+)">\s*<img[^>]*?src="([^"]+)"[\s\S]*?<div class="thumb-title">([^<]+)<\/div>/g, m;
            while ((m = rx.exec(html)) !== null) out.push({ url: m[1], thumb: m[2], name: _decodeHtml(m[3]).trim() });
            return out;
        }).catch(function () { return []; });
    },
    browseByModel: function (modelUrl, page) {
        var p = page || 1;
        return cherryFetch(String(modelUrl).split('?')[0] + (p > 1 ? '?page=' + p : '')).then(function (html) {
            var items = _tnaCards(html);
            return { items: items, total_pages: _derivePages(items.length, p, 40) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },
    getStream: function (video) {
        return cherryFetch(video.url).then(function (html) {
            var quality = {}, best = '', bestH = 0, rx = /<source src="([^"]+)" type="video\/mp4" size="(\d+)"/g, m;
            while ((m = rx.exec(html)) !== null) {
                var u = m[1].replace(/&amp;/g, '&'), h = parseInt(m[2], 10);
                quality[h + 'p'] = u;
                if (h > bestH) { bestH = h; best = u; }
            }
            return best ? { url: best, quality: quality } : extractStreams(html);
        }).catch(function () { return { url: '', quality: {} }; });
    }
});

// ---- 9. Huyamba — revived 2026-09-04 on the live mirror play.huyamba.mobi (fuq.huyamba.mobi
// is 404, huyamba.mobi leaks raw PHP). Plain KVS: listing /videos/?by={sort}&from={p} (`page=`
// is IGNORED — every page repeats page 1; only `from=` paginates), categories
// /categories/{slug}/videos/?from={p}, search /search/{q}/?from_videos={p}, hover clip in
// data-preview (webm). Stream = flashvars video_url/alt/alt2 = 480/720/1080; the v-acctoken
// is NOT IP-bound (device-issued token fetched via the VPS → 206). Mobile UAs are 302'd into
// the dead rt.huyamba.xyz, so the page is force-proxied on Android (see _ANDROID_FORCE_PROXY).
// All six sorts verified to reorder the feed and to apply inside categories (&by=).
// 2026-10-07: play.huyamba.mobi answers 404 everywhere; the same KVS skin lives on huyamba.tv
// (identical markup, opens natively from the device). Old favorites/history cards still carry
// play.huyamba.mobi URLs → _huyUrl rewrites them, so they keep playing. ----
function _huyUrl(u) { return String(u || '').replace(/^https?:\/\/(?:play|vintage)\.huyamba\.mobi\//, 'https://huyamba.tv/'); }   // vintage.: where huyamba.tv sends a desktop UA (2026-10-11)
SOURCES.push(_kvsEngine({
    id: 'huyamba',
    name: 'Huyamba',
    host: 'huyamba.tv',
    categoryFmt: 'https://huyamba.tv/categories/{slug}/videos/?from={page}',
    catPageBase: 1, catPage1Omit: false,
    sortParam: 'by',
    categories: _cats('russian-porn:Русское,porno-s-perevodom:С переводом,homemade-porn-videos:Домашнее,teen-porn:Молодые,anal-porn:Анал,blowjob-porn:Минет,granny-porn-videos:Зрелые,group-porn-videos:Групповое,lesbians-porn-videos:Лесбиянки,asian-porn-videos:Азиатки,interracial-porn-videos:Межрассовое,big-dick-porn:Большие члены,tolstushki-porn:Толстушки,skinny-porn:Худые,solo-striptease:Соло,sperm-squirt-porn:Сперма и сквирт,cuckold-porn:Куколд,bdsm-porn-videos:БДСМ,fisting-porn-videos:Фистинг,sex-toys-porn-videos:Игрушки,oral-porn-videos:Орал,public-porn-videos:На публике,hidden-cameras-porn-videos:Скрытая камера,full-porn-movies:Полнометражные,russian-porn-movies:Русские фильмы,classic-love-kisses-erotic:Классика,celebrities-porn-videos:Знаменитости,xxx-porn-parody:Пародии,erotic-movies-full:Эротика,vr-porn-videos:VR,horror:Ужасы,sex-mashines-porn-videos:Секс-машины'),
    sorts: _cats('video_viewed:По популярности,post_date:Свежее,rating:По рейтингу,duration:Длинные,most_favourited:По избранному,most_commented:По комментариям'),
    searchUrl: function (query, page) {
        var q = encodeURIComponent(query);
        return page > 1 ? 'https://huyamba.tv/search/' + q + '/?from_videos=' + page
                        : 'https://huyamba.tv/search/' + q + '/';
    },
    browseUrl: function (page) { return 'https://huyamba.tv/videos/?from=' + (page || 1); },
    hrefRxSrc: 'href="(https?://(?:play\\.huyamba\\.mobi|vintage\\.huyamba\\.mobi|huyamba\\.tv)/video/(\\d+)/)"',   // vintage.: the live mirror (2026-10-11)
    idFromUrl: function (url, m) { return 'huy-' + m[2]; },
    normalizeUrl: function (raw) { return _huyUrl(raw); },
    pageUrl: _huyUrl,
    // Card = <a class="card" href=… title=…><img data-original=… data-preview=…><div class="sticky">
    // <div class="box">1:41:31</div>…<div class="title">…</div><ul><li><svg #icon-eye/><span>92K</span>
    chunkWindow: { before: 0, after: 1400 },
    stripBase64: true,
    thumbRx: [/data-original="([^"?#]+\.jpe?g)/i, /data-webp="([^"?#]+)"/i],
    titleRx: [/^href="[^"]+"\s+title="([^"]+)"/, /<div class="title">([^<]+)</],
    previewRx: /data-preview="([^"]+\.webm[^"]*)"/i,
    durationRx: /<div class="box">\s*([\d:]+)\s*</,
    viewsRx: /#icon-eye"><\/use>\s*<\/svg>\s*<span>([^<]+)</,
    // KVS ajax pager: data-parameters="sort_by:…;from:N" — the largest N is the last page.
    pagesRx: function (html) {
        var rx = /data-parameters="[^"]*from:(\d+)"/g, m, max = 0;
        while ((m = rx.exec(html)) !== null) max = Math.max(max, parseInt(m[1], 10) || 0);
        return max;
    },
    getStream: function (video) {
        return cherryFetch(_huyUrl(video.url)).then(_kvsFlashvarsQuality)
            .catch(function () { return { url: '', quality: {} }; });
    }
}));

// KVS flashvars → {url, quality}: video_url / video_alt_url / video_alt_url2 are the
// 480p / 720p / 1080p files (labels verified against *_text on huyamba). Falls back to
// the generic extractStreams when a skin has no flashvars.
function _kvsFlashvarsQuality(html) {
    // The one KVS (kt_player) flashvars reader. A skin's own *_text label wins: a size ("360p", "HD 720")
    // is used as is; words rank without inventing a size — 3movs says «High Quality» / «Low Quality» and its
    // video_alt_url is the LOW file (*_lq.mp4), which the old hard-wired slot map called «720p» and played
    // as the best (640x360 on the TV, 2026-10-11). No label → the classic slot map 480p / 720p / 1080p.
    var slots = { video_url: '480p', video_alt_url: '720p', video_alt_url2: '1080p' }, texts = {};
    var tRe = /(video_url|video_alt_url\d*)_text\s*[=:]\s*['"]([^'"]+)['"]/g, tm;
    while ((tm = tRe.exec(html)) !== null) texts[tm[1]] = tm[2];
    // «…_redirect: '1'» = the site has no such file for a guest: kt_player sends the viewer to the site instead (lenkino /
    // ebembed 720p answers its video page, 2026-10-17) — and Lampa plays the highest rung, so it must not be offered
    var gone = {}, rRe = /(video_url|video_alt_url\d*)_redirect\s*[=:]\s*['"]1['"]/g, rm;
    while ((rm = rRe.exec(html)) !== null) gone[rm[1]] = 1;
    var varM = /(video_url|video_alt_url\d*)\s*[=:]\s*['"](https?:[^'"]+)['"]/g;
    var files = [], fm;
    while ((fm = varM.exec(html)) !== null) {
        if (gone[fm[1]]) continue;
        // a word label («HQ», fpo.xxx) takes the size the file name carries (…_720p.mp4)
        var t = texts[fm[1]] || '', size = (t.match(/(\d{3,4})\s*p?/) || [])[1] || (fm[2].match(/_(\d{3,4})p\.mp4/i) || [])[1];
        var low = /_lq\.mp4/i.test(fm[2]) || /low|\blq\b|\bsd\b/i.test(t);
        var label = size ? size + 'p' : (t || slots[fm[1]] || fm[1]);
        var rank = size ? parseInt(size, 10) : (t ? (low ? 1 : 2) : (parseInt(slots[fm[1]], 10) || 0));
        files.push({ label: label, url: fm[2], rank: rank });
    }
    if (!files.length) return extractStreams(html);
    // Best first: insertion order is the fallback ranking for labels without a size.
    files.sort(function (a, b) { return b.rank - a.rank; });
    var quality = {};
    files.forEach(function (f) { if (!quality[f.label]) quality[f.label] = f.url; });
    return { url: files[0].url, quality: quality };
}

// ---- 9b. Ebalovo (added v0.13.22) ----
// RU classic (also in Lampac/xsena). The brand domain www.ebalovo.porn 301s to the current
// mirror (wec.epalovo.com today) and every proxy/native fetch follows it, so URLs are built on
// the brand domain — a mirror move needs no code change; card links come back absolute on the
// mirror. Cards: <a href="…/video/{slug}/" data-eb="MM:SS;…"><img alt src=img.ebacdn.com…>
// <div class="item-title">. Sorts are path roots (/xxx-top/, /porno-online/, / = newest); inside
// a category the popular/best orders are a "-rating" slug suffix (/porno/{slug}-rating/{p}/).
// Search /search/{q}/{p}/ takes RU or EN. Stream = flashvars video_url/video_alt_url (480/720p)
// on video_file/…?v-acctoken (302 → *.ebacdn.com) — NOT IP-bound, no Referer check, but
// UA-BOUND: a token minted for a desktop UA 404s when fetched with the Android WebView UA, and
// the mobile mirror (mod.*, where the brand domain sends mobile UAs) mints tokens that 404
// outright. Hence on Android the page goes through the proxy (desktop UA) and the stream too
// (`androidProxyStream`); card/model URLs are normalised to the brand domain so every fetch hits
// the force-proxied host. No hover clips on the site. No pager markup → pages derive from fullness.
var _EB_BASE = 'https://www.ebalovo.porn';
var _EB_CARDS = {
    id: 'ebalovo',
    hrefRxSrc: 'href="(https?://[a-z0-9.-]+/video/([a-z0-9_-]+)/)"',
    // Mirror host → brand domain: mirror-proof favorites/history, and one host to force-proxy.
    normalizeUrl: function (raw) { return raw.replace(/^https?:\/\/[^/]+/, _EB_BASE); },
    idFromUrl: function (url, m) { return 'eb-' + m[2]; },
    chunkWindow: { before: 0, after: 900 },
    thumbRx: [/src="(https?:\/\/img\.ebacdn\.com\/[^"]+\.jpe?g)"/i],
    titleRx: [/<div class="item-title">\s*([^<]+?)\.?\s*<\/div>/, /alt="([^"]+)"/],
    durationRx: /data-eb="(\d+:[\d:]+);/
};
function _ebCards(html) { return _kvsParseCards(html, _EB_CARDS); }

function _ebUrl(category, page, sort) {
    var p = page || 1, s = sort || 'xxx-top', pg = p > 1 ? p + '/' : '';
    if (category) {
        if (s === 'xxx-top') return _EB_BASE + '/porno/' + category + '/' + pg + '?sort_by=video_viewed_month';   // = the feed's «xxx-top»
        return _EB_BASE + '/porno/' + category + (s === 'latest' ? '' : '-rating') + '/' + pg;
    }
    return _EB_BASE + (s === 'latest' ? '/' : '/' + s + '/') + pg;
}

SOURCES.push({
    id: 'ebalovo',
    name: 'Ebalovo',
    host: 'www.ebalovo.porn',
    // Stream tokens are UA-bound (desktop only) on a rotating mirror host → px() proxies the
    // stream on Android (see playVideo). The page is force-proxied via _ANDROID_FORCE_PROXY.
    androidProxyStream: true,
    cfg: { categories: _cats('a1-russian:Русское порно,a1-russian-amateur:Русское домашнее порно,a1-amateur:Домашнее порно,milfs:Зрелые,teen:Молодые,anal-videos:Анал,blowjob:Минет,big-tits:Большие сиськи,ass:Красивые попки,big-cock:Большой член,a1-stepmom:Мамки,group-porno:Групповой секс,a1-threesome:ЖМЖ,a1-2man-woman:МЖМ,gangbang:Ганг банг,lesbi-porno:Лесби,castings:Кастинг,pickups:Порно пикап,massage:Массаж,b1-masturbation:Мастурбация,b1-solo:Соло,a1-orgasm:Оргазм,cunni:Куни,handjob:Дрочка,hairy:Волосатые,stockings:В чулках,asian-porno:Азиатки,black:Негры,czech-porn:Чешское порно,bdsm-porn:БДСМ,rough-sex:Жёсткий секс,a1-sex-toys:Секс игрушки,pov:pov,webcam:Вебкамера,beautiful:Красивый секс,closeup:Крупным планом,a1-brunette:Брюнетки,a1-babe:Красивые,a1-natural-tits:Натуральные сиськи,a1-europe:Евро,a1-erotic:Эротика,big:Толстые,fun:Жесть'),
           sorts: _cats('xxx-top:По популярности,latest:Свежее,porno-online:Лучшее') },

    search: function (query, page) {
        var p = page || 1;
        // words joined by «-» as the site's own links do — a %20 in the path answers 403 (every multi-word query = 0)
        var url = _EB_BASE + '/search/' + encodeURIComponent(String(query).trim().replace(/\s+/g, '-')) + '/' + (p > 1 ? p + '/' : '');
        return cherryFetch(url).then(function (html) {
            var items = _ebCards(html);
            return { items: items, total_pages: _derivePages(items.length, p, 24) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    browse: function (category, page, sortId) {
        var p = page || 1;
        return cherryFetch(_ebUrl(category, p, sortId)).then(function (html) {
            var items = _ebCards(html);
            return { items: items, total_pages: _derivePages(items.length, p, 24) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    // «Похожие»: the video page renders a related block in the listing card markup.
    getRelated: _relatedFrom(_ebCards),

    getStream: function (video) {
        return cherryFetch(video.url).then(_kvsFlashvarsQuality)
            .catch(function () { return { url: '', quality: {} }; });
    },

    // Models: /female-models/{p}/ index (30/page) — <a href="…/models/{slug}/" title=RU-name>
    // <img data-srcset=avatar alt=Name>; a model's videos are listing-identical cards at /models/{slug}/{p}/.
    getModels: function (page) {
        var p = page || 1;
        return cherryFetch(_EB_BASE + '/female-models/' + (p > 1 ? p + '/' : '')).then(function (html) {
            return _parseModelIndex(html, {
                window: 700,
                hrefRx: /href="(https?:\/\/[a-z0-9.-]+\/models\/[a-z0-9_-]+\/)"/g,
                normalizeUrl: _EB_CARDS.normalizeUrl,
                nameRx: [/alt="([^"]+)"/, /title="([^"]+)"/],
                thumbRx: [/data-srcset="(https?:\/\/[^"\s]+)"/, /data-src="(https?:\/\/[^"]+)"/]
            });
        }).catch(function () { return []; });
    },

    browseByModel: function (modelUrl, page) {
        var p = page || 1;
        var url = modelUrl.replace(/\/+$/, '') + '/' + (p > 1 ? p + '/' : '');
        return cherryFetch(url).then(function (html) {
            var items = _ebCards(html);
            return { items: items, total_pages: _derivePages(items.length, p, 24) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    }
});

// ---- 9c. Porno666 (added v0.13.23) ----
// RU KVS site on the brand host porno666.link (mirrors wwwp.porno666.news / x.porno666.fo also
// exist — card + model links are normalised to the brand host). It is the farm behind ebun's
// 666-emded.com embeds, with the same stream policy: get_file tokens are IP-bound AND the CDN
// (nl2.videofile.me) 403s any foreign Referer → on Android the page and the stream (same host)
// go through the proxy (CF; stand: CF-minted token streams via CF → 206). Feed sorts are root
// paths (/most-popular/, /top-rated/, /latest-updates/); category pages reject the /{sort}/
// segment but honour ?sort_by= (KVS vocabulary) → catSortQuery. Flashvars label their files
// 360/480/720 (video_url_text …) — _kvsFlashvarsQuality reads those labels.
SOURCES.push(_kvsEngine({
    id: 'porno666',
    name: 'Porno666',
    host: 'porno666.link',
    sortMode: 'path', globalLatestSort: 'latest-updates',
    categoryFmt: 'https://porno666.link/categories/{slug}/{page}/',
    catPageBase: 1, catPage1Omit: true,
    catSortQuery: { 'most-popular': 'video_viewed', 'top-rated': 'rating', 'latest-updates': 'post_date' },
    categories: _cats('masturbaciya:Мастурбация,orgazmy:Оргазмы,massaj:Массаж,negry:Негры,porno-vk:Порно ВК,mamki:Мамки,chulki-i-kolgotki:Чулки и колготки,bolshie-chleny:Большие члены,blondinki:Блондинки,bolshie-siski:Большие сиськи,analnyy-seks:Анал,domashnee-i-chastnoe:Домашнее порно,zrelye:Зрелые,tolstye:Толстые,ryjie:Рыжие,molodye:Молодые,ne-postanovochnoe:Не постановочное,russkoe:Русское порно,studenty:Студенты,jeny:Жены,spyashchie:Спящие,hudye:Худые,jopy:Жопы,bryunetki:Брюнетки,rakom:Раком,seks-vtroem:Секс втроем,igrushki:Игрушки,svingery:Свингеры,strapon:Страпон,minet:Минет,sperma:Сперма,izmena:Измена,volosatye:Волосатые,pikap:Пикап,gruppovoe:Групповое,porno-film:Порно фильмы,jestkoe:Жесткое,aziatki:Азиатки,kasting:Кастинг,pyanye:Пьяные,yaponskoe:Японское,bdsm:БДСМ'),
    sorts: _cats('most-popular:По популярности,latest-updates:Свежее,top-rated:По рейтингу'),
    searchUrl: function (query, page) {
        var q = encodeURIComponent(query);
        return page > 1 ? 'https://porno666.link/search/' + q + '/' + page + '/' : 'https://porno666.link/search/' + q + '/';
    },
    browseUrl: function (page) {
        return page > 1 ? 'https://porno666.link/latest-updates/' + page + '/' : 'https://porno666.link/latest-updates/';
    },
    hrefRxSrc: 'href="(https?://[a-z0-9.-]*porno666[a-z0-9.-]*/video/(\\d+)/)"',
    normalizeUrl: function (raw) { return raw.replace(/^https?:\/\/[^/]+/, 'https://porno666.link'); },
    idFromUrl: function (url, m) { return 'p666-' + m[2]; },
    // Card: <a href=…/video/{id}/ title=…><img data-original=… data-preview=…mp4><div class="duration">
    // <div class="views"><strong class="title">
    chunkWindow: { before: 0, after: 900 },
    stripBase64: true,
    thumbRx: [/data-original="([^"?#]+\.jpe?g)/i, /src="(https?:\/\/[^"?#]+\.jpe?g)/i],
    titleRx: [/<strong class="title">\s*([^<]+?)\s*<\/strong>/, /^href="[^"]+" title="([^"]+)"/],
    modelIndex: {
        url: function (p) { return p > 1 ? 'https://porno666.link/models/' + p + '/' : 'https://porno666.link/models/'; },
        hrefRx: /href="(https?:\/\/[a-z0-9.-]*porno666[a-z0-9.-]*\/models\/[a-z0-9-]+\/)"/g,
        normalizeUrl: function (raw) { return raw.replace(/^https?:\/\/[^/]+/, 'https://porno666.link'); },
        nameRx: [/title="([^"]+)"/, /alt="([^"]+)"/],
        thumbRx: [/src="(https?:\/\/[^"]+\.jpe?g)"/i]
    },
    // The video page no longer carries the player (2026-10-07: no flashvars on any route — the
    // generic fallback then picked a sidebar card's *_preview2.mp4, i.e. a clip of ANOTHER video).
    // The same-domain embed page /embed/{id} still has the full flashvars (360p…), 6 KB.
    getStream: function (video) {
        var id = (String(video.url || '').match(/\/video\/(\d+)/) || [])[1];
        var embed = id ? 'https://porno666.link/embed/' + id : video.url;
        return cherryFetch(embed).then(_kvsFlashvarsQuality)
            .catch(function () { return { url: '', quality: {} }; });
    }
}));

// ---- 9d. Lenkino (added v0.13.23) ----
// Same "len" family as ebalovo: the brand domain www.lenkino.adult 301s to the current mirror
// (wes.lenkino.adult today; mobile UAs are sent to mob.lenkino.love, whose stream tokens 404),
// so URLs are built on the brand domain and card/model links are normalised back to it.
// Cards: <a href="…/{id}" class="len_pucl"><img src=img.lencdn.com… alt=…><div class="itm-dur">
// <div class="itm-tit">. Feeds: / (newest, page/{p}), /top-porno (page/{p}); categories /{slug}
// (page/{p}, no sorts); search /search/{q}/page/{p}; pornstars /pornstars (page/{p}) →
// /pornstar/{slug} (page/{p}). Stream = flashvars video_url/video_alt_url (480/720p) on
// video_file/… — not IP-bound, but UA-BOUND (404 with the WebView UA) and a foreign Referer is
// answered with a decoy ad clip → page force-proxied on Android + `androidProxyStream`.
var _LK_BASE = 'https://www.lenkino.adult';
var _LK_CARDS = {
    id: 'lenkino',
    // Video links are the only host-root numeric paths (/{id}); pager links carry /page/.
    hrefRxSrc: 'href="(https?://[a-z0-9.-]+/(\\d+))"',
    normalizeUrl: function (raw) { return raw.replace(/^https?:\/\/[^/]+/, _LK_BASE); },
    idFromUrl: function (url, m) { return 'lk-' + m[2]; },
    chunkWindow: { before: 0, after: 900 },
    thumbRx: [/src="(https?:\/\/img\.lencdn\.com\/[^"]+\.jpe?g)"/i],
    titleRx: [/<div class="itm-tit">\s*([^<]+?)\s*<\/div>/, /alt="([^"]+)"/],
    durationRx: /class="itm-dur[^"]*">\s*([\d:]+)/
};
// Drop thumb-less matches: the footer's RTA link (/2257) is the only host-root numeric path that is not a card.
function _lkCards(html) { return _kvsParseCards(html, _LK_CARDS).filter(function (v) { return !!v.thumb; }); }

function _lkUrl(category, page, sort) {
    var p = page || 1, pg = p > 1 ? '/page/' + p : '';
    if (category) return _LK_BASE + '/' + category + ((sort || 'top') === 'latest' ? '' : '-top') + pg;   // «Топовые» tab = /{slug}-top
    return _LK_BASE + ((sort || 'top') === 'top' ? '/top-porno' : '') + (pg || (sort === 'latest' ? '/' : ''));
}

SOURCES.push({
    id: 'lenkino',
    name: 'Lenkino',
    host: 'www.lenkino.adult',
    androidProxyStream: true,
    cfg: { categories: _cats('a1-russian:Русское порно,milf-porn:Порно зрелых,stepmom:Мачеха,anal-porno:Анал,big-tits:Большие сиськи,lesbi:Лесби,group-videos:Групповуха,pov:pov,porno-bdsm:БДСМ,webcam:Вебкамера,gangbang:Ганг банг,threesome:ЖМЖ,beautiful:Красивый секс,erotic:Эротика,amateur-porno:Домашнее порно,casting:Кастинг,cunnilingus:Куни,massage:Массаж,masturbation:Мастурбация,blowjob:Минет,solo:Соло,rough-sex:Хардкор,2man-woman:МЖМ,czech-porno:Чешское порно,russian-amateur:Русское домашнее порно,teen:Молодые,old-and-young:Старые с молодыми,students:Студенты,asian:Азиатки,exgfs:Секс с бывшей,mistress:Госпожа,latina:С латинками,nurse:Медсестра,bride:С невестой,secretary:Секретарша,babysitter:Няня,cheerleader:Черлидерша,schoolgirl:Студентка,slave:Секс-рабыня,maid:Горничная,teacher-milf:Учительница,indianka:Индианка'),
           sorts: _cats('top:По популярности,latest:Свежее') },

    search: function (query, page) {
        var p = page || 1;
        // words joined by «-» as the site's own links do — a %20 in the path answers 403 (every multi-word query = 0)
        var url = _LK_BASE + '/search/' + encodeURIComponent(String(query).trim().replace(/\s+/g, '-')) + (p > 1 ? '/page/' + p : '');
        return cherryFetch(url).then(function (html) {
            var items = _lkCards(html);
            return { items: items, total_pages: _derivePages(items.length, p, 36) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    browse: function (category, page, sortId) {
        var p = page || 1;
        return cherryFetch(_lkUrl(category, p, sortId)).then(function (html) {
            var items = _lkCards(html);
            return { items: items, total_pages: _derivePages(items.length, p, 36) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    // the page renders the «Порно от студии» tab (same studio — no shared words); «Похожее порно» is the same KVS block
    // with mode_related=3 (async block URL, checked 2026-10-11); the page itself stays the fallback
    getRelated: function (video) {
        if (!video || !video.url) return Promise.resolve([]);
        var u = video.url.split('#')[0];
        return cherryFetch(u + (u.indexOf('?') >= 0 ? '&' : '?') + 'mode=async&function=get_block&block_id=list_videos_related_videos&mode_related=3')
            .then(function (html) { var items = _lkCards(html); return items.length ? items : _relatedFrom(_lkCards)(video); })
            .then(function (items) { return items.filter(function (v) { return v.url !== video.url; }).slice(0, 20); })
            .catch(function () { return _relatedFrom(_lkCards)(video); });
    },

    getStream: function (video) {
        return cherryFetch(video.url).then(function (html) {
            // newer videos carry no flashvars: the player is an embed (www.ebembed.in/embed/{id}/, ebalovo's engine)
            var embed = !/video_url\s*[=:]/.test(html) && (html.match(/<iframe src="(https?:\/\/[^"]+\/embed\/\d+\/?)"/) || [])[1];
            return embed ? cherryFetch(embed, video.url).then(_kvsFlashvarsQuality) : _kvsFlashvarsQuality(html);
        }).catch(function () { return { url: '', quality: {} }; });
    },

    getModels: function (page) {
        var p = page || 1;
        return cherryFetch(_LK_BASE + '/pornstars' + (p > 1 ? '/page/' + p : '')).then(function (html) {
            return _parseModelIndex(html, {
                window: 700,
                hrefRx: /href="(https?:\/\/[a-z0-9.-]+\/pornstar\/[a-z0-9_-]+)"/g,
                normalizeUrl: _LK_CARDS.normalizeUrl,
                nameRx: [/alt="([^"]+)"/, /<div class="itm-tit">\s*([^<]+?)\s*</],
                thumbRx: [/src="(https?:\/\/img\.lencdn\.com\/[^"]+\.jpe?g)"/i]
            });
        }).catch(function () { return []; });
    },

    browseByModel: function (modelUrl, page) {
        var p = page || 1;
        var url = modelUrl.replace(/\/+$/, '') + (p > 1 ? '/page/' + p : '');
        return cherryFetch(url).then(function (html) {
            var items = _lkCards(html);
            return { items: items, total_pages: _derivePages(items.length, p, 36) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    }
});

// ---- 9e. Pornobriz (added v0.13.23) ----
// RU site with its own engine and plain relative markup: <div class="thumb_main"><a href="/video/{slug}/"
// rel="bookmark"><video data-preview=…mp4><img data-original="/content/screen/…jpg" alt=…>
// <div class="t-hd">FULL HD</div><div class="duration"><div class="th-title">. Sorts are roots
// (/new/, /top/, /best/ + page{p}/), categories /{slug}/page{p}/, search /search/{q}/ (single
// page), models /stars/page{p}/ → /models/{slug}/page{p}/. Stream = <source src=… size=1080|720|
// 480|240> on the page host (302 → idcdn/cdngu CDNs) — no IP/UA/Referer binding (a listed
// quality can be missing on the CDN → 404, the player falls back); mobile UAs get the
// m.pornobriz.cloud mirror with the same markup. See the androidProxyStream note below.
var _PB_BASE = 'https://pornobriz.com';
function _pbAbs(u) { return u && u.charAt(0) === '/' ? _PB_BASE + u : u; }
var _PB_CARDS = {
    id: 'pornobriz',
    hrefRxSrc: 'href="(/video/([a-z0-9_-]+)/)" rel="bookmark"',
    normalizeUrl: _pbAbs,
    idFromUrl: function (url, m) { return 'pb-' + m[2]; },
    chunkWindow: { before: 0, after: 900 },
    stripBase64: true,
    thumbRx: [/data-original="(\/content\/screen\/[^"]+\.jpe?g)"/i],
    titleRx: [/<div class="th-title">\s*([^<]+?)\s*<\/div>/, /alt="([^"]+)"/],
    previewRx: /data-preview="([^"]+\.mp4)"/
};
function _pbCards(html) {
    return _kvsParseCards(html, _PB_CARDS).map(function (v) { v.thumb = _pbAbs(v.thumb); return v; });
}

function _pbUrl(category, page, sort) {
    var p = page || 1, pg = p > 1 ? 'page' + p + '/' : '';
    if (category) return _PB_BASE + '/' + category + '/' + ((sort || 'top') === 'new' ? '' : 'popular/') + pg;   // only «Новое / Популярное» there
    return _PB_BASE + '/' + (sort || 'top') + '/' + pg;
}

SOURCES.push({
    id: 'pornobriz',
    name: 'Pornobriz',
    host: 'pornobriz.com',
    // The page is fine natively, but the WebView's media stack rejects the CDN's direct
    // response (MEDIA_ELEMENT_ERROR "Format error" on both the mirror and the final
    // s12.idcdn.top URL, while curl gets a clean 206 video/mp4) — through the proxy the
    // same file plays (stand: inner player currentTime 17 s). px() proxies the stream.
    androidProxyStream: true,
    cfg: { categories: _cats('asian:Азиатки,anal:Анальный секс,bdsm:БДСМ,blonde:Блондинки,big_ass:Большая жопа,big_tits:Большие сиськи,big_dick:Большой член,shaved:Бритая киска,brunette:Брюнетки,clothes:В одежде,hairy:Волосатые киски,swallow:Глотают сперму,deepthroat:Глубокая глотка,group:Групповой секс,double_penetration:Двойное проникновение,long_hair:Длинноволосые девушки,wanking:Дрочат,hardcore:Жесткий секс,ffm:ЖМЖ порно,toys:Игрушки,kazakh:Казашки,cumshot:Камшот,cum_in_mouth:Кончают в рот,perfect_ass:Красивая задница,lingerie:Красивое белье,beautiful:Красивые девушки,beautiful_tits:Красивые сиськи,close_up:Крупным планом,pussy_licking:Кунилингус,lesbian:Лесбиянки,amateur:Любительское порно,petite:Маленькие девушки,small_tits:Маленькие сиськи,milf:Мамочки,masturbation:Мастурбация,interracial:Межрасовое,mfm:МЖМ порно,cute:Милашки,blowjob:Минет,seks-molodye:Молодые,outdoor:На природе,public:На публике,riding:Наездницы,ebony:Негритянки,orgasm:Оргазм,pov:От первого лица,peeing:Писают,kissing:Поцелуи,gagging:Рвотные позывы,reality:Реальный секс,rimming:Римминг,romantic:Романтическое,russian:Русское порно,redhead:Рыжие,japanese:С японками,threesome:Секс втроем,doggystyle:Секс раком,babe:Симпатичные,squirting:Сквиртинг,solo_girl:Соло девушек,creampie:Сперма в жопе,cum_on_tits:Сперма на груди,facial:Сперма на лице,strap-on:Страпон,striptease:Стриптиз,black-haired:Темноволосые,fetish:Фетиш,fingering:Фингеринг,fisting:Фистинг,skinny:Худые девушки'),
           sorts: _cats('top:По рейтингу,new:Свежее,best:По популярности') },   // the site: /top/ «Рейтинговое», /best/ «Популярное»

    // The site's search is a single page (no pager) — 30 best matches.
    search: function (query) {
        var url = _PB_BASE + '/search/' + encodeURIComponent(query) + '/';
        return cherryFetch(url).then(function (html) {
            return { items: _pbCards(html), total_pages: 1 };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    browse: function (category, page, sortId) {
        var p = page || 1;
        return cherryFetch(_pbUrl(category, p, sortId)).then(function (html) {
            var items = _pbCards(html);
            return { items: items, total_pages: _derivePages(items.length, p, 42) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    getRelated: _relatedFrom(_pbCards),

    getStream: function (video) {
        return cherryFetch(video.url).then(function (html) {
            var rx = /<source src="([^"]+\.mp4)"[^>]*size="(\d+)"/g, m, quality = {};
            while ((m = rx.exec(html)) !== null) quality[m[2] + 'p'] = m[1];
            var best = bestQualityUrl(quality);
            return best ? { url: best, quality: quality } : extractStreams(html);
        }).catch(function () { return { url: '', quality: {} }; });
    },

    getModels: function (page) {
        var p = page || 1;
        return cherryFetch(_PB_BASE + '/stars/' + (p > 1 ? 'page' + p + '/' : '')).then(function (html) {
            return _parseModelIndex(html, {
                window: 500,
                hrefRx: /href="(\/models\/[^"\/]+\/)" rel="bookmark"/g,
                normalizeUrl: _pbAbs,
                nameRx: [/title="([^"]+)"/, /alt="([^"]+)"/],
                thumbRx: [/data-original="(\/models\/(?!no_screen)[^"]+\.jpe?g)"/i]
            }).map(function (mdl) { mdl.thumb = _pbAbs(mdl.thumb); return mdl; });
        }).catch(function () { return []; });
    },

    browseByModel: function (modelUrl, page) {
        var p = page || 1;
        var url = modelUrl.replace(/\/+$/, '') + '/' + (p > 1 ? 'page' + p + '/' : '');
        return cherryFetch(url).then(function (html) {
            var items = _pbCards(html);
            return { items: items, total_pages: _derivePages(items.length, p, 42) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    }
});

// VePorn removed — veporn.net returns 504 (site dead)

// ---- 11. Ebun ----
SOURCES.push({
    id: 'ebun',
    name: 'Ebun',
    host: 'www1.ebun.tv',
    cfg: { categories: _cats('russkoe:Русское,molodye:Молодые,zrelye:Зрелые,mamki:Мамки,anal:Анал,minet:Минет,domashnee:Домашнее,krasivye-devushki:Красивые девушки,bryunetki:Брюнетки,blondinki:Блондинки,bolshie-siski:Большие сиськи,bolshie-chleny:Большие члены,jopy:Жопы,hudye:Худые,chulki-i-kolgotki:Чулки и колготки,ot-pervogo-lica:От первого лица,seks-vtroem:Секс втроем,gruppovoe:Групповое,kasting:Кастинг,kasting-vudmana:Кастинг Вудмана,studenty:Студенты,izmena:Измена,jeny:Жены,jmj:ЖМЖ,mjm:МЖМ,negry:Негры,mejrassovoe:Межрассовое,aziatki:Азиатки,latinki:Латинки,eblya:Ебля,rakom:Раком,krempay:Кремпай,sperma:Сперма,glubokaya-glotka:Глубокая глотка,skvirting:Сквиртинг,bdsm:БДСМ,fetish:Фетиш,masturbaciya:Мастурбация,pikap:Пикап,za-dengi:За деньги'), sorts: _cats('most-popular:По популярности,new:Свежее,top-rated:По рейтингу') },

    search: function (query, page) {
        var p = page || 1;
        // KVS path search /search/{q}/{p}/ — the old /search/?s= was IGNORED (returned the
        // same generic list for any query). Stand-verified: 83% title match, page 2 disjoint.
        var url = 'https://www1.ebun.tv/search/' + encodeURIComponent(query) + '/' + (p > 1 ? p + '/' : '');
        return cherryFetch(url).then(function (html) {
            var items = _ebunCards(html);
            return { items: items, total_pages: _derivePages(items.length, p, 24) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    browse: function (category, page, sort) {
        var p = page || 1;
        // Sort is a KVS path segment after the slug: /categories/{slug}/{sort}/{page}/
        // Default = most-popular (По популярности).
        var s = sort || 'most-popular';
        // NO-category branch uses path pagination — the site ignores ?page=N.
        var url = category
            ? _buildCatUrl('https://www1.ebun.tv/categories/{slug}/' + s + '/{page}/', category, p, 1, true)
            : ({ 'most-popular': 1, 'top-rated': 1 }[sort])   // the feed ignored the sort; bare /most-popular/ is id order
              ? _kvsSortedFeedUrl('https://www1.ebun.tv', sort === 'top-rated' ? 'rating' : 'video_viewed', p)
            : (p > 1 ? 'https://www1.ebun.tv/latest-updates/' + p + '/' : 'https://www1.ebun.tv/latest-updates/');
        return cherryFetch(url).then(function (html) {
            var items = _ebunCards(html);
            return { items: items, total_pages: _ebunPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    // Models: /models/ index lists real model links /models/{slug}/ (excluding
    // single-letter section nav and /{xx}-model/total-videos/ country filters).
    // Per-model /models/{slug}/ renders listing cards (reuse _ebunCards). Model
    // pages appear single-page (/{slug}/2/ → 404), so total_pages derives small.
    getModels: function () {
        return cherryFetch('https://www1.ebun.tv/models/').then(function (html) {
            return _parseModelIndex(html, {
                hrefRx: /href="(https?:\/\/www1\.ebun\.tv\/models\/[^"]+\/)"/g,
                exclude: function (url) {
                    return /\/models\/[A-Za-z0-9]\/$/.test(url) || /\/total-videos\//.test(url);
                },
                nameRx: [/title="([^"]+)"/],
                thumbRx: [/(?:data-src|src)="(https?:\/\/[^"]+\.(?:jpe?g|webp|png))"/i]
            });
        }).catch(function () { return []; });
    },

    browseByModel: function (modelUrl, page) {
        var p = page || 1;
        var u = modelUrl.replace(/\/+$/, '');
        var url = p > 1 ? u + '/' + p + '/' : u + '/';
        return cherryFetch(url).then(function (html) {
            var items = _ebunCards(html);
            return { items: items, total_pages: _ebunPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    // KVS related list (#list_videos_related_videos, «Похожие порно видео»).
    getRelated: _relatedSection(function (h) { return _ebunCards(h); },
        /id="list_videos_related_videos"/, /<footer|id="list_videos_(?!related)/),

    getStream: function (video) {
        // ebun labels the FULL file with a bare 'mp4' key (no res → bestQualityUrl
        // ranks it 0) and a smaller file as '360p' → bestQualityUrl wrongly picks 360.
        // When the bare full file is present the map keeps ONLY it (playVideo plays the map's
        // best entry); otherwise the map is passed through unchanged.
        function ebunMap(quality) {
            var keys = Object.keys(quality || {});
            for (var i = 0; i < keys.length; i++) {
                if (!/\d{3,4}/.test(keys[i])) { var full = {}; full[keys[i]] = quality[keys[i]]; return full; } // bare/unlabeled = full file
            }
            return quality || {};
        }
        return cherryFetch(video.url).then(function (html) {
            var iframeM = /src="(https?:\/\/666-emded\.com\/embed\/[^"]+)"/i.exec(html);
            if (iframeM) {
                return cherryFetch(iframeM[1]).then(function (ihtml) {
                    var result = extractStreams(ihtml);
                    if (result.url || Object.keys(result.quality).length) {
                        var qm = ebunMap(result.quality);
                        return { url: bestQualityUrl(qm) || result.url, quality: qm };
                    }
                    return { url: '', quality: {} };
                }).catch(function () { return { url: '', quality: {} }; });
            }
            var res = extractStreams(html);
            var qm2 = ebunMap(res.quality);
            return { url: bestQualityUrl(qm2) || res.url, quality: qm2 };
        }).catch(function () { return { url: '', quality: {} }; });
    }
});

function _ebunCards(html) {
    var items = [];
    // ebun moved its video cards to a new domain (x.ebun.top) while the listing page stays
    // on www1.ebun.tv — match any ebun host so card links keep resolving across mirror changes.
    var hrefRx = /href="(https?:\/\/[a-z0-9.-]*ebun[a-z0-9.-]*\/videos\/(\d+)\/)"/g;
    var seen = {};
    var m;
    while ((m = hrefRx.exec(html)) !== null) {
        var videoUrl = m[1];
        var id = m[2];
        if (seen[id]) continue;
        seen[id] = true;

        // Look only FORWARD from href. Window 1100: the duration/views meta block
        // (<div class="meta-time">) sits at ~+950 from the href — the old 900 cap
        // clipped it, so listing AND model cards lost their duration overlay.
        var chunk = html.slice(m.index, m.index + 1100);

        var thumb = _attr(chunk, /(?:data-src|src)="([^"]+\.jpe?g)"/i) ||
                    _attr(chunk, /(?:data-src|src)="([^"]+\.(?:webp|png))"/i);

        var title = _decodeHtml(
            _attr(chunk, /<div[^>]*class="[^"]*item-title[^"]*"[^>]*>([^<]+)<\/div>/) ||
            _attr(chunk, /alt="([^"]+)"/) ||
            _attr(chunk, /title="([^"]+)"/)
        );
        if (!title) title = _titleFromUrl(videoUrl);

        // Duration/views render as <div class="meta-time"><span.../>28:50</div> —
        // an inner <span> icon precedes the value, so skip leading tags before the
        // captured text (the bare >([^<]+)< form matched the empty span instead).
        var duration = parseDur(_attr(chunk, /class="[^"]*(?:duration|time)[^"]*"[^>]*>(?:\s*<[^>]+>)*\s*([^<]+)</));
        var views    = parseViews(_attr(chunk, /class="[^"]*views?[^"]*"[^>]*>(?:\s*<[^>]+>)*\s*([^<]+)</));

        if (title || thumb) {
            items.push({ id: id, source: 'ebun', title: title, thumb: thumb, url: videoUrl, duration: duration, views: views });
        }
    }
    return items;
}

function _ebunPages(html, page, itemsLen) {
    var m = /[?&]page=(\d+)["'][^>]*(?:last|>>)/i.exec(html);
    if (m) return parseInt(m[1], 10) || _derivePages(itemsLen, page, 30);
    // Regex miss: derive from batch fullness (~30 cards/page) instead of a hardcoded cap.
    return _derivePages(itemsLen, page, 30);
}

// ---- 12. LenPorno ----
SOURCES.push({
    id: 'lenporno',
    name: 'LenPorno',
    host: 'www.lenporno.net',
    // Feed sorts are root paths (the site's own nav). Categories sort only through a session cookie (?sort=N answers 301
    // + SID cookie → the proxy, without a jar, always got the newest list) — a category stays newest whatever the sort.
    cfg: { sorts: _cats('hdvideo:Свежее,most-popular:Популярное за неделю,the-best:Лучшее за неделю'), catSorts: [] /* a category page has no sort */, categories: _cats('russkoye:Русское,molodyye:Молодые,zrelyye:Зрелые,mamki:Мамки,analnoye:Анальное,minet:Минет,domashneye:Домашнее,krasotki:Красотки,bryunetki:Брюнетки,blondinki:Блондинки,bolshiye-dojki:Большие дойки,bolshiye-popki:Большие попки,bolshiye-chleny:Большие члены,khudyye:Худые,v-chulkakh:В чулках,ot-pervogo-litsa:От первого лица,gruppovoye:Групповое,kasting:Кастинг,studenty:Студенты,izmena:Измена,gheny:Жены,mzhm:МЖМ,blacked:Негры,aziatskoye:Азиатское,yaponskoye:Японское,mulatki:Мулатки,rakom:Раком,sperma:Сперма,bdsm:БДСМ,masturbatsiya:Мастурбация,lesbiyanki:Лесбиянки,massazh:Массаж,volosatyye:Волосатые,dvoynoye-proniknoveniye:Двойное проникновение,dominirovaniye:Доминирование,orgazmy:Оргазмы,zhestkoye:Жесткое,na-prirode:На природе,na-publike:На публике,pikap:Пикап') },

    search: function (query, page) {
        // The site's search form is POST /search/ with field `text`; it also honours GET
        // /search/?text={q}&page={p} (24 cards/page). The former /search/{q}/?page= silently
        // served the HOMEPAGE feed (same list for any query). Stand-verified: 92% title match,
        // pages 1/2/3 disjoint, a second query yields a different set.
        var p = page || 1;
        var url = 'https://www.lenporno.net/search/?text=' + encodeURIComponent(query) + (p > 1 ? '&page=' + p : '');
        return cherryFetch(url).then(function (html) {
            var items = _lenpornoCards(html);
            return { items: items, total_pages: _derivePages(items.length, p, 24) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    browse: function (category, page, sort) {
        var p = page || 1;
        // Default to popular (?sort=2) when no sort chosen; bare URL = Новые.
        var s = sort || (this.cfg.sorts[0] && this.cfg.sorts[0].id) || '';
        if (category) {
            var curl = _buildCatUrl('https://www.lenporno.net/{slug}/{page}/', category, p, 1, true);
            return cherryFetch(curl).then(function (html) {
                var items = _lenpornoCards(html);
                return { items: items, total_pages: _lenpornoPages(html, p, items.length) };
            }).catch(function () { return { items: [], total_pages: 0 }; });
        }
        // NO category → /hdvideo/ = the site homepage (newest/«свежое»; bare root 301s
        // here). Was /the-best/ (best/popular). lenporno is in _ANDROID_FORCE_PROXY so the
        // proxy follows the mirror redirect on-device; /hdvideo/ paginates via ?page=N.
        var url = (s && s !== 'hdvideo')
            ? 'https://www.lenporno.net/' + s + '/' + (p > 1 ? p + '/' : '')
            : p > 1
            ? 'https://www.lenporno.net/hdvideo/?page=' + p
            : 'https://www.lenporno.net/hdvideo/';
        return cherryFetch(url).then(function (html) {
            var items = _lenpornoCards(html);
            return { items: items, total_pages: _lenpornoPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    getRelated: _relatedFrom(_lenpornoCards),

    getStream: function (video) {
        return cherryFetch(video.url).then(function (html) {
            // PlayerJS multi-quality format: [label1]url1.mp4,[label2]url2.mp4
            // or unlabeled first: url1.mp4,[label2]url2.mp4
            var fileM = /(?:file|src)\s*[:=]\s*['"]([^'"]*cdnv365[^'"]+\.mp4[^'"]*)['"]/i.exec(html) ||
                        /Playerjs\s*\([^)]*file\s*:\s*['"]([^'"]+\.mp4[^'"]*)['"]/i.exec(html);
            if (fileM) {
                var pjStr = fileM[1];
                var quality = {};
                var best = '';
                // Allow whitespace between the [label] and the URL — lenporno emits
                // "[240p] https://...mp4,[480p] https://...mp4"; without \s* the label
                // failed to bind, every url fell to the unlabeled branch, and best
                // stayed the FIRST (240p). With it, the quality map fills → max wins.
                var pjRe = /(?:\[([^\]]+)\]\s*)?(https?:\/\/[^,\[\]<>\s"']+\.mp4)/gi;
                var m;
                while ((m = pjRe.exec(pjStr)) !== null) {
                    var lbl = m[1] ? m[1].trim() : null;
                    if (lbl && /^\d{3,4}p?$/i.test(lbl)) {
                        quality[lbl] = m[2];
                        if (!best) best = m[2];
                    } else {
                        if (!best) best = m[2];
                    }
                }
                if (best) return { url: bestQualityUrl(quality) || best, quality: quality };
            }
            return extractStreams(html);
        }).catch(function () { return { url: '', quality: {} }; });
    }
});

function _lenpornoCards(html) {
    // Each card = <div id="preview"> … <a href="/video/{slug}"><img src alt="{title}"> duration
    // views </a> … preview_link (same slug). The card's data sits AFTER its link, so read a
    // FORWARD window that ends at the next card's link. The old window reached 800 chars BACK
    // and took the first title/thumb found — on the video page that was the previous card's
    // (or the «Похожее видео» heading), so every «Похожие» card showed its neighbour's title
    // and poster but opened the next video (stand 2026-10-07: relInt 0/0/0) — «не то видео».
    var items = [], seen = {}, hits = [], m;
    var hrefRx = /href="(https?:\/\/(?:xxx\.lenporno\.xyz|www\.lenporno\.net)\/video\/([^/"?]+))"/g;
    while ((m = hrefRx.exec(html)) !== null) hits.push({ i: m.index, url: m[1], slug: m[2] });
    for (var k = 0; k < hits.length; k++) {
        var h = hits[k];
        if (!h.slug || seen[h.slug]) continue;
        seen[h.slug] = true;
        var end = html.length;
        for (var n = k + 1; n < hits.length; n++) if (hits[n].slug !== h.slug) { end = hits[n].i; break; }
        var chunk = html.slice(h.i, Math.min(end, h.i + 2500));

        var thumb = _attr(chunk, /(?:data-src|src)="([^"]+\.jpe?g)"/i) ||
                    _attr(chunk, /(?:data-src|src)="([^"]+\.(?:webp|png))"/i);
        var title = _decodeHtml(
            _attr(chunk, /alt="([^"]+)"/) ||
            _attr(chunk, /class="preview_link"[^>]*>\s*([^<]+?)\s*<\//) ||
            _attr(chunk, /title="([^"]+)"/)
        );
        if (!title) title = _titleFromUrl(h.url);

        var duration = parseDur(_attr(chunk, /class="[^"]*(?:duration|time)[^"]*"[^>]*>([^<]+)</));
        var views    = parseViews(_attr(chunk, /class="[^"]*views?[^"]*"[^>]*>([^<]+)</));

        if (title || thumb) {
            items.push({ id: h.slug, source: 'lenporno', title: title, thumb: thumb, url: h.url, duration: duration, views: views });
        }
    }
    return items;
}

function _lenpornoPages(html, page, itemsLen) {
    var m = /[?&]page=(\d+)["'][^>]*(?:last|>>|&raquo;)/i.exec(html);
    return m ? (parseInt(m[1], 10) || _derivePages(itemsLen, page, 20)) : _derivePages(itemsLen, page, 20);
}

// ---- 13. 24Rolika / Huyalkino ----
SOURCES.push({
    id: '24rolika',
    name: '24Rolika',
    host: 'w2.huyalkino.com',
    // 2026-09-04: w2.huyalkino.com answers 200 with an EMPTY body on every path (EE/VPS/CF/
    // device) and the whois "current address" love.24rolika.ru has no DNS. Hidden from the
    // tiles / «Все видео» / health probes (see _activeSources); the adapter stays registered
    // so old favorites still resolve. Flip to false when the site is back.
    disabled: true,
    cfg: { categories: _cats('russia:Русское порно,russian:С переводом,gopa:Анал,retro:Ретро,asian-girl:Азиатки,bdsm:БДСМ,big-cock:Большие члены,big-tits:Большие сиськи,group:Групповуха,lesbi:Лесбиянки,teen:Молодые девушки,solo:Женская мастурбация,beautiful:Красивый секс,black:Межрасовое,homemade:Домашнее,incest:Инцест,orgasms:Оргазмы,movie:Порно фильмы,ok:Одноклассники,youtube-porno:Ютуб'), sorts: [] /* sort not URL-addressable (DLE/AJAX POST) */ },

    search: function (query, page) {
        // single-page search (site): DLE search does not paginate natively (no page param).
        var url = 'https://w2.huyalkino.com/index.php?do=search&subaction=search&story=' + encodeURIComponent(query);
        return cherryFetch(url).then(function (html) {
            return { items: _rolikaCards(html), total_pages: 1 };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    browse: function (category, page) {
        var p = page || 1;
        // DLE category: page1 = /{slug}/ (NOT /{slug}/page/ — the bare /page/ segment
        // is a malformed URL; _buildCatUrl's page1Omit leaves an orphan /page/). page>1
        // = /{slug}/page/{N}/. No-category home is /{}/ then /page/{N}/.
        var url = category
            ? (p > 1 ? 'https://w2.huyalkino.com/' + category + '/page/' + p + '/'
                     : 'https://w2.huyalkino.com/' + category + '/')
            : (p > 1 ? 'https://w2.huyalkino.com/page/' + p + '/' : 'https://w2.huyalkino.com/');
        return cherryFetch(url).then(function (html) {
            var items = _rolikaCards(html);
            return { items: items, total_pages: _rolikaPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    getRelated: _relatedFrom(_rolikaCards),

    // Studios: the /movie/ taxonomy is a side-menu of /movie/{slug}/ sections
    // (paysite brands like Brazzers/Blacked + country/type feeds). Text links, no
    // logos → letter-tile fallback. Single index page (no pagination needed).
    getStudios: function (page) {
        if ((page || 1) > 1) return Promise.resolve([]);
        return cherryFetch('https://w2.huyalkino.com/movie/').then(function (html) {
            return _parseModelIndex(html, {
                hrefRx: /href="((?:https?:\/\/w2\.huyalkino\.com)?\/movie\/([a-z0-9][a-z0-9-]*)\/)"/g,
                exclude: function (u) { return /\/movie\/page\//.test(u); },
                normalizeUrl: function (raw) {
                    return raw.charAt(0) === '/' ? 'https://w2.huyalkino.com' + raw : raw;
                },
                nameRx: [/>([^<]+)<\/a>/],
                thumbRx: []
            });
        }).catch(function () { return []; });
    },

    // A studio's videos — /movie/{slug}/page/{N}/ (two-segment cards, widened rx).
    browseByStudio: function (studioUrl, page) {
        var p = page || 1;
        var u = studioUrl.replace(/\/+$/, '');
        var url = p > 1 ? u + '/page/' + p + '/' : studioUrl;
        return cherryFetch(url).then(function (html) {
            var items = _rolikaCards(html);
            return { items: items, total_pages: _rolikaPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    getStream: function (video) {
        return cherryFetch(video.url).then(function (html) {
            var m;
            // Return RAW stream URLs — px() in playVideo is the single proxy-decision
            // point (browser → proxied, Android → raw device-IP fetch).
            // Playerjs (DLE plugin): new Playerjs({file:"url"})
            m = /Playerjs\s*\(\s*\{[^{}]*['"]?file['"]?\s*:\s*['"]([^'"]+\.(?:mp4|m3u8))['"]/i.exec(html);
            if (m) return { url: m[1], quality: {} };
            // JWPlayer fallback
            m = /jwplayer\s*\([^)]*\)\s*\.setup\s*\(\s*\{[\s\S]{0,500}?['"]?file['"]?\s*:\s*['"]([^'"]+\.(?:mp4|m3u8))['"]/i.exec(html);
            if (m) return { url: m[1], quality: {} };
            return extractStreams(html);
        }).catch(function () { return { url: '', quality: {} }; });
    }
});

function _rolikaCards(html) {
    var items = [];
    // One- OR two-segment card URLs: normal categories use /{cat}/{id}-slug.html,
    // /movie/{studio}/ studio pages use /movie/{studio}/{id}-slug.html. The {1,2}
    // segment repetition matches both (verified card-count parity on 1-seg pages).
    var hrefRx = /href="((?:https?:\/\/w2\.huyalkino\.com)?(?:\/[a-z0-9][a-z0-9\-]*){1,2}\/\d+[^"]+\.html)"/g;
    var seen = {};
    var m;
    while ((m = hrefRx.exec(html)) !== null) {
        var videoUrl = m[1].charAt(0) === '/' ? 'https://w2.huyalkino.com' + m[1] : m[1];
        // DLE URL: /{category}/{id}-{slug}.html
        var idMatch = /\/(\d+)-[^/]+\.html/.exec(videoUrl);
        var id = idMatch ? idMatch[1] : videoUrl;
        if (seen[id]) continue;
        seen[id] = true;

        // Look FORWARD from href — DLE cards: img inside the <a>, title in <a class="th-title"> after
        var chunk = html.slice(m.index, m.index + 900);

        // DLE/KVS thumb: relative /uploads/posts/... URLs (may have no extension or .webp)
        var thumb = _attr(chunk, /(?:data-original|data-src|src)="([^"?#]*\/uploads\/posts\/\d{4}-\d{2}\/[^"?#]+)/i) ||
                    _attr(chunk, /(?:data-original|data-src|src)="([^"?#]+\.(?:jpe?g|webp))/i);
        if (thumb && thumb.charAt(0) === '/') thumb = 'https://w2.huyalkino.com' + thumb;

        var title = _decodeHtml(
            _attr(chunk, /<a[^>]*class="[^"]*th-title[^"]*"[^>]*>([^<]+)<\/a>/) ||
            _attr(chunk, /<h2[^>]*>([^<]+)<\/h2>/) ||
            _attr(chunk, /title="([^"]+)"/) ||
            _attr(chunk, /alt="([^"]+)"/)
        );
        if (!title) title = _titleFromUrl(videoUrl);

        // Duration: <div class="th-time icon-l"><span class="fa fa-clock-o"></span>39:20</div>
        // — the time follows an inner <span> icon, so step past any leading inner tags.
        var duration = parseDur(_attr(chunk, /class="[^"]*(?:duration|time|th-time)[^"]*"[^>]*>(?:\s*<[^>]+>)*\s*([\d:]+(?:\s*min)?)/i));
        var views    = parseViews(_attr(chunk, /class="[^"]*views?[^"]*"[^>]*>([^<]+)</));

        if (title || thumb) {
            items.push({ id: id, source: '24rolika', title: title, thumb: thumb, url: videoUrl, duration: duration, views: views });
        }
    }
    return items;
}

function _rolikaPages(html, page, itemsLen) {
    var m = /\/page\/(\d+)\/["'][^>]*(?:last|>>)/i.exec(html);
    return m ? (parseInt(m[1], 10) || _derivePages(itemsLen, page, 20)) : _derivePages(itemsLen, page, 20);
}

// ---- 14. JopaOnline ----
SOURCES.push({
    id: 'jopaonline',
    name: 'JopaOnline',
    host: 'jopaonline.mobi',
    cfg: { categories: _cats('mamki:Мамки,russkoe:Русское,zhestkoe:Жесткое,zrelye:Зрелые,izmena:Измена,krasotki:Красотки,domashnee:Домашнее,big-cock:Большие члены,gruppovoe:Групповое,anal:Анал,asian:Азиатки,studenty:Студенты,blonde:Блондинки,bolshie-siski:Большие сиськи,bryunetki:Брюнетки,dvoynoe-proniknovenie:Двойное проникновение,hudenkie:Худые,krasiviy-seks:Красивый секс,masturbation:Мастурбация,mejrassovyy:Межрасовое,minet:Минет,molodye:Молодые,mulatki:Мулатки,pickap:Пикап,rakom:Раком,redhead:Рыжие,s-negrami:Негры,stockings:Чулки,v-vannoi:В ванной,zhopy:Жопы'), sorts: _cats('popular:По популярности,toprated:По рейтингу') },

    search: function (query, page) {
        var p = page || 1;
        // Path search /search/{q}/{p}/ (the site's own form action) — the old DLE
        // ?do=search returned a generic 16-card block for ANY query (the "cards on a 404
        // page" were never results). Stand-verified: 92-96% title match, real pagination
        // (page 2 disjoint). Status-tolerant fetch kept in case the site answers non-200.
        var url = 'https://jopaonline.mobi/search/' + encodeURIComponent(query) + '/' + p + '/';
        return _fetchAny(url).then(function (html) {
            var items = _jopaCards(html);
            return { items: items, total_pages: _derivePages(items.length, p, 24) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    browse: function (category, page, sort) {
        var p = page || 1;
        // category → /categories/{slug}/{sort}/{n} (DLE path, no trailing slash); else home /{n}.
        // Sort is a path segment after the slug; default = popular (По популярности).
        var s = sort || 'popular';
        var url = category
            ? _buildCatUrl('https://jopaonline.mobi/categories/{slug}/' + s + '/{page}', category, p, 1, true)
            : sort ? 'https://jopaonline.mobi/' + sort + (p > 1 ? '/' + p : '')   // the feed ignored the sort
            : (p > 1 ? 'https://jopaonline.mobi/' + p : 'https://jopaonline.mobi/');
        return cherryFetch(url).then(function (html) {
            var items = _jopaCards(html);
            return { items: items, total_pages: _jopaPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    getRelated: _relatedFrom(_jopaCards),

    // Models: /models index (24 real models/page; excludes numeric pagination
    // links and /models/sort-by-* sort links). Per-model /models/{slug}/{page}
    // renders listing cards (reuse _jopaCards). Index name markup is garbled
    // Cyrillic → derive name from slug via _humanizeName (default in helper).
    getModels: function (page) {
        var p = page || 1;
        var url = p > 1 ? 'https://jopaonline.mobi/models/' + p : 'https://jopaonline.mobi/models';
        return cherryFetch(url).then(function (html) {
            return _parseModelIndex(html, {
                hrefRx: /href="(https?:\/\/jopaonline\.mobi\/models\/[a-z0-9-]+)"/g,
                exclude: function (u) {
                    return /\/models\/\d+$/.test(u) || /\/models\/sort-by-/.test(u);
                },
                thumbRx: [/(?:data-src|src|class="lazylodsrc"[^>]*src)="(https?:\/\/[^"]+\.(?:jpe?g|webp|png))"/i]
            });
        }).catch(function () { return []; });
    },

    browseByModel: function (modelUrl, page) {
        var p = page || 1;
        var u = modelUrl.replace(/\/+$/, '');
        var url = p > 1 ? u + '/' + p : u;
        return cherryFetch(url).then(function (html) {
            var items = _jopaCards(html);
            return { items: items, total_pages: _jopaPages(html, p, items.length) };
        }).catch(function () { return { items: [], total_pages: 0 }; });
    },

    getStream: function (video) {
        return cherryFetch(video.url).then(function (html) {
            // Playerjs multi-quality: new Playerjs({file:'[360p]url,[720p]url,...'})
            var pjRx = /new\s+Playerjs\s*\(\s*\{[^}]*?file\s*:\s*['"]([^'"]+)['"]/i;
            var pm = pjRx.exec(html);
            if (pm) {
                var fileStr = pm[1];
                var quality = {}, best = '';
                var qRx = /\[([^\]]+)\](https?:\/\/[^,\s'"[\]]+)/g;
                var qm;
                while ((qm = qRx.exec(fileStr)) !== null) {
                    quality[qm[1]] = qm[2];
                    best = qm[2];
                }
                if (best) return { url: best, quality: quality };
                if (/^https?:/.test(fileStr)) return { url: fileStr, quality: {} };
            }
            // DLE JWPlayer pattern
            var jwRx = /jwplayer\s*\(\s*['"]?\w+['"]?\s*\)\s*\.setup\s*\(\s*\{[\s\S]*?['"]?file['"]?\s*:\s*['"]([^'"]+\.(?:mp4|m3u8))['"]/;
            var m = jwRx.exec(html);
            if (m) return { url: m[1], quality: {} };
            return extractStreams(html);
        }).catch(function () { return { url: '', quality: {} }; });
    }
});

function _jopaCards(html) {
    var items = [];
    var hrefRx = /href="(https?:\/\/jopaonline\.mobi\/porno-video\/(\d+))"/g;
    var seen = {};
    var m;
    while ((m = hrefRx.exec(html)) !== null) {
        var videoUrl = m[1];
        var id = m[2];
        if (seen[id]) continue;
        seen[id] = true;

        var chunk = html.slice(m.index, m.index + 900);

        var thumb = _attr(chunk, /(?:data-original|data-src|src)="([^"?#]+\/uploads\/posts\/\d{4}-\d{2}\/[^"?#]+)/i) ||
                    _attr(chunk, /(?:data-original|data-src|src)="([^"?#]+\.jpe?g)/i);

        var title = _decodeHtml(
            _attr(chunk, /title="([^"]+)"/) ||
            _attr(chunk, /alt="([^"]+)"/) ||
            _attr(chunk, /<h2[^>]*>\s*([^<]+)/) ||
            _attr(chunk, /<h\d[^>]*>\s*([^<]+)/)
        );
        if (!title) title = _titleFromUrl(videoUrl);

        var duration = parseDur(_attr(chunk, /class="[^"]*(?:duration|time)[^"]*"[^>]*>([^<]+)</));
        var views    = parseViews(_attr(chunk, /class="[^"]*views?[^"]*"[^>]*>([^<]+)</));

        // Hover-preview mp4: each card's <img data-preview="…/prev_{id}.mp4"> (CDN
        // absolute URL on yourstream.pro) — consistent with 3movs/pornve preview.
        var preview = _attr(chunk, /data-preview="([^"]+\.mp4[^"]*)"/i);

        if (title || thumb) {
            items.push({ id: id, source: 'jopaonline', title: title, thumb: thumb, url: videoUrl, duration: duration, views: views, preview: preview || undefined });
        }
    }
    return items;
}

function _jopaPages(html, page, itemsLen) {
    var m = /href="https?:\/\/jopaonline\.mobi\/(\d+)"[^>]*(?:last|>>)/i.exec(html) ||
            /["']\/(\d+)["'][^>]*(?:last|>>)/i.exec(html);
    return m ? (parseInt(m[1], 10) || _derivePages(itemsLen, page, 20)) : _derivePages(itemsLen, page, 20);
}

  startPlugin();
    }

    // VKVideo18 — ervnkv/lampa-vkvideo.
    function installDashenkaVK() {
    'use strict';


    var CATALOG_URL = 'https://porno-vkvideo.ru/api/dr-video/catalog';
    // Ролик играет обёртка Яндекса из каталога: напрямую VK не показывает видео для взрослых на чужих сайтах
    var PLAYER_ORIGIN = 'https://yastatic.net';
    // Direct playable files are resolved separately from the iframe.
    var VK_API_URL = 'https://api.vkvideo.ru/method/';
    var VK_API_VERSION = '5.236';
    var VK_CLIENT_ID = '52461373';
    var VK_TOKEN_KEY = 'dashenka_vk18_anon_token';
    var vkTokenWaiters = null;
    var MENU_TITLE = 'VK Видео 18+';
    var CACHE_TIME = 30 * 60 * 1000;
    var TIMEOUT = 20000;
    var LINES_PER_BATCH = 6;
    var PAGE_SIZE = 20;


    var STYLE = [
        '.items-line .card--vk18 { width: 21em; }',
        '.card--vk18 .card__view { padding-bottom: 56.25%; margin-bottom: 0.7em; }',
        '.card--vk18 .card__img { object-fit: cover; }',
        '.card--vk18 .card__title { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; line-height: 1.3; max-height: 2.6em; }',
        '.card--vk18 .card__age { margin-top: 0.35em; font-size: 0.9em; opacity: 0.55; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
        '@media screen and (max-width: 480px) { .items-line .card--vk18 { width: 18em; } }',

        '.vk18-watch { padding: 0 1.5em 3em; }',
        '.vk18-watch__inner { margin: 0 auto; }',
        '@media screen and (min-width: 768px) and (min-height: 480px) { .vk18-watch__inner { max-width: calc((100vh - 17em) * 1.7778); } }',
        '.vk18-watch__back { margin-bottom: 0.8em; }',
        '.vk18-watch__player { position: relative; padding-top: 56.25%; background: #000; border-radius: 1em; overflow: hidden; }',
        '.vk18-watch__player.focus { box-shadow: 0 0 0 0.2em #fff; }',
        '.vk18-watch__player iframe { position: absolute; top: 0; left: 0; width: 100%; height: 100%; border: 0; }',
        '.vk18-watch__title { margin-top: 0.8em; font-size: 1.6em; font-weight: 600; line-height: 1.3; }',
        '.vk18-watch__author { margin-top: 0.4em; color: rgba(255, 255, 255, 0.6); }',
        '.vk18-watch__desc { margin-top: 1.2em; white-space: pre-line; word-wrap: break-word; line-height: 1.45; color: rgba(255, 255, 255, 0.8); }',
        '.vk18-watch__note { margin-top: 1em; color: rgba(255, 255, 255, 0.5); }',
        '@media screen and (max-width: 767px) { .vk18-watch { padding: 0 0 3em; } .vk18-watch__back { margin: 0 1em 0.8em; } .vk18-watch__player { border-radius: 0; } .vk18-watch__body { padding: 0 1em; } .vk18-watch__title { font-size: 1.35em; } }'
    ].join('\n');

    var catalog = null;
    var catalog_time = 0;
    var catalog_waiters = null;
    var card_modules = null;

    function esc(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    // Каталог около 900 КБ, поэтому держим его в памяти. Параллельные запросы ждут один ответ
    function loadCatalog(callback) {
        if (catalog && Date.now() - catalog_time < CACHE_TIME) return callback(null, catalog);

        if (catalog_waiters) return catalog_waiters.push(callback);

        catalog_waiters = [callback];

        var xhr = new XMLHttpRequest();

        function flush(err) {
            var list = catalog_waiters;

            catalog_waiters = null;
            list.forEach(function (fn) {
                fn(err, catalog);
            });
        }

        xhr.open('GET', CATALOG_URL);
        xhr.timeout = TIMEOUT;
        xhr.onload = function () {
            var data = null;

            try {
                data = JSON.parse(xhr.responseText);
            }
            catch (e) {}

            if (!data || !data.items) return flush(new Error('Каталог не загрузился'));

            data.items = data.items.filter(isFreeVideo);
            data.byId = {};
            data.items.forEach(function (item) {
                data.byId[item.id] = item;
            });

            catalog = data;
            catalog_time = Date.now();
            flush(null);
        };
        xhr.onerror = xhr.ontimeout = function () {
            flush(new Error('Нет связи с каталогом'));
        };
        xhr.send();
    }

    function notify(err) {
        Lampa.Noty.show(MENU_TITLE + ': ' + err.message);
    }

    function toCard(item) {
        if (!card_modules) card_modules = Lampa.Maker.module('Card').only('Card', 'Callback');

        return {
            id: item.id,
            title: item.title,
            img: item.imageUrl || '',
            author: item.author || '',
            description: item.description || '',
            // Эмбед VK лежит в адресе обёртки закодированным. Помечаем его как встроенный в Lampa
            player: item.playback.url.replace(/partner_name%3D\w+/, 'partner_name%3Dlampa'),
            params: {module: card_modules}
        };
    }

    function isCategory(id) {
        return catalog.categories.some(function (category) {
            return category.id === id;
        });
    }

    // Все ролики полки для «Ещё»: у темы — все ролики темы, у «Новинок» — весь каталог, у «Клипов» — вертикальные
    function shelfItems(shelf) {
        if (isCategory(shelf.id)) {
            return catalog.items.filter(function (item) {
                return (item.categoryIds || []).indexOf(shelf.id) >= 0;
            });
        }

        if (shelf.id === 'newest') return catalog.items;

        if (shelf.id === 'clips') {
            return catalog.items.filter(function (item) {
                return item.presentation === 'portrait';
            });
        }

        return shelf.itemIds.map(function (id) {
            return catalog.byId[id];
        }).filter(Boolean);
    }

    function toLine(shelf) {
        var items = shelf.itemIds.map(function (id) {
            return catalog.byId[id];
        }).filter(Boolean);

        return {
            title: shelf.title,
            shelf_id: shelf.id,
            results: items.map(toCard),
            total_pages: shelfItems(shelf).length > items.length ? 2 : 1
        };
    }

    function findShelf(id) {
        return (catalog.shelves || []).filter(function (shelf) {
            return shelf.id === id;
        })[0];
    }

    function openVideo(video) {
        Lampa.Activity.push({component: 'dashenka_vkvideo18_video', title: video.title, item_id: video.id, url: '', page: 1});
    }

    function openCatalog() {
        Lampa.Activity.push({component: 'dashenka_vkvideo18_main', title: MENU_TITLE, url: '', page: 1});
    }

    function vkPage(player) {
        var text = String(player || '');
        for (var depth = 0; depth < 4; depth++) {
            var direct = text.match(/https?:\/\/(?:m\.)?(?:vkvideo\.ru|vk\.com)\/video(-?\d+_\d+)\b/i);
            if (direct) return 'https://vkvideo.ru/video' + direct[1];
            var embed = text.match(/https?:\/\/(?:vkvideo\.ru|vk\.com)\/video_ext\.php\?[^\s"'<>]+/i);
            if (embed) {
                var oid = embed[0].match(/[?&]oid=(-?\d+)(?:&|$)/);
                var id = embed[0].match(/[?&]id=(\d+)(?:&|$)/);
                if (oid && id) return 'https://vkvideo.ru/video' + oid[1] + '_' + id[1];
            }
            try {
                var decoded = decodeURIComponent(text);
                if (decoded === text) break;
                text = decoded;
            } catch (error) { break; }
        }
        return '';
    }


    function isAndroidLampa() {
        try {
            if (Lampa.Platform && typeof Lampa.Platform.is === 'function' && Lampa.Platform.is('android')) return true;
            if (Lampa.Platform && typeof Lampa.Platform.get === 'function' && Lampa.Platform.get() === 'android') return true;
        } catch (e) {}
        return !!(window.Android || window.AndroidJS || /Android/i.test(navigator.userAgent || ''));
    }

    function requestVK(url, callback) {
        var finished = false, timeout = setTimeout(function () { complete(new Error('Тайм-аут VK API')); }, 11000);
        function complete(err, raw) {
            if (finished) return;
            finished = true;
            clearTimeout(timeout);
            if (err) return callback(err);
            try {
                var parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
                if (!parsed || typeof parsed !== 'object') throw new Error('Пустой ответ');
                callback(null, parsed);
            } catch (e) { callback(new Error('Некорректный ответ VK')); }
        }
        try {
            if (isAndroidLampa() && window.Lampa && typeof Lampa.Reguest === 'function') {
                var net = new Lampa.Reguest();
                net.timeout(10000);
                net.native(url, function (raw) { complete(null, raw); }, function () {
                    complete(new Error('Нет связи с VK API'));
                }, false, {dataType:'text'});
                return;
            }
            var req = new XMLHttpRequest();
            req.open('GET', url, true);
            req.timeout = 10000;
            req.onload = function () { 
                if (req.status >= 200 && req.status < 300) complete(null, req.responseText);
                else complete(new Error('VK API HTTP ' + req.status));
            };
            req.onerror = req.ontimeout = function () { complete(new Error('VK API недоступен')); };
            req.send();
        } catch (e) { complete(new Error('Не удалось выполнить запрос VK')); }
    }

    function getVKToken(callback) {
        var saved = Lampa.Storage.get(VK_TOKEN_KEY, null);
        if (saved && saved.token && saved.expires > Date.now() + 60000) {
            return callback(null, saved.token);
        }
        if (vkTokenWaiters) { vkTokenWaiters.push(callback); return; }
        vkTokenWaiters = [callback];
        var url = VK_API_URL + 'auth.getAnonymToken?v=' + VK_API_VERSION + '&client_id=' + VK_CLIENT_ID + '&lang=ru';
        requestVK(url, function (err, body) {
            var token = body && body.response && body.response.token;
            if (!token && !err) err = new Error('VK не выдал анонимный токен');
            if (token) {
                var expiration = Number(body.response.expired_at) * 1000;
                Lampa.Storage.set(VK_TOKEN_KEY, {
                    token: token, expires: expiration > Date.now() ? expiration : Date.now() + 3600000
                });
            }
            var listeners = vkTokenWaiters || [];
            vkTokenWaiters = null;
            listeners.forEach(function (fn) { fn(err, token || ''); });
        });
    }

    function videoKey(player) {
        var original = vkPage(player);
        var match = original.match(/\/video(-?\d+_\d+)/);
        return match ? match[1] : '';
    }

    function directVK(video, callback) {
        var key = videoKey(video.player);
        if (!key) return callback(new Error('VK-ID не найден в адресе видео'));
        getVKToken(function (err, token) {
            if (err) return callback(err);
            // Same anonymous video.get transport used by the standalone VKVideo Lampa plugin.
            var code = 'return API.video.get(' + JSON.stringify({
                videos: key, extended: 1
            }) + ');';
            var url = VK_API_URL + 'execute?v=' + VK_API_VERSION +
                '&client_id=' + VK_CLIENT_ID +
                '&lang=ru&access_token=' + encodeURIComponent(token) +
                '&code=' + encodeURIComponent(code);
            requestVK(url, function (error, body) {
                if (error) return callback(error);
                if (body && body.error) {
                    var errorCode = body.error.error_code || 0;
                    if (errorCode === 5 || errorCode === 1114 || errorCode === 1116) Lampa.Storage.remove(VK_TOKEN_KEY);
                    return callback(new Error('VK API: ' + (body.error.error_msg || errorCode)));
                }
                var item = body && body.response && body.response.items && body.response.items[0];
                var f = item && item.files;
                if (!f) return callback(new Error('VK не предоставляет прямой поток для этого видео'));
                var quality = {};
                [['mp4_2160','2160p'],['mp4_1440','1440p'],['mp4_1080','1080p'],['mp4_720','720p'],
                 ['mp4_480','480p'],['mp4_360','360p'],['mp4_240','240p'],['mp4_144','144p']].forEach(function (pair) {
                     if (f[pair[0]] && /^https?:\/\//i.test(f[pair[0]])) quality[pair[1]] = f[pair[0]];
                 });
                var mp4 = '';
                ['2160p','1440p','1080p','720p','480p','360p','240p','144p'].some(function (q) {
                    if (quality[q]) { mp4 = quality[q]; return true; }
                    return false;
                });
                var hls = f.hls || f.hls_live || f.hls_live_ondemand || f.hls_live_playback || '';
                if (!/^https?:\/\//i.test(hls)) hls = '';
                if (hls) quality['HLS'] = hls;
                var direct = mp4 || hls;
                if (!direct) return callback(new Error('VK не предоставляет прямой MP4/HLS для этого видео'));
                callback(null, {url:direct, reserve:hls && hls !== direct ? hls : '',
                    quality:quality, title:video.title, key:key});
            });
        });
    }

    function playNativeVK(video, onFail) {
        if (!video || !video.player) return onFail(new Error('Не найден адрес видео'));
        if (video._dash_vk_busy) return;
        video._dash_vk_busy = true;
        directVK(video, function (err, stream) {
            video._dash_vk_busy = false;
            if (err) return onFail(err);
            try {
                var playData = {url:stream.url, title:video.title || 'VK Видео'};
                if (Object.keys(stream.quality).length > 1) playData.quality = stream.quality;
                if (stream.reserve) playData.url_reserve = stream.reserve;
                Lampa.Player.play(playData);
            } catch (e) { onFail(new Error('Плеер Lampa не принял прямой поток')); }
        });
    }

    function openExternalVK(player, preferApp) {
        var url = vkPage(player);
        if (!url) return Lampa.Noty.show('Адрес VK не найден');
        if (isAndroidLampa()) {
            var hostPath = url.replace(/^https?:\/\//, '');
            var fallback = encodeURIComponent(url);
            var app = preferApp ? 'package=com.vk.tv;' : '';
            var intent = 'intent://' + hostPath + '#Intent;scheme=https;action=android.intent.action.VIEW;' +
                app + 'S.browser_fallback_url=' + fallback + ';end';
            // Some Android Lampa builds support native external-link bridges.
            // If absent, Android WebView is asked to dispatch an Intent.
            try {
                var bridge = window.AndroidJS || window.Android;
                if (bridge && typeof bridge.openExternalUrl === 'function') {
                    bridge.openExternalUrl(url); return;
                }
                if (bridge && typeof bridge.openUrl === 'function') {
                    bridge.openUrl(url); return;
                }
                window.location.href = intent;
                return;
            } catch (e) {
                Lampa.Noty.show('Не удалось открыть приложение. Ссылка доступна через меню VK.');
                return;
            }
        }
        try { window.open(url, '_blank'); }
        catch (e) { Lampa.Noty.show(url, {time: 15000}); }
    }

    function vkActions(player) {
        var url = vkPage(player);
        if (!url) return Lampa.Noty.show('В карточке нет ссылки на страницу VK');
        Lampa.Select.show({
            title: 'VK Видео',
            items: [
                {title: 'Открыть в приложении VK Видео', kind:'app'},
                {title: 'Открыть во внешнем браузере', kind:'browser'},
                {title: 'Показать ссылку', kind:'link'}
            ],
            onBack: function () { Lampa.Controller.toggle('content'); },
            onSelect: function (item) {
                Lampa.Controller.toggle('content');
                if (item.kind === 'link') Lampa.Noty.show(url, {time:15000});
                else openExternalVK(player, item.kind === 'app');
            }
        });
    }

    var CardView = {
        onCreate: function () {
            var meta = this.html.querySelector('.card__age');

            this.html.classList.add('card--vk18');

            if (!meta) {
                meta = document.createElement('div');
                meta.className = 'card__age';
                this.html.appendChild(meta);
            }

            meta.textContent = this.data.author;
            var player = this.data.player;
            $(this.html).on('hover:long', function () { vkActions(player); });
        }
    };

    // Фон Lampa не меняем: большие превью она почти не размывает
    function setupCard(card, video) {
        card.use(CardView);
        card.use({
            onEnter: function () {
                openVideo(video);
            }
        });
    }

    function CatalogPage(object) {
        var lines = [];
        var comp = Lampa.Maker.make('Main', object);

        comp.use({
            onCreate: function () {
                var self = this;

                loadCatalog(function (err) {
                    if (err) {
                        notify(err);

                        return self.empty();
                    }

                    lines = (catalog.shelves || []).map(toLine).filter(function (line) {
                        return line.results.length;
                    });

                    if (lines.length) self.build(lines.splice(0, LINES_PER_BATCH));
                    else self.empty();
                });
            },
            onNext: function (resolve, reject) {
                if (!lines.length) return reject();

                resolve(lines.splice(0, LINES_PER_BATCH));
            },
            onInstance: function (line) {
                line.use({
                    onMore: function (data) {
                        Lampa.Activity.push({component: 'dashenka_vkvideo18_section', title: data.title, shelf_id: data.shelf_id, url: '', page: 1});
                    },
                    onInstance: setupCard
                });
            }
        });

        return comp;
    }

    function SectionPage(object) {
        var items = [];
        var page = 0;

        // Широких карточек в ряд помещается меньше, чем постеров
        object.params = {items: {cols: 4}};

        var comp = Lampa.Maker.make('Category', object, function (mod) {
            return mod.toggle(mod.MASK.base, 'Pagination');
        });

        function next() {
            page++;

            return {
                results: items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(toCard),
                page: page,
                total_pages: Math.ceil(items.length / PAGE_SIZE)
            };
        }

        comp.use({
            onCreate: function () {
                var self = this;

                loadCatalog(function (err) {
                    var shelf = !err && findShelf(object.shelf_id);

                    if (!shelf) {
                        if (err) notify(err);

                        return self.empty();
                    }

                    items = shelfItems(shelf);
                    self.build(next());
                });
            },
            onNext: function (resolve, reject) {
                if (page * PAGE_SIZE >= items.length) return reject();

                resolve(next());
            },
            onInstance: setupCard
        });

        return comp;
    }

    function WatchPage(object) {
        this.object = object;
        this.scroll = new Lampa.Scroll({mask: true, over: true, step: 250});
        this.html = document.createElement('div');
    }

    // В адресе Lampa только id ролика, остальное берём из каталога. После перезагрузки его надо скачать заново
    WatchPage.prototype.create = function () {
        var self = this;

        this.scroll.minus();
        this.html.appendChild(this.scroll.render(true));

        if (catalog && Date.now() - catalog_time < CACHE_TIME) return this.show();

        this.activity.loader(true);

        loadCatalog(function () {
            if (self.destroyed) return;

            self.activity.loader(false);
            self.show();
            self.activity.toggle();
        });
    };

    WatchPage.prototype.show = function () {
        var item = catalog && catalog.byId[this.object.item_id];

        if (item) this.build(toCard(item));
        else this.scroll.append($('<div class="vk18-watch"><div class="vk18-watch__note">Видео недоступно</div></div>'));
    };

    WatchPage.prototype.build = function (video) {
        var self = this;

        this.body = document.createElement('div');
        this.body.className = 'vk18-watch';
        this.body.innerHTML = [
            '<div class="vk18-watch__inner">',
            '<div class="simple-button simple-button--inline selector vk18-watch__back"><svg><use xlink:href="#sprite-backward"></use></svg><span>Назад</span></div>',
            '<div class="simple-button simple-button--inline selector vk18-watch__native"><span>Смотреть через Lampa (MP4/HLS)</span></div>',
            '<div class="simple-button simple-button--inline selector vk18-watch__external"><span>Открыть VK в приложении / браузере</span></div>',
            '<div class="simple-button simple-button--inline selector vk18-watch__retry"><span>Открыть веб-плеер VK</span></div>',
            '<div class="vk18-watch__player selector"></div>',
            '<div class="vk18-watch__note vk18-watch__status" role="status"></div>',
            '<div class="vk18-watch__body">',
            '<div class="vk18-watch__title">' + esc(video.title) + '</div>',
            video.author ? '<div class="vk18-watch__author">' + esc(video.author) + '</div>' : '',
            video.description ? '<div class="vk18-watch__desc">' + esc(video.description) + '</div>' : '',
            '</div>',
            '</div>'
        ].join('');

        this.frame = document.createElement('iframe');
        // On Android the original embedded frame hits a VK robot check.
        // Do not load it until explicitly requested, use a playable media URL instead.
        this.frame.src = isAndroidLampa() ? 'about:blank' : video.player;
        this.frame.tabIndex = 0;
        this.frame.title = 'Плеер VK Видео';
        this.frame.setAttribute('allow', 'autoplay; fullscreen; encrypted-media; picture-in-picture; screen-wake-lock');
        this.body.querySelector('.vk18-watch__player').appendChild(this.frame);

        var status = this.body.querySelector('.vk18-watch__status');

        function stopWait() {
            clearTimeout(self.waitTimer);
            self.waitTimer = null;
        }

        function startWait() {
            stopWait();
            status.textContent = 'VK: ожидание готовности плеера…';
            self.waitTimer = setTimeout(function () {
                if (self.destroyed || self.state) return;
                status.textContent = 'VK не сообщил о готовности. Если проверка зависла, откройте штатную страницу VK или перезагрузите плеер.';
            }, 15000);
        }

        if (isAndroidLampa()) {
            status.textContent = 'Получаем прямой MP4/HLS через VK API…';
            playNativeVK(video, function (err) {
                if (self.destroyed) return;
                status.textContent = (err && err.message || 'Прямой поток недоступен') +
                    '. Используйте открытие в приложении VK или попробуйте веб-плеер.';
            });
        } else startWait();

        // Обёртка пересылает события плеера VK с префиксом sandbox:. Свой inited она шлёт без state и иногда раньше,
        // чем готов плеер VK, тогда play теряется. Запускаем один раз по inited от VK
        this.onMessage = function (e) {
            if (e.origin !== PLAYER_ORIGIN || !self.frame || e.source !== self.frame.contentWindow) return;

            var data = e.data;

            if (typeof data === 'string') {
                try {
                    data = JSON.parse(data);
                }
                catch (err) {
                    return;
                }
            }

            if (!data) return;

            if (data.state) {
                self.state = data.state;
                stopWait();
                status.textContent = '';
            }

            if (data.event === 'sandbox:inited' && data.state && !self.autoplayed) {
                self.autoplayed = true;
                self.command('play');
            }
        };

        window.addEventListener('message', this.onMessage);

        // После клика по плееру клавиатура остаётся в iframe, и Esc до Lampa не доходит
        $(this.body.querySelector('.vk18-watch__back')).on('hover:enter', function () {
            Lampa.Activity.backward();
        });

        function focusPlayer() {
            self.frame.focus();
            if (self.frame.contentWindow) self.frame.contentWindow.focus();
        }

        $(this.body.querySelector('.vk18-watch__native')).on('hover:enter', function () {
            status.textContent = 'Получаем MP4/HLS через VK API…';
            playNativeVK(video, function (err) {
                if (!self.destroyed) status.textContent = (err && err.message || 'Прямой поток недоступен');
            });
        });
        $(this.body.querySelector('.vk18-watch__external')).on('hover:enter', function () {
            vkActions(video.player);
        });
        $(this.body.querySelector('.vk18-watch__retry')).on('hover:enter', function () {
            if (!self.frame || self.destroyed) return;
            self.state = null;
            self.autoplayed = false;
            startWait();
            self.frame.src = video.player;
            focusPlayer();
        });
        this.last = this.body.querySelector('.vk18-watch__player');

        $(this.last).on('hover:long', function () { vkActions(video.player); });
        $(this.last).on('hover:enter', function () {
            if (!self.state) {
                if (self.frame && self.frame.src === 'about:blank') {
                    status.textContent = 'Для просмотра сначала выберите MP4/HLS или откройте веб-плеер VK.';
                } else focusPlayer();
                return;
            }

            self.command(self.state === 'playing' ? 'pause' : 'play');
        });

        $(this.body.querySelectorAll('.selector')).on('hover:focus', function () {
            self.last = this;
            self.scroll.reset();
        });

        this.scroll.append(this.body);
    };

    WatchPage.prototype.command = function (method) {
        if (this.frame && this.frame.contentWindow) this.frame.contentWindow.postMessage({method: 'sandbox:' + method}, PLAYER_ORIGIN);
    };

    WatchPage.prototype.start = function () {
        var self = this;
        var render = this.scroll.render(true);

        Lampa.Controller.add('content', {
            link: this,
            invisible: true,
            toggle: function () {
                Lampa.Controller.collectionSet(render);

                if (Lampa.Platform.screen('tv')) Lampa.Controller.collectionFocus(self.last || false, render);
            },
            left: function () {
                if (Navigator.canmove('left')) Navigator.move('left');
                else Lampa.Controller.toggle('menu');
            },
            right: function () {
                Navigator.move('right');
            },
            up: function () {
                if (Navigator.canmove('up')) Navigator.move('up');
                else Lampa.Controller.toggle('head');
            },
            down: function () {
                Navigator.move('down');
            },
            back: function () {
                Lampa.Activity.backward();
            }
        });

        Lampa.Controller.toggle('content');
    };

    WatchPage.prototype.pause = function () {
        this.command('pause');
    };

    WatchPage.prototype.stop = function () {};

    WatchPage.prototype.destroy = function () {
        this.destroyed = true;
        clearTimeout(this.waitTimer);
        this.waitTimer = null;

        window.removeEventListener('message', this.onMessage);

        // Iframe может доиграть, пока Lampa убирает экран, поэтому выгружаем его сразу
        if (this.frame) {
            this.frame.src = 'about:blank';
            $(this.frame).remove();
        }

        this.scroll.destroy();
        $(this.html).remove();
    };

    WatchPage.prototype.render = function (js) {
        return js ? this.html : $(this.html);
    };

    function init() {
        var style = document.createElement('style');

        style.textContent = STYLE;
        document.head.appendChild(style);

        Lampa.Component.add('dashenka_vkvideo18_main', CatalogPage);
        Lampa.Component.add('dashenka_vkvideo18_section', SectionPage);
        Lampa.Component.add('dashenka_vkvideo18_video', WatchPage);


    }

    init();
    }

    // SISI HTTPS catalog protocol — war100ck/Lampa, plugins/sisi.js.
    function installDashenkaSisi() {
        var endpoint = 'https://ab2024.ru/sisi';
        var component = 'dashenka_sisi_grid';

        function request(url, receive, fail) {
            var network = new Lampa.Reguest();
            var settled = false;
            var timer = setTimeout(failure, 8000);

            function failure() {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                fail();
            }

            function success(data) {
                if (settled) return;
                if (typeof data === 'string') {
                    try { data = JSON.parse(data); } catch (error) { return failure(); }
                }
                if (receive(data) === false) return failure();
                settled = true;
                clearTimeout(timer);
            }

            var send = typeof network.native === 'function' ? network.native : network.silent;
            try {
                send.call(network, url, success, failure);
            } catch (error) {
                failure();
            }
        }

        function showCatalog() {
            function receive(data) {
                if (!data || !Array.isArray(data.channels)) return false;
                var channels = data && Array.isArray(data.channels) ? data.channels : [];
                var items = channels.filter(function (channel) {
                    return isFreeVideo(channel) && publicUrl(channel.playlist_url);
                }).map(function (channel) {
                    return {title: channel.title, url: channel.playlist_url};
                });

                if (!items.length) return false;

                Lampa.Select.show({
                    title: 'SISI',
                    items: items,
                    onSelect: function (item) {
                        Lampa.Activity.push({component: component, title: item.title, url: publicUrl(item.url), page: 1});
                    },
                    onBack: showSourceMenu
                });
                return true;
            }

            function tryHttp() {
                request('https://vi.sisi.am/', receive, function () {
                    request('http://vi.sisi.am/', receive, unavailable);
                });
            }

            request(endpoint, receive, tryHttp);
        }

        function unavailable() {
            Lampa.Noty.show('SISI: каталог недоступен');
            showSourceMenu();
        }

        function publicUrl(value) {
            if (typeof value !== 'string' || !value) return '';
            try {
                var url = new URL(value, endpoint);
                if ((url.protocol !== 'https:' && url.protocol !== 'http:') || /\/vip\.mp4$/i.test(url.pathname)) return '';
                url.searchParams.delete('account_email');
                url.searchParams.delete('box_mac');
                return url.href;
            } catch (error) {
                return '';
            }
        }

        function play(card) {
            if (!isFreeVideo(card) || !publicUrl(card.video)) return;
            var controller = Lampa.Controller.enabled().name;

            function launch(qualities, fallback) {
                var quality = {};
                Object.keys(qualities || {}).forEach(function (name) {
                    var url = publicUrl(qualities[name]);
                    if (url) quality[name] = url;
                });
                var preferred = Lampa.Storage.get('video_quality_default', '1080') + 'p';
                var url = quality[preferred] || quality[Object.keys(quality)[0]] || fallback;

                if (!url) return Lampa.Noty.show('SISI: ролик недоступен');
                var video = {title: card.title, url: url, quality: quality};
                Lampa.Player.play(video);
                Lampa.Player.playlist([video]);
                Lampa.Player.callback(function () { Lampa.Controller.toggle(controller); });
            }

            if (!card.json) return launch(card.qualitys, publicUrl(card.video));

            var url = new URL(publicUrl(card.video));
            url.searchParams.set('json', 'true');
            request(url.href, function (data) {
                launch(data && (data.qualitys || data));
            }, function () { Lampa.Noty.show('SISI: ролик недоступен'); });
        }

        Lampa.Component.add(component, function (object) {
            var view = new Lampa.InteractionCategory(object);

            function read(page, success, failure) {
                var url = new URL(object.url);
                url.searchParams.set('pg', page);
                request(url.href, function (data) {
                    if (!data || !Array.isArray(data.list)) return false;
                    var results = data.list.filter(function (item) {
                        return isFreeVideo(item) && publicUrl(item.video);
                    }).map(function (item) {
                        return Object.assign({}, item, { title: item.name, img: item.picture, poster: item.picture });
                    });
                    success({results: results, total_pages: Number(data.total_pages) || 30, collection: true});
                }, failure);
            }

            view.create = function () {
                this.activity.loader(true);
                read(object.page || 1, this.build.bind(this), this.empty.bind(this));
            };
            view.nextPageReuest = function (params, success, failure) {
                read(params.page, success.bind(this), failure.bind(this));
            };
            view.cardRender = function (params, element, card) {
                card.onEnter = function () { play(element); };
            };
            return view;
        });

        return showCatalog;
    }
})();
