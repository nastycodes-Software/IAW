import { useEffect, useState } from 'react';
import { createModelClient, PROVIDER_PRESETS, testConnection, type ConnectionTestResult } from '../providers/registry';
import type { CapabilityOverride, ProviderConfig, ProviderKind } from '../providers/types';
import { newId } from '../shared/ids';
import type { Settings } from '../shared/settings';
import { secrets } from '../platform/secrets';
import { tokensToday } from '../platform/usage';
import { updateSettings } from '../platform/settingsStore';
import { Badge, Button, Card, Field, IconButton, Input, Segmented, Select, Textarea, cx } from '../ui/components';
import { IconCheck, IconCpu, IconGlobe, IconLock, IconPlus, IconTrash, IconX } from '../ui/icons';
import { t, tn } from '../shared/i18n';

const KIND_ORDER: ProviderKind[] = ['anthropic', 'openai', 'ollama', 'lmstudio', 'openai-compatible', 'custom'];

function blankProvider(kind: ProviderKind): ProviderConfig {
  const p = PROVIDER_PRESETS[kind];
  return {
    id: newId('p_'),
    kind,
    name: t(p.label),
    baseUrl: p.defaultBaseUrl,
    apiFormat: kind === 'custom' ? 'openai' : undefined,
    chatPath: kind === 'custom' ? 'v1/chat/completions' : undefined,
    headers: {},
    defaultModel: p.suggestedModel,
    params: {},
    overrides: { streaming: 'auto', toolCalling: 'auto', vision: 'auto' },
    hasApiKey: false,
  };
}

