import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicHeadersPath = path.join(repoRoot, 'public', '_headers');
const distDir = path.join(repoRoot, 'dist');

function readRepoText(...segments: string[]): string {
  return readFileSync(path.join(repoRoot, ...segments), 'utf8');
}

function walkFiles(dir: string, skipDirs: ReadonlySet<string> = new Set()): string[] {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue;
      files.push(...walkFiles(path.join(dir, entry.name), skipDirs));
    } else if (entry.isFile()) {
      files.push(path.join(dir, entry.name));
    }
  }
  return files;
}

function relativeToRoot(file: string): string {
  return path.relative(repoRoot, file).split(path.sep).join('/');
}

function parseHeadersFile(source: string): Map<string, Map<string, string>> {
  const rules = new Map<string, Map<string, string>>();
  let current: Map<string, string> | null = null;
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    if (/^\s/.test(line)) {
      if (!current) throw new Error(`Baris header tanpa rute: ${line}`);
      const colon = line.indexOf(':');
      if (colon <= 0) throw new Error(`Baris header tidak valid: ${line}`);
      const name = line.slice(0, colon).trim();
      const value = line.slice(colon + 1).trim();
      if (!/^[A-Za-z0-9-]+$/.test(name)) throw new Error(`Nama header tidak valid: ${name}`);
      if (!value) throw new Error(`Nilai header kosong: ${name}`);
      if (current.has(name)) throw new Error(`Header ganda: ${name}`);
      current.set(name, value);
    } else {
      current = new Map();
      rules.set(line.trim(), current);
    }
  }
  return rules;
}

function parseCsp(value: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const part of value.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    const name = tokens[0];
    if (!name) continue;
    if (directives.has(name)) throw new Error(`Direktif CSP ganda: ${name}`);
    directives.set(name, tokens.slice(1));
  }
  return directives;
}

