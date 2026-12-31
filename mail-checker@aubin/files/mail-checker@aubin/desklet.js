const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
const St = imports.gi.St;
const Clutter = imports.gi.Clutter;
const Mainloop = imports.mainloop;

const Gettext = imports.gettext;
const Desklet = imports.ui.desklet;
const Main = imports.ui.main;
const Settings = imports.ui.settings;
const Tooltips = imports.ui.tooltips;

const UUID = "mail-checker@aubin";

const DEFAULT_IMAP_PORT = 993;
const MAX_SUBJECT_LENGTH = 80;
const IMAP_TIMEOUT_SECONDS = 15;
const HEX_COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

Gettext.bindtextdomain(UUID, GLib.build_filenamev([GLib.get_user_data_dir(), "locale"]));

/**
 * Translation support.
 * @param {string} str
 * @returns {string}
 */
function _(str) {
   return Gettext.dgettext(UUID, str);
}

function pad2(n) {
   return String(Math.trunc(Math.abs(n))).padStart(2, "0");
}

function truncateText(text, maxLen) {
   if (text.length <= maxLen) {
      return text;
   }
   return `${text.slice(0, maxLen - 1)}…`;
}

function escapeMarkup(text) {
   return GLib.markup_escape_text(String(text || ""), -1);
}

function quoteImapString(str) {
   const escaped = String(str).replaceAll("\\", "\\\\").replaceAll('"', '\\"');
   return `"${escaped}"`;
}

function extractEmailDomain(email) {
   const atIdx = String(email || "").lastIndexOf("@");
   if (atIdx <= 0) {
      return "";
   }
   return email
      .slice(atIdx + 1)
      .trim()
      .toLowerCase();
}

function sanitizeHexColor(raw) {
   const value = String(raw || "").trim();
   return HEX_COLOR_PATTERN.test(value) ? value : "";
}

function parseProviderEntry(id, raw) {
   if (!raw || typeof raw !== "object") {
      return null;
   }
   const key = String(id || "")
      .trim()
      .toLowerCase();
   if (key === "") {
      return null;
   }
   const domains = Array.isArray(raw.domains)
      ? raw.domains
           .map((d) =>
              String(d || "")
                 .trim()
                 .toLowerCase(),
           )
           .filter((d) => d !== "")
      : [];
   const parsedPort = Number(raw.port);
   const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : DEFAULT_IMAP_PORT;
   return {
      id: key,
      label: String(raw.label || "").trim() || key,
      domains,
      host: String(raw.host || "").trim(),
      port,
      color: sanitizeHexColor(raw.color),
      stripPasswordSpaces: Boolean(raw.stripPasswordSpaces),
   };
}

function mergeProvidersObject(targetMap, rawObj) {
   if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) {
      return targetMap;
   }
   for (const [id, rawEntry] of Object.entries(rawObj)) {
      const entry = parseProviderEntry(id, rawEntry);
      if (entry) {
         targetMap.set(entry.id, entry);
      }
   }
   return targetMap;
}

function findProvider(providersMap, rawProvider, email) {
   const key = String(rawProvider || "")
      .trim()
      .toLowerCase();
   if (key !== "" && providersMap.has(key)) {
      return providersMap.get(key);
   }
   const domain = extractEmailDomain(email);
   if (domain === "") {
      return null;
   }
   for (const provider of providersMap.values()) {
      if (provider.domains.includes(domain)) {
         return provider;
      }
   }
   return null;
}

function normalizeAccount(raw, index, providersMap) {
   if (!raw || raw.enabled === false) {
      return null;
   }
   const email = String(raw.email || "").trim();
   if (email === "") {
      return null;
   }
   const preset = findProvider(providersMap, raw.provider, email);
   const host = String(raw.host || "").trim() || (preset ? preset.host : "");
   const parsedPort = Number(raw.port);
   const fallbackPort = preset ? preset.port : DEFAULT_IMAP_PORT;
   const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : fallbackPort;
   const folder = String(raw.folder || "").trim() || "INBOX";
   const label = String(raw.label || "").trim() || (preset ? preset.label : email);
   const color = sanitizeHexColor(raw.color) || (preset ? preset.color : "");
   const stripPasswordSpaces = preset ? preset.stripPasswordSpaces : false;

   return {
      key: `${index}:${email}:${folder}`,
      label,
      provider: preset ? preset.id : "custom",
      email,
      password: String(raw.password || ""),
      host,
      port,
      folder,
      color,
      stripPasswordSpaces,
   };
}

