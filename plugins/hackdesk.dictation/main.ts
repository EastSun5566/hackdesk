import { join } from 'node:path';

import { definePlugin } from '@hackdesk/plugin/main/proposed';

import type { DictationService } from './dictation';
import { createEngineService, locateEngine } from './engine-service';
import { createHelperService, locateSpeechHelper } from './helper-service';
import { createSpeechModel } from './speech-model';

const LOCALE = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,4}$/;

function readLocale(args: unknown) {
  const { locale } = (args ?? {}) as { locale?: unknown };
  if (typeof locale !== 'string' || !LOCALE.test(locale)) throw new Error('locale must be a language tag, such as zh-TW.');
  return locale;
}

function readId(args: unknown) {
  const { id } = (args ?? {}) as { id?: unknown };
  if (typeof id !== 'string' || !id) throw new Error('id must be text.');
  return id;
}

export default definePlugin((hd) => {
  const { app, fetch, log, microphone, processes } = hd.proposed;
  const engine = locateEngine(app);
  const service: DictationService = engine
    ? createEngineService({
      isIncluded: engine.isIncluded,
      start: () => processes.start(engine.script, { name: 'HackDesk Dictation', env: engine.env }),
      model: createSpeechModel({ folder: join(app.userDataFolder, 'speech-models'), override: engine.modelPath, fetch }),
      record: microphone.record,
      getPreferredLanguages: app.getPreferredLanguages,
      log,
    })
    : createHelperService(() => locateSpeechHelper(app));

  hd.commands.handle('hackdesk.dictation.status', () => service.status());
  hd.commands.handle('hackdesk.dictation.install', (args, { signal, progress }) => service.install(readLocale(args), signal, progress));
  hd.commands.handle('hackdesk.dictation.remove-model', () => service.removeModel?.());
  hd.commands.handle('hackdesk.dictation.record', (args, { signal, progress }) => {
    // Without one, the system's language.
    const locale = (args as { locale?: unknown } | null)?.locale === null ? null : readLocale(args);
    return service.start(readId(args), locale, signal, progress);
  });
  hd.commands.handle('hackdesk.dictation.stop', (args) => service.stop(readId(args)));
  hd.onStop(service.dispose);
});