function externalHosts(text: string): string[] {
  const hosts = new Set<string>();
  for (const match of text.matchAll(/(?:https?|wss?):\/\/([A-Za-z0-9.-]+)/g)) {
    const host = match[1];
    if (host) hosts.add(host.toLowerCase());
  }
  for (const match of text.matchAll(/(?<![:\w])\/\/([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g)) {
    const host = match[1];
    if (host) hosts.add(host.toLowerCase());
  }
  return [...hosts].sort();
}

// Sumber aplikasi hanya boleh menunjuk ke loopback lokal untuk pratinjau/verifikasi,
// plus tautan repositori proyek di header.
const SOURCE_ALLOWED_HOSTS = new Set(['127.0.0.1', 'github.com', 'localhost']);
// index.html memuat namespace SVG inline pada favicon data URL.
const HTML_ALLOWED_HOSTS = new Set(['127.0.0.1', 'localhost', 'www.w3.org']);

// Hanya host dokumentasi/namespace yang memang dibawa React, PDF.js, dan Base UI di dalam bundle.
// Host Base UI hanya muncul di pesan error produksi, bukan permintaan jaringan.
const BENIGN_BUNDLE_HOSTS = new Set([
  '127.0.0.1',
  'base-ui.com',
  'example.com',
  'foo.bar',
  'localhost',
  'ns.adobe.com',
  'react.dev',
  'www.apache.org',
  'www.w3.org',
  'www.xfa.org',
]);

const FORBIDDEN_ENDPOINT_PATTERNS: { label: string; pattern: RegExp }[] = [
  { label: 'Google Analytics', pattern: /google-analytics\.com/i },
  { label: 'Google Tag Manager', pattern: /googletagmanager\.com/i },
  { label: 'Sentry', pattern: /sentry\.io/i },
  { label: 'PostHog', pattern: /posthog\.com/i },
  { label: 'Mixpanel', pattern: /mixpanel\.com/i },
  { label: 'Segment', pattern: /segment\.(?:io|com)/i },
  { label: 'Plausible', pattern: /plausible\.io/i },
  { label: 'Umami', pattern: /umami\.is/i },
  { label: 'Hotjar', pattern: /hotjar\.com/i },
  { label: 'Microsoft Clarity', pattern: /clarity\.ms/i },
  { label: 'DoubleClick', pattern: /doubleclick\.net/i },
  { label: 'Meta Pixel', pattern: /connect\.facebook\.net/i },
  { label: 'Datadog', pattern: /datadoghq\.com/i },
  { label: 'Bugsnag', pattern: /bugsnag\.com/i },
  { label: 'Rollbar', pattern: /rollbar\.com/i },
  { label: 'Amplitude', pattern: /amplitude\.com/i },
  { label: 'Heap', pattern: /heap\.io/i },
  { label: 'FullStory', pattern: /fullstory\.com/i },
  { label: 'Matomo', pattern: /\bmatomo\b/i },
  { label: 'Piwik', pattern: /\bpiwik\b/i },
  { label: 'Kurs exchangerate.host', pattern: /exchangerate\.host/i },
  { label: 'Kurs open.er-api.com', pattern: /open\.er-api\.com/i },
  { label: 'Kurs exchangerate-api.com', pattern: /exchangerate-api\.com/i },
  { label: 'Kurs Frankfurter', pattern: /frankfurter\.(?:app|dev)/i },
  { label: 'Kurs Fixer', pattern: /fixer\.io/i },
  { label: 'Kurs CurrencyAPI', pattern: /currencyapi\.com/i },
  { label: 'Kurs CurrencyConverterAPI', pattern: /currencyconverterapi\.com/i },
  { label: 'Kurs Open Exchange Rates', pattern: /openexchangerates\.org/i },
  { label: 'Kurs CoinGecko', pattern: /coingecko\.com/i },
  { label: 'Kurs X-Rates', pattern: /x-rates\.com/i },
  { label: 'Kurs Bank Indonesia', pattern: /bi\.go\.id/i },
];

function findForbiddenEndpoints(text: string): string[] {
  return FORBIDDEN_ENDPOINT_PATTERNS.filter(({ pattern }) => pattern.test(text)).map(
    ({ label }) => label,
  );
}

describe('Header privasi build statis (#16)', () => {
  it('menyediakan public/_headers dengan CSP ketat dan header keamanan wajib', () => {
    expect(existsSync(publicHeadersPath), 'public/_headers wajib ada').toBe(true);
    const rules = parseHeadersFile(readFileSync(publicHeadersPath, 'utf8'));
    const root = rules.get('/*');
    expect(root, 'public/_headers harus memiliki aturan untuk /*').toBeDefined();
    if (!root) return;

    const cspRaw = root.get('Content-Security-Policy');
    expect(cspRaw, 'Content-Security-Policy wajib ada').toBeTruthy();
    const csp = parseCsp(cspRaw ?? '');

    expect(csp.get('default-src')).toEqual(["'self'"]);
    expect(csp.get('script-src')).toEqual(["'self'"]);
    expect(csp.get('connect-src')).toEqual(["'none'"]);
    expect(csp.get('worker-src')).toEqual(["'self'"]);
    expect(csp.get('object-src')).toEqual(["'none'"]);
    expect(csp.get('base-uri')).toEqual(["'self'"]);
    expect(csp.get('frame-ancestors')).toEqual(["'none'"]);
    expect(csp.get('form-action')).toEqual(["'none'"]);
    expect(csp.get('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
    expect(csp.get('img-src')).toEqual(["'self'", 'data:']);
    expect(csp.get('font-src')).toEqual(["'self'"]);

    for (const [name, sources] of csp) {
      expect(name, 'nama direktif CSP harus huruf kecil').toMatch(/^[a-z-]+$/);
      for (const source of sources) {
        expect(source, `sumber CSP ${source} pada ${name} tidak boleh longgar`).not.toMatch(
          /[*]|https?:|wss?:|\/\//,
        );
      }
    }

    expect(root.get('Referrer-Policy')).toBe('no-referrer');
    expect(root.get('X-Content-Type-Options')).toBe('nosniff');
    expect(root.get('X-Frame-Options')).toBe('DENY');
    const permissions = root.get('Permissions-Policy') ?? '';
    for (const feature of ['camera', 'microphone', 'geolocation', 'payment', 'usb']) {
      expect(permissions, `Permissions-Policy harus menonaktifkan ${feature}`).toMatch(
        new RegExp(`(?:^|,\\s*)${feature}=\\(\\)`),
      );
    }
    expect(permissions).not.toContain('*');
  });
});

describe('Privasi sumber dan distribusi build (#16)', () => {
  it('mendeteksi host dari http, https, ws, wss, dan URL protocol-relative', () => {
    expect(
      externalHosts(
        'https://a.example ws://b.example wss://c.example //d.example/path // komentar tanpa host',
      ),
    ).toEqual(['a.example', 'b.example', 'c.example', 'd.example']);
  });

  it('tidak memuat URL telemetri, analitik, atau kurs daring di kode aplikasi', () => {
    const sourceFiles: { file: string; allowedHosts: ReadonlySet<string> }[] = [
      ...walkFiles(path.join(repoRoot, 'src')).map((file) => ({
        file,
        allowedHosts: SOURCE_ALLOWED_HOSTS,
      })),
      ...walkFiles(path.join(repoRoot, 'public')).map((file) => ({
        file,
        allowedHosts: SOURCE_ALLOWED_HOSTS,
      })),
      ...walkFiles(path.join(repoRoot, 'scripts')).map((file) => ({
        file,
        allowedHosts: SOURCE_ALLOWED_HOSTS,
      })),
      { file: path.join(repoRoot, 'index.html'), allowedHosts: HTML_ALLOWED_HOSTS },
      { file: path.join(repoRoot, 'vite.config.ts'), allowedHosts: SOURCE_ALLOWED_HOSTS },
      { file: path.join(repoRoot, 'package.json'), allowedHosts: SOURCE_ALLOWED_HOSTS },
    ].filter(({ file }) => existsSync(file));

    const findings: string[] = [];
    for (const { file, allowedHosts } of sourceFiles) {
      if (file.endsWith('_headers')) continue;
      const text = readFileSync(file, 'utf8');
      for (const label of findForbiddenEndpoints(text)) {
        findings.push(`${relativeToRoot(file)}: ${label}`);
      }
      const unknownHosts = externalHosts(text).filter((host) => !allowedHosts.has(host));
      for (const host of unknownHosts) {
        findings.push(`${relativeToRoot(file)}: host ${host}`);
      }
    }
    expect(findings).toEqual([]);
  });

  it('tidak ada berkas PDF di berkas terlacak Git maupun folder build', () => {
    const trackedFiles = execFileSync('git', ['ls-files', '-z'], {
      cwd: repoRoot,
      encoding: 'utf8',
    })
      .split('\0')
      .filter(Boolean);
    const trackedPdfCount = trackedFiles.filter((file) =>
      file.toLowerCase().endsWith('.pdf'),
    ).length;
    const distPdfCount = existsSync(distDir)
      ? walkFiles(distDir).filter((file) => file.toLowerCase().endsWith('.pdf')).length
      : 0;
    expect(
      trackedPdfCount + distPdfCount,
      'Jumlah berkas PDF di berkas terlacak Git dan dist/ harus 0.',
    ).toBe(0);
  });

  it('header dan aset build cocok serta bebas URL terlarang saat dist tersedia', () => {
    const distIndex = path.join(distDir, 'index.html');
    if (!existsSync(distIndex)) {
      // pnpm run test tetap deterministik sebelum build: sumber yang akan disalin tetap diperiksa.
      expect(existsSync(publicHeadersPath)).toBe(true);
      return;
    }

    const distHeadersPath = path.join(distDir, '_headers');
    expect(existsSync(distHeadersPath), 'dist/_headers harus ikut tersalin saat build').toBe(true);
    expect(readFileSync(distHeadersPath, 'utf8')).toBe(readFileSync(publicHeadersPath, 'utf8'));

    const bundleFiles = walkFiles(distDir).filter((file) => /\.(?:html|js|mjs|css)$/i.test(file));
    expect(bundleFiles.length).toBeGreaterThan(0);

    const findings: string[] = [];
    for (const file of bundleFiles) {
      const text = readFileSync(file, 'utf8');
      for (const label of findForbiddenEndpoints(text)) {
        findings.push(`${relativeToRoot(file)}: ${label}`);
      }
      const unknownHosts = externalHosts(text).filter((host) => !BENIGN_BUNDLE_HOSTS.has(host));
      for (const host of unknownHosts) {
        findings.push(`${relativeToRoot(file)}: host ${host}`);
      }
    }
    expect(findings).toEqual([]);

    const indexHtml = readRepoText('dist', 'index.html');
    expect(indexHtml).not.toMatch(/(?:src|href)=["'](?:https?:)?\/\//i);
    expect(bundleFiles.some((file) => /pdf\.worker[^/]*\.mjs$/i.test(file))).toBe(true);
  });
});

describe('Dokumentasi lokal (#16)', () => {
  const readme = readRepoText('README.md');
  const contributing = readRepoText('CONTRIBUTING.md');
  const packageJson = JSON.parse(readRepoText('package.json')) as {
    scripts: Record<string, string>;
  };

  it('README memuat enam sumber, varian aktual, penggunaan lokal, dan header privasi', () => {
    for (const required of [
      'BCA',
      'SeaBank',
      'Jenius',
      'GoPay',
      'Gojek',
      'Rekening Tahapan dan Rekening Koran',
      'Rekening Tabungan',
      'Rekening Koran',
      'Format lama',
      'Format baru',
      'E-Statement',
      'Tagihan bulanan (Billing Statement)',
      'Dompet Digital',
      'Tabungan by Jago',
      'Riwayat pesanan',
    ]) {
      expect(readme, `README harus menyebut ${required}`).toContain(required);
    }

    expect(readme).toMatch(/Node\.js 22\.13/);
    expect(readme).toContain('pnpm 10.33.0');
    for (const command of [
      'pnpm install',
      'pnpm run dev',
      'pnpm run build',
      'pnpm run preview',
      'pnpm run check',
      'pnpm run verify:browser',
    ]) {
      expect(readme, `README harus memuat ${command}`).toContain(command);
    }

    expect(readme).toMatch(/tanpa unggahan atau telemetri/i);
    expect(readme).toContain('IndexedDB');
    expect(readme).toMatch(/PDF asli hanya dibaca sementara/i);
    expect(readme).toMatch(/protokol, nama host, dan port/i);
    expect(readme).toContain('http://localhost:5173');
    expect(readme).toContain('http://localhost:4173');
    expect(readme).toMatch(/Hapus laporan/);
    expect(readme).toMatch(/bukti dari laporan lain/i);
    expect(readme).toMatch(/Hapus semua data/);
    expect(readme).toMatch(/Hasil pengujian sintetis/);
    expect(readme).toMatch(/Validasi privat/);
    expect(readme).toContain('public/_headers');
    expect(readme).toContain('dist/_headers');
    expect(readme).toContain('tests/release.test.ts');
    expect(readme).toContain('scripts/verify-browser.mjs');
    expect(readme).toMatch(/```sh\npnpm run build\npnpm run check\npnpm run verify:browser\n```/);
  });

  it('CONTRIBUTING memuat aturan kerahasiaan, penambahan adapter, uji sintetis, dan rujukan', () => {
    for (const required of [
      'Jangan sertakan PDF asli',
      'data transaksi asli',
      'identitas pribadi',
      'kredensial',
      'StatementAdapter',
      'src/adapters/',
      'matches(pages)',
      'detectVariant(pages)',
      'parse(pages)',
      'src/import.ts',
      'ADAPTERS',
      'src/App.tsx',
      'variantLabel',
      'docs/adr/0002-adapter-per-varian.md',
      'bukan nama berkas',
      'tests/support/pdf-fixture.mjs',
      'buildPdf',
      'tests/support/pages.ts',
      'makePage',
      '1,234.50',
      '1.234,50',
      'header berulang',
      'GLOSSARY.md',
      'docs/adr/',
      'docs/agents/triage-labels.md',
      'public/_headers',
      'dist/_headers',
      'tests/release.test.ts',
      'scripts/verify-browser.mjs',
      'pnpm run check',
      'pnpm run build',
      'pnpm run verify:browser',
    ]) {
      expect(contributing, `CONTRIBUTING harus memuat ${required}`).toContain(required);
    }
    expect(contributing).toMatch(
      /```sh\npnpm run build\npnpm run check\npnpm run verify:browser\n```/,
    );
  });

  it('tidak memuat perintah deploy dan semua skrip pnpm yang dirujuk benar-benar ada', () => {
    for (const [name, text] of [
      ['README.md', readme],
      ['CONTRIBUTING.md', contributing],
    ] as const) {
      expect(text, `${name} tidak boleh memuat perintah atau alat deploy`).not.toMatch(
        /\bdeploy\b|wrangler|netlify|vercel|firebase|gh-pages/i,
      );
      for (const match of text.matchAll(/pnpm run ([a-z][a-z0-9:-]*)/g)) {
        const script = match[1];
        if (!script) continue;
        expect(Object.hasOwn(packageJson.scripts, script), `${name}: skrip ${script}`).toBe(true);
      }
    }
  });
});
