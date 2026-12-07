(function () {
    'use strict';

    var installed = false;
    var icon = '<svg viewBox="0 0 24 24" width="24" height="24"><path fill="#ff1744" d="M12 21s-9-5.7-9-12a5 5 0 0 1 9-3 5 5 0 0 1 9 3c0 6.3-9 12-9 12z"/></svg>';
    var catalogs = [
        {title: 'TMDB — 18+ (Россия)', country: 'RU', rating: '18+'},
        {title: 'TMDB — 18 (Великобритания)', country: 'GB', rating: '18'},
        {title: 'TMDB — NC-17 (США)', country: 'US', rating: 'NC-17'}
    ];

    function openCatalog(item) {
        var url = 'discover/movie?include_adult=false&include_video=false&sort_by=popularity.desc'
            + '&region=' + item.country
            + '&certification_country=' + item.country
            + '&certification=' + encodeURIComponent(item.rating);
        Lampa.Activity.push({
            url: url,
            title: item.title,
            component: 'category_full',
            source: 'tmdb',
            page: 1
        });
    }

    function openMenu() {
        Lampa.Select.show({
            title: 'Дашенька',
            items: catalogs.map(function (item) {
                return {title: item.title, country: item.country, rating: item.rating};
            }),
            onSelect: function (item) { openCatalog(item); },
            onBack: function () { Lampa.Controller.toggle('menu'); }
        });
    }

    function init() {
        if (installed || window.dashenkaCinemaStarted) return;
        if (!window.Lampa || !Lampa.Menu || !Lampa.Activity || !Lampa.Select) return;
        if (typeof Lampa.Menu.addButton === 'function') {
            Lampa.Menu.addButton(icon, 'Дашенька', openMenu);
        } else if (window.$) {
            var list = $('.menu .menu__list').eq(0);
            if (!list.length) return;
            var item = $('<li class="menu__item selector" data-action="dashenka_cinema"><div class="menu__ico">'
                + icon + '</div><div class="menu__text">Дашенька</div></li>');
            item.on('hover:enter', openMenu);
            list.append(item);
        } else return;
        installed = true;
        window.dashenkaCinemaStarted = true;
    }

    if (!window.Lampa) return;
    if (window.appready) init();
    else if (Lampa.Listener) {
        Lampa.Listener.follow('app', function (event) {
            if (event.type === 'ready') init();
        });
    }
})();
