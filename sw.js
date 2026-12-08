// Guarda o app no aparelho para abrir sem internet.
// Ao publicar uma versão nova: aumente VERSAO aqui, APP_VERSION em app.js e o número em version.json.
const VERSAO = "academia-v6";
const ARQUIVOS = [
  "./", "./index.html", "./app.js", "./config.js", "./catalogo.js", "./manifest.webmanifest",
  "./icons/icon-192.png", "./icons/icon-512.png", "./icons/apple-touch-icon.png",
  "./img/ex/abdominal.svg", "./img/ex/abdominal-bicicleta.svg", "./img/ex/abdominal-obliquo.svg", "./img/ex/afundo-halter.svg", "./img/ex/afundo.svg", "./img/ex/agachamento-halter.svg", "./img/ex/agachamento.svg", "./img/ex/cadeira-extensora.svg", "./img/ex/cadeira-flexora.svg", "./img/ex/desenvolvimento.svg", "./img/ex/elevacao-frontal.svg", "./img/ex/elevacao-lateral.svg", "./img/ex/elevacao-pernas.svg", "./img/ex/escalador.svg", "./img/ex/flexao.svg", "./img/ex/leg-press.svg", "./img/ex/mergulho-banco.svg", "./img/ex/panturrilha.svg", "./img/ex/polichinelo.svg", "./img/ex/ponte.svg", "./img/ex/prancha.svg", "./img/ex/puxada-alta.svg", "./img/ex/remada-baixa.svg", "./img/ex/remada-halter.svg", "./img/ex/rosca-direta.svg", "./img/ex/rosca-martelo.svg", "./img/ex/rosca-polia.svg", "./img/ex/stiff.svg", "./img/ex/superman.svg", "./img/ex/supino-halter.svg", "./img/ex/supino-maquina.svg", "./img/ex/triceps-coice.svg", "./img/ex/triceps-frances.svg", "./img/ex/triceps-polia.svg", "./img/ex/voador.svg"
];
// Arquivos do app em si: busca primeiro na internet (até 3 s) para pegar sempre a versão nova;
// sem internet, usa a cópia guardada. O resto (ícones, animações) vem direto da cópia.
const PRIMEIRO_REDE = /\/(|index\.html|app\.js|config\.js|catalogo\.js|manifest\.webmanifest)$/;

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSAO)
    .then(c => c.addAll(ARQUIVOS.map(u => new Request(u, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== VERSAO).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("message", e => { if (e.data === "pular-espera") self.skipWaiting(); });

self.addEventListener("fetch", e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.endsWith("/version.json")) return; // sempre da internet
  e.respondWith((async () => {
    const cache = await caches.open(VERSAO);
    const chave = req.mode === "navigate" ? "./index.html" : req;
    const guardado = await cache.match(chave, { ignoreSearch: true });
    const daRede = fetch(req.mode === "navigate" ? req : new Request(req, { cache: "no-cache" })).then(r => {
      if (r && r.ok) cache.put(chave, r.clone());
      return r;
    }).catch(() => null);
    if (req.mode === "navigate" || PRIMEIRO_REDE.test(url.pathname)) {
      const limite = new Promise(res => setTimeout(() => res(null), 3000));
      const r = await Promise.race([daRede, limite]);
      if (r && r.ok) return r;
      if (guardado) { e.waitUntil(daRede); return guardado; }
      const r2 = await daRede; return r2 || Response.error();
    }
    if (guardado) { e.waitUntil(daRede); return guardado; }
    return (await daRede) || Response.error();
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
