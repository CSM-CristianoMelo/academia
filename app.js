(function(){
"use strict";
/* ============ Configuração ============ */
const CFG = window.ACADEMIA_CONFIG || {};
const API = (CFG.supabaseUrl || "").replace(/\/+$/, "");
const KEY = CFG.supabaseKey || "";
const HAS_SYNC = !!(API && KEY);
const APP_VERSION = 7; // ao publicar: aumente aqui, em version.json e VERSAO no sw.js
const CATALOGO = window.CATALOGO || [];
const DIAS = ["D","S","T","Q","Q","S","S"];
const DIAS_NOME = ["domingo","segunda-feira","terça-feira","quarta-feira","quinta-feira","sexta-feira","sábado"];
const ALVOS = ["Peito","Costas","Ombro","Bíceps","Tríceps","Abdômen","Lombar","Quadríceps","Posterior de coxa","Glúteos","Panturrilha","Corpo inteiro"];
const EQUIPS = ["Nenhum","Halter","Máquina","Banco","Barra","Elástico"];
const CORES = ["#0c7c5e","#2f6fd0","#c25a12","#8a4fc7","#b8326a","#4f8a10","#0f8a9c","#8a6d12"];
// Colunas de cada tabela no banco (o resto do objeto local não é enviado). Ordem = ordem de envio.
const COLS = {
  membros:["id","nome","cor","ordem","criado_em","excluido"],
  exercicios:["id","nome","alvo","equipamento","figura","imagem_url","dicas","unidade","padrao","criado_em","excluido"],
  planos:["id","membro_id","nome","dias","descanso_seg","ordem","criado_em","excluido"],
  plano_itens:["id","plano_id","exercicio_id","ordem","series","reps","carga_kg","placas","descanso_seg","obs","criado_em","excluido"],
  treinos:["id","plano_id","membro_id","plano_nome","inicio","fim","itens","feitas","criado_em","excluido"],
  config:["id","valor"]
};
const TABLES = Object.keys(COLS);
// O banco é compartilhado com os outros apps da família: lá, as tabelas deste app começam com "acad_".
const rota = t => "/rest/v1/acad_"+t;

const $ = id => document.getElementById(id);
const store = {
  get(k,d){ try{ const v = localStorage.getItem("academia:"+k); return v ? JSON.parse(v) : d; }catch(e){ return d; } },
  set(k,v){ try{ localStorage.setItem("academia:"+k, JSON.stringify(v)); }catch(e){ toast("Memória do aparelho cheia"); } },
  del(k){ try{ localStorage.removeItem("academia:"+k); }catch(e){} }
};
function h(tag, attrs, ...kids){
  const e = document.createElement(tag);
  for(const [k,v] of Object.entries(attrs||{})){
    if(v==null || v===false) continue;
    if(k.startsWith("on")) e[k] = v;
    else if(k==="class") e.className = v;
    else if(k==="style") e.style.cssText = v;
    else if(k==="value") e.value = v;
    else e.setAttribute(k, v===true ? "" : v);
  }
  for(const c of kids.flat(Infinity)){ if(c==null || c===false) continue; e.append(c.nodeType ? c : String(c)); }
  return e;
}
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2,8);
const nowIso = () => new Date().toISOString();
const pad = n => String(n).padStart(2,"0");
const mmss = s => { s = Math.max(0, Math.round(s)); return Math.floor(s/60)+":"+pad(s%60); };
const hhmmss = s => { s = Math.max(0, Math.floor(s)); const hh=Math.floor(s/3600); return (hh? hh+":"+pad(Math.floor(s/60)%60) : Math.floor(s/60))+":"+pad(s%60); };
const kgFmt = v => (Math.round(Number(v)*10)/10).toLocaleString("pt-BR")+" kg";
let toastT; function toast(msg){ const t=$("toast"); t.textContent=msg; t.hidden=false; clearTimeout(toastT); toastT=setTimeout(()=>t.hidden=true,2400); }
function showBanner(msg){ const b=$("banner"); b.textContent=msg||""; b.hidden=!msg; }
// Botão que pede um segundo toque para confirmar (exclusões, parar treino...)
function armedBtn(label, armedLabel, cls, onConfirm){
  const b = h("button",{type:"button", class:"btn "+(cls||"danger")}, label); let armed=false, t;
  b.onclick = () => {
    if(!armed){ armed=true; b.classList.add("armed"); b.textContent=armedLabel; t=setTimeout(()=>{armed=false;b.classList.remove("armed");b.textContent=label;},3500); return; }
    clearTimeout(t); armed=false; b.classList.remove("armed"); b.textContent=label; onConfirm();
  };
  return b;
}

/* ============ Troca de banco ============ */
// Quando o endereço do banco muda, o login antigo não vale mais e tudo precisa ser recebido de novo.
// Os dados do aparelho ficam; na primeira sincronização, conferirBanco() manda o que o banco novo não tiver.
if(HAS_SYNC && store.get("base",null)!==API){
  if(store.get("session",null) || store.get("lastPull",null) || store.get("dirty",[]).length) store.set("trocaBanco",true);
  ["session","familia","lastPull"].forEach(store.del);
  store.set("base",API);
}

/* ============ Estado ============ */
const S = {
  db: {}, dirty: new Set(store.get("dirty",[])), lastPull: store.get("lastPull",{}),
  session: store.get("session",null), familia: store.get("familia",null), membro: store.get("membro",null),
  prefs: Object.assign({som:true, vibrar:true}, store.get("prefs",{})),
  rest: store.get("rest",null), runOpen: false, runExpand: null,
  online: null, syncing: false, tab: "hoje", plano: null, filtro: {alvo:null, equip:null, q:""}
};
for(const t of TABLES) S.db[t] = new Map((store.get("db:"+t,[])).map(r => [r.id, r]));
// exercícios padrão: entram sem precisar de internet (também estão no banco)
for(const c of CATALOGO) if(!S.db.exercicios.has(c.id)) S.db.exercicios.set(c.id, Object.assign({imagem_url:null, padrao:true, excluido:false, criado_em:"2026-12-01T00:00:00Z"}, c));

let saveT=null;
function saveLocal(){ clearTimeout(saveT); saveT=setTimeout(saveNow,150); }
function saveNow(){ for(const t of TABLES) store.set("db:"+t,[...S.db[t].values()]); store.set("dirty",[...S.dirty]); store.set("lastPull",S.lastPull); }
window.addEventListener("pagehide", saveNow);
let syncT=null;
function put(t, row){
  row._t = Date.now();
  S.db[t].set(row.id, row); S.dirty.add(t+"|"+row.id); saveLocal(); render();
  clearTimeout(syncT); syncT=setTimeout(sync, 800);
  return row;
}
const all = (t, f) => [...S.db[t].values()].filter(r => !r.excluido && (!f || f(r)));
const get = (t, id) => { const r = S.db[t].get(id); return r && !r.excluido ? r : null; };
const placaKg = () => { const c=S.db.config.get("geral"); const v = c && c.valor && Number(c.valor.placa_kg); return v>0 ? v : 7; };

const membros = () => all("membros").sort((a,b)=>(a.ordem||0)-(b.ordem||0) || (a.criado_em||"").localeCompare(b.criado_em||""));
function membroAtual(){ let m = get("membros",S.membro); if(!m){ m = membros()[0]||null; S.membro = m && m.id; store.set("membro",S.membro); } return m; }
const planosDo = mid => all("planos", p => p.membro_id===mid).sort((a,b)=>(a.ordem||0)-(b.ordem||0) || (a.criado_em||"").localeCompare(b.criado_em||""));
const itensDo = pid => all("plano_itens", i => i.plano_id===pid).sort((a,b)=>(a.ordem||0)-(b.ordem||0) || (a.criado_em||"").localeCompare(b.criado_em||""));
const exercicios = () => all("exercicios").sort((a,b)=>a.nome.localeCompare(b.nome,"pt-BR"));
const treinoAtivo = mid => all("treinos", t => t.membro_id===mid && !t.fim).sort((a,b)=>(b.inicio||"").localeCompare(a.inicio||""))[0]||null;

/* ============ Exercícios: imagem e carga ============ */
const PLACEHOLDER = "data:image/svg+xml,"+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 160"><rect width="200" height="160" rx="16" fill="#eef3f6"/><g stroke="#5d6b78" stroke-width="8" stroke-linecap="round"><line x1="70" y1="80" x2="130" y2="80"/><line x1="62" y1="62" x2="62" y2="98"/><line x1="138" y1="62" x2="138" y2="98"/><line x1="50" y1="68" x2="50" y2="92"/><line x1="150" y1="68" x2="150" y2="92"/></g></svg>');
function imgSrc(ex){ if(!ex) return PLACEHOLDER; if(ex.imagem_url) return ex.imagem_url; if(ex.figura) return "img/ex/"+encodeURIComponent(ex.figura)+".svg"; return PLACEHOLDER; }
function figImg(ex, cls){ const i = h("img",{class:cls||"fig", src:imgSrc(ex), alt:ex ? ex.nome : "", loading:"lazy"}); i.onerror=()=>{ i.onerror=null; i.src=PLACEHOLDER; }; return i; }
const ehMaquina = ex => ex && ex.equipamento==="Máquina";
const unidade = ex => ex && ex.unidade==="seg" ? "s" : "reps";
// Texto da carga, ex.: "4 placas · 28 kg"
function cargaTxt(it, ex){
  if(ehMaquina(ex) && it.placas>0) return it.placas+(it.placas===1?" placa":" placas")+" · "+kgFmt(it.placas*placaKg());
  if(it.carga_kg>0) return ex && ex.equipamento==="Halter" ? kgFmt(it.carga_kg)+" cada halter" : kgFmt(it.carga_kg);
  return "";
}
const resumoItem = (it, ex) => it.series+" × "+it.reps+" "+unidade(ex);
function duracaoPlano(p){
  let s=0; for(const it of itensDo(p.id)){ const ex=get("exercicios",it.exercicio_id); const rep = ex && ex.unidade==="seg" ? it.reps : it.reps*3.5;
    s += it.series*(rep+10) + Math.max(0,it.series-1)*(it.descanso_seg||p.descanso_seg||60) + 45; }
  return Math.round(s/60);
}
function daysEl(dias){ const hoje=new Date().getDay(); return h("div",{class:"days","aria-label":"Dias: "+((dias||[]).map(d=>DIAS_NOME[d]).join(", ")||"nenhum")}, DIAS.map((d,i)=>h("span",{class:((dias||[]).includes(i)?"on":"")+(i===hoje?" today":"")},d))); }
function stepper(value, {min=0,max=999,step=1,onChange,fmt}){
  let v=value; const out=h("output",{class:"num"},fmt?fmt(v):v);
  const set = n => { v=Math.max(min,Math.min(max,n)); out.textContent=fmt?fmt(v):v; onChange(v); };
  return h("div",{class:"stepper"}, h("button",{type:"button","aria-label":"Diminuir",onclick:()=>set(v-step)},"−"), out, h("button",{type:"button","aria-label":"Aumentar",onclick:()=>set(v+step)},"+"));
}

/* ============ Sheet (painel que sobe) ============ */
let sheetOnClose=null;
function openSheet(title, body, onClose){ $("sheetTitle").textContent=title; $("sheetBody").replaceChildren(body); $("sheet").hidden=false; sheetOnClose=onClose||null; $("sheet").querySelector(".panel").scrollTop=0; }
function closeSheet(){ if($("sheet").hidden) return; $("sheet").hidden=true; $("sheetBody").replaceChildren(); const f=sheetOnClose; sheetOnClose=null; if(f) f(); render(); }
$("sheetClose").onclick = closeSheet;
$("sheet").addEventListener("click", e => { if(e.target.id==="sheet") closeSheet(); });
document.addEventListener("keydown", e => { if(e.key==="Escape") closeSheet(); });

/* ============ Membros ============ */
function renderMembers(){
  const box=$("members"); box.replaceChildren();
  const atual=membroAtual();
  for(const m of membros()){
    box.append(h("button",{type:"button",class:"mchip","aria-pressed":String(atual&&atual.id===m.id),onclick:()=>{ S.membro=m.id; store.set("membro",m.id); S.plano=null; render(); }},
      h("span",{class:"av",style:"background:"+(m.cor||CORES[0])},(m.nome||"?").trim().charAt(0).toUpperCase()), m.nome||"Sem nome"));
  }
  box.append(h("button",{type:"button",class:"mchip add",onclick:novoMembroSheet},"+ Pessoa"));
}
function novoMembroSheet(){
  const inp=h("input",{class:"inp",placeholder:"Nome (ex.: Cristiano)",autocomplete:"off"});
  const go=()=>{ const n=inp.value.trim(); if(!n){ inp.focus(); return; } const m=addMembro(n); S.membro=m.id; store.set("membro",m.id); closeSheet(); toast(n+" adicionado"); };
  inp.addEventListener("keydown",e=>{ if(e.key==="Enter") go(); });
  openSheet("Nova pessoa", h("div",{class:"stack"}, h("p",{class:"hint",style:"margin:0"},"Cada pessoa da família tem os próprios planos e histórico."), inp, h("button",{class:"btn primary",type:"button",onclick:go},"Adicionar")));
  setTimeout(()=>inp.focus(),50);
}
function addMembro(nome){
  const n=membros().length;
  return put("membros",{id:newId(),nome,cor:CORES[n%CORES.length],ordem:n,criado_em:nowIso(),excluido:false});
}

/* ============ Aba Hoje ============ */
function renderHoje(){
  const v=$("v-hoje"); v.replaceChildren();
  const m=membroAtual(); const d=new Date();
  v.append(h("div",{class:"hint"},"Hoje é "+DIAS_NOME[d.getDay()]));
  if(!m){
    const inp=h("input",{class:"inp",placeholder:"Seu nome",autocomplete:"given-name"});
    const go=()=>{ const n=inp.value.trim(); if(!n) return; const x=addMembro(n); S.membro=x.id; store.set("membro",x.id); render(); };
    inp.addEventListener("keydown",e=>{ if(e.key==="Enter") go(); });
    v.append(h("div",{class:"card stack",style:"margin-top:10px"}, h("h3",{},"Quem vai treinar?"), h("p",{class:"hint",style:"margin:0"},"Cadastre a primeira pessoa. Depois dá para adicionar o resto da família no “+ Pessoa” lá em cima."), inp, h("button",{class:"btn primary",type:"button",onclick:go},"Começar")));
    return;
  }
  const ativo=treinoAtivo(m.id);
  if(ativo){
    const {feitas,total}=progresso(ativo);
    v.append(h("div",{class:"card stack",style:"margin-top:10px;border-color:var(--accent)"},
      h("div",{class:"row sb"}, h("div",{}, h("span",{class:"tag acc"},"Em andamento"), h("div",{class:"big",style:"margin-top:4px"},ativo.plano_nome||"Treino")),
        h("div",{class:"num hint",style:"text-align:right"}, feitas+" de "+total+" séries")),
      h("div",{class:"progress"},h("div",{style:"width:"+(total?feitas/total*100:0)+"%"})),
      h("button",{class:"btn primary",type:"button",onclick:()=>abrirTreino()},"Continuar treino")));
  }
  const planos=planosDo(m.id); const hoje=d.getDay();
  const deHoje=planos.filter(p=>(p.dias||[]).includes(hoje)); const outros=planos.filter(p=>!(p.dias||[]).includes(hoje));
  v.append(h("h2",{},"Treino de hoje"));
  if(!planos.length){
    v.append(h("div",{class:"card empty"},"Nenhum plano de "+m.nome+" ainda.",h("div",{style:"margin-top:10px"},h("button",{class:"btn primary",type:"button",onclick:()=>{ trocarAba("planos"); novoPlano(); }},"Criar primeiro plano"))));
  }else if(!deHoje.length){
    v.append(h("div",{class:"card hint"},"Nenhum plano marcado para "+DIAS_NOME[hoje]+". Dia de descanso, ou escolha um dos planos abaixo."));
  }
  deHoje.forEach(p=>v.append(planoCard(p,true,ativo)));
  if(outros.length){ v.append(h("h2",{},"Outros planos")); outros.forEach(p=>v.append(planoCard(p,false,ativo))); }
  const hist=all("treinos",t=>t.membro_id===m.id && t.fim).sort((a,b)=>(b.inicio||"").localeCompare(a.inicio||"")).slice(0,15);
  if(hist.length){
    v.append(h("h2",{},"Últimos treinos"));
    hist.forEach(t=>{ const {feitas,total}=progresso(t); const dur=(Date.parse(t.fim)-Date.parse(t.inicio))/1000; const dt=new Date(t.inicio);
      v.append(h("button",{type:"button",class:"item",style:"width:100%",onclick:()=>historicoSheet(t)},
        h("div",{class:"info"}, h("b",{class:"ellipsis"},t.plano_nome||"Treino"), h("span",{class:"sub"}, dt.toLocaleDateString("pt-BR",{weekday:"short",day:"2-digit",month:"short"})+" · "+hhmmss(dur))),
        h("span",{class:"tag"+(feitas>=total?" acc":"")}, feitas+"/"+total+" séries"))); });
  }
}
function planoCard(p, destaque, ativo){
  const its=itensDo(p.id);
  return h("div",{class:"card stack"},
    h("div",{class:"row sb"}, h("div",{class:"grow"}, h("div",{class:destaque?"big":"",style:destaque?"":"font-weight:800"},p.nome||"Plano sem nome"),
      h("div",{class:"hint"}, its.length+(its.length===1?" exercício":" exercícios")+(its.length?" · cerca de "+duracaoPlano(p)+" min":""))), daysEl(p.dias)),
    its.length ? h("div",{class:"row",style:"gap:6px;overflow:hidden"}, its.slice(0,6).map(it=>figImg(get("exercicios",it.exercicio_id),"thumb"))) : null,
    h("div",{class:"actions"},
      h("button",{class:"btn sm",type:"button",onclick:()=>{ trocarAba("planos"); S.plano=p.id; render(); }},"Editar"),
      h("button",{class:"btn sm primary wide",type:"button",disabled:!its.length || (ativo && ativo.plano_id===p.id),onclick:()=>iniciarTreino(p)}, ativo && ativo.plano_id===p.id ? "Em andamento" : "Iniciar treino")));
}
function historicoSheet(t){
  const body=h("div",{class:"stack"});
  const dur=(Date.parse(t.fim)-Date.parse(t.inicio))/1000;
  body.append(h("p",{class:"hint",style:"margin:0"}, new Date(t.inicio).toLocaleString("pt-BR",{dateStyle:"full",timeStyle:"short"})+" · duração "+hhmmss(dur)));
  for(const it of (t.itens||[])){
    const n=(t.feitas||{})[it.id]||0;
    body.append(h("div",{class:"item"}, figImg(it,"thumb"), h("div",{class:"info"}, h("b",{},it.nome), h("span",{class:"sub"}, n+" de "+it.series+" séries · "+it.reps+" "+unidade(it)+(it.carga?" · "+it.carga:"")))));
  }
  body.append(h("div",{class:"actions"}, armedBtn("Apagar do histórico","Toque de novo para apagar","danger",()=>{ put("treinos",Object.assign({},t,{excluido:true})); closeSheet(); toast("Apagado"); })));
  openSheet(t.plano_nome||"Treino", body);
}

/* ============ Aba Planos ============ */
function renderPlanos(){
  const v=$("v-planos"); v.replaceChildren();
  const m=membroAtual();
  if(!m){ v.append(h("div",{class:"card empty"},"Cadastre uma pessoa primeiro (botão “+ Pessoa”).")); return; }
  const p=S.plano && get("planos",S.plano);
  if(p && p.membro_id===m.id) return renderEditor(v,p);
  S.plano=null;
  v.append(h("div",{class:"row sb"}, h("h2",{style:"margin:6px 0"},"Planos de "+m.nome), h("button",{class:"btn sm primary",type:"button",onclick:novoPlano},"+ Novo plano")));
  const ps=planosDo(m.id);
  if(!ps.length) v.append(h("div",{class:"card empty"},"Nenhum plano ainda. Crie um (ex.: “Treino A: peito e tríceps”), escolha os dias da semana e adicione os exercícios."));
  for(const p of ps){
    const its=itensDo(p.id);
    v.append(h("button",{type:"button",class:"card plan",style:"margin-top:10px",onclick:()=>{ S.plano=p.id; render(); window.scrollTo(0,0); }},
      h("div",{class:"row sb"}, h("b",{class:"grow ellipsis",style:"font-size:16px"},p.nome||"Plano sem nome"), daysEl(p.dias)),
      h("span",{class:"hint"}, its.length ? its.map(it=>{ const e=get("exercicios",it.exercicio_id); return e?e.nome:"?"; }).join(" · ") : "Sem exercícios")));
  }
}
function novoPlano(){
  const m=membroAtual(); if(!m) return;
  const p=put("planos",{id:newId(),membro_id:m.id,nome:"",dias:[],descanso_seg:60,ordem:planosDo(m.id).length,criado_em:nowIso(),excluido:false});
  S.plano=p.id; render(); setTimeout(()=>{ const i=$("planoNome"); if(i) i.focus(); },50);
}
function renderEditor(v,p){
  // sempre parte da versão mais recente (a tela pode não ter sido redesenhada enquanto se digita)
  const atual = () => get("planos",p.id)||p;
  const upd = patch => put("planos",Object.assign({},atual(),patch));
  const nome=h("input",{class:"inp",id:"planoNome",value:p.nome||"",placeholder:"Nome do plano (ex.: Treino A)",autocomplete:"off"});
  let nomeT=null; const salvaNome=()=>{ clearTimeout(nomeT); if(nome.value.trim()!==(atual().nome||"")) upd({nome:nome.value.trim()}); };
  nome.addEventListener("input",()=>{ clearTimeout(nomeT); nomeT=setTimeout(salvaNome,400); });
  nome.addEventListener("change",salvaNome); nome.addEventListener("blur",salvaNome);
  nome.addEventListener("keydown",e=>{ if(e.key==="Enter") nome.blur(); });
  const dias=h("div",{class:"daypick"}, DIAS.map((d,i)=>h("button",{type:"button","aria-pressed":String((p.dias||[]).includes(i)),"aria-label":DIAS_NOME[i],onclick:()=>{
    salvaNome(); const s=new Set(atual().dias||[]); s.has(i)?s.delete(i):s.add(i); upd({dias:[...s].sort()}); }},d)));
  v.append(h("button",{class:"btn sm",type:"button",onclick:()=>{ salvaNome(); const cur=atual(); if(!cur.nome && !itensDo(p.id).length) put("planos",Object.assign({},cur,{excluido:true})); S.plano=null; render(); }},"‹ Planos"));
  v.append(h("div",{class:"card stack",style:"margin-top:10px"},
    h("div",{class:"field"},h("label",{for:"planoNome"},"Nome"),nome),
    h("div",{},h("span",{class:"lbl"},"Dias da semana"),dias),
    h("div",{},h("span",{class:"lbl"},"Descanso entre séries"), stepper(p.descanso_seg||60,{min:10,max:600,step:15,fmt:mmss,onChange:x=>upd({descanso_seg:x})}))));
  const its=itensDo(p.id);
  v.append(h("div",{class:"row sb"}, h("h2",{},"Exercícios ("+its.length+")"), its.length>1?h("span",{class:"hint"},"↑↓ muda a ordem"):null));
  if(!its.length) v.append(h("div",{class:"card empty"},"Adicione os exercícios na ordem em que vai fazer. Dá para reordenar depois."));
  its.forEach((it,i)=>{
    const ex=get("exercicios",it.exercicio_id); const carga=cargaTxt(it,ex);
    v.append(h("div",{class:"item"},
      h("span",{class:"num",style:"width:18px;text-align:center;font-weight:800;color:var(--muted)"},i+1),
      figImg(ex,"thumb"),
      h("button",{type:"button",class:"info",onclick:()=>itemSheet(it)}, h("b",{class:"ellipsis"},ex?ex.nome:"Exercício removido"),
        h("span",{class:"sub"}, resumoItem(it,ex)+" · descanso "+mmss(it.descanso_seg||p.descanso_seg||60)), carga?h("div",{},h("span",{class:"setup"},carga)):null),
      h("div",{class:"ord"}, h("button",{type:"button",class:"icon","aria-label":"Subir",disabled:i===0,onclick:()=>mover(p.id,i,-1)},"↑"),
        h("button",{type:"button",class:"icon","aria-label":"Descer",disabled:i===its.length-1,onclick:()=>mover(p.id,i,1)},"↓"))));
  });
  v.append(h("div",{class:"actions",style:"margin-top:6px"}, h("button",{class:"btn wide",type:"button",onclick:()=>pickerSheet(p)},"+ Adicionar exercício")));
  v.append(h("div",{class:"actions",style:"margin-top:18px"},
    h("button",{class:"btn primary wide",type:"button",disabled:!its.length,onclick:()=>iniciarTreino(atual())},"Iniciar este treino")));
  v.append(h("div",{class:"actions",style:"margin-top:8px"},
    h("button",{class:"btn sm",type:"button",onclick:()=>copiarSheet(atual())},"Copiar para…"),
    armedBtn("Excluir plano","Toque de novo para excluir","danger sm",()=>{ upd({excluido:true}); its.forEach(it=>put("plano_itens",Object.assign({},it,{excluido:true}))); S.plano=null; render(); toast("Plano excluído"); })));
}
function mover(pid,i,d){
  const its=itensDo(pid); const j=i+d; if(j<0||j>=its.length) return;
  [its[i],its[j]]=[its[j],its[i]];
  its.forEach((it,k)=>{ if(it.ordem!==k) put("plano_itens",Object.assign({},it,{ordem:k})); });
}
function copiarSheet(p){
  const body=h("div",{class:"stack"}, h("p",{class:"hint",style:"margin:0"},"Cria uma cópia deste plano, com os mesmos exercícios, para outra pessoa (ou para a mesma)."));
  for(const m of membros()) body.append(h("button",{type:"button",class:"btn",onclick:()=>{
    const np=put("planos",Object.assign({},p,{id:newId(),membro_id:m.id,nome:(p.nome||"Plano")+(m.id===p.membro_id?" (cópia)":""),criado_em:nowIso(),ordem:planosDo(m.id).length}));
    itensDo(p.id).forEach(it=>put("plano_itens",Object.assign({},it,{id:newId(),plano_id:np.id,criado_em:nowIso()})));
    closeSheet(); toast("Plano copiado para "+m.nome); }}, m.nome));
  openSheet("Copiar plano", body);
}
function filtroUI(onChange){
  const f=S.filtro;
  const q=h("input",{class:"inp",type:"search",placeholder:"Buscar exercício",value:f.q,autocomplete:"off"});
  q.addEventListener("input",()=>{ f.q=q.value; onChange(); });
  const chipRow=(list,key)=>h("div",{class:"chips scroll"}, h("button",{type:"button",class:"chip","aria-pressed":String(!f[key]),onclick:()=>{ f[key]=null; onChange(true); }},"Todos"),
    list.map(x=>h("button",{type:"button",class:"chip","aria-pressed":String(f[key]===x),onclick:()=>{ f[key]=f[key]===x?null:x; onChange(true); }},x)));
  const alvos=[...new Set(ALVOS.concat(exercicios().map(e=>e.alvo).filter(Boolean)))].filter(a=>exercicios().some(e=>e.alvo===a));
  const equips=[...new Set(EQUIPS.concat(exercicios().map(e=>e.equipamento).filter(Boolean)))].filter(a=>exercicios().some(e=>e.equipamento===a));
  return h("div",{class:"stack"}, q, chipRow(alvos,"alvo"), chipRow(equips,"equip"));
}
function filtrados(){
  const f=S.filtro; const q=f.q.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"");
  return exercicios().filter(e=>(!f.alvo||e.alvo===f.alvo)&&(!f.equip||e.equipamento===f.equip)&&(!q||(e.nome+" "+e.alvo+" "+e.equipamento).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"").includes(q)));
}
function exCard(e,onclick,extra){
  return h("button",{type:"button",class:"excard",onclick}, figImg(e), h("b",{},e.nome), h("div",{class:"tags"}, e.alvo?h("span",{class:"tag acc"},e.alvo):null, e.equipamento?h("span",{class:"tag"},e.equipamento):null), extra||null);
}
function pickerSheet(p){
  const body=h("div",{class:"stack"}); const grid=h("div",{class:"grid"});
  const fill=()=>{ grid.replaceChildren(); const l=filtrados(); if(!l.length) grid.append(h("div",{class:"hint"},"Nenhum exercício encontrado."));
    l.forEach(e=>{ const n=itensDo(p.id).filter(i=>i.exercicio_id===e.id).length;
      grid.append(exCard(e,()=>{ addItem(p,e); toast(e.nome+" adicionado"); fill(); }, n?h("span",{class:"tag acc"},"✓ no plano"+(n>1?" ("+n+")":"")):null)); }); };
  const mk=()=>filtroUI(re=>{ if(re) body.replaceChild(mk(), body.firstChild); fill(); });
  body.append(mk(), grid, h("button",{class:"btn primary",type:"button",onclick:closeSheet},"Pronto")); fill();
  openSheet("Adicionar exercício", body);
}
function addItem(p,e){
  const its=itensDo(p.id); const maq=ehMaquina(e);
  return put("plano_itens",{id:newId(),plano_id:p.id,exercicio_id:e.id,ordem:its.length,series:3,reps:e.unidade==="seg"?30:12,carga_kg:maq?placaKg()*2:null,placas:maq?2:null,descanso_seg:null,obs:"",criado_em:nowIso(),excluido:false});
}
function itemSheet(it){
  const ex=get("exercicios",it.exercicio_id); const p=get("planos",it.plano_id); const d=Object.assign({},it);
  const body=h("div",{class:"stack"});
  body.append(figImg(ex), h("div",{class:"tags"}, ex&&ex.alvo?h("span",{class:"tag acc"},ex.alvo):null, ex&&ex.equipamento?h("span",{class:"tag"},ex.equipamento):null));
  body.append(h("div",{class:"row2"},
    h("div",{},h("span",{class:"lbl"},"Séries"), stepper(d.series,{min:1,max:20,onChange:x=>d.series=x})),
    h("div",{},h("span",{class:"lbl"},ex&&ex.unidade==="seg"?"Segundos":"Repetições"), stepper(d.reps,{min:1,max:600,step:ex&&ex.unidade==="seg"?5:1,onChange:x=>d.reps=x}))));
  if(ehMaquina(ex)){
    const pk=placaKg(); if(d.placas==null) d.placas=d.carga_kg?Math.round(d.carga_kg/pk):0;
    const info=h("div",{class:"hint"});
    const kg=h("input",{class:"inp num",type:"number",inputmode:"decimal",min:"0",step:"0.5",value:d.carga_kg!=null?d.carga_kg:"",placeholder:"kg"});
    const st=stepper(d.placas,{min:0,max:40,onChange:x=>{ d.placas=x; d.carga_kg=x*pk; kg.value=d.carga_kg; upInfo(); }});
    const upInfo=()=>{ const real=d.placas*pk; info.replaceChildren(h("span",{class:"setup"},"Colocar "+d.placas+(d.placas===1?" placa":" placas")+" = "+kgFmt(real)),
      d.carga_kg && Math.abs(d.carga_kg-real)>0.01 ? " (mais próximo de "+kgFmt(d.carga_kg)+")" : ""); };
    kg.addEventListener("input",()=>{ const v=parseFloat(kg.value.replace(",",".")); d.carga_kg=isFinite(v)&&v>0?v:null; d.placas=d.carga_kg?Math.max(1,Math.round(d.carga_kg/pk)):0;
      st.querySelector("output").textContent=d.placas; upInfo(); });
    upInfo();
    body.append(h("div",{class:"card stack",style:"background:var(--bg)"}, h("span",{class:"lbl",style:"margin:0"},"Carga na máquina (cada placa = "+kgFmt(pk)+")"),
      h("div",{class:"row2"}, h("div",{},h("span",{class:"hint"},"Placas"),st), h("div",{class:"field"},h("span",{class:"hint"},"ou carga desejada (kg)"),kg)), info));
  }else if(ex && ex.equipamento!=="Nenhum"){
    const kg=h("input",{class:"inp num",type:"number",inputmode:"decimal",min:"0",step:"0.5",value:d.carga_kg!=null?d.carga_kg:"",placeholder:"opcional"});
    kg.addEventListener("input",()=>{ const v=parseFloat(kg.value.replace(",",".")); d.carga_kg=isFinite(v)&&v>0?v:null; });
    body.append(h("div",{class:"field"},h("label",{},ex.equipamento==="Halter"?"Peso de cada halter (kg)":"Carga (kg)"),kg));
  }
  const padrao=p?p.descanso_seg||60:60; let usaPadrao=d.descanso_seg==null;
  const restBox=h("div",{});
  const drawRest=()=>{ restBox.replaceChildren(h("span",{class:"lbl"},"Descanso entre séries"),
    h("div",{class:"chips",style:"margin-bottom:8px"}, h("button",{type:"button",class:"chip","aria-pressed":String(usaPadrao),onclick:()=>{ usaPadrao=true; d.descanso_seg=null; drawRest(); }},"Do plano ("+mmss(padrao)+")"),
      h("button",{type:"button",class:"chip","aria-pressed":String(!usaPadrao),onclick:()=>{ usaPadrao=false; d.descanso_seg=d.descanso_seg||padrao; drawRest(); }},"Próprio")),
    ...(usaPadrao?[]:[stepper(d.descanso_seg,{min:10,max:600,step:15,fmt:mmss,onChange:x=>d.descanso_seg=x})])); };
  drawRest(); body.append(restBox);
  const obs=h("textarea",{placeholder:"Observação (ex.: banco na posição 3)"}); obs.value=d.obs||"";
  body.append(h("div",{class:"field"},h("label",{},"Observação"),obs));
  if(ex && ex.dicas) body.append(h("p",{class:"hint",style:"margin:0"},ex.dicas));
  body.append(h("div",{class:"actions"},
    h("button",{class:"btn primary wide",type:"button",onclick:()=>{ d.obs=obs.value.trim(); put("plano_itens",d); closeSheet(); toast("Salvo"); }},"Salvar"),
    armedBtn("Remover","Remover do plano?","danger",()=>{ put("plano_itens",Object.assign({},it,{excluido:true})); const rest=itensDo(it.plano_id); rest.forEach((x,k)=>{ if(x.ordem!==k) put("plano_itens",Object.assign({},x,{ordem:k})); }); closeSheet(); toast("Removido do plano"); })));
  openSheet(ex?ex.nome:"Exercício", body);
}

