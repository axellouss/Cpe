/**
 * La planche en miniature (image de fond de la page, déjà rendue par le lecteur) avec ses vues reconnues encadrées et
 * nommées par leur titre lu (« Façade avant », « Coupe AA ») ; carrousel s'il y a plusieurs pages ; un bouton
 * l'ouvre en grand, avec un zoom. « Voir sur la planche » allume la vue et l'endroit (et l'endroit associé : la baie
 * vue en façade en plus de son plan d'étage).
 * Et l'extrait d'une carte de doute : la même image, recadrée sur l'endroit ; un toucher l'ouvre en grand, plus
 * large et zoomable.
 * Rien n'est rendu à nouveau ni enregistré : l'image vit tant que la planche est chargée.
 */
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { BBox } from '../../../core/types';
import { snippetBox, viewName } from '../auto';
import type { Anchor, PageThumb } from '../auto';
import { useShell } from '../store';
import { useT } from './common';
import { Dialog } from './Dialog';
import { Icon } from './icons';

/** Rapport largeur / hauteur de l'extrait d'une carte. */
const SNIPPET_ASPECT = 2.5;

const vb = (b: BBox): string => `${b.minX} ${b.minY} ${b.maxX - b.minX} ${b.maxY - b.minY}`;

/** Endroits allumés sur une page : l'endroit demandé et ses associés. */
function spotsOn(locate: Anchor | null, page: number): Anchor[] {
  if (!locate) return [];
  return [locate, ...(locate.also ?? [])].filter((a) => a.page === page);
}

/** Zone zoomable : l'image tient dans la largeur, « + » et « − » la grossissent, on se déplace en faisant défiler. */
function Zoomable({ children, label }: { children: ReactNode; label: string }) {
  const tr = useT();
  const [zoom, setZoom] = useState(1);
  return (
    <div className="zoom">
      <div className="zoom__bar" role="group" aria-label={label}>
        <button type="button" className="btn btn--icon" onClick={() => setZoom((z) => Math.max(1, z / 1.5))} disabled={zoom <= 1} aria-label={tr('shell.overview.zoom.out')} data-testid="zoom-out">
          <span aria-hidden="true">−</span>
        </button>
        <span className="zoom__level">{Math.round(zoom * 100)} %</span>
        <button type="button" className="btn btn--icon" onClick={() => setZoom((z) => Math.min(8, z * 1.5))} disabled={zoom >= 8} aria-label={tr('shell.overview.zoom.in')} data-testid="zoom-in">
          <span aria-hidden="true">+</span>
        </button>
      </div>
      <div className="zoom__view" tabIndex={0}>
        <div className="zoom__canvas" style={{ width: `${zoom * 100}%` }}>
          {children}
        </div>
      </div>
    </div>
  );
}

function PageArt({ page, lit, font, big }: { page: PageThumb; lit: Anchor[]; font: number; big?: boolean }) {
  const tr = useT();
  const lang = useShell((s) => s.lang);
  const w = page.frame.maxX - page.frame.minX;
  const litViews = new Set(lit.map((a) => a.viewId).filter(Boolean));
  return (
    <svg
      className={`thumb__svg ${big ? 'thumb__svg--big' : ''}`}
      viewBox={vb(page.frame)}
      role="img"
      aria-label={tr('shell.ov.thumb.label', { page: page.page, count: page.views.length })}
      preserveAspectRatio="xMidYMid meet"
    >
      <rect x={page.frame.minX} y={page.frame.minY} width={w} height={page.frame.maxY - page.frame.minY} className="thumb__paper" />
      {page.image ? <image href={page.image.url} x={page.image.x} y={page.image.y} width={page.image.width} height={page.image.height} preserveAspectRatio="none" /> : null}
      {page.views.map((v) => {
        const on = litViews.has(v.id);
        const name = viewName(v, lang);
        // Le nom se place DANS le cadre, sans déborder de la page.
        const tx = Math.min(v.box.minX + font * 0.4, page.frame.maxX - font * name.length * 0.55);
        return (
          <g key={v.id} className={`thumb__view ${on ? 'is-lit' : ''}`} data-testid="thumb-view" data-view={v.id} data-lit={on ? 'true' : undefined}>
            <rect x={v.box.minX} y={v.box.minY} width={v.box.maxX - v.box.minX} height={v.box.maxY - v.box.minY} className="thumb__box" vectorEffect="non-scaling-stroke" />
            <text x={Math.max(v.box.minX + 2, tx)} y={v.box.minY + font * 1.2} className="thumb__name" fontSize={font}>
              {name}
            </text>
          </g>
        );
      })}
      {/* Repère sur l'endroit précis ; une vue allumée « seule » (endroit inconnu dedans) n'a que son cadre. */}
      {lit.filter((a) => !a.viewOnly).map((a, i) => (
        <rect key={i} x={a.box.minX} y={a.box.minY} width={a.box.maxX - a.box.minX} height={a.box.maxY - a.box.minY} className="thumb__spot" vectorEffect="non-scaling-stroke" data-testid="thumb-spot" />
      ))}
    </svg>
  );
}

