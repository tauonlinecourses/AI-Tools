/** Course Builder components → Moodle page HTML, for activities edited after import. */
import { remapHtmlPluginfileUrls, remapUrlToPluginfileToken, type PluginfileUrlMap } from "./mbzPluginfileUrls";
import type { ComponentLike } from "./mbzExportMatch";
import type { BlockProps, ComponentType } from "./types";

export interface HtmlExportContext {
  pluginfileMap?: PluginfileUrlMap | null;
  /** The activity's HTML in the original backup — its media tags are reused as they were. */
  originalHtml?: string;
}

export interface HtmlExportResult {
  html: string;
  /** Component types with no Moodle HTML equivalent; they are left out. */
  unsupported: ComponentType[];
}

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

  const media = (url: string) => remapUrlToPluginfileToken(url, pluginfileMap);
  const image = (url: string, alt = "") => {
    const src = media(url);
    return (
      originalTag(originalHtml, "img", src) ??
      `<img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}" class="img-fluid">`
    );
  };
  const link = (url: string, inner: string) =>
    `<a href="${escapeAttr(media(url))}" target="_blank" rel="noopener">${inner}</a>`;
  const aligned = (inner: string, align = "center") =>
    `<p style="text-align: ${align};">${inner}</p>`;

  const frame = (url: string, isVideo: boolean) => {
    const src = media(url);
    const original = originalTag(originalHtml, "iframe", src);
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
        if (imageUrl) parts.push(`<p>${image(imageUrl, props.title?.trim())}</p>`);
        break;
      case "button": {
        const label = props.text?.trim() || "כפתור";
        const inner = imageUrl ? image(imageUrl, label) : escapeAttr(label);
        parts.push(aligned(url ? link(url, inner) : inner, props.align));
        break;
      }
      case "video":
        if (url) parts.push(frame(url, true));
        break;
      case "interactive_unit":
      case "text_unit":
        if (imageUrl) {
          const inner = image(imageUrl);
          parts.push(aligned(fileUrl ? link(fileUrl, inner) : inner));
        } else if (fileUrl) {
          parts.push(
            component.type === "interactive_unit"
              ? frame(fileUrl, false)
              : aligned(link(fileUrl, "יחידת טקסט"))
          );
        }
        break;
      default:
        unsupported.push(component.type as ComponentType);
    }
  }
  return { html: parts.join("\n"), unsupported };
}
