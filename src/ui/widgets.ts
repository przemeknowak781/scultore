/** Tiny DOM helpers for the control panels (no framework). */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, v);
  }
  for (const c of children) e.append(c);
  return e;
}

export const title = (text: string): HTMLElement => el('div', { class: 'panel-title' }, text);

const decimals = (step: number) => (step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3);

export interface SliderOpts {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit?: string;
  /** Called continuously while dragging (live = true) and once on release (live = false). */
  onInput: (v: number, live: boolean) => void;
  format?: (v: number) => string;
  key?: string;
}

export function slider(o: SliderOpts): HTMLElement {
  const input = el('input', { type: 'range', min: String(o.min), max: String(o.max), step: String(o.step), value: String(o.value), 'aria-label': o.label });
  if (o.key) input.dataset.key = o.key;
  const out = el('output');
  const show = (v: number) => (out.innerHTML = `${o.format ? o.format(v) : v.toFixed(decimals(o.step))}${o.unit ? `<small>${o.unit}</small>` : ''}`);
  show(o.value);
  input.addEventListener('input', () => {
    show(+input.value);
    o.onInput(+input.value, true);
  });
  input.addEventListener('change', () => o.onInput(+input.value, false));
  return el('div', { class: 'row' }, el('label', { title: o.label }, o.label), input, out);
}

export function select(label: string, options: { value: string; label: string }[], value: string, onChange: (v: string) => void): HTMLElement {
  const s = el('select', { 'aria-label': label });
  for (const o of options) {
    const op = el('option', { value: o.value }, o.label);
    if (o.value === value) op.selected = true;
    s.append(op);
  }
  s.addEventListener('change', () => onChange(s.value));
  return el('div', { class: 'row wide' }, el('label', {}, label), s);
}

export function segmented(label: string, options: { value: string; label: string }[], value: string, onChange: (v: string) => void): HTMLElement {
  const seg = el('div', { class: 'seg' });
  for (const o of options) {
    const b = el('button', { type: 'button' }, o.label);
    if (o.value === value) b.classList.add('on');
    b.addEventListener('click', () => {
      seg.querySelectorAll('button').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      onChange(o.value);
    });
    seg.append(b);
  }
  return label ? el('div', { class: 'row wide' }, el('label', {}, label), seg) : seg;
}

export function button(label: string, onClick: () => void, cls = '', key = ''): HTMLButtonElement {
  const b = el('button', { type: 'button', class: `btn ${cls}`.trim() });
  b.innerHTML = label + (key ? ` <kbd>${key}</kbd>` : '');
  b.addEventListener('click', onClick);
  return b;
}

export function check(label: string, value: boolean, onChange: (v: boolean) => void): HTMLElement {
  const input = el('input', { type: 'checkbox' });
  input.checked = value;
  input.addEventListener('change', () => onChange(input.checked));
  return el('label', { class: 'check' }, input, label);
}

export function kv(pairs: [string, string][]): HTMLElement {
  const d = el('div', { class: 'kv' });
  for (const [k, v] of pairs) d.append(el('span', {}, k), el('b', { html: v }));
  return d;
}

export function bigstats(items: { label: string; value: string; unit?: string; cls?: string }[]): HTMLElement {
  const d = el('div', { class: 'bigstat' });
  for (const i of items) d.append(el('div', { class: i.cls ?? '' }, el('span', {}, i.label), el('b', { html: `${i.value}${i.unit ? `<small>${i.unit}</small>` : ''}` })));
  return d;
}

export function toast(message: string, ms = 2600): void {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = el('div', { class: 'toast' }, message);
  document.body.append(t);
  setTimeout(() => t.remove(), ms);
}

type Savable = string | Uint8Array | ArrayBuffer;

interface HostDownloads {
  save(req: { filename: string; data: string | Blob | ArrayBuffer | ArrayBufferView }): Promise<unknown>;
}
type Host = { use(name: string): Promise<unknown> };
const hostApi = (): Host | null => {
  const h = (window as unknown as { claude?: Host }).claude;
  return h && typeof h.use === 'function' ? h : null;
};
/** True when the page runs inside a host that brokers file saves (a published claude.ai artifact). */
export const isHosted = (): boolean => hostApi() !== null;

// A sandboxed host cannot start downloads itself; it offers a "downloads" capability instead.
let hostDownloadsPromise: Promise<HostDownloads | null> | null = null;
function hostDownloads(): Promise<HostDownloads | null> {
  const h = hostApi();
  if (!h) return Promise.resolve(null);
  hostDownloadsPromise ??= Promise.race([
    h.use('downloads').then((ns) => (ns as HostDownloads) ?? null, () => null),
    new Promise<null>((res) => setTimeout(() => res(null), 12000)),
  ]);
  return hostDownloadsPromise;
}
// warm it up: the namespace resolves some time after the page starts
setTimeout(() => void hostDownloads(), 0);

/**
 * Hand a generated file to the user. In a normal browser this is a plain download; inside a
 * sandboxed host it goes through the host's save dialog, which only accepts common file types -
 * anything else (OBJ, STL, GLB, DXF) is wrapped in a zip on the way out.
 */
export async function download(name: string, data: Savable, type = 'application/octet-stream'): Promise<void> {
  const saver = await hostDownloads();
  if (saver) {
    try {
      await saver.save({ filename: name, data: typeof data === 'string' ? data : new Blob([data as BlobPart]) });
      return;
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'declined') return;
      if (code === 'rejected_extension') {
        const { zipSync, strToU8 } = await import('fflate');
        const bytes = typeof data === 'string' ? strToU8(data) : data instanceof Uint8Array ? data : new Uint8Array(data);
        try {
          await saver.save({ filename: `${name}.zip`, data: new Blob([zipSync({ [name]: bytes }) as BlobPart]) });
          toast(`Saved as ${name}.zip - this viewer only passes common file types.`);
        } catch (e2) {
          if ((e2 as { code?: string })?.code !== 'declined') toast('This viewer could not save the file. Use "Download package (.zip)" or run Scultore from its own page.');
        }
        return;
      }
      toast('This viewer could not save the file. Run Scultore from its own page to export.');
      return;
    }
  }
  if (isHosted()) {
    toast('This viewer does not allow saving files. Run Scultore from its own page to export.');
    return;
  }
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Print an HTML document (the dossier) through a hidden frame. Not possible inside a sandboxed host. */
export function printHtml(html: string): boolean {
  if (isHosted()) return false;
  const frame = el('iframe', { style: 'position:fixed;right:0;bottom:0;width:0;height:0;border:0', 'aria-hidden': 'true' });
  frame.srcdoc = html;
  frame.addEventListener('load', () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } finally {
      setTimeout(() => frame.remove(), 60000);
    }
  });
  document.body.append(frame);
  return true;
}
