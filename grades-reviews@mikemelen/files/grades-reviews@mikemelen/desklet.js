// Grades.com Reviews desklet: star rating, review count, reviews that need a
// reply and the latest reviews for your businesses on Grades.com.
// Read-only. The API key stays in this desklet's settings and is never logged.

const Desklet = imports.ui.desklet;
const Settings = imports.ui.settings;
const Extension = imports.ui.extension;
const St = imports.gi.St;
const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
const Pango = imports.gi.Pango;
const Gettext = imports.gettext;

const UUID = "grades-reviews@mikemelen";

Gettext.bindtextdomain(UUID, GLib.get_user_data_dir() + "/locale");

function _(text) {
    return Gettext.dgettext(UUID, text);
}

function loadGrades() {
    if (Extension.getCurrentExtension) {
        return Extension.getCurrentExtension().imports.grades;
    }
    // Cinnamon before 6.8 has no getCurrentExtension().
    return require("./grades");
}

function openUri(uri) {
    Gio.AppInfo.launch_default_for_uri(uri, global.create_app_launch_context());
}

class GradesDesklet extends Desklet.Desklet {
    constructor(metadata, deskletId) {
        super(metadata, deskletId);
        this.grades = loadGrades();
        this.timerId = 0;
        this.queuedId = 0;
        this.transport = null;
        this.generation = 0;

        this.settings = new Settings.DeskletSettings(this, UUID, deskletId);
        this.settings.bind("api-key", "apiKey", () => this.queueRefresh());
        this.settings.bind("business", "business", () => this.queueRefresh());
        this.settings.bind("review-count", "reviewCount", () => this.queueRefresh());
        this.settings.bind("refresh-minutes", "refreshMinutes", () => this.startTimer());
        this.settings.bind("width", "deskletWidth", () => this.applyWidth());

        this.setHeader(_("Grades.com Reviews"));
        this._menu.addAction(_("Refresh now"), () => this.refresh());
        this._menu.addAction(_("Open Grades.com"), () => openUri(this.grades.DASHBOARD_URL));

        this.buildUi();
        this.applyWidth();
        this.showMessage(_("Loading reviews..."));
        this.refresh();
        this.startTimer();
    }

    buildUi() {
        this.box = new St.BoxLayout({ vertical: true, style_class: "grades-desklet" });
        this.nameLabel = new St.Label({ style_class: "grades-name" });
        this.ratingLabel = new St.Label({ style_class: "grades-rating" });
        this.replyLabel = new St.Label({ style_class: "grades-reply" });
        this.messageLabel = new St.Label({ style_class: "grades-message" });
        this.wrap(this.messageLabel);
        this.reviewBox = new St.BoxLayout({ vertical: true, style_class: "grades-reviews" });

        let openButton = new St.Button({ label: _("Open Grades.com"), style_class: "grades-open" });
        openButton.connect("clicked", () => openUri(this.grades.DASHBOARD_URL));
        this.keyButton = new St.Button({ label: _("Create an API key"), style_class: "grades-open" });
        this.keyButton.connect("clicked", () => this.openKeyPage());
        this.updatedLabel = new St.Label({ style_class: "grades-updated" });

        let footer = new St.BoxLayout({ style_class: "grades-footer" });
        footer.add_actor(openButton);
        footer.add_actor(this.keyButton);
        footer.add_actor(this.updatedLabel);

        [this.nameLabel, this.ratingLabel, this.replyLabel, this.messageLabel, this.reviewBox, footer]
            .forEach(actor => this.box.add_actor(actor));
        this.setContent(this.box);
    }

    wrap(label) {
        label.clutter_text.line_wrap = true;
        label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    }

    applyWidth() {
        this.box.set_style("width: " + Math.max(200, Math.min(800, this.deskletWidth || 320)) + "px;");
    }

    openKeyPage() {
        openUri(this.grades.KEY_URL);
    }