/* ============ Aba Exercícios ============ */
function renderExercicios(){
  const v=$("v-exercicios"); v.replaceChildren();
  const grid=h("div",{class:"grid",style:"margin-top:10px"});
  const fill=()=>{ grid.replaceChildren(); const l=filtrados(); if(!l.length) grid.append(h("div",{class:"hint"},"Nenhum exercício encontrado.")); l.forEach(e=>grid.append(exCard(e,()=>exSheet(e)))); };
  const mk=()=>filtroUI(re=>{ if(re){ const n=mk(); v.replaceChild(n, v.children[1]); } fill(); });
  v.append(h("div",{class:"row sb"}, h("h2",{style:"margin:6px 0"},"Exercícios"), h("button",{class:"btn sm primary",type:"button",onclick:()=>exEditSheet(null)},"+ Novo")), mk(), grid);
  fill();
}
function exSheet(e){
  const body=h("div",{class:"stack"}, figImg(e), h("div",{class:"tags"}, e.alvo?h("span",{class:"tag acc"},e.alvo):null, e.equipamento?h("span",{class:"tag"},e.equipamento):null, e.unidade==="seg"?h("span",{class:"tag"},"por tempo"):null));
  if(e.dicas) body.append(h("p",{style:"margin:0"},e.dicas));
  const m=membroAtual(); const ps=m?planosDo(m.id):[];
  if(ps.length){
    body.append(h("span",{class:"lbl",style:"margin:6px 0 0"},"Adicionar a um plano de "+m.nome));
    body.append(h("div",{class:"chips"}, ps.map(p=>h("button",{type:"button",class:"chip",onclick:()=>{ addItem(p,e); toast("Adicionado a "+(p.nome||"plano")); }},"+ "+(p.nome||"Plano sem nome")))));
  }
  body.append(h("div",{class:"actions",style:"margin-top:6px"}, h("button",{class:"btn",type:"button",onclick:()=>exEditSheet(e)},"Editar")));
  openSheet(e.nome, body);
}
function exEditSheet(e){
  const d=Object.assign({id:newId(),nome:"",alvo:null,equipamento:"Nenhum",figura:null,imagem_url:null,dicas:"",unidade:"reps",padrao:false,criado_em:nowIso(),excluido:false}, e||{});
  const body=h("div",{class:"stack"});
  const nome=h("input",{class:"inp",value:d.nome,placeholder:"Nome do exercício",autocomplete:"off"});
  const chipSel=(list,key)=>{ const box=h("div",{class:"chips"}); const draw=()=>{ box.replaceChildren(...list.map(x=>h("button",{type:"button",class:"chip","aria-pressed":String(d[key]===x),onclick:()=>{ d[key]=x; draw(); }},x))); }; draw(); return box; };
  const prev=figImg(d); prev.style.maxWidth="260px"; prev.style.justifySelf="center";
  const figs=[...new Set(CATALOGO.map(c=>c.figura))];
  const figBox=h("div",{class:"chips scroll"});
  const drawFigs=()=>{ figBox.replaceChildren(h("button",{type:"button",class:"chip","aria-pressed":String(!d.figura),onclick:()=>{ d.figura=null; prev.src=imgSrc(d); drawFigs(); }},"Nenhuma"),
    ...figs.map(f=>{ const c=CATALOGO.find(x=>x.figura===f); return h("button",{type:"button",class:"chip","aria-pressed":String(d.figura===f),style:"padding:4px",title:c.nome,onclick:()=>{ d.figura=f; prev.src=imgSrc(d); drawFigs(); }}, h("img",{src:"img/ex/"+f+".svg",alt:c.nome,style:"width:72px;height:58px;display:block;border-radius:999px"})); })); };
  drawFigs();
  const url=h("input",{class:"inp",type:"url",value:d.imagem_url||"",placeholder:"https://… (opcional)"});
  url.addEventListener("change",()=>{ d.imagem_url=url.value.trim()||null; prev.src=imgSrc(d); });
  const dicas=h("textarea",{placeholder:"Como fazer, cuidados…"}); dicas.value=d.dicas||"";
  const uni=h("div",{class:"chips"}); const drawUni=()=>uni.replaceChildren(...[["reps","Repetições"],["seg","Tempo (segundos)"]].map(([k,l])=>h("button",{type:"button",class:"chip","aria-pressed":String(d.unidade===k),onclick:()=>{ d.unidade=k; drawUni(); }},l))); drawUni();
  const err=h("div",{class:"err",hidden:true});
  body.append(prev, h("div",{class:"field"},h("label",{},"Nome"),nome), h("div",{},h("span",{class:"lbl"},"Músculo alvo"),chipSel(ALVOS,"alvo")),
    h("div",{},h("span",{class:"lbl"},"Equipamento"),chipSel(EQUIPS,"equipamento")), h("div",{},h("span",{class:"lbl"},"Contagem"),uni),
    h("div",{},h("span",{class:"lbl"},"Animação"),figBox), h("div",{class:"field"},h("label",{},"Ou link de uma imagem/GIF"),url),
    h("div",{class:"field"},h("label",{},"Dicas"),dicas), err);
  const acts=h("div",{class:"actions"}, h("button",{class:"btn primary wide",type:"button",onclick:()=>{
    d.nome=nome.value.trim(); d.dicas=dicas.value.trim(); d.imagem_url=url.value.trim()||null;
    if(!d.nome){ err.textContent="Dê um nome ao exercício."; err.hidden=false; return; }
    put("exercicios",d); closeSheet(); toast("Exercício salvo"); }},"Salvar"));
  if(e && !e.padrao) acts.append(armedBtn("Excluir","Toque de novo para excluir","danger",()=>{ put("exercicios",Object.assign({},e,{excluido:true})); closeSheet(); toast("Exercício excluído"); }));
  body.append(acts);
  openSheet(e?"Editar exercício":"Novo exercício", body);
}

