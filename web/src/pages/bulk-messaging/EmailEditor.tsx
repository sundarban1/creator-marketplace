import { useEffect, useReducer, useState, type ReactNode } from 'react';
import { useEditor, EditorContent, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import {
  AlignCenter, AlignLeft, AlignRight, Bold, Heading2, Heading3, Italic, Link2, Link2Off, List, ListOrdered,
  Pilcrow, Redo2, Underline as UnderlineIcon, Undo2,
} from 'lucide-react';
import { RICH_TEXT_CLASSES } from '../../app/ui/richText';
import { cn } from '../../app/ui/cn';

// Same editor stack as the app's <RichTextEditor> (Tiptap + StarterKit — v3
// bundles Link and Underline), but emitting HTML for email instead of
// Markdown, plus text alignment. The server re-sanitizes everything it gets
// (backend emailContent.ts) — this component only shapes what an admin can
// author; it is not a security boundary.

const SAFE_URL = /^(https?:\/\/|mailto:|tel:)/i;

export function EmailEditor({ value, onChange, error, placeholder }: {
  value: string;
  onChange: (html: string) => void;
  error?: string;
  placeholder?: string;
}) {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        code: false, codeBlock: false, strike: false,
        link: { openOnClick: false, autolink: true, protocols: ['mailto', 'tel'], HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' } },
      }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
    ],
    content: value,
    onUpdate: ({ editor: e }) => onChange(e.isEmpty ? '' : e.getHTML()),
    onTransaction: rerender,
    editorProps: { attributes: { 'aria-label': 'Email body', role: 'textbox', 'aria-multiline': 'true' } },
  });

  // Follow external resets (loading a draft) without fighting the cursor.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const current = editor.isEmpty ? '' : editor.getHTML();
    if (current !== value) editor.commands.setContent(value || '', { emitUpdate: false });
  }, [editor, value]);

  return (
    <div>
      <div className={cn(
        'overflow-hidden rounded-xl border bg-white transition-[border-color,box-shadow] focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100',
        error ? 'border-red-400' : 'border-gray-200',
      )}>
        <Toolbar editor={editor} />
        <div className="relative">
          {editor?.isEmpty && placeholder && (
            <p aria-hidden className="pointer-events-none absolute left-4 top-3 text-sm text-gray-400">{placeholder}</p>
          )}
          <EditorContent
            editor={editor}
            className={cn(
              'px-4 py-3 text-[15px] leading-relaxed text-gray-800',
              '[&_.tiptap]:min-h-[220px] [&_.tiptap]:outline-none',
              '[&_h2]:mb-1 [&_h2]:mt-3 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-gray-900 [&_u]:underline',
              RICH_TEXT_CLASSES,
            )}
          />
        </div>
      </div>
      {error && <p className="mt-1.5 text-[13px] font-medium text-red-600">{error}</p>}
    </div>
  );
}