function resolveFile(raw) {
   const trimmed = (raw || "").trim();
   if (trimmed === "") {
      return null;
   }
   if (trimmed.startsWith("file://")) {
      return Gio.File.new_for_uri(trimmed);
   }
   return Gio.File.parse_name(trimmed);
}

function loadFileTextAsync(file) {
   return new Promise((resolve, reject) => {
      file.load_contents_async(null, (source, result) => {
         try {
            const [ok, bytes] = source.load_contents_finish(result);
            if (!ok || !bytes) {
               resolve("");
               return;
            }
            resolve(new TextDecoder("utf-8").decode(bytes));
         } catch (err) {
            reject(err);
         }
      });
   });
}

function isIgnorableFileError(err) {
   if (!err || typeof err.matches !== "function") {
      return false;
   }
   return err.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND) || err.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.IS_DIRECTORY);
}

async function loadProvidersFileAsync(file, targetMap) {
   if (!file) {
      return;
   }
   try {
      const content = await loadFileTextAsync(file);
      if (content.trim() !== "") {
         mergeProvidersObject(targetMap, JSON.parse(content));
      }
   } catch (err) {
      if (!isIgnorableFileError(err)) {
         global.logError(`[${UUID}] Failed to load providers file: ${err}`);
      }
   }
}

function parseSrvRecords(records) {
   if (!Array.isArray(records) || records.length === 0) {
      return null;
   }
   const candidates = [];
   for (const variant of records) {
      const [priority, weight, port, rawTarget] = variant.deepUnpack();
      const target = String(rawTarget || "").replace(/\.$/, "");
      if (target !== "" && port > 0) {
         candidates.push({ priority, weight, host: target, port });
      }
   }
   if (candidates.length === 0) {
      return null;
   }
   candidates.sort((a, b) => a.priority - b.priority || b.weight - a.weight);
   return { host: candidates[0].host, port: candidates[0].port };
}

function lookupImapsSrvAsync(domain) {
   return new Promise((resolve) => {
      const resolver = Gio.Resolver.get_default();
      resolver.lookup_records_async(`_imaps._tcp.${domain}`, Gio.ResolverRecordType.SRV, null, (source, res) => {
         try {
            const records = source.lookup_records_finish(res);
            resolve(parseSrvRecords(records));
         } catch (err) {
            global.logWarning(`[${UUID}] IMAP SRV lookup failed for ${domain}: ${err.message || err}`);
            resolve(null);
         }
      });
   });
}

function stripQuotes(raw) {
   const trimmed = (raw || "").trim();
   if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
      return trimmed.slice(1, -1);
   }
   return trimmed;
}

function parseEnvPasswords(content) {
   const map = new Map();
   for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line === "" || line.startsWith("#")) {
         continue;
      }
      const idx = line.indexOf("=");
      if (idx <= 0) {
         continue;
      }
      const key = line.slice(0, idx).trim();
      const value = stripQuotes(line.slice(idx + 1));
      if (key !== "" && value !== "") {
         map.set(key.toLowerCase(), value);
      }
   }
   return map;
}

function trimUnderscores(str) {
   let start = 0;
   let end = str.length;
   while (start < end && str[start] === "_") {
      start += 1;
   }
   while (end > start && str[end - 1] === "_") {
      end -= 1;
   }
   return str.slice(start, end);
}

