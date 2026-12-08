import { type KeyboardEvent, useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";

interface Props {
  filePath: string;
  title: string;
}

interface ReviewComment {
  id: string;
  line: number;
  quote: string;
  text: string;
}

interface Draft {
  line: number;
  quote: string;
  text: string;
  editingId?: string;
}

interface Point {
  top: number;
  left: number;
}

interface GutterTarget extends Point {
  line: number;
}

interface SelectionTarget extends Point {
  line: number;
  quote: string;
}

const blockSelector = ".post-body [data-line]";
const quoteLimit = 180;

function storageKey(filePath: string) {
  return `review:${filePath}`;
}

function loadComments(filePath: string): ReviewComment[] {
  try {
    const raw = window.localStorage.getItem(storageKey(filePath));
    return raw ? (JSON.parse(raw) as ReviewComment[]) : [];
  } catch {
    return [];
  }
}

function blockFrom(target: EventTarget | Node | null): HTMLElement | null {
  if (target instanceof Element) return target.closest<HTMLElement>(blockSelector);
  if (target instanceof Node)
    return target.parentElement?.closest<HTMLElement>(blockSelector) ?? null;
  return null;
}

function blockAt(line: number) {
  return document.querySelector<HTMLElement>(`.post-body [data-line="${line}"]`);
}

function lineOf(block: HTMLElement) {
  return Number(block.dataset.line);
}

function shorten(text: string) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > quoteLimit ? `${flat.slice(0, quoteLimit)}…` : flat;
}

function blockQuote(block: HTMLElement) {
  const image = block.querySelector("img");
  const caption = block.querySelector("figcaption")?.textContent;
  if (image && !block.textContent?.trim()) return `[imagem] ${image.alt}`;
  if (image) return `[imagem] ${image.alt}${caption ? ` · legenda: ${caption}` : ""}`;
  return block.textContent ?? "";
}

function anchorFor(line: number) {
  const block = blockAt(line);
  if (!block) return null;
  const next = block.nextElementSibling;
  if (next instanceof HTMLElement && next.dataset.reviewAnchor === String(line)) return next;
  const anchor = document.createElement("div");
  anchor.dataset.reviewAnchor = String(line);
  anchor.className = "review-anchor";
  block.after(anchor);
  return anchor;
}

function buildPrompt(filePath: string, title: string, comments: ReviewComment[]) {
  const items = [...comments]
    .sort((a, b) => a.line - b.line)
    .map((comment, index) =>
      [
        `${index + 1}. Linha ${comment.line}`,
        `   Trecho: "${comment.quote}"`,
        `   Comentário: ${comment.text.trim().replace(/\n/g, "\n   ")}`,
      ].join("\n"),
    );

  return [
    `Revisei o post "${title}" (\`${filePath}\`) no modo review do blog.`,
    "Aplique cada comentário abaixo no arquivo e mantenha o resto do texto como está. Os números de linha são do arquivo no momento da revisão; se ele mudou, use o trecho citado para achar o lugar. Quando o comentário for uma pergunta, responda antes de editar.",
    "",
    ...items,
  ].join("\n");
}

const ghostButton =
  "rounded-[5px] px-2.5 py-1 text-[12px] text-subtext0 transition-colors duration-[140ms] hover:bg-surface0 hover:text-text";
const solidButton =
  "rounded-[5px] bg-surface0 px-2.5 py-1 text-[12px] text-text transition-colors duration-[140ms] hover:bg-surface1";

