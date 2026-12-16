// Lightweight Universal SDK for calling Open Computer Use from any Node.js / JS / TS agent platform
export class OpenComputerUseClient {
  constructor({ baseUrl = 'http://127.0.0.1:18793' } = {}) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  async health() {
    const res = await fetch(`${this.baseUrl}/health`);
    return res.json();
  }

  async listTools() {
    const res = await fetch(`${this.baseUrl}/api/tools`);
    return res.json();
  }

  async call(tool, params = {}) {
    const res = await fetch(`${this.baseUrl}/api/tool`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool, params }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || `Tool '${tool}' failed`);
    return data.result;
  }
}
