import { describe, expect, it, vi } from 'vitest';

import { electronRuntimeAdvisories } from './audit-electron-runtime';

const advisory = (severity: string, id = 1) => ({
  id,
  title: `Electron ${severity} issue`,
  severity,
  vulnerable_versions: '>=44.0.0-alpha.1 <44.9.1',
  url: `https://github.com/advisories/GHSA-${id}`,
  cwe: [],
  cvss: { score: 0, vectorString: null },
});

function reply(body: unknown, status = 200) {
  return vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));
}

describe('electronRuntimeAdvisories', () => {
  it('blocks a vulnerable Electron on high or critical advisories, and lists the rest', async () => {
    const fetchAdvisories = reply({ electron: [advisory('high', 1), advisory('critical', 2), advisory('moderate', 3)] });

    const result = await electronRuntimeAdvisories('44.4.5', fetchAdvisories);

    expect(result.blocking.map(item => item.severity)).toEqual(['high', 'critical']);
    expect(result.other.map(item => item.severity)).toEqual(['moderate']);
    // Only the shipped runtime is asked about.
    expect(JSON.parse(fetchAdvisories.mock.calls[0]![1]!.body as string)).toEqual({ electron: ['44.4.5'] });
  });

  it('passes a patched Electron', async () => {
    await expect(electronRuntimeAdvisories('44.10.2', reply({}))).resolves.toEqual({ blocking: [], other: [] });
  });

  it('ignores advisories for any other package', async () => {
    const result = await electronRuntimeAdvisories('44.10.2', reply({ vite: [advisory('critical')] }));
    expect(result).toEqual({ blocking: [], other: [] });
  });

  it('fails when advisory data is unavailable', async () => {
    await expect(electronRuntimeAdvisories('44.10.2', reply({ error: 'down' }, 503))).rejects.toThrow('HTTP 503');
    const offline = vi.fn<typeof fetch>(async () => { throw new TypeError('fetch failed'); });
    await expect(electronRuntimeAdvisories('44.10.2', offline)).rejects.toThrow('unavailable: fetch failed');
  });

  it('fails when advisory data cannot be read', async () => {
    const notJson = vi.fn<typeof fetch>(async () => new Response('<html>', { status: 200 }));
    await expect(electronRuntimeAdvisories('44.10.2', notJson)).rejects.toThrow('not JSON');
    await expect(electronRuntimeAdvisories('44.10.2', reply([]))).rejects.toThrow('Unreadable');
    await expect(electronRuntimeAdvisories('44.10.2', reply({ electron: {} }))).rejects.toThrow('Unreadable');
    await expect(electronRuntimeAdvisories('44.10.2', reply({ electron: [{ severity: 'high' }] }))).rejects.toThrow('Unreadable');
  });
});