export default function ReviewMode({ filePath, title }: Props) {
  const [comments, setComments] = useState<ReviewComment[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [gutter, setGutter] = useState<GutterTarget | null>(null);
  const [selection, setSelection] = useState<SelectionTarget | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [fallbackPrompt, setFallbackPrompt] = useState<string | null>(null);
  const [confirmingClear, setConfirmingClear] = useState(false);

  useEffect(() => {
    setComments(loadComments(filePath));
    setLoaded(true);
  }, [filePath]);

  useEffect(() => {
    if (!loaded) return;
    try {
      window.localStorage.setItem(storageKey(filePath), JSON.stringify(comments));
    } catch {}
  }, [comments, filePath, loaded]);

  useEffect(() => {
    document.documentElement.classList.add("review-mode");
    return () => document.documentElement.classList.remove("review-mode");
  }, []);

  useEffect(() => {
    const body = document.querySelector<HTMLElement>(".post-body");
    if (!body) return;

    function onMouseOver(event: MouseEvent) {
      const block = blockFrom(event.target);
      if (!block) return;
      const rect = block.getBoundingClientRect();
      setGutter({
        line: lineOf(block),
        top: rect.top + window.scrollY,
        left: rect.left + window.scrollX,
      });
    }

    function onMouseUp() {
      const current = window.getSelection();
      if (!current || current.isCollapsed) return;
      const quote = current.toString().trim();
      const block = blockFrom(current.anchorNode);
      if (!quote || !block || blockFrom(current.focusNode) !== block) return;
      const rect = current.getRangeAt(0).getBoundingClientRect();
      setSelection({
        line: lineOf(block),
        quote: shorten(quote),
        top: rect.bottom + window.scrollY + 6,
        left: rect.left + window.scrollX,
      });
    }

    function onSelectionChange() {
      if (window.getSelection()?.isCollapsed) setSelection(null);
    }

    body.addEventListener("mouseover", onMouseOver);
    body.addEventListener("mouseup", onMouseUp);
    document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      body.removeEventListener("mouseover", onMouseOver);
      body.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("selectionchange", onSelectionChange);
    };
  }, []);

  useEffect(() => {
    const marked = new Set(comments.map((comment) => comment.line));
    for (const block of document.querySelectorAll<HTMLElement>(blockSelector)) {
      block.classList.toggle("review-marked", marked.has(lineOf(block)));
      block.classList.toggle("review-active", draft?.line === lineOf(block));
    }
  }, [comments, draft]);

  const byLine = useMemo(() => {
    const groups = new Map<number, ReviewComment[]>();
    for (const comment of comments) {
      groups.set(comment.line, [...(groups.get(comment.line) ?? []), comment]);
    }
    return groups;
  }, [comments]);

  const orphans = useMemo(
    () => (loaded ? comments.filter((comment) => !blockAt(comment.line)) : []),
    [comments, loaded],
  );

  const flash = useCallback((message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(null), 2200);
  }, []);

  const focusOnMount = useCallback((node: HTMLTextAreaElement | null) => node?.focus(), []);

  function openDraft(line: number, quote?: string) {
    const block = blockAt(line);
    setDraft({ line, quote: quote ?? shorten(block ? blockQuote(block) : ""), text: "" });
    setSelection(null);
    window.getSelection()?.removeAllRanges();
  }

  function saveDraft() {
    if (!draft?.text.trim()) return;
    if (draft.editingId) {
      setComments((all) =>
        all.map((comment) =>
          comment.id === draft.editingId ? { ...comment, text: draft.text } : comment,
        ),
      );
    } else {
      setComments((all) => [
        ...all,
        { id: crypto.randomUUID(), line: draft.line, quote: draft.quote, text: draft.text },
      ]);
    }
    setDraft(null);
  }

  function onDraftKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Escape") setDraft(null);
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) saveDraft();
  }

  function removeComment(id: string) {
    setComments((all) => all.filter((comment) => comment.id !== id));
  }

  function scrollToLine(line: number) {
    blockAt(line)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async function copyPrompt() {
    const prompt = buildPrompt(filePath, title, comments);
    try {
      await navigator.clipboard.writeText(prompt);
      setFallbackPrompt(null);
      flash("prompt copiado, cola no Claude");
    } catch {
      setFallbackPrompt(prompt);
    }
  }

  function clearAll() {
    if (!confirmingClear) {
      setConfirmingClear(true);
      window.setTimeout(() => setConfirmingClear(false), 3000);
      return;
    }
    setComments([]);
    setConfirmingClear(false);
    setFallbackPrompt(null);
  }

  const composer = draft && (
    <div className="review-card border-peach">
      <p className="review-quote">{draft.quote}</p>
      <textarea
        ref={focusOnMount}
        value={draft.text}
        onChange={(event) => setDraft({ ...draft, text: event.target.value })}
        onKeyDown={onDraftKeyDown}
        placeholder="o que mudar aqui?"
        rows={3}
        className="mt-2 w-full resize-y rounded-[5px] border-[0.5px] border-surface1 bg-crust px-3 py-2 text-[13px] leading-[1.6] text-text outline-none placeholder:text-overlay0 focus:border-overlay0"
      />
      <div className="mt-2 flex items-center justify-between">
        <span className="text-[11px] text-overlay0">⌘ enter salva · esc cancela</span>
        <div className="flex gap-1">
          <button type="button" className={ghostButton} onClick={() => setDraft(null)}>
            cancelar
          </button>
          <button type="button" className={solidButton} onClick={saveDraft}>
            salvar
          </button>
        </div>
      </div>
    </div>
  );

  const renderedLines = new Set<number>([...byLine.keys(), ...(draft ? [draft.line] : [])]);
  const portals = [...renderedLines].map((line) => {
    const anchor = loaded ? anchorFor(line) : null;
    if (!anchor) return null;
    const lineComments = byLine.get(line) ?? [];
    return createPortal(
      <div className="review-thread">
        {lineComments.map((comment) =>
          draft?.editingId === comment.id ? null : (
            <div key={comment.id} className="review-card">
              <p className="review-quote">{comment.quote}</p>
              <p className="mt-2 whitespace-pre-wrap text-[13px] leading-[1.6] text-text">
                {comment.text}
              </p>
              <div className="mt-1 flex justify-end gap-1">
                <button
                  type="button"
                  className={ghostButton}
                  onClick={() =>
                    setDraft({
                      line,
                      quote: comment.quote,
                      text: comment.text,
                      editingId: comment.id,
                    })
                  }
                >
                  editar
                </button>
                <button
                  type="button"
                  className={ghostButton}
                  onClick={() => removeComment(comment.id)}
                >
                  apagar
                </button>
              </div>
            </div>
          ),
        )}
        {draft?.line === line && composer}
      </div>,
      anchor,
      `review-${line}`,
    );
  });

  return (
    <>
      {portals}

      {gutter &&
        createPortal(
          <button
            type="button"
            aria-label={`comentar a linha ${gutter.line}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => openDraft(gutter.line)}
            className="review-gutter"
            style={{ top: gutter.top, left: gutter.left - 34 }}
          >
            +
          </button>,
          document.body,
        )}

      {selection &&
        createPortal(
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => openDraft(selection.line, selection.quote)}
            className="review-selection"
            style={{ top: selection.top, left: selection.left }}
          >
            comentar trecho
          </button>,
          document.body,
        )}

      <div className="fixed right-4 bottom-[60px] z-40 flex flex-col items-end gap-2 desk:right-[30px]">
        {notice && (
          <div className="animate-fade-in rounded-[5px] bg-surface0 px-3 py-1.5 text-[12px] text-green">
            {notice}
          </div>
        )}

        {panelOpen && (
          <div className="animate-fade-in flex max-h-[60vh] w-[360px] flex-col rounded-[6px] border-[0.5px] border-surface0 bg-crust text-[13px]">
            <div className="flex items-center justify-between border-b-[0.5px] border-surface0 px-4 py-3">
              <span className="text-text">review</span>
              <span className="text-[12px] text-overlay0">
                {comments.length} {comments.length === 1 ? "comentário" : "comentários"}
              </span>
            </div>

            <div className="flex-1 overflow-y-auto px-2 py-2">
              {comments.length === 0 && (
                <p className="px-2 py-3 text-[12px] leading-[1.6] text-overlay0">
                  passe o mouse num parágrafo e clique no +, ou selecione um trecho para comentar.
                </p>
              )}
              {[...comments]
                .sort((a, b) => a.line - b.line)
                .map((comment) => (
                  <button
                    type="button"
                    key={comment.id}
                    onClick={() => scrollToLine(comment.line)}
                    className="block w-full rounded-[5px] px-2 py-2 text-left transition-colors duration-[140ms] hover:bg-base"
                  >
                    <span className="text-[11px] text-overlay0">
                      linha {comment.line}
                      {orphans.includes(comment) ? " · não achei o bloco" : ""}
                    </span>
                    <span className="mt-0.5 block truncate text-[12px] text-text">
                      {comment.text}
                    </span>
                  </button>
                ))}
            </div>

            {fallbackPrompt && (
              <textarea
                readOnly
                value={fallbackPrompt}
                onFocus={(event) => event.currentTarget.select()}
                rows={6}
                className="mx-3 mb-2 resize-none rounded-[5px] border-[0.5px] border-surface1 bg-base px-2 py-1.5 text-[11px] text-subtext0 outline-none"
              />
            )}

            <div className="flex items-center justify-between border-t-[0.5px] border-surface0 px-3 py-2.5">
              <button
                type="button"
                className={confirmingClear ? `${ghostButton} text-red hover:text-red` : ghostButton}
                onClick={clearAll}
                disabled={comments.length === 0}
              >
                {confirmingClear ? "confirmar limpeza" : "limpar"}
              </button>
              <button
                type="button"
                className={solidButton}
                onClick={copyPrompt}
                disabled={comments.length === 0}
              >
                copiar prompt
              </button>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => setPanelOpen((open) => !open)}
          className="flex items-center gap-2 rounded-[5px] border-[0.5px] border-surface0 bg-crust px-3 py-1.5 text-[12px] text-subtext0 transition-colors duration-[140ms] hover:bg-base hover:text-text"
        >
          <span className="text-peach">●</span>
          review
          <span className="text-overlay0">· {comments.length}</span>
        </button>
      </div>
    </>
  );
}