function Toolbar({ editor }: { editor: Editor | null }) {
  const [linking, setLinking] = useState(false);
  const [url, setUrl] = useState('');
  const [urlError, setUrlError] = useState('');
  if (!editor) return <div className="h-10 border-b border-gray-100 bg-gray-50" />;
  const chain = () => editor.chain().focus();

  type Item = { key: string; icon: ReactNode; label: string; active?: boolean; run: () => void; disabled?: boolean };
  const groups: Item[][] = [
    [
      { key: 'p', icon: <Pilcrow size={15} />, label: 'Paragraph', active: editor.isActive('paragraph'), run: () => chain().setParagraph().run() },
      { key: 'h2', icon: <Heading2 size={15} />, label: 'Heading', active: editor.isActive('heading', { level: 2 }), run: () => chain().toggleHeading({ level: 2 }).run() },
      { key: 'h3', icon: <Heading3 size={15} />, label: 'Subheading', active: editor.isActive('heading', { level: 3 }), run: () => chain().toggleHeading({ level: 3 }).run() },
    ],
    [
      { key: 'b', icon: <Bold size={15} />, label: 'Bold', active: editor.isActive('bold'), run: () => chain().toggleBold().run() },
      { key: 'i', icon: <Italic size={15} />, label: 'Italic', active: editor.isActive('italic'), run: () => chain().toggleItalic().run() },
      { key: 'u', icon: <UnderlineIcon size={15} />, label: 'Underline', active: editor.isActive('underline'), run: () => chain().toggleUnderline().run() },
    ],
    [
      { key: 'ul', icon: <List size={15} />, label: 'Bullet list', active: editor.isActive('bulletList'), run: () => chain().toggleBulletList().run() },
      { key: 'ol', icon: <ListOrdered size={15} />, label: 'Numbered list', active: editor.isActive('orderedList'), run: () => chain().toggleOrderedList().run() },
    ],
    [
      { key: 'al', icon: <AlignLeft size={15} />, label: 'Align left', active: editor.isActive({ textAlign: 'left' }), run: () => chain().setTextAlign('left').run() },
      { key: 'ac', icon: <AlignCenter size={15} />, label: 'Align center', active: editor.isActive({ textAlign: 'center' }), run: () => chain().setTextAlign('center').run() },
      { key: 'ar', icon: <AlignRight size={15} />, label: 'Align right', active: editor.isActive({ textAlign: 'right' }), run: () => chain().setTextAlign('right').run() },
    ],
    [
      {
        key: 'link', icon: <Link2 size={15} />, label: 'Insert link', active: editor.isActive('link'),
        run: () => { setUrl((editor.getAttributes('link').href as string | undefined) ?? 'https://'); setUrlError(''); setLinking(true); },
      },
      { key: 'unlink', icon: <Link2Off size={15} />, label: 'Remove link', disabled: !editor.isActive('link'), run: () => chain().extendMarkRange('link').unsetLink().run() },
    ],
    [
      { key: 'undo', icon: <Undo2 size={15} />, label: 'Undo', disabled: !editor.can().undo(), run: () => chain().undo().run() },
      { key: 'redo', icon: <Redo2 size={15} />, label: 'Redo', disabled: !editor.can().redo(), run: () => chain().redo().run() },
    ],
  ];

  function applyLink() {
    const href = url.trim();
    if (!SAFE_URL.test(href)) { setUrlError('Links must start with https://, http://, mailto: or tel:'); return; }
    try { if (/^https?:/i.test(href)) new URL(href); } catch { setUrlError('That doesn’t look like a valid URL'); return; }
    if (editor!.state.selection.empty && !editor!.isActive('link')) {
      chain().insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }).run();
    } else {
      chain().extendMarkRange('link').setLink({ href }).run();
    }
    setLinking(false);
  }

  return (
    <div className="border-b border-gray-100 bg-gray-50/80">
      <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-0.5 px-1.5 py-1">
        {groups.map((g, gi) => (
          <div key={gi} className="flex items-center gap-0.5">
            {gi > 0 && <span className="mx-1 h-5 w-px bg-gray-200" aria-hidden />}
            {g.map((it) => (
              <button
                key={it.key} type="button" title={it.label} aria-label={it.label} aria-pressed={it.active} disabled={it.disabled}
                onMouseDown={(e) => e.preventDefault()} onClick={it.run}
                className={cn('inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors disabled:opacity-35',
                  it.active ? 'bg-indigo-100 text-indigo-700' : 'text-gray-500 hover:bg-gray-200/70 hover:text-gray-900')}
              >{it.icon}</button>
            ))}
          </div>
        ))}
      </div>
      {linking && (
        <form className="flex flex-wrap items-center gap-2 border-t border-gray-100 px-3 py-2" onSubmit={(e) => { e.preventDefault(); applyLink(); }}>
          <input
            autoFocus value={url} onChange={(e) => { setUrl(e.target.value); setUrlError(''); }} placeholder="https://kolab.com.np/…" aria-label="Link URL"
            className="h-8 min-w-[240px] flex-1 rounded-lg border border-gray-200 bg-white px-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200"
          />
          <button type="submit" className="h-8 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white hover:bg-indigo-700">Apply</button>
          <button type="button" onClick={() => setLinking(false)} className="h-8 rounded-lg px-3 text-xs text-gray-500 hover:bg-gray-100">Cancel</button>
          {urlError && <p className="w-full text-xs font-medium text-red-600">{urlError}</p>}
        </form>
      )}
    </div>
  );
}
