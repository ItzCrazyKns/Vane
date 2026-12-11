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
  'Node',
  'MutationObserver',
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

const fields = [
  { key: 'apiKey', type: 'password', name: 'API Key', placeholder: 'API Key' },
  { key: 'baseURL', type: 'string', name: 'Base URL', placeholder: 'Base URL' },
];

for (const [name, Component, props] of [
  [
    'AddProviderDialog',
    AddProvider,
    { modelProviders: [{ key: 'openai', name: 'OpenAI', fields }] },
  ],
  [
    'UpdateProviderDialog',
    UpdateProvider,
    { modelProvider: { name: 'OpenAI', config: {} }, fields },
  ],
]) {
  test(`${name} masks password fields and leaves ordinary fields as text`, async () => {
    const container = document.querySelector('#root');
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(createElement(Component, { ...props, setProviders() {} }));
      });
      await act(async () => {
        container.querySelector('button').click();
      });

      const dialog = document.querySelector('[role="dialog"]');
      assert.equal(
        dialog.querySelector('input[placeholder="Base URL"]').type,
        'text',
      );
      assert.equal(
        dialog.querySelector('input[placeholder="API Key"]').type,
        'password',
      );
    } finally {
      await act(async () => root.unmount());
    }
  });
}
