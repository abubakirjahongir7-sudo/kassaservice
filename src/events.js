// Real vaqt hodisalari: oshxona ekrani va kassa shu orqali yangilanadi.
// subscribe(fn) — fn(type, data) har bir hodisada chaqiriladi; qaytgan funksiya obunani bekor qiladi.
export class EventBus {
  #listeners = new Set();

  subscribe(fn) {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  emit(type, data) {
    for (const fn of this.#listeners) {
      try { fn(type, data); } catch { /* bitta ekran uzilsa, boshqalariga ta'sir qilmasin */ }
    }
  }
}

// Express javobini Server-Sent Events oqimiga aylantirish.
export function sseStream(bus, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  res.write('retry: 2000\n\n');
  const off = bus.subscribe((type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`));
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  res.on('close', () => {
    clearInterval(ping);
    off();
  });
}
