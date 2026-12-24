// On a direct reload, X can paint Home before the content script runs.
// Keep the feed measurable and release it even if the extension fails to boot.
(() => {
  if (!/^\/home\/*$/.test(location.pathname) || !/^#\/?xh-history$/.test(location.hash)) return;
  const root = document.documentElement;
  const attr = "data-xh-starting";
  const observer = new MutationObserver(() => {
    if (!root.hasAttribute(attr)) root.setAttribute(attr, "");
  });
  root.setAttribute(attr, "");
  observer.observe(root, {attributes:true, attributeFilter:[attr]});
  const timer = setTimeout(finish, 8000);
  function finish() {
    delete globalThis.xhFinishStartup;
    clearTimeout(timer);
    observer.disconnect();
    root.removeAttribute(attr);
    window.removeEventListener("hashchange", finish);
    window.removeEventListener("popstate", finish);
  }
  window.addEventListener("hashchange", finish);
  window.addEventListener("popstate", finish);
  globalThis.xhFinishStartup = finish;
})();
