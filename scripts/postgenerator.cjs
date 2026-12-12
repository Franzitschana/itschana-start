"use strict";

const { appendFile, readFile } = require("node:fs/promises");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const calendarWindow = {};
runInNewContext(readFileSync(require.resolve("../itschana-calendar.js"), "utf8"), { window: calendarWindow });
const { ItschanaCalendar } = calendarWindow;
const data = require("../data/itschana-flh.json");

function currentItschanaDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Vienna",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(now);
  const fields = Object.fromEntries(parts.map(({ type, value }) => [type, Number(value)]));
  const { year, month, day, hour, minute } = fields;
  return ItschanaCalendar.today(new Date(year, month - 1, day, hour, minute));
}

function draft(date) {
  const number = ItschanaCalendar.kinForDate(date);
  const kin = data.kins.find((entry) => entry.number === number);
  const tone = data.tones.find((entry) => entry.number === kin.toneNumber);
  const wave = data.figures.find((entry) => entry.number === kin.waveFigureNumber);
  const dateLabel = new Intl.DateTimeFormat("de-AT", { dateStyle: "long" }).format(date);
  const iso = ItschanaCalendar.isoFromDate(date);
  return [
    `Itschana-Tagesenergie · ${dateLabel}`,
    `KIN ${number} · ${kin.name}`,
    `Ton ${tone.number} · ${tone.name}`,
    `Welle · ${wave.name}`,
    "",
    `Mehr zum Tagesraum: https://itschana-start.vercel.app/tageszeitraum.html?date=${iso}`,
  ].join("\n");
}

async function graphRequest(url, token, body) {
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}` },
    body,
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json();
  if (!response.ok || result.error) {
    const code = result.error?.code;
    throw new Error(`Meta hat die Anfrage abgelehnt (HTTP ${response.status}${Number.isInteger(code) ? `, Code ${code}` : ""}).`);
  }
  return result;
}

async function getPageToken(baseUrl, pageId, systemToken) {
  const params = new URLSearchParams({ fields: "id,name,access_token" });
  const seenCursors = new Set();
  while (true) {
    const result = await graphRequest(`${baseUrl}/me/accounts?${params}`, systemToken);
    const page = result.data?.find((entry) => entry.id === pageId && entry.name === "Sonnenkalender");
    if (page) {
      if (typeof page.access_token !== "string" || !page.access_token.trim()) {
        throw new Error("Meta hat für „Sonnenkalender“ keinen Seiten-Token geliefert.");
      }
      return page.access_token;
    }

    const nextCursor = result.paging?.cursors?.after;
    if (!result.paging?.next || !nextCursor || seenCursors.has(nextCursor)) break;
    seenCursors.add(nextCursor);
    params.set("after", nextCursor);
  }

  throw new Error("Der Systemnutzer hat keinen Zugriff auf die angegebene Seite „Sonnenkalender“.");
}

async function findDailyPost(baseUrl, pageId, token, iso) {
  const date = ItschanaCalendar.dateFromIso(iso);
  if (!date) throw new Error("Ungültiges Tagesdatum für die Facebook-Prüfung.");
  const dayLabel = new Intl.DateTimeFormat("de-AT", { dateStyle: "long" }).format(date);
  const title = `Itschana-Tagesenergie · ${dayLabel}`;
  const dayLink = `https://itschana-start.vercel.app/tageszeitraum.html?date=${iso}`;
  const since = Math.floor(Date.parse(iso + "T00:00:00Z") / 1000) - 86400;
  const params = new URLSearchParams({ fields: "id,message", since: String(since), limit: "50" });
  const seenCursors = new Set();

  while (true) {
    const result = await graphRequest(`${baseUrl}/${pageId}/published_posts?${params}`, token);
    if (!Array.isArray(result.data)) throw new Error("Meta hat keine prüfbare Beitragsliste geliefert.");
    const existing = result.data.find(({ message }) =>
      message?.split(/\r?\n/, 1)[0].trim() === title || message?.includes(dayLink));
    if (existing) return existing;
    if (!result.paging?.next) return null;
    const cursor = result.paging.cursors?.after;
    if (!cursor || seenCursors.has(cursor)) throw new Error("Facebook-Beitragsliste konnte nicht vollständig geprüft werden.");
    seenCursors.add(cursor);
    params.set("after", cursor);
  }
}

async function checkTokenExpiry(baseUrl, appToken, tokens) {
  if (!appToken?.trim()) throw new Error("META_APP_ACCESS_TOKEN fehlt für die Ablaufprüfung.");
  const now = Math.floor(Date.now() / 1000);
  for (const [label, token] of tokens) {
    const params = new URLSearchParams({ input_token: token });
    const result = await graphRequest(`${baseUrl}/debug_token?${params}`, appToken.trim());
    if (result.data?.is_valid !== true) throw new Error(`Meta meldet den ${label} als ungültig.`);
    const expiration = [result.data.expires_at, result.data.data_access_expires_at];
    if (!expiration.some(Number.isInteger)) throw new Error(`Meta liefert für den ${label} kein prüfbares Ablaufdatum.`);
    const upcoming = expiration.filter(value => Number.isInteger(value) && value > 0);
    const next = Math.min(...upcoming);
    if (next <= now) throw new Error(`Die Gültigkeit oder der Datenzugriff des ${label}s ist abgelaufen.`);
    if (next <= now + 7 * 86400) {
      console.log(`::warning::${label} läuft spätestens am ${new Date(next * 1000).toISOString().slice(0, 10)} ab.`);
    }
  }
  console.log("Meta-Ablaufprüfung abgeschlossen.");
}

