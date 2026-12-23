import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

interface Dependency {
  path?: string;
  dependencies?: Record<string, Dependency>;
  optionalDependencies?: Record<string, Dependency>;
}

async function isOptional({ path }: Dependency, name: string) {
  if (!path) return false;
  const { optionalDependencies = {} } = JSON.parse(await readFile(join(path, 'package.json'), 'utf8')) as { optionalDependencies?: Record<string, string> };
  return name in optionalDependencies;
}

export async function collectNotices(roots: Dependency[]) {
  const visited = new Set<string>();
  const packages = new Map<string, { name: string; version: string; license: unknown; files: Record<string, Buffer> }>();
  async function visit(dependency: Dependency, includePackage: boolean) {
    if (dependency.path && includePackage && !visited.has(dependency.path)) {
      visited.add(dependency.path);
      const pkg = JSON.parse(await readFile(join(dependency.path, 'package.json'), 'utf8'));
      const key = `${pkg.name}@${pkg.version}`;
      if (!packages.has(key)) {
        const names = new Set((await readdir(dependency.path, { withFileTypes: true })).filter(entry => !entry.isDirectory() && /^(licen[cs]e|copying|notice|copyright|ofl)([._-].*)?$/i.test(entry.name)).map(entry => entry.name));
        const license = pkg.license ?? pkg.licenses ?? null;
        const declared = typeof license === 'string' ? /^SEE LICENSE IN (.+)$/i.exec(license)?.[1] : undefined;
        if (declared) {
          const path = resolve(dependency.path, declared);
          const rel = relative(dependency.path, path);
          if (isAbsolute(rel) || rel === '..' || rel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`)) {
            throw new Error(`License file escapes package: ${key}`);
          }
          names.add(declared);
        }
        const packageRoot = await realpath(dependency.path);
        const files: Record<string, Buffer> = {};
        for (const name of [...names].sort()) {
          // A declared license must exist; do not silently ship incomplete notices.
          const path = await realpath(join(dependency.path, name));
          const rel = relative(packageRoot, path);
          if (isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) {
            throw new Error(`License file escapes package: ${key}`);
          }
          files[name.replaceAll('\\', '/')] = await readFile(path);
        }
        packages.set(key, { name: pkg.name, version: pkg.version, license, files });
      }
    }
    for (const [name, child] of Object.entries({ ...dependency.dependencies, ...dependency.optionalDependencies })) {
      // pnpm lists a package's optional ones for every platform, and installs those for this one.
      if (child.path && !existsSync(child.path) && await isOptional(dependency, name)) continue;
      if (!child.path || !visited.has(child.path)) await visit(child, true);
    }
  }
  for (const root of roots) await visit(root, false);
  return [...packages.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, pkg]) => pkg);
}

export function readProductionDependencies(): Dependency[] {
  // pnpm 12 is native; older pnpm and Corepack use JavaScript launchers.
  const launcher = process.env.npm_execpath;
  const isJavaScript = launcher && /\.[cm]?js$/i.test(launcher);
  const args = ['list', '--prod', '--depth', 'Infinity', '--json'];
  const output = execFileSync(isJavaScript ? process.execPath : launcher ?? 'pnpm', isJavaScript ? [launcher, ...args] : args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: !launcher && process.platform === 'win32',
  });
  return JSON.parse(output);
}

export async function writeThirdPartyNotices() {
  const packages = await collectNotices(readProductionDependencies());
  const directory = 'electron/dist/third-party';
  await rm(directory, { recursive: true, force: true });
  await mkdir(directory, { recursive: true });
  const index = [];
  for (const { files, ...pkg } of packages) {
    const folder = encodeURIComponent(`${pkg.name}@${pkg.version}`);
    for (const [name, contents] of Object.entries(files)) {
      const destination = join(directory, folder, name);
      await mkdir(join(destination, '..'), { recursive: true });
      await writeFile(destination, contents);
    }
    index.push({ ...pkg, files: Object.keys(files).map(name => `${folder}/${name}`) });
  }
  await writeFile(join(directory, 'packages.json'), `${JSON.stringify(index, null, 2)}\n`);
}
