// Gera as ilustrações animadas (SVG) dos exercícios, o catálogo usado pelo app e o SQL dos exercícios padrão.
// Uso: node tools/figuras.mjs          (gera img/ex/*.svg, catalogo.js e supabase/exercicios.sql)
//      node tools/figuras.mjs --debug  (também gera tools/debug.html com os quadros-chave, para conferir as poses)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const L = { torso: 46, neck: 5, head: 9, ua: 26, fa: 24, th: 33, sh: 32, ft: 11 };
const GROUND = 146;
const INK = "#17324d", FAR = "#9db0c3", PROP = "#5d6b78", PROP2 = "#c3ccd5", BG = "#eef3f6", ACC = "#0f9d77";

const rad = d => d * Math.PI / 180;
const dir = (a, len = 1) => [Math.sin(rad(a)) * len, Math.cos(rad(a)) * len];
const add = (p, v) => [p[0] + v[0], p[1] + v[1]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];

// Cinemática inversa de dois ossos: devolve [articulação do meio, ponta].
function ik(root, target, l1, l2, bend) {
  let dx = target[0] - root[0], dy = target[1] - root[1];
  let d = Math.hypot(dx, dy); const max = l1 + l2 - 0.01;
  let t = target;
  if (d > max) { t = [root[0] + dx / d * max, root[1] + dy / d * max]; d = max; }
  const a = Math.atan2(t[1] - root[1], t[0] - root[0]);
  const c = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
  const b = Math.acos(Math.max(-1, Math.min(1, c)));
  const ang = a + bend * b;
  return [[root[0] + Math.cos(ang) * l1, root[1] + Math.sin(ang) * l1], t];
}

/* ---------- Poses ----------
   Vista lateral (padrão): o boneco olha para a direita. Ângulos em graus: 0 = para baixo, 90 = para a frente (direita),
   180 = para cima, -90 = para trás (esquerda). t = tronco (quadril→pescoço), ua/fa = braço/antebraço, th/sh = coxa/canela,
   ft = pé. Sufixo 2 = membro do lado de lá (desenhado mais claro). anchor = {j: articulação, at:[x,y]}.
   Vista frontal (view:"front"): ângulos medidos a partir de "para baixo", positivo = para fora do corpo; os dois lados espelhados. */
function sideJoints(p) {
  const J = {};
  J.hip = [0, 0];
  J.neck = add(J.hip, dir(p.t, L.torso));
  J.sho = add(J.hip, dir(p.t, L.torso - 5));
  J.head = add(J.neck, dir(p.t + (p.h || 0), L.neck + L.head));
  const off = [-2, -1];
  J.sho2 = add(J.sho, off); J.hip2 = add(J.hip, off);
  J.elb = add(J.sho, dir(p.ua, L.ua * (p.lua ?? 1)));
  J.hand = add(J.elb, dir(p.fa, L.fa));
  J.elb2 = add(J.sho2, dir(p.ua2 ?? p.ua, L.ua * (p.lua2 ?? p.lua ?? 1)));
  J.hand2 = add(J.elb2, dir(p.fa2 ?? p.fa, L.fa));
  J.knee = add(J.hip, dir(p.th, L.th));
  J.ank = add(J.knee, dir(p.sh, L.sh));
  J.toe = add(J.ank, dir(p.ft ?? 90, L.ft));
  J.knee2 = add(J.hip2, dir(p.th2 ?? p.th, L.th));
  J.ank2 = add(J.knee2, dir(p.sh2 ?? p.sh, L.sh));
  J.toe2 = add(J.ank2, dir(p.ft2 ?? p.ft ?? 90, L.ft));
  return J;
}
function frontJoints(p) {
  const J = {}; const f = (a, l) => [Math.sin(rad(a)) * l, Math.cos(rad(a)) * l];
  J.hip = [0, 0];
  J.neck = [0, -L.torso];
  J.head = [0, -L.torso - L.neck - L.head];
  for (const [s, k] of [[1, "R"], [-1, "L"]]) {
    const m = v => [v[0] * s, v[1]];
    J["sho" + k] = [12 * s, -L.torso + 5];
    J["hip" + k] = [7 * s, 0];
    J["elb" + k] = add(J["sho" + k], m(f(p.ua, L.ua * (p.lua ?? 1))));
    J["hand" + k] = add(J["elb" + k], m(f(p.fa, L.fa * (p.lfa ?? 1))));
    J["knee" + k] = add(J["hip" + k], m(f(p.th, L.th)));
    J["ank" + k] = add(J["knee" + k], m(f(p.sh, L.sh)));
    J["toe" + k] = add(J["ank" + k], [6 * s, 0]);
  }
  return J;
}
function joints(p) {
  const J = p.view === "front" ? frontJoints(p) : sideJoints(p);
  const a = p.anchor || { j: p.view === "front" ? "ankR" : "ank", at: [100, GROUND - 4] };
  const d = sub(a.at, J[a.j]);
  for (const k in J) J[k] = add(J[k], d);
  // Cinemática inversa opcional (alvos absolutos)
  if (p.ikHand) { [J.elb, J.hand] = ik(J.sho, p.ikHand, L.ua, L.fa, p.ikHandBend ?? 1); }
  if (p.ikHand2) { [J.elb2, J.hand2] = ik(J.sho2, p.ikHand2, L.ua, L.fa, p.ikHandBend ?? 1); }
  else if (p.ikHand) { [J.elb2, J.hand2] = ik(J.sho2, add(p.ikHand, [-2, -1]), L.ua, L.fa, p.ikHandBend ?? 1); }
  if (p.ikLeg) { [J.knee, J.ank] = ik(J.hip, p.ikLeg, L.th, L.sh, p.ikLegBend ?? -1); J.toe = add(J.ank, dir(p.ft ?? 90, L.ft)); }
  if (p.ikLeg2) { [J.knee2, J.ank2] = ik(J.hip2, p.ikLeg2, L.th, L.sh, p.ikLegBend ?? -1); J.toe2 = add(J.ank2, dir(p.ft2 ?? p.ft ?? 90, L.ft)); }
  else if (p.ikLeg) { [J.knee2, J.ank2] = ik(J.hip2, add(p.ikLeg, [-2, -1]), L.th, L.sh, p.ikLegBend ?? -1); J.toe2 = add(J.ank2, dir(p.ft2 ?? p.ft ?? 90, L.ft)); }
  return J;
}

