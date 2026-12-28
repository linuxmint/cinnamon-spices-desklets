# Configure widget for Claude Usage: one row per account (icon and Delete), and a button that copies
# the Claude Code settings entry for another account. Claude Code's settings are never edited from here.
import gettext
import json
import os
import re

from gi.repository import Gdk, Gio, GLib, Gtk
from xapp.SettingsWidgets import SettingsWidget

UUID = "claude-usage@Anegm-exe"
DEFAULT_ICON = "default.svg"
ACCOUNT_NAME = re.compile(r"^[A-Za-z0-9_-][A-Za-z0-9._-]*$")     # same names as the desklet accepts
BUTTON_CSS = b"button { background-image: none; background-color: #d97757; color: #ffffff; }"

gettext.bindtextdomain(UUID, os.path.join(GLib.get_home_dir(), ".local/share/locale"))


def _(text):
    return gettext.dgettext(UUID, text)


class AccountManager(SettingsWidget):
    def __init__(self, info, key, settings):
        SettingsWidget.__init__(self)
        self.set_orientation(Gtk.Orientation.VERTICAL)
        self.set_spacing(8)
        self.settings = settings
        self.icons = info["options"]        # {label: file}
        self.state_dir = os.path.join(GLib.get_user_state_dir(), UUID)

        self.rows = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6)

        self.copy_button = Gtk.Button(label=_("Copy setup"))
        css = Gtk.CssProvider()
        css.load_from_data(BUTTON_CSS)
        self.copy_button.get_style_context().add_provider(css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
        self.copy_button.connect("clicked", self.on_copy)
        self.copy_note = Gtk.Label(xalign=0, wrap=True, max_width_chars=50)
        self.copy_note.set_no_show_all(True)

        divider = Gtk.Separator(margin_top=6, margin_bottom=6)

        for widget in (self.rows, divider, self.copy_button, self.copy_note):
            self.pack_start(widget, False, False, 0)

        # The desklet adds a row when a new account connects
        settings.listen("account-icons", lambda *args: self.rebuild())
        self.saving = False
        self.generation = 0
        self.connect("map", self.style_headers)
        self.shown = None
        self.rebuild()

        # An account file can come or go without any setting changing, so watch the folder too
        self.monitor = Gio.File.new_for_path(self.state_dir).monitor_directory(Gio.FileMonitorFlags.NONE, None)
        self.monitor.connect("changed", self.on_folder_changed)

    # Cinnamon draws section titles bold and small. They are restyled here, not with markup in the
    # schema, so that translators only see the words.
    def style_headers(self, *args):
        def walk(widget):
            if isinstance(widget, Gtk.Label):
                text = widget.get_label()
                if text.startswith("<b>") and text.endswith("</b>"):
                    widget.set_markup('<span size="x-large">%s</span>' % text[3:-4])
            elif isinstance(widget, Gtk.Container):
                for child in widget.get_children():
                    walk(child)
        walk(self.get_toplevel())

    # Chosen icons as {account: file}
    def chosen(self):
        return {row["account"]: row["icon"] for row in self.settings.get_value("account-icons") or []}

    # Passes the names of the accounts that have saved data to done()
    def list_accounts(self, done):
        names = set()

        def on_files(enumerator, result):
            try:
                infos = enumerator.next_files_finish(result)
            except GLib.Error:
                infos = []
            if not infos:
                enumerator.close_async(GLib.PRIORITY_DEFAULT, None, None)
                done(names)
                return
            files = [info.get_name() for info in infos]
            names.update(f[:-5] for f in files if f.endswith(".json") and ACCOUNT_NAME.match(f[:-5]))
            enumerator.next_files_async(50, GLib.PRIORITY_DEFAULT, None, on_files)

        def on_open(folder, result):
            try:
                enumerator = folder.enumerate_children_finish(result)
            except GLib.Error:    # no folder yet
                done(names)
                return
            enumerator.next_files_async(50, GLib.PRIORITY_DEFAULT, None, on_files)

        Gio.File.new_for_path(self.state_dir).enumerate_children_async(
            "standard::name", Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, None, on_open)

    def save(self, chosen):
        self.saving = True
        self.settings.set_value("account-icons",
                                [{"account": name, "icon": chosen[name]} for name in sorted(chosen)])
        self.saving = False

    def rebuild(self):
        if self.saving:
            return
        self.generation += 1
        generation = self.generation

        def done(saved):
            if generation == self.generation:    # a newer rebuild replaces an older one
                self.draw(saved)
        self.list_accounts(done)

    def on_folder_changed(self, *args):
        def done(saved):
            if saved != self.shown:    # not on every update, which would close an open icon menu
                self.draw(saved)
        self.list_accounts(done)

    def draw(self, saved):
        self.shown = saved
        for child in self.rows.get_children():
            child.destroy()
        chosen = self.chosen()
        for name in sorted(saved):
            row = Gtk.Box(spacing=8)
            combo = Gtk.ComboBoxText()
            for label, file_name in self.icons.items():
                combo.append(file_name, label)
            combo.set_active_id(chosen.get(name, DEFAULT_ICON))
            combo.connect("changed", self.on_icon, name)
            delete = Gtk.Button(label=_("Delete"))
            delete.connect("clicked", self.on_delete, name)
            row.pack_start(Gtk.Label(label=name, xalign=0), True, True, 0)
            row.pack_start(combo, False, False, 0)
            row.pack_start(delete, False, False, 0)
            self.rows.pack_start(row, False, False, 0)
        if not self.rows.get_children():
            self.rows.pack_start(Gtk.Label(label=_("No accounts yet"), xalign=0, margin_top=8), False, False, 0)
        self.rows.show_all()

    def on_icon(self, combo, name):
        chosen = self.chosen()
        chosen[name] = combo.get_active_id()
        self.save(chosen)

    def message(self, kind, buttons, text, detail):
        parent = self.get_toplevel()
        dialog = Gtk.MessageDialog(transient_for=parent if parent.is_toplevel() else None,
                                   modal=True, message_type=kind, buttons=buttons, text=text)
        dialog.format_secondary_text(detail)
        return dialog

    def on_delete(self, button, name):
        dialog = self.message(Gtk.MessageType.QUESTION, Gtk.ButtonsType.NONE,
                              _("Delete the account “%s”?") % name,
                              _("Its saved usage data is removed. If Claude Code still has its statusLine "
                                "entry, the account comes back the next time it runs."))
        dialog.add_button(_("Cancel"), Gtk.ResponseType.CANCEL)
        dialog.add_button(_("Delete"), Gtk.ResponseType.ACCEPT) \
              .get_style_context().add_class("destructive-action")
        dialog.set_default_response(Gtk.ResponseType.CANCEL)
        response = dialog.run()
        dialog.destroy()
        if response != Gtk.ResponseType.ACCEPT or not ACCOUNT_NAME.match(name):
            return
        Gio.File.new_for_path(os.path.join(self.state_dir, name + ".json")).delete_async(
            GLib.PRIORITY_DEFAULT, None, self.on_deleted, name)

    def on_deleted(self, file, result, name):
        try:
            file.delete_finish(result)
        except GLib.Error as error:
            # Not found: only the icon choice was left
            if not error.matches(Gio.io_error_quark(), Gio.IOErrorEnum.NOT_FOUND):
                dialog = self.message(Gtk.MessageType.ERROR, Gtk.ButtonsType.CLOSE,
                                      _("Could not delete the account"), error.message)
                dialog.run()
                dialog.destroy()
                return
        chosen = self.chosen()
        chosen.pop(name, None)
        self.save(chosen)
        self.rebuild()

    # "personal", or the first of account2, account3... that no account uses
    def free_name(self, saved):
        used = saved
        name, number = "personal", 2
        while name in used:
            name, number = "account%d" % number, number + 1
        return name

    def on_copy(self, button):
        self.list_accounts(self.copy_entry)

    def copy_entry(self, saved):
        name = self.free_name(saved)
        script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bridge.py")
        entry = json.dumps({"statusLine": {
            "type": "command",
            "command": "python3 %s --account %s" % (GLib.shell_quote(script), name)
        }}, indent=2, ensure_ascii=False)
        clipboard = Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD)
        clipboard.set_text(entry, -1)
        clipboard.store()
        self.copy_note.set_text(_("Copied ✓ Entry for “%s”. Paste it into that account's Claude Code settings.") % name)
        self.copy_note.show()