/* ============ Treino em andamento ============ */
function progresso(t){ let feitas=0,total=0; for(const it of (t.itens||[])){ total+=it.series; feitas+=Math.min(it.series,(t.feitas||{})[it.id]||0); } return {feitas,total}; }
function iniciarTreino(p){
  const m=get("membros",p.membro_id); const ativo=treinoAtivo(p.membro_id);
  const comecar=()=>{
    if(ativo) put("treinos",Object.assign({},ativo,{fim:nowIso()}));
    const itens=itensDo(p.id).map(it=>{ const ex=get("exercicios",it.exercicio_id)||{};
      return {id:it.id,exercicio_id:it.exercicio_id,nome:ex.nome||"Exercício",figura:ex.figura||null,imagem_url:ex.imagem_url||null,alvo:ex.alvo||null,equipamento:ex.equipamento||null,unidade:ex.unidade||"reps",
        series:it.series,reps:it.reps,carga_kg:it.carga_kg,placas:it.placas,carga:cargaTxt(it,ex),descanso:it.descanso_seg||p.descanso_seg||60,obs:it.obs||""}; });
    put("treinos",{id:newId(),plano_id:p.id,membro_id:p.membro_id,plano_nome:p.nome||"Treino",inicio:nowIso(),fim:null,itens,feitas:{},criado_em:nowIso(),excluido:false});
    S.rest=null; store.set("rest",null); destravarAudio(); pedirNotificacao(); abrirTreino();
  };
  if(ativo){
    openSheet("Treino em andamento", h("div",{class:"stack"}, h("p",{style:"margin:0"},(m?m.nome:"")+" já tem um treino em andamento ("+(ativo.plano_nome||"Treino")+")."),
      h("button",{class:"btn primary",type:"button",onclick:()=>{ closeSheet(); abrirTreino(); }},"Continuar o que está em andamento"),
      h("button",{class:"btn",type:"button",onclick:()=>{ closeSheet(); comecar(); }},"Encerrar aquele e iniciar "+(p.nome||"este"))));
    return;
  }
  comecar();
}
function abrirTreino(){ S.runOpen=true; S.runExpand=null; $("run").hidden=false; document.body.style.overflow="hidden"; wakeLock(true); renderRun(true); }
function fecharTreino(){ S.runOpen=false; $("run").hidden=true; document.body.style.overflow=""; wakeLock(false); render(); }
function treinoDaTela(){ const m=membroAtual(); return m && treinoAtivo(m.id); }
function renderRun(scroll){
  const box=$("run"); if(!S.runOpen) return;
  const t=treinoDaTela(); if(!t){ fecharTreino(); return; }
  const m=get("membros",t.membro_id); const {feitas,total}=progresso(t); const fe=t.feitas||{};
  const itens=t.itens||[]; const curIdx=itens.findIndex(it=>(fe[it.id]||0)<it.series);
  const expand = S.runExpand!=null && itens.some(i=>i.id===S.runExpand) ? S.runExpand : (curIdx>=0?itens[curIdx].id:null);
  const st=box.scrollTop;
  const w=h("div",{class:"wrap",style:"padding-top:0"});
  w.append(h("div",{class:"runhead"},
    h("div",{class:"row sb"}, h("button",{class:"btn sm",type:"button",onclick:fecharTreino},"‹ Sair da tela"),
      h("span",{class:"pill"},h("span",{class:"dot",style:"background:"+((m&&m.cor)||CORES[0])}), m?m.nome:"")),
    h("div",{class:"row sb",style:"margin-top:8px"}, h("b",{class:"ellipsis",style:"font-size:18px"},t.plano_nome||"Treino"), h("span",{class:"num big",id:"runClock"},hhmmss((Date.now()-Date.parse(t.inicio))/1000))),
    h("div",{class:"progress"},h("div",{style:"width:"+(total?feitas/total*100:0)+"%"})),
    h("div",{class:"hint num",style:"margin-top:4px"},feitas+" de "+total+" séries")));
  if(curIdx<0){
    w.append(h("div",{class:"card stack",style:"margin-top:12px;text-align:center;border-color:var(--accent)"}, h("div",{class:"big"},"Treino concluído! 💪"),
      h("div",{class:"hint"},"Todas as séries feitas em "+hhmmss((Date.now()-Date.parse(t.inicio))/1000)+"."),
      h("button",{class:"btn primary",type:"button",onclick:()=>finalizar(t)},"Finalizar e salvar")));
  }
  itens.forEach((it,i)=>{
    const n=Math.min(it.series,fe[it.id]||0); const done=n>=it.series; const open=it.id===expand; const cur=i===curIdx;
    const card=h("div",{class:"ex"+(cur?" cur":"")+(done&&!open?" done":""),id:"ex-"+it.id});
    card.append(h("button",{type:"button",class:"hd",onclick:()=>{ S.runExpand = open ? "__none" : it.id; renderRun(); }},
      open?null:figImg(it,"thumb"),
      h("div",{class:"t"}, h("b",{class:"ellipsis",style:"display:block"},(i+1)+". "+it.nome), h("span",{class:"hint"},it.series+" × "+it.reps+" "+unidade(it)+(it.carga?" · "+it.carga:"")),
        open?null:h("div",{class:"dots"},Array.from({length:it.series},(_,k)=>h("i",{class:k<n?"ok":""})))),
      done?h("span",{class:"tag acc"},"✓ feito"):cur?h("span",{class:"tag acc"},"agora"):null));
    if(open){
      card.append(h("div",{style:"margin-top:8px"},figImg(it)));
      const tg=h("div",{class:"tags",style:"margin-top:8px"}, it.alvo?h("span",{class:"tag acc"},it.alvo):null, it.equipamento?h("span",{class:"tag"},it.equipamento):null);
      card.append(tg);
      if(it.carga) card.append(h("div",{style:"margin-top:8px"},h("span",{class:"setup",style:"font-size:16px;padding:6px 10px"},(it.equipamento==="Máquina"?"Máquina: ":"Carga: ")+it.carga)));
      if(it.obs) card.append(h("div",{class:"hint",style:"margin-top:6px"},it.obs));
      card.append(h("div",{class:"lbl",style:"margin:12px 0 0"},"Toque em cada série ao terminar"));
      card.append(h("div",{class:"sets"}, Array.from({length:it.series},(_,k)=>h("button",{type:"button",class:"set num"+(k<n?" ok":""),"aria-label":"Série "+(k+1)+(k<n?" feita":""),
        onclick:()=>marcarSerie(t,it,k)}, k<n?"✓":(it.unidade==="seg"?it.reps+"s":it.reps)))));
      card.append(h("div",{class:"hint",style:"margin-top:6px"},"Descanso: "+mmss(it.descanso)));
    }
    w.append(card);
  });
  w.append(h("div",{class:"actions",style:"margin-top:16px"}, armedBtn("Parar treino","Toque de novo para parar e salvar","danger wide",()=>finalizar(t))));
  box.replaceChildren(w);
  // cronômetro de descanso
  const restEl=h("div",{class:"rest",id:"restBar",hidden:!restAtivo()},h("div",{class:"in"},
    h("div",{class:"row sb"}, h("div",{}, h("div",{class:"lbl",style:"margin:0"},"Descanso"), h("div",{class:"clock num",id:"restClock"},"0:00")),
      h("div",{class:"row",style:"gap:6px"}, h("button",{class:"btn sm",type:"button",onclick:()=>ajustaRest(-15)},"−15s"), h("button",{class:"btn sm",type:"button",onclick:()=>ajustaRest(15)},"+15s"),
        h("button",{class:"btn sm primary",type:"button",onclick:()=>pararRest()},"Pular"))),
    h("div",{class:"bar"},h("div",{id:"restFill"})), h("div",{class:"hint ellipsis",id:"restNext"},"")));
  box.append(restEl);
  if(scroll){ const c=box.querySelector(".ex.cur"); if(c) setTimeout(()=>c.scrollIntoView({block:"center",behavior:"smooth"}),60); }
  else box.scrollTop=st;
  tick();
}
function marcarSerie(t,it,k){
  const fe=Object.assign({},t.feitas||{}); const n=fe[it.id]||0;
  if(k<n){ fe[it.id]=k; put("treinos",Object.assign({},t,{feitas:fe})); pararRest(true); renderRun(); return; } // desmarcar
  fe[it.id]=Math.min(it.series,k+1);
  const nt=put("treinos",Object.assign({},t,{feitas:fe}));
  destravarAudio();
  const {feitas,total}=progresso(nt);
  S.runExpand=null;
  if(feitas>=total){ pararRest(true); beep("fim"); vibrar([200,100,200,100,400]); renderRun(); return; }
  // próximo passo para mostrar no cronômetro
  const itens=nt.itens; const proxIt=itens.find(x=>(nt.feitas[x.id]||0)<x.series);
  const prox = proxIt ? (proxIt.id===it.id ? "Próxima: série "+((nt.feitas[it.id]||0)+1)+" de "+it.series+" · "+it.nome : "Próximo: "+proxIt.nome+(proxIt.carga?" · "+proxIt.carga:"")) : "";
  iniciarRest(it.descanso||60, prox);
  renderRun(proxIt && proxIt.id!==it.id);
}
function finalizar(t){
  put("treinos",Object.assign({},t,{fim:nowIso()})); pararRest(true);
  const {feitas,total}=progresso(t); toast("Treino salvo: "+feitas+" de "+total+" séries"); fecharTreino(); trocarAba("hoje");
}

