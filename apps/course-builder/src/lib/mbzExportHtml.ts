/** Course Builder components → Moodle page HTML, for activities edited after import. */
import { remapHtmlPluginfileUrls, remapUrlToPluginfileToken, type PluginfileUrlMap } from "./mbzPluginfileUrls";
import { componentLabel } from "./componentCatalog";
import { resolveInteractiveEmbedSrc } from "./interactiveEmbed";
import type { ComponentLike } from "./mbzExportMatch";
import { PLACEHOLDER_IMAGES } from "./mbzPlaceholderImages";
import { isSharePointUrl, sharePointImageSrc } from "./sharePoint";
import type { BlockProps, ComponentType } from "./types";
import { resolveVideoEmbedSrc } from "./videoEmbed";

export interface HtmlExportContext {
  pluginfileMap?: PluginfileUrlMap | null;
  /** The activity's HTML in the original backup — its media tags are reused as they were. */
  originalHtml?: string;
}

export interface HtmlExportResult {
  html: string;
  /** Component types with no Moodle HTML equivalent; they are left out. */
  unsupported: ComponentType[];
  /** Components whose address cannot be shown inside a page; a link was written instead. */
  linkedOnly: ComponentType[];
  /** Components with no address yet; a placeholder was written instead. */
  empty: ComponentType[];
}

/** Holds the place of media that still has to be added, as in Course Builder. */
const placeholder = (type: ComponentType) => {
  if (type === "banner" || type === "image") {
    const { filename, alt } = PLACEHOLDER_IMAGES[type];
    return `<p><img src="@@PLUGINFILE@@/${filename}" alt="${alt}" class="img-fluid"></p>`;
  }
  return `<div style="border: 2px dashed #adb5bd; border-radius: 8px; padding: 32px; margin-bottom: 16px; text-align: center; color: #6c757d;">כאן יופיע: ${componentLabel(type)}</div>`;
};

/** Addresses that already are embed pages keep their own parameters (start time, player options). */
const EMBED_PAGE_RE = /\/embed\/|\/embed\.aspx/i;

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Same address, whatever its escaping. */
function comparableUrl(url: string): string {
  const plain = url.replace(/&amp;/g, "&").trim();
  try {
    return decodeURIComponent(plain);
  } catch {
    return plain;
  }
}

