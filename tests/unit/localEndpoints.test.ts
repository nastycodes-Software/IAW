import { describe, expect, it } from 'vitest';
import { isLocalNetworkHost, localEndpointHosts } from '../../src/shared/localEndpoints';

describe('local endpoint hosts', () => {
  it.each([
    'localhost', '127.0.0.1', '::1', '[::1]', 'ollama.localhost',
    '192.168.178.20', '10.0.0.5', '172.16.0.1', '172.31.255.255', '169.254.1.1', '100.64.0.1',
    'desktop-pc', 'gaming-pc.local', 'nas.lan', 'pc.fritz.box', 'box.home.arpa', 'fd12:3456::1', 'fe80::1',
  ])('treats %s as local', (h) => expect(isLocalNetworkHost(h)).toBe(true));

  it.each(['api.openai.com', '8.8.8.8', '172.32.0.1', '192.169.0.1', '2001:db8::1', 'example.com'])('treats %s as public', (h) =>
    expect(isLocalNetworkHost(h)).toBe(false),
  );

  it('selects local providers plus Ollama/LM Studio anywhere, never public APIs', () => {
    const hosts = localEndpointHosts(
      [
        { kind: 'ollama', baseUrl: 'http://192.168.178.20:11434' },
        { kind: 'ollama', baseUrl: 'https://ollama.example.net' },
        { kind: 'openai-compatible', baseUrl: 'http://gpu-box.lan:8000/v1' },
        { kind: 'openai', baseUrl: '' },
        { kind: 'lmstudio', baseUrl: '' },
        { kind: 'custom', baseUrl: 'not a url' },
      ],
      (kind) => (kind === 'openai' ? 'https://api.openai.com/v1' : 'http://localhost:1234/v1'),
    );
    expect(hosts).toEqual(['192.168.178.20', 'gpu-box.lan', 'localhost', 'ollama.example.net']);
  });
});
