/* The control page's theme, applied before the page is painted (a separate file: the pages' security policy does not allow inline scripts).
 * Light, the normal look, is the default; "dark" and "auto" (follow the phone) are chosen with the button in the header and remembered. */
(function () {
  var t = "light";
  try {
    t = localStorage.getItem("rs-control-theme") || "light";
  } catch (e) {}
  if (t === "dark" || t === "light") document.documentElement.setAttribute("data-theme", t);
})();
