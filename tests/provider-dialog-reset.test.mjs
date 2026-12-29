/**
 * Regression tests for #1206: provider connection dialogs reset their form
 * while the user is typing when the parent re-renders with a new
 * modelProviders / fields array, so saving persists empty credentials.
 *
 * Run with: node --experimental-strip-types --test tests/provider-dialog-reset.test.mjs
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

const src = new URL('../src/', import.meta.url);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      const path = new URL(specifier.slice(2), src);
      const url = ['.ts', '.tsx']
        .map((extension) => new URL(path.href + extension))
        .find((candidate) => existsSync(candidate));
      if (url) return nextResolve(url.href, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith(src.href) && /\.tsx?$/.test(url)) {
      const { outputText } = ts.transpileModule(
        readFileSync(new URL(url), 'utf8'),
        {
          compilerOptions: {
            jsx: ts.JsxEmit.ReactJSX,
            module: ts.ModuleKind.ESNext,
          },
        },
      );
      return { format: 'module', source: outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { window } = new JSDOM('<div id="root"></div>', {
  pretendToBeVisual: true,
});
for (const key of [
  'window',
  'document',
  'Element',
  'HTMLElement',
  'HTMLButtonElement',
  'HTMLInputElement',
  'Node',
  'MutationObserver',
  'Event',
  'requestAnimationFrame',
  'cancelAnimationFrame',
]) {
  globalThis[key] = window[key];
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
const { default: AddProvider } =
  await import('../src/components/Settings/Sections/Models/AddProviderDialog.tsx');
const { default: UpdateProvider } =
  await import('../src/components/Settings/Sections/Models/UpdateProviderDialog.tsx');

const fields = () => [
  {
    key: 'apiKey',
    type: 'password',
    name: 'API Key',
    placeholder: 'API Key',
    required: true,
  },
  {
    key: 'baseURL',
    type: 'string',
    name: 'Base URL',
    placeholder: 'Base URL',
    required: true,
  },
];

function typeInto(input, value) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value',
  ).set;
  setter.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

const dialogInput = (placeholder) =>
  document
    .querySelector('[role="dialog"]')
    .querySelector(`input[placeholder="${placeholder}"]`);

test('AddProviderDialog keeps typed values when the parent passes a new modelProviders array', async () => {
  const container = document.querySelector('#root');
  const root = createRoot(container);
  const posted = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (init?.method === 'POST') posted.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ provider: { id: 'p1' } }), {
      status: 200,
    });
  };
  try {
    const props = () => ({
      modelProviders: [{ key: 'openai', name: 'OpenAI', fields: fields() }],
      setProviders() {},
    });
    await act(async () => root.render(createElement(AddProvider, props())));
    await act(async () => container.querySelector('button').click());

    await act(async () =>
      typeInto(dialogInput('e.g., My OpenAI Connection'), 'Z.AI'),
    );
    await act(async () => typeInto(dialogInput('API Key'), 'sk-typed'));
    await act(async () =>
      typeInto(dialogInput('Base URL'), 'https://api.z.ai/v1'),
    );

    // A background refresh replaces the provider list with an equal but new array.
    await act(async () => root.render(createElement(AddProvider, props())));

    assert.equal(dialogInput('API Key').value, 'sk-typed');
    assert.equal(dialogInput('Base URL').value, 'https://api.z.ai/v1');

    const form = document.querySelector('[role="dialog"] form');
    await act(async () => {
      form.dispatchEvent(
        new window.Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    assert.equal(posted.length, 1);
    assert.deepEqual(posted[0].config, {
      apiKey: 'sk-typed',
      baseURL: 'https://api.z.ai/v1',
    });
  } finally {
    globalThis.fetch = originalFetch;
    await act(async () => root.unmount());
  }
});

test('AddProviderDialog still resets the fields when the connection type changes', async () => {
  const container = document.querySelector('#root');
  const root = createRoot(container);
  try {
    const props = {
      modelProviders: [
        { key: 'openai', name: 'OpenAI', fields: fields() },
        {
          key: 'ollama',
          name: 'Ollama',
          fields: [
            {
              key: 'baseURL',
              type: 'string',
              name: 'Base URL',
              placeholder: 'Ollama URL',
              default: 'http://localhost:11434',
            },
          ],
        },
      ],
      setProviders() {},
    };
    await act(async () => root.render(createElement(AddProvider, props)));
    await act(async () => container.querySelector('button').click());
    await act(async () => typeInto(dialogInput('Base URL'), 'https://typed'));

    const select = document.querySelector('[role="dialog"] select');
    await act(async () => {
      select.value = 'ollama';
      select.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    assert.equal(dialogInput('Ollama URL').value, 'http://localhost:11434');
    assert.equal(
      document
        .querySelector('[role="dialog"]')
        .querySelector('input[placeholder="API Key"]'),
      null,
    );
  } finally {
    await act(async () => root.unmount());
  }
});

test('UpdateProviderDialog keeps edits when the parent re-renders with a new fields array', async () => {
  const container = document.querySelector('#root');
  const root = createRoot(container);
  try {
    const props = () => ({
      modelProvider: {
        id: 'p1',
        name: 'Z.AI',
        type: 'openai',
        config: { apiKey: 'sk-stored', baseURL: 'https://stored' },
      },
      fields: fields(),
      setProviders() {},
    });
    await act(async () => root.render(createElement(UpdateProvider, props())));
    await act(async () => container.querySelector('button').click());
    assert.equal(dialogInput('API Key').value, 'sk-stored');

    await act(async () => typeInto(dialogInput('API Key'), 'sk-edited'));
    // Section.tsx builds a new fields array on every render.
    await act(async () => root.render(createElement(UpdateProvider, props())));

    assert.equal(dialogInput('API Key').value, 'sk-edited');
    assert.equal(dialogInput('Base URL').value, 'https://stored');
  } finally {
    await act(async () => root.unmount());
  }
});

test('UpdateProviderDialog reloads the stored config when it is opened again', async () => {
  const container = document.querySelector('#root');
  const root = createRoot(container);
  try {
    const props = {
      modelProvider: {
        id: 'p1',
        name: 'Z.AI',
        type: 'openai',
        config: { apiKey: 'sk-stored', baseURL: 'https://stored' },
      },
      fields: fields(),
      setProviders() {},
    };
    await act(async () => root.render(createElement(UpdateProvider, props)));
    await act(async () => container.querySelector('button').click());
    await act(async () => typeInto(dialogInput('API Key'), 'sk-abandoned'));
    // Close without saving (Escape), then open the dialog again.
    await act(async () => {
      document
        .querySelector('[role="dialog"]')
        .dispatchEvent(
          new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        );
    });
    await act(async () => container.querySelector('button').click());
    assert.equal(dialogInput('API Key').value, 'sk-stored');
  } finally {
    await act(async () => root.unmount());
  }
});
