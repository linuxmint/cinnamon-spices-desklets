# Mail Checker (`mail-checker@aubin`)

## English

A lightweight Cinnamon desklet that monitors unread emails across **IMAP (IMAPS/TLS)** accounts directly using GIO sockets — with no external CLI dependencies.

- Displays each configured account with its unread message count badge.
- Hovering over an account shows a tooltip listing the subjects of unread messages (newest first, with RFC 2047 MIME decoding).
- Double-clicking the desklet launches the default mail client (e.g. **Thunderbird** via `Gio.AppInfo.get_default_for_uri_scheme("mailto")`, with `xdg-open mailto:` fallback or an optional custom command).

### Configuration

1. Right-click the desklet → **Configure…**.
2. Add your accounts in **Mail accounts** (leave **IMAP host** empty to auto-detect from the built-in `providers.json` catalog or via DNS SRV `_imaps._tcp.<domain>` per RFC 6186).
   - **Gmail**: enable 2-Step Verification and generate an **App Password** in your Google Account security settings (spaces are stripped automatically).
   - **Orange / Free**: ensure IMAP access is enabled in your webmail settings.
3. Alternatively, provide a **Credentials file**:
   - A `.json` file containing an array of account objects (`label`, `email`, `password`, optional `provider`, `host`, `port`, `folder`, `color`), or an object `{ "providers": { ... }, "accounts": [ ... ] }`, or
   - A `.env` file mapping `user@example.com=secret` or `MAIL_PASSWORD_<LABEL>=secret` for accounts declared in the desklet settings.

### Customizing or adding providers

Built-in presets live in `providers.json` (Gmail, Orange, Free, La Poste, SFR, Outlook, Yahoo, iCloud, GMX, Fastmail, Infomaniak). To add or override providers without modifying the desklet, either:

- create `~/.config/mail-checker/providers.json`, or
- add a `"providers"` object inside your credentials `.json` file.

---

## Français

Un desklet Cinnamon léger qui surveille les e-mails non lus sur vos comptes **IMAP (IMAPS/TLS)** directement via les sockets GIO, sans dépendance externe.

- Affiche chaque compte configuré avec un badge indiquant le nombre de mails non lus.
- Le survol d'un compte affiche une infobulle avec la liste des sujets des mails non lus (les plus récents en premier, avec décodage MIME RFC 2047).
- Le double-clic sur le desklet ouvre le client mail par défaut (par ex. **Thunderbird** via `Gio.AppInfo.get_default_for_uri_scheme("mailto")`, avec repli `xdg-open mailto:` ou commande personnalisée).

### Configuration

1. Clic droit sur le desklet → **Configurer…**.
2. Ajoutez vos comptes dans **Comptes mail** (laissez **Serveur IMAP** vide pour une détection automatique via le catalogue `providers.json` intégré ou via DNS SRV `_imaps._tcp.<domaine>`, RFC 6186).
   - **Gmail** : activez la validation en deux étapes et créez un **mot de passe d'application** dans les paramètres de sécurité Google (les espaces sont retirés automatiquement).
   - **Orange / Free** : vérifiez que l'accès IMAP est activé dans les paramètres du webmail.
3. En alternative, vous pouvez sélectionner un **Fichier d'identifiants** :
   - un fichier `.json` contenant un tableau d'objets compte (`label`, `email`, `password`, et optionnellement `provider`, `host`, `port`, `folder`, `color`), ou un objet `{ "providers": { ... }, "accounts": [ ... ] }`, ou
   - un fichier `.env` contenant `utilisateur@exemple.fr=motdepasse` ou `MAIL_PASSWORD_<LIBELLÉ>=motdepasse` pour les comptes déclarés dans les réglages du desklet.

### Ajouter ou surcharger des fournisseurs

Les préréglages intégrés sont définis dans `providers.json` (Gmail, Orange, Free, La Poste, SFR, Outlook, Yahoo, iCloud, GMX, Fastmail, Infomaniak). Pour ajouter ou surcharger un fournisseur sans modifier le desklet, vous pouvez au choix :

- créer `~/.config/mail-checker/providers.json`, ou
- ajouter une section `"providers"` dans votre fichier `.json` de comptes.
