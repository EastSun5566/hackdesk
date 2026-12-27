import { join } from 'node:path';

import { definePlugin } from '@hackdesk/plugin/main/proposed';

import type { DictationService } from './dictation';
import { createEngineService, locateEngine } from './engine-service';
import { createHelperService, locateSpeechHelper } from './helper-service';
import { localeSchema, openDictationSettings, TURN_ON_FIRST } from './settings';
import { createSpeechModel } from './speech-model';

function readLocale(args: unknown) {
  const { locale } = (args ?? {}) as { locale?: unknown };
  const { data } = localeSchema.safeParse(locale);
  if (!data) throw new Error('locale must be a language tag, such as zh-TW.');
  return data;
}

function readId(args: unknown) {
  const { id } = (args ?? {}) as { id?: unknown };
  if (typeof id !== 'string' || !id) throw new Error('id must be text.');
  return id;
}

export default definePlugin((hd) => {
  const { app, fetch, log, microphone, processes } = hd.proposed;
  const settings = openDictationSettings(hd.storage);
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
    const id = readId(args);
    const { enabled, locale } = settings.get();
    if (!enabled) throw new Error(TURN_ON_FIRST);
    return service.start(id, locale, signal, progress);
  });
  hd.commands.handle('hackdesk.dictation.stop', (args) => service.stop(readId(args)));
  hd.onStop(service.dispose);
});