/* ---------- Formas ---------- */
const ln = (a, b, w, c) => ({ tag: "line", a: { x1: a[0], y1: a[1], x2: b[0], y2: b[1] }, s: `stroke="${c}" stroke-width="${w}" stroke-linecap="round"` });
const ci = (p, r, c, extra = "") => ({ tag: "circle", a: { cx: p[0], cy: p[1] }, s: `r="${r}" fill="${c}" ${extra}` });
function body(J, p) {
  const out = [];
  if (p.view === "front") {
    for (const k of ["L", "R"]) {
      out.push(ln(J["hip" + k], J["knee" + k], 7, INK), ln(J["knee" + k], J["ank" + k], 7, INK), ln(J["ank" + k], J["toe" + k], 6, INK));
    }
    out.push(ln(J.hipL, J.hipR, 9, INK), ln(J.hip, J.neck, 11, INK), ln(J.shoL, J.shoR, 8, INK), ci(J.head, L.head, INK));
    for (const k of ["L", "R"]) out.push(ln(J["sho" + k], J["elb" + k], 7, INK), ln(J["elb" + k], J["hand" + k], 6, INK));
    return out;
  }
  out.push(ln(J.sho2, J.elb2, 7, FAR), ln(J.elb2, J.hand2, 6, FAR));
  out.push(ln(J.hip2, J.knee2, 7, FAR), ln(J.knee2, J.ank2, 7, FAR), ln(J.ank2, J.toe2, 6, FAR));
  out.push(ln(J.hip, J.neck, 11, INK), ci(J.head, L.head, INK));
  out.push(ln(J.hip, J.knee, 8, INK), ln(J.knee, J.ank, 7, INK), ln(J.ank, J.toe, 6, INK));
  out.push(ln(J.sho, J.elb, 10, BG), ln(J.elb, J.hand, 9, BG));
  out.push(ln(J.sho, J.elb, 7, INK), ln(J.elb, J.hand, 6, INK));
  return out;
}
// Acessórios que se movem com o corpo
const P = {
  halter: (J, p) => p.view === "front"
    ? ["L", "R"].flatMap(k => { const h = J["hand" + k]; return [ln(add(h, [-8, 0]), add(h, [8, 0]), 3, PROP), ln(add(h, [-8, -4]), add(h, [-8, 4]), 5, PROP), ln(add(h, [8, -4]), add(h, [8, 4]), 5, PROP)]; })
    : [ci(J.hand2, 5.5, PROP2), ci(J.hand, 6, PROP, `stroke="${BG}" stroke-width="1.5"`)],
  halterUm: (J) => [ci(J.hand, 6, PROP, `stroke="${BG}" stroke-width="1.5"`)],
  cabo: from => (J, p) => [ln(from, p.view === "front" ? J.handR : J.hand, 1.6, PROP), ci(p.view === "front" ? J.handR : J.hand, 4, ACC)],
  barra: (J) => [ci(J.hand, 4.5, ACC)],
  rolo: j => (J) => [ci(add(J[j], [0, 0]), 6, ACC)],
  plataforma: (J) => [ln(add(J.toe, [-4, -12]), add(J.toe, [2, 10]), 6, PROP)],
  manopla: (J, p) => ["L", "R"].map(k => ci(J["hand" + k], 4.5, ACC)),
};
// Cenário fixo
const S = {
  chao: `<line x1="10" y1="${GROUND}" x2="190" y2="${GROUND}" stroke="${PROP2}" stroke-width="2" stroke-linecap="round"/>`,
  colchonete: `<rect x="34" y="${GROUND - 3}" width="132" height="4" rx="2" fill="${ACC}" opacity=".35"/>`,
  banco: (x, y, w) => `<rect x="${x}" y="${y}" width="${w}" height="6" rx="3" fill="${PROP}"/><line x1="${x + 8}" y1="${y + 6}" x2="${x + 8}" y2="${GROUND}" stroke="${PROP}" stroke-width="4"/><line x1="${x + w - 8}" y1="${y + 6}" x2="${x + w - 8}" y2="${GROUND}" stroke="${PROP}" stroke-width="4"/>`,
  encosto: (x, y1, y2) => `<line x1="${x}" y1="${y1}" x2="${x}" y2="${y2}" stroke="${PROP}" stroke-width="6" stroke-linecap="round"/>`,
  torre: (x) => `<rect x="${x}" y="14" width="18" height="${GROUND - 14}" rx="3" fill="${PROP2}"/>` +
    Array.from({ length: 6 }, (_, i) => `<rect x="${x + 3}" y="${GROUND - 12 - i * 9}" width="12" height="7" rx="1.5" fill="${PROP}"/>`).join(""),
  roldana: (x, y) => `<circle cx="${x}" cy="${y}" r="4" fill="none" stroke="${PROP}" stroke-width="2.5"/>`,
  viga: (x1, x2, y) => `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="${PROP2}" stroke-width="5" stroke-linecap="round"/>`,
};

