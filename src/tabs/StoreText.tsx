import * as React from 'react';
import { useApp } from '../App';
import { api } from '../api';
import { FIELD_SPECS, STORE_KEY, STORE_LABEL, activeStores, cn, fieldLen, type FieldSpec } from '../lib';
import type { LangText, StoreId } from '../types';
import { Button, Card, Dropdown, Field, Input, PageHeader, Textarea, useToast } from '../ui';

export function StoreText() {
  const { project, reload, lang, setLang, storeTab, setStoreTab, runScript } = useApp();
  const toast = useToast();
  const [draft, setDraft] = React.useState<LangText>(() => structuredClone(project.text[lang] ?? { info: {}, screens: [] }));
  const [dirty, setDirty] = React.useState(false);
  const [localizing, setLocalizing] = React.useState(false);

  const otherLangs = project.storeLanguages.filter(l => l !== 'en');

  // Translate the hand-authored en/ source — both listing text (info.json) and
  // screenshot captions (screens.json) — into every other store language.
  async function localize() {
    if (dirty) return toast('Save your changes first');
    setLocalizing(true);
    try {
      const code = await runScript('localize', []);
      await reload();
      if (code === 0) toast(`Localized store text & captions → ${otherLangs.length} language${otherLangs.length === 1 ? '' : 's'}`);
      else toast('Localize failed — see Run Scripts');
    } finally {
      setLocalizing(false);
    }
  }

  // Reset the working copy whenever the active language changes.
  React.useEffect(() => {
    setDraft(structuredClone(project.text[lang] ?? { info: {}, screens: [] }));
    setDirty(false);
  }, [lang, project]);

  if (!project.storeLanguages.length) {
    return (
      <>
        <PageHeader title="Store Text" />
        <Card>No store-text languages yet. Set them up in the Languages tab.</Card>
      </>
    );
  }

  const stores = activeStores(project);
  const storeKey = STORE_KEY[storeTab];
  const obj: Record<string, any> = (draft.info[storeKey] = draft.info[storeKey] || {});

  const setField = (key: string, raw: string, isArray: boolean) => {
    setDraft(prev => {
      const next = structuredClone(prev);
      const o = (next.info[storeKey] = next.info[storeKey] || {});
      o[key] = isArray ? raw.split(',').map(s => s.trim()).filter(Boolean) : raw;
      return next;
    });
    setDirty(true);
  };

  // Apple keywords (comma-separated string, or already an array) → clean item list.
  const appleKeywordItems = (): string[] => {
    const kw = draft.info[STORE_KEY.apple]?.keywords;
    const src = Array.isArray(kw) ? kw.map(String) : typeof kw === 'string' ? kw.split(',') : [];
    return src.map(s => s.trim()).filter(Boolean);
  };

  // Copy Apple App Store keywords into the current store's target field.
  // Google tags stay comma-separated (array); Microsoft search terms join with ';'.
  const copyFromAppleKeywords = (targetKey: string, asArray: boolean, sep: ',' | ';') => {
    const items = appleKeywordItems();
    if (!items.length) return toast('No Apple App Store keywords to copy');
    setDraft(prev => {
      const next = structuredClone(prev);
      const o = (next.info[storeKey] = next.info[storeKey] || {});
      o[targetKey] = asArray ? items : items.join(sep);
      return next;
    });
    setDirty(true);
    toast(`Copied ${items.length} keyword${items.length === 1 ? '' : 's'} from Apple App Store`);
  };

  // The "copy from Apple keywords" CTA shown next to certain fields.
  const ctaFor = (key: string): React.ReactNode => {
    const handler =
      storeTab === 'google' && key === 'tags'
        ? () => copyFromAppleKeywords('tags', true, ',')
        : storeTab === 'microsoft' && key === 'searchTerms'
          ? () => copyFromAppleKeywords('searchTerms', false, ';')
          : null;
    if (!handler) return null;
    return (
      <button type="button" className="text-primary hover:underline font-medium" onClick={handler}>
        ← Copy from Apple keywords
      </button>
    );
  };

  async function save() {
    await api.saveFile(project.dir, `screenshots/info/${lang}/info.json`, draft.info);

    // Editing the English source invalidates the machine translations: drop the
    // changed keys from every other language so `localize` regenerates them.
    let cleared = 0;
    if (lang === 'en' && project.storeLanguages.some(l => l !== 'en')) {
      const removals = changedKeys(project.text.en?.info, draft.info);
      if (Object.keys(removals).length) {
        cleared = (await api.invalidateTranslations(project.dir, 'en', removals)).removed;
      }
    }

    await reload();
    setDirty(false);
    toast('Saved store text for ' + lang + (cleared ? ` · cleared ${cleared} stale translated field${cleared === 1 ? '' : 's'}` : ''));
  }

  return (
    <>
      <PageHeader title="Store Text" subtitle="Per-language listing text (app_store/screenshots/info/<lang>/)." />

      <div className="flex items-center gap-3 mb-3.5">
        <span className="text-xs text-muted-foreground">Language</span>
        <Dropdown value={lang} onValueChange={setLang} className="w-40" options={project.storeLanguages.map(l => ({ value: l, label: l }))} />
        <span className="flex-1" />
        <Button
          variant="outline"
          disabled={localizing || dirty || otherLangs.length === 0}
          title={
            otherLangs.length === 0
              ? 'Only one store language — nothing to translate into'
              : dirty
                ? 'Save your changes before localizing'
                : `Translate the English source (listing text + screenshot captions) into ${otherLangs.length} other language${otherLangs.length === 1 ? '' : 's'}`
          }
          onClick={localize}
        >
          {localizing ? 'Localizing…' : 'Localize all languages'}
        </Button>
        <Button variant="primary" disabled={!dirty} onClick={save}>Save {lang}</Button>
      </div>

      <div className="flex gap-1.5 border-b border-border mb-4 flex-wrap">
        {(['apple', 'google', 'microsoft'] as StoreId[]).map(store => (
          <button
            key={store}
            onClick={() => setStoreTab(store)}
            className={cn('px-3 py-2 border-b-2 text-sm', storeTab === store ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground')}
          >
            {STORE_LABEL[store]}
            {!stores.includes(store) && ' (not targeted)'}
          </button>
        ))}
      </div>

      <Card>
        {FIELD_SPECS[storeTab].map(spec => (
          <FieldEditor key={spec[0]} spec={spec} obj={obj} onChange={setField} cta={ctaFor(spec[0])} />
        ))}
      </Card>
    </>
  );
}

/** Keys whose value differs between the old and new English listing, grouped
 *  by store block (appleAppStore / googlePlay / microsoftStore). */
function changedKeys(oldInfo: any, newInfo: any): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const sk of Object.values(STORE_KEY)) {
    const o = oldInfo?.[sk] ?? {};
    const n = newInfo?.[sk] ?? {};
    const changed = [...new Set([...Object.keys(o), ...Object.keys(n)])].filter(
      k => JSON.stringify(o[k]) !== JSON.stringify(n[k]),
    );
    if (changed.length) out[sk] = changed;
  }
  return out;
}

function FieldEditor({ spec, obj, onChange, cta }: { spec: FieldSpec; obj: Record<string, any>; onChange: (key: string, raw: string, isArray: boolean) => void; cta?: React.ReactNode }) {
  const [key, label, max, required, multiline] = spec;
  let v = obj[key];
  const isArray = Array.isArray(v);
  if (isArray) v = v.join(', ');
  v = v == null ? '' : String(v);
  const len = fieldLen(key, v);
  const over = !!max && len > max;
  const counter = max ? `${len} / ${max}` : `${len}`;

  const labelNode = cta ? <span className="inline-flex items-center gap-2">{label + (required ? ' *' : '')}{cta}</span> : label + (required ? ' *' : '');

  return (
    <Field label={labelNode} counter={counter} counterOver={over}>
      {multiline ? (
        <Textarea rows={6} value={v} className={over ? 'border-destructive' : ''} onChange={val => onChange(key, val, isArray)} />
      ) : (
        <Input value={v} className={over ? 'border-destructive' : ''} onChange={e => onChange(key, e.target.value, isArray)} />
      )}
    </Field>
  );
}
