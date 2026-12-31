const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
const St = imports.gi.St;
const Mainloop = imports.mainloop;

const Gettext = imports.gettext;
const Desklet = imports.ui.desklet;
const Settings = imports.ui.settings;

const UUID = "lm-sensors@aubin";

Gettext.bindtextdomain(UUID, GLib.build_filenamev([GLib.get_user_data_dir(), "locale"]));

/**
 * Translation support.
 * @param {string} str
 * @returns {string}
 */
function _(str) {
   return Gettext.dgettext(UUID, str);
}

class HwTempDesklet extends Desklet.Desklet {
   constructor(metadata, desklet_id) {
      super(metadata, desklet_id);
      this.timeout = 0;
      this.loggedMissingSensors = new Set();
      this.settings = new Settings.DeskletSettings(this, this.metadata["uuid"], desklet_id);
      this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL, "cpu", "cpu", () => this.on_setting_changed());
      this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL, "core-0", "core_0", () => this.on_setting_changed());
      this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL, "core-1", "core_1", () => this.on_setting_changed());
      this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL, "core-2", "core_2", () => this.on_setting_changed());
      this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL, "core-3", "core_3", () => this.on_setting_changed());
      this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL, "pch", "pch", () => this.on_setting_changed());
      this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL, "wifi", "wifi", () => this.on_setting_changed());
      this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL, "gpu", "gpu", () => this.on_setting_changed());
      this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL, "refresh-interval", "refresh_interval", () =>
         this.on_setting_changed(),
      );
      this.toggle_decoration();
      this.main();
   }

   spawnJsonCommand(command, arg, success, failure) {
      try {
         const proc = new Gio.Subprocess({
            argv: [command, arg],
            flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
         });
         proc.init(null);
         proc.communicate_utf8_async(null, null, (source, result) => {
            try {
               const [ok, stdout, stderr] = source.communicate_utf8_finish(result);
               if (ok && source.get_successful()) {
                  success(JSON.parse(stdout));
               } else {
                  failure(stdout, stderr);
               }
            } catch (e) {
               global.logError(`[${UUID}] Failed to process ${command} ${arg} output: ${e}`);
            }
         });
      } catch (e) {
         global.logError(`[${UUID}] Failed to run ${command}: ${e}`);
      }
   }

   toggle_decoration() {
      this.metadata["prevent-decorations"] = this.hide_decorations;
      this._updateDecoration();
   }

   /**
    * Instantiates a horizontal St.BoxLayout and adds three labels to it.
    * @param {string} label
    * @param {number} value
    * @returns {St.BoxLayout}
    */
   createRow(label, value) {
      const row = new St.BoxLayout({ vertical: false });
      row.add_actor(new St.Label({ text: _(label), style_class: "label" }));
      row.add_actor(new St.Label({ text: value.toFixed(1), style_class: "value" }));
      row.add_actor(new St.Label({ text: " °C", style_class: "unit" }));
      return row;
   }

   /**
    * Update UI labels with the values returned by "sensors -j" command.
    * @param {St.BoxLayout} layout
    */
   update_ui_from_sensors(layout) {
      const sensors = [
         [this.cpu, "CPU", ["coretemp-isa-0000", "Package id 0", "temp1_input"]],
         [this.core_0, "Core 0", ["coretemp-isa-0000", "Core 0", "temp2_input"]],
         [this.core_1, "Core 1", ["coretemp-isa-0000", "Core 1", "temp3_input"]],
         [this.core_2, "Core 2", ["coretemp-isa-0000", "Core 2", "temp4_input"]],
         [this.core_3, "Core 3", ["coretemp-isa-0000", "Core 3", "temp5_input"]],
         [this.pch, "PCH", ["pch_skylake-virtual-0", "temp1", "temp1_input"]],
         [this.wifi, "WiFi", ["iwlwifi_1-virtual-0", "temp1", "temp1_input"]],
      ];
      this.spawnJsonCommand(
         "sensors",
         "-j",
         (data) => {
            for (const [enabled, label, keys] of sensors) {
               if (!enabled) {
                  continue;
               }
               const value = keys.reduce((acc, k) => (acc ? acc[k] : undefined), data);
               if (typeof value === "number") {
                  this.loggedMissingSensors.delete(label);
                  layout.add_actor(this.createRow(label, value));
               } else if (!this.loggedMissingSensors.has(label)) {
                  this.loggedMissingSensors.add(label);
                  global.logWarning(`[${UUID}] Sensor "${label}" not found in sensors -j output (${keys.join(" > ")})`);
               }
            }
         },
         (_out, err) => {
            layout.add_actor(new St.Label({ text: "sensors -j: " + err }));
            global.logError(`[${UUID}] sensors -j: ${err}`);
         },
      );
   }

   /**
    * Update UI labels with the values returned by "gpustat --json" command.
    * @param {St.BoxLayout} layout
    */
   update_ui_from_gpustat(layout) {
      this.spawnJsonCommand(
         "gpustat",
         "--json",
         (data) => {
            const gpu = data?.gpus?.[0]?.["temperature.gpu"];
            if (typeof gpu === "number") {
               this.loggedMissingSensors.delete("GPU");
               layout.add_actor(this.createRow("GPU", gpu));
            } else if (!this.loggedMissingSensors.has("GPU")) {
               this.loggedMissingSensors.add("GPU");
               global.logWarning(`[${UUID}] GPU temperature not found in gpustat --json output`);
            }
         },
         (out, err) => {
            const errAsTxt = `gpustat --json: err = '${err}'`;
            const outAsTxt = `gpustat --json: out = '${out}'`;
            layout.add_actor(new St.Label({ text: errAsTxt }));
            layout.add_actor(new St.Label({ text: outAsTxt }));
            global.logError(`[${UUID}] ${errAsTxt}`);
            global.logError(`[${UUID}] ${outAsTxt}`);
         },
      );
   }

   refresh() {
      const layout = new St.BoxLayout({ vertical: false });
      layout.add_actor(new St.Label({ style_class: "icon" }));
      const rows = new St.BoxLayout({ vertical: true });
      if (this.cpu || this.core_0 || this.core_1 || this.core_2 || this.core_3 || this.pch || this.wifi) {
         this.update_ui_from_sensors(rows);
      }
      if (this.gpu) {
         this.update_ui_from_gpustat(rows);
      }
      layout.add_actor(rows);
      this.setContent(layout);
   }

   clearTimer() {
      if (this.timeout) {
         Mainloop.source_remove(this.timeout);
         this.timeout = 0;
      }
   }

   main() {
      this.refresh();
      this.timeout = Mainloop.timeout_add_seconds(this.refresh_interval, () => {
         this.timeout = 0;
         this.main();
         return GLib.SOURCE_REMOVE;
      });
   }

   on_setting_changed() {
      this.loggedMissingSensors.clear();
      this.toggle_decoration();
      this.clearTimer();
      this.main();
   }

   on_desklet_removed() {
      this.clearTimer();
   }
}

function main(metadata, deskletId) {
   return new HwTempDesklet(metadata, deskletId);
}