/* ---------- Catálogo ---------- */
const STAND = { t: 180, ua: 0, fa: 0, th: 0, sh: 0 };
const SEAT = (x, y) => ({ ...STAND, th: 90, sh: 0, anchor: { j: "hip", at: [x, y] } });
const PLANK = { t: 116.6, th: -63.4, sh: -63.4, ft: 160, ua: 0, fa: 0, anchor: { j: "toe", at: [30, GROUND - 3] } };
const E = [
  // ---- Sem equipamento ----
  { id: "agachamento", nome: "Agachamento livre", alvo: "Quadríceps", equip: "Nenhum",
    dicas: "Pés na largura dos ombros. Desça como se fosse sentar numa cadeira, joelhos alinhados com a ponta dos pés e costas retas.",
    base: { ...STAND, ua: 90, fa: 90 }, frames: [{}, { t: 148, th: 82, sh: -34 }] },
  { id: "afundo", nome: "Afundo (passada)", alvo: "Glúteos", equip: "Nenhum",
    dicas: "Um pé à frente e outro atrás. Desça até o joelho de trás quase encostar no chão, mantendo o tronco reto.",
    base: { ...STAND, th: 18, sh: 0, th2: -22, sh2: -22, ft2: 150, anchor: { j: "ank", at: [118, GROUND - 4] }, ua: 0, fa: 0 },
    frames: [{}, { th: 78, sh: -4, th2: -8, sh2: -78, ft2: 170 }] },
  { id: "flexao", nome: "Flexão de braço", alvo: "Peito", equip: "Nenhum",
    dicas: "Mãos um pouco mais abertas que os ombros, corpo reto da cabeça aos pés. Desça o peito até perto do chão e suba.",
    scene: S.colchonete,
    base: { ...PLANK, t: 123, th: -57, sh: -57, ft: 150, ikHand: [124, GROUND - 3], ikHandBend: 1 }, frames: [{}, { t: 101, th: -79, sh: -79, ft: 165 }] },
  { id: "prancha", nome: "Prancha", alvo: "Abdômen", equip: "Nenhum", unidade: "seg",
    dicas: "Apoie antebraços e pontas dos pés. Contraia o abdômen e mantenha o corpo reto, sem deixar o quadril cair.",
    scene: S.colchonete,
    base: { ...PLANK, t: 105, th: -75, sh: -75, ua: 0, fa: 90 }, frames: [{}, { t: 106, th: -74, sh: -74 }] },
  { id: "abdominal", nome: "Abdominal (crunch)", alvo: "Abdômen", equip: "Nenhum",
    dicas: "Deitado, joelhos dobrados. Suba o tronco só até tirar as escápulas do chão, sem puxar o pescoço.",
    scene: S.colchonete,
    base: { t: -90, ua: 150, fa: 150, th: 150, sh: 30, ft: 100, anchor: { j: "hip", at: [104, GROUND - 8] }, ikLeg: [140, GROUND - 4], ikLegBend: -1 },
    frames: [{}, { t: -124, ua: 115, fa: 110 }] },
  { id: "abdominal-bicicleta", nome: "Abdominal bicicleta", alvo: "Abdômen", equip: "Nenhum",
    dicas: "Deitado, mãos atrás da cabeça e ombros fora do chão. Pedale: leve um joelho ao peito enquanto estica a outra perna, girando o tronco para o cotovelo oposto encontrar o joelho. Alterne os lados.",
    scene: S.colchonete,
    base: { t: -118, ua: 175, fa: -95, th: 150, sh: 70, ft: 160, th2: 100, sh2: 96, ft2: 186, anchor: { j: "hip", at: [100, GROUND - 8] } },
    frames: [{}, { t: -128, th: 100, sh: 96, ft: 186, th2: 150, sh2: 70, ft2: 160 }] },
  { id: "abdominal-obliquo", nome: "Abdominal oblíquo", alvo: "Abdômen", equip: "Nenhum",
    dicas: "Deitado, joelhos dobrados e pés no chão. Tire os ombros do chão e leve a mão até o calcanhar do mesmo lado, inclinando o tronco para a lateral. Alterne os lados.",
    scene: S.colchonete,
    base: { t: -92, ua: 92, fa: 92, ua2: 92, fa2: 92, th: 150, sh: 30, ft: 100, anchor: { j: "hip", at: [104, GROUND - 8] }, ikLeg: [140, GROUND - 4], ikLegBend: -1 },
    frames: [{}, { t: -116, ua: 66, fa: 72 }, {}, { t: -116, ua2: 66, fa2: 72 }] },
  { id: "elevacao-pernas", nome: "Elevação de pernas", alvo: "Abdômen", equip: "Nenhum",
    dicas: "Deitado, mãos ao lado do corpo. Suba as pernas esticadas até a vertical e desça devagar sem encostar no chão.",
    scene: S.colchonete,
    base: { t: -90, ua: 90, fa: 90, th: 96, sh: 96, ft: 186, anchor: { j: "hip", at: [100, GROUND - 8] } },
    frames: [{}, { th: 178, sh: 178, ft: 96 }] },
  { id: "ponte", nome: "Ponte de glúteo", alvo: "Glúteos", equip: "Nenhum",
    dicas: "Deitado, joelhos dobrados e pés no chão. Suba o quadril contraindo os glúteos, segure 1 segundo e desça.",
    scene: S.colchonete,
    base: { t: -90, ua: 90, fa: 90, th: 150, sh: 30, anchor: { j: "hip", at: [100, GROUND - 8] }, ikLeg: [138, GROUND - 4], ikLegBend: -1 },
    frames: [{}, { t: -62, ua: 90, fa: 90, anchor: { j: "hip", at: [100, GROUND - 30] } }] },
  { id: "polichinelo", nome: "Polichinelo", alvo: "Corpo inteiro", equip: "Nenhum",
    dicas: "Salte abrindo pernas e braços ao mesmo tempo e volte à posição inicial. Ritmo constante.",
    base: { view: "front", ua: 8, fa: 8, th: 3, sh: 3 }, frames: [{}, { ua: 165, fa: 172, th: 20, sh: 20 }] },
  { id: "panturrilha", nome: "Panturrilha em pé", alvo: "Panturrilha", equip: "Nenhum",
    dicas: "Em pé, suba na ponta dos pés o máximo possível, segure 1 segundo e desça devagar.",
    base: { ...STAND, anchor: { j: "toe", at: [111, GROUND - 4] } }, frames: [{}, { ft: 40 }] },
  { id: "mergulho-banco", nome: "Mergulho no banco", alvo: "Tríceps", equip: "Banco",
    dicas: "Mãos na borda do banco atrás do corpo, pernas à frente. Desça dobrando os cotovelos para trás e suba.",
    scene: S.banco(30, 100, 50),
    base: { ...STAND, anchor: { j: "hip", at: [84, 94] }, ikHand: [74, 98], ikHandBend: 1, ikLeg: [150, GROUND - 4], ikLegBend: -1 },
    frames: [{}, { anchor: { j: "hip", at: [86, 116] } }] },
  { id: "superman", nome: "Superman", alvo: "Lombar", equip: "Nenhum",
    dicas: "Deitado de barriga para baixo, braços esticados à frente. Tire braços e pernas do chão ao mesmo tempo e segure.",
    scene: S.colchonete,
    base: { t: 90, h: 0, ua: 90, fa: 90, th: -90, sh: -90, ft: -180, anchor: { j: "hip", at: [88, GROUND - 8] } },
    frames: [{}, { t: 104, ua: 112, fa: 112, th: -100, sh: -104, ft: -190 }] },
  { id: "escalador", nome: "Escalador (mountain climber)", alvo: "Abdômen", equip: "Nenhum",
    dicas: "Em posição de flexão com braços esticados, traga um joelho de cada vez em direção ao peito, alternando rápido.",
    scene: S.colchonete,
    base: { ...PLANK, th2: -63.4, sh2: -63.4, ft2: 160, anchor: { j: "hand", at: [140, GROUND - 3] } }, frames: [{}, { th: 75, sh: -70, ft: 130 }, {}, { th2: 75, sh2: -70, ft2: 130 }] },
  // ---- Halteres ----
  { id: "rosca-direta", nome: "Rosca direta", alvo: "Bíceps", equip: "Halter",
    dicas: "Em pé, cotovelos colados ao corpo. Suba os halteres dobrando os cotovelos e desça devagar.",
    props: [P.halter], base: { ...STAND }, frames: [{}, { ua: 8, fa: 160 }] },
  { id: "rosca-martelo", nome: "Rosca martelo", alvo: "Bíceps", equip: "Halter",
    dicas: "Igual à rosca direta, mas com as palmas viradas uma para a outra (pegada neutra). Trabalha também o antebraço.",
    props: [P.halter], base: { ...STAND }, frames: [{}, { ua: 8, fa: 160 }, {}, { ua2: 8, fa2: 160 }] },
  { id: "triceps-frances", nome: "Tríceps francês", alvo: "Tríceps", equip: "Halter",
    dicas: "Segure um halter com as duas mãos acima da cabeça. Desça atrás da cabeça dobrando só os cotovelos e suba.",
    props: [P.halterUm], base: { ...STAND, ua: 172, fa: 178 }, frames: [{}, { ua: 165, fa: -30 }] },
  { id: "triceps-coice", nome: "Tríceps coice", alvo: "Tríceps", equip: "Halter",
    dicas: "Tronco inclinado à frente, cotovelo alto e parado junto ao corpo. Estique o braço para trás e volte.",
    props: [P.halterUm], base: { ...STAND, t: 112, th: 25, sh: -12, ua: -82, fa: 0, ua2: 20, fa2: 40 }, frames: [{}, { fa: -84 }] },
  { id: "desenvolvimento", nome: "Desenvolvimento com halteres", alvo: "Ombro", equip: "Halter",
    dicas: "Halteres na altura das orelhas, cotovelos abertos. Empurre para cima até quase esticar os braços e desça.",
    props: [P.halter], base: { view: "front", ua: 88, fa: 180, th: 3, sh: 3 }, frames: [{}, { ua: 158, fa: 176 }] },
  { id: "elevacao-lateral", nome: "Elevação lateral", alvo: "Ombro", equip: "Halter",
    dicas: "Braços quase esticados ao lado do corpo. Suba os halteres pelas laterais até a altura dos ombros e desça devagar.",
    props: [P.halter], base: { view: "front", ua: 10, fa: 12, th: 3, sh: 3 }, frames: [{}, { ua: 86, fa: 90 }] },
  { id: "elevacao-frontal", nome: "Elevação frontal", alvo: "Ombro", equip: "Halter",
    dicas: "Suba os halteres à frente do corpo com braços quase esticados até a altura dos ombros e desça devagar.",
    props: [P.halter], base: { ...STAND, fa: 4 }, frames: [{}, { ua: 88, fa: 92 }] },
  { id: "remada-halter", nome: "Remada curvada com halteres", alvo: "Costas", equip: "Halter",
    dicas: "Tronco inclinado e costas retas. Puxe os halteres em direção ao quadril, levando os cotovelos para trás.",
    props: [P.halter], base: { ...STAND, t: 115, th: 25, sh: -14 }, frames: [{}, { ua: -140, fa: 4 }] },
  { id: "supino-halter", nome: "Supino com halteres", alvo: "Peito", equip: "Halter",
    dicas: "Deitado no banco, halteres na linha do peito. Empurre para cima e desça controlando até os cotovelos passarem um pouco do banco.",
    props: [P.halter], scene: S.banco(56, 108, 92),
    base: { t: -90, ua: 180, fa: 180, anchor: { j: "hip", at: [128, 104] }, th: 100, sh: 0, ikLeg: [160, GROUND - 4], ikLegBend: -1 },
    frames: [{}, { ua: 15, fa: 178 }] },
  { id: "agachamento-halter", nome: "Agachamento com halteres", alvo: "Quadríceps", equip: "Halter",
    dicas: "Halteres ao lado do corpo. Desça como no agachamento livre, costas retas e peso nos calcanhares.",
    props: [P.halter], base: { ...STAND }, frames: [{}, { t: 152, th: 82, sh: -34, ua: -8, fa: -6 }] },
  { id: "stiff", nome: "Stiff com halteres", alvo: "Posterior de coxa", equip: "Halter",
    dicas: "Joelhos levemente dobrados. Leve o quadril para trás descendo os halteres rente às pernas, costas sempre retas.",
    props: [P.halter], base: { ...STAND }, frames: [{}, { t: 100, th: 12, sh: -2 }] },
  { id: "afundo-halter", nome: "Afundo com halteres", alvo: "Glúteos", equip: "Halter",
    dicas: "Halteres ao lado do corpo. Dê um passo à frente e desça até o joelho de trás quase tocar o chão.",
    props: [P.halter],
    base: { ...STAND, th: 18, sh: 0, th2: -22, sh2: -22, ft2: 150, anchor: { j: "ank", at: [118, GROUND - 4] } },
    frames: [{}, { th: 78, sh: -4, th2: -8, sh2: -78, ft2: 170 }] },
  // ---- Máquina (estação de musculação, placas de 7 kg) ----
  { id: "puxada-alta", nome: "Puxada alta (pulley)", alvo: "Costas", equip: "Máquina",
    dicas: "Sentado, coxas presas no apoio. Puxe a barra até a altura do queixo levando os cotovelos para baixo e volte devagar.",
    props: [P.cabo([112, 14]), P.barra], scene: S.torre(16) + S.viga(25, 116, 10) + S.roldana(112, 14) + S.banco(70, 112, 44),
    base: { ...SEAT(92, 108), ua: 168, fa: 170 }, frames: [{}, { ua: -18, fa: 158 }] },
  { id: "remada-baixa", nome: "Remada baixa (polia)", alvo: "Costas", equip: "Máquina",
    dicas: "Sentado com joelhos levemente dobrados. Puxe o puxador até o abdômen, peito aberto e cotovelos para trás.",
    props: [P.cabo([176, 128]), P.barra], scene: S.torre(180 - 10) + S.roldana(176, 128) + S.banco(40, 124, 50) +
      `<line x1="166" y1="${GROUND - 26}" x2="166" y2="${GROUND}" stroke="${PROP}" stroke-width="5" stroke-linecap="round"/>`,
    base: { t: 175, ua: 88, fa: 90, th: 86, sh: 70, ft: 170, anchor: { j: "hip", at: [66, 120] } }, frames: [{}, { t: 182, ua: -50, fa: 92 }] },
  { id: "supino-maquina", nome: "Supino na máquina", alvo: "Peito", equip: "Máquina",
    dicas: "Costas apoiadas, pegadas na altura do peito. Empurre para a frente até quase esticar os braços e volte controlando.",
    props: [P.barra], scene: S.torre(170) + S.encosto(62, 50, 112) + S.banco(56, 112, 40),
    base: { ...SEAT(72, 108), t: 176, ua: 90, fa: 90 }, frames: [{}, { ua: -30, fa: 84 }] },
  { id: "voador", nome: "Voador (crucifixo na máquina)", alvo: "Peito", equip: "Máquina",
    dicas: "Sentado, braços abertos apoiados nas almofadas. Feche os braços à frente do peito e volte devagar.",
    props: [P.manopla], scene: S.banco(78, 112, 44),
    base: { view: "front", ua: 92, fa: 180, th: 80, sh: 8, lua: 1, anchor: { j: "hip", at: [100, 108] } }, frames: [{}, { lua: 0.3, ua: 95, fa: 176 }] },
  { id: "cadeira-extensora", nome: "Cadeira extensora", alvo: "Quadríceps", equip: "Máquina",
    dicas: "Sentado, rolo na frente dos tornozelos. Estique as pernas até quase travar os joelhos e desça devagar.",
    props: [P.rolo("ank")], scene: S.torre(170) + S.encosto(62, 56, 112) + S.banco(56, 112, 44),
    base: { ...SEAT(72, 108), t: 176, ua: 10, fa: 60, sh: 2, ft: 92 }, frames: [{}, { sh: 84, ft: 170 }] },
  { id: "cadeira-flexora", nome: "Flexora", alvo: "Posterior de coxa", equip: "Máquina",
    dicas: "Sentado, rolo atrás dos tornozelos. Dobre os joelhos puxando o rolo para baixo e volte devagar.",
    props: [P.rolo("ank")], scene: S.torre(170) + S.encosto(62, 56, 112) + S.banco(56, 112, 44),
    base: { ...SEAT(72, 108), t: 176, ua: 10, fa: 60, sh: 84, ft: 170 }, frames: [{}, { sh: -14, ft: 80 }] },
  { id: "triceps-polia", nome: "Tríceps na polia", alvo: "Tríceps", equip: "Máquina",
    dicas: "Em pé de frente para a polia, cotovelos colados ao corpo. Empurre a barra para baixo até esticar os braços.",
    props: [P.cabo([128, 14]), P.barra], scene: S.torre(150) + S.viga(128, 159, 10) + S.roldana(128, 14),
    base: { ...STAND, t: 172, ua: 4, fa: 150, anchor: { j: "ank", at: [96, GROUND - 4] } }, frames: [{}, { fa: 8 }] },
  { id: "rosca-polia", nome: "Rosca na polia", alvo: "Bíceps", equip: "Máquina",
    dicas: "Em pé de frente para a polia baixa, cotovelos parados. Suba a barra dobrando os cotovelos e desça devagar.",
    props: [P.cabo([140, 136]), P.barra], scene: S.torre(150) + S.roldana(140, 136),
    base: { ...STAND, ua: 2, fa: 14, anchor: { j: "ank", at: [96, GROUND - 4] } }, frames: [{}, { fa: 158 }] },
  { id: "leg-press", nome: "Leg press", alvo: "Quadríceps", equip: "Máquina",
    dicas: "Costas bem apoiadas, pés na plataforma na largura dos ombros. Empurre até quase esticar as pernas e volte devagar.",
    props: [P.plataforma], scene: S.torre(14) +
      `<line x1="54" y1="72" x2="80" y2="118" stroke="${PROP}" stroke-width="6" stroke-linecap="round"/><rect x="62" y="118" width="40" height="6" rx="3" fill="${PROP}"/><line x1="80" y1="124" x2="80" y2="${GROUND}" stroke="${PROP}" stroke-width="4"/>`,
    base: { t: -150, ua: 100, fa: 60, ft: 180, anchor: { j: "hip", at: [86, 114] }, ikLeg: [126, 86], ikLegBend: -1 },
    frames: [{}, { ikLeg: [148, 76] }] },
];

