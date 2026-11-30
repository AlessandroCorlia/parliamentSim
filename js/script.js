/* =========================================================
 * SIMULATORE DI PARLAMENTO - script principale
 *
 * INDICE
 *   1. Configurazione e costanti
 *   2. Utility (storage sicuro, validazione, DOM, errori)
 *   3. Stato dell'applicazione
 *   4. Elementi HTML
 *   5. Schermata iniziale e pausa
 *   6. Partiti, seggi ed emiciclo
 *   7. Maggioranza, presidente, governo
 *   8. Leggi e archivio
 *   9. Finestre modali
 *  10. Motore di voto
 *  11. Tema chiaro / scuro
 *  12. Avvio
 *
 * Debug: aggiungi ?debug=1 all'indirizzo (o scrivi localStorage.debug = 1)
 * per vedere i log dettagliati; in console usa  parlamentoDebug()  per
 * stampare lo stato corrente.
 * ========================================================= */
'use strict';

// =========================================================
// 1. CONFIGURAZIONE E COSTANTI
// =========================================================
const SEGGI_TOTALI = 400;
const RIGHE = 5;
const IDEOLOGIE = ['sinistra', 'centro', 'destra'];
const PAUSA_FIDUCIA_MS = 500;      // attesa prima del voto di fiducia automatico
const TOLLERANZA_PERC = 1e-6;      // tolleranza per i confronti tra percentuali decimali

// Chiavi di localStorage (un solo posto in cui cambiarle)
const CHIAVI = {
  partiti: 'partitiSalvati',
  presidente: 'presidenteSalvato',
  governo: 'presidenteConsiglio',
  maggioranza: 'coalizioneMaggioranza',
  deputati: 'deputati',
  legislatura: 'legislatura',
  schermata: 'schermataAttiva',
  leggi: 'archivioLeggi',
  tema: 'tema'                      // 'chiaro' | 'scuro' (scelta dell'utente)
};

// Nomi di riserva: servono solo se data/names.json non è raggiungibile
const NOMI_RISERVA = {
  nomiMaschili: ['Marco', 'Luca', 'Paolo', 'Giovanni', 'Andrea', 'Stefano', 'Davide', 'Matteo', 'Roberto', 'Franco'],
  nomiFemminili: ['Maria', 'Anna', 'Giulia', 'Laura', 'Chiara', 'Sara', 'Elena', 'Paola', 'Francesca', 'Silvia'],
  cognomi: ['Rossi', 'Bianchi', 'Romano', 'Colombo', 'Ricci', 'Marino', 'Greco', 'Bruno', 'Gallo', 'Conti', 'Costa', 'Fontana']
};

// =========================================================
// 2. UTILITY
// =========================================================

const DEBUG = /[?&]debug=1/.test(location.search) || safeGet('debug') === '1';

/** Log visibile solo in modalità debug. */
function log(...args) { if (DEBUG) console.log('[parlamento]', ...args); }

/** Errore "gestito": lo registriamo con un prefisso riconoscibile e l'app continua. */
function avviso(contesto, errore) {
  console.warn('[parlamento] ' + contesto, errore || '');
}

// --- Storage sicuro: non lancia mai eccezioni (modalità privata, quota piena, dati corrotti) ---
function safeGet(chiave) {
  try { return localStorage.getItem(chiave); } catch (e) { return null; }
}
function safeSet(chiave, valore) {
  try { localStorage.setItem(chiave, valore); return true; }
  catch (e) { avviso('Impossibile salvare "' + chiave + '" (storage non disponibile o pieno)', e); return false; }
}
function safeRemove(chiave) {
  try { localStorage.removeItem(chiave); } catch (e) { /* storage non disponibile */ }
}
/** Legge un JSON dallo storage; se manca o è corrotto restituisce `predefinito`. */
function leggiJSON(chiave, predefinito) {
  const raw = safeGet(chiave);
  if (raw === null || raw === undefined) return predefinito;
  try {
    const v = JSON.parse(raw);
    return v === null ? predefinito : v;
  } catch (e) {
    avviso('Dato corrotto in "' + chiave + '": lo ignoro', e);
    safeRemove(chiave);
    return predefinito;
  }
}
function salvaJSON(chiave, valore) { return safeSet(chiave, JSON.stringify(valore)); }

// --- Numeri ---
/** Somma le percentuali evitando errori di virgola mobile (33.3+33.3+33.4 -> 100, non 100.00000000000001). */
function sommaPerc(lista) {
  const tot = lista.reduce((s, p) => s + (Number(p.percentuale) || 0), 0);
  return Math.round(tot * 1e6) / 1e6;
}
function percPiena(lista) { return sommaPerc(lista) >= 100 - TOLLERANZA_PERC; }
function fmtPerc(n) { return String(Math.round(n * 100) / 100); }

// --- Validazione dei dati (da storage, da file JSON, da form) ---
function coloreValido(c) { return typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c); }

/** Restituisce un partito "pulito" oppure null se non recuperabile. */
function normalizzaPartito(p) {
  if (!p || typeof p !== 'object') return null;
  const nome = typeof p.nome === 'string' ? p.nome.trim() : '';
  const percentuale = Number(p.percentuale);
  if (!nome || !Number.isFinite(percentuale) || percentuale <= 0 || percentuale > 100) return null;
  return {
    nome,
    colore: coloreValido(p.colore) ? p.colore : '#888888',
    ideologia: IDEOLOGIE.includes(p.ideologia) ? p.ideologia : 'centro',
    percentuale
  };
}

/** Pulisce una lista di partiti: scarta i non validi e i doppioni, e taglia l'eccedenza oltre il 100%. */
function normalizzaListaPartiti(lista) {
  if (!Array.isArray(lista)) return [];
  const visti = new Set();
  const out = [];
  for (const raw of lista) {
    const p = normalizzaPartito(raw);
    if (!p) continue;
    const k = p.nome.toLowerCase();
    if (visti.has(k)) continue;
    if (sommaPerc(out) + p.percentuale > 100 + TOLLERANZA_PERC) continue;
    visti.add(k);
    out.push(p);
  }
  return out;
}

/** Controlla nome/percentuale di un partito che l'utente sta inserendo o modificando. Ritorna il messaggio d'errore o null. */
function validaInputPartito(nome, percentuale, indiceEscluso) {
  if (!nome) return 'Inserisci il nome del partito.';
  if (!Number.isFinite(percentuale) || percentuale <= 0) return 'Inserisci una percentuale maggiore di 0.';
  const doppione = partiti.some((p, i) => i !== indiceEscluso && p.nome.toLowerCase() === nome.toLowerCase());
  if (doppione) return 'Esiste già un partito con questo nome.';
  const altri = partiti.filter((p, i) => i !== indiceEscluso);
  const libero = Math.round((100 - sommaPerc(altri)) * 1e6) / 1e6;
  if (percentuale > libero + TOLLERANZA_PERC) return 'Non puoi inserire più di ' + fmtPerc(libero) + '%';
  return null;
}

// --- DOM ---
/** Come getElementById, ma se l'elemento manca dice esattamente quale (invece di un generico "null"). */
function byId(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error('Elemento #' + id + ' non trovato in index.html');
  return el;
}

// Evita che nomi di partito con caratteri speciali (", <, >, &) rompano l'HTML generato
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// --- Errori imprevisti: li registriamo in modo leggibile (non bloccano l'app) ---
window.addEventListener('error', (e) => avviso('Errore non gestito: ' + e.message + ' (' + e.filename + ':' + e.lineno + ')'));
window.addEventListener('unhandledrejection', (e) => avviso('Promise rifiutata senza gestione', e.reason));

// =========================================================
// 3. STATO DELL'APPLICAZIONE
// (variabili globali volutamente: elezioni.js le usa; vedi anche parlamentoDebug())
// =========================================================
let partiti = normalizzaListaPartiti(leggiJSON(CHIAVI.partiti, []));
let presidente = leggiJSON(CHIAVI.presidente, null);
let presidenteConsiglio = leggiJSON(CHIAVI.governo, null);
let coalizioneMaggioranza = normalizzaListaPartiti(leggiJSON(CHIAVI.maggioranza, []));
let deputati = leggiJSON(CHIAVI.deputati, null);
let editingIndex = null;
let databaseNomi = null;
let legislatura = Math.max(1, parseInt(safeGet(CHIAVI.legislatura), 10) || 1);
let votazioneInCorso = false;   // impedisce due votazioni sovrapposte (doppio click, timer)

// i deputati devono essere una lista di SEGGI_TOTALI stringhe, altrimenti si rigenerano
if (!Array.isArray(deputati) || deputati.length < SEGGI_TOTALI || !deputati.every(d => typeof d === 'string')) deputati = null;
// presidente e governo devono avere la forma attesa
if (!presidente || typeof presidente !== 'object' || typeof presidente.nome !== 'string' || typeof presidente.partito !== 'string') presidente = null;
if (!presidenteConsiglio || typeof presidenteConsiglio !== 'object' || typeof presidenteConsiglio.nome !== 'string' || typeof presidenteConsiglio.partito !== 'string') presidenteConsiglio = null;
if (presidenteConsiglio && !Array.isArray(presidenteConsiglio.ministri)) presidenteConsiglio.ministri = [];

/** Stampa lo stato corrente in console (utile per il debug). */
function parlamentoDebug() {
  const stato = { partiti, presidente, presidenteConsiglio, coalizioneMaggioranza, legislatura, votazioneInCorso, deputatiCaricati: deputati ? deputati.length : 0 };
  console.log('[parlamento] stato', stato);
  return stato;
}
window.parlamentoDebug = parlamentoDebug;

// =========================================================
// 4. ELEMENTI HTML
// =========================================================
const form = byId('partitoForm');
const parlamento = byId('parlamento');
const legenda = byId('legenda');
const btnVota = byId('btnVota');
const btnReset = byId('btnReset');
const btnPdC = byId('btnPdC');
const btnCoalizione = byId('btnCoalizione');
const presidenteDiv = byId('presidente');
const pdcDiv = byId('pdcDiv');
const percentualeDiv = byId('percentuale-riempimento');
const btnDimissioni = byId("btnDimissioni");
const btnGestioneMaggioranza = byId("btnGestioneMaggioranza");
const btnSfiducia = byId("btnSfiducia");