function lookupEnvPassword(envMap, account) {
   if (!envMap || envMap.size === 0) {
      return "";
   }
   const emailKey = account.email.toLowerCase();
   if (envMap.has(emailKey)) {
      return envMap.get(emailKey);
   }
   const labelSlug = trimUnderscores(account.label.toUpperCase().replaceAll(/[^A-Z0-9]+/g, "_"));
   const labelKey = `mail_password_${labelSlug.toLowerCase()}`;
   if (labelSlug !== "" && envMap.has(labelKey)) {
      return envMap.get(labelKey);
   }
   const providerKey = `mail_password_${account.provider.toLowerCase()}`;
   return envMap.get(providerKey) || "";
}

function parseCredentialsContent(content) {
   const trimmed = (content || "").trim();
   if (trimmed === "") {
      return { accounts: [], providers: null, envMap: new Map() };
   }
   if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      const parsed = JSON.parse(trimmed);
      let accounts = [];
      let providers = null;
      if (Array.isArray(parsed)) {
         accounts = parsed;
      } else if (parsed && typeof parsed === "object") {
         accounts = Array.isArray(parsed.accounts) ? parsed.accounts : [];
         providers = parsed.providers && typeof parsed.providers === "object" ? parsed.providers : null;
      }
      return { accounts, providers, envMap: new Map() };
   }
   return { accounts: [], providers: null, envMap: parseEnvPasswords(trimmed) };
}

function decodeQuotedPrintableBytes(text) {
   const bytes = [];
   let i = 0;
   while (i < text.length) {
      const ch = text[i];
      if (ch === "_") {
         bytes.push(0x20);
         i += 1;
      } else if (ch === "=" && i + 2 < text.length) {
         const hex = text.slice(i + 1, i + 3);
         const val = Number.parseInt(hex, 16);
         if (Number.isNaN(val)) {
            bytes.push(ch.charCodeAt(0));
            i += 1;
         } else {
            bytes.push(val);
            i += 3;
         }
      } else {
         bytes.push(ch.charCodeAt(0) & 0xff);
         i += 1;
      }
   }
   return Uint8Array.from(bytes);
}

function decodeBytesWithCharset(bytes, charset) {
   try {
      const [converted] = GLib.convert(bytes, "UTF-8", charset.toUpperCase());
      return new TextDecoder("utf-8").decode(converted);
   } catch {
      return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
   }
}

function decodeRfc2047Word(match, charset, encoding, encodedText) {
   try {
      const enc = encoding.toUpperCase();
      const bytes = enc === "B" ? GLib.base64_decode(encodedText) : decodeQuotedPrintableBytes(encodedText);
      return decodeBytesWithCharset(bytes, charset);
   } catch {
      return match;
   }
}

function decodeMimeHeader(raw) {
   if (!raw) {
      return "";
   }
   const unfolded = raw.replaceAll(/\r?\n[ \t]+/g, " ").trim();
   const adjacentPattern = /(=\?[^?]+\?[BbQq]\?[^?]*\?=)[ \t]+(?==\?[^?]+\?[BbQq]\?[^?]*\?=)/g;
   const joined = unfolded.replaceAll(adjacentPattern, "$1");
   const wordPattern = /=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g;
   return joined.replaceAll(wordPattern, decodeRfc2047Word).replaceAll(/\s+/g, " ").trim();
}

function extractSubjectFromHeaderBlock(headerBlock) {
   const unfolded = String(headerBlock || "").replaceAll(/\r?\n[ \t]+/g, " ");
   for (const line of unfolded.split(/\r?\n/)) {
      if (line.toLowerCase().startsWith("subject:")) {
         const decoded = decodeMimeHeader(line.slice(8));
         return decoded !== "" ? decoded : _("(No subject)");
      }
   }
   return _("(No subject)");
}

function concatUint8Arrays(chunks, totalLength) {
   const merged = new Uint8Array(totalLength);
   let offset = 0;
   for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
   }
   return merged;
}

class ImapClient {
   constructor() {
      this.connection = null;
      this.input = null;
      this.output = null;
      this.tagCounter = 0;
   }

