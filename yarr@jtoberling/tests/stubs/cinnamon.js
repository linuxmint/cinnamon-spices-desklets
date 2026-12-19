// Cinnamon runtime stubs for headless testing (Node).
// Desklet modules expect GJS-style globals: imports.gi.*, imports.mainloop
// and global.log. We provide Node-backed implementations so pure-logic and
// database modules can be exercised outside a Cinnamon session.
//
// Fidelity note: this is NOT the Cinnamon SpiderMonkey runtime. It covers
// logic-level behaviour (logging policy, SQL flow, error paths); UI/widget
// modules remain untestable headless.

const fs = require('fs');
const path = require('path');

function installStubs() {
    const logs = [];
    const stats = { writes: 0 };

    global.imports = {
        gi: {
            GLib: {
                get_home_dir: () => os_homedir(),
                file_test: (p, f) => (f === 1 /* FileTest.EXISTS */ ? fs.existsSync(p) : false),
                FileTest: { EXISTS: 1 },
                PRIORITY_DEFAULT: 0,
                PRIORITY_LOW: 100,
                timeout_add: (_prio, ms, cb) => setTimeout(() => { cb(); }, ms),
                timeout_add_seconds: (_prio, s, cb) => setTimeout(() => { cb(); }, s * 1000),
                source_remove: (id) => clearTimeout(id),
                file_get_contents: (p) => [true, new Uint8Array(fs.readFileSync(p))],
                // Real OS write: throws on read-only dirs / full disks, like GLib
                file_set_contents: (p, data) => {
                    stats.writes++;
                    fs.writeFileSync(p, Buffer.from(data));
                    return true;
                },
            },
            Gio: {
                File: {
                    new_for_path: (p) => ({
                        query_exists: () => fs.existsSync(p),
                        make_directory_with_parents: () => fs.mkdirSync(p, { recursive: true }),
                    }),
                },
            },
            Soup: {},
            Secret: {}, // libsecret bindings; only touched at runtime, not load time
        },
        mainloop: {
            timeout_add: (ms, fn) => setTimeout(fn, ms),
            timeout_add_seconds: (s, fn) => setTimeout(fn, s * 1000),
            remove_timeout: (id) => clearTimeout(id),
        },
        byteArray: { toByteArray: (b) => b },
    };

    global.log = (m) => logs.push(String(m));

    return {
        logs,
        stats,
        errorLines: () => logs.filter(l => l.startsWith('[Yarr Error]')),
        reset: () => { logs.length = 0; },
    };
}

function os_homedir() {
    return process.env.HOME || '/tmp';
}

module.exports = { installStubs };