const editFormContainer = byId('editFormContainer');
const editForm = byId('editForm');
const editNome = byId('editNome');
const editColore = byId('editColore');
const editIdeologia = byId('editIdeologia');
const editPercentuale = byId('editPercentuale');
const editCancel = byId('editCancel');

const btnArchivioLeggi = byId("btnArchivioLeggi");
const archivioLeggiContainer = byId("archivioLeggi");
const listaLeggi = byId("listaLeggi");
const chiudiArchivio = byId("chiudiArchivio");
//PAGINA INIZIALE
const landingScreen = document.getElementById('landingScreen'); // opzionale
const btnSimulaElezioni = byId('btnSimulaElezioni');
const btnCostruisciParlamento = byId('btnCostruisciParlamento');
const btnHome = byId('btnHome');
//PAUSA
const btnPausa = byId('btnPausa');
const modalPausa = byId('modalPausa');
const pausaRiepilogo = byId('pausaRiepilogo');
const btnRiprendi = byId('btnRiprendi');
const btnNuovaPartita = byId('btnNuovaPartita');

// =========================================================
// 5. SCHERMATA INIZIALE E PAUSA
// =========================================================
// GESTIONE SCHERMATA INIZIALE
// =========================================================

function entraNelParlamento() {
  document.body.classList.remove('landing-active');
  document.body.classList.remove('elezioni-active');
  safeSet(CHIAVI.schermata, 'parlamento');

  if (landingScreen) {
    landingScreen.style.display = 'none';
  }
}

// MODALITÀ MANUALE

btnCostruisciParlamento.addEventListener('click', () => {
  entraNelParlamento();
});

// MODALITÀ SIMULAZIONE ELETTORALE

btnSimulaElezioni.addEventListener('click', () => {
  // apriSimulazioneElezioni è definita in js/elezioni.js
  if (typeof apriSimulazioneElezioni === 'function') {
    apriSimulazioneElezioni();
  } else {
    alert("Impossibile aprire la simulazione: il file js/elezioni.js non è stato caricato. Controlla che esista nella cartella js/ con questo nome esatto.");
  }
});
// Ripristina la schermata visualizzata prima del refresh
if (safeGet(CHIAVI.schermata) === 'parlamento') {
  entraNelParlamento();
}

//TORNA ALLA HOME

btnHome.addEventListener('click', () => {
  modalPausa.style.display = 'none';
  document.body.classList.add('landing-active');
  safeSet(CHIAVI.schermata, 'iniziale');

  if (landingScreen) {
    landingScreen.style.display = 'flex';
  }
});

// =========================================================
// PAUSA
// =========================================================

function rigaPausa(etichetta, valore) {
  const riga = document.createElement('div');
  riga.className = 'pausa-riga';
  const e = document.createElement('span');
  e.textContent = etichetta;
  const v = document.createElement('strong');
  v.textContent = valore;
  riga.appendChild(e);
  riga.appendChild(v);
  return riga;
}

function apriPausa() {
  const dati = assegnaSeggi();
  const totPerc = sommaPerc(partiti);
  const seggiMagg = dati
    .filter(p => coalizioneMaggioranza.some(c => c.nome === p.nome))
    .reduce((s, p) => s + p.seggi, 0);
  const leggi = leggiArchivio().filter(l => (l.legislatura || 1) === legislatura);

  pausaRiepilogo.innerHTML = '';
  pausaRiepilogo.appendChild(rigaPausa('Legislatura', toRoman(legislatura)));
  pausaRiepilogo.appendChild(rigaPausa('Partiti', `${partiti.length} (${fmtPerc(totPerc)}% dei seggi)`));
  pausaRiepilogo.appendChild(rigaPausa('Maggioranza', coalizioneMaggioranza.length ? `${seggiMagg} seggi` : 'Nessuna'));
  pausaRiepilogo.appendChild(rigaPausa('Governo', presidenteConsiglio ? `${presidenteConsiglio.nome} (${presidenteConsiglio.partito})` : 'Nessuno'));
  pausaRiepilogo.appendChild(rigaPausa('Leggi approvate', String(leggi.length)));

  modalPausa.style.display = 'block';
}

function chiudiPausa() {
  modalPausa.style.display = 'none';
}

btnPausa.addEventListener('click', apriPausa);
btnRiprendi.addEventListener('click', chiudiPausa);

btnNuovaPartita.addEventListener('click', async () => {
  const conferma = await mostraConferma(
    "⚠️ Nuova partita",
    "Verranno cancellati partiti, governo, leggi approvate e legislature. Vuoi continuare?"
  );
  if (!conferma) return;

  partiti = [];
  presidente = null;
  presidenteConsiglio = null;
  coalizioneMaggioranza = [];
  legislatura = 1;
  safeSet(CHIAVI.legislatura, legislatura);
  safeRemove(CHIAVI.leggi);

  chiudiPausa();
  updateTitle();
  salvaPartiti();
});

// Esc apre/chiude la pausa (se non c'è già un'altra finestra aperta)
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (document.body.classList.contains('landing-active')) return;
  if (document.body.classList.contains('elezioni-active')) return;

  if (modalPausa.style.display === 'block') {
    chiudiPausa();
    return;
  }

  const altraFinestra = [...document.querySelectorAll('.modal')].some(m => m.style.display === 'block')
    || editFormContainer.style.display === 'flex'
    || leggeContainer.style.display === 'flex';
  if (!altraFinestra) apriPausa();
});