/* ---- Cronômetro de descanso (sobrevive a recarregar a página) ---- */
const restAtivo = () => S.rest && S.rest.end && !S.rest.fired;
function iniciarRest(seg, prox){ S.rest={end:Date.now()+seg*1000,total:seg,prox:prox||"",fired:false,warned:0}; store.set("rest",S.rest); tick(); }
function ajustaRest(d){ if(!restAtivo()) return; S.rest.end+=d*1000; S.rest.total=Math.max(1,S.rest.total+d); if(S.rest.end<Date.now()+1000) S.rest.end=Date.now()+1000; store.set("rest",S.rest); tick(); }
function pararRest(silencioso){ S.rest=null; store.set("rest",null); const b=$("restBar"); if(b) b.hidden=true; if(!silencioso) toast("Descanso pulado"); }
function tick(){
  const clock=$("runClock"); const t=S.runOpen && treinoDaTela();
  if(clock && t) clock.textContent=hhmmss((Date.now()-Date.parse(t.inicio))/1000);
  if(!restAtivo()) { const b=$("restBar"); if(b) b.hidden=true; return; }
  const left=(S.rest.end-Date.now())/1000;
  const b=$("restBar"); if(b){ b.hidden=false; $("restClock").textContent=mmss(Math.ceil(left)); $("restFill").style.width=Math.max(0,Math.min(100,left/S.rest.total*100))+"%"; $("restNext").textContent=S.rest.prox||""; }
  const sec=Math.ceil(left);
  if(sec<=3 && sec>=1 && S.rest.warned!==sec && !document.hidden){ S.rest.warned=sec; beep("tic"); }
  if(left<=0){ S.rest.fired=true; store.set("rest",S.rest); alertaFim(S.rest.prox); }
}
setInterval(tick,250);
document.addEventListener("visibilitychange",()=>{ if(!document.hidden) tick(); });
function alertaFim(prox){
  beep("fim"); vibrar([400,150,400,150,600]);
  const f=$("flash"); $("flashTxt").textContent=prox||"Hora da próxima série"; f.hidden=false;
  clearTimeout(alertaFim.t); alertaFim.t=setTimeout(()=>f.hidden=true,6000);
  if(document.hidden) notificar("Descanso acabou!", prox||"Hora da próxima série");
  const b=$("restBar"); if(b) b.hidden=true;
}
$("flash").onclick=()=>{ $("flash").hidden=true; };