/** The original `<img>` / `<iframe>` opening tag for this address (keeps size, alt and style). */
function originalTag(html: string | undefined, tag: "img" | "iframe", src: string): string | null {
  if (!html) return null;
  const wanted = comparableUrl(src);
  for (const [match] of html.matchAll(new RegExp(`<${tag}\\b[^>]*>`, "gi"))) {
    const found = match.match(/\ssrc=(["'])(.*?)\1/i)?.[2];
    if (found && comparableUrl(found) === wanted) return match;
  }
  return null;
}

export function componentsToMoodleHtml(
  components: ComponentLike[],
  { pluginfileMap, originalHtml }: HtmlExportContext = {}
): HtmlExportResult {
  const parts: string[] = [];
  const unsupported: ComponentType[] = [];
  const linkedOnly: ComponentType[] = [];
  const empty: ComponentType[] = [];
  const addPlaceholder = (type: ComponentType) => {
    empty.push(type);
    parts.push(placeholder(type));
  };

  const media = (url: string) => remapUrlToPluginfileToken(url, pluginfileMap);
  /** Null when the address is a share page with no image behind it that we can point to. */
  const image = (url: string, alt = ""): string | null => {
    const src = media(url);
    const original = originalTag(originalHtml, "img", src);
    if (original) return original;
    const shown = isSharePointUrl(src) && !/download\.aspx/i.test(src) ? sharePointImageSrc(src) : src;
    return shown && `<img src="${escapeAttr(shown)}" alt="${escapeAttr(alt)}" class="img-fluid">`;
  };
  const link = (url: string, inner: string) =>
    `<a href="${escapeAttr(media(url))}" target="_blank" rel="noopener">${inner}</a>`;
  const aligned = (inner: string, align = "center") =>
    `<p style="text-align: ${align};">${inner}</p>`;

  const frame = (url: string, isVideo: boolean): string | null => {
    const raw = media(url);
    const original = originalTag(originalHtml, "iframe", raw);
    let src: string | null = raw;
    if (!original && !EMBED_PAGE_RE.test(raw)) {
      if (isVideo) src = resolveVideoEmbedSrc(raw);
      else src = isSharePointUrl(raw) ? null : (resolveInteractiveEmbedSrc(raw) ?? raw);
    }
    if (!src) return null;
    // A frame positioned inside a ratio box only shows up inside such a box
    const reusable = original && /position\s*:\s*absolute/i.test(original) ? original : null;
    if (reusable || isVideo) {
      const tag =
        reusable ??
        `<iframe src="${escapeAttr(src)}" style="position:absolute;inset:0;width:100%;height:100%;border:0" allowfullscreen>`;
      return `<div style="position: relative; width: 100%; height: 0; padding-bottom: 56.25%;">${tag}</iframe></div>`;
    }
    return `<div style="width: 100%;"><iframe src="${escapeAttr(src)}" style="width:100%;min-height:400px;border:0" allowfullscreen></iframe></div>`;
  };

  for (const component of components) {
    const props = component.props as BlockProps;
    const imageUrl = props.imageUrl?.trim();
    const fileUrl = props.fileUrl?.trim();
    const url = props.url?.trim();

    switch (component.type as ComponentType) {
      case "text": {
        const html = props.html ?? (props.markdown ? `<p>${escapeAttr(props.markdown)}</p>` : "");
        if (html.trim()) parts.push(remapHtmlPluginfileUrls(html, pluginfileMap));
        break;
      }
      case "banner":
      case "image":
        if (imageUrl) {
          const shown = image(imageUrl, props.title?.trim());
          if (!shown) linkedOnly.push(component.type as ComponentType);
          parts.push(`<p>${shown ?? link(imageUrl, escapeAttr(props.title?.trim() || "תמונה"))}</p>`);
        } else {
          addPlaceholder(component.type as ComponentType);
        }
        break;
      case "button": {
        const label = props.text?.trim() || "כפתור";
        const picture = imageUrl ? image(imageUrl, label) : null;
        if (!url) empty.push("button");
        if (picture) {
          parts.push(aligned(url ? link(url, picture) : picture, props.align));
        } else {
          // Moodle's own button style
          const text = escapeAttr(label);
          const button = url
            ? link(url, text).replace("<a ", '<a class="btn btn-primary" ')
            : `<span class="btn btn-primary">${text}</span>`;
          parts.push(aligned(button, props.align));
        }
        break;
      }
      case "video":
        if (url) {
          const player = frame(url, true);
          if (!player) linkedOnly.push("video");
          parts.push(player ?? aligned(link(url, "סרטון")));
        } else {
          addPlaceholder("video");
        }
        break;
      case "interactive_unit":
      case "text_unit":
        if (imageUrl) {
          const inner =
            image(imageUrl) ?? (component.type === "text_unit" ? "יחידת טקסט" : "יחידה אינטראקטיבית");
          parts.push(aligned(fileUrl ? link(fileUrl, inner) : inner));
        } else if (fileUrl) {
          parts.push(
            component.type === "interactive_unit"
              ? (frame(fileUrl, false) ?? aligned(link(fileUrl, "יחידה אינטראקטיבית")))
              : aligned(link(fileUrl, "יחידת טקסט"))
          );
        } else {
          addPlaceholder(component.type as ComponentType);
        }
        break;
      default:
        unsupported.push(component.type as ComponentType);
    }
  }
  return { html: parts.join("\n"), unsupported, linkedOnly, empty };
}
