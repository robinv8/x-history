"use strict";

// Each port owns its worker and vector cache. No queries, titles or results
// pass through the service worker or persist after a disconnect.
chrome.runtime.onConnect.addListener(port=>{
  if (port.name !== "xh:semantic") return;
  if (port.sender?.id !== chrome.runtime.id || !port.sender.tab ||
      !/^https:\/\/(x\.com|twitter\.com)\//.test(port.sender.url)) {
    port.disconnect();
    return;
  }
  let worker;
  const queue = [];
  let busy = false;
  function stop() {
    worker?.terminate();
    worker = null;
    queue.length = 0;
    busy = false;
  }
  function send(data) {
    try { port.postMessage(data); }
    catch { stop(); }
  }
  function fail() {
    stop();
    send({type:"error",code:"runtime"});
  }
  function next() {
    if (busy || !queue.length) return;
    busy = true;
    try {
      if (!worker) {
        worker = new Worker("engine.js",{type:"module"});
        worker.onerror = worker.onmessageerror = fail;
        worker.onmessage = ({data})=>{
          send(data);
          if (data.type === "results" || data.type === "error") {
            busy = false;
            next();
          }
        };
      }
      worker.postMessage(queue.shift());
    } catch { fail(); }
  }
  port.onDisconnect.addListener(stop);
  port.onMessage.addListener(message=>{
    if (typeof message?.query !== "string" || !Array.isArray(message.titles)) {
      send({type:"error",code:"runtime"});
      return;
    }
    queue.push({query:message.query,titles:message.titles});
    next();
  });
});
