(function () {
  try {
    var t = localStorage.getItem("hyperman_theme");
    if (t === "default" || t === "light" || t === "scifi" || t === "cozy") {
      document.documentElement.dataset.theme = t;
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) {
        meta.setAttribute(
          "content",
          t === "cozy"
            ? "#fff6f9"
            : t === "light"
              ? "#f8fafc"
              : t === "scifi"
                ? "#030916"
                : "#0b0f17"
        );
      }
    }
    var l = localStorage.getItem("hyperman_locale");
    if (l === "zh-CN" || l === "en-US" || l === "zh-TW") {
      document.documentElement.lang = l;
    }
  } catch (e) {}
})();