/* ---- Som, vibração, notificação, tela ligada ---- */
let actx=null;
function destravarAudio(){ try{ if(!actx){ const C=window.AudioContext||window.webkitAudioContext; if(C) actx=new C(); } if(actx && actx.state==="suspended") actx.resume(); }catch(e){} }
function tom(freq,ini,dur,vol){ const o=actx.createOscillator(), g=actx.createGain(); o.type="sine"; o.frequency.value=freq; o.connect(g); g.connect(actx.destination);
  const t0=actx.currentTime+ini; g.gain.setValueAtTime(0.0001,t0); g.gain.exponentialRampToValueAtTime(vol,t0+0.02); g.gain.exponentialRampToValueAtTime(0.0001,t0+dur); o.start(t0); o.stop(t0+dur+0.05); }
function beep(tipo){
  if(!S.prefs.som) return; destravarAudio(); if(!actx) return;
  try{ if(tipo==="tic") tom(660,0,0.12,0.25); else { tom(880,0,0.18,0.5); tom(880,0.25,0.18,0.5); tom(1175,0.5,0.45,0.6); } }catch(e){}
}
function vibrar(p){ if(S.prefs.vibrar && navigator.vibrate) try{ navigator.vibrate(p); }catch(e){} }
function pedirNotificacao(){ try{ if("Notification" in window && Notification.permission==="default") Notification.requestPermission(); }catch(e){} }
async function notificar(titulo,corpo){
  try{
    if(!("Notification" in window) || Notification.permission!=="granted") return;
    const opts={body:corpo,icon:"icons/icon-192.png",tag:"descanso",renotify:true,vibrate:[400,150,400]};
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if(reg) reg.showNotification(titulo,opts); else new Notification(titulo,opts);
  }catch(e){}
}
let lock=null;
async function wakeLock(on){ try{ if(on && "wakeLock" in navigator){ if(!lock) lock=await navigator.wakeLock.request("screen"); lock.addEventListener("release",()=>{ lock=null; }); } else if(!on && lock){ await lock.release(); lock=null; } }catch(e){} }
document.addEventListener("visibilitychange",()=>{ if(!document.hidden && S.runOpen) wakeLock(true); });

