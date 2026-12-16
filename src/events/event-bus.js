/**
 * Lightweight in-memory Server-Sent Events (SSE) broadcaster.
 */
export class EventBus {
  constructor() {
    /** @type {Set<import('node:http').ServerResponse>} */
    this.clients = new Set();
  }

  /**
   * Register an HTTP response as an SSE subscriber.
   *
   * @param {import('node:http').ServerResponse} res
   */
  subscribe(res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive'
    });
    res.write(': connected\n\n');
    this.clients.add(res);

    const cleanup = () => {
      this.clients.delete(res);
    };
    res.on('close', cleanup);
    res.on('error', cleanup);
  }

  /**
   * Broadcast an event to all connected SSE clients.
   *
   * @param {string} event
   * @param {unknown} data
   */
  publish(event, data) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of this.clients) {
      if (!client.writableEnded) {
        client.write(payload);
      }
    }
  }

  closeAll() {
    for (const client of this.clients) {
      if (!client.writableEnded) {
        client.end();
      }
    }
    this.clients.clear();
  }
}
