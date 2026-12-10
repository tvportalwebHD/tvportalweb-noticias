// Gera o noticias.json do letreiro do TVPortalWeb.
// Roda no GitHub Actions (servidor), então não precisa de proxy nem sofre bloqueio de CORS.
// Ordem final: manual.json (se tiver) → Divinópolis → G1 Centro-Oeste → G1 Nacional → Agência Brasil → Uai Esportes → Só Notícia Boa
import { readFile, writeFile } from "node:fs/promises";

const SAIDA = "noticias.json";
const MAX_TOTAL = 24;
const MAX_LOCAL = 6;      // máximo de manchetes de Divinópolis na frente
const IDADE_MAX_H = 36;   // prefere manchetes das últimas 36 h
const BLOQUEADAS = /g37|gazeta do oeste/i; // fontes que não devem aparecer

const GOOGLE_DIVINOPOLIS =
  "https://news.google.com/rss/search?q=Divin%C3%B3polis+when:1d&hl=pt-BR&gl=BR&ceid=BR:pt-419";

const PORTAIS = [
  { fonte: "G1 Centro-Oeste", max: 3, urls: ["https://g1.globo.com/rss/g1/mg/centro-oeste/"] },
  { fonte: "G1 Nacional",     max: 3, urls: ["https://g1.globo.com/rss/g1/brasil/", "https://g1.globo.com/rss/g1/"] },
  { fonte: "Agência Brasil",  max: 3, urls: ["https://agenciabrasil.ebc.com.br/rss/ultimasnoticias/feed.xml"] },
  { fonte: "Uai Esportes",    max: 3, urls: ["https://www.em.com.br/rss/esportes.xml", "https://noataque.com.br/feed/", "https://www.uai.com.br/rss/esportes"] },
  { fonte: "Só Notícia Boa",  max: 3, urls: ["https://www.sonoticiaboa.com.br/feed/", "https://www.sonoticiaboa.com.br/rss/"] },
];

const UA = "Mozilla/5.0 (compatible; TVPortalWebBot/1.0)";

function limpar(t) {
  return String(t || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
}
const chave = (t) => t.toLowerCase().replace(/[^a-z0-9à-ú]+/g, " ").trim();

function tag(bloco, nome) {
  const m = bloco.match(new RegExp(`<${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</${nome}>`, "i"));
  return m ? limpar(m[1]) : "";
}

function lerXml(xml) {
  const blocos = xml.match(/<item[\s>][\s\S]*?<\/item>|<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  return blocos.map((b) => {
    const fonte = tag(b, "source");
    let t = tag(b, "title");
    if (fonte && t.endsWith(" - " + fonte)) t = t.slice(0, -(fonte.length + 3)).trim(); // tira " - Fonte" do Google Notícias
    const d = Date.parse(tag(b, "pubDate") || tag(b, "published") || tag(b, "updated")) || 0;
    return { t, d, fonte };
  }).filter((i) => i.t);
}

function maisRecentes(itens, max) {
  const lim = IDADE_MAX_H * 3600 * 1000, agora = Date.now();
  const ord = [...itens].sort((a, b) => b.d - a.d);
  const novas = ord.filter((i) => !i.d || agora - i.d <= lim);
  return (novas.length ? novas : ord).slice(0, max);
}

async function baixar(url) {
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml, text/xml, */*" }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return lerXml(await r.text());
  } catch (e) {
    console.log("  falhou:", url, "-", e.message);
    return [];
  }
}

async function lerPortal(p) {
  for (const url of p.urls) {
    const itens = await baixar(url);
    if (itens.length) { console.log(`${p.fonte}: ${itens.length} itens`); return itens; }
  }
  console.log(`${p.fonte}: sem itens`);
  return [];
}

async function lerManual() {
  try {
    const j = JSON.parse(await readFile("manual.json", "utf8"));
    const arr = Array.isArray(j) ? j : j.noticias || [];
    return arr.map((n) => (typeof n === "string" ? { t: n, fonte: "TVPortalWeb" } : { t: String(n.t || ""), fonte: n.fonte || "TVPortalWeb" })).filter((n) => n.t);
  } catch { return []; }
}

async function main() {
  const [manual, gCentro, gNac, abr, uai, snb, gNews] = await Promise.all([
    lerManual(), ...PORTAIS.map(lerPortal), baixar(GOOGLE_DIVINOPOLIS),
  ]);
  const porFonte = { "G1 Centro-Oeste": gCentro, "G1 Nacional": gNac, "Agência Brasil": abr, "Uai Esportes": uai, "Só Notícia Boa": snb };

  const lista = [], vistos = new Set();
  const add = (t, fonte, teto = MAX_TOTAL) => {
    t = t.length > 140 ? t.slice(0, 137) + "…" : t;
    const k = chave(t);
    if (!t || vistos.has(k) || lista.length >= teto || BLOQUEADAS.test(fonte || "")) return false;
    vistos.add(k); lista.push({ t, fonte }); return true;
  };

  // 0) manchetes manuais (ex.: do Instagram @tvportalweb)
  manual.forEach((n) => add(n.t, n.fonte));

  // 1) Divinópolis na frente: G1 Centro-Oeste que cita Divinópolis + busca no Google Notícias
  const locais = [
    ...maisRecentes(gCentro.filter((i) => /divin[óo]polis/i.test(i.t)), MAX_LOCAL).map((i) => ({ ...i, fonte: "G1 Centro-Oeste" })),
    ...maisRecentes(gNews, 20).map((i) => ({ ...i, fonte: i.fonte || "Google Notícias" })),
  ];
  let nLocal = 0;
  for (const i of locais) { if (nLocal >= MAX_LOCAL) break; if (add(i.t, i.fonte)) nLocal++; }

  // 2) demais portais, intercalando (Centro-Oeste, Brasil, Agência Brasil, esportes, boas notícias)
  const rec = Object.fromEntries(PORTAIS.map((p) => [p.fonte, maisRecentes(porFonte[p.fonte], p.max + 3)]));
  for (let r = 0; r < 6 && lista.length < MAX_TOTAL; r++) {
    for (const p of PORTAIS) {
      const i = rec[p.fonte][r];
      if (i && r < p.max + 3) add(i.t, p.fonte);
    }
  }
  // limita a 3 por portal (contando só os que não são locais)
  const cont = {};
  const final = lista.filter((n) => {
    if (!PORTAIS.some((p) => p.fonte === n.fonte)) return true;
    cont[n.fonte] = (cont[n.fonte] || 0) + 1;
    return cont[n.fonte] <= 3;
  });

  if (final.length < 6) { console.log("Poucas manchetes (" + final.length + "); mantendo o arquivo anterior."); return; }

  const hoje = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const novo = { atualizado: hoje, noticias: final };

  let antigo = null;
  try { antigo = JSON.parse(await readFile(SAIDA, "utf8")); } catch {}
  const mesmo = antigo && antigo.atualizado === hoje && JSON.stringify(antigo.noticias) === JSON.stringify(final);
  if (mesmo) { console.log("Sem mudanças."); return; }

  await writeFile(SAIDA, JSON.stringify(novo, null, 2) + "\n", "utf8");
  console.log(`noticias.json atualizado com ${final.length} manchetes (${nLocal} de Divinópolis).`);
}
main();
