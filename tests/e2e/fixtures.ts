import { test as base, chromium, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startServer, type MockServer } from './server';

const BRAVE =
  process.env.IAW_BRAVE_PATH ??
  [
    join(process.env.LOCALAPPDATA ?? '', 'BraveSoftware/Brave-Browser/Application/brave.exe'),
    'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
    '/usr/bin/brave-browser',
    '/usr/bin/brave',
    '/snap/bin/brave',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  ].find((p) => existsSync(p)) ??
  'brave';

export interface Fixtures {
  /**
   * Grants the optional "debugger" permission up front. A permission prompt
   * cannot be answered from a test, so the extension is loaded from a copy of
   * dist/ whose manifest lists it as a required permission.
   */
  grantDebugger: boolean;
  /** The browser's UI language. English by default, so IAW's "automatic" language is English whatever the machine's locale. */
  uiLanguage: string;
  server: MockServer;
  context: BrowserContext;
  sw: Worker;
  extensionId: string;
}

export const test = base.extend<Fixtures>({
  grantDebugger: [false, { option: true }],
  uiLanguage: ['en-US', { option: true }],
  server: async ({}, use) => {
    const server = await startServer();
    await use(server);
    await server.close();
  },
  context: async ({ grantDebugger, uiLanguage }, use) => {
    let dist = resolve(import.meta.dirname, '../../dist');
    if (grantDebugger) {
      const copy = mkdtempSync(join(tmpdir(), 'iaw-dist-'));
      cpSync(dist, copy, { recursive: true });
      const manifest = JSON.parse(readFileSync(join(copy, 'manifest.json'), 'utf8')) as { permissions: string[]; optional_permissions?: string[] };
      manifest.permissions.push('debugger');
      manifest.optional_permissions = manifest.optional_permissions?.filter((p) => p !== 'debugger');
      writeFileSync(join(copy, 'manifest.json'), JSON.stringify(manifest));
      dist = copy;
    }
    const userDataDir = mkdtempSync(join(tmpdir(), 'iaw-e2e-'));
    const brave = process.env.IAW_BROWSER === 'brave';
    const context = await chromium.launchPersistentContext(userDataDir, {
      ...(brave ? { executablePath: BRAVE } : { channel: 'chromium' }),
      headless: process.env.HEADED ? false : true,
      viewport: { width: 1280, height: 800 },
      locale: uiLanguage,
      // On Linux the browser takes its UI language from the environment and ignores --lang.
      env: { ...(process.env as Record<string, string>), LANGUAGE: uiLanguage.replace('-', '_') },
      args: [
        `--lang=${uiLanguage}`,
        `--disable-extensions-except=${dist}`,
        `--load-extension=${dist}`,
        '--disable-features=DisableLoadExtensionCommandLineSwitch',
        ...(brave ? ['--headless=new'] : []),
      ],
    });
    await use(context);
    await context.close();
    try {
      rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      /* Windows may keep files locked briefly */
    }
  },
  sw: async ({ context }, use) => {
    let [sw] = context.serviceWorkers();
    sw ??= await context.waitForEvent('serviceworker', { timeout: 15_000 });
    await use(sw);
  },
  extensionId: async ({ sw }, use) => {
    await use(new URL(sw.url()).host);
  },
});

export const expect = test.expect;

/** Configures the mock OpenAI-compatible provider and safety defaults. */
export async function configure(sw: Worker, server: MockServer, overrides: Record<string, unknown> = {}) {
  await sw.evaluate(
    async ({ baseUrl, overrides }) => {
      await chrome.storage.local.set({
        settings: {
          providers: [
            {
              id: 'mock',
              kind: 'openai-compatible',
              name: 'Mock',
              baseUrl,
              defaultModel: 'mock-agent',
              params: {},
              overrides: { streaming: 'auto', toolCalling: 'on', vision: 'off' },
              headers: {},
              hasApiKey: false,
            },
          ],
          activeProviderId: 'mock',
          cursor: { anchor: 'cursor', highlightTarget: true, showAgentCursor: false },
          ...overrides,
        },
      });
    },
    { baseUrl: `${server.url}/v1`, overrides },
  );
}

/** Runs a page tool through the real content script, exactly as the agent does. */
export async function tool(sw: Worker, page: Page, name: string, args: Record<string, unknown> = {}, preflight = false) {
  const url = page.url();
  return sw.evaluate(
    async ({ url, name, args, preflight }) => {
      const [tab] = await chrome.tabs.query({ url });
      if (!tab?.id) throw new Error(`tab not found for ${url}`);
      return chrome.tabs.sendMessage(tab.id, { type: 'iaw.tool', name, args, preflight }, { frameId: 0 });
    },
    { url, name, args, preflight },
  ) as Promise<{ ok: boolean; result?: { ok: boolean; output: string; summary: string }; preflight?: Record<string, unknown>; error?: string }>;
}

export function refIn(snapshot: string, role: string, name: string): string {
  const m = new RegExp(`\\[((?:t\\d+\\.)?(?:f\\d+\\.)?e\\d+)\\] ${role} "${name}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} "${name}" in:\n${snapshot}`);
  return m[1]!;
}

export async function tabIdOf(sw: Worker, page: Page): Promise<number> {
  return sw.evaluate(async (url) => (await chrome.tabs.query({ url }))[0]!.id!, page.url());
}
