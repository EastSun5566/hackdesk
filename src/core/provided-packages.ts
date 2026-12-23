import React from 'react';
import ReactDOM from 'react-dom';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';

import { PROVIDED_PACKAGES_KEY, type ProvidedPackage } from '@/lib/user-plugins';

import * as pluginApi from './plugin-api';

/** The editor's packages load with the first plugin that uses them, as they do with the first note. */
const loaders: Record<ProvidedPackage, () => unknown> = {
  '@hackdesk/plugin': () => pluginApi,
  react: () => ({ ...React, default: React, __esModule: true }),
  'react/jsx-runtime': () => ({ Fragment, jsx, jsxs }),
  'react-dom': () => ({ ...ReactDOM, default: ReactDOM, __esModule: true }),
  '@codemirror/autocomplete': () => import('@codemirror/autocomplete'),
  '@codemirror/commands': () => import('@codemirror/commands'),
  '@codemirror/language': () => import('@codemirror/language'),
  '@codemirror/search': () => import('@codemirror/search'),
  '@codemirror/state': () => import('@codemirror/state'),
  '@codemirror/view': () => import('@codemirror/view'),
  '@lezer/highlight': () => import('@lezer/highlight'),
};

const provided: Partial<Record<ProvidedPackage, unknown>> = {};

/** Makes these packages available to the user's plugins, whose build reads them from here. */
export async function providePackages(names: ProvidedPackage[]) {
  Object.assign(globalThis, { [PROVIDED_PACKAGES_KEY]: provided });
  await Promise.all(names.map(async (name) => {
    provided[name] ??= await loaders[name]();
  }));
}
