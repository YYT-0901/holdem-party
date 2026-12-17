/**
 * Minimal stand-in for the `cloudflare:workers` module when running the room
 * Durable Object on plain Node.js (Docker / self-hosting).
 */
export class DurableObject<E = unknown> {
  protected ctx: any;
  protected env: E;
  constructor(ctx: any, env: E) {
    this.ctx = ctx;
    this.env = env;
  }
}