/* ============ Aba Ajustes ============ */
function renderAjustes(){
  const v=$("v-ajustes"); v.replaceChildren();
  // Pessoas
  const pes=h("div",{class:"card stack"}, h("span",{class:"lbl",style:"margin:0"},"Pessoas que treinam"));
  for(const m of membros()){
    const inp=h("input",{class:"inp",value:m.nome,"aria-label":"Nome"}); inp.addEventListener("change",()=>{ const n=inp.value.trim(); if(n) put("membros",Object.assign({},m,{nome:n})); });
    const cor=h("button",{type:"button",class:"icon","aria-label":"Trocar cor",style:"background:"+(m.cor||CORES[0]),onclick:()=>{ const i=CORES.indexOf(m.cor); put("membros",Object.assign({},m,{cor:CORES[(i+1)%CORES.length]})); }},"");
    pes.append(h("div",{class:"row"}, cor, inp, armedBtn("×","Excluir?","danger sm",()=>{ put("membros",Object.assign({},m,{excluido:true})); planosDo(m.id).forEach(p=>put("planos",Object.assign({},p,{excluido:true}))); toast(m.nome+" removido"); })));
  }
  pes.append(h("button",{class:"btn sm",type:"button",onclick:novoMembroSheet},"+ Adicionar pessoa"));
  v.append(pes);
  // Máquina
  const pk=placaKg();
  v.append(h("div",{class:"card stack"}, h("span",{class:"lbl",style:"margin:0"},"Máquina"),
    h("div",{class:"row sb"}, h("span",{},"Peso de cada placa"), stepper(pk,{min:0.5,max:50,step:0.5,fmt:kgFmt,onChange:x=>{ put("config",{id:"geral",valor:Object.assign({},(S.db.config.get("geral")||{}).valor,{placa_kg:x})}); }})),
    h("p",{class:"hint",style:"margin:0"},"Usado para calcular quantas placas colocar. Vale para toda a família.")));
  // Alertas
  const tg=(k,l)=>{ const c=h("input",{type:"checkbox",style:"width:22px;height:22px"}); c.checked=!!S.prefs[k]; c.onchange=()=>{ S.prefs[k]=c.checked; store.set("prefs",S.prefs); }; return h("label",{class:"row"},c,l); };
  const notif = !("Notification" in window) ? "Este aparelho não suporta notificações (no iPhone, instale o app na Tela de Início primeiro)." :
    Notification.permission==="granted" ? "Notificações liberadas." : Notification.permission==="denied" ? "Notificações bloqueadas nas configurações do navegador." : "";
  v.append(h("div",{class:"card stack"}, h("span",{class:"lbl",style:"margin:0"},"Alerta do descanso"), tg("som","Som (bipes)"), tg("vibrar","Vibrar"),
    h("div",{class:"actions"}, h("button",{class:"btn sm",type:"button",onclick:()=>{ destravarAudio(); alertaFim("Assim será o aviso do fim do descanso"); }},"Testar alerta"),
      ("Notification" in window && Notification.permission==="default") ? h("button",{class:"btn sm",type:"button",onclick:async()=>{ await Notification.requestPermission(); render(); }},"Permitir notificações") : null),
    notif?h("p",{class:"hint",style:"margin:0"},notif):null,
    h("p",{class:"hint",style:"margin:0"},"Durante o treino a tela fica ligada. Se o celular bloquear, o aviso chega como notificação (quando permitido).")));
  // Conta e família
  v.append(familiaCard());
  v.append(contaCard());
  v.append(h("div",{class:"card stack"}, h("span",{class:"lbl",style:"margin:0"},"Atualização"),
    h("p",{class:"hint",style:"margin:0"},"Versão do app: ",h("b",{},String(APP_VERSION)),". O app se atualiza sozinho ao abrir e ao sincronizar com internet."),
    h("div",{class:"actions"},h("button",{class:"btn sm",type:"button",onclick:()=>verificarAtualizacao(true)},"Verificar atualização")),
    h("p",{class:"hint",id:"updInfo",style:"margin:0","aria-live":"polite"},S.updInfo||"")));
  v.append(h("div",{class:"card"}, h("span",{class:"lbl"},"Instalar no celular"),
    h("p",{class:"hint",style:"margin:0"},"iPhone: no Safari, toque em Compartilhar e depois em “Adicionar à Tela de Início”. Android: no Chrome, menu ⋮ → “Instalar app”. Depois da primeira abertura com internet, o app funciona sem conexão e envia tudo quando a internet voltar.")));
}
function familiaCard(){
  const c=h("div",{class:"card stack"}, h("span",{class:"lbl",style:"margin:0"},"Família: quem pode entrar no app"));
  if(!HAS_SYNC || !S.session){ c.append(h("p",{class:"hint",style:"margin:0"},"Entre na sua conta para convidar outras pessoas.")); return c; }
  const eu=(S.session.user.email||"").toLowerCase();
  if(!Array.isArray(S.familia) || !S.familia.some(f=>f.email===eu)){
    c.append(h("p",{class:"hint",style:"margin:0"},"O e-mail "+eu+" ainda não está liberado. Quem administra o app precisa adicioná-lo aqui."));
    return c;
  }
  const fam=S.familia;
  if(HAS_SYNC && S.session && Array.isArray(fam)){
    const eu=(S.session.user.email||"").toLowerCase(); const souAdmin=fam.some(f=>f.email===eu && f.admin);
        c.append(h("div",{class:"chips"}, fam.map(f=>{
      const chip=h("span",{class:"chip",style:"cursor:default"}, f.email+(f.admin?" (admin)":"")+(f.email===eu?" · você":""));
      if(souAdmin && f.email!==eu){ let armed=false; chip.append(" ", h("button",{type:"button",style:"border:0;background:none;color:var(--muted);font-size:16px","aria-label":"Remover "+f.email,onclick:async()=>{
        if(!armed){ armed=true; toast("Toque no × de novo para remover "+f.email); setTimeout(()=>armed=false,3500); return; }
        try{ await api(rota("equipe")+"?email=eq."+encodeURIComponent(f.email),{method:"DELETE"}); S.familia=S.familia.filter(z=>z.email!==f.email); store.set("familia",S.familia); toast("Removido"); render(); }catch(e){ toast("Sem internet. Tente de novo."); } }},"×")); }
      return chip; })));
    if(souAdmin){
      const inp=h("input",{class:"inp",type:"email",inputmode:"email",placeholder:"E-mail da pessoa"});
      const add=async()=>{ const v=inp.value.trim().toLowerCase(); if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)){ toast("E-mail inválido"); return; }
        if(fam.some(f=>f.email===v)){ toast("Já tem acesso"); return; }
        try{ await api(rota("equipe"),{method:"POST",headers:{Prefer:"return=minimal"},body:JSON.stringify([{email:v,admin:false}])});
          S.familia=fam.concat({email:v,admin:false}).sort((a,b)=>a.email.localeCompare(b.email)); store.set("familia",S.familia); toast("Adicionado. A pessoa já pode entrar no app."); render(); }
        catch(e){ toast(e && e.code==="http" ? "Não foi possível adicionar ("+e.status+")" : "Sem internet. Tente de novo."); } };
      inp.addEventListener("keydown",e=>{ if(e.key==="Enter") add(); });
      c.append(h("div",{class:"row"}, inp, h("button",{class:"btn sm",type:"button",onclick:add},"Adicionar")), h("p",{class:"hint",style:"margin:0"},"Depois de adicionar, a pessoa abre o app e entra com a senha que já usa nos outros apps da família. Se ainda não tem, toca em “Primeiro acesso” e cria uma. ",h("a",{href:"https://supabase.com/dashboard/project/"+((API.match(/^https:\/\/([a-z0-9]+)\.supabase\.co/)||[])[1]||"")+"/auth/users",target:"_blank",rel:"noopener"},"Abrir usuários no Supabase"),". A conta é a mesma dos outros apps da família: trocar a senha ou apagar a conta lá vale para todos."));
    }
  }
  return c;
}
function contaCard(){
  const c=h("div",{class:"card stack"}, h("span",{class:"lbl",style:"margin:0"},"Conta"));
  c.append(h("p",{class:"hint",style:"margin:0"}, !HAS_SYNC ? "Sincronização não configurada: os dados ficam só neste aparelho." : S.session ? "Conectado como "+(S.session.user.email||"")+"." : "Não conectado."));
  if(HAS_SYNC && S.session) c.append(h("div",{class:"actions"}, armedBtn("Sair desta conta", S.dirty.size ? "Há "+S.dirty.size+" alterações não enviadas. Sair?" : "Confirmar saída","danger sm",()=>{
    for(const t of TABLES) store.del("db:"+t); ["dirty","lastPull","familia","rest"].forEach(store.del);
    store.del("session"); location.reload(); })));
  return c;
}