/* ---------- Animação ---------- */
const isObj = v => v && typeof v === "object" && !Array.isArray(v);
function lerp(a, b, t) {
  if (typeof a === "number" && typeof b === "number") return a + (b - a) * t;
  if (Array.isArray(a) && Array.isArray(b)) return a.map((v, i) => lerp(v, b[i], t));
  if (isObj(a) && isObj(b)) { const o = {}; for (const k in a) o[k] = k in b ? lerp(a[k], b[k], t) : a[k]; return o; }
  return t < .5 ? a : b;
}
const ease = t => t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
const r1 = v => Math.round(v * 10) / 10;
function poses(ex) { return ex.frames.map(f => ({ ...ex.base, ...f })); }
function shapesFor(ex, p) { const J = joints(p); return [...body(J, p), ...(ex.props || []).flatMap(fn => fn(J, p))]; }
function attrsStr(o) { return Object.entries(o).map(([k, v]) => `${k}="${r1(v)}"`).join(" "); }
function frame(ex, p) { return shapesFor(ex, p).map(s => `<${s.tag} ${attrsStr(s.a)} ${s.s}/>`).join(""); }
function svgWrap(inner, scene = "") {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 160"><rect width="200" height="160" rx="16" fill="${BG}"/>${S.chao}<g transform="translate(100 ${GROUND}) scale(.86) translate(-100 -${GROUND})">${scene}${inner}</g></svg>`;
}
function animated(ex) {
  const ps = poses(ex); const N = ps.length; const HOLD = 0.35, MOVE = 0.85, STEPS = 10;
  const samples = []; let t = 0;
  for (let i = 0; i < N; i++) {
    const a = ps[i], b = ps[(i + 1) % N];
    samples.push([t, a]); t += HOLD;
    for (let k = 0; k <= STEPS; k++) samples.push([t + MOVE * k / STEPS, lerp(a, b, ease(k / STEPS))]);
    t += MOVE;
  }
  const total = t;
  const per = samples.map(([, p]) => shapesFor(ex, p));
  const keyTimes = samples.map(([tt]) => (tt / total).toFixed(4)).join(";");
  const first = per[0];
  const out = first.map((s, i) => {
    const anims = []; const st = {};
    for (const k of Object.keys(s.a)) {
      const vals = per.map(sh => r1(sh[i].a[k]));
      if (vals.every(v => v === vals[0])) st[k] = vals[0];
      else { st[k] = vals[0]; anims.push(`<animate attributeName="${k}" values="${vals.join(";")}" keyTimes="${keyTimes}" dur="${total.toFixed(2)}s" repeatCount="indefinite"/>`); }
    }
    const a = Object.entries(st).map(([k, v]) => `${k}="${v}"`).join(" ");
    return anims.length ? `<${s.tag} ${a} ${s.s}>${anims.join("")}</${s.tag}>` : `<${s.tag} ${a} ${s.s}/>`;
  }).join("");
  return svgWrap(out, ex.scene);
}

