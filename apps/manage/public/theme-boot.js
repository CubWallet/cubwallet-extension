(function () {
  try {
    var pref = localStorage.getItem('bts-manage-theme');
    if (pref !== 'light' && pref !== 'dark' && pref !== 'system') pref = 'system';
    var dark = pref === 'dark' || (pref === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    var root = document.documentElement;
    root.setAttribute('data-theme', pref);
    root.setAttribute('data-resolved-theme', dark ? 'dark' : 'light');
    root.style.colorScheme = dark ? 'dark' : 'light';
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'system');
  }
})();