async function main([action = "vorschau", input, photo, ...extra]) {
  if (extra.length || (photo && action !== "veroeffentlichen")) throw new Error("Zu viele Argumente.");
  if (action === "vorschau") {
    const date = input ? ItschanaCalendar.dateFromIso(input) : currentItschanaDate();
    if (!date) throw new Error("Bitte ein gültiges Datum im Format JJJJ-MM-TT angeben.");
    console.log(draft(date));
    return;
  }
  if (!(["pruefen", "schluessel-pruefen"].includes(action) && !input) && !(["tagesbeitrag-pruefen", "veroeffentlichen"].includes(action) && input)) {
    throw new Error("Aufrufe: vorschau [JJJJ-MM-TT], pruefen, schluessel-pruefen, tagesbeitrag-pruefen <Datum>, veroeffentlichen <Textdatei> [JPEG-Datei].");
  }

  const {
    META_PAGE_ACCESS_TOKEN: pageToken,
    META_SYSTEM_USER_ACCESS_TOKEN: systemToken,
    META_PAGE_ID: pageId,
    META_GRAPH_VERSION: version,
  } = process.env;
  if ((!pageToken?.trim() && !systemToken?.trim()) || !/^\d+$/.test(pageId || "") || !/^v\d+\.\d+$/.test(version || "")) {
    throw new Error("Bitte META_SYSTEM_USER_ACCESS_TOKEN oder META_PAGE_ACCESS_TOKEN, META_PAGE_ID und META_GRAPH_VERSION konfigurieren.");
  }

  const baseUrl = `https://graph.facebook.com/${version}`;
  const token = pageToken?.trim() || await getPageToken(baseUrl, pageId, systemToken.trim());
  const page = await graphRequest(`${baseUrl}/me?fields=id,name`, token);
  if (page.id !== pageId || page.name !== "Sonnenkalender") {
    throw new Error("Der Token gehört nicht zur angegebenen Seite „Sonnenkalender“.");
  }
  if (action === "pruefen") {
    console.log(`Seitenzugriff geprüft: ${page.name} (${page.id}).`);
    return;
  }

  if (action === "schluessel-pruefen") {
    const tokens = [["Seitenschlüssel", token]];
    if (systemToken?.trim() && systemToken.trim() !== token) {
      tokens.push(["Systemnutzerschlüssel", systemToken.trim()]);
    }
    await checkTokenExpiry(baseUrl, process.env.META_APP_ACCESS_TOKEN, tokens);
    return;
  }
  if (action === "tagesbeitrag-pruefen") {
    const existing = await findDailyPost(baseUrl, pageId, token, input);
    console.log(existing ? `Tagesbeitrag vorhanden: ${existing.id}` : "Kein Tagesbeitrag gefunden.");
    if (process.env.GITHUB_OUTPUT) {
      await appendFile(process.env.GITHUB_OUTPUT, `vorhanden=${Boolean(existing)}\n`);
    }
    return;
  }

  const message = (await readFile(input, "utf8")).trim();
  if (!message) throw new Error("Die Textdatei enthält keinen Beitrag.");
  const iso = message.match(/tageszeitraum\.html\?date=(\d{4}-\d{2}-\d{2})\b/)?.[1];
  if (photo && !iso) throw new Error("Dem Bildbeitrag fehlt der datierte Itschana-Tageslink.");
  if (iso) {
    const existing = await findDailyPost(baseUrl, pageId, token, iso);
    if (existing) {
      console.log(`Tagesbeitrag bereits vorhanden: ${existing.id}`);
      return;
    }
  }
  const body = photo ? new FormData() : new URLSearchParams({ message });
  if (photo) {
    body.set("caption", message);
    body.set("published", "true");
    body.set("source", new Blob([await readFile(photo)], { type: "image/jpeg" }), "tagesbild.jpg");
  }
  let post;
  try {
    post = await graphRequest(`${baseUrl}/${pageId}/${photo ? "photos" : "feed"}`, token, body);
  } catch (error) {
    if (error.message.startsWith("Meta hat die Anfrage abgelehnt")) throw error;
    throw new Error("Veröffentlichung unklar. Vor einem erneuten Versuch die Facebook-Seite prüfen.");
  }
  const postId = post.post_id || post.id;
  if (!/^\d+_\d+$/.test(postId || "") && !(photo && /^\d+$/.test(postId || ""))) {
    throw new Error("Meta hat keine erwartete Beitrags-ID geliefert. Vor einem erneuten Versuch die Facebook-Seite prüfen.");
  }
  const link = postId.includes("_") ? postId.split("_")[1] : `photo/?fbid=${postId}`;
  console.log(`Veröffentlicht: https://www.facebook.com/${link}`);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof TypeError ? "Die Verbindung zu Meta ist fehlgeschlagen." : error.message);
    process.exitCode = 1;
  });
}

module.exports = { ItschanaCalendar, currentItschanaDate, draft, main };
