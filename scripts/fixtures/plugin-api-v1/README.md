# Plugins that keep working

These plugins use all of the plugin API, v1. A test checks their types, and `electron/e2e/plugin-api-v1.spec.ts` runs them.
They stand for the plugins people have written.

**From HackDesk 2.0.0 on, don't change them.** When one fails, HackDesk broke a promise: fix HackDesk. Before 2.0.0, a name
may still change, here too.

What a later version adds gets a plugin of its own here, with that version in its `plugin.json`, such as `"api": "1.1"`, and
"Since 1.1" in `docs/plugin-api.md`. A test says so when no plugin uses something.
