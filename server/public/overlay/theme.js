/* The control page's theme, applied before the page is painted (a separate file: the pages' security policy does not allow inline scripts).
 * Light, the normal look, is the default; "dark" and "auto" (follow the phone) are chosen with the button in the header and remembered.
 * Inside the panel (?embed=1) the page is part of the app: it has no header of its own and takes the panel's theme (?theme=light|dark). */
(function () {
  var q = location.search;
  if (/[?&]embed=1\b/.test(q)) {
    document.documentElement.setAttribute("data-embed", "1");
    var m = /[?&]theme=(light|dark)\b/.exec(q);
    if (m) document.documentElement.setAttribute("data-theme", m[1]);
    return;
  }
  var t = "light";
  try {
    t = localStorage.getItem("rs-control-theme") || "light";
  } catch (e) {}
  if (t === "dark" || t === "light") document.documentElement.setAttribute("data-theme", t);
})();