/* ---------- Saída ---------- */
const outDir = path.join(ROOT, "img", "ex");
fs.mkdirSync(outDir, { recursive: true });
for (const ex of E) fs.writeFileSync(path.join(outDir, ex.id + ".svg"), animated(ex));
const cat = E.map(e => ({ id: "ex-" + e.id, nome: e.nome, alvo: e.alvo, equipamento: e.equip, figura: e.id, dicas: e.dicas, unidade: e.unidade || "reps" }));
fs.writeFileSync(path.join(ROOT, "catalogo.js"), "// Gerado por tools/figuras.mjs. Exercícios padrão (também gravados no banco).\nwindow.CATALOGO = " + JSON.stringify(cat, null, 0).replace(/\},\{/g, "},\n{") + ";\n");
const q = s => "'" + String(s).replace(/'/g, "''") + "'";
fs.mkdirSync(path.join(ROOT, "supabase"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "supabase", "exercicios.sql"),
  "-- Exercícios padrão (gerado por tools/figuras.mjs). Pode rodar mais de uma vez.\n" +
  "insert into public.acad_exercicios (id, nome, alvo, equipamento, figura, dicas, unidade, padrao) values\n" +
  cat.map(c => `  (${q(c.id)}, ${q(c.nome)}, ${q(c.alvo)}, ${q(c.equipamento)}, ${q(c.figura)}, ${q(c.dicas)}, ${q(c.unidade)}, true)`).join(",\n") +
  "\non conflict (id) do update set nome = excluded.nome, alvo = excluded.alvo, equipamento = excluded.equipamento,\n  figura = excluded.figura, dicas = excluded.dicas, unidade = excluded.unidade, padrao = true;\n");
if (process.argv.includes("--debug")) {
  const html = E.map(ex => `<div><b>${ex.nome}</b><div style="display:flex;gap:4px">${poses(ex).map(p => `<div style="width:200px">${svgWrap(frame(ex, p), ex.scene)}</div>`).join("")}</div></div>`).join("");
  fs.writeFileSync(path.join(ROOT, "tools", "debug.html"), `<!doctype html><meta charset="utf-8"><body style="font:12px sans-serif;display:grid;grid-template-columns:repeat(2,1fr);gap:8px;width:1700px">${html}</body>`);
}
console.log(E.length + " exercícios gerados");