/* ============ Supabase (REST direto, sem biblioteca) ============ */
function setSession(j){
  S.session={access_token:j.access_token,refresh_token:j.refresh_token,expires_at:j.expires_at||Math.floor(Date.now()/1000)+(j.expires_in||3600),user:{id:j.user&&j.user.id,email:j.user&&j.user.email}};
  store.set("session",S.session);
}
function endSession(msg){ S.session=null; store.del("session"); showLogin(msg); }
let refreshing=null;
function refreshToken(){ if(!refreshing) refreshing=doRefresh().finally(()=>{ refreshing=null; }); return refreshing; }
async function doRefresh(){
  const r=await fetch(API+"/auth/v1/token?grant_type=refresh_token",{method:"POST",headers:{apikey:KEY,"Content-Type":"application/json"},body:JSON.stringify({refresh_token:S.session.refresh_token})});
  if(r.ok){ setSession(await r.json()); return true; }
  if(r.status===400||r.status===401||r.status===403){ endSession("Sua sessão expirou. Entre de novo; seus dados continuam guardados neste aparelho."); throw {code:"auth"}; }
  throw {code:"http",status:r.status};
}
async function api(path,opts,retry){
  opts=opts||{}; if(retry===undefined) retry=true;
  if(!S.session) throw {code:"auth"};
  if(Date.now()/1000 > S.session.expires_at-60) await refreshToken();
  const r=await fetch(API+path,Object.assign({},opts,{headers:Object.assign({apikey:KEY,Authorization:"Bearer "+S.session.access_token,"Content-Type":"application/json"},opts.headers||{})}));
  if(r.status===401 && retry){ await refreshToken(); return api(path,opts,false); }
  if(!r.ok){ let msg=""; try{ msg=await r.text(); }catch(e){} throw {code:"http",status:r.status,msg}; }
  return r;
}
const toRow = (t,r) => { const o={}; for(const c of COLS[t]) o[c] = r[c]===undefined ? null : r[c]; return o; };
// Primeira sincronização depois da troca de banco: marca para envio o que só existe neste aparelho
// ou está mais novo aqui do que na cópia levada para o banco novo.
async function conferirBanco(){
  for(const t of TABLES){
    const noBanco=new Map();
    for(let i=0;;i+=1000){
      const rows=await (await api(rota(t)+"?select=id,atualizado_em&order=id&limit=1000&offset="+i)).json();
      for(const r of rows) noBanco.set(r.id, Date.parse(r.atualizado_em));
      if(rows.length<1000) break;
    }
    for(const r of S.db[t].values()){
      if(!r.atualizado_em) continue; // nunca veio do banco: ou já está marcado para envio, ou é do catálogo
      if(!noBanco.has(r.id) || Date.parse(r.atualizado_em)>noBanco.get(r.id)) S.dirty.add(t+"|"+r.id);
    }
  }
  saveNow(); store.del("trocaBanco");
}
async function sync(){
  if(!HAS_SYNC || !S.session || S.syncing){ renderSync(); return; }
  S.syncing=true; renderSync();
  try{
    try{
      const rf=await api(rota("equipe")+"?select=email,admin&order=email");
      S.familia=await rf.json(); store.set("familia",S.familia);
      const eu=(S.session.user.email||"").toLowerCase();
      if(!S.familia.some(f=>f.email===eu)){ S.online=true; showBanner("Você entrou como "+eu+", mas esse e-mail ainda não está liberado na família do app. Peça para quem administra adicionar esse e-mail em Ajustes → Família."); return; }
    }catch(e){ throw e; }
    if(store.get("trocaBanco",false)) await conferirBanco();
    // 1) envia o que mudou neste aparelho (na ordem das tabelas, por causa das ligações entre elas)
    for(const t of TABLES){
      const ids=[...S.dirty].filter(k=>k.startsWith(t+"|")).map(k=>k.slice(t.length+1));
      for(let i=0;i<ids.length;i+=200){
        const chunk=ids.slice(i,i+200).map(id=>S.db[t].get(id)).filter(Boolean); const marks=chunk.map(r=>r._t);
        if(chunk.length) await api(rota(t)+"?on_conflict=id",{method:"POST",headers:{Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify(chunk.map(r=>toRow(t,r)))});
        chunk.forEach((r,k)=>{ const cur=S.db[t].get(r.id); if(!cur || cur._t===marks[k]) S.dirty.delete(t+"|"+r.id); });
        saveNow();
      }
    }
    // 2) recebe o que a família mudou (com 5 min de folga)
    let mudou=false;
    for(const t of TABLES){
      let desde=S.lastPull[t] ? new Date(Date.parse(S.lastPull[t])-5*60*1000).toISOString() : "1970-01-01T00:00:00Z";
      for(let guard=0;guard<50;guard++){
        const r=await api(rota(t)+"?select=*&atualizado_em=gt."+encodeURIComponent(desde)+"&order=atualizado_em.asc&limit=1000");
        const rows=await r.json();
        for(const row of rows){ if(S.dirty.has(t+"|"+row.id)) continue; const old=S.db[t].get(row.id);
          if(!old || old.atualizado_em!==row.atualizado_em){ mudou=true; S.db[t].set(row.id,row); } }
        if(rows.length){ desde=rows[rows.length-1].atualizado_em; if(!S.lastPull[t] || Date.parse(desde)>Date.parse(S.lastPull[t])) S.lastPull[t]=desde; }
        if(rows.length<1000) break;
      }
    }
    saveNow();
    S.online=true; showBanner(""); verificarAtualizacao(false);
    if(mudou) render();
  }catch(e){
    S.online=false;
    if(e && e.code==="http"){
      if(e.status===401||e.status===403) showBanner("O banco recusou o acesso. Confira as regras do banco (supabase/schema.sql).");
      else if(e.status===404) showBanner("Tabela não encontrada no banco. Rode supabase/schema.sql no Supabase.");
      else showBanner("Erro ao sincronizar ("+e.status+"). Tudo continua guardado neste aparelho.");
      console.warn("sync",e);
    }
  }finally{ S.syncing=false; renderSync(); }
}
setInterval(()=>{ if(!document.hidden) sync(); },30000);
window.addEventListener("online",sync);
document.addEventListener("visibilitychange",()=>{ if(!document.hidden) sync(); });
$("sync").onclick=()=>sync();
function renderSync(){
  const p=$("sync"), t=$("syncTxt"); p.className="pill"; const n=S.dirty.size;
  if(!HAS_SYNC){ p.classList.add("wait"); t.textContent="Só neste aparelho"; return; }
  if(S.syncing){ t.textContent="Sincronizando…"; return; }
  if(n){ p.classList.add("wait"); t.textContent=n+" aguardando envio"; return; }
  if(S.online){ p.classList.add("ok"); t.textContent="Sincronizado"; return; }
  t.textContent=S.online===false?"Sem internet":"Iniciando…";
}

/* ============ Login ============ */
let signupMode=false;
function setMode(m){
  signupMode=m;
  $("lTitle").textContent=m?"Primeiro acesso":"Academia em Casa";
  $("lSub").textContent=m?"Use o e-mail que foi liberado no app e crie sua senha (mínimo 6 caracteres).":"Entre com seu e-mail e senha.";
  $("lSenha2Box").hidden=!m; $("lBtn").textContent=m?"Criar senha e entrar":"Entrar";
  $("lMode").textContent=m?"Já tenho senha. Entrar":"Primeiro acesso? Criar minha senha";
  $("lSenha").autocomplete=m?"new-password":"current-password"; $("lErr").hidden=true;
}
$("lMode").onclick=()=>setMode(!signupMode);
function showLogin(msg){ const le=store.get("lastEmail",""); if(le && !$("lEmail").value) $("lEmail").value=le; $("login").hidden=false; const e=$("lErr"); e.textContent=msg||""; e.hidden=!msg; }
$("loginForm").addEventListener("submit",async e=>{
  e.preventDefault();
  const email=$("lEmail").value.trim(), senha=$("lSenha").value, err=$("lErr"), btn=$("lBtn");
  err.hidden=true;
  if(!email||!senha){ err.textContent="Preencha e-mail e senha."; err.hidden=false; return; }
  if(signupMode && senha!==$("lSenha2").value){ err.textContent="As duas senhas não são iguais."; err.hidden=false; return; }
  if(signupMode && senha.length<6){ err.textContent="A senha precisa ter pelo menos 6 caracteres."; err.hidden=false; return; }
  const label=btn.textContent; btn.disabled=true; btn.textContent=signupMode?"Criando…":"Entrando…";
  try{
    if(signupMode){
      const rs=await fetch(API+"/auth/v1/signup",{method:"POST",headers:{apikey:KEY,"Content-Type":"application/json"},body:JSON.stringify({email,password:senha})});
      let j={}; try{ j=await rs.json(); }catch(x){}
      const m=String(j.msg||j.message||j.error_description||j.error_code||"").toLowerCase();
      if(!rs.ok){
        err.textContent=m.includes("already")?"Esse e-mail já tem senha (a mesma dos outros apps da família). Toque em “Já tenho senha. Entrar”."
          : (m.includes("signup")&&m.includes("disabled"))||m.includes("not allowed")?"O cadastro está desligado no Supabase (Authentication → Sign In / Providers → “Allow new users to sign up”)."
          : m.includes("password")?"Senha fraca. Use pelo menos 6 caracteres." : "Não foi possível criar a senha ("+rs.status+").";
        err.hidden=false; return;
      }
      if(!j.access_token){ err.textContent="Conta criada, mas o Supabase pediu confirmação por e-mail. Abra o e-mail de confirmação e depois entre aqui."; err.hidden=false; setMode(false); return; }
    }
    const r=await fetch(API+"/auth/v1/token?grant_type=password",{method:"POST",headers:{apikey:KEY,"Content-Type":"application/json"},body:JSON.stringify({email,password:senha})});
    if(!r.ok){ err.textContent=r.status===400?"E-mail ou senha incorretos.":"Não foi possível entrar ("+r.status+")."; err.hidden=false; return; }
    setSession(await r.json()); store.set("lastEmail",email);
    $("login").hidden=true; $("lSenha").value=""; $("lSenha2").value=""; setMode(false);
    render(); sync();
  }catch(ex){ err.textContent="Sem internet. Conecte-se para entrar pela primeira vez."; err.hidden=false; }
  finally{ btn.disabled=false; if(!$("login").hidden) btn.textContent=label; }
});

/* ============ Navegação e render ============ */
function trocarAba(tab){
  S.tab=tab; document.querySelectorAll("nav.tabs button").forEach(x=>x.setAttribute("aria-selected",String(x.dataset.tab===tab)));
  ["hoje","planos","exercicios","ajustes"].forEach(t=>$("v-"+t).hidden=t!==tab);
  render(); window.scrollTo(0,0);
}
document.querySelectorAll("nav.tabs button").forEach(b=>b.onclick=()=>{ if(b.dataset.tab==="planos" && S.tab==="planos") S.plano=null; trocarAba(b.dataset.tab); });
let renderPend=false;
function render(){
  if(renderPend) return; renderPend=true;
  requestAnimationFrame(()=>{ renderPend=false;
    renderSync();
    if(S.runOpen){ renderRun(); return; }
    // não redesenha a tela enquanto a pessoa digita nela
    const ae=document.activeElement; const v=$("v-"+S.tab);
    if(!$("sheet").hidden || (ae && v.contains(ae) && /INPUT|TEXTAREA|SELECT/.test(ae.tagName))) { renderMembers(); return; }
    renderMembers();
    ({hoje:renderHoje,planos:renderPlanos,exercicios:renderExercicios,ajustes:renderAjustes})[S.tab]();
  });
}

/* ============ Atualização do app ============ */
let swReg=null, recarregando=false, checando=null, ultimaChecagem=0;
async function versaoPublicada(){
  try{ const r=await fetch("version.json?t="+Date.now(),{cache:"no-store"}); if(!r.ok) return null; const j=await r.json(); return Number(j.v)||null; }catch(e){ return null; }
}
function setUpdInfo(t){ S.updInfo=t; const el=$("updInfo"); if(el) el.textContent=t; }
// Só recarrega sozinho quando ninguém está no meio de algo (treino aberto, painel aberto, digitando).
function podeRecarregarSozinho(){
  const ae=document.activeElement;
  return !S.runOpen && $("sheet").hidden && $("login").hidden && !(ae && /INPUT|TEXTAREA|SELECT/.test(ae.tagName));
}
function aplicarAtualizacao(){
  if(recarregando) return; recarregando=true;
  saveNow(); store.set("runOpen",S.runOpen);
  if(swReg && swReg.waiting) swReg.waiting.postMessage("pular-espera");
  location.reload();
}
function avisarAtualizacao(v){
  // evita recarregar em looping se o servidor ainda entregar o app antigo (cache de alguns minutos do GitHub Pages)
  const ult=store.get("autoReload",null); const repetido = ult && ult.v===v && Date.now()-ult.t<15*60*1000;
  if(!repetido && podeRecarregarSozinho()){ store.set("autoReload",{v,t:Date.now()}); aplicarAtualizacao(); return; }
  if(repetido) return;
  const b=$("updBanner"); b.replaceChildren("Há uma versão nova do app. ", h("button",{type:"button",class:"btn sm",style:"margin-left:6px",onclick:aplicarAtualizacao},"Atualizar agora")); b.hidden=false;
}
async function limparCopias(){ try{ const ks=await caches.keys(); await Promise.all(ks.map(k=>caches.delete(k))); }catch(e){} }
function verificarAtualizacao(manual){
  // checagens automáticas no máximo a cada 60 s (a sincronização roda a cada 30 s)
  if(!manual && (checando || Date.now()-ultimaChecagem<60000)) return checando;
  ultimaChecagem=Date.now();
  checando=(async()=>{
    if(manual) setUpdInfo("Verificando…");
    try{ if(swReg) await swReg.update(); }catch(e){}
    const v=await versaoPublicada();
    if(v==null){ if(manual) setUpdInfo("Sem internet. Tente de novo com conexão."); return; }
    if(v>APP_VERSION){
      if(manual){ setUpdInfo("Atualizando para a versão "+v+"…"); await limparCopias(); aplicarAtualizacao(); }
      else avisarAtualizacao(v);
    } else if(manual) setUpdInfo("Você já está na versão mais nova ("+APP_VERSION+").");
  })().finally(()=>{ checando=null; });
  return checando;
}
if("serviceWorker" in navigator){
  navigator.serviceWorker.register("sw.js",{updateViaCache:"none"}).then(r=>{ swReg=r; verificarAtualizacao(false); }).catch(()=>{});
  let tinhaControle=!!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange",()=>{ if(tinhaControle) avisarAtualizacao(); tinhaControle=true; });
}else{ verificarAtualizacao(false); }
document.addEventListener("visibilitychange",()=>{ if(!document.hidden) verificarAtualizacao(false); });

/* ============ Início ============ */
render();
if(HAS_SYNC){ if(S.session) sync(); else showLogin(store.get("trocaBanco",false) ? "O app passou para o mesmo banco dos outros apps da família. Entre com o e-mail e a senha que você usa neles. Seus treinos continuam guardados." : ""); }
else showBanner("Sincronização não configurada: por enquanto os dados ficam só neste aparelho.");
// volta para o treino que estava aberto
{ const m=membroAtual(); if(m && treinoAtivo(m.id) && store.get("runOpen",false)) abrirTreino(); }
window.addEventListener("pagehide",()=>store.set("runOpen",S.runOpen));
})();
