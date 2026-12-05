import type { Jodit } from 'jodit';

export type JoditProfile = {
  direction?: 'rtl' | 'ltr' | '';
  height?: number | string;
  placeholder?: string;
  readonly?: boolean;
  toolbarSticky?: boolean;
  disablePlugins?: string[];
  uploader?: { url?: string; insertImageAsBase64URI?: boolean };
  buttons?: string[];
  extraButtons?: Array<{
    name?: string;
    text?: string;
    tooltip?: string;
    icon?: string;
    exec?: (editor: Jodit) => void;
    list?: unknown;
  }>;
  events?: Record<string, (...args: unknown[]) => void>;
  controls?: { paragraph?: { list?: Record<string, string> } };
  showXPathInStatusbar?: boolean;
  askBeforePasteHTML?: boolean;
  processPasteHTML?: boolean;
  sourceEditor?: 'area';
  beautifyHTML?: boolean;
  cleanHTML?: {
    fillEmptyParagraph?: boolean;
    replaceNBSP?: boolean;
    removeEmptyElements?: boolean;
    allowTags?: string;
    denyTags?: string;
  };
  defaultActionOnPaste?: string;
  pasteHTMLActionList?: Array<{ value: string; text: string }>;
  askBeforePasteFromWord?: boolean;
};

export type JoditProfileOptions = {
  /** `article` adds a clear-formatting button and horizontal rule, and drops free colour styling. */
  variant?: 'default' | 'article';
  placeholder?: string;
  height?: number | string;
  readonly?: boolean;
  onChange?: (html: string) => void;
  onInsertMedia?: (editor: Jodit) => void;
};

export const RICH_TEXT_DISABLED_PLUGINS = [
  'about',
  'ai-assistant',
  'file',
  'fullsize',
  'iframe',
  'image',
  'image-properties',
  'media',
  'powered-by-jodit',
  'preview',
  'print',
  'speech-recognize',
  'video',
] as const;

export const RICH_TEXT_HEADINGS: Record<string, string> = {
  p: 'Paragraph',
  h1: 'Heading 1',
  h2: 'Heading 2',
  h3: 'Heading 3',
  h4: 'Heading 4',
  h5: 'Heading 5',
  h6: 'Heading 6',
  blockquote: 'Quote',
  pre: 'Code',
};

const RICH_TEXT_TOOLBAR = [
  'source',
  'undo',
  'redo',
  'paragraph',
  'bold',
  'italic',
  'underline',
  'strikethrough',
  'ul',
  'ol',
  'outdent',
  'indent',
  'align',
  'brush',
  'link',
  'table',
] as const;

// Articles keep a consistent house style: no colour picker, but clear-formatting and a divider.
const ARTICLE_TOOLBAR = [
  'source',
  'undo',
  'redo',
  'paragraph',
  'bold',
  'italic',
  'underline',
  'strikethrough',
  'eraser',
  'ul',
  'ol',
  'outdent',
  'indent',
  'align',
  'link',
  'table',
  'hr',
] as const;

export function buildJoditProfile(options: JoditProfileOptions = {}): JoditProfile {
  const extraButtons: NonNullable<JoditProfile['extraButtons']> = [
    {
      name: 'blockquote',
      icon: 'paragraph',
      tooltip: 'Blockquote',
      exec: (editor) => {
        editor.execCommand('formatBlock', false, 'blockquote');
      },
    },
  ];

  if (options.onInsertMedia) {
    extraButtons.push({
      name: 'image',
      icon: 'image',
      tooltip: options.variant === 'article' ? 'بارگذاری یا درج تصویر مقاله' : 'درج تصویر از کتابخانهٔ محصولات ایرانی یراق',
      exec: (editor) => {
        options.onInsertMedia?.(editor);
      },
    });
  }

  const profile: JoditProfile = {
    direction: 'rtl',
    height: typeof options.height === 'number' ? `${options.height}px` : options.height,
    placeholder: options.placeholder,
    readonly: options.readonly,
    // Admin already owns the sticky page header. Keep this toolbar in normal
    // flow so source/save controls remain reachable on narrow touch screens.
    toolbarSticky: false,
    disablePlugins: [...RICH_TEXT_DISABLED_PLUGINS],
    uploader: { url: '', insertImageAsBase64URI: false },
    buttons: [...(options.variant === 'article' ? ARTICLE_TOOLBAR : RICH_TEXT_TOOLBAR)],
    extraButtons,
    events: options.onChange
      ? {
          change: (...args: unknown[]) => {
            options.onChange?.(String(args[0] ?? ''));
          },
        }
      : undefined,
    controls: { paragraph: { list: { ...RICH_TEXT_HEADINGS } } },
    showXPathInStatusbar: false,
    askBeforePasteHTML: false,
    askBeforePasteFromWord: false,
    processPasteHTML: true,
    sourceEditor: 'area',
    beautifyHTML: false,
    cleanHTML: {
      fillEmptyParagraph: false,
      replaceNBSP: false,
      removeEmptyElements: false,
    },
    defaultActionOnPaste: 'insert_as_html',
    pasteHTMLActionList: [
      { value: 'insert_as_html', text: 'Insert as HTML' },
    ],
  };
  // Jodit copies every own key over its defaults, including an explicit
  // `undefined`. An omitted placeholder then reached the placeholder plugin as
  // `i18n(undefined)` and aborted initialization, so unset options are left out
  // and Jodit keeps its own default for them.
  for (const key of Object.keys(profile) as Array<keyof JoditProfile>) {
    if (profile[key] === undefined) delete profile[key];
  }
  return profile;
}

