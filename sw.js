// Guarda o app no aparelho para abrir sem internet.
// Ao publicar uma versão nova, aumente o número abaixo.
const VERSAO = "academia-v4";
const ARQUIVOS = [
  "./", "./index.html", "./app.js", "./config.js", "./catalogo.js", "./manifest.webmanifest",
  "./icons/icon-192.png", "./icons/icon-512.png", "./icons/apple-touch-icon.png",
  "./img/ex/abdominal.svg", "./img/ex/abdominal-bicicleta.svg", "./img/ex/abdominal-obliquo.svg", "./img/ex/afundo-halter.svg", "./img/ex/afundo.svg", "./img/ex/agachamento-halter.svg", "./img/ex/agachamento.svg", "./img/ex/cadeira-extensora.svg", "./img/ex/cadeira-flexora.svg", "./img/ex/desenvolvimento.svg", "./img/ex/elevacao-frontal.svg", "./img/ex/elevacao-lateral.svg", "./img/ex/elevacao-pernas.svg", "./img/ex/escalador.svg", "./img/ex/flexao.svg", "./img/ex/leg-press.svg", "./img/ex/mergulho-banco.svg", "./img/ex/panturrilha.svg", "./img/ex/polichinelo.svg", "./img/ex/ponte.svg", "./img/ex/prancha.svg", "./img/ex/puxada-alta.svg", "./img/ex/remada-baixa.svg", "./img/ex/remada-halter.svg", "./img/ex/rosca-direta.svg", "./img/ex/rosca-martelo.svg", "./img/ex/rosca-polia.svg", "./img/ex/stiff.svg", "./img/ex/superman.svg", "./img/ex/supino-halter.svg", "./img/ex/supino-maquina.svg", "./img/ex/triceps-coice.svg", "./img/ex/triceps-frances.svg", "./img/ex/triceps-polia.svg", "./img/ex/voador.svg"
];
self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSAO).then(c => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSAO).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSAO);
    const hit = await cache.match(req, { ignoreSearch: true });
    const rede = fetch(req).then(r => {
      if (r.ok) cache.put(req, r.clone());
      return r;
    }).catch(() => null);
    if (hit) { e.waitUntil(rede); return hit; }
    const r = await rede;
    if (r) return r;
    if (req.mode === "navigate") return (await cache.match("./index.html")) || Response.error();
    return Response.error();
  })());
});
// Toque na notificação do descanso: volta para o app.
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(cs => {
    for (const c of cs) if ("focus" in c) return c.focus();
    return self.clients.openWindow("./");
  }));
});