   connect(host, port) {
      return new Promise((resolve, reject) => {
         const client = new Gio.SocketClient({ tls: true, timeout: IMAP_TIMEOUT_SECONDS });
         client.connect_to_host_async(host, port, null, (source, res) => {
            try {
               this.connection = source.connect_to_host_finish(res);
               this.input = new Gio.DataInputStream({
                  base_stream: this.connection.get_input_stream(),
                  newline_type: Gio.DataStreamNewlineType.CR_LF,
               });
               this.output = this.connection.get_output_stream();
               resolve();
            } catch (err) {
               reject(err);
            }
         });
      });
   }

   readLine() {
      return new Promise((resolve, reject) => {
         this.input.read_line_async(GLib.PRIORITY_DEFAULT, null, (stream, res) => {
            try {
               const [lineBytes] = stream.read_line_finish(res);
               if (lineBytes === null) {
                  reject(new Error("IMAP connection closed unexpectedly"));
                  return;
               }
               resolve(new TextDecoder("utf-8", { fatal: false }).decode(lineBytes));
            } catch (err) {
               reject(err);
            }
         });
      });
   }

   readChunk(size) {
      return new Promise((resolve, reject) => {
         this.input.read_bytes_async(size, GLib.PRIORITY_DEFAULT, null, (stream, res) => {
            try {
               const gbytes = stream.read_bytes_finish(res);
               const data = gbytes ? gbytes.get_data() : null;
               if (!data || data.length === 0) {
                  reject(new Error("IMAP connection closed during literal read"));
                  return;
               }
               resolve(data);
            } catch (err) {
               reject(err);
            }
         });
      });
   }

   async readExactBytes(length) {
      const chunks = [];
      let remaining = length;
      while (remaining > 0) {
         const chunk = await this.readChunk(remaining);
         chunks.push(chunk);
         remaining -= chunk.length;
      }
      return concatUint8Arrays(chunks, length);
   }

   writeLine(line) {
      return new Promise((resolve, reject) => {
         const bytes = new TextEncoder().encode(`${line}\r\n`);
         this.output.write_all_async(bytes, GLib.PRIORITY_DEFAULT, null, (stream, res) => {
            try {
               stream.write_all_finish(res);
               resolve();
            } catch (err) {
               reject(err);
            }
         });
      });
   }

   parseTaggedLine(line, tag) {
      const rest = line.slice(tag.length + 1);
      const spaceIdx = rest.indexOf(" ");
      const status = (spaceIdx === -1 ? rest : rest.slice(0, spaceIdx)).toUpperCase();
      const text = spaceIdx === -1 ? "" : rest.slice(spaceIdx + 1);
      if (status !== "OK") {
         throw new Error(`IMAP ${status}: ${text}`);
      }
      return { status, text };
   }

   async readLiteralIfPresent(line, literals) {
      const literalMatch = /\{(\d+)\}$/.exec(line);
      if (!literalMatch) {
         return;
      }
      const literalLen = Number.parseInt(literalMatch[1], 10);
      if (literalLen > 0) {
         const rawBytes = await this.readExactBytes(literalLen);
         literals.push(new TextDecoder("utf-8", { fatal: false }).decode(rawBytes));
      } else {
         literals.push("");
      }
      await this.readLine();
   }

   async sendCommand(command) {
      this.tagCounter += 1;
      const tag = `A${String(this.tagCounter).padStart(3, "0")}`;
      await this.writeLine(`${tag} ${command}`);

      const untaggedLines = [];
      const literals = [];

      while (true) {
         const line = await this.readLine();
         if (line.startsWith(`${tag} `)) {
            const { status, text } = this.parseTaggedLine(line, tag);
            return { status, text, untaggedLines, literals };
         }
         untaggedLines.push(line);
         await this.readLiteralIfPresent(line, literals);
      }
   }

   close() {
      if (!this.connection) {
         return;
      }
      const conn = this.connection;
      this.connection = null;
      this.input = null;
      this.output = null;
      conn.close_async(GLib.PRIORITY_DEFAULT, null, (source, res) => {
         try {
            source.close_finish(res);
         } catch {
            // Ignore close errors
         }
      });
   }
}