export function SheetThumb({ pages, locate }: { pages: readonly PageThumb[]; locate: Anchor | null }) {
  const tr = useT();
  const lang = useShell((s) => s.lang);
  const [index, setIndex] = useState(0);
  const [big, setBig] = useState(false);
  // « Voir sur la planche » sur une autre page : le carrousel y va.
  useEffect(() => {
    if (!locate) return;
    const at = pages.findIndex((p) => p.page === locate.page);
    if (at >= 0) setIndex(at);
  }, [locate, pages]);
  const page = pages[Math.min(index, pages.length - 1)];
  if (!page) return null;
  const w = page.frame.maxX - page.frame.minX;
  const font = Math.max(8, w / 70);
  const lit = spotsOn(locate, page.page);
  const litViews = new Set(lit.map((a) => a.viewId).filter(Boolean));

  return (
    <figure className="thumb" data-testid="sheet-thumb">
      <button type="button" className="thumb__frame" onClick={() => setBig(true)} aria-label={tr('shell.overview.thumb.open')} data-testid="thumb-open">
        <PageArt page={page} lit={lit} font={font} />
        <span className="snippet__hint">
          <Icon name="target" size={14} />
          {tr('shell.overview.thumb.zoom')}
        </span>
      </button>
      <figcaption className="thumb__caption">
        {pages.length > 1 ? (
          <span className="thumb__pager" role="group" aria-label={tr('shell.ov.thumb.pages')}>
            <button type="button" className="btn btn--icon btn--small" onClick={() => setIndex((i) => Math.max(0, i - 1))} disabled={index === 0} aria-label={tr('shell.ov.thumb.prev')} data-testid="thumb-prev">
              <Icon name="arrowLeft" size={16} />
            </button>
            <span data-testid="thumb-page">{tr('shell.ov.thumb.page', { page: index + 1, count: pages.length })}</span>
            <button type="button" className="btn btn--icon btn--small" onClick={() => setIndex((i) => Math.min(pages.length - 1, i + 1))} disabled={index >= pages.length - 1} aria-label={tr('shell.ov.thumb.next')} data-testid="thumb-next">
              <Icon name="arrowRight" size={16} />
            </button>
          </span>
        ) : null}
        <span className="thumb__hint">{lit.length > 0 ? tr('shell.ov.thumb.lit') : tr('shell.ov.thumb.hint')}</span>
      </figcaption>
      <ul className="thumb__views" aria-label={tr('shell.ov.thumb.views')}>
        {page.views.map((v) => (
          <li key={v.id} className={litViews.has(v.id) ? 'is-lit' : ''}>
            <span className="thumb__dot" aria-hidden="true" />
            <span>{viewName(v, lang)}</span>
          </li>
        ))}
      </ul>
      {big ? (
        <Dialog title={tr('shell.overview.thumb.title')} subtitle={tr('shell.ov.thumb.page', { page: index + 1, count: pages.length })} onClose={() => setBig(false)} testId="thumb-dialog">
          <Zoomable label={tr('shell.overview.zoom.label')}>
            <PageArt page={page} lit={lit} font={font} big />
          </Zoomable>
        </Dialog>
      ) : null}
    </figure>
  );
}

/** Extrait de la planche autour d'un endroit ; un toucher l'ouvre en grand. Rien s'il n'y a pas d'image de la page. */
export function Snippet({ anchor, page, label, caption }: { anchor: Anchor; page: PageThumb | undefined; label: string; caption?: string | null }) {
  const tr = useT();
  const [big, setBig] = useState(false);
  if (!page?.image) return null;
  const image = page.image;
  // Même rapport que le cadre de l'extrait (auto.css : aspect-ratio 5 / 2).
  const box = snippetBox(anchor, page.frame, SNIPPET_ASPECT);
  // En grand : un cadrage plus large (trois fois l'extrait), pour voir l'endroit dans son plan.
  const wide = (() => {
    const cx = (box.minX + box.maxX) / 2;
    const cy = (box.minY + box.maxY) / 2;
    const W = (box.maxX - box.minX) * 2;
    const H = (box.maxY - box.minY) * 3;
    return snippetBox({ ...anchor, box: { minX: cx - W / 2, minY: cy - H / 2, maxX: cx + W / 2, maxY: cy + H / 2 } }, page.frame, 4 / 3);
  })();
  const art = (b: BBox, className: string) => (
    <svg className={className} viewBox={vb(b)} role="img" aria-label={tr('shell.doubt.snippet.label', { what: label })} preserveAspectRatio="xMidYMid meet">
      <image href={image.url} x={image.x} y={image.y} width={image.width} height={image.height} preserveAspectRatio="none" />
      <rect x={anchor.box.minX} y={anchor.box.minY} width={anchor.box.maxX - anchor.box.minX} height={anchor.box.maxY - anchor.box.minY} className="snippet__spot" vectorEffect="non-scaling-stroke" />
    </svg>
  );
  return (
    <figure className="snippet-fig">
      <button type="button" className="snippet" onClick={() => setBig(true)} data-testid="doubt-snippet" aria-label={tr('shell.doubt.snippet.open', { what: caption ?? label })}>
        {art(box, 'snippet__svg')}
        <span className="snippet__hint">
          <Icon name="target" size={14} />
          {tr('shell.doubt.snippet.hint')}
        </span>
      </button>
      {caption ? <figcaption className="snippet__caption">{caption}</figcaption> : null}
      {big ? (
        <Dialog title={tr('shell.doubt.snippet.title')} subtitle={caption ?? label} onClose={() => setBig(false)} testId="snippet-dialog">
          <Zoomable label={tr('shell.overview.zoom.label')}>{art(wide, 'snippet__svg snippet__svg--big')}</Zoomable>
        </Dialog>
      ) : null}
    </figure>
  );
}
