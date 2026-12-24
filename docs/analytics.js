(() => {
  const measurementId = "G-RCEY4ZV62C";
  if (location.origin !== "https://x-history.robinren.me" ||
      !/^G-[A-Z0-9]{10}$/.test(measurementId)) return;

  const key = "xhAnalyticsConsent";
  const panel = document.getElementById("analyticsChoice");
  const settings = document.getElementById("analyticsSettings");
  const allow = document.getElementById("analyticsAllow");
  const decline = document.getElementById("analyticsDecline");
  if (!panel || !settings || !allow || !decline) return;
  let active = false;
  let loaded = false;
  let gtmLoaded = false;

  function gtag() {
    window.dataLayer.push(arguments);
  }

  function loadGtm() {
    if (gtmLoaded) return;
    gtmLoaded = true;
    // Exact GTM snippet, injected only after Analytics settings consent.
    const script = document.createElement("script");
    script.text = "(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':\nnew Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],\nj=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=\n'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);\n})(window,document,'script','dataLayer','GTM-W8Q5MQDM');";
    document.head.append(script);
  }

  function event(name, params = {}) {
    if (active) gtag("event", name, { send_to: measurementId, ...params });
  }

  function start() {
    loaded = true;
    window.dataLayer = window.dataLayer || [];
    loadGtm();
    gtag("consent", "default", {
      analytics_storage: "granted",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
    });
    gtag("js", new Date());
    gtag("config", measurementId, {
      cookie_domain: "none",
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      page_location: location.origin + location.pathname,
      page_referrer: document.referrer ? new URL(document.referrer).origin : "",
      send_page_view: false,
    });
    event("page_view");
    const script = document.createElement("script");
    script.async = true;
    script.referrerPolicy = "no-referrer";
    script.src = "https://www.googletagmanager.com/gtag/js?id=" + measurementId;
    document.head.append(script);
  }

  function apply(choice) {
    active = choice === "granted";
    window["ga-disable-" + measurementId] = !active;
    panel.hidden = active || choice === "denied";
    allow.setAttribute("aria-pressed", active);
    decline.setAttribute("aria-pressed", choice === "denied");
    if (loaded) {
      gtag("consent", "update", { analytics_storage: active ? "granted" : "denied" });
    } else if (active) {
      start();
    }
    if (!active) {
      for (const name of ["_ga", "_ga_" + measurementId.slice(2)]) {
        document.cookie = name + "=; Max-Age=0; Path=/; Secure";
      }
    }
  }

  function choose(choice) {
    try { localStorage.setItem(key, choice); } catch {}
    apply(choice);
  }

  settings.hidden = false;
  settings.addEventListener("click", () => {
    panel.hidden = false;
    (active ? allow : decline).focus({ preventScroll: true });
  });
  allow.addEventListener("click", () => choose("granted"));
  decline.addEventListener("click", () => choose("denied"));
  window.addEventListener("storage", e => {
    if (e.key === key || e.key === null) apply(e.newValue);
  });
  document.getElementById("storeCta")?.addEventListener("click", () => event("store_click", { placement: "hero" }));
  document.getElementById("storeCta2")?.addEventListener("click", () => event("store_click", { placement: "footer" }));
  document.querySelector(".try")?.addEventListener("click", () => event("demo_click"));

  let choice;
  try { choice = localStorage.getItem(key); } catch {}
  apply(choice);
})();