function parseSearchUids(untaggedLines) {
   const uids = [];
   for (const line of untaggedLines) {
      if (line.startsWith("* SEARCH")) {
         const parts = line.slice(8).trim().split(/\s+/);
         for (const token of parts) {
            if (/^\d+$/.test(token)) {
               uids.push(token);
            }
         }
      }
   }
   return uids;
}

async function fetchAccountUnread(account, maxSubjects) {
   const client = new ImapClient();
   try {
      await client.connect(account.host, account.port);
      const greeting = await client.readLine();
      if (!greeting.startsWith("* OK")) {
         throw new Error(`Unexpected IMAP greeting: ${greeting}`);
      }
      const password = account.stripPasswordSpaces ? account.password.replaceAll(/\s+/g, "") : account.password;
      await client.sendCommand(`LOGIN ${quoteImapString(account.email)} ${quoteImapString(password)}`);
      await client.sendCommand(`EXAMINE ${quoteImapString(account.folder)}`);

      const searchRes = await client.sendCommand("UID SEARCH UNSEEN");
      const uids = parseSearchUids(searchRes.untaggedLines);
      const count = uids.length;

      let subjects = [];
      if (count > 0) {
         const recentUids = uids.slice(-maxSubjects);
         const fetchRes = await client.sendCommand(`UID FETCH ${recentUids.join(",")} (BODY.PEEK[HEADER.FIELDS (SUBJECT)])`);
         subjects = fetchRes.literals.map(extractSubjectFromHeaderBlock).reverse();
      }

      try {
         await client.sendCommand("LOGOUT");
      } catch {
         // Best-effort logout
      }
      return { count, subjects };
   } finally {
      client.close();
   }
}

function clampTooltipPosition(cursorPos, size, minBound, maxBound, offset) {
   const maxStart = maxBound - size;
   let pos = cursorPos + offset;
   if (pos > maxStart) {
      pos = cursorPos - size - offset;
   }
   return Math.round(Math.max(minBound, Math.min(pos, maxStart)));
}

function createClampedTooltip(actor, markup) {
   const tooltip = new Tooltips.Tooltip(actor, "");
   tooltip.set_markup(markup);
   tooltip.show = () => {
      if (tooltip._tooltip.get_text() === "" || !tooltip.mousePosition) {
         return;
      }
      const monitor = Main.layoutManager.findMonitorForActor(tooltip.item);
      if (!monitor) {
         return;
      }
      const [, tooltipWidth] = tooltip._tooltip.get_preferred_width(-1);
      const [, tooltipHeight] = tooltip._tooltip.get_preferred_height(-1);
      const cursorSize = tooltip.desktop_settings.get_int("cursor-size");
      const margin = 8;

      const left = clampTooltipPosition(
         tooltip.mousePosition[0],
         tooltipWidth,
         monitor.x + margin,
         monitor.x + monitor.width - margin,
         Math.round(cursorSize / 2),
      );
      const top = clampTooltipPosition(
         tooltip.mousePosition[1],
         tooltipHeight,
         monitor.y + margin,
         monitor.y + monitor.height - margin,
         Math.round(cursorSize / 1.5),
      );

      tooltip._tooltip.set_position(left, top);
      tooltip._tooltip.show();
      tooltip._tooltip.raise_top();
      tooltip.visible = true;
   };
   return tooltip;
}