const btnLegge = byId("btnLegge");
function toRoman(num){
  num = Math.max(1, Math.min(3999, parseInt(num, 10) || 1));
  const map = [
    [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"],
    [100, "C"], [90, "XC"], [50, "L"], [40, "XL"],
    [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]
  ];
  let result = "";
  for (let [val, sym] of map) {
    while (num >= val) {
      result += sym;
      num -= val;
    }
  }
  return result;
}
const titoloParlamento = byId('titoloParlamento');
function updateTitle(){
  titoloParlamento.textContent = `Il Tuo Parlamento - Legislatura ${toRoman(legislatura)}`;
}
function getMessaggioPerBlocco(titolo) {
  if (titolo.includes("Parlamento")) return "⚖️ Nessuna azione parlamentare disponibile";
  if (titolo.includes("Coalizione")) return "🤝 Nessuna maggioranza attiva";
  if (titolo.includes("Legislativa")) return "📜 Nessuna proposta di legge";
  if (titolo.includes("Governo")) return "🏛️ Nessun governo in carica";

  return "😴 Nulla da fare...";
}
function controllaBlocchiAzioni() {
  const blocchi = document.querySelectorAll(".azione-blocco");

  blocchi.forEach(blocco => {
    const bottoni = blocco.querySelectorAll("button");
    const msgDiv = blocco.querySelector(".no-azioni-msg");

    let visibili = 0;

    bottoni.forEach(btn => {
      const style = window.getComputedStyle(btn);
      if (style.display !== "none") visibili++;
    });

    if (!msgDiv) return; // blocco senza messaggio "nessuna azione": niente da mostrare
    if (visibili === 0) {
      const h4 = blocco.querySelector("h4");
      msgDiv.textContent = getMessaggioPerBlocco(h4 ? h4.textContent : "");
      msgDiv.style.display = "block";
    } else {
      msgDiv.style.display = "none";
    }
  });
}

// =========================================================
// NOMI DEI DEPUTATI
// =========================================================

/** Genera SEGGI_TOTALI nomi a partire da un database {nomiMaschili, nomiFemminili, cognomi}. */
function generaDeputati(db) {
  const casuale = (lista) => lista[Math.floor(Math.random() * lista.length)];
  const lista = [];
  for (let i = 0; i < SEGGI_TOTALI; i++) {
    const genere = Math.random() < 0.5 ? "nomiMaschili" : "nomiFemminili";
    lista.push(`On. ${casuale(db[genere])} ${casuale(db.cognomi)}`);
  }
  return lista;
}

function dbNomiValido(db) {
  return !!db && ['nomiMaschili', 'nomiFemminili', 'cognomi'].every(k => Array.isArray(db[k]) && db[k].length > 0);
}

/** Carica data/names.json; se manca o è rotto usa i nomi di riserva. Garantisce che `deputati` sia sempre valorizzato. */
async function caricaNomi() {
  if (deputati) return;
  let db = null;
  try {
    const r = await fetch("data/names.json");
    if (!r.ok) throw new Error('HTTP ' + r.status);
    db = await r.json();
    if (!dbNomiValido(db)) throw new Error('formato di names.json non valido');
  } catch (e) {
    avviso('data/names.json non utilizzabile: uso i nomi di riserva', e);
    db = NOMI_RISERVA;
  }
  databaseNomi = db;
  deputati = generaDeputati(db);
  salvaJSON(CHIAVI.deputati, deputati);
}

/** Un nome di deputato a caso (mai undefined, anche se i nomi non sono ancora caricati). */
function nomeDeputatoCasuale() {
  if (deputati && deputati.length) return deputati[Math.floor(Math.random() * deputati.length)];
  return "On. Deputato";
}

// index = indice GLOBALE del seggio (0..399): ogni seggio ha un nome diverso
function generaNomeCasuale(index){
  if (deputati && deputati.length) return deputati[index % deputati.length];
  return "On. Deputato";
}


//FINE CARICAMENTO PARLAMENTI
form.addEventListener('submit', e=>{
  e.preventDefault();
  const nome = byId('nome').value.trim();
  const colore = byId('colore').value;
  const ideologia = byId('ideologia').value;
  const percentuale = parseFloat(byId('percentuale').value);
  const errore = validaInputPartito(nome, percentuale, -1);
  if (errore) return alert(errore);
  partiti.push({nome,colore,ideologia,percentuale});
  salvaPartiti();
  form.reset();
});

function salvaPartiti(){
  salvaJSON(CHIAVI.partiti, partiti);
  // aggiorno le referenze di presidente/pdc/coalizione se necessario
  // (si confronta il PARTITO della carica, non il nome della persona)
  // - se il partito del presidente è stato rimosso, rimuovo il presidente
  if (presidente && !partiti.find(p => p.nome === presidente.partito)) presidente = null;
  // - se il partito del PdC è stato rimosso, azzero il governo
  if (presidenteConsiglio && !partiti.find(p => p.nome === presidenteConsiglio.partito)) presidenteConsiglio = null;
  // - aggiorna i colori/nome nella coalizione se un partito è stato rinominato/aggiornato
  if (coalizioneMaggioranza.length) {
    coalizioneMaggioranza = coalizioneMaggioranza
      .map(c => { const found = partiti.find(p => p.nome === c.nome); return found ? {...found} : null; })
      .filter(Boolean);
  }
  salvaJSON(CHIAVI.presidente, presidente);
  salvaJSON(CHIAVI.governo, presidenteConsiglio);
  salvaJSON(CHIAVI.maggioranza, coalizioneMaggioranza);
  aggiornaUI();
  disegnaParlamento();
  aggiornaPresidente();
  aggiornaPdC();
}

// Assegnazione seggi con metodo dei resti più alti:
// a parlamento pieno (100%) la somma dei seggi è sempre esattamente SEGGI_TOTALI.
function assegnaSeggi(){
  const totPerc = sommaPerc(partiti);
  const target = Math.round(totPerc / 100 * SEGGI_TOTALI);

  const quote = partiti.map((p, i) => {
    const esatto = p.percentuale / 100 * SEGGI_TOTALI;
    return { i, base: Math.floor(esatto), resto: esatto - Math.floor(esatto) };
  });

  let assegnati = quote.reduce((s,q)=>s+q.base,0);
  let mancanti = target - assegnati;

  // distribuisco i seggi rimanenti ai partiti con il resto più alto
  [...quote].sort((a,b)=>b.resto - a.resto).forEach(q => {
    if (mancanti > 0) { q.base++; mancanti--; }
  });

  return partiti.map((p,i)=>({...p, seggi: quote[i].base}));
}

function seggiPartito(nome){
  const p = assegnaSeggi().find(x => x.nome === nome);
  return p ? p.seggi : 0;
}

function haMaggioranza() {
  const dati = assegnaSeggi();
  let seggi = 0;

  coalizioneMaggioranza.forEach(c => {
    const p = dati.find(x => x.nome === c.nome);
    if (p) seggi += p.seggi;
  });

  return seggi >= (SEGGI_TOTALI / 2 + 1);
}
// Schiarisce un colore esadecimale di una percentuale
function schiarisciColore(hex, percent) {
  if (!coloreValido(hex)) return '#cccccc';
  let r = parseInt(hex.slice(1,3),16);
  let g = parseInt(hex.slice(3,5),16);
  let b = parseInt(hex.slice(5,7),16);
  
  r = Math.min(255, Math.round(r + (255-r)*percent));
  g = Math.min(255, Math.round(g + (255-g)*percent));
  b = Math.min(255, Math.round(b + (255-b)*percent));
  
  return `rgb(${r},${g},${b})`;
}

function aggiornaUI(){
  legenda.innerHTML='';
  const dati=assegnaSeggi();
  dati.forEach((p,i)=>{
    const box=document.createElement('div');
    box.className='partito-box';
    const info=document.createElement('div');
    info.className='partito-info';
    const colore=document.createElement('div');
    colore.className='colore-box';
    colore.style.background=p.colore;
    const testo=document.createElement('span');
    // se il partito è nella coalizione, aggiungo (Maggioranza) per chiarezza
    const inMaj = coalizioneMaggioranza.find(c=>c.nome===p.nome);
    testo.textContent=`${p.nome} (${p.percentuale}%) - ${p.ideologia} - ${p.seggi} seggi${inMaj ? ' - ✅' : ' - ❌'}`;
    info.appendChild(colore); info.appendChild(testo);

    const btns=document.createElement('div'); btns.className='partito-btns';
    const btnDel=document.createElement('button'); btnDel.textContent='❌';
    btnDel.onclick = () => { 
      partiti.splice(i, 1);
      // ogni volta che un partito viene rimosso, si azzera tutto
      presidente = null;
      presidenteConsiglio = null;
      coalizioneMaggioranza = [];
      salvaPartiti();
    };
    const btnEdit=document.createElement('button'); btnEdit.textContent='✏️';
    btnEdit.onclick=()=>{
      editingIndex=i; 
      editNome.value=p.nome; 
      editColore.value=p.colore; 
      editIdeologia.value=p.ideologia; 
      editPercentuale.value=p.percentuale; 
      editFormContainer.style.display='flex'; 
    };
    btns.appendChild(btnEdit); btns.appendChild(btnDel);

    box.appendChild(info); box.appendChild(btns);
    legenda.appendChild(box);
  });

  const totPerc = sommaPerc(partiti);
  const pieno = percPiena(partiti);
  percentualeDiv.textContent=`Riempimento parlamento: ${fmtPerc(totPerc)}%`;
  form.style.pointerEvents = pieno ? "none" : "auto";
  form.style.opacity = pieno ? "0.5" : "1";

  // OPZIONI VISIBILITA'

  // btnVota compare quando parlamento pieno e non è ancora stato eletto il presidente
  if(pieno && !presidente){ btnVota.style.display='block'; } else { btnVota.style.display='none'; }
  // btnCoalizione compare solo dopo elezione presidente e prima creazione coalizione
  if (presidente && coalizioneMaggioranza.length===0) { btnCoalizione.style.display='block'; } else { btnCoalizione.style.display='none'; }
  // btnPdC compare solo se coalizione creata e PdC non ancora nominato
  if (coalizioneMaggioranza.length>0 && !presidenteConsiglio) { btnPdC.style.display='block'; } else { btnPdC.style.display='none'; }
  // mostra dimissioni solo se esiste un governo
  if (presidenteConsiglio) { btnDimissioni.style.display = "block"; } else { btnDimissioni.style.display = "none"; }
  //proponi legge non viene mostrato 
  if (presidenteConsiglio && pieno) { btnLegge.style.display = "inline-block"; } else {btnLegge.style.display = "none";}
  // reset button visibile quando parlamento pieno
  if(pieno) btnReset.style.display='block'; else btnReset.style.display='none';
  // mostra il bottone solo se esiste una vera maggioranza
  if (coalizioneMaggioranza.length > 0 && haMaggioranza()) { btnGestioneMaggioranza.style.display = "block"; } else { btnGestioneMaggioranza.style.display = "none";}
  if (presidenteConsiglio) { btnSfiducia.style.display = "block"; } else { btnSfiducia.style.display = "none"; }
  controllaBlocchiAzioni();
}

function disegnaParlamento(){
  parlamento.innerHTML=''; 
  const dati=assegnaSeggi();
  const cx=400,cy=400,raggioMax=300,step=30; 
  let startAngle=Math.PI;
  let indiceGlobale = 0; // indice progressivo del seggio in tutto il parlamento (nomi univoci)

  dati.forEach(p=>{
    const angleSpan=Math.PI*(p.seggi/SEGGI_TOTALI);
    const coloreFinale = (coalizioneMaggioranza.some(c => c.nome === p.nome)) 
                   ? p.colore 
                   : schiarisciColore(p.colore, 0.55); // 55% più chiaro
    let currentSeggi=0;

    if (p.seggi > 0) {
      for(let row=0;row<RIGHE;row++){
        const raggio=raggioMax-row*step;
        // distribuisco esattamente p.seggi sulle righe (nessun seggio in più o in meno)
        const seggiPerRiga = Math.floor(p.seggi/RIGHE) + (row < p.seggi % RIGHE ? 1 : 0);
        for(let i=0;i<seggiPerRiga;i++){
          const frazione = i/seggiPerRiga;
          const angolo = startAngle + angleSpan*frazione;
          const x = cx + raggio*Math.cos(angolo); 
          const y = cy + raggio*Math.sin(angolo);
          const cerchio = document.createElementNS('http://www.w3.org/2000/svg','circle');
          cerchio.nomeDeputato = generaNomeCasuale(indiceGlobale);
          cerchio.setAttribute('cx',x); cerchio.setAttribute('cy',y); cerchio.setAttribute('r',5); 
          cerchio.setAttribute('fill', coloreFinale);
          //tooltip
          cerchio.setAttribute('data-partito', p.nome);
          cerchio.setAttribute('data-seggio', currentSeggi+1);
          const title = document.createElementNS('http://www.w3.org/2000/svg','title');
          title.textContent = `${cerchio.nomeDeputato} — ${p.nome}`;
          cerchio.appendChild(title);
          parlamento.appendChild(cerchio);
          currentSeggi++;
          indiceGlobale++;
        }
      }
    }
    startAngle+=angleSpan;
  });

  if(presidente){
    const presCircle=document.createElementNS('http://www.w3.org/2000/svg','circle');
    presCircle.setAttribute('cx',400); presCircle.setAttribute('cy',430); presCircle.setAttribute('r',11);
    presCircle.setAttribute('fill',presidente.colore); presCircle.setAttribute('stroke','#333'); presCircle.setAttribute('stroke-width','2');
    const title = document.createElementNS('http://www.w3.org/2000/svg','title');
    title.textContent = `Presidente del Parlamento: ${presidente.nome} (${presidente.partito})`;
    presCircle.appendChild(title);
    parlamento.appendChild(presCircle);
  }

  if(presidenteConsiglio){
    const pdcc = presidenteConsiglio;
    const pdcCircle = document.createElementNS('http://www.w3.org/2000/svg','circle');
    pdcCircle.setAttribute('cx',400); pdcCircle.setAttribute('cy',390); pdcCircle.setAttribute('r',10);
    pdcCircle.setAttribute('fill',pdcc.colore); pdcCircle.setAttribute('stroke','#333'); pdcCircle.setAttribute('stroke-width','2');
    const title = document.createElementNS('http://www.w3.org/2000/svg','title');
    title.textContent = `Presidente del Consiglio: ${pdcc.nome} (${pdcc.partito})`;
    pdcCircle.appendChild(title);
    parlamento.appendChild(pdcCircle);

    (pdcc.ministri || []).slice(0, 6).forEach((m,i)=>{
      const dx = (i<3?-1:1)*(i%3+1)*25;
      const cerchio = document.createElementNS('http://www.w3.org/2000/svg','circle');
      cerchio.setAttribute('cx',400+dx); cerchio.setAttribute('cy',360); cerchio.setAttribute('r',8);
      cerchio.setAttribute('fill',m.colore); cerchio.setAttribute('stroke','#333'); cerchio.setAttribute('stroke-width','1');
      const titleM = document.createElementNS('http://www.w3.org/2000/svg','title');
      // assegno ruoli ministeriali in ordine
      const ruoli = [`Ministro dell'Interno`,`Ministro dell'Economia`,`Ministro della Difesa`,`Ministro degli Esteri`,`Ministro della Giustizia`,`Ministro della Salute`];
      titleM.textContent = `${ruoli[i] || 'Ministro'}: ${m.nome} (${m.partito})`;
      cerchio.appendChild(titleM);
      parlamento.appendChild(cerchio);
    });
  }
}
//FETCH PARLAMENTI PASSATI
let parlamentiDisponibili = [];

fetch("data/legislatures.json")
  .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
  .then(data => {
    parlamentiDisponibili = (data && Array.isArray(data.parlamenti)) ? data.parlamenti : [];
    log('parlamenti disponibili', parlamentiDisponibili);
  })
  .catch(err => avviso('data/legislatures.json non utilizzabile: nessun parlamento precaricato', err));

const btnCaricaParlamento = byId("btnCaricaParlamento");
const modalParlamenti = byId("modalParlamenti");
const listaParlamenti = byId("listaParlamenti");
const chiudiParlamenti = byId("chiudiParlamenti");

btnCaricaParlamento.onclick = () => {
  listaParlamenti.innerHTML = "";

  if (parlamentiDisponibili.length === 0) {
    listaParlamenti.innerHTML = '<p style="text-align:center; color:#555;">Nessun parlamento disponibile</p>';
  }

  parlamentiDisponibili.forEach(p => {
    const btn = document.createElement("button");
    btn.textContent = `${p.nome} (Leg. ${p.legislatura})`;

    btn.onclick = () => caricaParlamento(p);

    listaParlamenti.appendChild(btn);
  });

  modalParlamenti.style.display = "block";
};

chiudiParlamenti.onclick = () => {
  modalParlamenti.style.display = "none";
};
function caricaParlamento(p) {

  // i dati arrivano da un file esterno: li validiamo e ne facciamo una copia indipendente
  const lista = normalizzaListaPartiti(p && p.partiti);
  if (lista.length === 0) {
    modalParlamenti.style.display = "none";
    mostraRisultato("⚠️ Parlamento non valido", "Questo parlamento non contiene partiti utilizzabili.");
    return;
  }

  // reset totale stato
  partiti = lista;
  presidente = null;
  presidenteConsiglio = null;
  coalizioneMaggioranza = [];

  // aggiorna legislatura
  legislatura = Math.max(1, parseInt(p.legislatura, 10) || 1);
  safeSet(CHIAVI.legislatura, legislatura);

  // salva partiti
  salvaJSON(CHIAVI.partiti, partiti);
  safeRemove(CHIAVI.presidente);
  safeRemove(CHIAVI.governo);
  safeRemove(CHIAVI.maggioranza);

  // UI update
  updateTitle();
  aggiornaUI();
  aggiornaPresidente();
  aggiornaPdC();
  disegnaParlamento();

  // chiudi modale
  modalParlamenti.style.display = "none";

  // feedback utente
  mostraRisultato(
    "📂 Parlamento caricato",
    `${escapeHtml(p.nome)} è stato caricato con successo`
  );
}
//Aggiunta eventi a modali
btnVota.addEventListener('click', simulaVotoPresidente);
btnCoalizione.addEventListener('click', mostraCoalizione);
btnPdC.addEventListener('click', nominaPdC);
btnReset.addEventListener('click', async ()=>{const conferma = await mostraConferma("⚠️ Scioglimento Parlamento", `Vuoi sciogliere il Parlamento? Verranno indette nuove elezioni.`); 
if(!conferma) return;  partiti=[]; presidente=null; presidenteConsiglio=null; coalizioneMaggioranza=[]; legislatura++; safeSet(CHIAVI.legislatura, legislatura); updateTitle(); salvaPartiti(); });
btnDimissioni.addEventListener("click", dimissioniPremier);
btnGestioneMaggioranza.addEventListener("click", mostraGestioneMaggioranza);
btnSfiducia.addEventListener("click", async () => {
  // lista partiti (meglio se opposizione)
  let html = `<h4>Chi propone la sfiducia?</h4>`;
  partiti.forEach((p, i) => {
    html += `
      <div style="display:flex; align-items:center; gap:8px; margin:5px 0;">
        <div style="width:14px;height:14px;border-radius:50%;background:${p.colore};border:1px solid #999;"></div>
        <label style="flex:1;">${escapeHtml(p.nome)}</label>
        <input type="radio" name="sfiducia" value="${i}">
      </div>
    `;
  });
  confermaTitolo.textContent = "🗳️ Mozione di Sfiducia";
  confermaTesto.innerHTML = html;
  modalConferma.style.display = "block";
  btnConfermaSi.onclick = () => {
    const scelta = document.querySelector('input[name="sfiducia"]:checked');
    if (!scelta) return alert("Seleziona un partito");
    const partitoScelto = partiti[parseInt(scelta.value, 10)];
    if (!partitoScelto) return;
    modalConferma.style.display = "none";
    simulaVotazione({
      tipo: "sfiducia",
      proponente: partitoScelto.nome
    });
  };
  btnConfermaNo.onclick = () => {
    modalConferma.style.display = "none";
  };
});

function scegliPresidente(){
  const dati=assegnaSeggi();
  const total = dati.reduce((s,p)=>s+p.seggi,0);
  if(total===0) return null;
  let rand=Math.random()*total;
  for(const p of dati){ if(rand<p.seggi) return p; rand-=p.seggi; }
  return dati[dati.length-1];
}
function mostraGestioneMaggioranza() {
  return new Promise(resolve => {

    confermaTitolo.textContent = "⚙️ Gestione Maggioranza";

    // PARTITI IN MAGGIORANZA
    // I radio usano l'indice nell'array partiti come value (sicuro anche con trattini/virgolette nel nome)
    let html = `<h4>➖ Rimuovi dalla maggioranza</h4>`;
    html += `<div style="margin-bottom:10px;">`;

    if (coalizioneMaggioranza.length === 0) {
      html += `<p>Nessun partito in maggioranza</p>`;
    } else {
      coalizioneMaggioranza.forEach(c => {
        const idx = partiti.findIndex(p => p.nome === c.nome);
        html += `
          <div style="display:flex; align-items:center; gap:8px; margin:5px 0;">
            <div style="width:14px;height:14px;border-radius:50%;background:${c.colore};border:1px solid #999;"></div>
            <label style="flex:1;">${escapeHtml(c.nome)}</label>
            <input type="radio" name="azioneCoalizione" value="remove:${idx}">
          </div>
        `;
      });
    }

    html += `</div>`;

    // PARTITI FUORI MAGGIORANZA
    html += `<h4>➕ Aggiungi alla maggioranza</h4>`;
    html += `<div>`;

    const fuori = partiti.filter(p => !coalizioneMaggioranza.some(c => c.nome === p.nome));

    if (fuori.length === 0) {
      html += `<p>Tutti i partiti sono già nella maggioranza</p>`;
    } else {
      fuori.forEach(p => {
        const idx = partiti.findIndex(x => x.nome === p.nome);
        html += `
          <div style="display:flex; align-items:center; gap:8px; margin:5px 0;">
            <div style="width:14px;height:14px;border-radius:50%;background:${p.colore};border:1px solid #999;"></div>
            <label style="flex:1;">${escapeHtml(p.nome)}</label>
            <input type="radio" name="azioneCoalizione" value="add:${idx}">
          </div>
        `;
      });
    }

    html += `</div>`;

    confermaTesto.innerHTML = html;
    modalConferma.style.display = "block";

    // CONFERMA
    btnConfermaSi.onclick = () => {
      const scelta = document.querySelector('input[name="azioneCoalizione"]:checked');

      if (!scelta) {
        alert("Seleziona un'azione.");
        return;
      }

      const [azione, idxStr] = scelta.value.split(":");
      const partitoScelto = partiti[parseInt(idxStr, 10)];
      if (!partitoScelto) return;
      const nomePartito = partitoScelto.nome;

      if (azione === "remove") {
        rimuoviDaMaggioranza(nomePartito);

        mostraRisultato(
          "➖ Partito rimosso",
          `${escapeHtml(nomePartito)} è uscito dalla maggioranza`
        );

      } else if (azione === "add") {
        aggiungiAMaggioranza(nomePartito);

        mostraRisultato(
          "➕ Partito aggiunto",
          `${escapeHtml(nomePartito)} è entrato nella maggioranza`
        );

        // 👉 aggiorno fiducia anche quando entra
        setTimeout(() => {
          simulaVotazione({ tipo: "fiducia" });
        }, PAUSA_FIDUCIA_MS);
      }

      modalConferma.style.display = "none";
      resolve(true);
    };

    btnConfermaNo.onclick = () => {
      modalConferma.style.display = "none";
      resolve(false);
    };
  });
}

async function simulaVotoPresidente(){
  if (votazioneInCorso) return;
  votazioneInCorso = true;
  try {
    await eseguiVotoPresidente();
  } finally {
    votazioneInCorso = false;
  }
}

async function eseguiVotoPresidente(){
  btnVota.style.display='none';
  const cerchi=[...parlamento.querySelectorAll('circle')];
  presidenteDiv.textContent="Votazione in corso...";
  for(let i=0;i<cerchi.length;i+=10){
    const subset=cerchi.slice(i,i+10); subset.forEach(c=>c.classList.add('voto-attivo'));
    await new Promise(r=>setTimeout(r,25));
    subset.forEach(c=>c.classList.remove('voto-attivo'));
  }
  const scelto = scegliPresidente();
  if(!scelto){
    alert("Errore: impossibile scegliere presidente (seggi=0).");
    aggiornaPresidente(); aggiornaUI(); // ripristina testo e pulsanti
    return;
  }
  const nomeDeputato = nomeDeputatoCasuale();
  presidente = { 
    nome: nomeDeputato,        // nome persona
    partito: scelto.nome,      // nome partito
    colore: scelto.colore 
  };
  salvaJSON(CHIAVI.presidente, presidente);
  aggiornaPresidente(); disegnaParlamento(); aggiornaUI();
}

function aggiornaPresidente(){ 
  if(presidente) presidenteDiv.innerHTML=`Presidente del Parlamento: <span style="color:${presidente.colore};font-weight:bold">${escapeHtml(presidente.nome)}</span> (${escapeHtml(presidente.partito)})`; 
  else presidenteDiv.textContent='';
}

/* --- COALIZIONE (GESTITA DALL'UTENTE) --- */
function mostraCoalizione() {
  return new Promise(resolve => {

    confermaTitolo.textContent = "🤝 Seleziona Coalizione";

    // costruisco HTML dinamico
    let html = `<div style="max-height:300px; overflow-y:auto;">`;

    partiti.forEach((p, i) => {
      const checked = coalizioneMaggioranza.some(c => c.nome === p.nome) ? "checked" : "";

      html += `
        <div style="display:flex; align-items:center; gap:8px; margin:5px 0;">
          <div style="width:14px;height:14px;border-radius:50%;background:${p.colore};border:1px solid #999;"></div>
          <label style="flex:1;">${escapeHtml(p.nome)} (${escapeHtml(p.ideologia)})</label>
          <input type="checkbox" value="${i}" ${checked}>
        </div>
      `;
    });

    html += `</div>`;
    html += `<p id="coalTot" style="margin-top:10px; font-weight:bold;"></p>`;
    confermaTesto.innerHTML = html;
    modalConferma.style.display = "block";

    const aggiornaTot = () => {
      const dati = assegnaSeggi();
      const checkboxes = modalConferma.querySelectorAll('input[type="checkbox"]');
      let seggiTotali = 0;

      checkboxes.forEach(cb => {
        if (cb.checked) {
          const p = dati[parseInt(cb.value, 10)];
          if (p) seggiTotali += p.seggi;
        }
      });

      const coalTotEl = byId("coalTot");

      if (seggiTotali >= SEGGI_TOTALI / 2 + 1) {
        coalTotEl.style.color = '#1f7a1f';
        coalTotEl.textContent = `✅ Maggioranza (${seggiTotali} seggi)`;
      } else {
        coalTotEl.style.color = '#b30000';
        coalTotEl.textContent = `❌ Nessuna maggioranza (${seggiTotali} seggi)`;
      }
    };

    // listener checkbox
    setTimeout(() => {
      modalConferma.querySelectorAll('input[type="checkbox"]')
        .forEach(cb => cb.addEventListener('change', aggiornaTot));
      aggiornaTot();
    }, 0);

    btnConfermaSi.onclick = () => {
      const checked = [...modalConferma.querySelectorAll('input[type="checkbox"]:checked')]
        .map(cb => parseInt(cb.value, 10));

      if (checked.length === 0) {
        alert("Seleziona almeno un partito.");
        return;
      }

      coalizioneMaggioranza = partiti.filter((p, i) => checked.includes(i)).map(p => ({ ...p }));
      salvaJSON(CHIAVI.maggioranza, coalizioneMaggioranza);

      modalConferma.style.display = "none";

      btnCoalizione.style.display = 'none';
      btnPdC.style.display = 'block';

      aggiornaUI();
      disegnaParlamento(); // ridisegna l'emiciclo: i seggi della maggioranza si illuminano
      resolve(true);
    };

    btnConfermaNo.onclick = () => {
      modalConferma.style.display = "none";
      resolve(false);
    };

  });
}

/* nomina PdC basata sulla coalizione */
function nominaPdC() {
  let governoAttivo = false; //PER ALTRI VOTI FUTURI
  if (!coalizioneMaggioranza || coalizioneMaggioranza.length===0) return alert("Devi prima creare la coalizione!");
  const dati = assegnaSeggi();
  // cerco quale partito della coalizione ha più seggi
  let maxSeggi = -1;
  let pdcPartito = null;
  coalizioneMaggioranza.forEach(c => {
    const match = dati.find(d=>d.nome===c.nome);
    const s = match ? match.seggi : 0;
    if (s > maxSeggi){ maxSeggi = s; pdcPartito = c; }
  });
  if(!pdcPartito) return alert("Errore: nessun partito valido per PdC.");
  // scelgo 6 ministri casualmente tra i partiti della maggioranza (possono ripetersi o no: scegliamo senza ripetizione finché possibile)
  const ministri = [];
  const pool = [...coalizioneMaggioranza];
  while(ministri.length<6){
    if(pool.length===0){
      // riciclo dalla coalizione se partiti <6
      pool.push(...coalizioneMaggioranza);
    }
    const idx = Math.floor(Math.random()*pool.length);
    const scelto = pool.splice(idx,1)[0];
    const nomeMinistro = nomeDeputatoCasuale();

    ministri.push({
      nome: nomeMinistro,
      partito: scelto.nome,
      colore: scelto.colore
    });
  }
  const nomePdC = nomeDeputatoCasuale();
  presidenteConsiglio = { 
    nome: nomePdC,            // nome persona
    partito: pdcPartito.nome, // partito
    colore: pdcPartito.colore, 
    ministri 
};
  salvaJSON(CHIAVI.governo, presidenteConsiglio);
  pdcDiv.innerHTML = `Presidente del Consiglio: <span style="color:${pdcPartito.colore};font-weight:bold">${escapeHtml(presidenteConsiglio.nome)}</span> (${escapeHtml(presidenteConsiglio.partito)})`;
  btnPdC.style.display='none';
  btnLegge.style.display="inline-block";
  aggiornaUI();
  disegnaParlamento();
  setTimeout(() => {
    simulaVotazione({tipo: "fiducia"});
  }, PAUSA_FIDUCIA_MS);
}
async function dimissioniPremier() {

  if (!presidenteConsiglio) return;
  
  const nomePdC = presidenteConsiglio.nome;

  const conferma = await mostraConferma(
    "⚠️ Conferma dimissioni",
    `Il Presidente del Consiglio <strong>${escapeHtml(nomePdC)}</strong> vuole dimettersi. <p>Accogli le dimissioni?</p>`
  );
  if (!conferma) return;

  // ❌ rimuovo governo
  presidenteConsiglio = null;

  // ❌ sciolgo la maggioranza
  coalizioneMaggioranza = [];

  // 🔄 aggiorno storage
  safeRemove(CHIAVI.governo);
  safeRemove(CHIAVI.maggioranza);

  // 🔄 UI
  aggiornaPdC();
  aggiornaUI();
  disegnaParlamento();

  // 🔁 torna alla fase coalizione
  btnCoalizione.style.display = "block";
  btnPdC.style.display = "none";
  btnLegge.style.display = "none";

  mostraRisultato(
    "❌ Dimissioni del Governo",
    `Il Presidente del Consiglio ${escapeHtml(nomePdC)} si è dimesso. È necessario formare una nuova maggioranza.`
  );
}
//PARTE LEGGI
const leggeContainer = byId("leggeContainer");

const partitoProponenteDiv = byId("partitoProponenteDiv"); // contenitore select
const partitoProponenteSelect = byId("partitoProponente");

btnLegge.onclick = () => {
  leggeContainer.style.display = "flex";

  // reset campi
  byId("titoloLegge").value = "";
  byId("tipoLegge").value = "";
  partitoProponenteDiv.style.display = "none";
  partitoProponenteSelect.innerHTML = "";
};

// mostra/nasconde select a seconda del tipo di legge
byId("tipoLegge").addEventListener("change", () => {
  const tipo = byId("tipoLegge").value;

  if (tipo === "parlamento") {
    partitoProponenteDiv.style.display = "block";
    partitoProponenteSelect.innerHTML = "";
    partiti.forEach(p => {
      const opt = document.createElement("option");
      opt.value = p.nome;
      opt.textContent = p.nome;
      partitoProponenteSelect.appendChild(opt);
    });
  } else {
    partitoProponenteDiv.style.display = "none";
    partitoProponenteSelect.innerHTML = "";
  }
});

byId("annullaLegge").onclick = () => {
  leggeContainer.style.display = "none";
};

byId("inviaLegge").onclick = () => {
  const titolo = byId("titoloLegge").value.trim();
  const tipo = byId("tipoLegge").value;
  const proponente = partitoProponenteSelect.value || null;

  if (!titolo) return;
  if (!tipo) return alert("❌ Seleziona un tipo di legge prima di inviare.");
  if (tipo === "parlamento" && !proponente) return alert("❌ Seleziona il partito proponente.");

  leggeContainer.style.display = "none";

  simulaVotazione({
    tipo: "legge",
    titolo: titolo,
    proponente: proponente,
    tipoLegge: tipo,
    salva: true
  });
};

/** Archivio leggi dallo storage: sempre un array di oggetti validi, anche se i dati sono corrotti. */
function leggiArchivio() {
  const raw = leggiJSON(CHIAVI.leggi, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter(l => l && typeof l === 'object' && typeof l.titolo === 'string')
            .map(l => ({ ...l, data: typeof l.data === 'string' ? l.data : '' }));
}

function salvaLegge(titolo, tipoLegge){

  const leggi = leggiArchivio();

  leggi.push({
    titolo: titolo,
    tipo: tipoLegge,
    data: new Date().toLocaleDateString(),
    legislatura: legislatura
  });

  salvaJSON(CHIAVI.leggi, leggi);

}
byId("chiudiRisultato").onclick = ()=>{
  byId("risultatoLegge").style.display="none";
}
btnArchivioLeggi.onclick = () => {
  listaLeggi.innerHTML = '';
  const leggi = leggiArchivio();

  if (leggi.length === 0) {
    listaLeggi.innerHTML = '<p style="text-align:center; color:#555;">Nessuna legge approvata</p>';
  } else {

    const leggiPerLegislatura = {};

    leggi.forEach(l => {
      const legNum = parseInt(l.legislatura, 10) || 1;
      if (!leggiPerLegislatura[legNum]) leggiPerLegislatura[legNum] = [];
      leggiPerLegislatura[legNum].push(l);
    });

    const legislatureOrdinate = Object.keys(leggiPerLegislatura).sort((a,b)=>b-a);

    legislatureOrdinate.forEach(legNum => {

      const blocco = document.createElement('div');
      blocco.className = 'blocco-legislatura';

      const titolo = document.createElement('h4');
      titolo.textContent = `Legislatura ${toRoman(parseInt(legNum, 10))}`;
      blocco.appendChild(titolo);

      leggiPerLegislatura[legNum].forEach(l => {

        const item = document.createElement('div');
        item.className = 'legge-item';

        item.innerHTML = `
          <strong>${escapeHtml(l.titolo)}</strong>
          <small>${l.tipo === "governo" ? "Proposta del Governo" : "Proposta del Parlamento"}</small>
          <small>${escapeHtml(l.data)}</small>
        `;

        blocco.appendChild(item);
      });

      listaLeggi.appendChild(blocco);
    });
  }

  archivioLeggiContainer.style.display = "block";
};

chiudiArchivio.onclick = () => {
  archivioLeggiContainer.style.display = "none";
};
//fine parte leggi
document.querySelectorAll(".modal").forEach(modal => {
  modal.addEventListener("click", (e) => {
    if (e.target === modal) {
      if (modal.id === "modalConferma") {
        btnConfermaNo.click(); // chiude e risolve eventuali promise in attesa (come "Annulla")
        return;
      }
      modal.style.display = "none";
      if (modal.id === "modalVoto") ripulisciFranchiTiratori();
    }
  });
});

/* EDIT PARTITO: qui correggo la logica che rompeva i riferimenti */
editForm.addEventListener('submit', e=>{
  e.preventDefault();
  if (editingIndex === null || editingIndex === undefined) { editFormContainer.style.display='none'; return; }
  const nomeNuovo = editNome.value.trim();
  const coloreNuovo = editColore.value;
  const ideologiaNuovo = editIdeologia.value;
  const percentualeNuovo = parseFloat(editPercentuale.value);

  // controllo nome, doppioni e percentuale (escludendo il partito in modifica)
  const errore = validaInputPartito(nomeNuovo, percentualeNuovo, editingIndex);
  if (errore) return alert(errore);


  // applico la modifica
  partiti[editingIndex] = {
    nome: nomeNuovo,
    colore: coloreNuovo,
    ideologia: ideologiaNuovo,
    percentuale: percentualeNuovo
};

// ogni modifica azzera governo, pdc e pdp
presidente = null;
presidenteConsiglio = null;
coalizioneMaggioranza = [];

editingIndex = null;
editFormContainer.style.display = 'none';
salvaPartiti();
});

editCancel.addEventListener('click', ()=>{ editingIndex=null; editFormContainer.style.display='none'; });

function aggiornaPdC(){ 
  if(presidenteConsiglio) pdcDiv.innerHTML=`Presidente del Consiglio: <span style="color:${presidenteConsiglio.colore}; font-weight:bold">${escapeHtml(presidenteConsiglio.nome)}</span> (${escapeHtml(presidenteConsiglio.partito)})`; 
  else pdcDiv.textContent='';
}

/* all'avvio: ricostruisco eventuali riferimenti coerenti (nel caso localStorage contenga dati) */
function riconciliaAllAvvio(){
  // se presidente salvato e partito esiste, aggiorniamo colore se necessario
  if(presidente){
    const found = partiti.find(p=>p.nome===presidente.partito);
    if(found) presidente.colore = found.colore;
    else presidente = null;
  }
  // coalizione: mantieni solo partiti ancora presenti
  if(coalizioneMaggioranza && coalizioneMaggioranza.length){
    coalizioneMaggioranza = coalizioneMaggioranza
      .map(c=> partiti.find(p=>p.nome===c.nome) || null).filter(Boolean);
  }
  // PdC: se salvato, ricostruisci ministri e colori se possibile
  if(presidenteConsiglio){
    const found = partiti.find(p=>p.nome===presidenteConsiglio.partito);
    if(found) presidenteConsiglio.colore = found.colore;
    if(presidenteConsiglio.ministri && presidenteConsiglio.ministri.length){
      presidenteConsiglio.ministri = presidenteConsiglio.ministri
        .map(m => partiti.find(p=>p.nome===m.nome) || m);
    }
    // se PdC non appartiene più ai partiti, lo lasciamo comunque se il nome è presente in coalizione
    const inPartiti = partiti.find(p=>p.nome===presidenteConsiglio.partito);
    if(!inPartiti && (!coalizioneMaggioranza.find(c=>c.nome===presidenteConsiglio.nome))) {
      // PdC non valido: rimuovi
      presidenteConsiglio = null;
    }
  }
  // il PdC deve appartenere alla maggioranza: altrimenti governo e maggioranza non sono coerenti
  if (presidenteConsiglio && !coalizioneMaggioranza.some(c => c.nome === presidenteConsiglio.partito)) {
    presidenteConsiglio = null;
  }
  // senza maggioranza non può esistere un governo
  if (!coalizioneMaggioranza.length) presidenteConsiglio = null;
  // dati ripuliti: li riscrivo così lo storage resta coerente
  salvaJSON(CHIAVI.partiti, partiti);
  salvaJSON(CHIAVI.presidente, presidente);
  salvaJSON(CHIAVI.governo, presidenteConsiglio);
  salvaJSON(CHIAVI.maggioranza, coalizioneMaggioranza);
}

//MODAL VOTAZIONI
const modal = byId("modalVoto");
const modalTitolo = byId("modalTitolo");
const modalTesto = byId("modalTesto");
const chiudiModal = byId("chiudiModal");

//MODAL CONFERMA
const modalConferma = byId("modalConferma");
const confermaTitolo = byId("confermaTitolo");
const confermaTesto = byId("confermaTesto");
const btnConfermaSi = byId("btnConfermaSi");
const btnConfermaNo = byId("btnConfermaNo");

function mostraRisultato(titolo, testo) {
  modalTitolo.textContent = titolo;
  modalTesto.innerHTML = testo;
  modal.style.display = "block";
}

chiudiModal.onclick = () => {
  modal.style.display = "none";
  ripulisciFranchiTiratori();
};

function mostraConferma(titolo, testo) {
  return new Promise(resolve => {
    confermaTitolo.textContent = titolo;
    confermaTesto.innerHTML = testo;
    modalConferma.style.display = "block";

    btnConfermaSi.onclick = () => {
      modalConferma.style.display = "none";
      resolve(true);
    };

    btnConfermaNo.onclick = () => {
      modalConferma.style.display = "none";
      resolve(false);
    };
  });
}


// =========================================================
// MOTORE DI VOTO (disciplina di partito, franchi tiratori, crisi di alleanza)
// =========================================================
// Come funziona:
// 1. Ogni PARTITO decide una linea ufficiale (si / no / astenuto) in base a ruolo
//    (maggioranza/opposizione), vicinanza ideologica e tipo di votazione.
// 2. Ogni partito ha una COESIONE per quella votazione: parte da una base, cala se il
//    partito è grande (più correnti interne), e subisce un "malumore" casuale a coda
//    lunga (di solito minimo, ogni tanto forte) più un "clima politico" comune a tutti.
// 3. Ogni DEPUTATO ha una propensione alla ribellione stabile (dipende dal suo nome):
//    i franchi tiratori sono quasi sempre gli stessi, non estratti a caso ogni volta.
// 4. I dissidenti non passano al fronte opposto: più spesso si astengono.
// 5. Nei voti di fiducia/sfiducia/leggi di governo un partito alleato può ritirare
//    il sostegno in blocco (crisi di alleanza).
// Tutti i parametri sono modificabili qui sotto.

const CONFIG_VOTO = {
  coesioneBase: {
    fiducia: 0.995,         // voto palese per appello nominale: dissentire = far cadere il governo
    sfiducia: 0.99,
    leggeGoverno: 0.975,
    leggeParlamento: 0.94,  // più libertà di coscienza
    proponente: 0.99        // il partito che propone la legge è compatto
  },
  // quanto "malumore" e effetto dimensione pesano in ciascun tipo di voto
  fattoreMalumore: {
    fiducia: 0.35,
    sfiducia: 0.45,
    leggeGoverno: 0.8,
    leggeParlamento: 1.3
  },
  penalitaDimensione: 0.06, // un partito che ha il 100% dei seggi perde 6 punti di coesione
  malumoreMedio: 0.02,      // malumore medio per partito (distribuzione esponenziale)
  malumoreMax: 0.30,
  climaMax: 0.015,          // oscillazione comune a tutti i partiti in ogni votazione
  probCrisiAlleanza: {      // probabilità che un partito alleato si astenga in blocco
    fiducia: 0.03,
    sfiducia: 0.03,
    leggeGoverno: 0.02,
    leggeParlamento: 0
  }
};

const ORDINE_IDEOLOGIA = { sinistra: 0, centro: 1, destra: 2 };

// probabilità di voto del partito in base alla distanza ideologica (0, 1, 2)
const VICINANZA = {
  0: { si: 0.50, astenuto: 0.30, no: 0.20 },
  1: { si: 0.15, astenuto: 0.35, no: 0.50 },
  2: { si: 0.04, astenuto: 0.16, no: 0.80 }
};
const OPPOSIZIONE_LEGGE_GOVERNO = {
  0: { si: 0.30, astenuto: 0.35, no: 0.35 },
  1: { si: 0.12, astenuto: 0.33, no: 0.55 },
  2: { si: 0.04, astenuto: 0.16, no: 0.80 }
};
const OPPOSIZIONE_SFIDUCIA = {
  0: { si: 0.90, astenuto: 0.10 },
  1: { si: 0.70, astenuto: 0.20, no: 0.10 },
  2: { si: 0.50, astenuto: 0.25, no: 0.25 }
};
// dove va il voto di chi dissente dalla linea del partito
const DIREZIONE_DISSENSO = {
  si:       { astenuto: 0.60, no: 0.40 },
  no:       { astenuto: 0.65, si: 0.35 },
  astenuto: { si: 0.50, no: 0.50 }
};

function distanzaIdeologica(a, b) {
  const x = ORDINE_IDEOLOGIA[a] ?? 1;
  const y = ORDINE_IDEOLOGIA[b] ?? 1;
  return Math.abs(x - y);
}

// sceglie una chiave con probabilità proporzionale ai pesi, es. {si:.5, no:.5}
function sceltaPesata(pesi) {
  const voci = Object.entries(pesi);
  const tot = voci.reduce((s, [, w]) => s + w, 0);
  let r = Math.random() * tot;
  for (const [k, w] of voci) {
    if (r < w) return k;
    r -= w;
  }
  return voci[voci.length - 1][0];
}

// hash stabile 0..1 a partire da una stringa (FNV-1a)
function hashNome(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

// 0..1, con la maggior parte dei deputati disciplinati e pochi ribelli cronici
function propensioneRibelle(nome) {
  const u = hashNome(nome);
  return u * u;
}

function chiaveVotazione(tipo, tipoLegge) {
  if (tipo === "legge") return tipoLegge === "governo" ? "leggeGoverno" : "leggeParlamento";
  return tipo; // "fiducia" | "sfiducia"
}

// linea ufficiale del partito per questa votazione
function decidiPosizione(p, { tipo, tipoLegge, inMagg, pdcObj, proponenteObj, proponenteInMagg }) {
  const dist = (altro) => altro ? distanzaIdeologica(p.ideologia, altro.ideologia) : 1;

  if (tipo === "fiducia") {
    if (inMagg) return "si";
    return dist(pdcObj) === 2 ? "no" : sceltaPesata({ no: 0.85, astenuto: 0.15 });
  }

  if (tipo === "sfiducia") {
    if (proponenteObj && p.nome === proponenteObj.nome) return "si";
    if (inMagg) return sceltaPesata({ no: 0.90, astenuto: 0.10 });
    return sceltaPesata(OPPOSIZIONE_SFIDUCIA[dist(proponenteObj)]);
  }

  if (tipo === "legge" && tipoLegge === "governo") {
    if (inMagg) return "si";
    return sceltaPesata(OPPOSIZIONE_LEGGE_GOVERNO[dist(pdcObj)]);
  }

  if (tipo === "legge" && tipoLegge === "parlamento") {
    if (!proponenteObj) return "astenuto";
    if (p.nome === proponenteObj.nome) return "si";

    if (proponenteInMagg) {
      // proposta della maggioranza
      if (inMagg) return sceltaPesata({ si: 0.92, astenuto: 0.08 });
      return sceltaPesata(VICINANZA[dist(proponenteObj)]);
    }

    // proposta dell'opposizione
    if (inMagg) {
      // la maggioranza di norma boccia, ma un alleato ideologicamente vicino può appoggiarla
      return dist(proponenteObj) === 0
        ? sceltaPesata({ si: 0.20, astenuto: 0.30, no: 0.50 })
        : sceltaPesata({ si: 0.05, astenuto: 0.25, no: 0.70 });
    }
    return sceltaPesata(VICINANZA[dist(proponenteObj)]);
  }

  return "astenuto";
}

// prepara linea e coesione di ogni partito per UNA votazione
function preparaVotazione({ tipo, tipoLegge, proponente }) {
  const dati = assegnaSeggi();
  const chiave = chiaveVotazione(tipo, tipoLegge);
  const pdcObj = presidenteConsiglio ? partiti.find(p => p.nome === presidenteConsiglio.partito) : null;
  const proponenteObj = proponente ? partiti.find(p => p.nome === proponente) : null;
  const proponenteInMagg = !!proponenteObj && coalizioneMaggioranza.some(c => c.nome === proponenteObj.nome);
  const clima = (Math.random() * 2 - 1) * CONFIG_VOTO.climaMax;
  const lineaGoverno = (tipo === "sfiducia") ? "no" : "si";

  const mappa = {};
  const eventi = [];

  dati.forEach(p => {
    const inMagg = coalizioneMaggioranza.some(c => c.nome === p.nome);
    const èLeaderGoverno = !!pdcObj && p.nome === pdcObj.nome;
    const èProponente = !!proponenteObj && p.nome === proponenteObj.nome;

    let posizione = decidiPosizione(p, { tipo, tipoLegge, inMagg, pdcObj, proponenteObj, proponenteInMagg });

    // crisi di alleanza: un partner di governo si astiene in blocco
    let crisi = false;
    const probCrisi = CONFIG_VOTO.probCrisiAlleanza[chiave] || 0;
    if (inMagg && !èLeaderGoverno && !èProponente && posizione === lineaGoverno && Math.random() < probCrisi) {
      posizione = "astenuto";
      crisi = true;
      eventi.push(
        tipo === "legge"
          ? `⚠️ ${p.nome} si astiene in blocco su questa legge`
          : `⚠️ ${p.nome} ha ritirato il sostegno al governo (astensione di gruppo)`
      );
    }

    // coesione del partito in questa votazione
    let coesione = èProponente ? CONFIG_VOTO.coesioneBase.proponente : CONFIG_VOTO.coesioneBase[chiave];
    if (!èProponente) {
      const f = CONFIG_VOTO.fattoreMalumore[chiave];
      const malumore = Math.min(
        CONFIG_VOTO.malumoreMax,
        -Math.log(1 - Math.random()) * CONFIG_VOTO.malumoreMedio * f
      );
      coesione = coesione
        - malumore
        - (p.seggi / SEGGI_TOTALI) * CONFIG_VOTO.penalitaDimensione * f
        + clima * f;
    }
    if (crisi) coesione = 0.98; // la decisione è del gruppo: i membri la seguono
    coesione = Math.max(0.5, Math.min(1, coesione));

    mappa[p.nome] = { posizione, coesione };
  });

  return { mappa, eventi };
}

// voto del singolo deputato: segue la linea del partito, salvo dissenso
function votoDeputato(nome, ctxPartito) {
  const prob = (1 - ctxPartito.coesione) * (0.2 + 2.4 * propensioneRibelle(nome));
  if (Math.random() < Math.min(0.9, prob)) {
    return { voto: sceltaPesata(DIREZIONE_DISSENSO[ctxPartito.posizione]), dissente: true };
  }
  return { voto: ctxPartito.posizione, dissente: false };
}


// Evidenzia un seggio di franco tiratore: cerchio più grande con bordo scuro + tooltip
function segnaFranco(cerchio) {
  cerchio.setAttribute('r', 6.5);
  cerchio.setAttribute('stroke', '#111');
  cerchio.setAttribute('stroke-width', 1);
  cerchio.classList.add('franco-tiratore'); // marcatore: così la pulizia non tocca premier, ministri e presidente
  const t = cerchio.querySelector('title');
  if (t && !t.textContent.includes('franco tiratore')) t.textContent += ' (franco tiratore)';
}

// Riporta i franchi tiratori a seggi normali (chiamata alla chiusura del popup del risultato)
function ripulisciFranchiTiratori() {
  parlamento.querySelectorAll('circle.franco-tiratore').forEach(c => {
    c.classList.remove('franco-tiratore');
    c.setAttribute('r', 5);
    c.removeAttribute('stroke');
    c.removeAttribute('stroke-width');
    const t = c.querySelector('title');
    if (t) t.textContent = t.textContent.replace(' (franco tiratore)', '');
  });
}

// Dopo un ridisegno dell'emiciclo rimette in evidenza i franchi tiratori dell'ultima votazione
function evidenziaFranchiTiratori(chiavi) {
  const set = new Set(chiavi);
  parlamento.querySelectorAll('circle[data-partito]').forEach(c => {
    if (set.has(c.getAttribute('data-partito') + '|' + c.getAttribute('data-seggio'))) segnaFranco(c);
  });
}

// Riepilogo di franchi tiratori ed eventi (crisi di alleanza) da aggiungere ai risultati
function riepilogoExtra(eventi, dissidenti) {
  let html = "";
  const nomi = Object.keys(dissidenti).filter(n => dissidenti[n] > 0);
  if (nomi.length) {
    const tot = nomi.reduce((s, n) => s + dissidenti[n], 0);
    html += `<p>🕵️ <strong>Franchi tiratori: ${tot}</strong><br>` +
      nomi.sort((x, y) => dissidenti[y] - dissidenti[x])
          .map(n => `${escapeHtml(n)}: ${dissidenti[n]}`).join("<br>") + `</p>`;
  } else {
    html += `<p>🕵️ Nessun franco tiratore: tutti i gruppi hanno votato compatti.</p>`;
  }
  if (eventi.length) html += `<p>${eventi.map(escapeHtml).join("<br>")}</p>`;
  return html;
}

/** Avvia una votazione (fiducia, sfiducia o legge). Una sola alla volta: se ce n'è già una in corso, la richiesta viene ignorata. */
async function simulaVotazione(opzioni) {
  if (votazioneInCorso) { log('votazione già in corso: richiesta ignorata', opzioni); return; }
  votazioneInCorso = true;
  try {
    await eseguiVotazione(opzioni);
  } catch (e) {
    avviso('Errore durante la votazione', e);
    ripulisciFranchiTiratori();
    disegnaParlamento(); // ripristina i colori dei seggi
  } finally {
    votazioneInCorso = false;
  }
}

async function eseguiVotazione({ tipo, titolo = "", salva = false, proponente = null, tipoLegge = null}) {

  const dati = assegnaSeggi();
  let favorevoli = 0;
  let contrari = 0;
  let astenuti = 0;

  const cerchi = [...parlamento.querySelectorAll('circle')]
    .filter(c => !c.classList.contains('pdc') && !c.classList.contains('presidente'));

  // reset colori iniziali
  const coloriOriginali = cerchi.map(c => {
    const partito = dati.find(p => p.nome === c.getAttribute('data-partito'));
    if (!partito) return "#ccc";
    return (coalizioneMaggioranza.some(c => c.nome === partito.nome)) 
      ? partito.colore 
      : schiarisciColore(partito.colore, 0.55);
  });

  // ANIMAZIONE VOTO
  // Linea di ogni partito + coesione calcolate UNA volta per votazione
  const { mappa, eventi } = preparaVotazione({ tipo, tipoLegge, proponente });
  const dissidenti = {}; // franchi tiratori per partito
  const chiaviDissidenti = []; // seggi dei franchi tiratori (partito|numero seggio)

  for (let i = 0; i < cerchi.length; i++) {

    const cerchio = cerchi[i];
    const nomePartito = cerchio.getAttribute('data-partito');
    const ctx = mappa[nomePartito];
    if (!ctx) continue;

    const { voto, dissente } = votoDeputato(cerchio.nomeDeputato || `seggio-${i}`, ctx);
    if (dissente) {
      dissidenti[nomePartito] = (dissidenti[nomePartito] || 0) + 1;
      chiaviDissidenti.push(nomePartito + '|' + cerchio.getAttribute('data-seggio'));
      segnaFranco(cerchio);
    }

    // conteggio
    if (voto === "si") favorevoli++;
    else if (voto === "no") contrari++;
    else astenuti++;

    // colore
    cerchio.setAttribute('fill',
      voto === "si" ? "#00a900" :
      voto === "no" ? "#ff0000" :
      "#999999"
    );

    await new Promise(r => setTimeout(r, 2));
  }

  const extraHtml = riepilogoExtra(eventi, dissidenti);

  const soglia = Math.floor(SEGGI_TOTALI / 2) + 1;
  const approvato = favorevoli >= soglia;
  if (tipo === "sfiducia") {

  const percentFav = ((favorevoli / SEGGI_TOTALI) * 100).toFixed(1);
  const percentContr = ((contrari / SEGGI_TOTALI) * 100).toFixed(1);
  const percentAst = ((astenuti / SEGGI_TOTALI) * 100).toFixed(1);

  if (approvato) {
    const nomePdC = presidenteConsiglio?.nome;
    const scarto = favorevoli - soglia;

    presidenteConsiglio = null;
    coalizioneMaggioranza = [];

    safeRemove(CHIAVI.governo);
    safeRemove(CHIAVI.maggioranza);

    aggiornaPdC();
    aggiornaUI();

    mostraRisultato(
      "💥 Governo caduto",
      `La mozione di sfiducia è stata <strong>approvata</strong>.

<p>
📊 <strong>RISULTATO VOTAZIONE</strong><br>
Favorevoli: ${favorevoli} (${percentFav}%)<br>
Contrari: ${contrari} (${percentContr}%)<br>
Astenuti: ${astenuti} (${percentAst}%)
</p>

<p>
🎯 Maggioranza richiesta: ${soglia} voti<br>
📈 Scarto: +${scarto} voti
</p>

Il governo dell'<strong>${escapeHtml(nomePdC || "")}</strong> è caduto.${extraHtml}`
    );

    btnCoalizione.style.display = "block";
    btnPdC.style.display = "none";
    btnLegge.style.display = "none";

  } else {

    const scartoNo = soglia - favorevoli;

    mostraRisultato(
      "🛡️ Governo salvo",
      `La mozione di sfiducia è stata <strong>respinta</strong>.

<p>
📊 <strong>RISULTATO VOTAZIONE</strong><br>
Favorevoli: <strong>${favorevoli}</strong> (${percentFav}%)<br>
Contrari: <strong>${contrari}</strong> (${percentContr}%)<br>
Astenuti: <strong>${astenuti}</strong> (${percentAst}%)
</p>

<p>
🎯 Maggioranza richiesta: <strong>${soglia} voti</strong><br>
📉 Scarto: <strong>${scartoNo}</strong> voti per approvare
</p>${extraHtml}`
    );
  }

  disegnaParlamento();
  evidenziaFranchiTiratori(chiaviDissidenti);
  return; 
}

  // LAMPEGGIO FINALE
  for (let j = 0; j < 2; j++) {
    cerchi.forEach(c => c.setAttribute('fill', approvato ? '#00a900' : '#ff0000'));
    await new Promise(r => setTimeout(r, 400));
    cerchi.forEach((c,i) => c.setAttribute('fill', coloriOriginali[i]));
    await new Promise(r => setTimeout(r, 400));
  }

  // RISULTATO
  // CALCOLI EXTRA
const percentFav = ((favorevoli / SEGGI_TOTALI) * 100).toFixed(1);
const percentContr = ((contrari / SEGGI_TOTALI) * 100).toFixed(1);
const percentAst = ((astenuti / SEGGI_TOTALI) * 100).toFixed(1);

const scarto = approvato 
  ? (favorevoli - soglia) 
  : (soglia - favorevoli);

// TITOLI DINAMICI
let titoloRisultato = "";
let intestazione = "";

if (tipo === "fiducia") {
  titoloRisultato = approvato ? "🟢 Fiducia approvata" : "🔴 Crisi di Governo";
  intestazione = "Voto di fiducia al Governo";
}

else if (tipo === "legge") {
  titoloRisultato = approvato ? "📜 Legge approvata" : "❌ Legge respinta";
  intestazione = escapeHtml(titolo || "Disegno di legge");
}

// OUTPUT
mostraRisultato(
  titoloRisultato,
  `<strong>${intestazione}</strong>

<p>
📊 <strong>RISULTATO VOTAZIONE</strong><br>
Favorevoli: <strong>${favorevoli}</strong> (${percentFav}%)<br>
Contrari: <strong>${contrari}</strong> (${percentContr}%)<br>
Astenuti: <strong>${astenuti}</strong> (${percentAst}%)
</p>

<p>
🎯 Maggioranza richiesta: <strong>${soglia} voti</strong><br>
${approvato 
  ? `📈 Scarto: <strong>+${scarto}</strong> voti` 
  : `📉 Mancano: <strong>${scarto}</strong> voti`}
</p>${extraHtml}`
);

  // AZIONI POST
  if (tipo === "fiducia") {

    if (!approvato) {
      presidenteConsiglio = null;
      coalizioneMaggioranza = [];
      safeRemove(CHIAVI.governo);
      safeRemove(CHIAVI.maggioranza);
      aggiornaPdC();
      aggiornaUI();
      btnLegge.style.display = "none";
      btnPdC.style.display = "none";
      btnCoalizione.style.display = "block";
    } else {
      btnLegge.style.display = "inline-block";
    }

  }

  if (tipo === "legge" && approvato && salva) {
    salvaLegge(titolo, tipoLegge);
  }

  disegnaParlamento();
  evidenziaFranchiTiratori(chiaviDissidenti);
}
function rimuoviDaMaggioranza(nomePartito) {

  // 1. rimuovi il partito
  coalizioneMaggioranza = coalizioneMaggioranza.filter(p => p.nome !== nomePartito);

  salvaJSON(CHIAVI.maggioranza, coalizioneMaggioranza);

  // se non resta nessun partito, il governo non ha più una maggioranza e decade
  if (coalizioneMaggioranza.length === 0 && presidenteConsiglio) {
    presidenteConsiglio = null;
    safeRemove(CHIAVI.governo);
    aggiornaPdC();
    aggiornaUI();
    disegnaParlamento();
    return;
  }

  // 2. rimuovi i ministri di quel partito
  if (presidenteConsiglio && presidenteConsiglio.ministri && coalizioneMaggioranza.length > 0) {

    presidenteConsiglio.ministri = presidenteConsiglio.ministri.map(m => {

      if (m.partito === nomePartito) {

        // scegli nuovo partito dalla maggioranza
        const nuovo = coalizioneMaggioranza[Math.floor(Math.random() * coalizioneMaggioranza.length)];

        const nomeMinistro = nomeDeputatoCasuale();

        return {
          nome: nomeMinistro,
          partito: nuovo.nome,
          colore: nuovo.colore
        };
      }

      return m;
    });

    salvaJSON(CHIAVI.governo, presidenteConsiglio);
  }

  // 3. aggiornamento grafico
  aggiornaUI();
  disegnaParlamento();

  // 4. nuova fiducia
  setTimeout(() => {
    simulaVotazione({ tipo: "fiducia" });
  }, PAUSA_FIDUCIA_MS);
}

function aggiungiAMaggioranza(nomePartito) {

  const partito = partiti.find(p => p.nome === nomePartito);
  if (!partito) return;

  // evita duplicati
  if (coalizioneMaggioranza.some(p => p.nome === nomePartito)) return;

  coalizioneMaggioranza.push({ ...partito });

  salvaJSON(CHIAVI.maggioranza, coalizioneMaggioranza);

  aggiornaUI();
  disegnaParlamento();
}


// =========================================================
// 11. TEMA CHIARO / SCURO
// Il tema è l'attributo data-theme sull'elemento <html> (lo stile è in style.css).
// La scelta dell'utente viene ricordata; finché non ne fa una, si segue il tema del sistema.
// =========================================================
const ICONA_SOLE = '<svg class="tema-icona sole" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.5" fill="currentColor"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></svg>';
const ICONA_LUNA = '<svg class="tema-icona luna" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7z"/></svg>';

/** Tema scelto dall'utente, altrimenti quello del sistema operativo. */
function temaIniziale() {
  const salvato = safeGet(CHIAVI.tema);
  if (salvato === 'scuro' || salvato === 'chiaro') return salvato;
  try {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'scuro' : 'chiaro';
  } catch (e) { return 'chiaro'; }
}

function temaCorrente() {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'scuro' : 'chiaro';
}

/** Applica il tema alla pagina e aggiorna il pulsante (accessibilità inclusa). */
function applicaTema(tema) {
  const scuro = tema === 'scuro';
  document.documentElement.setAttribute('data-theme', scuro ? 'dark' : 'light');
  const btn = document.getElementById('btnTema');
  if (btn) {
    btn.setAttribute('aria-pressed', String(scuro));
    btn.setAttribute('aria-label', scuro ? 'Tema scuro attivo: passa al tema chiaro' : 'Tema chiaro attivo: passa al tema scuro');
    btn.title = scuro ? 'Passa al tema chiaro' : 'Passa al tema scuro';
  }
  log('tema', tema);
}

function cambiaTema() {
  const nuovo = temaCorrente() === 'scuro' ? 'chiaro' : 'scuro';
  applicaTema(nuovo);
  safeSet(CHIAVI.tema, nuovo);
}

/** Crea il pulsante mobile sole/luna (sempre visibile, anche nella schermata iniziale e nelle elezioni). */
function creaPulsanteTema() {
  if (document.getElementById('btnTema')) return;
  const btn = document.createElement('button');
  btn.id = 'btnTema';
  btn.type = 'button';
  btn.innerHTML = ICONA_SOLE + ICONA_LUNA + '<span class="tema-pallina"></span>';
  btn.addEventListener('click', cambiaTema);
  document.body.appendChild(btn);
}

function inizializzaTema() {
  applicaTema(temaIniziale());
  creaPulsanteTema();
  applicaTema(temaCorrente()); // aggiorna etichette ora che il pulsante esiste
  // se l'utente non ha mai scelto, segue i cambi di tema del sistema
  try {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const segui = (e) => { if (!safeGet(CHIAVI.tema)) applicaTema(e.matches ? 'scuro' : 'chiaro'); };
    if (mq.addEventListener) mq.addEventListener('change', segui);
  } catch (e) { /* matchMedia non disponibile */ }
}

// =========================================================
// 12. AVVIO
// Ordine importante: prima si ripuliscono i dati salvati, poi si disegna l'interfaccia,
// infine si caricano i nomi (che può richiedere una richiesta di rete).
// =========================================================
function avvia() {
  inizializzaTema();
  riconciliaAllAvvio();
  aggiornaUI();
  aggiornaPresidente();
  aggiornaPdC();
  updateTitle();
  disegnaParlamento(); // subito: l'emiciclo compare anche se i nomi non sono ancora caricati

  caricaNomi()
    .then(() => disegnaParlamento()) // ridisegna con i nomi veri
    .catch(err => avviso('Caricamento nomi fallito', err));
}

avvia();