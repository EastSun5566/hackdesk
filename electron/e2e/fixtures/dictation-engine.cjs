// Stands in for the dictation engine, which needs an 850 MB model. It writes "Hello world." once it has
// heard sound, and "Second line." when the recording ends.
const main = process.parentPort;
let text = '';

function hear(session, segment) {
  text += segment;
  main.postMessage({ type: 'event', session, event: { type: 'final', text: segment } });
}

main.on('message', ({ data }) => {
  switch (data.type) {
    case 'check':
      main.postMessage({ type: 'checked', error: null });
      break;
    case 'start':
      text = '';
      break;
    case 'audio':
      if (!text && data.samples.some(sample => Math.abs(sample) > 0.01)) hear(data.session, 'Hello world.');
      break;
    case 'stop':
      hear(data.session, ' Second line.');
      main.postMessage({ type: 'done', session: data.session, text });
      break;
  }
});