function headersToText(h: Record<string, string> | undefined) {
  return Object.entries(h ?? {})
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}
function textToHeaders(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

const SECRET_HEADER = /^(authorization|x-api-key|api-key|cookie)$/i;

function ProviderEditor({ initial, isNew, onDone }: { initial: ProviderConfig; isNew: boolean; onDone: () => void }) {
  const [draft, setDraft] = useState(initial);
  const [usedToday, setUsedToday] = useState(0);
  useEffect(() => {
    void tokensToday(initial.id).then(setUsedToday, () => undefined);
  }, [initial.id]);
  const [apiKey, setApiKey] = useState('');
  const [headersText, setHeadersText] = useState(headersToText(initial.headers));
  const [models, setModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [test, setTest] = useState<ConnectionTestResult | null>(null);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const preset = PROVIDER_PRESETS[draft.kind];
  const set = (patch: Partial<ProviderConfig>) => setDraft((d) => ({ ...d, ...patch }));

  const effectiveKey = async () => apiKey.trim() || (draft.hasApiKey ? await secrets.get(draft.id) : undefined);
  const headerError = Object.keys(textToHeaders(headersText)).some((k) => SECRET_HEADER.test(k)) ? t('Put credentials in the API key field – headers are stored unencrypted with settings.') : null;

  const loadModels = async () => {
    setLoadingModels(true);
    setError(null);
    try {
      await chrome.runtime.sendMessage({ type: 'iaw.applyLocalEndpointRules' }).catch(() => undefined);
      const client = createModelClient({ ...draft, headers: textToHeaders(headersText) }, { apiKey: await effectiveKey() });
      const list = await client.listModels();
      setModels(list.map((m) => m.id));
      if (!draft.defaultModel && list[0]) set({ defaultModel: list[0].id });
      if (list.length === 0) setError(t('The server returned no models.'));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingModels(false);
    }
  };

  const runTest = async () => {
    setTesting(true);
    setTest(null);
    await save(false);
    await chrome.runtime.sendMessage({ type: 'iaw.applyLocalEndpointRules' }).catch(() => undefined);
    const result = await testConnection({ ...draft, headers: textToHeaders(headersText) }, { apiKey: await effectiveKey() });
    if (result.models?.length) setModels(result.models);
    setTest(result);
    setTesting(false);
  };

  const save = async (close = true) => {
    if (headerError) return setError(headerError);
    try {
      new URL(draft.baseUrl);
    } catch {
      return setError(t('Base URL must be an absolute URL, e.g. http://localhost:11434'));
    }
    if (apiKey.trim()) await secrets.set(draft.id, apiKey.trim());
    const hasApiKey = apiKey.trim() ? true : draft.hasApiKey;
    const final: ProviderConfig = { ...draft, name: draft.name.trim() || t(preset.label), headers: textToHeaders(headersText), hasApiKey };
    await updateSettings((s) => {
      const idx = s.providers.findIndex((p) => p.id === final.id);
      if (idx >= 0) s.providers[idx] = final;
      else s.providers.push(final);
      if (!s.activeProviderId) s.activeProviderId = final.id;
    });
    setDraft(final);
    setApiKey('');
    if (close) onDone();
  };

  const removeKey = async () => {
    await secrets.remove(draft.id);
    set({ hasApiKey: false });
    await updateSettings((s) => {
      const p = s.providers.find((x) => x.id === draft.id);
      if (p) p.hasApiKey = false;
    });
  };

  const override = (key: keyof ProviderConfig['overrides'], label: string, hint: string) => (
    <div className="flex items-center justify-between gap-4">
      <div>
        <div className="text-sm text-fg">{label}</div>
        <div className="text-xs text-subtle">
          {hint} {preset.defaults[key] ? t('Default: on') : t('Default: off')}
        </div>
      </div>
      <Segmented<CapabilityOverride>
        label={label}
        value={draft.overrides[key]}
        onChange={(v) => set({ overrides: { ...draft.overrides, [key]: v } })}
        options={[
          { value: 'auto', label: t('Auto') },
          { value: 'on', label: t('On') },
          { value: 'off', label: t('Off') },
        ]}
      />
    </div>
  );

  return (
    <Card className="animate-in p-5">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h3 className="iaw-heading text-lg">{isNew ? t('Add {provider}', { provider: t(preset.label) }) : t('Edit {provider}', { provider: initial.name })}</h3>
          <p className="text-xs text-subtle">{t(preset.description)}</p>
        </div>
        <IconButton label={t('Close editor')} onClick={onDone}>
          <IconX size={15} />
        </IconButton>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('Name')} htmlFor="pname">
          <Input id="pname" value={draft.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label={t('Base URL')} htmlFor="purl" hint={preset.local ? t('Runs on this machine – no data leaves your computer.') : undefined}>
          <Input id="purl" value={draft.baseUrl} spellCheck={false} onChange={(e) => set({ baseUrl: e.target.value })} placeholder={preset.defaultBaseUrl} />
        </Field>
        {draft.kind === 'custom' && (
          <>
            <Field label={t('Wire format')} htmlFor="pfmt">
              <Select id="pfmt" value={draft.apiFormat ?? 'openai'} onChange={(e) => set({ apiFormat: e.target.value as ProviderConfig['apiFormat'] })}>
                <option value="openai">OpenAI Chat Completions</option>
                <option value="anthropic">Anthropic Messages</option>
                <option value="ollama">Ollama /api/chat</option>
              </Select>
            </Field>
            <Field label={t('Chat path')} htmlFor="ppath" hint={t('Appended to the base URL.')}>
              <Input id="ppath" value={draft.chatPath ?? ''} spellCheck={false} onChange={(e) => set({ chatPath: e.target.value })} />
            </Field>
          </>
        )}
        <Field
          label={
            <span className="flex items-center gap-1.5">
              {t('API key')}{' '}
              {draft.hasApiKey && (
                <Badge tone="success">
                  <IconLock size={10} /> {t('stored')}
                </Badge>
              )}
              {!preset.requiresApiKey && <span className="text-xs font-normal text-subtle">{t('(optional)')}</span>}
            </span>
          }
          htmlFor="pkey"
          hint={t('Stored in the extension\'s private database. Never shared with websites.')}
        >
          <div className="flex gap-2">
            <Input id="pkey" type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={draft.hasApiKey ? t('•••••••• (unchanged)') : t('Paste key')} />
            {draft.hasApiKey && (
              <Button variant="outline" onClick={() => void removeKey()}>
                {t('Remove')}
              </Button>
            )}
          </div>
        </Field>
        <Field label={t('Model')} htmlFor="pmodel" hint={models.length ? tn(models.length, '{n} model available', '{n} models available') : preset.defaults.modelDiscovery ? t('Load the list from the server, or type a model id.') : t('Type the model id.')}>
          <div className="flex gap-2">
            <Input id="pmodel" list="pmodels" value={draft.defaultModel} spellCheck={false} onChange={(e) => set({ defaultModel: e.target.value })} placeholder={t('model id')} />
            <datalist id="pmodels">
              {models.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
            {preset.defaults.modelDiscovery && (
              <Button variant="outline" loading={loadingModels} onClick={() => void loadModels()}>
                {t('Load')}
              </Button>
            )}
          </div>
        </Field>
        <Field label={t('Temperature')} htmlFor="ptemp" hint={t('Empty = provider default.')}>
          <Input
            id="ptemp"
            type="number"
            min={0}
            max={2}
            step={0.1}
            value={draft.params.temperature ?? ''}
            onChange={(e) => set({ params: { ...draft.params, temperature: e.target.value === '' ? undefined : Number(e.target.value) } })}
          />
        </Field>
        <Field label={t('Max output tokens')} htmlFor="pmax" hint={t('Empty = default (4096 for Anthropic and Ollama).')}>
          <Input
            id="pmax"
            type="number"
            min={64}
            step={256}
            value={draft.params.maxTokens ?? ''}
            onChange={(e) => set({ params: { ...draft.params, maxTokens: e.target.value === '' ? undefined : Number(e.target.value) } })}
          />
        </Field>
        <Field
          label={t('Context window (tokens)')}
          htmlFor="pctx"
          hint={t('How much the model can read at once. Empty = 16384 for Ollama (sent as num_ctx), otherwise the server\'s own setting. Larger needs more (V)RAM; below 8192 the agent loses track of the task.')}
        >
          <Input
            id="pctx"
            type="number"
            min={2048}
            step={4096}
            value={draft.params.contextWindow ?? ''}
            onChange={(e) => set({ params: { ...draft.params, contextWindow: e.target.value === '' ? undefined : Number(e.target.value) } })}
          />
        </Field>
        <Field label={t('Token budget per task')} htmlFor="ptask" hint={t('Input + output tokens one task run may use (cached input included). IAW stops at the next model call once it is reached. Empty = no limit.')}>
          <Input
            id="ptask"
            type="number"
            min={1000}
            step={10000}
            value={draft.params.taskTokenBudget ?? ''}
            onChange={(e) => set({ params: { ...draft.params, taskTokenBudget: e.target.value === '' ? undefined : Number(e.target.value) } })}
          />
        </Field>
        <Field label={t('Daily token budget')} htmlFor="pday" hint={usedToday ? t('All tasks with this provider per day. Empty = no limit. Used today: {n}.', { n: usedToday }) : t('All tasks with this provider per day. Empty = no limit.')}>
          <Input
            id="pday"
            type="number"
            min={1000}
            step={100000}
            value={draft.params.dailyTokenBudget ?? ''}
            onChange={(e) => set({ params: { ...draft.params, dailyTokenBudget: e.target.value === '' ? undefined : Number(e.target.value) } })}
          />
        </Field>
      </div>

      <details className="mt-5 rounded-md border border-line px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium text-fg">{t('Advanced: capabilities & headers')}</summary>
        <div className="mt-4 space-y-4">
          {override('streaming', t('Streaming'), t('Stream tokens as they are generated.'))}
          {override('toolCalling', t('Native tool calling'), t('Off = IAW describes tools in the prompt (works with any model). Auto falls back if the server rejects tools.'))}
          {override('vision', t('Vision'), t('Allows screenshots to be sent to the model.'))}
          <Field label={t('Extra headers')} htmlFor="phead" hint={t('One per line, e.g. HTTP-Referer: https://example.com')}>
            <Textarea id="phead" rows={3} value={headersText} spellCheck={false} onChange={(e) => setHeadersText(e.target.value)} className="font-mono text-xs" />
          </Field>
        </div>
      </details>

      {(error || headerError) && <div className="mt-4 rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">{error ?? headerError}</div>}
      {test && (
        <div role="status" className={cx('mt-4 flex items-start gap-2 rounded-md px-3 py-2 text-sm', test.ok ? 'bg-success/10 text-success' : 'bg-danger/10 text-danger')}>
          {test.ok ? <IconCheck size={16} className="mt-0.5 shrink-0" /> : <IconX size={16} className="mt-0.5 shrink-0" />}
          <span className="break-words">
            {test.message} <span className="opacity-70">({t('{ms} ms', { ms: test.latencyMs })})</span>
          </span>
        </div>
      )}
      <div className="mt-5 flex items-center gap-2">
        <Button variant="primary" onClick={() => void save()}>
          {t('Save')}
        </Button>
        <Button variant="outline" loading={testing} onClick={() => void runTest()}>
          {t('Save & test connection')}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          {t('Cancel')}
        </Button>
      </div>
    </Card>
  );
}

export function ProvidersSection({ settings }: { settings: Settings }) {
  const [editing, setEditing] = useState<{ config: ProviderConfig; isNew: boolean } | null>(null);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (settings.providers.length === 0) setAdding(true);
  }, [settings.providers.length]);

  const remove = async (p: ProviderConfig) => {
    if (!confirm(t('Remove provider “{provider}” and its stored API key?', { provider: p.name }))) return;
    await secrets.remove(p.id);
    await updateSettings((s) => {
      s.providers = s.providers.filter((x) => x.id !== p.id);
      if (s.activeProviderId === p.id) s.activeProviderId = s.providers[0]?.id ?? null;
    });
  };

  return (
    <div className="space-y-4">
      {settings.providers.map((p) => {
        const preset = PROVIDER_PRESETS[p.kind];
        const active = p.id === settings.activeProviderId;
        return (
          <Card key={p.id} className={cx('flex items-center gap-4 p-4 transition-colors', active && 'border-accent/50')}>
            <button
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={t('Use {provider}', { provider: p.name })}
              onClick={() => void updateSettings((s) => void (s.activeProviderId = p.id))}
              className={cx('iaw-focus flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2', active ? 'border-accent' : 'border-line')}
            >
              {active && <span className="h-2 w-2 rounded-full bg-accent" />}
            </button>
            <div className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', preset.local ? 'bg-success/10 text-success' : 'bg-info/10 text-info')}>
              {preset.local ? <IconCpu size={18} /> : <IconGlobe size={18} />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate font-medium">{p.name}</span>
                <Badge>{t(preset.label)}</Badge>
                {active && <Badge tone="accent">{t('Active')}</Badge>}
              </div>
              <div className="truncate text-xs text-subtle">
                {p.defaultModel || <span className="text-warn">{t('No model selected')}</span>} · {p.baseUrl}
                {preset.requiresApiKey && !p.hasApiKey && <span className="text-warn"> · {t('API key missing')}</span>}
              </div>
            </div>
            <Button size="sm" variant="outline" onClick={() => setEditing({ config: p, isNew: false })}>
              {t('Edit')}
            </Button>
            <IconButton label={t('Remove {provider}', { provider: p.name })} onClick={() => void remove(p)}>
              <IconTrash size={15} />
            </IconButton>
          </Card>
        );
      })}

      {editing && <ProviderEditor key={editing.config.id} initial={editing.config} isNew={editing.isNew} onDone={() => setEditing(null)} />}

      {!editing &&
        (adding ? (
          <Card className="p-5">
            <h3 className="iaw-heading mb-1 text-lg">{t('Add a provider')}</h3>
            <p className="mb-4 text-sm text-muted">{t('Use a cloud API or a model running locally on your machine.')}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {KIND_ORDER.map((k) => {
                const p = PROVIDER_PRESETS[k];
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setEditing({ config: blankProvider(k), isNew: true });
                      setAdding(false);
                    }}
                    className="iaw-focus flex items-start gap-3 rounded-lg border border-line p-3 text-left transition-colors hover:border-accent/50 hover:bg-surface-2"
                  >
                    <div className={cx('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md', p.local ? 'bg-success/10 text-success' : 'bg-info/10 text-info')}>
                      {p.local ? <IconCpu size={16} /> : <IconGlobe size={16} />}
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-medium">
                        {t(p.label)} {p.local && <Badge tone="success">{t('local')}</Badge>}
                      </div>
                      <div className="text-xs text-subtle">{t(p.description)}</div>
                    </div>
                  </button>
                );
              })}
            </div>
            {settings.providers.length > 0 && (
              <Button className="mt-4" variant="ghost" onClick={() => setAdding(false)}>
                {t('Cancel')}
              </Button>
            )}
          </Card>
        ) : (
          <Button variant="outline" icon={<IconPlus size={15} />} onClick={() => setAdding(true)}>
            {t('Add provider')}
          </Button>
        ))}
    </div>
  );
}
