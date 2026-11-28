import { SimulationHost } from './host';
import type { WorkerResponse } from './protocol';

const FRAME_DELAY_MS = 16;
const host = new SimulationHost((message: WorkerResponse) =>
  self.postMessage(message),
);

self.addEventListener('message', (event: MessageEvent<unknown>) => {
  void host.handle(event.data, performance.now());
});

function frame(): void {
  host.frame(performance.now());
  setTimeout(frame, FRAME_DELAY_MS);
}

setTimeout(frame, FRAME_DELAY_MS);