    startTimer() {
        if (this.timerId) {
            GLib.source_remove(this.timerId);
        }
        let minutes = Math.max(5, Math.min(240, this.refreshMinutes || 15));
        this.timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, minutes * 60, () => {
            this.refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    // Settings change on every keystroke in an entry: wait a moment first.
    queueRefresh() {
        if (this.queuedId) {
            GLib.source_remove(this.queuedId);
        }
        this.queuedId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
            this.queuedId = 0;
            this.refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    refresh() {
        if (this.transport) {
            this.transport.close();
        }
        let generation = ++this.generation;
        this.transport = this.grades.soupTransport("cinnamon-grades-reviews-desklet/" + (this.metadata.version || "1.0.0"));
        this.grades.fetchSummary(this.transport, {
            apiKey: this.apiKey,
            business: this.business,
            reviewCount: this.reviewCount,
        }, summary => {
            if (generation === this.generation) {
                this.render(summary);
            }
        });
    }

    showMessage(text) {
        this.nameLabel.set_text(_("Grades.com Reviews"));
        this.ratingLabel.hide();
        this.replyLabel.hide();
        this.reviewBox.destroy_all_children();
        this.messageLabel.set_text(text);
        this.messageLabel.show();
    }

    render(summary) {
        this.keyButton.visible = summary.state === "setup" || summary.state === "error";
        this.updatedLabel.set_text(_("Updated %s").format(new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })));
        if (summary.state !== "ok") {
            this.showMessage(summary.message);
            return;
        }
        let g = this.grades;
        this.nameLabel.set_text(summary.name);
        this.ratingLabel.set_text(_("%s %s from %s reviews").format(
            g.starString(summary.rating), g.formatRating(summary.rating), g.formatCount(summary.total)));
        this.ratingLabel.show();
        if (summary.unanswered > 0) {
            this.replyLabel.set_text(summary.unanswered === 1
                ? _("1 review needs a reply")
                : _("%s reviews need a reply").format(g.formatCount(summary.unanswered)));
            this.replyLabel.add_style_class_name("grades-reply-open");
        } else {
            this.replyLabel.set_text(_("No reviews need a reply"));
            this.replyLabel.remove_style_class_name("grades-reply-open");
        }
        this.replyLabel.show();

        if (summary.errors.length) {
            this.messageLabel.set_text(summary.errors.join("\n"));
            this.messageLabel.show();
        } else {
            this.messageLabel.hide();
        }

        this.reviewBox.destroy_all_children();
        summary.reviews.forEach(review => this.reviewBox.add_actor(this.reviewActor(review)));
    }

    reviewActor(review) {
        let box = new St.BoxLayout({ vertical: true, style_class: "grades-review" });
        let head = review.lead + "  " + review.author;
        if (review.site) {
            head += " \u00b7 " + review.site;
        }
        if (review.when) {
            head += " \u00b7 " + review.when;
        }
        let headLabel = new St.Label({ text: head, style_class: "grades-review-head" });
        box.add_actor(headLabel);
        if (review.needsReply) {
            box.add_actor(new St.Label({ text: _("Needs a reply"), style_class: "grades-review-flag" }));
        }
        if (review.text) {
            let text = new St.Label({ text: review.text, style_class: "grades-review-text" });
            this.wrap(text);
            box.add_actor(text);
        }
        let button = new St.Button({ child: box, style_class: "grades-review-button" });
        button.connect("clicked", () => openUri(review.link));
        return button;
    }

    on_desklet_removed() {
        if (this.queuedId) {
            GLib.source_remove(this.queuedId);
            this.queuedId = 0;
        }
        if (this.timerId) {
            GLib.source_remove(this.timerId);
            this.timerId = 0;
        }
        this.generation++;
        if (this.transport) {
            this.transport.close();
            this.transport = null;
        }
        this.settings.finalize();
    }
}

function main(metadata, deskletId) {
    return new GradesDesklet(metadata, deskletId);
}