class MailCheckerDesklet extends Desklet.Desklet {
   constructor(metadata, desklet_id) {
      super(metadata, desklet_id);
      this.resolvedAccounts = [];
      this.accountStates = new Map();
      this.srvCache = new Map();
      this.tooltips = [];
      this.updatedTime = null;
      this.loading = true;
      this.fetching = false;
      this.removed = false;
      this.timeout = 0;

      this.setHeader(_("Mail Checker"));
      this._menu.addAction(_("Refresh now"), () => {
         this.srvCache.clear();
         this.scheduleRefresh(true);
      });
      this._menu.addAction(_("Open mail client"), () => this.openMailClient());

      this.settings = new Settings.DeskletSettings(this, this.metadata["uuid"], desklet_id);
      this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL, "accounts", "accounts", () => this.scheduleRefresh(true));
      this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL, "credentials-file", "credentials_file", () =>
         this.scheduleRefresh(true),
      );
      this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL, "hide-decorations", "hide_decorations", () =>
         this.onDisplaySettingChanged(),
      );
      this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL, "refresh-interval", "refresh_interval", () =>
         this.scheduleNextTick(),
      );
      this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL, "max-subjects", "max_subjects", () =>
         this.scheduleRefresh(true),
      );
      this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL, "mail-client-command", "mail_client_command", () => {});

      this.toggleDecoration();
      this.render();
      this.scheduleRefresh(true);
   }

   toggleDecoration() {
      this.metadata["prevent-decorations"] = Boolean(this.hide_decorations);
      this._updateDecoration();
   }

   onDisplaySettingChanged() {
      this.toggleDecoration();
      this.render();
   }

   launchSubprocess(argv) {
      try {
         const proc = new Gio.Subprocess({
            argv,
            flags: Gio.SubprocessFlags.NONE,
         });
         proc.init(null);
      } catch (err) {
         global.logError(`[${UUID}] Failed to launch ${argv.join(" ")}: ${err}`);
      }
   }

   openMailClient() {
      const customCmd = String(this.mail_client_command || "").trim();
      if (customCmd !== "") {
         try {
            const [ok, argv] = GLib.shell_parse_argv(customCmd);
            if (ok && argv.length > 0) {
               this.launchSubprocess(argv);
               return;
            }
         } catch (err) {
            global.logError(`[${UUID}] Invalid mail client command "${customCmd}": ${err}`);
         }
      }

      try {
         const appInfo = Gio.AppInfo.get_default_for_uri_scheme("mailto");
         if (appInfo) {
            appInfo.launch([], null);
            return;
         }
      } catch (err) {
         global.logError(`[${UUID}] Failed to launch default mail client via Gio.AppInfo: ${err}`);
      }

      this.launchSubprocess(["xdg-open", "mailto:"]);
   }

   async loadProvidersCatalog(inlineProviders) {
      const providersMap = new Map();
      const builtinPath = GLib.build_filenamev([this.metadata.path, "providers.json"]);
      await loadProvidersFileAsync(Gio.File.new_for_path(builtinPath), providersMap);

      const userPath = GLib.build_filenamev([GLib.get_user_config_dir(), "mail-checker", "providers.json"]);
      await loadProvidersFileAsync(Gio.File.new_for_path(userPath), providersMap);

      if (inlineProviders) {
         mergeProvidersObject(providersMap, inlineProviders);
      }
      return providersMap;
   }

   async loadCredentialsFileData() {
      const empty = { accounts: [], providers: null, envMap: new Map() };
      const file = resolveFile(this.credentials_file);
      if (!file) {
         return empty;
      }
      const filePath = file.get_path() || file.get_uri();
      try {
         const content = await loadFileTextAsync(file);
         const fileData = parseCredentialsContent(content);
         if (fileData.accounts.length === 0 && fileData.envMap.size === 0) {
            global.logWarning(`[${UUID}] No accounts or passwords found in credentials file: ${filePath}`);
         }
         return fileData;
      } catch (err) {
         if (isIgnorableFileError(err)) {
            global.logWarning(`[${UUID}] Credentials file not found or invalid (${filePath}): ${err.message || err}`);
         } else {
            global.logError(`[${UUID}] Failed to read credentials file (${filePath}): ${err}`);
         }
         return empty;
      }
   }

   async loadAccountsConfig() {
      const fileData = await this.loadCredentialsFileData();
      const providersMap = await this.loadProvidersCatalog(fileData.providers);
      const uiAccounts = Array.isArray(this.accounts) ? this.accounts : [];
      const rawList = uiAccounts.length > 0 ? uiAccounts : fileData.accounts;
      const normalized = [];

      for (let i = 0; i < rawList.length; i += 1) {
         const acc = normalizeAccount(rawList[i], i, providersMap);
         if (!acc) {
            continue;
         }
         if (acc.password === "") {
            acc.password = lookupEnvPassword(fileData.envMap, acc);
         }
         normalized.push(acc);
      }
      if (normalized.length === 0) {
         global.logWarning(`[${UUID}] No enabled mail accounts configured`);
      }
      return normalized;
   }

   async resolveAccountEndpoint(account) {
      if (account.host !== "") {
         return account;
      }
      const domain = extractEmailDomain(account.email);
      if (domain === "") {
         return account;
      }
      if (!this.srvCache.has(domain)) {
         const discovered = await lookupImapsSrvAsync(domain);
         this.srvCache.set(domain, discovered);
      }
      const srv = this.srvCache.get(domain);
      if (!srv) {
         return account;
      }
      return { ...account, host: srv.host, port: srv.port };
   }

   async checkSingleAccount(account, maxSubjects) {
      const resolved = await this.resolveAccountEndpoint(account);
      if (resolved.host === "") {
         global.logWarning(`[${UUID}] Missing IMAP host for ${resolved.email}`);
         return { count: null, subjects: [], error: _("Missing IMAP host") };
      }
      if (resolved.password === "") {
         global.logWarning(`[${UUID}] Missing password for ${resolved.email}`);
         return { count: null, subjects: [], error: _("Missing password") };
      }
      try {
         const result = await fetchAccountUnread(resolved, maxSubjects);
         return { count: result.count, subjects: result.subjects, error: null };
      } catch (err) {
         global.logError(`[${UUID}] IMAP check failed for ${resolved.email}: ${err}`);
         return { count: null, subjects: [], error: String(err.message || err) };
      }
   }

   async refreshData() {
      if (this.fetching || this.removed) {
         return;
      }
      this.fetching = true;
      try {
         this.resolvedAccounts = await this.loadAccountsConfig();
         const maxSubjects = Math.max(1, Number(this.max_subjects) || 10);
         const checks = this.resolvedAccounts.map(async (account) => {
            const state = await this.checkSingleAccount(account, maxSubjects);
            return [account.key, state];
         });
         const results = await Promise.all(checks);
         this.accountStates = new Map(results);
         const now = new Date();
         this.updatedTime = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
      } catch (err) {
         global.logError(`[${UUID}] Refresh failed: ${err}`);
      } finally {
         this.loading = false;
         this.fetching = false;
         if (!this.removed) {
            this.render();
            this.scheduleNextTick();
         }
      }
   }

   badgeInfo(account, state) {
      if (!state && this.loading) {
         return { text: "…", styleClass: "mail-badge-pending", inlineStyle: "", hasUnread: false };
      }
      if (!state || state.error) {
         return { text: "!", styleClass: "mail-badge-error", inlineStyle: "", hasUnread: false };
      }
      if (state.count === 0) {
         return { text: "0", styleClass: "mail-badge-zero", inlineStyle: "", hasUnread: false };
      }
      const inlineStyle = account.color !== "" ? `background-color: ${account.color};` : "";
      return { text: String(state.count), styleClass: "mail-badge-unread", inlineStyle, hasUnread: true };
   }

   buildTooltipMarkup(account, state) {
      const header = `<b>${escapeMarkup(account.label)}</b> (${escapeMarkup(account.email)})`;
      if (!state) {
         return `${header}\n${escapeMarkup(_("Loading…"))}`;
      }
      if (state.error) {
         return `${header}\n${escapeMarkup(_("Error"))}: ${escapeMarkup(state.error)}`;
      }
      if (state.count === 0) {
         return `${header}\n${escapeMarkup(_("No unread messages"))}`;
      }
      const lines = [header];
      for (const subject of state.subjects) {
         lines.push(`• ${escapeMarkup(truncateText(subject, MAX_SUBJECT_LENGTH))}`);
      }
      const remaining = state.count - state.subjects.length;
      if (remaining > 0) {
         lines.push(`<i>… +${remaining} ${escapeMarkup(_("more"))}</i>`);
      }
      return lines.join("\n");
   }

   destroyTooltips() {
      for (const tooltip of this.tooltips) {
         tooltip.destroy();
      }
      this.tooltips = [];
   }

   createAccountRow(account) {
      const state = this.accountStates.get(account.key) || null;
      const badge = this.badgeInfo(account, state);
      const row = new St.BoxLayout({
         vertical: false,
         reactive: true,
         style_class: "mail-row",
      });
      const labelClass = badge.hasUnread ? "mail-account-label-unread" : "mail-account-label";

      row.add_actor(
         new St.Label({
            text: account.label,
            style_class: labelClass,
            y_align: Clutter.ActorAlign.CENTER,
         }),
      );
      const badgeLabel = new St.Label({
         text: badge.text,
         style_class: `mail-badge ${badge.styleClass}`,
         y_align: Clutter.ActorAlign.CENTER,
      });
      if (badge.inlineStyle !== "") {
         badgeLabel.set_style(badge.inlineStyle);
      }
      row.add_actor(badgeLabel);

      const tooltip = createClampedTooltip(row, this.buildTooltipMarkup(account, state));
      this.tooltips.push(tooltip);

      return row;
   }

   render() {
      this.destroyTooltips();

      const container = new St.BoxLayout({
         vertical: false,
         reactive: true,
         style_class: "mail-container",
      });
      container.connect("button-press-event", (_actor, event) => {
         if (event.get_button() === 1 && event.get_click_count() === 2) {
            this.openMailClient();
            return Clutter.EVENT_STOP;
         }
         return Clutter.EVENT_PROPAGATE;
      });

      container.add_actor(
         new St.Bin({
            style_class: "mail-icon",
            y_align: Clutter.ActorAlign.CENTER,
         }),
      );

      const rows = new St.BoxLayout({ vertical: true, style_class: "mail-rows" });

      if (this.resolvedAccounts.length === 0) {
         const emptyRow = new St.BoxLayout({ vertical: false, style_class: "mail-row" });
         emptyRow.add_actor(
            new St.Label({
               text: _("Mail"),
               style_class: "mail-account-label",
               y_align: Clutter.ActorAlign.CENTER,
            }),
         );
         emptyRow.add_actor(
            new St.Label({
               text: this.loading ? "…" : "—",
               style_class: this.loading ? "mail-badge mail-badge-pending" : "mail-badge mail-badge-zero",
               y_align: Clutter.ActorAlign.CENTER,
            }),
         );
         rows.add_actor(emptyRow);
         if (!this.loading) {
            rows.add_actor(new St.Label({ text: _("No accounts configured"), style_class: "mail-footer" }));
         }
      } else {
         for (const account of this.resolvedAccounts) {
            rows.add_actor(this.createAccountRow(account));
         }
         if (this.updatedTime) {
            rows.add_actor(new St.Label({ text: `IMAP · ${this.updatedTime}`, style_class: "mail-footer" }));
         }
      }

      container.add_actor(rows);
      this.setContent(container);
   }

   clearTimer() {
      if (this.timeout) {
         Mainloop.source_remove(this.timeout);
         this.timeout = 0;
      }
   }

   scheduleRefresh(immediate) {
      this.clearTimer();
      if (immediate) {
         void this.refreshData();
      } else {
         this.scheduleNextTick();
      }
   }

   scheduleNextTick() {
      this.clearTimer();
      if (this.removed) {
         return;
      }
      const minutes = Math.max(1, Number(this.refresh_interval) || 5);
      this.timeout = Mainloop.timeout_add_seconds(minutes * 60, () => {
         this.timeout = 0;
         void this.refreshData();
         return GLib.SOURCE_REMOVE;
      });
   }

   on_desklet_removed() {
      this.removed = true;
      this.clearTimer();
      this.destroyTooltips();
   }
}

function main(metadata, deskletId) {
   return new MailCheckerDesklet(metadata, deskletId);
}
